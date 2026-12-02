"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowsLeftRight,
  CloudArrowDown,
  Database,
  DiscordLogo,
  FlowArrow,
  Heartbeat,
  Kanban,
  ListChecks,
  Package,
  PencilSimple,
  Plus,
  ShieldCheck,
  Trash,
  Users,
  X,
  type Icon,
} from "@phosphor-icons/react";
import { discordConfig, isWebhook, type DiscordEvent } from "@/lib/discord";
import { connectDiscord, disconnectDiscord, saveDiscord, testDiscord } from "@/lib/discord-client";
import { IMPORT_KEY, importFromTracker, type ImportRecord } from "@/lib/import-client";
import { saveAiConfig, saveMoneyRoles, savePackageMoney } from "@/lib/project-actions";
import { fmtTime, ms, pitchLost, pitchOpen, pitchWon, stageNames, type AiConfig, type PackageCfg } from "@/lib/projects";
import { activePeople } from "@/lib/queries";
import { patchRow } from "@/lib/store";
import type { Role } from "@/lib/types";
import { ActionMenu, ConfirmDialog, HealthBadge, WeightPill, NotSetUp, NumberField, Switch, TextField, useProjectData, type MenuItem, type ProjectData } from "../projects/common";
import { BoardSettings } from "../Settings";
import { showToast } from "../Toaster";
import { cx } from "../ui";

type Section = "people" | "access" | "teams" | "packages" | "stages" | "health" | "rules" | "data" | "discord";

const GROUPS: { title: string; items: { key: Section; label: string; icon: Icon }[] }[] = [
  { title: "Team", items: [{ key: "people", label: "People", icon: Users }, { key: "access", label: "Roles & access", icon: ShieldCheck }] },
  { title: "Weekly tasks", items: [{ key: "teams", label: "Teams", icon: Kanban }] },
  {
    title: "Projects",
    items: [
      { key: "packages", label: "Packages & prices", icon: Package },
      { key: "stages", label: "Stages & approvals", icon: FlowArrow },
      { key: "health", label: "Health & signals", icon: Heartbeat },
      { key: "rules", label: "Project rules", icon: ListChecks },
    ],
  },
  { title: "Workspace", items: [{ key: "data", label: "Data & import", icon: Database }, { key: "discord", label: "Discord", icon: DiscordLogo }] },
];
const ALL = GROUPS.flatMap((g) => g.items.map((i) => i.key));
const ROLE_LABEL: Record<Role, string> = { lead: "Design lead", admin: "Admin", member: "Member" };
const ROLES: Role[] = ["lead", "admin", "member"];

// The open section lives in the address (#people), so Back and shared links work.
const subscribe = (cb: () => void) => {
  addEventListener("hashchange", cb);
  return () => removeEventListener("hashchange", cb);
};
const readHash = () => location.hash.slice(1);

// Building blocks: every section uses the same header, cards and rows. -------------------

function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="s-head">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </header>
  );
}

function Card({ title, desc, action, children, flush }: { title?: string; desc?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className={cx("s-card", flush && "flush")}>
      {(title || action) && (
        <div className="s-card-head">
          <div>
            {title && <h3>{title}</h3>}
            {desc && <p>{desc}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Label and help on the left, the control on the right. */
function Row({ label, desc, children }: { label: ReactNode; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="s-row">
      <div className="s-row-text">
        <b>{label}</b>
        {desc && <p>{desc}</p>}
      </div>
      {children && <div className="s-row-ctl">{children}</div>}
    </div>
  );
}

const Unit = ({ children }: { children: ReactNode }) => <span className="s-unit">{children}</span>;

// Page ----------------------------------------------------------------------------------

export function SettingsPage() {
  const d = useProjectData();
  const hash = useSyncExternalStore(subscribe, readHash, () => "");
  const section: Section = ALL.includes(hash as Section) ? (hash as Section) : "people";
  if (!d.me) return null;
  if (!d.manage)
    return (
      <div className="wrap xp">
        <div className="lockbox">
          <h3>Settings is for the design lead and admins</h3>
          <p className="meta">Pick your colour from your name in the top right.</p>
          <Link href="/" className="btn btn-secondary btn-sm">
            Back to Weekly tasks
          </Link>
        </div>
      </div>
    );
  const projectSection = ["packages", "stages", "health", "rules"].includes(section);
  return (
    <div className="wrap xp settings">
      <div className="s-page-head">
        <Link href="/" className="s-back">
          <ArrowLeft /> Weekly tasks
        </Link>
        <h1>Settings</h1>
        <p className="meta">Changes save as you go and apply for everyone straight away.</p>
      </div>
      <div className="s-layout">
        <nav className="s-nav" aria-label="Settings sections">
          {GROUPS.map((g) => (
            <div key={g.title} className="s-nav-group">
              <span className="s-nav-title">{g.title}</span>
              {g.items.map(({ key, label, icon: I }) => (
                <a key={key} href={`#${key}`} className="s-nav-item" aria-current={section === key ? "page" : undefined}>
                  <I weight={section === key ? "fill" : "regular"} />
                  {label}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="s-content">
          {section === "people" && (
            <>
              <SectionHead title="People">Everyone who signs in to Astro Design Team. Their role decides what else they can open (see Roles &amp; access). Removing someone keeps their cards and history.</SectionHead>
              <BoardSettings tab="people" />
            </>
          )}
          {section === "teams" && (
            <>
              <SectionHead title="Teams">
                The lanes on the Weekly tasks board. Click a tile to upload a logo; the colour shows as a band on each card. The pin keeps an ongoing team on the board even in a week with no cards.
              </SectionHead>
              <BoardSettings tab="projects" />
            </>
          )}
          {section === "access" && <Access d={d} />}
          {projectSection && !d.ready && <NotSetUp />}
          {projectSection && d.ready && (
            <>
              {section === "packages" && <Packages d={d} />}
              {section === "stages" && <Stages d={d} />}
              {section === "health" && <HealthSettings d={d} />}
              {section === "rules" && <Rules d={d} />}
              <p className="s-foot">Defaults are the AI Creative Ops tracker&apos;s own values.</p>
            </>
          )}
          {section === "data" && <Data d={d} />}
          {section === "discord" && <Discord d={d} />}
        </div>
      </div>
    </div>
  );
}

// Roles & access ------------------------------------------------------------------------

function Access({ d }: { d: ProjectData }) {
  const { c, db, me } = d;
  const people = activePeople(db);
  const isLead = me?.role === "lead";
  const moneyRoles: Role[] | null = d.money ? d.money.roles : null;
  type Perm = { key: string; label: string; desc: string; has: (r: Role) => boolean; set: ((r: Role, on: boolean) => void) | null; note?: string };
  const perms: Perm[] = [
    { key: "base", label: "Weekly tasks, Present and Projects", desc: "See, add and move projects; add cards.", has: () => true, set: null },
    {
      key: "stats",
      label: "Stats",
      desc: "Overview, Team and History.",
      has: (r) => r === "lead" || c.statsRoles.includes(r),
      set: (r, on) => saveAiConfig({ statsRoles: on ? Array.from(new Set([...c.statsRoles, r])) : c.statsRoles.filter((x) => x !== r) }),
    },
    {
      key: "money",
      label: "Financials and prices",
      desc: "Costs, selling prices and margins, wherever they appear. Locked in the database.",
      has: (r) => (moneyRoles ?? ["lead"]).includes(r),
      set: moneyRoles && isLead ? (r, on) => saveMoneyRoles(on ? [...moneyRoles, r] : moneyRoles.filter((x) => x !== r)) : null,
      note: !moneyRoles ? "Only the design lead can see or change this." : !isLead ? "Only the design lead can change this." : undefined,
    },
    { key: "settings", label: "Settings", desc: "This page.", has: (r) => r !== "member", set: null },
  ];
  return (
    <>
      <SectionHead title="Roles & access">What each role can open. The design lead always keeps every permission. Change someone&apos;s role in People.</SectionHead>
      <Card flush>
        <div className="s-table-wrap">
          <table className="s-table s-matrix">
            <thead>
              <tr>
                <th>Permission</th>
                {ROLES.map((r) => (
                  <th key={r} className="c">
                    {ROLE_LABEL[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {perms.map((p) => (
                <tr key={p.key}>
                  <td>
                    <b>{p.label}</b>
                    <p>
                      {p.desc}
                      {p.note && <span className="s-note"> {p.note}</span>}
                    </p>
                  </td>
                  {ROLES.map((r) => (
                    <td key={r} className="c">
                      <input
                        type="checkbox"
                        className="s-check"
                        aria-label={`${ROLE_LABEL[r]}: ${p.label}`}
                        checked={p.has(r)}
                        disabled={!p.set || r === "lead"}
                        onChange={(e) => p.set?.(r, e.target.checked)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="s-who">
                <td>
                  <b>Who has this role</b>
                </td>
                {ROLES.map((r) => (
                  <td key={r} className="c meta">
                    {people
                      .filter((p) => p.role === r)
                      .map((p) => p.name.split(" ")[0])
                      .join(", ") || "Nobody"}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Sign-in">
        <Row
          label="Email code"
          desc={d.mode === "demo" ? "Demo mode: no sign-in. Pick a name on the welcome screen." : "People sign in with a 6-digit code sent to their @astro.com.my address. Only people listed in People can sign in."}
        >
          <span className="chip" style={d.mode === "demo" ? undefined : { background: "var(--ok-bg)", color: "var(--ok-ink)" }}>
            {d.mode === "demo" ? "Off" : "On"}
          </span>
        </Row>
      </Card>
    </>
  );
}

// Packages & prices ---------------------------------------------------------------------

type Draft = { name: string; label: string; weight: number; cost: number; min: number };

function Packages({ d }: { d: ProjectData }) {
  const { c, db } = d;
  const used = (n: string) => Object.values(db.ai_projects).filter((p) => p.packages.includes(n)).length;
  const money = d.money?.packages ?? {};
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "pkg" | "tier"; key: string } | null>(null);
  const tiers = Object.entries(c.tiers).sort((a, b) => Number(a[0]) - Number(b[0]));
  const savePkgs = (packages: PackageCfg[]) => saveAiConfig({ packages });

  const startEdit = (k: PackageCfg) => {
    setEditing(k.name);
    setDraft({ name: k.name, label: k.label, weight: k.weight, cost: money[k.name]?.cost ?? 0, min: money[k.name]?.min ?? 0 });
  };
  const saveEdit = () => {
    if (!editing || !draft) return;
    const name = draft.name.trim();
    if (!name) return showToast("Give the package a name.");
    if (name !== editing && c.packages.some((k) => k.name === name)) return showToast("Another package already has that name.");
    savePkgs(c.packages.map((k) => (k.name === editing ? { ...k, name, label: draft.label.trim(), weight: Math.max(0, draft.weight) } : k)));
    if (name !== editing) for (const p of Object.values(db.ai_projects)) if (p.packages.includes(editing)) patchRow("ai_projects", p.id, { packages: p.packages.map((x) => (x === editing ? name : x)) });
    if (d.seeMoney) {
      const next = { ...money };
      delete next[editing];
      next[name] = { cost: Math.max(0, draft.cost), min: Math.max(0, draft.min) };
      savePackageMoney(next);
    }
    setEditing(null);
    setDraft(null);
  };
  const addPackage = (tier: number) => {
    let n = 1;
    while (c.packages.some((k) => k.name === `New package ${n}`)) n++;
    const k = { name: `New package ${n}`, label: "", tier, weight: 1 };
    savePkgs([...c.packages, k]);
    setEditing(k.name);
    setDraft({ name: k.name, label: "", weight: 1, cost: 0, min: 0 });
  };
  const addTier = () => {
    const key = String(Math.max(0, ...Object.keys(c.tiers).map(Number)) + 1);
    saveAiConfig({ tiers: { ...c.tiers, [key]: "New tier" } });
    showToast(`Tier ${key} added. Name it, then add packages.`);
  };
  const doDelete = () => {
    if (!confirm) return;
    if (confirm.kind === "pkg") {
      savePkgs(c.packages.filter((x) => x.name !== confirm.key));
      if (d.seeMoney && money[confirm.key]) {
        const next = { ...money };
        delete next[confirm.key];
        savePackageMoney(next);
      }
      showToast(`Deleted ${confirm.key}`);
    } else {
      const next = { ...c.tiers };
      delete next[confirm.key];
      saveAiConfig({ tiers: next });
      showToast(`Deleted tier ${confirm.key}`);
    }
    setConfirm(null);
  };
  const num = (v: string) => (v.trim() === "" ? 0 : Number(v));

  return (
    <>
      <div className="s-head-row">
        <SectionHead title="Packages & prices">
          Every project is made of packages. The heaviest is the main package; its weight plus 1 for each extra package is the project&apos;s weight.
          {d.seeMoney ? " Cost adds up every package; the price is suggested as the sum of minimum prices until someone types the real one." : " Costs and prices only show for the roles allowed to see money."}
        </SectionHead>
        <button type="button" className="btn btn-primary" onClick={addTier}>
          <Plus weight="bold" /> Add tier
        </button>
      </div>
      {tiers.map(([t, tl]) => {
        const rows = c.packages.filter((k) => String(k.tier) === t);
        return (
          <section key={t} className="s-card">
            <div className="s-card-head tier-head">
              <span className="tier-num">Tier {t}</span>
              <TextField value={tl} label={`Tier ${t} name`} className="tier-name" onSave={(v) => saveAiConfig({ tiers: { ...c.tiers, [t]: v } })} />
              <span className="meta">
                {rows.length} package{rows.length === 1 ? "" : "s"}
              </span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => addPackage(Number(t))}>
                <Plus /> Add package
              </button>
              <ActionMenu
                label={`More for tier ${t}`}
                items={[{ label: rows.length ? "Delete tier (move its packages first)" : "Delete tier", icon: <Trash />, danger: true, disabled: rows.length > 0, onClick: () => setConfirm({ kind: "tier", key: t }) }]}
              />
            </div>
            <div className="s-table-wrap">
              <table className="s-table pkg-table">
                <thead>
                  <tr>
                    <th style={{ width: "24%" }}>Package</th>
                    <th>What it is</th>
                    <th className="n" style={{ width: 90 }}>
                      Weight
                    </th>
                    {d.seeMoney && (
                      <th className="n" style={{ width: 130 }}>
                        Cost (RM)
                      </th>
                    )}
                    {d.seeMoney && (
                      <th className="n" style={{ width: 130 }}>
                        Min price (RM)
                      </th>
                    )}
                    <th className="n" style={{ width: 90 }}>
                      Used on
                    </th>
                    <th style={{ width: 160 }} aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((k) =>
                    editing === k.name && draft ? (
                      <tr key={k.name} className="is-editing">
                        <td>
                          <input className="s-input" aria-label="Package name" autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && saveEdit()} />
                        </td>
                        <td>
                          <input className="s-input" aria-label="What it is" placeholder="Describe the package" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} onKeyDown={(e) => e.key === "Enter" && saveEdit()} />
                        </td>
                        <td className="n">
                          <input type="number" min={0} aria-label="Weight" value={draft.weight} onChange={(e) => setDraft({ ...draft, weight: num(e.target.value) })} style={{ width: 70 }} />
                        </td>
                        {d.seeMoney && (
                          <td className="n">
                            <input type="number" min={0} aria-label="Baseline cost" value={draft.cost} onChange={(e) => setDraft({ ...draft, cost: num(e.target.value) })} style={{ width: 110 }} />
                          </td>
                        )}
                        {d.seeMoney && (
                          <td className="n">
                            <input type="number" min={0} aria-label="Minimum price" value={draft.min} onChange={(e) => setDraft({ ...draft, min: num(e.target.value) })} style={{ width: 110 }} />
                          </td>
                        )}
                        <td className="n meta">{used(k.name)}</td>
                        <td className="n">
                          <span className="row-acts">
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setEditing(null), setDraft(null))}>
                              Cancel
                            </button>
                            <button type="button" className="btn btn-primary btn-sm" onClick={saveEdit}>
                              Save
                            </button>
                          </span>
                        </td>
                      </tr>
                    ) : (
                      <tr key={k.name}>
                        <td>
                          <b>{k.name}</b>
                        </td>
                        <td className="pkg-desc">{k.label || <span className="meta">No description</span>}</td>
                        <td className="n">
                          <WeightPill n={k.weight} />
                        </td>
                        {d.seeMoney && <td className="n">{(money[k.name]?.cost ?? 0).toLocaleString("en-MY")}</td>}
                        {d.seeMoney && <td className="n">{(money[k.name]?.min ?? 0).toLocaleString("en-MY")}</td>}
                        <td className="n">{used(k.name) ? <span className="c-badge c-badge-neutral">{used(k.name)}</span> : <span className="meta">—</span>}</td>
                        <td className="n">
                          <ActionMenu
                            label={`Actions for ${k.name}`}
                            items={[
                              { label: "Edit", icon: <PencilSimple />, onClick: () => startEdit(k) },
                              ...(tiers.length > 1 ? [{ heading: "Move to" } as MenuItem] : []),
                              ...tiers
                                .filter(([x]) => x !== t)
                                .map(([x, xl]) => ({ label: `Tier ${x} · ${xl}`, icon: <ArrowsLeftRight />, onClick: () => savePkgs(c.packages.map((p) => (p.name === k.name ? { ...p, tier: Number(x) } : p))) })),
                              { heading: "" } as MenuItem,
                              { label: used(k.name) ? `Delete (on ${used(k.name)} project${used(k.name) === 1 ? "" : "s"})` : "Delete", icon: <Trash />, danger: true, disabled: used(k.name) > 0, onClick: () => setConfirm({ kind: "pkg", key: k.name }) },
                            ]}
                          />
                        </td>
                      </tr>
                    ),
                  )}
                  {!rows.length && (
                    <tr>
                      <td colSpan={7} className="meta">
                        No packages in this tier yet. Add one, or move one here from another tier.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <p className="s-foot">A package that&apos;s on a project can&apos;t be deleted. Renaming a package renames it on every project.</p>
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "pkg" ? `Delete ${confirm.key}?` : `Delete tier ${confirm.key}?`}
          confirm="Delete"
          onCancel={() => setConfirm(null)}
          onConfirm={doDelete}
        >
          {confirm.kind === "pkg" ? "It won't be offered for new projects any more. This can't be undone." : "The tier is empty. This can't be undone."}
        </ConfirmDialog>
      )}
    </>
  );
}

// Stages & approvals ------------------------------------------------------------------------

type StageDraft = { name: string; gate: boolean; days: string };

function Stages({ d }: { d: ProjectData }) {
  const { c, db } = d;
  const list = c.stages;
  const save = (stages: AiConfig["stages"]) => saveAiConfig({ stages });
  const count = (s: string) => Object.values(db.ai_projects).filter((p) => p.stage === s && p.kind !== "pitch").length;
  const countAll = (s: string) => Object.values(db.ai_projects).filter((p) => p.stage === s).length;
  const pitchCount = (s: string) => Object.values(db.ai_projects).filter((p) => p.kind === "pitch" && p.pitch_stage === s).length;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<StageDraft | null>(null);
  const [pEditing, setPEditing] = useState<number | null>(null);
  const [pDraft, setPDraft] = useState("");
  const [confirm, setConfirm] = useState<{ kind: "stage" | "pitch"; name: string } | null>(null);

  const renameStage = (from: string, to: string) => {
    for (const p of Object.values(db.ai_projects)) if (p.stage === from) patchRow("ai_projects", p.id, { stage: to });
    for (const m of Object.values(db.ai_project_moves))
      if (m.from_stage === from || m.to_stage === from) patchRow("ai_project_moves", m.id, { from_stage: m.from_stage === from ? to : m.from_stage, to_stage: m.to_stage === from ? to : m.to_stage });
    if (c.multiStage === from) saveAiConfig({ multiStage: to });
  };
  const saveStage = () => {
    if (!editing || !draft) return;
    const name = draft.name.trim();
    if (!name) return showToast("Give the stage a name.");
    if (name !== editing && list.some((s) => s.name === name)) return showToast("Another stage already has that name.");
    const days = draft.days.trim() === "" ? null : Math.max(0, Number(draft.days));
    save(list.map((s) => (s.name === editing ? { name, gate: draft.gate, days: Number.isNaN(days) ? s.days : days } : s)));
    if (name !== editing) renameStage(editing, name);
    setEditing(null);
    setDraft(null);
  };
  const move = (i: number, j: number) => {
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };
  const addStage = () => {
    let n = 1;
    while (list.some((s) => s.name === `New stage ${n}`)) n++;
    const name = `New stage ${n}`;
    save([...list.slice(0, -1), { name, gate: false, days: null }, list[list.length - 1]]);
    setEditing(name);
    setDraft({ name, gate: false, days: "" });
  };

  const open = pitchOpen(c);
  const savePitch = () => {
    if (pEditing == null) return;
    const from = c.pitchStages[pEditing];
    const to = pDraft.trim();
    if (!to) return showToast("Give the stage a name.");
    if (to !== from && c.pitchStages.includes(to)) return showToast("Another pitch stage already has that name.");
    saveAiConfig({ pitchStages: c.pitchStages.map((s, j) => (j === pEditing ? to : s)) });
    if (to !== from) for (const p of Object.values(db.ai_projects)) if (p.pitch_stage === from) patchRow("ai_projects", p.id, { pitch_stage: to });
    setPEditing(null);
  };
  const movePitch = (i: number, j: number) => {
    const next = [...c.pitchStages];
    [next[i], next[j]] = [next[j], next[i]];
    saveAiConfig({ pitchStages: next });
  };
  const addPitch = () => {
    let n = 1;
    while (c.pitchStages.includes(`New stage ${n}`)) n++;
    saveAiConfig({ pitchStages: [...open, `New stage ${n}`, pitchWon(c), pitchLost(c)] });
    setPEditing(open.length);
    setPDraft(`New stage ${n}`);
  };

  const doDelete = () => {
    if (!confirm) return;
    if (confirm.kind === "stage") save(list.filter((s) => s.name !== confirm.name));
    else saveAiConfig({ pitchStages: c.pitchStages.filter((s) => s !== confirm.name) });
    showToast(`Deleted ${confirm.name}`);
    setConfirm(null);
  };

  return (
    <>
      <SectionHead title="Stages & approvals">
        Stages run left to right on the board. A stage marked <b>Approval</b> needs the lead&apos;s approval before a project moves forward out of it. <b>Usual days</b> is how long a stage normally takes, for estimates and the bottleneck warning; leave it blank to use the measured average.
      </SectionHead>
      <section className="s-card">
        <div className="s-card-head">
          <div>
            <h3>Project stages</h3>
            <p>{`New projects start in the first stage; the last is where finished projects land. As in the tracker, the Projects page's average for ${list[0]?.name} includes pitches and Stats' doesn't.`}</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addStage}>
            <Plus /> Add stage
          </button>
        </div>
        <div className="s-table-wrap">
          <table className="s-table stage-table">
            <thead>
              <tr>
                <th className="n" style={{ width: 44 }}>
                  #
                </th>
                <th>Stage</th>
                <th style={{ width: 120 }}>Approval</th>
                <th className="n" style={{ width: 130 }}>
                  Usual days
                </th>
                <th style={{ width: 170 }}>Measured average</th>
                <th className="n" style={{ width: 110 }}>
                  Projects now
                </th>
                <th style={{ width: 160 }} aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {list.map((s, i) => {
                const first = i === 0;
                const isLast = i === list.length - 1;
                const vb = d.vBoard[s.name];
                const vs = d.vStats[s.name];
                const measured = isLast ? "—" : vb != null ? `${Math.round(vb)} days${vs != null && Math.round(vs) !== Math.round(vb) ? ` (Stats: ${Math.round(vs)})` : ""}` : "No data yet";
                if (editing === s.name && draft)
                  return (
                    <tr key={s.name} className="is-editing">
                      <td className="n meta">{i + 1}</td>
                      <td>
                        <input className="s-input" aria-label="Stage name" autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && saveStage()} />
                      </td>
                      <td>{isLast ? <span className="meta">—</span> : <Switch on={draft.gate} label="Needs approval to leave" onChange={(gate) => setDraft({ ...draft, gate })} />}</td>
                      <td className="n">
                        {isLast ? (
                          <span className="meta">—</span>
                        ) : (
                          <input type="number" min={0} aria-label="Usual days" placeholder={vb != null ? String(Math.round(vb)) : "—"} value={draft.days} onChange={(e) => setDraft({ ...draft, days: e.target.value })} style={{ width: 80 }} onKeyDown={(e) => e.key === "Enter" && saveStage()} />
                        )}
                      </td>
                      <td className="meta">{measured}</td>
                      <td className="n">{count(s.name)}</td>
                      <td className="n">
                        <span className="row-acts">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setEditing(null), setDraft(null))}>
                            Cancel
                          </button>
                          <button type="button" className="btn btn-primary btn-sm" onClick={saveStage}>
                            Save
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                const blocked = first ? "New projects start here" : isLast ? "Finished projects land here" : countAll(s.name) ? `${countAll(s.name)} project${countAll(s.name) === 1 ? " is" : "s are"} in it` : null;
                return (
                  <tr key={s.name}>
                    <td className="n meta">{i + 1}</td>
                    <td>
                      <b>{s.name}</b>
                      {first && <span className="c-badge c-badge-neutral stage-note">Start</span>}
                      {isLast && <span className="c-badge c-badge-neutral stage-note">Finished</span>}
                    </td>
                    <td>{isLast ? <span className="meta">—</span> : s.gate ? <span className="c-badge c-badge-warning">Approval</span> : <span className="meta">No</span>}</td>
                    <td className="n">{isLast ? "—" : s.days != null ? <b>{s.days}</b> : <span className="meta">Auto</span>}</td>
                    <td className="meta">{measured}</td>
                    <td className="n">{count(s.name)}</td>
                    <td className="n">
                      <ActionMenu
                        label={`Actions for ${s.name}`}
                        items={[
                          { label: "Edit", icon: <PencilSimple />, onClick: () => (setEditing(s.name), setDraft({ name: s.name, gate: s.gate, days: s.days == null ? "" : String(s.days) })) },
                          { label: "Move up", icon: <ArrowUp />, disabled: i === 0 || isLast, onClick: () => move(i, i - 1) },
                          { label: "Move down", icon: <ArrowDown />, disabled: i >= list.length - 2, onClick: () => move(i, i + 1) },
                          { heading: "" },
                          { label: blocked ? `Delete (${blocked})` : "Delete", icon: <Trash />, danger: true, disabled: !!blocked, onClick: () => setConfirm({ kind: "stage", name: s.name }) },
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="s-card">
        <div className="s-card-head">
          <div>
            <h3>Pitch stages</h3>
            <p>Pitches move through the open stages, then end in one of the two outcomes, used for the win rate.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addPitch}>
            <Plus /> Add pitch stage
          </button>
        </div>
        <div className="s-table-wrap">
          <table className="s-table stage-table">
            <thead>
              <tr>
                <th className="n" style={{ width: 44 }}>
                  #
                </th>
                <th>Stage</th>
                <th style={{ width: 140 }}>Kind</th>
                <th className="n" style={{ width: 110 }}>
                  Pitches now
                </th>
                <th style={{ width: 160 }} aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {c.pitchStages.map((s, i) => {
                const outcome = i >= c.pitchStages.length - 2;
                const won = i === c.pitchStages.length - 2;
                const blocked = outcome ? "it's an outcome" : open.length <= 1 ? "keep at least one open stage" : pitchCount(s) ? `${pitchCount(s)} pitch${pitchCount(s) === 1 ? " is" : "es are"} in it` : null;
                return (
                  <tr key={s} className={pEditing === i ? "is-editing" : undefined}>
                    <td className="n meta">{i + 1}</td>
                    <td>
                      {pEditing === i ? (
                        <input className="s-input" aria-label="Pitch stage name" autoFocus value={pDraft} onChange={(e) => setPDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && savePitch()} />
                      ) : (
                        <b>{s}</b>
                      )}
                    </td>
                    <td>{outcome ? <span className={won ? "c-badge c-badge-success" : "c-badge c-badge-error"}>{won ? "Outcome: win" : "Outcome: loss"}</span> : <span className="meta">Open</span>}</td>
                    <td className="n">{pitchCount(s)}</td>
                    <td className="n">
                      {pEditing === i ? (
                        <span className="row-acts">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPEditing(null)}>
                            Cancel
                          </button>
                          <button type="button" className="btn btn-primary btn-sm" onClick={savePitch}>
                            Save
                          </button>
                        </span>
                      ) : (
                        <ActionMenu
                          label={`Actions for ${s}`}
                          items={[
                            { label: "Edit", icon: <PencilSimple />, onClick: () => (setPEditing(i), setPDraft(s)) },
                            { label: "Move up", icon: <ArrowUp />, disabled: outcome || i === 0, onClick: () => movePitch(i, i - 1) },
                            { label: "Move down", icon: <ArrowDown />, disabled: outcome || i >= open.length - 1, onClick: () => movePitch(i, i + 1) },
                            { heading: "" },
                            { label: blocked ? `Delete (${blocked})` : "Delete", icon: <Trash />, danger: true, disabled: !!blocked, onClick: () => setConfirm({ kind: "pitch", name: s }) },
                          ]}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <p className="s-foot">Renaming a stage renames it on every project and in the history. A stage with projects in it can&apos;t be deleted; move them first.</p>
      {confirm && (
        <ConfirmDialog title={`Delete ${confirm.name}?`} confirm="Delete" onCancel={() => setConfirm(null)} onConfirm={doDelete}>
          {confirm.kind === "stage" ? "It leaves the board. Past stage moves keep its name in their history. This can't be undone." : "Pitches won't be able to move into it any more. This can't be undone."}
        </ConfirmDialog>
      )}
    </>
  );
}

// Health & signals ----------------------------------------------------------------------

function HealthSettings({ d }: { d: ProjectData }) {
  const { c } = d;
  const setBand = (i: number, patch: Partial<AiConfig["bands"][number]>) => saveAiConfig({ bands: c.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  return (
    <>
      <SectionHead title="Health & signals">
        Health tells you which projects might need a look: how long since anything happened on them, allowing bigger projects more time.
      </SectionHead>
      <Card title="How project health works">
        <ol className="how">
          <li>
            <b>Every project has a weight</b>
            <span>Its size, from its packages: the heaviest package&apos;s weight, plus 1 for each extra one.</span>
          </li>
          <li>
            <b>The clock counts days without activity</b>
            <span>It restarts whenever the project moves stage, gets a comment{c.weeklyActivity ? ", or someone updates a linked weekly card" : ""}.</span>
          </li>
          <li>
            <b>Bigger projects get more time</b>
            <span>
              Each size below has its own limits. After the first limit the project shows <HealthBadge h={{ k: "at-risk", label: "At risk" }} />, after the second <HealthBadge h={{ k: "stuck", label: "Stuck" }} />. Projects in {stageNames(c)[0]} are always on track.
            </span>
          </li>
        </ol>
      </Card>
      <Card title="Health limits by project size" desc="Change the numbers to give projects more or less time before they're flagged.">
        {c.bands.map((b, i) => {
          const lo = i === 0 ? 1 : (c.bands[i - 1]?.upto ?? 0) + 1;
          const name = c.bands.length === 3 ? ["Small projects", "Medium projects", "Large projects"][i] : `Size group ${i + 1}`;
          const examples = c.packages.filter((k) => k.weight >= lo && (b.upto == null || k.weight <= b.upto)).slice(0, 3).map((k) => k.name);
          const span = Math.max(b.amber + 2, 4);
          return (
            <div key={i} className="band">
              <div className="band-head">
                <b>{name}</b>
                <span className="meta">
                  Weight {b.upto == null ? `${lo} and over` : `${lo} to `}
                  {b.upto != null && <NumberField value={b.upto} min={lo} width={56} label={`${name}: up to weight`} onSave={(v) => setBand(i, { upto: v })} />}
                  {examples.length > 0 && ` · e.g. ${examples.join(", ")}`}
                </span>
              </div>
              <div className="band-bar" aria-hidden>
                <span className="seg ok" style={{ flexGrow: b.green }}>
                  On track
                </span>
                <span className="seg warn" style={{ flexGrow: Math.max(0.6, b.amber - b.green + 1) }}>
                  At risk
                </span>
                <span className="seg bad" style={{ flexGrow: Math.max(1, span - b.amber - 1) }}>
                  Stuck
                </span>
              </div>
              <p className="band-rule">
                <span className="hd healthy" /> On track while under <NumberField value={b.green} min={1} width={56} label={`${name}: on track under (days)`} onSave={(v) => setBand(i, { green: v ?? 1 })} /> day{b.green === 1 ? "" : "s"} without activity
                <span className="sep">·</span>
                <span className="hd at-risk" /> At risk up to <NumberField value={b.amber} min={b.green} width={56} label={`${name}: at risk up to (days)`} onSave={(v) => setBand(i, { amber: Math.max(v ?? 1, b.green) })} /> days
                <span className="sep">·</span>
                <span className="hd stuck" /> Stuck after that
              </p>
            </div>
          );
        })}
      </Card>
      <Card title="What counts as activity">
        <Row label="Stage moves and comments" desc="Always count.">
          <span className="chip" style={{ background: "var(--ok-bg)", color: "var(--ok-ink)" }}>
            Always
          </span>
        </Row>
        <Row
          label="Weekly cards on linked tasks"
          desc="Adding, editing or ticking off a Done or Doing card resets the project's health clock. Blocked cards and the Tuesday check-in's copies don't count. Off is the tracker's old rule."
        >
          <Switch on={c.weeklyActivity} label="Weekly cards count as activity" onChange={(weeklyActivity) => saveAiConfig({ weeklyActivity })} />
        </Row>
      </Card>
      <Card title="Stats signals">
        <Row label="Deadline: tight window" desc="The strip under a card is green with at least this many days to spare, amber with fewer, red when the estimate is past the due date.">
          <NumberField value={c.tight} min={0} width={72} label="Tight window (days)" onSave={(v) => saveAiConfig({ tight: v ?? 0 })} />
          <Unit>days</Unit>
        </Row>
        <Row label="Workload warning" desc="Highlight anyone carrying more than this share of the pipeline weight.">
          <NumberField value={c.share} min={1} max={100} width={72} label="Workload warning (%)" onSave={(v) => saveAiConfig({ share: v ?? 40 })} />
          <Unit>%</Unit>
        </Row>
        <Row label="Bottleneck" desc="Flag a stage when at least this many projects are in it and they've been there longer than usual.">
          <NumberField value={c.bottleneckMin} min={1} width={72} label="Bottleneck (projects)" onSave={(v) => saveAiConfig({ bottleneckMin: v ?? 2 })} />
          <Unit>projects</Unit>
        </Row>
        {d.seeMoney && (
          <Row label="Margin colours" desc="Green from the first number, amber from the second, red below.">
            <NumberField value={c.marginGood} width={64} label="Green margin from (%)" onSave={(v) => saveAiConfig({ marginGood: v ?? 50 })} />
            <Unit>%</Unit>
            <NumberField value={c.marginMid} width={64} label="Amber margin from (%)" onSave={(v) => saveAiConfig({ marginMid: v ?? 20 })} />
            <Unit>%</Unit>
          </Row>
        )}
      </Card>
    </>
  );
}

// Project rules -------------------------------------------------------------------------

function Rules({ d }: { d: ProjectData }) {
  const { c, db } = d;
  const linked = Object.values(db.tasks).filter((t) => t.ai_project_id).length;
  return (
    <>
      <SectionHead title="Project rules">How stage moves, numbering and weekly links work.</SectionHead>
      <Card title="Stage moves">
        <Row label="Lead approval" desc={`Moving forward out of a stage marked Approval needs a "Lead has reviewed and approved" tick. It's recorded on the stage history. Off: no tick needed anywhere.`}>
          <Switch on={c.leadApproval} label="Lead approval" onChange={(leadApproval) => saveAiConfig({ leadApproval })} />
        </Row>
        <Row label="Several people can take a project into" desc="Moving into this stage asks for everyone involved. Every other move picks one person.">
          <select className="s-input s-sel" aria-label="Stage that takes several people" value={c.multiStage} onChange={(e) => saveAiConfig({ multiStage: e.target.value })}>
            {stageNames(c).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Row>
      </Card>
      <DropReasons c={c} />
      <Card title="Numbering and links">
        <Row label="Project ID prefix" desc="New projects and pitches get the next number after the highest one used. Numbers are never reused.">
          <TextField value={c.prefix} label="ID prefix" className="s-input" style={{ width: 110 }} onSave={(prefix) => saveAiConfig({ prefix })} />
        </Row>
        <Row label="Link weekly tasks to projects" desc={`A weekly task can point at one project (optional; mostly KULT for now). Its cards then show on the project and keep its health up to date. ${linked} task${linked === 1 ? "" : "s"} linked.`}>
          <span className="chip" style={{ background: "var(--ok-bg)", color: "var(--ok-ink)" }}>
            On
          </span>
        </Row>
      </Card>
    </>
  );
}

/** The reasons offered when a project or pitch is dropped. Dropped projects keep the reason they were given, even if it's removed here. */
function DropReasons({ c }: { c: AiConfig }) {
  const [text, setText] = useState("");
  const add = () => {
    const r = text.trim();
    if (!r) return;
    if (c.dropReasons.some((x) => x.toLowerCase() === r.toLowerCase())) return showToast("That reason is already on the list.");
    saveAiConfig({ dropReasons: [...c.dropReasons, r] });
    setText("");
  };
  return (
    <Card title="Reasons for dropping" desc="Offered whenever a project or pitch is dropped, with a short note on what happened. Stats groups drops by these. Removing one doesn't change projects already dropped for it.">
      <div className="s-pad drop-reasons">
        <div className="c-filter-tray" aria-label="Reasons">
          {c.dropReasons.map((r) => (
            <span key={r} className="c-chip-input">
              {r}
              <button
                type="button"
                className="c-chip-remove"
                aria-label={`Remove ${r}`}
                disabled={c.dropReasons.length <= 1}
                onClick={() => saveAiConfig({ dropReasons: c.dropReasons.filter((x) => x !== r) })}
              >
                <X />
              </button>
            </span>
          ))}
        </div>
        <form
          className="drop-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input className="s-input" value={text} maxLength={60} placeholder="Add a reason" aria-label="New reason for dropping" onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={!text.trim()}>
            <Plus /> Add
          </button>
        </form>
      </div>
    </Card>
  );
}

// Data & import -------------------------------------------------------------------------

function Data({ d }: { d: ProjectData }) {
  const { db } = d;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = db.settings[IMPORT_KEY]?.value as ImportRecord | undefined;
  const run = async () => {
    setBusy(true);
    setError(null);
    const r = await importFromTracker();
    setBusy(false);
    if (r.error) setError(r.error);
    else if (r.summary) showToast(`Imported ${r.summary.projects} projects and ${r.summary.pitches} pitches`);
  };
  const s = last?.summary;
  return (
    <>
      <SectionHead title="Data & import">
        Copies every project and pitch from AI Creative Ops: packages, assignees, stage moves with who took each one, lead approvals, comments, brief links and selling prices.
      </SectionHead>
      {!d.ready ? (
        <NotSetUp />
      ) : (
        <Card
          title="Import from AI Creative Ops"
          desc="Safe to run again: it updates the copied projects to what the tracker has now (changes made to them here are replaced). Projects created here are left alone."
          action={
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={run}>
              <CloudArrowDown /> {busy ? "Importing…" : last ? "Import again" : "Import now"}
            </button>
          }
        >
          {error && (
            <p className="field-error s-pad" role="alert">
              {error}
            </p>
          )}
          {s && last ? (
            <>
              <Row label="Last import" desc={`${fmtTime(ms(last.at))}${last.by && db.people[last.by] ? ` by ${db.people[last.by].name.split(" ")[0]}` : ""}`}>
                <span className="chip" style={{ background: "var(--ok-bg)", color: "var(--ok-ink)" }}>
                  Done
                </span>
              </Row>
              <Row label="Brought over" desc={`${s.projects} projects, ${s.pitches} pitches, ${s.moves} stage moves, ${s.comments} comment${s.comments === 1 ? "" : "s"}.`} />
              {s.renumbered.length > 0 && <Row label="New numbers" desc={`Used twice in the tracker, so given new ones: ${s.renumbered.map((r) => `${r.title} ${r.was} → ${r.now}`).join("; ")}.`} />}
              {s.notOnTeam.length > 0 && <Row label="Not on the team" desc={`Kept as names on their history only: ${s.notOnTeam.join(", ")}.`} />}
            </>
          ) : (
            <Row label="Not imported yet" desc="Press Import now to bring everything over." />
          )}
        </Card>
      )}
    </>
  );
}

// Discord ---------------------------------------------------------------------------------

const DISCORD_EVENTS: { key: DiscordEvent; label: string; desc: string; same?: boolean }[] = [
  { key: "move", label: "Moved to a new stage", desc: "Which stage, who picked it up, and the lead approval when there was one.", same: true },
  { key: "done", label: "Delivered", desc: "Its own post when a project reaches the last stage." },
  { key: "new", label: "New project or pitch", desc: "Name, type, packages and who it's assigned to." },
  { key: "stuck", label: "Turned stuck", desc: "Once, when a project goes from At risk to Stuck. Not repeated every day." },
  { key: "pitch", label: "Pitch won or lost", desc: "When a pitch's outcome is set." },
  { key: "drop", label: "Dropped", desc: "When a project or pitch is dropped: the stage it stopped in, the reason and what happened." },
];

function Discord({ d }: { d: ProjectData }) {
  const { db, mode } = d;
  const cfg = discordConfig(db);
  const connected = !!cfg.tail;
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const demo = mode !== "supabase";
  const setBy = cfg.by && db.people[cfg.by] ? ` by ${db.people[cfg.by].name.split(" ")[0]}` : "";

  const connect = async () => {
    if (!isWebhook(url)) return setError("That isn't a Discord webhook link. It starts with https://discord.com/api/webhooks/");
    setBusy(true);
    setError(null);
    const r = await connectDiscord(url);
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "Couldn't connect. Try again.");
    setUrl("");
    setReplacing(false);
    showToast(demo ? "Saved (demo mode: nothing will post)" : "Discord connected");
  };
  const test = async () => {
    setBusy(true);
    const r = await testDiscord();
    setBusy(false);
    if (r.demo) showToast("Demo mode: nothing is sent to Discord");
    else if (r.ok) showToast("Test message sent. Check the channel.");
    else setError(r.error ?? "Couldn't send. Try again.");
  };
  const disconnect = async () => {
    setConfirmOff(false);
    const r = await disconnectDiscord();
    if (r.ok) showToast("Discord disconnected");
    else setError(r.error ?? "Couldn't disconnect. Try again.");
  };

  return (
    <>
      <SectionHead title="Discord">Post project updates to a Discord channel automatically. Only the design lead and admins see this page.</SectionHead>
      {!d.ready ? (
        <NotSetUp />
      ) : (
        <>
          <Card title="Channel" desc="Where the posts go.">
            {error && (
              <p className="field-error s-pad" role="alert">
                {error}
              </p>
            )}
            {connected && !replacing ? (
              <>
                <div className="dc-conn">
                  <span className="dc-dot" aria-hidden />
                  <div className="dc-who">
                    <b>Connected</b>
                    <span>
                      Link ending <span className="dc-tail">…{cfg.tail}</span>
                      {cfg.at ? ` · set${setBy} on ${fmtTime(ms(cfg.at))}` : ""}
                    </span>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={test}>
                    Send test message
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setReplacing(true), setError(null))}>
                    Replace link
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm dc-danger" onClick={() => setConfirmOff(true)}>
                    Disconnect
                  </button>
                </div>
                <div className="s-card-foot">
                  <Switch on={cfg.on} label="Post updates" onChange={(on) => saveDiscord({ on })} />
                  <span className="meta">{cfg.on ? "Posts are on." : "Posts are paused."} Pause to stop all posts without removing the link.</span>
                </div>
              </>
            ) : (
              <div className="dc-connect">
                <label htmlFor="dc-url" className="dc-label">
                  Webhook link
                </label>
                <div className="dc-line">
                  <input
                    id="dc-url"
                    className="s-input"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste the link from Discord (https://discord.com/api/webhooks/…)"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && url.trim() && connect()}
                  />
                  <button type="button" className="btn btn-primary btn-sm" disabled={!url.trim() || busy} onClick={connect}>
                    {busy ? "Checking…" : replacing ? "Save new link" : "Connect"}
                  </button>
                  {replacing && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setReplacing(false), setUrl(""), setError(null))}>
                      Cancel
                    </button>
                  )}
                </div>
                <p className="meta dc-help">
                  In Discord: the channel&apos;s settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.{" "}
                  <a href="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks" target="_blank" rel="noopener noreferrer">
                    How to get one
                  </a>
                </p>
                <p className="dc-lock">Kept on the server. Once saved, nobody can read the full link from the site, you included. You can only replace or remove it.</p>
              </div>
            )}
          </Card>
          <Card title="What gets posted" desc="Each is one short message with a link back to the project. Pitches follow the same switches.">
            {DISCORD_EVENTS.map((e) => (
              <Row
                key={e.key}
                label={
                  <>
                    {e.label}
                    {e.same && <span className="dc-same">Same as the old tracker</span>}
                  </>
                }
                desc={e.desc}
              >
                <Switch on={cfg.events[e.key]} label={e.label} disabled={!connected} onChange={(v) => saveDiscord({ events: { ...cfg.events, [e.key]: v } })} />
              </Row>
            ))}
            <div className="s-card-foot">
              <span className="meta">Money is never posted: no cost, price or margin. Names show as plain text, so nobody gets pinged.</span>
            </div>
          </Card>
          {demo && <p className="s-foot">Demo mode: settings save in this browser, but nothing is sent to Discord.</p>}
        </>
      )}
      {confirmOff && (
        <ConfirmDialog title="Disconnect Discord?" confirm="Disconnect" onCancel={() => setConfirmOff(false)} onConfirm={disconnect}>
          Project updates stop posting. To connect again you&apos;ll need the webhook link from Discord.
        </ConfirmDialog>
      )}
    </>
  );
}
