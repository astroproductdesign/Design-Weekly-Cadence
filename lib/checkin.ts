// Tuesday check-in: on the meeting day the board moves on to the new week, and
// each person goes through their own Doing cards from the week that just ended.
// Done copies a card into the new week's Done, Not done carries it into Doing,
// Not needed leaves it behind. Last week's card stays where it was (history),
// with its status saying what was decided.

import { deleteRow, insertRow, patchRow, stableId } from "./store";
import type { DB, PlannedStatus, Update } from "./types";

/** The first week whose board gets a check-in (Nov Week 2, from Tue 10 Nov 2026), so nobody is asked about cards they already re-added by hand. */
export const CHECKIN_FROM = 89;

export type Answer = "done" | "not" | "drop";

const STATUS_OF: Record<Answer, PlannedStatus> = { done: "done", not: "carried_over", drop: "dropped" };

export function answerOf(u: Update): Answer | null {
  if (u.status === "done") return "done";
  if (u.status === "carried_over") return "not";
  if (u.status === "dropped") return "drop";
  return null;
}

/** The copy a check-in answer makes in the new week. Same id on every device, so answering twice never doubles it. */
export const copyId = (u: Update, into: number) => stableId("checkin", u.id, into);

/** Your Doing cards from week `from`, by project name then task name. */
export function checkinCards(db: DB, me: string, from: number): Update[] {
  const name = (u: Update) => db.projects[u.project_id]?.name ?? "";
  const task = (u: Update) => db.tasks[u.task_id]?.title ?? "";
  return Object.values(db.updates)
    .filter((u) => u.sprint_number === from && u.person_id === me && u.type === "planned")
    .sort((a, b) => name(a).localeCompare(name(b)) || task(a).localeCompare(task(b)) || a.created_at.localeCompare(b.created_at));
}

/** Cards still to answer. One already carried into the new week some other way counts as answered. */
export function unanswered(db: DB, cards: Update[], into: number): Update[] {
  const carried = new Set(Object.values(db.updates).filter((u) => u.sprint_number === into && u.carried_from_id).map((u) => u.carried_from_id));
  return cards.filter((u) => !answerOf(u) && !carried.has(u.id));
}

function stripAudit(u: Update) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { created_at, updated_at, created_by, updated_by, ...rest } = u;
  return rest;
}

/** Record an answer for last week's card `u`, making, changing or removing its copy in week `into`. */
export function answerCard(db: DB, u: Update, answer: Answer, into: number) {
  patchRow("updates", u.id, { status: STATUS_OF[answer] });
  const id = copyId(u, into);
  const copy = db.updates[id];
  if (answer === "drop") {
    if (copy) deleteRow("updates", id);
    return;
  }
  const shape = {
    type: answer === "done" ? ("done" as const) : ("planned" as const),
    status: answer === "done" ? null : ("not_started" as const),
    carry_count: answer === "done" ? u.carry_count : u.carry_count + 1,
  };
  if (copy) {
    patchRow("updates", id, shape);
    return;
  }
  const { images, ...rest } = stripAudit(u);
  insertRow("updates", {
    ...rest,
    ...shape,
    id,
    sprint_number: into,
    resolved: false,
    resolved_at: null,
    carried_from_id: u.id,
    // Only sent when there are pictures, so it still saves on a database without the column.
    ...(images?.length ? { images } : {}),
  });
}

/** Your open blockers and on-hold cards as of week `into` (raised then or still open from before): blockers first. */
export function reviewCards(db: DB, me: string, into: number): Update[] {
  return Object.values(db.updates)
    .filter((u) => u.person_id === me && u.type === "blocker" && !u.resolved && u.sprint_number <= into)
    .sort((a, b) => Number(!!a.on_hold) - Number(!!b.on_hold) || a.created_at.localeCompare(b.created_at));
}

/** Whether you've already been through this week's blocked / on-hold look (kept on this device only). */
const seenKey = (me: string, week: number) => `ci-review:${me}:${week}`;
export function reviewSeen(me: string, week: number): boolean {
  try {
    return localStorage.getItem(seenKey(me, week)) === "1";
  } catch {
    return false;
  }
}
export function setReviewSeen(me: string, week: number) {
  try {
    localStorage.setItem(seenKey(me, week), "1");
  } catch {
    // Private windows: it simply asks again next time.
  }
}

/** "From last week", "From 2 weeks ago" … for a card carried forward `count` times. */
export const carriedLabel = (count: number) => (count <= 1 ? "From last week" : `From ${count} weeks ago`);
