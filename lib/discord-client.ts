"use client";

// The browser side of Discord posts: ask the server to post an update after a
// change has saved, and the Settings page's connect / test / disconnect.

import { DISCORD_KEY, discordConfig, type DiscordConfig } from "./discord";
import { getAuth, getCurrentPersonId, saveSetting, useStore } from "./store";

async function call(method: string, body?: object): Promise<{ ok: boolean; demo?: boolean; error?: string }> {
  const token = await getAuth()?.accessToken();
  try {
    const res = await fetch("/api/discord", {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as { demo?: boolean; error?: string };
    return { ok: res.ok && !json.error, demo: json.demo, error: json.error };
  } catch {
    return { ok: false, error: "Can't reach the server. Check your connection and try again." };
  }
}

const cfg = () => discordConfig(useStore.getState().db);
const connected = () => !!cfg().tail;

export function saveDiscord(patch: Partial<DiscordConfig>) {
  saveSetting(DISCORD_KEY, { ...cfg(), ...patch });
}

/**
 * Ask for an update to be posted. Waits a moment so the change has reached the
 * database first. Quiet on failure: a post never gets in the way of the work.
 */
export function notifyDiscord(type: "move" | "new" | "pitch" | "drop", id: string) {
  if (!connected() || !cfg().on || useStore.getState().mode !== "supabase") return;
  setTimeout(() => void call("POST", { type, id }), 2500);
}

const STUCK_AT = "discord-stuck-check";

/** Look for projects that have just turned Stuck: at most once an hour from each browser. */
export function checkStuck() {
  if (!connected() || useStore.getState().mode !== "supabase") return;
  try {
    if (Date.now() - Number(localStorage.getItem(STUCK_AT) ?? 0) < 3_600_000) return;
    localStorage.setItem(STUCK_AT, String(Date.now()));
  } catch {
    return;
  }
  void call("POST", { type: "stuck" });
}

export async function connectDiscord(url: string) {
  const r = await call("PUT", { url: url.trim() });
  if (r.ok) saveDiscord({ tail: url.trim().replace(/\/$/, "").slice(-4), by: getCurrentPersonId(), at: new Date().toISOString() });
  return r;
}

export async function disconnectDiscord() {
  const r = await call("DELETE");
  if (r.ok) saveDiscord({ tail: null, by: null, at: null });
  return r;
}

export const testDiscord = () => call("POST", { type: "test" });
