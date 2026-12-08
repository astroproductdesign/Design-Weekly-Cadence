// The KULT Gantt: each project as a bar from the day it was added to its due
// date, cut into the stages it actually went through (from the stage moves),
// plus how much work was running each month. Read-only; nothing here writes.

import type { AiProject, DB } from "./types";
import {
  assignees,
  DAY,
  deliveredAt,
  estimate,
  isDropped,
  isPitchOutcome,
  lastStage,
  ms,
  movesOf,
  pitchOpen,
  pitchWon,
  takenBy,
  weight,
  type AiConfig,
  type Who,
} from "./projects";

/**
 * One stretch of a bar.
 * done: a stage it was in · plan: still ahead, today to the due date · over: past the due date ·
 * dropped: before it was dropped · open: running with no due date (fades out).
 */
export type GPiece = { stage: string; a: number; b: number; who: Who[]; kind: "done" | "plan" | "over" | "dropped" | "open"; assigned: boolean };
export type GStatus = "running" | "delivered" | "dropped" | "won" | "lost" | "unknown";
export type GBar = {
  p: AiProject;
  pieces: GPiece[];
  /** Added, and where the real (not planned) part ends. */
  start: number;
  end: number;
  due: number | null;
  est: number | null;
  status: GStatus;
  /** The stage it's in now, or where it stopped. */
  stage: string;
  weight: number;
};

/** A due date (yyyy-mm-dd) as the start of that day in KL. */
export const dayMs = (day: string | null) => (day ? Date.parse(`${day}T00:00:00+08:00`) : null);
/** The first moment of a month in KL (m may run past 11). */
export const monthStart = (y: number, m: number) => Date.UTC(y, m, 1) - 8 * 3_600_000;

export function ganttBar(db: DB, c: AiConfig, v: Record<string, number | null>, p: AiProject, now: number): GBar {
  const moves = movesOf(db, p.id);
  const pitch = p.kind === "pitch";
  const start = ms(p.created_at);
  const last = lastStage(c);
  const decided = pitch && isPitchOutcome(c, p.pitch_stage);

  // Where the real part of the bar stops, and why.
  let status: GStatus = "running";
  let end = now;
  if (isDropped(p)) {
    status = "dropped";
    end = ms(p.dropped_at);
  } else if (decided) {
    status = p.pitch_stage === pitchWon(c) ? "won" : "lost";
    // The decision day; pitches decided before it was recorded don't have one.
    if (p.outcome_at) end = ms(p.outcome_at);
    else {
      status = "unknown";
      end = start + DAY;
    }
  } else if (!pitch && p.stage === last) {
    status = "delivered";
    end = deliveredAt(c, p, moves);
  }
  end = Math.max(end, start + DAY / 4);

  // The stages it was in, in order: where it started, then one per move. The
  // first stage is credited to whoever is assigned (moves record who took over).
  const openPitch = pitch ? (decided ? (pitchOpen(c).at(-1) ?? "") : (p.pitch_stage ?? pitchOpen(c)[0] ?? "")) : null;
  const first = moves[0]?.from_stage ?? (pitch ? openPitch! : p.stage);
  const points = [
    { stage: first, at: start, who: assignees(db, p), assigned: true },
    ...moves.map((m) => ({ stage: m.to_stage, at: ms(m.moved_at), who: takenBy(db, m), assigned: false })),
  ];
  const pieces: GPiece[] = [];
  points.forEach((pt, i) => {
    if (!pitch && pt.stage === last && status === "delivered") return; // delivery is the end, not a stretch
    const a = Math.max(pt.at, start);
    const b = Math.min(i + 1 < points.length ? points[i + 1].at : end, end);
    if (b - a < 60_000) return; // stages skipped through on the same day (e.g. catching up on import)
    pieces.push({ stage: pt.stage, a, b, who: pt.who.length ? pt.who : assignees(db, p), kind: status === "dropped" ? "dropped" : "done", assigned: pt.assigned });
  });
  if (!pieces.length) pieces.push({ stage: first, a: start, b: end, who: assignees(db, p), kind: status === "dropped" ? "dropped" : "done", assigned: true });

  const due = dayMs(p.due_date);
  const stage = status === "dropped" ? (pieces.at(-1)?.stage ?? first) : pitch ? (p.pitch_stage ?? first) : p.stage;
  if (status === "unknown") pieces.forEach((x) => (x.kind = "open"));
  else if (status !== "dropped" && status !== "won" && status !== "lost") {
    if (due) {
      // Anything past the due date is overrun.
      for (let i = 0; i < pieces.length; i++) {
        const x = pieces[i];
        if (x.a >= due) x.kind = "over";
        else if (x.b > due) {
          pieces.splice(i + 1, 0, { ...x, a: due, kind: "over" });
          x.b = due;
          i++;
        }
      }
      if (status === "running" && due > now) pieces.push({ stage: pieces.at(-1)!.stage, a: now, b: due, who: [], kind: "plan", assigned: false });
    } else if (status === "running") pieces.at(-1)!.kind = "open";
  }
  const est = status === "running" && !pitch ? estimate(c, v, p, now) : null;
  return { p, pieces, start, end, due, est, status, stage, weight: weight(c, p) };
}

/** Work running in each month of a year: package weight, how many, and each person's share. */
export function monthly(bars: GBar[], year: number) {
  return Array.from({ length: 12 }, (_, m) => {
    const a = monthStart(year, m);
    const b = monthStart(year, m + 1);
    let w = 0;
    let n = 0;
    const per = new Map<string, number>();
    for (const bar of bars) {
      if (bar.start < b && bar.end > a) {
        w += bar.weight;
        n++;
      }
      const here = new Set<string>();
      for (const x of bar.pieces) if (x.kind !== "plan" && x.a < b && x.b > a) for (const who of x.who) here.add(who.key);
      for (const k of here) per.set(k, (per.get(k) ?? 0) + bar.weight);
    }
    return { w, n, per };
  });
}

/** Years worth offering: from the earliest project to the latest due date or today. */
export function ganttYears(bars: GBar[], now: number) {
  const ys = bars.flatMap((b) => [b.start, b.due ?? b.end]).map((t) => new Date(t + 8 * 3_600_000).getUTCFullYear());
  const yNow = new Date(now + 8 * 3_600_000).getUTCFullYear();
  const lo = Math.min(yNow, ...ys);
  const hi = Math.max(yNow, ...ys);
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}
