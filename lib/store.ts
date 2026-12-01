"use client";

import { create } from "zustand";
import { createDemoBackend } from "./backend/demo";
import { createSupabaseBackend } from "./backend/supabase";
import type { AuthApi, Backend, Change } from "./backend/types";
import { currentSprintNumber, makeSprint, WEEKS_AHEAD } from "./sprint";
import { setUI, useUI } from "./ui-store";
import { emptyDB, type DB, type Person, type TableName, type Tables } from "./types";

const PERSON_KEY = "cadence-person";

const AUDITED = new Set<TableName>(["people", "projects", "tasks", "updates", "important_dates", "action_items", "ai_projects", "ai_project_comments"]);
/** Tables that only record who changed a row last (no created_*). */
const STAMPED = new Set<TableName>(["settings", "ai_project_prices", "ai_money"]);

type State = {
  ready: boolean;
  loadError: string | null;
  mode: Backend["mode"] | null;
  /** Email sign-in is on (the person comes from the session, not a tapped name). */
  authOn: boolean;
  /** Sign-in is on and this device has no session yet: show the sign-in screen. */
  needsLogin: boolean;
  db: DB;
  /** Sprint number the user is browsing on This Week (null = current). */
  viewSprint: number | null;
  currentPersonId: string | null;
  pendingWrites: number;
  lastSavedAt: number | null;
  saveError: string | null;
  /** Live link to everyone else's changes. */
  connection: "connecting" | "live" | "offline";
  /** New cards and tasks whose save failed: kept on screen with a Retry instead of vanishing on the next reload. */
  unsaved: Record<string, { table: "updates" | "tasks"; error: string }>;
  /** Projects is set up in the database (supabase/projects.sql has been run). */
  projectsReady: boolean;
};

let backend: Backend | null = null;
let unsubscribe: (() => void) | null = null;

export const useStore = create<State>(() => ({
  ready: false,
  loadError: null,
  mode: null,
  authOn: false,
  needsLogin: false,
  db: emptyDB(),
  viewSprint: null,
  currentPersonId: null,
  pendingWrites: 0,
  lastSavedAt: null,
  saveError: null,
  connection: "connecting",
  unsaved: {},
  projectsReady: true,
}));

const set = useStore.setState;
const get = useStore.getState;

function applyChange(change: Change) {
  set((s) => {
    const table = { ...s.db[change.table] } as Record<string, unknown>;
    if (change.type === "upsert") table[(change.row as { id: string }).id] = change.row;
    else delete table[change.id];
    return { db: { ...s.db, [change.table]: table } };
  });
}

// Rows with a save still in flight. Their local copy is the truth until the
// save lands, so live echoes and reloads can't roll them back.
const pending = new Map<string, number>();
const key = (table: TableName, id: string) => `${table}:${id}`;

type Stamped = { id: string; updated_at?: string; updated_by?: string | null };

/**
 * A change made somewhere else (another person, another tab). Everyone's
 * edits apply as they arrive; the only thing skipped is a late echo of my own
 * older save, which would briefly undo a newer one.
 */
function applyRemote(change: Change) {
  const id = change.type === "upsert" ? (change.row as Stamped).id : change.id;
  if (pending.has(key(change.table, id))) return;
  // It's on the server after all (or gone): nothing left to retry.
  if (get().unsaved[id]) forgetUnsaved(id);
  const local = get().db[change.table][id] as Stamped | undefined;
  if (change.type === "upsert") {
    const row = change.row as Stamped;
    const me = getCurrentPersonId();
    if (local?.updated_at && row.updated_at && row.updated_by === me && local.updated_by === me && Date.parse(row.updated_at) < Date.parse(local.updated_at)) return;
    // Someone else's new card: give it a little pop as it lands.
    if (!local && change.table === "updates" && row.updated_by !== me) flash(id);
    // Postgres leaves big columns it didn't touch (a card's pictures) out of a live update, so a card that just
    // moved to another task arrives without them. Keep what we already have for any field the update doesn't mention.
    if (local) {
      const merged = { ...local, ...change.row } as Tables[TableName] & { images?: string[] | null };
      // The column can't legitimately be empty-null, so a null or missing value means "not sent", not "cleared" ([] is cleared).
      const had = (local as { images?: string[] }).images;
      if ((change.table === "updates" || change.table === "ai_project_comments") && had && !merged.images) merged.images = had;
      change = { ...change, row: merged as Tables[TableName] };
    }
  }
  applyChange(change);
}

function flash(id: string) {
  setUI({ arrived: { ...useUI.getState().arrived, [id]: true } });
  setTimeout(() => {
    const rest = { ...useUI.getState().arrived };
    delete rest[id];
    setUI({ arrived: rest });
  }, 1600);
}

/** Reload everything (after a dropped connection or a failed save), keeping saves still in flight. */
async function resync() {
  if (!backend) return;
  try {
    const fresh = await backend.loadAll();
    const local = get().db;
    const keep = [...pending.keys(), ...Object.entries(get().unsaved).map(([id, u]) => key(u.table, id))];
    for (const k of keep) {
      const [table, id] = k.split(":") as [TableName, string];
      const rows = fresh[table] as Record<string, unknown>;
      const mine = (local[table] as Record<string, unknown>)[id];
      if (mine) rows[id] = mine;
      else delete rows[id];
    }
    if (await removedFromTeam(fresh)) return;
    set({ db: fresh, saveError: null });
  } catch {
    // Still offline; the next reconnect tries again.
  }
}

/** Fetch everything again (after a change made on the server, like an import). */
export function reloadAll() {
  return resync();
}

function pickBackend(): Backend {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const requireLogin = process.env.NEXT_PUBLIC_REQUIRE_LOGIN === "true";
  return url && key ? createSupabaseBackend(url, key, requireLogin) : createDemoBackend();
}

/** The sign-in calls, when email sign-in is on. */
export function getAuth(): AuthApi | undefined {
  return backend?.auth;
}

/**
 * Signed in, but no longer on the team (removed in Settings): the database now
 * shows them nothing. Sign them out so they land on the sign-in screen.
 */
async function removedFromTeam(db: DB): Promise<boolean> {
  const me = get().currentPersonId;
  if (!backend?.auth || !me || db.people[me]?.active) return false;
  await backend.auth.signOut();
  location.reload();
  return true;
}

/** Make sure every week up to two ahead exists. No cron needed. */
async function ensureSprints(db: DB) {
  const current = currentSprintNumber();
  const numbers = Object.values(db.sprints).map((s) => s.number);
  const latest = numbers.length ? Math.max(...numbers) : current - 1;
  for (let n = Math.max(latest + 1, current - 52); n <= current + WEEKS_AHEAD; n++) {
    const sprint = makeSprint(n);
    applyChange({ table: "sprints", type: "upsert", row: sprint });
    await backend!.upsert("sprints", sprint, { ignoreDuplicates: true });
  }
}

export async function initStore() {
  if (backend) return;
  backend = pickBackend();
  let personId: string | null = null;
  try {
    personId = localStorage.getItem(PERSON_KEY);
  } catch {}
  set({ mode: backend.mode, authOn: !!backend.auth, currentPersonId: personId });
  try {
    if (backend.auth) {
      // With sign-in on, who you are comes from the session, never from a saved name.
      personId = await backend.auth.currentPerson();
      set({ currentPersonId: personId });
      if (!personId) {
        // Before signing in, the database only shares names, roles and colours.
        const db = emptyDB();
        const t = new Date().toISOString();
        (await backend.auth.loginPeople()).forEach((p, i) => {
          db.people[p.id] = { id: p.id, name: p.name, role: p.role as Person["role"], blob_color: p.blob_color as Person["blob_color"], avatar_url: null, active: true, sort_order: i, created_at: t, updated_at: t, created_by: null, updated_by: null };
        });
        set({ db, needsLogin: true, ready: true });
        return;
      }
    }
    const db = await backend.loadAll();
    if (await removedFromTeam(db)) return;
    set({ db, projectsReady: !backend.missing.has("ai_projects") });
    let wasLive = false;
    unsubscribe = backend.subscribe(applyRemote, (status) => {
      set({ connection: status });
      // Back after a drop: fetch whatever changed while we weren't listening.
      if (status === "live" && wasLive) void resync();
      if (status === "live") wasLive = true;
    });
    await ensureSprints(db);
    set({ ready: true });
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 30_000) void resync();
    });
    addEventListener("online", () => void resync());
  } catch (e) {
    set({ loadError: e instanceof Error ? e.message : String(e) });
  }
}

export function teardownStore() {
  unsubscribe?.();
  unsubscribe = null;
  backend = null;
}

// Identity -------------------------------------------------------------------

/** The one place that knows who "I" am. Swap this for real sign-in later. */
export function getCurrentPersonId(): string | null {
  return get().currentPersonId;
}

/** Sign out. With sign-in on this ends the session; otherwise it just forgets the saved name. */
export async function signOut() {
  if (backend?.auth) {
    await backend.auth.signOut();
    location.reload();
  } else setCurrentPerson(null);
}

export function setCurrentPerson(id: string | null) {
  try {
    if (id) localStorage.setItem(PERSON_KEY, id);
    else localStorage.removeItem(PERSON_KEY);
  } catch {}
  set({ currentPersonId: id });
}

export function setViewSprint(n: number | null) {
  set({ viewSprint: n });
}

// Writes ---------------------------------------------------------------------

// The latest save for each row. Saves to one row go out in order, and a card
// waits for its task: a card sent before its brand-new task has landed is
// refused by the database (the task doesn't exist yet), which used to make
// freshly added cards vanish a moment later.
const inflight = new Map<string, Promise<void>>();

/** Rows that must be saved before this one. */
function needs(table: TableName, row: object): string[] {
  const taskId = table === "updates" ? (row as { task_id?: string }).task_id : undefined;
  return taskId ? [key("tasks", taskId)] : [];
}

async function track(table: TableName, id: string, work: () => Promise<void>, opts: { after?: string[]; insert?: boolean } = {}) {
  const k = key(table, id);
  pending.set(k, (pending.get(k) ?? 0) + 1);
  set((s) => ({ pendingWrites: s.pendingWrites + 1, saveError: null }));
  const done = () => {
    const left = (pending.get(k) ?? 1) - 1;
    if (left > 0) pending.set(k, left);
    else pending.delete(k);
  };
  const before = [k, ...(opts.after ?? [])].map((x) => inflight.get(x)).filter((p): p is Promise<void> => !!p);
  const run = (async () => {
    // A failed earlier save doesn't hold this one back; this one reports its own outcome.
    await Promise.all(before.map((p) => p.catch(() => {})));
    await work();
  })();
  inflight.set(k, run);
  try {
    await run;
    done();
    set((s) => ({ pendingWrites: s.pendingWrites - 1, lastSavedAt: Date.now() }));
  } catch (e) {
    done();
    const error = e instanceof Error ? e.message : "Couldn't save";
    set((s) => ({ pendingWrites: s.pendingWrites - 1, saveError: error }));
    // A new card (or its task) stays on screen, marked, so nothing typed is lost.
    if (opts.insert && (table === "updates" || table === "tasks")) set((s) => ({ unsaved: { ...s.unsaved, [id]: { table, error } } }));
    // Show what's really saved rather than a change that didn't stick.
    setTimeout(() => void resync(), 1500);
  } finally {
    if (inflight.get(k) === run) inflight.delete(k);
  }
}

function forgetUnsaved(id: string) {
  set((s) => {
    const rest = { ...s.unsaved };
    delete rest[id];
    return { unsaved: rest };
  });
}

/** Try a failed new card again (its task first, if that didn't save either), as it is now on screen. */
export function retryUnsaved(id: string) {
  const entry = get().unsaved[id];
  if (!entry) return;
  const row = get().db[entry.table][id];
  if (!row) return forgetUnsaved(id);
  const taskId = entry.table === "updates" ? (row as Tables["updates"]).task_id : null;
  if (taskId && get().unsaved[taskId]) retryUnsaved(taskId);
  forgetUnsaved(id);
  void track(entry.table, id, () => backend!.upsert(entry.table, row), { after: needs(entry.table, row), insert: true });
}

type NewRow<T extends TableName> = Omit<Tables[T], "created_at" | "updated_at" | "created_by" | "updated_by"> &
  Partial<Pick<Tables[T] & { created_at: string }, "created_at">>;

export function newId(): string {
  return crypto.randomUUID();
}

/**
 * The same uuid for the same inputs on every device. Used where two people
 * might do the same thing at once (like carrying a card into this week), so
 * both saves land on one row instead of making a duplicate.
 */
export function stableId(...parts: (string | number)[]): string {
  const text = parts.join("|");
  let hex = "";
  for (let seed = 0; seed < 4; seed++) {
    let h = 0x811c9dc5 ^ seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    hex += (h >>> 0).toString(16).padStart(8, "0");
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Insert a row. Audit fields (who/when) are filled in automatically. */
export function insertRow<T extends TableName>(table: T, row: NewRow<T>): Tables[T] {
  const now = new Date().toISOString();
  const me = getCurrentPersonId();
  const full = (
    AUDITED.has(table)
      ? { created_at: now, ...row, updated_at: now, created_by: me, updated_by: me }
      : STAMPED.has(table)
        ? { ...row, updated_at: now, updated_by: me }
        : table === "ai_project_moves"
          ? { created_at: now, created_by: me, ...row }
          : { created_at: now, ...row }
  ) as Tables[T];
  applyChange({ table, type: "upsert", row: full });
  void track(table, (full as { id: string }).id, () => backend!.upsert(table, full), { after: needs(table, full), insert: true });
  return full;
}

/** Update fields on a row; records who changed it and when. */
export function patchRow<T extends TableName>(table: T, id: string, patch: Partial<Tables[T]>) {
  const existing = get().db[table][id];
  if (!existing) return;
  const stamped: Partial<Tables[T]> =
    AUDITED.has(table) || STAMPED.has(table)
      ? { ...patch, updated_at: new Date().toISOString(), updated_by: getCurrentPersonId() }
      : patch;
  applyChange({ table, type: "upsert", row: { ...existing, ...stamped } as Tables[T] });
  // Only the changed fields are sent, so two people editing different parts
  // of the same row don't overwrite each other.
  void track(table, id, () => backend!.update(table, id, stamped), { after: needs(table, stamped) });
}

export function deleteRow(table: TableName, id: string) {
  if (get().unsaved[id]) forgetUnsaved(id);
  applyChange({ table, type: "delete", id });
  void track(table, id, () => backend!.remove(table, id));
}

/** Put back an exact row (used by Undo after a delete). */
export function restoreRow<T extends TableName>(table: T, row: Tables[T]) {
  applyChange({ table, type: "upsert", row });
  void track(table, (row as { id: string }).id, () => backend!.upsert(table, row));
}

/** Put back just these fields as they were (Undo after an edit or move), leaving anyone else's later edits alone. */
export function revertFields<T extends TableName>(table: T, before: Tables[T], fields: (keyof Tables[T])[]) {
  const patch: Partial<Tables[T]> = {};
  for (const f of fields) patch[f] = before[f];
  patchRow(table, (before as { id: string }).id, patch);
}

/** Insert-or-replace for key/value settings. */
export function saveSetting(id: string, value: unknown) {
  const row = { id, value, updated_at: new Date().toISOString(), updated_by: getCurrentPersonId() };
  applyChange({ table: "settings", type: "upsert", row });
  void track("settings", id, () => backend!.upsert("settings", row));
}
