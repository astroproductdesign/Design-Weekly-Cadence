// Discord posts for Projects: what's switched on. The channel link itself is
// never here; it's kept on the server (see app/api/discord).

import type { DB } from "./types";

export const DISCORD_KEY = "discord";

export type DiscordEvent = "move" | "done" | "new" | "stuck" | "pitch" | "drop";

export type DiscordConfig = {
  on: boolean;
  events: Record<DiscordEvent, boolean>;
  /** Shown in Settings only: the link's last 4 characters, who set it and when. */
  tail: string | null;
  by: string | null;
  at: string | null;
};

export const DEFAULT_DISCORD: DiscordConfig = {
  on: true,
  // Stage moves are what the old tracker posted; Delivered gets its own post.
  events: { move: true, done: true, new: false, stuck: false, pitch: false, drop: false },
  tail: null,
  by: null,
  at: null,
};

export function discordConfig(db: DB): DiscordConfig {
  const saved = db.settings[DISCORD_KEY]?.value as Partial<DiscordConfig> | undefined;
  return { ...DEFAULT_DISCORD, ...(saved ?? {}), events: { ...DEFAULT_DISCORD.events, ...(saved?.events ?? {}) } };
}

/** A Discord channel webhook link (normal, PTB or Canary). */
export const isWebhook = (url: string) => /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+\/?$/.test(url.trim());
