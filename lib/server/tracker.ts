// Server-only: reading AI Creative Ops for the import, and the package money
// the tracker uses. Money defaults live here (not in the browser bundle), so
// only people allowed to see money ever get them, through the database.

import type { PackageMoney } from "../types";
import type { TrackerProject } from "../tracker-import";

const TRACKER = process.env.AI_OPS_TRACKER_URL || "https://ai-creative-ops-tracker.vercel.app";

/** Baseline cost and minimum price per package (RM), the tracker's values. */
export const DEFAULT_PACKAGE_MONEY: Record<string, PackageMoney> = {
  "Visual Lite": { cost: 1502, min: 3000 },
  Scale: { cost: 2486, min: 5000 },
  Localisation: { cost: 1963, min: 3000 },
  "Film Lite": { cost: 5903, min: 9000 },
  "AI Talent Lite": { cost: 1979, min: 5000 },
  "AI Sound Premium": { cost: 2484, min: 5000 },
  "Visual Premium": { cost: 3502, min: 5000 },
  "Concept + Narrative + Storyboard": { cost: 4162, min: 7000 },
  "Film Premium": { cost: 7512, min: 16000 },
  "Film Hero + KV System": { cost: 10037, min: 21000 },
  "AI Talent Premium": { cost: 6525, min: 20000 },
  "KULT: Plug Bundle": { cost: 12835, min: 26000 },
  "KULT: Launch Hero Bundle": { cost: 17314, min: 35000 },
  "KULT: Build Bundle": { cost: 16802, min: 43000 },
};

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${TRACKER}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`AI Creative Ops answered ${res.status} for ${path.split("/").slice(0, 3).join("/")}`);
  return (await res.json()) as T;
}

/** Every project and pitch with its stage moves and log. */
export async function fetchTracker(): Promise<TrackerProject[]> {
  const list = await get<Omit<TrackerProject, "logs" | "transitions">[]>("/api/projects");
  return Promise.all(
    list.map(async (p) => {
      const [logs, transitions] = await Promise.all([get<TrackerProject["logs"]>(`/api/projects/${p.id}/logs`), get<TrackerProject["transitions"]>(`/api/projects/${p.id}/transitions`)]);
      return { ...p, logs, transitions } as TrackerProject;
    }),
  );
}
