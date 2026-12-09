// Projects (from AI Creative Ops): the tracker's rules, copied as they are.
// Pure functions over the in-memory DB. No React, no I/O.
//
// Kept from the tracker on purpose, quirks included:
// - Weight = heaviest package + 1 for each extra package.
// - Pitches stay in the first stage, so they count in pipeline weight and
//   workload until deleted, even once won or lost.
// - Health counts days since the last activity; bigger projects get longer.
// - The Projects page's stage averages include pitches' time in Brief (about
//   24 days); Stats leaves them out (about 2 days). Both as the tracker does.

import type { AiComment, AiMove, AiMoney, AiProject, DB, PackageMoney, Person, Role, Update } from "./types";

export const DAY = 86_400_000;

// Settings ----------------------------------------------------------------------

export type StageCfg = { name: string; gate: boolean; /** Usual days typed in Settings; null = use the measured average. */ days: number | null };
export type PackageCfg = { name: string; label: string; tier: number; weight: number };
export type Band = { upto: number | null; green: number; amber: number };

export type AiConfig = {
  stages: StageCfg[];
  pitchStages: string[];
  packages: PackageCfg[];
  tiers: Record<string, string>;
  bands: Band[];
  /** Days to spare for "on track" (else tight, else likely late). */
  tight: number;
  /** Workload warning: share of pipeline weight, in %. */
  share: number;
  bottleneckMin: number;
  marginGood: number;
  marginMid: number;
  /** Weekly cards on linked tasks count as activity for health. */
  weeklyActivity: boolean;
  leadApproval: boolean;
  /** The stage several people can take a project into at once. */
  multiStage: string;
  prefix: string;
  statsRoles: Role[];
  /** Reasons offered when a project or pitch is dropped. */
  dropReasons: string[];
};

export const AI_CONFIG_KEY = "ai_config";

/** The tracker's own values. */
export const DEFAULT_AI_CONFIG: AiConfig = {
  stages: ["Brief", "Ideation", "Deck Building", "Storyboard", "Gen AI", "Post-Production", "Adaptation", "Delivery"].map((name) => ({
    name,
    gate: ["Storyboard", "Gen AI", "Post-Production"].includes(name),
    days: null,
  })),
  pitchStages: ["Briefing", "Pitching", "Won", "Lost"],
  tiers: { 1: "High-Speed / Operational", 2: "Narrative & Craft", 3: "Strategic Identity", 4: "Ecosystem Bundles" },
  packages: (
    [
      ["Visual Lite", "Visual / Key Visual", 1, 1],
      ["Scale", "Operational Scaling", 1, 2],
      ["Localisation", "Translation / Adaptation", 1, 2],
      ["Film Lite", "Short-form Video", 1, 3],
      ["AI Talent Lite", "Identity / Persona", 1, 3],
      ["AI Sound Premium", "Audio / Sonic Identity", 2, 4],
      ["Visual Premium", "Enhanced Motion / Visuals", 2, 5],
      ["Concept + Narrative + Storyboard", "Creative Strategy", 2, 6],
      ["Film Premium", "Mid-form Video", 2, 7],
      ["Film Hero + KV System", "Full Campaign Logic", 3, 9],
      ["AI Talent Premium", "Custom Identity (Bespoke)", 3, 10],
      ["KULT: Plug Bundle", "Master Asset + Ecosystem", 4, 12],
      ["KULT: Launch Hero Bundle", "Full Campaign System", 4, 14],
      ["KULT: Build Bundle", "Digital DNA / Bespoke Identity", 4, 16],
    ] as const
  ).map(([name, label, tier, weight]) => ({ name, label, tier, weight })),
  bands: [
    { upto: 3, green: 1, amber: 2 },
    { upto: 9, green: 3, amber: 5 },
    { upto: null, green: 5, amber: 8 },
  ],
  tight: 3,
  share: 40,
  bottleneckMin: 2,
  marginGood: 50,
  marginMid: 20,
  weeklyActivity: true,
  leadApproval: true,
  multiStage: "Ideation",
  prefix: "PROJ-",
  statsRoles: ["lead", "admin"],
  dropReasons: ["Client cancelled", "Budget cut", "Deprioritised", "Brief changed", "Merged into another project", "Other"],
};

export function aiConfig(db: DB): AiConfig {
  const saved = db.settings[AI_CONFIG_KEY]?.value as Partial<AiConfig> | undefined;
  return { ...DEFAULT_AI_CONFIG, ...(saved ?? {}) };
}

export const stageNames = (c: AiConfig) => c.stages.map((s) => s.name);
export const firstStage = (c: AiConfig) => c.stages[0]?.name ?? "Brief";
export const lastStage = (c: AiConfig) => c.stages[c.stages.length - 1]?.name ?? "Delivery";
export const isGate = (c: AiConfig, s: string) => !!c.stages.find((x) => x.name === s)?.gate;

// Money (only there for roles allowed to see it) --------------------------------

export function moneyRow(db: DB): AiMoney | null {
  return db.ai_money.config ?? null;
}

export function canSeeMoney(db: DB, role: Role | undefined): boolean {
  const m = moneyRow(db);
  return !!m && !!role && (m.roles ?? ["lead"]).includes(role);
}

export const canSeeStats = (c: AiConfig, role: Role | undefined) => !!role && (role === "lead" || c.statsRoles.includes(role));

// Dates -------------------------------------------------------------------------

/** A yyyy-mm-dd date means midnight in KL. */
export const dayStart = (d: string) => Date.parse(`${d}T00:00:00+08:00`);
export const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
/** yyyy-mm-dd in KL for a moment. */
export const klDay = (t: number) => new Date(t + 8 * 3_600_000).toISOString().slice(0, 10);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function fmtDay(t: number, year = false) {
  const d = new Date(t + 8 * 3_600_000);
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ""}`;
}
export function fmtTime(t: number) {
  const d = new Date(t + 8 * 3_600_000);
  return `${fmtDay(t, true)}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
export function ago(t: number, now = Date.now()) {
  const n = Math.floor((now - t) / DAY);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}
export const rm = (n: number) => `RM ${Math.round(n).toLocaleString("en-MY")}`;
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

// People ------------------------------------------------------------------------

export type Who = { key: string; name: string; person: Person | null };

/** Everyone on a project: team members first, then names from the tracker who aren't on the team. */
export function assignees(db: DB, p: Pick<AiProject, "assignee_ids" | "assignee_names">): Who[] {
  return [
    ...p.assignee_ids.map((id) => db.people[id]).filter(Boolean).map((person) => ({ key: person.id, name: person.name, person })),
    ...(p.assignee_names ?? []).map((name) => ({ key: `name:${name}`, name, person: null })),
  ];
}

export function takenBy(db: DB, m: Pick<AiMove, "taken_by_ids" | "taken_by_names">): Who[] {
  return assignees(db, { assignee_ids: m.taken_by_ids, assignee_names: m.taken_by_names });
}

export const names = (list: Who[]) => list.map((w) => w.name.split(" ")[0]).join(", ");

// The tracker's formulas ---------------------------------------------------------

export const pkg = (c: AiConfig, name: string) => c.packages.find((x) => x.name === name);

export function weight(c: AiConfig, p: Pick<AiProject, "packages">) {
  if (!p.packages.length) return 0;
  return Math.max(...p.packages.map((n) => pkg(c, n)?.weight ?? 0)) + p.packages.length - 1;
}

export function mainPackage(c: AiConfig, p: Pick<AiProject, "packages">) {
  return p.packages.reduce<string>((a, b) => ((pkg(c, b)?.weight ?? 0) > (pkg(c, a)?.weight ?? 0) ? b : a), p.packages[0] ?? "");
}

const money = (m: AiMoney | null, name: string): PackageMoney => m?.packages?.[name] ?? { cost: 0, min: 0 };
export const cost = (m: AiMoney | null, p: Pick<AiProject, "packages">) => p.packages.reduce((s, n) => s + (money(m, n).cost || 0), 0);
export const minPrice = (m: AiMoney | null, p: Pick<AiProject, "packages">) => p.packages.reduce((s, n) => s + (money(m, n).min || 0), 0);

/** The typed selling price, else the sum of minimum prices (shown grey as a suggestion). */
export function price(db: DB, p: AiProject) {
  const typed = db.ai_project_prices[p.id]?.selling_price;
  return { value: typed ?? minPrice(moneyRow(db), p), suggested: typed == null };
}

export function margin(db: DB, p: AiProject) {
  const pr = price(db, p).value;
  return pr > 0 ? ((pr - cost(moneyRow(db), p)) / pr) * 100 : 0;
}

export const marginClass = (c: AiConfig, m: number) => (m >= c.marginGood ? "good" : m >= c.marginMid ? "mid" : "bad");

// Lists ---------------------------------------------------------------------------

export const isDropped = (p: Pick<AiProject, "dropped_at">) => !!p.dropped_at;

/** Live projects and pitches: not archived, not dropped. */
export function allProjects(db: DB): AiProject[] {
  return Object.values(db.ai_projects).filter((p) => !p.archived && !isDropped(p));
}

/** Live and dropped together (for history that should keep dropped work, like moves people made). */
export function everyProject(db: DB): AiProject[] {
  return Object.values(db.ai_projects).filter((p) => !p.archived);
}

export function droppedProjects(db: DB): AiProject[] {
  return Object.values(db.ai_projects)
    .filter((p) => !p.archived && isDropped(p))
    .sort((a, b) => ms(b.dropped_at) - ms(a.dropped_at));
}

/** Where it stopped: its stage, or its pitch stage. */
export const droppedFrom = (p: AiProject) => (p.kind === "pitch" ? (p.pitch_stage ?? "") : p.stage);

export function movesOf(db: DB, id: string): AiMove[] {
  return Object.values(db.ai_project_moves)
    .filter((m) => m.project_id === id)
    .sort((a, b) => ms(a.moved_at) - ms(b.moved_at));
}

export function commentsOf(db: DB, id: string): AiComment[] {
  return Object.values(db.ai_project_comments)
    .filter((m) => m.project_id === id)
    .sort((a, b) => ms(a.created_at) - ms(b.created_at));
}

/** Moves grouped by project (one pass, for whole-pipeline maths). */
export function movesByProject(db: DB): Map<string, AiMove[]> {
  const by = new Map<string, AiMove[]>();
  for (const m of Object.values(db.ai_project_moves)) {
    const list = by.get(m.project_id);
    if (list) list.push(m);
    else by.set(m.project_id, [m]);
  }
  for (const list of by.values()) list.sort((a, b) => ms(a.moved_at) - ms(b.moved_at));
  return by;
}

// Velocity: average days per stage, every stay including ones still in progress.

/**
 * `withPitches` true = the Projects page's average (the tracker's board counts
 * pitches sitting in the first stage); false = Stats (pitches left out).
 */
export function velocity(db: DB, c: AiConfig, withPitches: boolean, now = Date.now()): Record<string, number | null> {
  const acc: Record<string, number[]> = {};
  const byP = movesByProject(db);
  const first = firstStage(c);
  const last = lastStage(c);
  for (const p of allProjects(db)) {
    let prev = { s: first, at: ms(p.created_at) };
    for (const m of byP.get(p.id) ?? []) {
      if (prev.s === m.from_stage) (acc[m.from_stage] ||= []).push((ms(m.moved_at) - prev.at) / DAY);
      prev = { s: m.to_stage, at: ms(m.moved_at) };
    }
    if ((withPitches || p.kind !== "pitch") && p.stage !== last) (acc[p.stage] ||= []).push((now - ms(p.stage_entered_at)) / DAY);
  }
  return Object.fromEntries(stageNames(c).slice(0, -1).map((s) => [s, acc[s] ? avg(acc[s]) : null]));
}

/** The days a stage usually takes: the number typed in Settings, else the measured average. */
export const usualDays = (c: AiConfig, v: Record<string, number | null>, s: string) => c.stages.find((x) => x.name === s)?.days ?? v[s] ?? null;

/** Estimated finish (ms), or null. */
export function estimate(c: AiConfig, v: Record<string, number | null>, p: AiProject, now = Date.now()): number | null {
  if (p.stage === lastStage(c) || p.kind === "pitch") return null;
  const list = stageNames(c);
  const i = list.indexOf(p.stage);
  if (i < 0) return null;
  let left = 0;
  for (const s of list.slice(i, -1)) {
    const a = usualDays(c, v, s);
    if (a == null) return null;
    left += s === p.stage ? Math.max(0, a - (now - ms(p.stage_entered_at)) / DAY) : a;
  }
  return now + left * DAY;
}

export type Schedule = "on-track" | "tight" | "overdue" | "none";
export const SCHEDULE_LABEL: Record<Exclude<Schedule, "none">, string> = { "on-track": "On track", tight: "Tight", overdue: "Likely late" };

export function schedule(c: AiConfig, v: Record<string, number | null>, p: AiProject, now = Date.now()): Schedule {
  if (!p.due_date) return "none";
  const e = estimate(c, v, p, now);
  if (!e) return "none";
  const n = (dayStart(p.due_date) - e) / DAY;
  return n >= c.tight ? "on-track" : n >= 0 ? "tight" : "overdue";
}

// Health ---------------------------------------------------------------------------

/** Cards on weekly tasks linked to each project. */
export function cardsByProject(db: DB): Map<string, Update[]> {
  const taskProject = new Map<string, string>();
  for (const t of Object.values(db.tasks)) if (t.ai_project_id) taskProject.set(t.id, t.ai_project_id);
  const by = new Map<string, Update[]>();
  for (const u of Object.values(db.updates)) {
    const pid = taskProject.get(u.task_id);
    if (!pid) continue;
    const list = by.get(pid);
    if (list) list.push(u);
    else by.set(pid, [u]);
  }
  return by;
}

/**
 * When a weekly card last showed real progress: added, edited or ticked Done.
 * Blocked cards don't count, and neither does the copy the Tuesday check-in
 * makes of an unfinished card (only a later edit to it does).
 */
export function cardActivity(u: Update): number | null {
  if (u.type === "blocker") return null;
  const created = ms(u.created_at);
  const updated = ms(u.updated_at);
  if (u.carried_from_id) return updated > created + 60_000 ? updated : null;
  return Math.max(created, Number.isNaN(updated) ? created : updated);
}

export type Health = {
  k: "healthy" | "at-risk" | "stuck" | "ack";
  label: string;
  days: number;
  inFirst?: boolean;
  last?: { at: number; what: string };
  band?: Band;
};

export const HEALTH_LABEL = { healthy: "On track", "at-risk": "At risk", stuck: "Stuck", ack: "Reason given" } as const;

export function band(c: AiConfig, w: number): Band {
  return c.bands.find((b) => b.upto == null || w <= b.upto) ?? c.bands[c.bands.length - 1];
}

export function lastActivity(db: DB, c: AiConfig, p: AiProject, cards: Update[] = []) {
  let at = ms(p.stage_entered_at);
  let what = `moved to ${p.stage}`;
  const log = ms(p.last_log_at);
  if (log > at) {
    at = log;
    what = "a comment";
  }
  for (const cm of commentsOf(db, p.id)) {
    const t = ms(cm.created_at);
    if (t > at) {
      at = t;
      what = `${(cm.person_id ? db.people[cm.person_id]?.name : cm.author_name)?.split(" ")[0] ?? "Someone"}'s comment`;
    }
  }
  if (c.weeklyActivity)
    for (const u of cards) {
      const t = cardActivity(u);
      if (t != null && t > at) {
        at = t;
        what = `${db.people[u.person_id]?.name.split(" ")[0] ?? "Someone"}'s weekly card`;
      }
    }
  return { at, what };
}

export function health(db: DB, c: AiConfig, p: AiProject, cards: Update[] = [], now = Date.now()): Health {
  if (p.stage === firstStage(c)) return { k: "healthy", label: HEALTH_LABEL.healthy, days: 0, inFirst: true };
  if (p.stuck_note) return { k: "ack", label: HEALTH_LABEL.ack, days: 0 };
  const last = lastActivity(db, c, p, cards);
  const n = (now - last.at) / DAY;
  const b = band(c, weight(c, p));
  const k = n < b.green ? "healthy" : n <= b.amber ? "at-risk" : "stuck";
  return { k, label: HEALTH_LABEL[k], days: Math.floor(n), last, band: b };
}

// Stats ----------------------------------------------------------------------------

export const deliveredAt = (c: AiConfig, p: AiProject, moves: AiMove[]) => {
  const m = [...moves].reverse().find((x) => x.to_stage === lastStage(c));
  return m ? ms(m.moved_at) : ms(p.stage_entered_at);
};

/** Everyone's load: full project weight for each person on it, everything not yet delivered (pitches included). */
export function workload(db: DB, c: AiConfig) {
  const open = allProjects(db).filter((p) => p.stage !== lastStage(c));
  const total = open.reduce((s, p) => s + weight(c, p), 0);
  const by = new Map<string, { who: Who; load: number }>();
  for (const p of open)
    for (const w of assignees(db, p)) {
      const key = w.name.split(" ")[0];
      const row = by.get(key) ?? { who: w, load: 0 };
      row.load += weight(c, p);
      by.set(key, row);
    }
  const rows = [...by.values()]
    .map((r) => ({ ...r, share: total ? (r.load / total) * 100 : 0 }))
    .map((r) => ({ ...r, hot: r.share > c.share }))
    .sort((a, b) => b.load - a.load);
  return { total, rows };
}

export const inRange = (day: string, from: string, to: string) => (!from || day >= from) && (!to || day <= to);

/** Next free code: one past the highest number ever used (old numbers included), never reused. */
export function nextCode(db: DB, prefix: string) {
  let max = 0;
  for (const p of Object.values(db.ai_projects))
    for (const code of [p.code, p.old_code]) {
      const n = Number(/(\d+)\s*$/.exec(code ?? "")?.[1]);
      if (n > max) max = n;
    }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

// Pitch stages: any number of open stages, then the two outcomes (won, lost) last.
export const pitchOpen = (c: AiConfig) => c.pitchStages.slice(0, -2);

/** Reasons offered when a pitch is won or lost (tick any). "Other" on its own still needs a note. Change here. */
export const WON_REASONS = ["Strong creative idea", "Fits their budget", "Fast turnaround", "AI / innovation edge", "Past work with us", "Strong strategy / insight", "Other"];
export const LOST_REASONS = ["Over their budget", "Client went in-house", "Went with another agency", "Timeline too long", "Creative didn't land", "Brief changed or cancelled", "No decision / went quiet", "Not keen on AI", "Other"];
/** A note is needed unless a listed reason (not just "Other") is ticked. */
export const outcomeNeedsNote = (tags: string[]) => !tags.some((t) => t !== "Other");

/** A stage's colour on the board: before the first approval stage orange, approval stages blue, after them purple, delivery green; pitches orange until won (green) or lost (red). */
export function stageTone(c: AiConfig, s: string, pitch: boolean): "warn" | "info" | "pp" | "ok" | "bad" {
  if (pitch && c.pitchStages.includes(s)) return s === c.pitchStages[c.pitchStages.length - 2] ? "ok" : s === c.pitchStages[c.pitchStages.length - 1] ? "bad" : "warn";
  const list = c.stages.map((x) => x.name);
  if (s === list[list.length - 1]) return "ok";
  if (c.stages.find((x) => x.name === s)?.gate) return "info";
  return list.indexOf(s) < c.stages.findIndex((x) => x.gate) ? "warn" : "pp";
}
export const pitchWon = (c: AiConfig) => c.pitchStages[c.pitchStages.length - 2];
export const pitchLost = (c: AiConfig) => c.pitchStages[c.pitchStages.length - 1];
export const isPitchOutcome = (c: AiConfig, s: string | null) => !!s && c.pitchStages.indexOf(s) >= c.pitchStages.length - 2;
