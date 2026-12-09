// Turns AI Creative Ops' data into Design team rows. Pure: used by the server
// import (Supabase) and by demo mode alike.
//
// Safe to run again: each project keeps the tracker's id, so a second import
// updates the same rows. Importing replaces an imported project's details,
// stage moves and log with what the tracker has now. Projects created on
// Design team are left alone.

import type { AiComment, AiMove, AiProject, AiPrice, DB, Person, ProjectKind } from "./types";

export type TrackerMove = { id: string; from_stage: string; to_stage: string; transitioned_at: string; note: string | null; assignee_name: string | null };
export type TrackerLog = { id: string; author_name: string | null; message: string; created_at: string };
export type TrackerProject = {
  id: string;
  project_id: string;
  goal_objective: string;
  product_type: string;
  add_on_packages: string[] | null;
  duration_target: string | null;
  art_direction: string | null;
  reference_link: string | null;
  current_stage: string;
  assignee_name: string | null;
  stage_entered_at: string;
  stuck_override_note: string | null;
  stuck_override_at: string | null;
  created_at: string;
  brought_in_sales: number | null;
  due_date: string | null;
  last_log_at: string | null;
  is_pitch: boolean;
  pitch_stage: string | null;
  is_gifted: boolean;
  logs: TrackerLog[];
  transitions: TrackerMove[];
};

export type ImportRows = {
  projects: AiProject[];
  moves: AiMove[];
  comments: AiComment[];
  prices: AiPrice[];
  /** Moves and comments on imported projects that the tracker no longer has. */
  staleMoves: string[];
  staleComments: string[];
  summary: { projects: number; pitches: number; moves: number; comments: number; renumbered: { was: string; now: string; title: string }[]; notOnTeam: string[] };
};

const split = (s: string | null | undefined) =>
  (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

/** Tracker names are first names ("Yen", "Ryann"): match each to a person on the team by first name. */
function matcher(people: Person[]) {
  const byFirst = new Map<string, string>();
  // Active people win over removed ones with the same first name.
  for (const p of [...people].sort((a, b) => Number(a.active) - Number(b.active))) byFirst.set(p.name.trim().split(/\s+/)[0].toLowerCase(), p.id);
  const unknown = new Set<string>();
  const resolve = (list: string[]) => {
    const ids: string[] = [];
    const rest: string[] = [];
    for (const n of list) {
      const id = byFirst.get(n.split(/\s+/)[0].toLowerCase());
      if (id) {
        if (!ids.includes(id)) ids.push(id);
      } else {
        rest.push(n);
        unknown.add(n);
      }
    }
    return { ids, rest };
  };
  return { resolve, unknown };
}

const codeNumber = (code: string | null | undefined) => Number(/(\d+)\s*$/.exec(code ?? "")?.[1] ?? 0);

export function trackerToRows(data: TrackerProject[], db: DB, prefix = "PROJ-"): ImportRows {
  const { resolve, unknown } = matcher(Object.values(db.people));
  const list = [...data].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const now = new Date().toISOString();

  // Numbers: the oldest project keeps a number used twice; the newer one gets the next free number.
  // A project imported before keeps the number it was given then.
  const existing = Object.values(db.ai_projects);
  const taken = new Map<string, string>(); // code -> project id
  for (const p of existing) if (!list.some((t) => t.id === p.id)) taken.set(p.code, p.id);
  let next = Math.max(0, ...existing.flatMap((p) => [codeNumber(p.code), codeNumber(p.old_code)]), ...list.map((t) => codeNumber(t.project_id))) + 1;
  const codeFor = new Map<string, { code: string; old: string | null }>();
  for (const t of list) {
    const before = db.ai_projects[t.id];
    if (before && !taken.has(before.code)) {
      codeFor.set(t.id, { code: before.code, old: before.old_code });
      taken.set(before.code, t.id);
    }
  }
  for (const t of list) {
    if (codeFor.has(t.id)) continue;
    let code = t.project_id;
    let old: string | null = null;
    if (taken.has(code)) {
      old = code;
      code = `${prefix}${String(next++).padStart(3, "0")}`;
    }
    taken.set(code, t.id);
    codeFor.set(t.id, { code, old });
  }

  const projects: AiProject[] = [];
  const moves: AiMove[] = [];
  const comments: AiComment[] = [];
  const prices: AiPrice[] = [];
  const renumbered: ImportRows["summary"]["renumbered"] = [];

  for (const t of list) {
    const before = db.ai_projects[t.id];
    const kind: ProjectKind = t.is_pitch ? "pitch" : t.is_gifted ? "gifted" : "project";
    const who = resolve(split(t.assignee_name));
    const { code, old } = codeFor.get(t.id)!;
    if (old) renumbered.push({ was: old, now: code, title: t.goal_objective });
    projects.push({
      id: t.id,
      code,
      old_code: old,
      source_id: t.id,
      title: t.goal_objective,
      kind,
      packages: [t.product_type, ...(t.add_on_packages ?? [])].filter(Boolean),
      assignee_ids: who.ids,
      assignee_names: who.rest,
      stage: t.current_stage,
      pitch_stage: t.is_pitch ? t.pitch_stage : null,
      stage_entered_at: t.stage_entered_at,
      due_date: t.due_date,
      brief_link: t.reference_link || null,
      duration_target: t.duration_target || null,
      art_direction: t.art_direction || null,
      stuck_note: t.stuck_override_note || null,
      stuck_note_at: t.stuck_override_at,
      last_log_at: t.last_log_at,
      team_id: before?.team_id ?? null,
      archived: false,
      // The tracker has no Dropped: a drop made here survives a re-import.
      dropped_at: before?.dropped_at ?? null,
      dropped_by: before?.dropped_by ?? null,
      drop_reason: before?.drop_reason ?? null,
      drop_note: before?.drop_note ?? null,
      // Won / lost reasons are only entered here; keep them.
      outcome_note: before?.outcome_note ?? null,
      outcome_by: before?.outcome_by ?? null,
      outcome_at: before?.outcome_at ?? null,
      outcome_tags: before?.outcome_tags ?? null,
      created_at: t.created_at,
      updated_at: now,
      created_by: before?.created_by ?? null,
      updated_by: null,
    });
    for (const m of t.transitions ?? []) {
      const taken = resolve(split(m.assignee_name));
      moves.push({
        id: m.id,
        project_id: t.id,
        from_stage: m.from_stage,
        to_stage: m.to_stage,
        moved_at: m.transitioned_at,
        taken_by_ids: taken.ids,
        taken_by_names: taken.rest,
        lead_approved: /lead approved/i.test(m.note ?? ""),
        created_at: m.transitioned_at,
        created_by: null,
      });
    }
    for (const l of t.logs ?? []) {
      const a = resolve(split(l.author_name));
      comments.push({
        id: l.id,
        project_id: t.id,
        person_id: a.ids[0] ?? null,
        author_name: a.ids[0] ? null : l.author_name,
        text: l.message,
        created_at: l.created_at,
        updated_at: l.created_at,
        created_by: null,
        updated_by: null,
      });
    }
    if (t.brought_in_sales != null) prices.push({ id: t.id, selling_price: Number(t.brought_in_sales), updated_at: now, updated_by: null });
  }

  const ids = new Set(list.map((t) => t.id));
  const keepMoves = new Set(moves.map((m) => m.id));
  const keepComments = new Set(comments.map((m) => m.id));
  return {
    projects,
    moves,
    comments,
    prices,
    staleMoves: Object.values(db.ai_project_moves).filter((m) => ids.has(m.project_id) && !keepMoves.has(m.id)).map((m) => m.id),
    staleComments: Object.values(db.ai_project_comments).filter((m) => ids.has(m.project_id) && !keepComments.has(m.id)).map((m) => m.id),
    summary: {
      projects: projects.filter((p) => p.kind !== "pitch").length,
      pitches: projects.filter((p) => p.kind === "pitch").length,
      moves: moves.length,
      comments: comments.length,
      renumbered,
      notOnTeam: [...unknown].sort(),
    },
  };
}
