"use client";

// The "Import from AI Creative Ops" button. With the database, the server does
// the whole import (money included, whoever presses it). In demo mode the data
// is saved in this browser.

import { trackerToRows, type ImportRows, type TrackerProject } from "./tracker-import";
import { aiConfig } from "./projects";
import { deleteRow, getAuth, getCurrentPersonId, reloadAll, restoreRow, saveSetting, useStore } from "./store";
import type { PackageMoney } from "./types";

export const IMPORT_KEY = "ai_import";
export type ImportRecord = { at: string; by: string | null; summary: ImportRows["summary"] };

export async function importFromTracker(): Promise<{ summary?: ImportRows["summary"]; error?: string }> {
  const { mode } = useStore.getState();
  const token = await getAuth()?.accessToken();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  try {
    let summary: ImportRows["summary"];
    if (mode === "supabase") {
      const res = await fetch("/api/import/tracker", { method: "POST", headers });
      const body = (await res.json().catch(() => ({}))) as { summary?: ImportRows["summary"]; error?: string };
      if (!res.ok || !body.summary) return { error: body.error || "The import didn't finish." };
      summary = body.summary;
      await reloadAll();
    } else {
      const res = await fetch("/api/import/tracker", { headers });
      const body = (await res.json().catch(() => ({}))) as { data?: TrackerProject[]; money?: Record<string, PackageMoney>; error?: string };
      if (!res.ok || !body.data) return { error: body.error || "Couldn't read AI Creative Ops." };
      const db = useStore.getState().db;
      const rows = trackerToRows(body.data, db, aiConfig(db).prefix);
      rows.projects.forEach((r) => restoreRow("ai_projects", r));
      rows.moves.forEach((r) => restoreRow("ai_project_moves", r));
      rows.comments.forEach((r) => restoreRow("ai_project_comments", r));
      rows.prices.forEach((r) => restoreRow("ai_project_prices", r));
      rows.staleMoves.forEach((id) => deleteRow("ai_project_moves", id));
      rows.staleComments.forEach((id) => deleteRow("ai_project_comments", id));
      const money = db.ai_money.config;
      if ((!money || !Object.keys(money.packages ?? {}).length) && body.money)
        restoreRow("ai_money", { id: "config", roles: money?.roles ?? ["lead"], packages: body.money, updated_at: new Date().toISOString(), updated_by: getCurrentPersonId() });
      summary = rows.summary;
    }
    saveSetting(IMPORT_KEY, { at: new Date().toISOString(), by: getCurrentPersonId(), summary } satisfies ImportRecord);
    return { summary };
  } catch {
    return { error: "Can't reach the server. Check your connection and try again." };
  }
}
