// Server-only: posts project updates to the Discord channel. Messages are built
// here from the database (never from what the browser sends), carry no money,
// and can't ping anyone.

import type { SupabaseClient } from "@supabase/supabase-js";
import { discordConfig, type DiscordEvent } from "../discord";
import { aiConfig, assignees, cardsByProject, DAY, fmtDay, health, isPitchOutcome, lastStage, mainPackage, ms, names, pitchWon, takenBy, dayStart } from "../projects";
import { emptyDB, type AiMove, type AiProject, type DB, type TableName } from "../types";

type Sent = { moves?: string[]; news?: string[]; pitch?: Record<string, string>; stuck?: Record<string, string>; drops?: Record<string, string>; stuckSeeded?: boolean };
type Hook = { url: string; sent: Sent };

const FRESH = 15 * 60_000; // a move or new project older than this isn't posted
const KEEP = 300; // remembered ids per list

export async function loadHook(admin: SupabaseClient): Promise<Hook | null> {
  const { data } = await admin.from("discord_webhook").select("url, sent").eq("id", 1).maybeSingle();
  return (data as Hook | null) ?? null;
}

export async function saveSent(admin: SupabaseClient, sent: Sent) {
  await admin.from("discord_webhook").update({ sent }).eq("id", 1);
}

/** The tables a message needs, read with the service key. */
export async function loadDB(admin: SupabaseClient, tables: TableName[]): Promise<DB> {
  const db = emptyDB();
  await Promise.all(
    tables.map(async (t) => {
      const { data, error } = await admin.from(t).select("*");
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as { id: string }[]) (db[t] as Record<string, unknown>)[row.id] = row;
    }),
  );
  return db;
}

type Embed = { title: string; url?: string; description?: string; color: number; fields?: { name: string; value: string; inline: boolean }[] };

export async function post(url: string, body: { content?: string; embeds?: Embed[] }) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // allowed_mentions: names and titles can never turn into @everyone or pings.
    body: JSON.stringify({ username: "Astro Design Team", allowed_mentions: { parse: [] }, ...body }),
  });
  return res.ok;
}

/** Checks the link with Discord without posting anything. */
export async function linkWorks(url: string) {
  try {
    return (await fetch(url, { method: "GET" })).ok;
  } catch {
    return false;
  }
}

const COLOR = { drop: 0x6b6b70, move: 0x1473e6, done: 0x00c26e, new: 0x8b6ff0, stuck: 0xe5484d, won: 0x00c26e, lost: 0x8c8c8c };
const field = (name: string, value: string) => ({ name, value: value || "—", inline: true });
const head = (p: AiProject) => `${p.code} · ${p.title}`;
const link = (origin: string, p: AiProject) => `${origin}/projects?open=${encodeURIComponent(p.code)}`;
const due = (p: AiProject) => (p.due_date ? fmtDay(dayStart(p.due_date)) : "");
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function moveEmbed(db: DB, p: AiProject, m: AiMove, origin: string, delivered: boolean): Embed {
  const c = aiConfig(db);
  const who = names(takenBy(db, m));
  if (delivered) {
    const took = Math.max(1, Math.round((ms(m.moved_at) - ms(p.created_at)) / DAY));
    return {
      title: `🎉 ${head(p)} delivered`,
      url: link(origin, p),
      description: [mainPackage(c, p), `${days(took)} from brief`].filter(Boolean).join(" · "),
      color: COLOR.done,
      fields: [field("Team", names(assignees(db, p)) || who)],
    };
  }
  return {
    title: head(p),
    url: link(origin, p),
    description: `Moved to **${m.to_stage}** · from ${m.from_stage}${m.lead_approved ? " · Lead approved" : ""}`,
    color: COLOR.move,
    fields: [field("Picked up by", who), ...(p.due_date ? [field("Due", due(p))] : [])],
  };
}

function newEmbed(db: DB, p: AiProject, origin: string): Embed {
  const kind = p.kind === "pitch" ? "pitch" : p.kind === "gifted" ? "gifted project" : "project";
  return {
    title: `New ${kind} · ${head(p)}`,
    url: link(origin, p),
    description: p.packages.join(" + ") || undefined,
    color: COLOR.new,
    fields: [field("Assigned", names(assignees(db, p))), ...(p.due_date ? [field("Due", due(p))] : [])],
  };
}

/**
 * Post one update, if it's switched on and hasn't been posted yet.
 * "move" takes a stage move's id; "new" and "pitch" take a project id.
 */
export async function postEvent(admin: SupabaseClient, type: "move" | "new" | "pitch" | "drop", id: string, origin: string): Promise<string> {
  const hook = await loadHook(admin);
  if (!hook) return "not connected";
  const db = await loadDB(admin, ["settings", "people", "ai_projects", ...(type === "move" ? (["ai_project_moves"] as TableName[]) : [])]);
  const cfg = discordConfig(db);
  if (!cfg.on) return "paused";
  const c = aiConfig(db);
  const sent = hook.sent ?? {};
  const now = Date.now();
  let embed: Embed | null = null;
  let event: DiscordEvent;

  if (type === "move") {
    const m = db.ai_project_moves[id];
    const p = m && db.ai_projects[m.project_id];
    if (!m || !p || now - ms(m.moved_at) > FRESH || sent.moves?.includes(id)) return "skipped";
    const delivered = m.to_stage === lastStage(c);
    event = delivered && cfg.events.done ? "done" : "move";
    if (!cfg.events[event]) return "off";
    embed = moveEmbed(db, p, m, origin, event === "done");
    sent.moves = [...(sent.moves ?? []), id].slice(-KEEP);
  } else if (type === "new") {
    const p = db.ai_projects[id];
    event = "new";
    if (!p || now - ms(p.created_at) > FRESH || sent.news?.includes(id)) return "skipped";
    if (!cfg.events.new) return "off";
    embed = newEmbed(db, p, origin);
    sent.news = [...(sent.news ?? []), id].slice(-KEEP);
  } else if (type === "drop") {
    const p = db.ai_projects[id];
    event = "drop";
    if (!p?.dropped_at || now - ms(p.dropped_at) > FRESH || sent.drops?.[id] === p.dropped_at) return "skipped";
    if (!cfg.events.drop) return "off";
    const from = p.kind === "pitch" ? p.pitch_stage : p.stage;
    embed = {
      title: `Dropped · ${head(p)}`,
      url: link(origin, p),
      description: [`Stopped in **${from}**`, p.drop_reason].filter(Boolean).join(" · "),
      color: COLOR.drop,
      fields: [field("Why", (p.drop_note ?? "").slice(0, 300)), field("Was with", names(assignees(db, p)))],
    };
    sent.drops = { ...(sent.drops ?? {}), [id]: p.dropped_at };
  } else {
    const p = db.ai_projects[id];
    event = "pitch";
    if (!p || p.kind !== "pitch" || !isPitchOutcome(c, p.pitch_stage) || sent.pitch?.[id] === p.pitch_stage) return "skipped";
    if (!cfg.events.pitch) return "off";
    const won = p.pitch_stage === pitchWon(c);
    embed = { title: `Pitch ${won ? "won" : "lost"} · ${head(p)}`, url: link(origin, p), color: won ? COLOR.won : COLOR.lost, fields: [field("Led by", names(assignees(db, p))), ...(p.outcome_tags?.length || p.outcome_note ? [field("Why", [p.outcome_tags?.join(", "), p.outcome_note].filter(Boolean).join(" · ").slice(0, 300))] : [])] };
    sent.pitch = { ...(sent.pitch ?? {}), [id]: p.pitch_stage! };
  }

  // Remember first, so two people pressing at once don't both post it.
  await saveSent(admin, sent);
  return (await post(hook.url, { embeds: [embed] })) ? "posted" : "discord refused";
}

/**
 * Projects that have just turned Stuck. Each is posted once, and again only if
 * it gets going and then goes quiet again. The first check only takes note of
 * what's already stuck, so connecting doesn't flood the channel.
 */
export async function postStuck(admin: SupabaseClient, origin: string): Promise<string> {
  const hook = await loadHook(admin);
  if (!hook) return "not connected";
  const db = await loadDB(admin, ["settings", "people", "ai_projects", "ai_project_moves", "ai_project_comments", "tasks", "updates"]);
  const cfg = discordConfig(db);
  const c = aiConfig(db);
  const cards = cardsByProject(db);
  const sent = hook.sent ?? {};
  const was = sent.stuck ?? {};
  const now = Date.now();
  const stuck: Record<string, string> = {};
  const fresh: Embed[] = [];
  for (const p of Object.values(db.ai_projects)) {
    if (p.archived || p.dropped_at || p.stage === lastStage(c)) continue;
    const h = health(db, c, p, cards.get(p.id) ?? [], now);
    if (h.k !== "stuck" || !h.last) continue;
    const key = String(h.last.at);
    stuck[p.id] = key;
    if (was[p.id] === key) continue;
    fresh.push({ title: `${head(p)} is stuck`, url: link(origin, p), description: `Quiet for ${days(h.days)} in ${p.stage}`, color: COLOR.stuck, fields: [field("With", names(assignees(db, p)))] });
  }
  const post_ = sent.stuckSeeded && cfg.on && cfg.events.stuck;
  await saveSent(admin, { ...sent, stuck, stuckSeeded: true });
  if (!post_ || !fresh.length) return "nothing new";
  // Discord takes up to 10 embeds per message.
  for (let i = 0; i < fresh.length; i += 10) await post(hook.url, { embeds: fresh.slice(i, i + 10) });
  return `posted ${fresh.length}`;
}
