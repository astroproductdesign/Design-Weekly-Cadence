"use client";

import { useState } from "react";
import { ChartBar, CheckCircle, MinusCircle, ClockCounterClockwise, Warning, CurrencyCircleDollar, DownloadSimple, Gift, Lock, PresentationChart, UsersThree } from "@phosphor-icons/react";
import { PeriodPicker, periodLabel, Select, yearPeriod, type Period } from "../fields";
import { setPrice } from "@/lib/project-actions";
import {
  allProjects,
  droppedFrom,
  droppedProjects,
  everyProject,
  cost,
  dayStart,
  DAY,
  deliveredAt,
  estimate,
  fmtDay,
  fmtTime,
  inRange,
  klDay,
  isPitchOutcome,
  LOST_REASONS,
  WON_REASONS,
  lastStage,
  pitchWon,
  mainPackage,
  margin,
  marginClass,
  minPrice,
  MONTH,
  movesByProject,
  ms,
  names,
  price,
  rm,
  schedule,
  stageNames,
  takenBy,
  usualDays,
  weight,
  workload,
  type Who,
} from "@/lib/projects";
import type { AiProject } from "@/lib/types";
import { BarChart } from "./Charts";
import { cx } from "../ui";
import { downloadCsv, Lockbox, WeightPill, NotSetUp, NumberField, useProjectData, WhoAvatar, type ProjectData } from "./common";
import { DropDialog, HandoverDialog, ReasonDialog, requestMove, type Handover } from "./Dialogs";
import { restoreProject } from "@/lib/project-actions";
import { showToast } from "../Toaster";
import { ProjectDrawer } from "./ProjectDrawer";

type Tab = "overview" | "team" | "history" | "financials";
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const MON = MONTH.map((m) => m.slice(0, 3));
/** RM on a chart axis: RM 20K rather than RM 20,000. */
const rmShort = (n: number) => (Math.abs(n) >= 10_000 ? `RM ${Math.round(n / 1000)}K` : rm(n));

/** Years that have data, newest first (always including this year). */
function dataYears(d: ProjectData) {
  const ys = new Set<number>([Number(klDay(d.now).slice(0, 4))]);
  for (const p of Object.values(d.db.ai_projects)) ys.add(Number(klDay(ms(p.created_at)).slice(0, 4)));
  for (const m of Object.values(d.db.ai_project_moves)) ys.add(Number(klDay(ms(m.moved_at)).slice(0, 4)));
  return [...ys].sort((x, y) => y - x);
}

/** Standalone filters above a tab: labelled controls in one row, download on the right. */
function FilterRow({ children, onDownload, note }: { children: React.ReactNode; onDownload: () => void; note?: React.ReactNode }) {
  return (
    <div className="stats-filterrow">
      <div className="stats-filters">
        {children}
        <DownloadButton onClick={onDownload} />
      </div>
      {note && <p className="meta">{note}</p>}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="sf-group">
      <span className="sf-label">{label}</span>
      {children}
    </div>
  );
}

function DownloadButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm dl" onClick={onClick}>
      <DownloadSimple /> Download CSV
    </button>
  );
}

export function StatsPage() {
  const d = useProjectData();
  const [tab, setTab] = useState<Tab>("overview");
  const [open, setOpen] = useState<string | null>(null);
  const [handover, setHandover] = useState<Handover | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [dropping, setDropping] = useState<string | null>(null);
  if (!d.ready) return <div className="wrap xp"><NotSetUp /></div>;
  if (!d.me) return null;
  if (!d.seeStats)
    return (
      <div className="wrap xp">
        <Lockbox title="Stats is for the design lead and admins" tag="Locked">
          Who can open Stats is set in Settings → Roles &amp; access.
        </Lockbox>
      </div>
    );
  const t = tab === "financials" && !d.seeMoney ? "overview" : tab;
  const { db } = d;
  return (
    <div className="wrap xp">
      <div className="stats-head">
        <h1>Stats</h1>
        <p className="meta">How the pipeline, the team and the money are doing. As of {fmtDay(d.now, true)}.</p>
      </div>
      <div className="c-tabs" role="tablist">
        {(
          [
            ["overview", "Overview", ChartBar],
            ["team", "Team", UsersThree],
            ["history", "History", ClockCounterClockwise],
            ["financials", "Financials", CurrencyCircleDollar],
          ] as const
        ).map(([k, l, I]) => {
          const locked = k === "financials" && !d.seeMoney;
          return (
            <button key={k} type="button" role="tab" className={cx("c-tab", t === k && "active", locked && "is-disabled")} aria-selected={t === k} aria-disabled={locked} onClick={() => !locked && setTab(k)} title={locked ? "Only the roles allowed to see money" : undefined}>
              <I weight={t === k ? "fill" : "regular"} className="tab-ico" />
              {l}
              {locked && <Lock className="tab-ico" style={{ marginLeft: 6 }} />}
            </button>
          );
        })}
      </div>
      {t === "overview" && <Overview d={d} open={setOpen} />}
      {t === "team" && <Team d={d} />}
      {t === "history" && <History d={d} open={setOpen} />}
      {t === "financials" && <Financials d={d} />}
      {open && db.ai_projects[open] && (
        <ProjectDrawer key={open} d={d} id={open} onClose={() => setOpen(null)} onOpen={setOpen} onMove={(to) => requestMove(d, db.ai_projects[open], to, setHandover)} onReason={() => setReason(open)}
          onDrop={() => setDropping(open)}
          onOutcome={() => setHandover({ id: open, from: "", to: "", gate: false, outcome: true, edit: true })}
          onRestore={(to) => {
            const p = db.ai_projects[open];
            restoreProject(p);
            if (to && to !== droppedFrom(p)) requestMove(d, { ...p, dropped_at: null }, to, setHandover);
            else showToast(`${p.code} restored to ${droppedFrom(p)}.`);
          }}
        />
      )}
      {handover && <HandoverDialog d={d} h={handover} onClose={() => setHandover(null)} />}
      {reason && db.ai_projects[reason] && <ReasonDialog p={db.ai_projects[reason]} onClose={() => setReason(null)} />}
      {dropping && db.ai_projects[dropping] && <DropDialog d={d} p={db.ai_projects[dropping]} onClose={() => setDropping(null)} />}
    </div>
  );
}

function Overview({ d, open }: { d: ProjectData; open: (id: string) => void }) {
  const { c, db, now, vStats: V } = d;
  const last = lastStage(c);
  const all = allProjects(db);
  const byP = movesByProject(db);
  const w = workload(db, c);
  const risk = all
    .filter((p) => p.kind !== "pitch" && p.stage !== last && ["tight", "overdue"].includes(schedule(c, V, p, now)))
    .map((p) => {
      const est = estimate(c, V, p, now)!;
      return { p, est, over: (est - dayStart(p.due_date!)) / DAY, st: schedule(c, V, p, now) };
    })
    .sort((a, b) => b.over - a.over);
  const bott = stageNames(c)
    .slice(0, -1)
    .map((s) => {
      const here = all.filter((p) => p.kind !== "pitch" && p.stage === s);
      return { s, n: here.length, cur: avg(here.map((p) => (now - ms(p.stage_entered_at)) / DAY)), hist: usualDays(c, V, s) };
    })
    .filter((b) => b.n >= c.bottleneckMin && b.hist != null && b.cur > b.hist);
  const active = all.filter((p) => p.kind !== "pitch" && p.stage !== last).length;
  const thisMonth = klDay(now).slice(0, 7);
  const delivered = all.filter((p) => p.stage === last && klDay(deliveredAt(c, p, byP.get(p.id) ?? [])).slice(0, 7) === thisMonth).length;
  const drops = droppedProjects(db);
  const droppedIn = (mo: string) => drops.filter((p) => klDay(ms(p.dropped_at)).slice(0, 7) === mo).length;
  const vals = Object.values(V).filter((v): v is number => v != null);
  const counts = stageNames(c).map((s) => [s, all.filter((p) => p.kind !== "pitch" && p.stage === s).length] as const);
  const months: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(now + 8 * 3_600_000);
    dt.setUTCDate(1);
    dt.setUTCMonth(dt.getUTCMonth() - i);
    months.push(dt.toISOString().slice(0, 7));
  }
  const trend = months.map((mo) => [mo, all.filter((p) => p.stage === last && klDay(deliveredAt(c, p, byP.get(p.id) ?? [])).slice(0, 7) === mo).length, droppedIn(mo)] as const);
  const hot = w.rows.filter((r) => r.hot);
  const quiet = !risk.length && !bott.length && !hot.length;
  const top = w.rows[0]?.load || 1;
  const download = () =>
    downloadCsv("stats-overview.csv", [
      ["Pipeline weight", w.total],
      ["Active projects", active],
      ["Delivered this month", delivered],
      ["Dropped this month", droppedIn(thisMonth)],
      ["Avg stage velocity (days)", Math.round(avg(vals))],
      [],
      ["Stage", "Average days", "Projects now"],
      ...stageNames(c).map((s) => [s, V[s] != null ? Math.round(V[s]!) : "", counts.find(([x]) => x === s)?.[1] ?? 0]),
      [],
      ["Person", "Load", "Share %"],
      ...w.rows.map((r) => [r.who.name, r.load, Math.round(r.share)]),
    ]);

  return (
    <>
      <div className="section-bar">
        <div className={`c-banner ${quiet ? "c-banner-success" : "c-banner-warning"}`}>
          {quiet ? <CheckCircle className="icon" weight="fill" /> : <Warning className="icon" weight="fill" />}
          <div className="body">
            <p className="message">
              <b>{quiet ? "All clear across the pipeline." : `${risk.length + bott.length + hot.length} signals to look at.`}</b> {quiet ? "No deadline risks, bottlenecks or overloaded people." : "Details in Signals below."}
            </p>
          </div>
        </div>
        <DownloadButton onClick={download} />
      </div>
      <div className="c-stats">
        <div className="c-stat">
          <span className="c-stat-label">Pipeline weight</span>
          <span className="c-stat-value">{w.total}</span>
          <span className="c-stat-desc">Effort points on everything not yet delivered</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Active projects</span>
          <span className="c-stat-value">{active}</span>
          <span className="c-stat-desc">
            {stageNames(c)[0]} → {stageNames(c).slice(-2)[0]}, pitches not counted
          </span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Delivered this month</span>
          <span className="c-stat-value">{delivered}</span>
          <span className="c-stat-desc">
            Reached {last} in {MONTH[Number(thisMonth.slice(5)) - 1]}
          </span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Dropped this month</span>
          <span className="c-stat-value">{droppedIn(thisMonth)}</span>
          <span className="c-stat-desc">Projects and pitches stopped part-way</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Avg stage velocity</span>
          <span className="c-stat-value">{Math.round(avg(vals))} days</span>
          <span className="c-stat-desc">Average of the per-stage averages</span>
        </div>
      </div>
      <h2 className="section-title">Signals</h2>
      <div className="sig-grid">
        <section className="sig-card">
          <header>
            <h3>Deadline risk</h3>
            <span className={cx("c-badge", !risk.length ? "c-badge-success" : risk.some((r) => r.st === "overdue") ? "c-badge-error" : "c-badge-warning")}>{risk.length ? `${risk.length} project${risk.length === 1 ? "" : "s"}` : "All clear"}</span>
          </header>
          <p className="meta">Estimated to finish after, or within {c.tight} days of, the due date.</p>
          {risk.map((r) => (
            <button key={r.p.id} type="button" className="sig-item" onClick={() => open(r.p.id)}>
              <span className="sig-main">
                <span className="pc-code">{r.p.code}</span>
                <b>{r.p.title}</b>
                <span className="meta">
                  Due {fmtDay(dayStart(r.p.due_date!))} · Est. {fmtDay(r.est)}
                </span>
              </span>
              <span className={cx("c-badge", r.st === "overdue" ? "c-badge-error" : "c-badge-warning")}>
                {r.over > 0 ? `${Math.round(r.over)} days late` : `${Math.round(-r.over)} days spare`}
              </span>
            </button>
          ))}
        </section>
        <section className="sig-card">
          <header>
            <h3>Pipeline bottleneck</h3>
            <span className={cx("c-badge", bott.length ? "c-badge-warning" : "c-badge-success")}>{bott.length ? `${bott.length} stage${bott.length === 1 ? "" : "s"}` : "All clear"}</span>
          </header>
          <p className="meta">Stages with {c.bottleneckMin}+ projects that have been there longer than usual.</p>
          {bott.map((b) => (
            <div key={b.s} className="sig-item">
              <span className="sig-main">
                <b>{b.s}</b>
                <span className="meta">
                  {Math.round(b.cur)} days now · usually {Math.round(b.hist!)}
                </span>
              </span>
              <span className="c-badge c-badge-neutral">{b.n} projects</span>
            </div>
          ))}
        </section>
        <section className="sig-card">
          <header>
            <h3>Workload</h3>
            <span className={cx("c-badge", hot.length ? "c-badge-warning" : "c-badge-success")}>{hot.length ? `${hot.length} over ${c.share}%` : "Balanced"}</span>
          </header>
          <p className="meta">Share of the pipeline weight each person carries. Highlighted over {c.share}%.</p>
          {w.rows.map((r) => (
            <div key={r.who.key} className={cx("load-row", r.hot && "hot")}>
              <span className="load-who">
                <WhoAvatar who={r.who} size={20} />
                {r.who.name.split(" ")[0]}
              </span>
              <span className="track">
                <span className="fill" style={{ display: "block", width: `${(r.load / top) * 100}%` }} />
              </span>
              <span className="v">{Math.round(r.share)}%</span>
            </div>
          ))}
        </section>
      </div>
      <h2 className="section-title">Trends</h2>
      <div className="chart-grid">
        <BarChart
          title="Velocity"
          desc={`Average days in each stage, counting stays still in progress (pitches left out).${stageNames(c).some((s) => c.stages.find((x) => x.name === s)?.days != null) ? " Estimates use the usual days set in Settings where there is one." : ""}`}
          horizontal
          tableHead="Stage"
          labels={stageNames(c).slice(0, -1)}
          series={[{ label: "Average days", values: stageNames(c).slice(0, -1).map((s) => (V[s] != null ? Math.round(V[s]!) : 0)) }]}
          format={(n) => `${n} days`}
        />
        <BarChart
          title="Manpower"
          desc={`${w.total} points of pipeline load. Everyone on a project carries its full weight.`}
          horizontal
          tableHead="Person"
          labels={w.rows.map((r) => r.who.name.split(" ")[0])}
          series={[{ label: "Load (weight points)", values: w.rows.map((r) => r.load) }]}
        />
        <BarChart
          title="Projects in each stage"
          desc={`Today, pitches not counted.${bott.length ? ` Running long: ${bott.map((b) => b.s).join(", ")}.` : ""}`}
          horizontal
          tableHead="Stage"
          labels={counts.map(([s]) => s)}
          series={[{ label: "Projects", values: counts.map(([, n]) => n) }]}
        />
        <BarChart
          title="Delivered and dropped"
          desc="Projects delivered, and projects and pitches dropped, per month, last 6 months."
          tableHead="Month"
          labels={trend.map(([mo]) => `${MON[Number(mo.slice(5)) - 1]} ${mo.slice(2, 4)}`)}
          series={[
            { label: "Delivered", values: trend.map(([, n]) => n) },
            { label: "Dropped", values: trend.map(([, , n]) => n) },
          ]}
        />
      </div>
    </>
  );
}

function Team({ d }: { d: ProjectData }) {
  const { c, db, now } = d;
  const [r, setR] = useState<Period>(() => yearPeriod(Number(klDay(now).slice(0, 4))));
  const [open, setOpen] = useState<string | null>(null);
  const last = lastStage(c);
  // Moves people made on projects later dropped still count as their work.
  const all = everyProject(db);
  const byId = Object.fromEntries(all.map((p) => [p.id, p]));
  const rows = new Map<string, { who: Who; proj: Set<string>; handled: number; from: Record<string, number> }>();
  const touched = new Set<string>();
  let handled = 0;
  for (const [pid, moves] of movesByProject(db)) {
    if (!byId[pid]) continue;
    for (const m of moves) {
      if (!inRange(klDay(ms(m.moved_at)), r.from, r.to)) continue;
      touched.add(pid);
      handled++;
      for (const w of takenBy(db, m)) {
        const key = w.name.split(" ")[0];
        const row = rows.get(key) ?? { who: w, proj: new Set<string>(), handled: 0, from: {} };
        row.proj.add(pid);
        row.handled++;
        row.from[m.from_stage] = (row.from[m.from_stage] ?? 0) + 1;
        rows.set(key, row);
      }
    }
  }
  const totalDelivered = all.filter((p) => p.stage === last).length;
  const order = stageNames(c);
  const people = [...rows.values()]
    .map((x) => ({
      ...x,
      touched: x.proj.size,
      weight: [...x.proj].reduce((s, id) => s + weight(c, byId[id]), 0),
      delivered: [...x.proj].filter((id) => byId[id].stage === last).length,
      top: Object.entries(x.from)
        .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
        .slice(0, 2)
        .map(([s]) => s),
    }))
    .sort((a, b) => b.weight - a.weight);
  const download = () =>
    downloadCsv("stats-team.csv", [["Name", "Touched", "Handled", "Weight", "Delivered", "Top stages"], ...people.map((x) => [x.who.name, x.touched, x.handled, x.weight, x.delivered, x.top.join(" / ")])]);
  return (
    <>
      <FilterRow onDownload={download} note="Built from the handover on each stage move: who took the project next. The tracker started recording this in May 2026.">
        <Field label="Moves made in">
          <PeriodPicker label="Moves made in" value={r} onChange={setR} years={dataYears(d)} allowAll />
        </Field>
      </FilterRow>
      <div className="c-stats">
        <div className="c-stat">
          <span className="c-stat-label">Projects touched</span>
          <span className="c-stat-value">{touched.size}</span>
          <span className="c-stat-desc">With at least one handover in this period</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Stages handled</span>
          <span className="c-stat-value">{handled}</span>
          <span className="c-stat-desc">Handovers confirmed by the team</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Total weight</span>
          <span className="c-stat-value">{[...touched].reduce((s, id) => s + weight(c, byId[id]), 0)}</span>
          <span className="c-stat-desc">Of all touched projects</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Projects delivered</span>
          <span className="c-stat-value">{totalDelivered}</span>
          <span className="c-stat-desc">All time</span>
        </div>
      </div>
      {people.length > 0 && (
        <BarChart
          title="Handovers by person"
          desc="How many stage moves each person took on in this period."
          horizontal
          tableHead="Person"
          labels={people.map((x) => x.who.name.split(" ")[0])}
          series={[{ label: "Stages handled", values: people.map((x) => x.handled) }]}
        />
      )}
      <div className="c-table-standalone-wrap c-table-scroll-x">
        <table className="c-table c-table-standalone stats-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Touched</th>
              <th>Handled</th>
              <th>Weight</th>
              <th>Delivered</th>
              <th>Top stages</th>
            </tr>
          </thead>
          <tbody>
            {people.map((x) => [
              <tr key={x.who.key} className="row-p" tabIndex={0} aria-expanded={open === x.who.key} onClick={() => setOpen(open === x.who.key ? null : x.who.key)} onKeyDown={(e) => e.key === "Enter" && setOpen(open === x.who.key ? null : x.who.key)}>
                <td>
                  <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <WhoAvatar who={x.who} /> <b>{x.who.name.split(" ")[0]}</b>
                  </span>
                </td>
                <td>{x.touched}</td>
                <td>{x.handled}</td>
                <td>{x.weight}</td>
                <td>
                  {x.delivered} of {totalDelivered}
                </td>
                <td className="meta">{x.top.join(", ")}</td>
              </tr>,
              open === x.who.key && (
                <tr key={`${x.who.key}-open`}>
                  <td colSpan={6} style={{ background: "var(--ground)" }}>
                    <span className="label">Stage breakdown · moves out of each stage</span>
                    <div className="bars" style={{ marginTop: 6 }}>
                      {Object.entries(x.from)
                        .sort((a, b) => b[1] - a[1])
                        .map(([s, n]) => (
                          <div key={s} className="brow">
                            <span>{s}</span>
                            <span className="track">
                              <span className="fill" style={{ display: "block", width: `${(n / Math.max(...Object.values(x.from))) * 100}%` }} />
                            </span>
                            <span className="v">{n}</span>
                          </div>
                        ))}
                    </div>
                  </td>
                </tr>
              ),
            ])}
            {!people.length && (
              <tr>
                <td colSpan={6} className="empty">
                  No handovers in this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function History({ d, open: openProject }: { d: ProjectData; open: (id: string) => void }) {
  const { c, db } = d;
  const [type, setType] = useState("");
  const [period, setPeriod] = useState<Period>({ kind: "all", from: "", to: "" });
  const { from, to } = period;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const last = lastStage(c);
  const all = allProjects(db);
  const byP = movesByProject(db);
  const at = (p: AiProject) => deliveredAt(c, p, byP.get(p.id) ?? []);
  const deliv = all.filter((p) => p.stage === last && (!type || mainPackage(c, p) === type) && inRange(klDay(at(p)), from, to)).sort((a, b) => at(b) - at(a));
  const groups = new Map<string, AiProject[]>();
  for (const p of deliv) {
    const k = klDay(at(p)).slice(0, 7);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  // Pitch outcomes follow the same filters, by the day each was decided (or added, when that wasn't recorded).
  const decidedIn = (f: string, t: string) =>
    all
      .filter((p) => p.kind === "pitch" && isPitchOutcome(c, p.pitch_stage) && (!type || mainPackage(c, p) === type) && inRange(klDay(ms(p.outcome_at ?? p.created_at)), f, t))
      .sort((a, b) => ms(b.outcome_at ?? b.created_at) - ms(a.outcome_at ?? a.created_at));
  const decided = decidedIn(from, to);
  const won = decided.filter((p) => p.pitch_stage === pitchWon(c)).length;
  const prev = previousPeriod(period);
  const before = prev ? decidedIn(prev.from, prev.to) : [];
  const tagTally = (list: AiProject[], order: string[]) => {
    const m = new Map<string, number>();
    for (const p of list) for (const t of p.outcome_tags ?? []) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]));
  };
  const wonBy = tagTally(decided.filter((p) => p.pitch_stage === pitchWon(c)), WON_REASONS);
  const lostBy = tagTally(decided.filter((p) => p.pitch_stage !== pitchWon(c)), LOST_REASONS);
  // Dropped part-way, matching the same filters (by the day it was dropped).
  const drops = droppedProjects(db).filter((p) => (!type || mainPackage(c, p) === type) && inRange(klDay(ms(p.dropped_at)), from, to));
  const droppedPitches = droppedProjects(db).filter((p) => p.kind === "pitch" && (!type || mainPackage(c, p) === type) && inRange(klDay(ms(p.dropped_at)), from, to));
  const daysIn = (p: AiProject) => Math.max(0, Math.round((ms(p.dropped_at) - ms(p.created_at)) / DAY));
  const tally = (key: (p: AiProject) => string, order: string[]) => {
    const m = new Map<string, number>();
    for (const p of drops) m.set(key(p), (m.get(key(p)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]));
  };
  const byReason = tally((p) => p.drop_reason || "No reason", c.dropReasons);
  const byStage = tally((p) => `${p.kind === "pitch" ? "Pitch · " : ""}${droppedFrom(p)}`, [...stageNames(c), ...c.pitchStages.map((x) => `Pitch · ${x}`)]);
  const download = () =>
    downloadCsv("stats-history.csv", [
      ["Delivered", "ID", "Title", "Package", "Weight"],
      ...deliv.map((p) => [klDay(at(p)), p.code, p.title, mainPackage(c, p), weight(c, p)]),
      [],
      ["Pitch", "Title", "Package", "Outcome", "Reasons", "Note", ...(d.seeMoney ? ["Baseline cost"] : [])],
      ...decided.map((p) => [p.code, p.title, mainPackage(c, p), p.pitch_stage, (p.outcome_tags ?? []).join("; "), p.outcome_note ?? "", ...(d.seeMoney ? [cost(d.money, p)] : [])]),
      ...droppedPitches.map((p) => [p.code, p.title, mainPackage(c, p), "Dropped", p.drop_reason ?? "", p.drop_note ?? "", ...(d.seeMoney ? [cost(d.money, p)] : [])]),
      [],
      ["Dropped", "ID", "Title", "Kind", "Package", "Dropped from", "Reason", "What happened", "Days in"],
      ...drops.map((p) => [klDay(ms(p.dropped_at)), p.code, p.title, p.kind, mainPackage(c, p), droppedFrom(p), p.drop_reason ?? "", p.drop_note ?? "", daysIn(p)]),
    ]);
  return (
    <>
      <FilterRow onDownload={download}>
        <Field label="Product type">
          <Select
            size="sm"
            searchable
            searchPlaceholder="Search packages"
            label="Product type"
            value={type}
            onChange={setType}
            options={[{ value: "", label: "All types" }, ...[...c.packages].sort((a, b) => a.tier - b.tier).map((k) => ({ value: k.name, label: k.name, group: `Tier ${k.tier} · ${c.tiers[String(k.tier)] ?? ""}` }))]}
            style={{ width: 240 }}
          />
        </Field>
        <Field label="Delivered or dropped in">
          <PeriodPicker label="Delivered or dropped in" value={period} onChange={setPeriod} years={dataYears(d)} allowAll />
        </Field>
      </FilterRow>
      <div className="c-stats">
        <div className="c-stat">
          <span className="c-stat-label">Projects delivered</span>
          <span className="c-stat-value">{deliv.length}</span>
          <span className="c-stat-desc">{type ? `Main package ${type}` : "All product types"}, {periodLabel(period).toLowerCase() === "all time" ? "all time" : periodLabel(period)}</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Total weight</span>
          <span className="c-stat-value">{deliv.reduce((s, p) => s + weight(c, p), 0)}</span>
          <span className="c-stat-desc">Effort points delivered</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Average weight</span>
          <span className="c-stat-value">{deliv.length ? Math.round((deliv.reduce((s, p) => s + weight(c, p), 0) / deliv.length) * 10) / 10 : 0}</span>
          <span className="c-stat-desc">Per delivered project</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Gifted</span>
          <span className="c-stat-value">{deliv.filter((p) => p.kind === "gifted").length}</span>
          <span className="c-stat-desc">Of the delivered projects</span>
        </div>
      </div>
      {groups.size > 0 && (
        <BarChart
          title="Delivered per month"
          desc="Projects that reached the last stage, by month (matching the filters above)."
          tableHead="Month"
          labels={[...groups.keys()].reverse().map((mo) => `${MON[Number(mo.slice(5)) - 1]} ${mo.slice(2, 4)}`)}
          series={[{ label: "Delivered", values: [...groups.values()].reverse().map((ps) => ps.length) }]}
        />
      )}
      {[...groups.entries()].map(([mo, ps]) => (
        <div key={mo} className="month">
          <div className="month-h">
            <span>
              {MONTH[Number(mo.slice(5)) - 1].toUpperCase()} {mo.slice(0, 4)} · Total weight {ps.reduce((s, p) => s + weight(c, p), 0)}
            </span>
            <span>{ps.length} delivered</span>
          </div>
          {ps.map((p) => (
            <div key={p.id} className="dv">
              <button type="button" aria-expanded={!!open[p.id]} onClick={() => setOpen({ ...open, [p.id]: !open[p.id] })}>
                <span className="meta">{p.code}</span>
                <span className="t">{p.title}</span>
                {p.kind === "gifted" && <span className="chip gift">Gifted</span>}
                <span className="chip pkg">{mainPackage(c, p)}</span>
                <WeightPill n={weight(c, p)} />
                <span className="meta">{open[p.id] ? "▲" : "▼"}</span>
              </button>
              {open[p.id] && (
                <div className="trail">
                  <span className="label">Stage trail</span>
                  {(byP.get(p.id) ?? []).map((m) => (
                    <div key={m.id}>
                      <span className="meta">{fmtTime(ms(m.moved_at))}</span>
                      <span>
                        {m.from_stage} → {m.to_stage} · {names(takenBy(db, m))}
                        {m.lead_approved && <span className="lead"> Lead approved at checkpoint</span>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
      {!deliv.length && <div className="c-empty is-section"><h4>No deliveries match</h4><p>Try another product type or date range.</p></div>}
      <h2 className="section-title">Dropped</h2>
      {drops.length ? (
        <div className="stack-16">
          <div className="c-stats">
            <div className="c-stat">
              <span className="c-stat-label">Dropped</span>
              <span className="c-stat-value">{drops.length}</span>
              <span className="c-stat-desc">
                {[["project", drops.filter((p) => p.kind !== "pitch").length], ["pitch", drops.filter((p) => p.kind === "pitch").length]].map(([w, n]) => `${n} ${w}${n === 1 ? "" : w === "pitch" ? "es" : "s"}`).join(", ")}
              </span>
            </div>
            <div className="c-stat">
              <span className="c-stat-label">Top reason</span>
              <span className="c-stat-value stat-text">{byReason[0][0]}</span>
              <span className="c-stat-desc">
                {byReason[0][1]} of {drops.length}
              </span>
            </div>
            <div className="c-stat">
              <span className="c-stat-label">Average days in</span>
              <span className="c-stat-value">{Math.round(avg(drops.map(daysIn)))}</span>
              <span className="c-stat-desc">From being added to being dropped</span>
            </div>
            <div className="c-stat">
              <span className="c-stat-label">Weight dropped</span>
              <span className="c-stat-value">{drops.reduce((s, p) => s + weight(c, p), 0)}</span>
              <span className="c-stat-desc">Effort points that didn&apos;t finish</span>
            </div>
          </div>
          <div className="chart-grid two">
            <BarChart title="Why they were dropped" desc="Dropped projects and pitches, by the reason picked." horizontal tableHead="Reason" labels={byReason.map(([r]) => r)} series={[{ label: "Dropped", values: byReason.map(([, n]) => n) }]} />
            <BarChart title="Where they stopped" desc="The stage each one was in when it was dropped." horizontal tableHead="Stage" labels={byStage.map(([r]) => r)} series={[{ label: "Dropped", values: byStage.map(([, n]) => n) }]} />
          </div>
          <div className="c-table-standalone-wrap c-table-scroll-x">
            <table className="c-table c-table-standalone stats-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Title</th>
                  <th>Dropped from</th>
                  <th>Reason</th>
                  <th>What happened</th>
                  <th style={{ textAlign: "right" }}>Days in</th>
                  <th>Dropped on</th>
                </tr>
              </thead>
              <tbody>
                {drops.map((p) => (
                  <tr key={p.id} className="is-interactive is-clickable" tabIndex={0} onClick={() => openProject(p.id)} onKeyDown={(ev) => ev.key === "Enter" && openProject(p.id)}>
                    <td className="meta">{p.code}</td>
                    <td>
                      <b>{p.title}</b>
                      {p.kind === "pitch" && <span className="meta"> · pitch</span>}
                    </td>
                    <td>{droppedFrom(p)}</td>
                    <td>{p.drop_reason}</td>
                    <td className="meta drop-note-cell">{p.drop_note}</td>
                    <td style={{ textAlign: "right" }}>{daysIn(p)}</td>
                    <td className="meta">{fmtDay(ms(p.dropped_at), true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="c-empty is-section">
          <h4>Nothing dropped</h4>
          <p>No projects or pitches were dropped{type || from || to ? " for these filters" : " yet"}.</p>
        </div>
      )}
      <h2 className="section-title">Pitch outcomes</h2>
      <div className="stack-16">
        <PitchSummary period={period} prev={prev} decided={decided} before={before} won={won} wonBy={wonBy} lostBy={lostBy} wonStage={pitchWon(c)} />
        {(wonBy.length > 0 || lostBy.length > 0) && (
          <div className="chart-grid two">
            <BarChart title="Reasons we won" desc="Won pitches, by the reasons ticked. One pitch can have several." horizontal tableHead="Reason" labels={wonBy.map(([r]) => r)} series={[{ label: "Won", values: wonBy.map(([, n]) => n), color: "#00C26E" }]} />
            <BarChart title="Reasons we lost" desc="Lost pitches, by the reasons ticked. One pitch can have several." horizontal tableHead="Reason" labels={lostBy.map(([r]) => r)} series={[{ label: "Lost", values: lostBy.map(([, n]) => n), color: "#FD3343" }]} />
          </div>
        )}
        <div className="c-stats">
          <div className="c-stat">
            <span className="c-stat-label">Win rate</span>
            <span className="c-stat-value">{decided.length ? Math.round((won / decided.length) * 100) : 0}%</span>
          </div>
          <div className="c-stat" data-tone="good">
            <span className="c-stat-label">Won</span>
            <span className="c-stat-value">{won}</span>
          </div>
          <div className="c-stat" data-tone="bad">
            <span className="c-stat-label">Lost</span>
            <span className="c-stat-value">{decided.length - won}</span>
          </div>
          <div className="c-stat">
            <span className="c-stat-label">Dropped</span>
            <span className="c-stat-value">{droppedPitches.length}</span>
            <span className="c-stat-desc">Stopped before an outcome; not in the win rate</span>
          </div>
          {d.seeMoney && (
            <div className="c-stat">
              <span className="c-stat-label">Total pitch cost</span>
              <span className="c-stat-value">{rm(decided.reduce((s, p) => s + cost(d.money, p), 0))}</span>
            </div>
          )}
        </div>
        <div className="c-table-standalone-wrap c-table-scroll-x">
          <table className="c-table c-table-standalone stats-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Title</th>
                <th>Package</th>
                <th>Outcome</th>
                <th>Reasons</th>
                <th>Note</th>
                {d.seeMoney && <th style={{ textAlign: "right" }}>Baseline cost</th>}
              </tr>
            </thead>
            <tbody>
              {decided.map((p) => (
                <tr key={p.id}>
                  <td className="meta">{p.code}</td>
                  <td>
                    <b>{p.title}</b>
                  </td>
                  <td>{mainPackage(c, p)}</td>
                  <td>{p.pitch_stage === pitchWon(c) ? <span className="mg good">✓ Won</span> : <span className="mg bad">✗ Lost</span>}</td>
                  <td className="drop-note-cell">
                    {p.outcome_tags?.length ? (
                      p.outcome_tags.map((t) => (
                        <span key={t} className="drop-chip">
                          {t}
                        </span>
                      ))
                    ) : (
                      <span className="oc-none">No reason tag</span>
                    )}
                  </td>
                  <td className="drop-note-cell">{p.outcome_note || <span className="oc-none">No note</span>}</td>
                  {d.seeMoney && <td style={{ textAlign: "right" }}>{rm(cost(d.money, p))}</td>}
                </tr>
              ))}
              {droppedPitches.map((p) => (
                <tr key={p.id}>
                  <td className="meta">{p.code}</td>
                  <td>
                    <b>{p.title}</b>
                  </td>
                  <td>{mainPackage(c, p)}</td>
                  <td>
                    <span className="meta">Dropped</span>
                  </td>
                  <td className="drop-note-cell">{p.drop_reason && <span className="drop-chip">{p.drop_reason}</span>}</td>
                  <td className="drop-note-cell">{p.drop_note}</td>
                  {d.seeMoney && <td style={{ textAlign: "right" }}>{rm(cost(d.money, p))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** The period just before: last year, last quarter, or the same number of days before. None for "all time". */
function previousPeriod(p: Period): Period | null {
  if (p.kind === "all" || !p.from || !p.to) return null;
  const y = Number(p.from.slice(0, 4));
  if (p.kind === "year") return yearPeriod(y - 1);
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const a = Date.parse(`${p.from}T00:00:00Z`);
  const b = Date.parse(`${p.to}T00:00:00Z`);
  if (p.kind === "quarter") {
    const m = Number(p.from.slice(5, 7)) - 1;
    const start = Date.UTC(y, m - 3, 1);
    return { kind: "quarter", from: day(start), to: day(Date.UTC(y, m, 0)) };
  }
  const len = b - a + DAY;
  return { kind: "dates", from: day(a - len), to: day(b - len) };
}

/** A plain-words summary of pitch outcomes for the filters, built from the reason tags (no AI). */
function PitchSummary({
  period,
  prev,
  decided,
  before,
  won,
  wonBy,
  lostBy,
  wonStage,
}: {
  period: Period;
  prev: Period | null;
  decided: AiProject[];
  before: AiProject[];
  won: number;
  wonBy: [string, number][];
  lostBy: [string, number][];
  wonStage: string;
}) {
  const when = period.kind === "all" ? "across all pitches" : `in ${periodLabel(period)}`;
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  const rate = pct(won, decided.length);
  const wonBefore = before.filter((p) => p.pitch_stage === wonStage).length;
  const rateBefore = pct(wonBefore, before.length);
  const untagged = decided.filter((p) => !p.outcome_tags?.length).length;
  const top = (list: [string, number][]) =>
    list.slice(0, 2).map(([t, n], i) => (
      <span key={t}>
        {i > 0 && " and "}
        <b>
          {t} ({n})
        </b>
      </span>
    ));
  const lost = decided.length - won;
  return (
    <div className="c-banner c-banner-neutral pitch-summary" role="status">
      <div className="body">
        <p className="message">
          <b>Summary · {period.kind === "all" ? "All time" : periodLabel(period)}.</b>{" "}
          {!decided.length ? (
            `No pitches were won or lost ${when}.`
          ) : (
            <>
              {won} of {decided.length} pitch{decided.length === 1 ? "" : "es"} won ({rate}%) {when}
              {prev && before.length > 0 ? (
                <>
                  , {rate > rateBefore ? <span className="mg good">up from {rateBefore}%</span> : rate < rateBefore ? <span className="mg bad">down from {rateBefore}%</span> : `the same as`} {rate === rateBefore ? `${rateBefore}%` : ""} in {periodLabel(prev)}.
                </>
              ) : (
                "."
              )}
            </>
          )}
        </p>
        {decided.length > 0 && (
          <p className="message">
            {won > 0 && (wonBy.length ? <>Won mostly for {top(wonBy)}. </> : "Wins have no reason tags yet. ")}
            {lost > 0 && (lostBy.length ? <>Lost mostly to {top(lostBy)}.</> : "Losses have no reason tags yet.")}
          </p>
        )}
        {untagged > 0 && decided.length > 0 && (
          <p className="meta">
            {untagged} decided pitch{untagged === 1 ? " has" : "es have"} no reason tag yet; add {untagged === 1 ? "it" : "them"} with Edit reason in the pitch&apos;s panel.
          </p>
        )}
      </div>
    </div>
  );
}

function Financials({ d }: { d: ProjectData }) {
  const { c, db, money } = d;
  const [r, setR] = useState<Period>({ kind: "all", from: "", to: "" });
  const inP = (p: AiProject) => inRange(klDay(ms(p.created_at)), r.from, r.to);
  const all = allProjects(db).filter(inP);
  const com = all.filter((p) => p.kind === "project");
  const gif = all.filter((p) => p.kind === "gifted");
  const pit = all.filter((p) => p.kind === "pitch");
  // Dropped part-way: out of revenue and margin, shown on their own.
  const drp = droppedProjects(db).filter(inP);
  const rev = com.reduce((s, p) => s + price(db, p).value, 0);
  const cst = com.reduce((s, p) => s + cost(money, p), 0);
  const byType = new Map<string, { rev: number; cost: number }>();
  for (const p of com) {
    const t = byType.get(mainPackage(c, p)) ?? { rev: 0, cost: 0 };
    t.rev += price(db, p).value;
    t.cost += cost(money, p);
    byType.set(mainPackage(c, p), t);
  }
  const types = [...byType.entries()].map(([t, v]) => ({ t, ...v, m: v.rev ? ((v.rev - v.cost) / v.rev) * 100 : 0 }));
  const row = (p: AiProject) => {
    const pr = price(db, p);
    return (
      <tr key={p.id}>
        <td className="meta">{p.code}</td>
        <td>
          <b>{p.title}</b>
        </td>
        <td>{mainPackage(c, p)}</td>
        <td className="meta">{p.dropped_at ? `Dropped · from ${droppedFrom(p)}` : p.kind === "pitch" ? p.pitch_stage : p.stage}</td>
        <td style={{ textAlign: "right" }}>{rm(cost(money, p))}</td>
        <td style={{ textAlign: "right" }}>
          {p.kind !== "project" || p.dropped_at ? (
            <span className="meta">—</span>
          ) : (
            <span className={cx("price-edit", pr.suggested && "default")} title={pr.suggested ? "Suggested: the sum of minimum prices. Type the real price." : "Selling price"}>
              <NumberField value={pr.suggested ? null : pr.value} placeholder={String(pr.value)} allowBlank min={0} label={`Selling price for ${p.title}`} width={110} onSave={(v) => setPrice(p, v)} />
            </span>
          )}
        </td>
        <td style={{ textAlign: "right" }}>{p.kind === "project" && !p.dropped_at ? <span className={cx("mg", marginClass(c, margin(db, p)))}>{margin(db, p).toFixed(1)}%</span> : <span className="meta">—</span>}</td>
      </tr>
    );
  };
  const download = () =>
    downloadCsv("stats-financials.csv", [
      ["ID", "Title", "Kind", "Type", "Stage", "Baseline cost", "Selling price", "Suggested price", "Margin %"],
      ...all.map((p) => [p.code, p.title, p.kind, mainPackage(c, p), p.kind === "pitch" ? p.pitch_stage : p.stage, cost(money, p), p.kind === "project" ? price(db, p).value : "", p.kind === "project" && price(db, p).suggested ? "yes" : "", p.kind === "project" ? margin(db, p).toFixed(1) : ""]),
      ...drp.map((p) => [p.code, p.title, p.kind, mainPackage(c, p), `Dropped (from ${droppedFrom(p)})`, cost(money, p), "", "", ""]),
    ]);
  return (
    <>
      <FilterRow
        onDownload={download}
        note={<>Counts projects by the date they were created. Totals cover commercial projects only; the table shows all: {com.length} commercial, {gif.length} gifted, {pit.length} pitches, {drp.length} dropped. A grey price is the suggested one (the sum of minimum prices); type over it to set the real price.</>}
      >
        <Field label="Created in">
          <PeriodPicker label="Created in" value={r} onChange={setR} years={dataYears(d)} allowAll />
        </Field>
      </FilterRow>
      <div className="c-stats">
        <div className="c-stat">
          <span className="c-stat-label">Total revenue</span>
          <span className="c-stat-value">{rm(rev)}</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Total cost</span>
          <span className="c-stat-value">{rm(cst)}</span>
        </div>
        <div className="c-stat" data-tone="good">
          <span className="c-stat-label">Gross margin</span>
          <span className="c-stat-value">{rm(rev - cst)}</span>
        </div>
        <div className="c-stat">
          <span className="c-stat-label">Avg margin %</span>
          <span className="c-stat-value">{com.length ? avg(com.map((p) => margin(db, p))).toFixed(1) : "0.0"}%</span>
          <span className="c-stat-desc">Average of each project&apos;s margin</span>
        </div>
      </div>
      <div className="c-banner c-banner-neutral">
        <Gift className="icon" weight="fill" />
        <div className="body">
          <p className="message">
            <b>{gif.length} gifted projects</b>: goodwill cost absorbed {rm(gif.reduce((s, p) => s + cost(money, p), 0))} (left out of the margin above).
          </p>
        </div>
      </div>
      <div className="c-banner c-banner-info">
        <PresentationChart className="icon" weight="fill" />
        <div className="body">
          <p className="message">
            <b>{pit.length} pitches</b>: estimated value {rm(pit.reduce((s, p) => s + minPrice(money, p), 0))} at minimum prices (left out of revenue above).
          </p>
        </div>
      </div>
      {drp.length > 0 && (
        <div className="c-banner c-banner-neutral">
          <MinusCircle className="icon" weight="fill" />
          <div className="body">
            <p className="message">
              <b>{drp.length} dropped</b>: baseline cost {rm(drp.reduce((s, p) => s + cost(money, p), 0))} for the packages they had (left out of revenue and margin above).
            </p>
          </div>
        </div>
      )}
      {types.length > 0 && (
        <div className="chart-grid two">
          <BarChart
            title="Revenue and cost by product type"
            desc="Commercial projects, grouped by their main package."
            horizontal
            tableHead="Product type"
            labels={[...types].sort((a, b) => b.rev - a.rev).map((x) => x.t)}
            series={[
              { label: "Revenue", values: [...types].sort((a, b) => b.rev - a.rev).map((x) => Math.round(x.rev)) },
              { label: "Cost", values: [...types].sort((a, b) => b.rev - a.rev).map((x) => Math.round(x.cost)) },
            ]}
            format={rmShort}
          />
          <BarChart
            title="Margin by product type"
            desc={`Margin colours in the table: green from ${c.marginGood}%, amber from ${c.marginMid}%.`}
            horizontal
            tableHead="Product type"
            labels={[...types].sort((a, b) => b.m - a.m).map((x) => x.t)}
            series={[{ label: "Margin", values: [...types].sort((a, b) => b.m - a.m).map((x) => Math.round(x.m * 10) / 10) }]}
            format={(n) => `${n}%`}
          />
        </div>
      )}
      <div className="c-table-standalone-wrap c-table-scroll-x">
        <table className="c-table c-table-standalone stats-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Title</th>
              <th>Type</th>
              <th>Stage</th>
              <th style={{ textAlign: "right" }}>Baseline cost</th>
              <th style={{ textAlign: "right" }}>Selling price (RM)</th>
              <th style={{ textAlign: "right" }}>Margin %</th>
            </tr>
          </thead>
          <tbody>
            <tr className="grp">
              <td colSpan={7}>Commercial · {com.length}</td>
            </tr>
            {com.map(row)}
            <tr className="grp">
              <td colSpan={7}>Gifted · {gif.length}</td>
            </tr>
            {gif.map(row)}
            <tr className="grp">
              <td colSpan={7}>Pitches · {pit.length}</td>
            </tr>
            {pit.map(row)}
            {drp.length > 0 && (
              <>
                <tr className="grp">
                  <td colSpan={7}>Dropped · {drp.length}</td>
                </tr>
                {drp.map(row)}
              </>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

