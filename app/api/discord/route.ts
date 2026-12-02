import { isWebhook } from "@/lib/discord";
import { caller, canManage, loginRequired } from "@/lib/server/notion";
import { clients, reply } from "@/lib/server/otp";
import { linkWorks, loadHook, post, postEvent, postStuck } from "@/lib/server/discord";

// Discord posts for Projects. The channel link is saved here and never sent
// back to the browser. Design lead and admins connect it; anyone signed in can
// ask for an update to be posted (the server decides what, if anything, posts).

const notAllowed = () => reply({ error: "Only the design lead or an admin can change Discord." }, 403);
const notSetUp = (e: { message?: string } | null) =>
  reply({ error: e?.message?.includes("discord_webhook") ? "Run supabase/projects.sql in Supabase first (it adds where the link is kept)." : "Couldn't save. Try again." }, 500);

/** Connect: check the link with Discord, then keep it. */
export async function PUT(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { url?: unknown };
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!isWebhook(url)) return reply({ error: "That isn't a Discord webhook link. It starts with https://discord.com/api/webhooks/" }, 400);
  const c = clients();
  if (!c) return reply({ ok: true, demo: true });
  const me = await caller(request, c.admin);
  if (loginRequired() ? !canManage(me) : false) return notAllowed();
  if (!(await linkWorks(url))) return reply({ error: "Discord didn't recognise that link. Copy it again from the channel's Integrations → Webhooks." }, 400);
  const { error } = await c.admin.from("discord_webhook").upsert({ id: 1, url, set_by: me?.id ?? null, set_at: new Date().toISOString() });
  return error ? notSetUp(error) : reply({ ok: true });
}

/** Disconnect: forget the link. */
export async function DELETE(request: Request) {
  const c = clients();
  if (!c) return reply({ ok: true, demo: true });
  if (loginRequired() && !canManage(await caller(request, c.admin))) return notAllowed();
  const { error } = await c.admin.from("discord_webhook").delete().eq("id", 1);
  return error ? notSetUp(error) : reply({ ok: true });
}

/** { type: "test" } | { type: "move", id } | { type: "new" | "pitch" | "drop", id } | { type: "stuck" } */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { type?: unknown; id?: unknown };
  const c = clients();
  if (!c) return reply({ ok: true, demo: true });
  const me = await caller(request, c.admin);
  if (loginRequired() && !me) return reply({ error: "Sign in first." }, 401);
  const origin = new URL(request.url).origin;
  try {
    if (body.type === "test") {
      if (loginRequired() && !canManage(me)) return notAllowed();
      const hook = await loadHook(c.admin);
      if (!hook) return reply({ error: "Connect a channel first." }, 400);
      const ok = await post(hook.url, { content: "✅ Astro Design Team is connected. Project updates will post in this channel." });
      return ok ? reply({ ok: true }) : reply({ error: "Discord refused the message. The webhook may have been deleted: replace the link." }, 502);
    }
    if (body.type === "stuck") return reply({ result: await postStuck(c.admin, origin) });
    if ((body.type === "move" || body.type === "new" || body.type === "pitch" || body.type === "drop") && typeof body.id === "string")
      return reply({ result: await postEvent(c.admin, body.type, body.id, origin) });
    return reply({ error: "Unknown request." }, 400);
  } catch {
    // Projects not set up yet, or Discord unreachable: never get in the way of the move itself.
    return reply({ result: "failed" });
  }
}
