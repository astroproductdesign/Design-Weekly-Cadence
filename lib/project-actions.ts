// Writes for Projects. Same store as the weekly board, so every change saves
// as you go and appears live for everyone.

import { notifyDiscord } from "./discord-client";
import { AI_CONFIG_KEY, aiConfig, firstStage, isPitchOutcome, nextCode, stageNames, type AiConfig } from "./projects";
import { deleteRow, getCurrentPersonId, insertRow, newId, patchRow, restoreRow, saveSetting, useStore } from "./store";
import type { AiComment, AiMoney, AiProject, PackageMoney, ProjectKind, Role } from "./types";

const db = () => useStore.getState().db;

export function saveAiConfig(patch: Partial<AiConfig>) {
  // Only what's been changed from the defaults is stored, so new defaults still reach untouched settings.
  const saved = (db().settings[AI_CONFIG_KEY]?.value as Partial<AiConfig> | undefined) ?? {};
  saveSetting(AI_CONFIG_KEY, { ...saved, ...patch });
}

export function createProject(input: {
  kind: ProjectKind;
  title: string;
  packages: string[];
  assigneeIds: string[];
  briefLink: string | null;
  due: string | null;
  /** Started from a stage on the board: that stage (or pitch stage) instead of the first. */
  stage?: string | null;
  pitchStage?: string | null;
}): AiProject {
  const c = aiConfig(db());
  const now = new Date().toISOString();
  const row = insertRow("ai_projects", {
    id: newId(),
    code: nextCode(db(), c.prefix),
    old_code: null,
    source_id: null,
    title: input.title.trim(),
    kind: input.kind,
    packages: input.packages,
    assignee_ids: input.assigneeIds,
    assignee_names: [],
    stage: input.stage && stageNames(c).includes(input.stage) ? input.stage : firstStage(c),
    pitch_stage: input.kind === "pitch" ? (input.pitchStage && c.pitchStages.includes(input.pitchStage) ? input.pitchStage : (c.pitchStages[0] ?? null)) : null, // the first open pitch stage
    stage_entered_at: now,
    due_date: input.kind === "pitch" ? null : input.due,
    brief_link: input.briefLink?.trim() || null,
    duration_target: null,
    art_direction: null,
    stuck_note: null,
    stuck_note_at: null,
    last_log_at: null,
    team_id: null,
    archived: false,
    dropped_at: null,
    dropped_by: null,
    drop_reason: null,
    drop_note: null,
  });
  notifyDiscord("new", row.id);
  return row;
}

export function updateProject(p: AiProject, patch: Partial<AiProject>) {
  patchRow("ai_projects", p.id, patch);
}

/** A stage move: who takes it next, and the lead's approval when leaving a gate forward. */
export function moveProject(p: AiProject, to: string, takenBy: string[], leadApproved: boolean) {
  const now = new Date().toISOString();
  const move = insertRow("ai_project_moves", {
    id: newId(),
    project_id: p.id,
    from_stage: p.stage,
    to_stage: to,
    moved_at: now,
    taken_by_ids: takenBy,
    taken_by_names: [],
    lead_approved: leadApproved,
  });
  patchRow("ai_projects", p.id, { stage: to, stage_entered_at: now, assignee_ids: takenBy, assignee_names: [], stuck_note: null, stuck_note_at: null });
  notifyDiscord("move", move.id);
}

/** Drop part-way: a preset reason and a note are both required by the form. The stage is kept, so it can be restored. */
export function dropProject(p: AiProject, reason: string, note: string) {
  patchRow("ai_projects", p.id, { dropped_at: new Date().toISOString(), dropped_by: getCurrentPersonId(), drop_reason: reason, drop_note: note.trim(), stuck_note: null, stuck_note_at: null });
  notifyDiscord("drop", p.id);
}

/** Back to the stage it was dropped from. Counts as fresh activity, so it isn't stuck straight away. */
export function restoreProject(p: AiProject) {
  patchRow("ai_projects", p.id, { dropped_at: null, dropped_by: null, drop_reason: null, drop_note: null, stage_entered_at: new Date().toISOString() });
}

/**
 * Change a pitch's stage. Won or Lost needs the reason (the dialog asks for it);
 * moving back to an open stage clears it, since the pitch is undecided again.
 */
export function setPitchStage(p: AiProject, stage: string, note?: string, tags?: string[]) {
  const outcome = isPitchOutcome(aiConfig(db()), stage);
  const why = outcome
    ? { outcome_note: note?.trim() || null, outcome_by: getCurrentPersonId(), outcome_at: new Date().toISOString(), ...(tags?.length ? { outcome_tags: tags } : p.outcome_tags?.length ? { outcome_tags: null } : {}) }
    : p.outcome_note || p.outcome_at || p.outcome_tags?.length
      ? { outcome_note: null, outcome_by: null, outcome_at: null, ...(p.outcome_tags?.length ? { outcome_tags: null } : {}) }
      : {};
  patchRow("ai_projects", p.id, { pitch_stage: stage, ...why });
  if (stage !== p.pitch_stage && outcome) notifyDiscord("pitch", p.id);
}

/**
 * Add or change the reason on a pitch that's already won or lost. Keeps
 * outcome_at as it is: that's the day it was decided (the Gantt ends the bar there).
 */
export function setOutcomeNote(p: AiProject, note: string, tags: string[]) {
  patchRow("ai_projects", p.id, { outcome_note: note.trim() || null, outcome_by: getCurrentPersonId(), ...(tags.length || p.outcome_tags?.length ? { outcome_tags: tags.length ? tags : null } : {}) });
}

export function setStuckNote(p: AiProject, note: string | null) {
  patchRow("ai_projects", p.id, { stuck_note: note?.trim() || null, stuck_note_at: note ? new Date().toISOString() : null });
}

export function addComment(p: AiProject, text: string, images: string[] = []) {
  insertRow("ai_project_comments", {
    id: newId(),
    project_id: p.id,
    person_id: getCurrentPersonId(),
    author_name: null,
    text: text.trim(),
    // Only sent when there are pictures, so comments still save before the column exists.
    ...(images.length ? { images } : {}),
  });
}

export function editComment(c: AiComment, patch: Pick<Partial<AiComment>, "text" | "images">) {
  patchRow("ai_project_comments", c.id, patch);
}

/** Delete a comment; Undo puts it back. */
export function deleteComment(c: AiComment) {
  deleteRow("ai_project_comments", c.id);
  return () => restoreRow("ai_project_comments", c);
}

export function deleteProject(p: AiProject) {
  const d = db();
  for (const t of Object.values(d.tasks)) if (t.ai_project_id === p.id) patchRow("tasks", t.id, { ai_project_id: null });
  // The database removes its moves, log and price with it; mirror that here.
  useStore.setState((s) => {
    const keep = <T extends { project_id?: string; id: string }>(rows: Record<string, T>) =>
      Object.fromEntries(Object.entries(rows).filter(([, r]) => r.project_id !== p.id && r.id !== p.id));
    return { db: { ...s.db, ai_project_moves: keep(s.db.ai_project_moves), ai_project_comments: keep(s.db.ai_project_comments), ai_project_prices: keep(s.db.ai_project_prices) } };
  });
  deleteRow("ai_projects", p.id);
}

/** Selling price; null goes back to the suggested minimum price. */
export function setPrice(p: AiProject, value: number | null) {
  if (db().ai_project_prices[p.id]) patchRow("ai_project_prices", p.id, { selling_price: value });
  else insertRow("ai_project_prices", { id: p.id, selling_price: value });
}

function saveMoney(patch: Partial<AiMoney>) {
  const row = db().ai_money.config;
  if (row) patchRow("ai_money", "config", patch);
  else insertRow("ai_money", { id: "config", roles: ["lead"], packages: {}, ...patch });
}

export function savePackageMoney(packages: Record<string, PackageMoney>) {
  saveMoney({ packages });
}

export function saveMoneyRoles(roles: Role[]) {
  saveMoney({ roles: Array.from(new Set<Role>(["lead", ...roles])) });
}

/** Point a weekly task at a project (or unlink it). */
export function linkTask(taskId: string, projectId: string | null) {
  patchRow("tasks", taskId, { ai_project_id: projectId });
}
