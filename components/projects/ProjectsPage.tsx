"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarBlank, CaretDown, CaretLeft, CaretRight, CaretUp, ChartBarHorizontal, Kanban, MagnifyingGlass, NotePencil, Plus, Table as TableIcon, X, type Icon } from "@phosphor-icons/react";
import {
  assignees,
  dayStart,
  estimate,
  fmtDay,
  health,
  HEALTH_LABEL,
  isDropped,
  droppedFrom,
  isGate,
  klDay,
  isPitchOutcome,
  lastStage,
  pitchOpen,
  stageTone,
  mainPackage,
  MONTH,
  schedule,
  stageNames,
  weight,
  type Who,
} from "@/lib/projects";
import type { AiProject } from "@/lib/types";
import { setUI, useUI } from "@/lib/ui-store";
import { Blob } from "../Blob";
import { Clapper } from "./Clapper";
import { cx } from "../ui";
import { FilterMenu, type FilterOption } from "../board/Filters";
import { Avatars, HealthBadge, HScroll, WeightPill, NotSetUp, useProjectData, WhoAvatar, type ProjectData } from "./common";
import { DropDialog, HandoverDialog, ReasonDialog, requestMove, type Handover } from "./Dialogs";
import { restoreProject } from "@/lib/project-actions";
import { showToast } from "../Toaster";
import { newAt, ProjectDrawer } from "./ProjectDrawer";
import { Gantt } from "./Gantt";

type View = "pipeline" | "table" | "calendar" | "gantt";
// "all" only in the Gantt view, which shows projects and pitches together.
type Kind = "projects" | "pitches" | "all";
type Filters = { type: string[]; pkg: string[]; who: string[]; health: string[] };
const NO_FILTERS: Filters = { type: [], pkg: [], who: [], health: [] };
const VIEWS: { key: View; label: string; icon: Icon }[] = [
  { key: "pipeline", label: "Pipeline", icon: Kanban },
  { key: "gantt", label: "Gantt", icon: ChartBarHorizontal },
  { key: "table", label: "Table", icon: TableIcon },
  { key: "calendar", label: "Calendar", icon: CalendarBlank },
];

export function ProjectsPage() {
  const d = useProjectData();
  const [view, setView] = useState<View>("pipeline");
  const [kind, setKind] = useState<Kind>("projects");
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const [f, setF] = useState<Filters>(NO_FILTERS);
  // Open project details. Kept in the shared UI state so a weekly task's project chip can open it.
  const open = useUI((s) => s.openProject);
  const setOpen = (id: string | null) => setUI({ openProject: id });
  const [handover, setHandover] = useState<Handover | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [dropping, setDropping] = useState<string | null>(null);
  const { db, c, me } = d;
  const last = lastStage(c);

  // A Discord post links to /projects?open=PROJ-030: open that project once it's loaded.
  useEffect(() => {
    const code = new URLSearchParams(location.search).get("open");
    if (!code) return;
    const p = Object.values(db.ai_projects).find((x) => x.code === code || x.id === code);
    if (!p) return;
    setUI({ openProject: p.id });
    history.replaceState(null, "", location.pathname);
  }, [db.ai_projects]);

  const all = useMemo(() => Object.values(db.ai_projects).filter((p) => !p.archived), [db.ai_projects]);
  if (!d.ready) return <div className="wrap xp"><NotSetUp /></div>;
  if (!me) return null;

  const kindLabel = kind === "all" ? "projects and pitches" : kind;
  const ofKind = all.filter((p) => (kind === "all" ? true : kind === "pitches" ? p.kind === "pitch" : p.kind !== "pitch"));
  const healthOf = (p: AiProject) => (p.stage === last || p.kind === "pitch" || isDropped(p) ? "done" : health(db, c, p, d.cards.get(p.id), d.now).k);
  const whoKeys = (p: AiProject) => assignees(db, p).map((w) => w.key);
  const list = ofKind
    .filter((p) => !mine || p.assignee_ids.includes(me.id))
    .filter((p) => !f.type.length || f.type.includes(p.kind))
    .filter((p) => !f.pkg.length || p.packages.some((x) => f.pkg.includes(x)))
    .filter((p) => !f.who.length || whoKeys(p).some((k) => f.who.includes(k)))
    .filter((p) => !f.health.length || f.health.includes(healthOf(p)))
    .filter((p) => {
      const t = q.trim().toLowerCase();
      return !t || `${p.title} ${p.code} ${p.old_code ?? ""} ${assignees(db, p).map((w) => w.name).join(" ")}`.toLowerCase().includes(t);
    });

  const live = all.filter((p) => !isDropped(p));
  const active = live.filter((p) => p.kind !== "pitch" && p.stage !== last);
  const ok = active.filter((p) => health(db, c, p, d.cards.get(p.id), d.now).k === "healthy").length;
  const need = active.length - ok;
  // Header pills: how many projects in production are in each health, empty ones left out (On track always shows).
  const healthCounts = (["healthy", "at-risk", "stuck", "ack"] as const)
    .map((k) => [k, active.filter((p) => health(db, c, p, d.cards.get(p.id), d.now).k === k).length] as const)
    .filter(([k, n]) => n > 0 || k === "healthy");
  const openPitch = live.filter((p) => p.kind === "pitch" && pitchOpen(c).includes(p.pitch_stage ?? "")).length;
  const first = me.name.split(" ")[0];
  const move = (p: AiProject, to: string) => requestMove(d, p, to, setHandover);
  // Out of Dropped onto a stage: restore it, then move it there if that's not where it stopped.
  const restore = (p: AiProject, to?: string) => {
    restoreProject(p);
    const back = { ...p, dropped_at: null };
    if (to && to !== droppedFrom(p)) move(back, to);
    else showToast(`${p.code} restored to ${droppedFrom(p)}.`);
  };
  const ctx: Ctx = { d, open: setOpen, add: (pitch, stage) => setOpen(newAt(pitch, stage)), move, notStuck: setReason, drop: setDropping, restore };

  // Filter options, each with how many it would show.
  const count = (test: (p: AiProject) => boolean) => ofKind.filter(test).length;
  const typeOpts: FilterOption[] = (
    [
      ["project", "Commercial"],
      ["gifted", "Gifted"],
    ] as const
  ).map(([id, label]) => ({ id, label, n: count((p) => p.kind === id) }));
  const pkgOpts: FilterOption[] = c.packages
    .filter((k) => count((p) => p.packages.includes(k.name)) > 0)
    .map((k) => ({ id: k.name, label: k.name, n: count((p) => p.packages.includes(k.name)) }));
  const people = new Map<string, Who>();
  for (const p of ofKind) for (const w of assignees(db, p)) people.set(w.key, w);
  const whoOpts: FilterOption[] = [...people.values()]
    .sort((x, y) => Number(!x.person) - Number(!y.person) || x.name.localeCompare(y.name))
    .map((w) => ({ id: w.key, label: w.person?.id === me.id ? `${w.name} (you)` : w.name, lead: <WhoAvatar who={w} size={22} />, n: count((p) => whoKeys(p).includes(w.key)) }));
  const healthOpts: FilterOption[] = (["healthy", "at-risk", "stuck", "ack"] as const).map((k) => ({ id: k, label: HEALTH_LABEL[k], lead: <span className={cx("hd", k)} />, n: count((p) => healthOf(p) === k) }));
  const chips = [
    ...f.type.map((id) => ({ dim: "type" as const, id, label: typeOpts.find((o) => o.id === id)?.label ?? id })),
    ...f.pkg.map((id) => ({ dim: "pkg" as const, id, label: id })),
    ...f.who.map((id) => ({ dim: "who" as const, id, label: people.get(id)?.name ?? "Someone" })),
    ...f.health.map((id) => ({ dim: "health" as const, id, label: HEALTH_LABEL[id as keyof typeof HEALTH_LABEL] ?? id })),
  ];
  const filtering = chips.length > 0 || mine || !!q.trim();
  const clearAll = () => {
    setF(NO_FILTERS);
    setMine(false);
    setQ("");
  };

  return (
    <div className="wrap xp">
      <div className="page-head reveal">
        <div className="hello">
          <Clapper cheer={active.length > 0 && !need} />
          <div style={{ minWidth: 0 }}>
            <p className="label">
              KULT projects · {active.length} in production · {openPitch} open pitch{openPitch === 1 ? "" : "es"} · you&apos;re on {active.filter((p) => p.assignee_ids.includes(me.id)).length}
            </p>
            <h1>{active.length === 0 ? `No projects in production yet, ${first}` : need ? `${need} project${need > 1 ? "s" : ""} could use a look, ${first}` : `Everything's on track, ${first}!`}</h1>
            {active.length > 0 && (
              <div className="progress health-pills" role="group" aria-label="Filter by health">
                {healthCounts.map(([k, n]) => {
                  const on = kind === "projects" && f.health.length === 1 && f.health[0] === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      className={cx("hp", k, on && "on")}
                      aria-pressed={on}
                      title={on ? "Show all projects" : `Show only ${HEALTH_LABEL[k].toLowerCase()}`}
                      onClick={() => (setKind("projects"), setF({ ...f, health: on ? [] : [k] }))}
                    >
                      <span className={cx("hd", k)} aria-hidden />
                      {HEALTH_LABEL[k]} <b>{n}</b>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setOpen("new")}>
            <Plus weight="bold" /> New project
          </button>
        </div>
      </div>

      <section className="proj-surface reveal" style={{ ["--i" as string]: 1 }} aria-label="Projects">
        <div className="proj-bar">
          <div className="c-segctl c-segctl-default" role="radiogroup" aria-label="Show">
            {(
              [
                ...(view === "gantt" ? ([["all", "All", all.length]] as const) : []),
                ["projects", "Projects", all.filter((p) => p.kind !== "pitch").length],
                ["pitches", "Pitches", all.filter((p) => p.kind === "pitch").length],
              ] as const
            ).map(([k, l, n]) => (
              <button
                key={k}
                type="button"
                role="radio"
                className="c-seg"
                aria-checked={kind === k}
                onClick={() => {
                  setKind(k);
                  setF(NO_FILTERS);
                }}
              >
                {l} <span className="seg-n">{n}</span>
              </button>
            ))}
          </div>
          <div className="c-segctl c-segctl-compact view-switch" role="radiogroup" aria-label="View">
            {VIEWS.map(({ key, label, icon: I }) => (
              <button
                key={key}
                type="button"
                role="radio"
                className="c-seg"
                aria-checked={view === key}
                title={label}
                onClick={() => {
                  setView(key);
                  // The Gantt starts on everything; the other views don't have "All".
                  if (key === "gantt" && view !== "gantt") setKind("all");
                  else if (key !== "gantt" && kind === "all") setKind("projects");
                }}
              >
                <I weight={view === key ? "fill" : "regular"} />
                <span className="hide-sm">{label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="proj-filters">
          <div className="c-filterbar" role="toolbar" aria-label="Filters">
            <div className="c-filter-search">
              <span className="lead">
                <MagnifyingGlass />
              </span>
              <input type="search" aria-label={`Search ${kindLabel}`} placeholder={`Search ${kindLabel}`} value={q} onChange={(e) => setQ(e.target.value)} />
              {q && (
                <button type="button" className="clear" aria-label="Clear search" onClick={() => setQ("")}>
                  <X />
                </button>
              )}
            </div>
            <span className="c-filter-divider" />
            {kind === "projects" && <FilterMenu label="Type" options={typeOpts} value={f.type} onChange={(type) => setF({ ...f, type })} />}
            <FilterMenu label="Package" options={pkgOpts} value={f.pkg} onChange={(pkg) => setF({ ...f, pkg })} />
            <FilterMenu label="Assignee" options={whoOpts} value={f.who} onChange={(who) => setF({ ...f, who })} />
            {kind === "projects" && <FilterMenu label="Health" options={healthOpts} value={f.health} onChange={(h) => setF({ ...f, health: h })} />}
            <button type="button" className="c-chip-filter" aria-pressed={mine} onClick={() => setMine(!mine)}>
              Only mine
            </button>
            <span className="bar-end meta">
              {list.length} of {ofKind.length} {kindLabel}
            </span>
          </div>
          {chips.length > 0 && (
            <div className="c-filter-tray" aria-label="Applied filters">
              {chips.map((ch) => (
                <span className="c-chip-input" key={ch.dim + ch.id}>
                  {ch.label}
                  <button type="button" className="c-chip-remove" aria-label={`Remove ${ch.label}`} onClick={() => setF({ ...f, [ch.dim]: f[ch.dim].filter((x) => x !== ch.id) })}>
                    <X />
                  </button>
                </span>
              ))}
              <button type="button" className="btn btn-link" style={{ marginLeft: 16 }} onClick={() => setF(NO_FILTERS)}>
                Clear all
              </button>
            </div>
          )}
        </div>

        {!all.length ? (
          <div className="c-empty is-section">
            <Blob id={me.id} pose="wave" size={44} />
            <h4>No projects yet</h4>
            <p>{d.manage ? "Bring them over from AI Creative Ops in Settings → Data & import, or add one with New project." : "Add one with New project."}</p>
          </div>
        ) : !list.length ? (
          <div className="c-empty is-section">
            <h4>Nothing matches</h4>
            <p>Try removing a filter or clearing the search.</p>
            {filtering && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={clearAll}>
                Clear filters
              </button>
            )}
          </div>
        ) : view === "table" ? (
          <Table ctx={ctx} list={list} pitches={kind === "pitches"} />
        ) : view === "calendar" ? (
          <Calendar ctx={ctx} list={list} />
        ) : view === "gantt" ? (
          <Gantt d={d} list={list} open={setOpen} />
        ) : (
          <Pipeline ctx={ctx} list={list} pitches={kind === "pitches"} />
        )}
      </section>

      {open && (open.startsWith("new") || db.ai_projects[open]) && (
        <ProjectDrawer key={open} d={d} id={open} onClose={() => setOpen(null)} onOpen={setOpen} onMove={(to) => move(db.ai_projects[open], to)} onReason={() => setReason(open)} onDrop={() => setDropping(open)} onRestore={(to) => restore(db.ai_projects[open], to)} onOutcome={() => setHandover({ id: open, from: "", to: "", gate: false, outcome: true, edit: true })} />
      )}
      {handover && <HandoverDialog d={d} h={handover} onClose={() => setHandover(null)} />}
      {reason && db.ai_projects[reason] && <ReasonDialog p={db.ai_projects[reason]} onClose={() => setReason(null)} />}
      {dropping && db.ai_projects[dropping] && !isDropped(db.ai_projects[dropping]) && <DropDialog d={d} p={db.ai_projects[dropping]} onClose={() => setDropping(null)} />}
    </div>
  );
}

type Ctx = { d: ProjectData; open: (id: string) => void; add: (pitch: boolean, stage: string) => void; move: (p: AiProject, to: string) => void; notStuck: (id: string) => void; drop: (id: string) => void; restore: (p: AiProject, to?: string) => void };

function tone(d: ProjectData, s: string, pitches: boolean) {
  return stageTone(d.c, s, pitches);
}

const DROPPED = "\u0000dropped";

function Pipeline({ ctx, list, pitches }: { ctx: Ctx; list: AiProject[]; pitches: boolean }) {
  const { d } = ctx;
  const { c, db } = d;
  const [over, setOver] = useState<string | null>(null);
  const stages = pitches ? c.pitchStages : stageNames(c);
  const idle = Object.values(db.people).filter((p) => p.active);
  const dropped = list.filter(isDropped).sort((a, b) => Date.parse(b.dropped_at!) - Date.parse(a.dropped_at!));
  const live = list.filter((p) => !isDropped(p));
  return (
    <>
      <HScroll className="pipe reveal" hint="Scroll sideways to see every stage">
        <div className={cx("pipe-cols", pitches && "fit")} style={pitches ? { ["--cols" as string]: stages.length + 1 } : undefined}>
          {stages.map((s) => {
            let items = live.filter((p) => (pitches ? p.pitch_stage : p.stage) === s);
            const terminal = pitches ? isPitchOutcome(c, s) : s === lastStage(c);
            // Finished ones: newest first, and they never drop off.
            if (terminal) items = items.sort((a, b) => Date.parse(b.stage_entered_at) - Date.parse(a.stage_entered_at));
            return (
              <section
                key={s}
                className={cx("stage-col", over === s && "over")}
                data-tone={tone(d, s, pitches)}
                aria-label={s}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (over !== s) setOver(s);
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const p = db.ai_projects[e.dataTransfer.getData("text/x-project")];
                  if (p && isDropped(p)) ctx.restore(p, s);
                  else if (p) ctx.move(p, s);
                }}
              >
                <div className="stage-head">
                  <b>{s}</b>
                  {!pitches && isGate(c, s) && <span className="chip gate" title="Moving forward out of this stage needs the lead&apos;s approval">Approval</span>}
                  {terminal && <span className="chip term">{pitches ? "Outcome" : "Finished"}</span>}
                  <span className="n">{items.length}</span>
                </div>
                <div className="stage-body">
                  {terminal ? (
                    <div className="deliv">
                      {items.map((p) => (
                        <button key={p.id} type="button" draggable onDragStart={(e) => e.dataTransfer.setData("text/x-project", p.id)} onClick={() => ctx.open(p.id)}>
                          <b>{p.title}</b>
                          <span className="meta">{p.code}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    items.map((p) => <ProjectCard key={p.id} ctx={ctx} p={p} />)
                  )}
                  {!items.length && (
                    <span className="stage-empty">
                      {idle.length > 0 && <Blob id={idle[s.length % idle.length].id} pose="idle" size={26} />}
                      <span>Nothing here yet</span>
                    </span>
                  )}
                  {!terminal && (
                    <button type="button" className="add-card stage-add" onClick={() => ctx.add(pitches, s)}>
                      <Plus /> Add a {pitches ? "pitch" : "project"}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
          <section
            className={cx("stage-col", over === DROPPED && "over")}
            data-tone="drop"
            aria-label="Dropped"
            onDragOver={(e) => {
              e.preventDefault();
              if (over !== DROPPED) setOver(DROPPED);
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const p = db.ai_projects[e.dataTransfer.getData("text/x-project")];
              if (p && !isDropped(p)) ctx.drop(p.id);
            }}
          >
            <div className="stage-head">
              <b>Dropped</b>
              <span className="chip term">Stopped</span>
              <span className="n">{dropped.length}</span>
            </div>
            <div className="stage-body">
              <div className="deliv dropped">
                {dropped.map((p) => (
                  <button key={p.id} type="button" draggable onDragStart={(e) => e.dataTransfer.setData("text/x-project", p.id)} onClick={() => ctx.open(p.id)}>
                    <b>{p.title}</b>
                    <span className="meta">
                      {p.code} · from {droppedFrom(p)}
                    </span>
                    {p.drop_reason && <span className="why">{p.drop_reason}</span>}
                  </button>
                ))}
              </div>
              {!dropped.length && <span className="stage-empty drop-empty">Drag a {pitches ? "pitch" : "project"} here if it stops part-way.</span>}
            </div>
          </section>
        </div>
      </HScroll>
      <p className="meta">
        {pitches ? (
          "Drag a pitch to change its stage, or to Dropped if it stops before an outcome."
        ) : (
          <>
            Drag a card to another stage, or open it. Every move asks who takes it next; leaving an <b>Approval</b> stage forward also needs the lead&apos;s approval. The strip under a card compares its estimate with the due date. If one stops part-way, drag it to <b>Dropped</b>.
          </>
        )}
      </p>
    </>
  );
}

/** A project on the pipeline: who and what at a glance, health and timing up top. */
function ProjectCard({ ctx, p }: { ctx: Ctx; p: AiProject }) {
  const { d } = ctx;
  const { c, db, now } = d;
  const cards = d.cards.get(p.id) ?? [];
  const h = health(db, c, p, cards, now);
  const e = estimate(c, d.vBoard, p, now);
  const sch = schedule(c, d.vBoard, p, now);
  const main = mainPackage(c, p);
  const extra = p.packages.filter((n) => n !== main);
  const thisWeek = cards.filter((u) => u.sprint_number === d.sprint).length;
  const late = sch === "overdue";
  const wt = weight(c, p);
  const healthTip = h.k === "stuck" || h.k === "at-risk" ? `${h.label} · quiet ${h.days} day${h.days === 1 ? "" : "s"}` : h.label;
  return (
    <div
      className="pc"
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(ev) => {
        ev.dataTransfer.setData("text/x-project", p.id);
        ev.currentTarget.classList.add("dragging");
      }}
      onDragEnd={(ev) => ev.currentTarget.classList.remove("dragging")}
      onClick={(ev) => !(ev.target as Element).closest("[data-notstuck]") && ctx.open(p.id)}
      onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), ctx.open(p.id))}
    >
      <span className="pc-top">
        <span className="pc-code">{p.code}</span>
        {p.kind === "gifted" && <span className="c-tag c-tag-purple">Gifted</span>}
        <WeightPill n={wt} className="pc-wt" />
        {p.kind === "pitch" ? (
          <span className="pc-pitch">{p.pitch_stage}</span>
        ) : (
          <span className={cx("pc-dot", h.k)} tabIndex={0} aria-label={healthTip} onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
            <span className="pc-tip" role="tooltip">
              {healthTip}
            </span>
          </span>
        )}
      </span>
      <span className="pc-title">{p.title}</span>
      {main && (
        <span className="pc-type">
          {main}
          {extra.length > 0 && (
            <span className="more" title={extra.join(", ")}>
              {" "}+ {extra.length} more
            </span>
          )}
        </span>
      )}
      {p.stuck_note && (
        <span className="pc-note" title={p.stuck_note}>
          <NotePencil /> {p.stuck_note.length > 48 ? `${p.stuck_note.slice(0, 48)}…` : p.stuck_note}
        </span>
      )}
      <span className="pc-foot">
        {p.kind !== "pitch" && p.due_date && <span className={cx(late && "late")}>Due {fmtDay(dayStart(p.due_date))}</span>}
        {p.kind !== "pitch" && e && (!p.due_date || late) && <span>Est. {fmtDay(e)}</span>}
        {thisWeek > 0 && (
          <span className="pc-wk" title="Weekly cards on linked tasks this week">
            {thisWeek} weekly
          </span>
        )}
        {h.k === "stuck" && (
          <button type="button" className="notstuck" data-notstuck onClick={() => ctx.notStuck(p.id)}>
            Not stuck?
          </button>
        )}
        <span className="pc-who">
          <Avatars list={assignees(db, p)} size={22} />
        </span>
      </span>
    </div>
  );
}

type SortKey = "code" | "title" | "stage" | "pkg" | "who" | "wt" | "due" | "est" | "health";
const HEALTH_ORDER: Record<string, number> = { stuck: 0, "at-risk": 1, ack: 2, healthy: 3, done: 4 };

function Table({ ctx, list, pitches }: { ctx: Ctx; list: AiProject[]; pitches: boolean }) {
  const { d } = ctx;
  const { c, db, now } = d;
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "stage", dir: 1 });
  const stages = pitches ? c.pitchStages : stageNames(c);
  const rows = list.map((p) => {
    const h = health(db, c, p, d.cards.get(p.id), now);
    const done = p.kind === "pitch" || p.stage === lastStage(c) || isDropped(p);
    return {
      p,
      h,
      done,
      e: estimate(c, d.vBoard, p, now),
      sch: schedule(c, d.vBoard, p, now),
      who: assignees(db, p),
      stage: isDropped(p) ? `Dropped · from ${droppedFrom(p)}` : pitches ? (p.pitch_stage ?? "") : p.stage,
    };
  });
  type Row = (typeof rows)[number];
  const val: Record<SortKey, (r: Row) => string | number> = {
    code: (r) => Number(/(\d+)$/.exec(r.p.code)?.[1] ?? 0),
    title: (r) => r.p.title.toLowerCase(),
    stage: (r) => (isDropped(r.p) ? stages.length : stages.indexOf(r.stage)),
    pkg: (r) => mainPackage(c, r.p).toLowerCase(),
    who: (r) => (r.who[0]?.name ?? "~").toLowerCase(),
    wt: (r) => weight(c, r.p),
    due: (r) => (r.p.due_date ? dayStart(r.p.due_date) : Infinity),
    est: (r) => r.e ?? Infinity,
    health: (r) => HEALTH_ORDER[r.done ? "done" : r.h.k],
  };
  const sorted = [...rows].sort((a, b) => {
    const x = val[sort.key](a);
    const y = val[sort.key](b);
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || Number(val.code(a)) - Number(val.code(b));
  });
  const cols: { key: SortKey; label: string; num?: boolean }[] = [
    { key: "code", label: "ID" },
    { key: "title", label: "Title" },
    { key: "stage", label: "Stage" },
    { key: "pkg", label: "Package" },
    { key: "who", label: "Assignee" },
    { key: "wt", label: "Weight", num: true },
    ...(pitches
      ? []
      : ([
          { key: "due", label: "Due" },
          { key: "est", label: "Est. finish" },
          { key: "health", label: "Health" },
        ] as const)),
  ];
  return (
    <HScroll className="c-table-standalone-wrap reveal" hint="Scroll sideways for more columns">
      <table className="c-table c-table-standalone proj-table">
        <thead>
          <tr>
            {cols.map((col) => {
              const on = sort.key === col.key;
              return (
                <th
                  key={col.key}
                  className={cx("c-table-sort-th", on && "is-sorted", col.num && "num")}
                  aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                  tabIndex={0}
                  onClick={() => setSort({ key: col.key, dir: on ? (sort.dir === 1 ? -1 : 1) : 1 })}
                  onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), setSort({ key: col.key, dir: on ? (sort.dir === 1 ? -1 : 1) : 1 }))}
                >
                  {col.label}
                  {on ? sort.dir === 1 ? <CaretUp className="c-table-sort-icon" /> : <CaretDown className="c-table-sort-icon" /> : <CaretDown className="c-table-sort-icon" style={{ opacity: 0.4 }} />}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map(({ p, h, done, e, sch, who, stage }) => (
            <tr key={p.id} className="is-interactive is-clickable" tabIndex={0} onClick={() => ctx.open(p.id)} onKeyDown={(ev) => ev.key === "Enter" && ctx.open(p.id)}>
              <td className="meta num">{p.code}</td>
              <td>
                <b>{p.title}</b>
                {p.kind === "gifted" && (
                  <span className="c-tag c-tag-purple" style={{ marginLeft: 6 }}>
                    Gifted
                  </span>
                )}
              </td>
              <td>{stage}</td>
              <td>
                {mainPackage(c, p)}
                {p.packages.length > 1 && <span className="meta"> +{p.packages.length - 1}</span>}
              </td>
              <td>
                <span className="who-cell">
                  <Avatars list={who} size={22} />
                  <span className="meta">{who.map((w) => w.name.split(" ")[0]).join(", ")}</span>
                </span>
              </td>
              <td className="num">
                <WeightPill n={weight(c, p)} />
              </td>
              {!pitches && (
                <>
                  <td className="num">{p.due_date ? <span className={sch === "overdue" ? "late-text" : ""}>{fmtDay(dayStart(p.due_date), true)}</span> : <span className="meta">—</span>}</td>
                  <td className="num meta">{e ? fmtDay(e, true) : "—"}</td>
                  <td>{isDropped(p) ? <span className="c-badge c-badge-neutral">Dropped</span> : done ? <span className="c-badge c-badge-neutral">Delivered</span> : <HealthBadge h={h} />}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </HScroll>
  );
}

function Calendar({ ctx, list }: { ctx: Ctx; list: AiProject[] }) {
  const { d } = ctx;
  const { c, now } = d;
  const today = klDay(now);
  const [ym, setYm] = useState(() => [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1] as [number, number]);
  const [y, m] = ym;
  const shift = (n: number) => setYm(([yy, mm]) => [yy + Math.floor((mm + n) / 12), (((mm + n) % 12) + 12) % 12]);
  const DAYMS = 86_400_000;
  const start = Date.UTC(y, m, 1) - new Date(Date.UTC(y, m, 1)).getUTCDay() * DAYMS;
  const evs: Record<string, { id: string; t: string; cls: string }[]> = {};
  for (const p of list.filter((x) => x.stage !== lastStage(c) && !isDropped(x))) {
    if (p.due_date) (evs[p.due_date] ||= []).push({ id: p.id, t: p.title, cls: cx("ev due", schedule(c, d.vBoard, p, now) === "overdue" && "bad") });
    const e = estimate(c, d.vBoard, p, now);
    if (e) (evs[klDay(e)] ||= []).push({ id: p.id, t: `Est. ${p.title}`, cls: "ev est" });
  }
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(start + i * DAYMS);
    if (i >= 35 && dt.getUTCMonth() !== m) break;
    const k = dt.toISOString().slice(0, 10);
    cells.push(
      <div key={k} className={cx("cal-day", dt.getUTCMonth() !== m && "out", k === today && "today")}>
        <span className="d">{dt.getUTCDate()}</span>
        {(evs[k] ?? []).map((e, j) => (
          <button key={j} type="button" className={e.cls} title={e.t} onClick={() => ctx.open(e.id)}>
            {e.t}
          </button>
        ))}
      </div>,
    );
  }
  const noDate = list.filter((p) => !p.due_date && p.kind !== "pitch" && p.stage !== lastStage(c));
  return (
    <div className="pcal reveal" style={{ ["--i" as string]: 2 }}>
      <div className="cal-head">
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}>
          <CaretLeft />
        </button>
        <b>
          {MONTH[m]} {y}
        </b>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => shift(1)}>
          <CaretRight />
        </button>
      </div>
      <div className="cal-grid">
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((x) => (
          <div key={x} className="cal-dow">
            {x}
          </div>
        ))}
        {cells}
      </div>
      <div className="cal-key">
        <span className="ev due" style={{ cursor: "default" }}>
          Due date
        </span>
        <span className="ev est" style={{ cursor: "default" }}>
          Estimated finish
        </span>
        {noDate.length > 0 && (
          <span className="meta">
            No due date:{" "}
            {noDate.map((p) => (
              <button key={p.id} type="button" className="chip" style={{ marginRight: 4 }} onClick={() => ctx.open(p.id)}>
                {p.title}
              </button>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

