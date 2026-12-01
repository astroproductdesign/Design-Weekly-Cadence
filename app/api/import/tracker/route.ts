import { canManage, caller, loginRequired } from "@/lib/server/notion";
import { clients, reply } from "@/lib/server/otp";
import { DEFAULT_PACKAGE_MONEY, fetchTracker } from "@/lib/server/tracker";
import { aiConfig } from "@/lib/projects";
import { trackerToRows } from "@/lib/tracker-import";
import { emptyDB, type DB, type TableName } from "@/lib/types";

// Copy everything from AI Creative Ops into Design team. Design lead and admins only.

async function allowed(request: Request) {
  const c = clients();
  if (!loginRequired()) return true;
  if (!c) return false;
  return canManage(await caller(request, c.admin));
}

/** Demo mode (no database): hand the tracker's data to the browser, which saves it locally. */
export async function GET(request: Request) {
  if (!(await allowed(request))) return reply({ error: "Only the design lead or an admin can import." }, 403);
  if (clients()) return reply({ error: "Use the import button: it saves straight to the database." }, 400);
  try {
    return reply({ data: await fetchTracker(), money: DEFAULT_PACKAGE_MONEY });
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "Couldn't read AI Creative Ops." }, 502);
  }
}

/** With the database: read the tracker and save it all here, money included. */
export async function POST(request: Request) {
  const c = clients();
  if (!c) return reply({ error: "The server isn't connected to the database." }, 503);
  if (!(await allowed(request))) return reply({ error: "Only the design lead or an admin can import." }, 403);
  const db = emptyDB();
  const load = async (table: TableName, columns = "*") => {
    const { data, error } = await c.admin.from(table).select(columns);
    if (error) throw new Error(table.startsWith("ai_") ? "Projects isn't set up in the database yet. Run supabase/projects.sql first." : error.message);
    for (const row of (data ?? []) as unknown as { id: string }[]) (db[table] as Record<string, unknown>)[row.id] = row;
  };
  try {
    await Promise.all([load("people", "id, name, active"), load("ai_projects"), load("ai_project_moves", "id, project_id"), load("ai_project_comments", "id, project_id"), load("ai_money"), load("settings", "id, value")]);
    // New projects get the ID prefix set in Settings (PROJ- if none).
    const rows = trackerToRows(await fetchTracker(), db as DB, aiConfig(db as DB).prefix);
    const write = async (table: TableName, list: object[]) => {
      if (!list.length) return;
      const { error } = await c.admin.from(table).upsert(list as never);
      if (error) throw new Error(`Saving ${table}: ${error.message}`);
    };
    const remove = async (table: TableName, ids: string[]) => {
      if (!ids.length) return;
      const { error } = await c.admin.from(table).delete().in("id", ids);
      if (error) throw new Error(`Tidying ${table}: ${error.message}`);
    };
    await write("ai_projects", rows.projects);
    await Promise.all([write("ai_project_moves", rows.moves), write("ai_project_comments", rows.comments), write("ai_project_prices", rows.prices)]);
    await Promise.all([remove("ai_project_moves", rows.staleMoves), remove("ai_project_comments", rows.staleComments)]);
    // Package costs and minimum prices: filled in the first time only, so edits in Settings are kept.
    const money = db.ai_money.config;
    if (!money || !Object.keys(money.packages ?? {}).length) {
      const { error } = await c.admin.from("ai_money").upsert({ id: "config", packages: DEFAULT_PACKAGE_MONEY } as never);
      if (error) throw new Error(`Saving package prices: ${error.message}`);
    }
    return reply({ ok: true, summary: rows.summary });
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "The import didn't finish." }, 502);
  }
}
