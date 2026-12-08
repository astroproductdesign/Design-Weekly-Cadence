"use client";

// KULT projects → Gantt. One continuous timeline across every year with
// projects, scrolled sideways. The period picker (year, quarter or dates, as
// in Stats) fits that period to the screen; zoom in or out from there. Rows are
// projects, or people (the stretches each person held). Read-only: click a bar
// to open the project's panel.

import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Barbell,
  CaretLeft,
  CaretRight,
  DownloadSimple,
  Info,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
} from "@phosphor-icons/react";
import {
  DAY,
  fmtDay,
  names,
  stageNames,
  stageTone,
  type Who,
} from "@/lib/projects";
import {
  dayMs,
  ganttBar,
  ganttYears,
  monthly,
  monthStart,
  type GBar,
  type GPiece,
} from "@/lib/gantt";
import { todayKL } from "@/lib/sprint";
import type { AiProject } from "@/lib/types";
import {
  PeriodPicker,
  periodLabel,
  Select,
  yearPeriod,
  type Period,
} from "../fields";
import { Popover } from "../Popover";
import { cx } from "../ui";
import { downloadCsv, WeightPill, WhoAvatar, type ProjectData } from "./common";

type By = "projects" | "people";
type Sort = "running" | "newest" | "oldest" | "due" | "stage" | "weight";
type PeopleSort = "busy" | "team";
const SORTS: { value: Sort; label: string }[] = [
  {
    value: "running",
    label: "Running first",
  },
  {
    value: "newest",
    label: "Newest added",
  },
  { value: "oldest", label: "Oldest added" },
  { value: "due", label: "Due date" },
  { value: "stage", label: "Stage" },
  { value: "weight", label: "Weight" },
];
// The chosen sort is a per-person convenience, remembered in this browser only.
const SORT_KEY = "gantt-sort";
function savedSort(): { sort: Sort; people: PeopleSort } {
  try {
    const v = JSON.parse(localStorage.getItem(SORT_KEY) ?? "{}");
    return {
      sort: SORTS.some((x) => x.value === v.sort) ? v.sort : "running",
      people: v.people === "team" ? "team" : "busy",
    };
  } catch {
    return { sort: "running", people: "busy" };
  }
}

/** Order bars for the chosen sort. "Running first": running (past due, then soonest due, then no date), then finished, newest first. */
function sortBars(
  bars: GBar[],
  sort: Sort,
  stages: string[],
  pitchStages: string[],
  now: number,
) {
  const live = (b: GBar) => b.status === "running";
  const due = (b: GBar) => b.due ?? Infinity;
  const stageRank = (b: GBar) =>
    b.status === "dropped"
      ? -2
      : b.p.kind === "pitch"
        ? -1 + pitchStages.indexOf(b.stage) / 100
        : b.status === "delivered"
          ? stages.length
          : stages.indexOf(b.stage);
  const byNewest = (a: GBar, b: GBar) => b.start - a.start;
  const cmp: Record<Sort, (a: GBar, b: GBar) => number> = {
    running: (a, b) => {
      if (live(a) !== live(b)) return live(a) ? -1 : 1;
      if (!live(a)) return b.end - a.end;
      const late = (x: GBar) =>
        x.due != null && x.due < now ? 0 : x.due != null ? 1 : 2;
      return late(a) - late(b) || due(a) - due(b) || byNewest(a, b);
    },
    newest: byNewest,
    oldest: (a, b) => a.start - b.start,
    due: (a, b) => due(a) - due(b) || byNewest(a, b),
    stage: (a, b) => stageRank(b) - stageRank(a) || byNewest(a, b),
    weight: (a, b) => b.weight - a.weight || byNewest(a, b),
  };
  return [...bars].sort(cmp[sort]);
}
const MON = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const STATUS: Record<GBar["status"], string> = {
  running: "",
  delivered: "Delivered",
  dropped: "Dropped",
  won: "Won",
  lost: "Lost",
  unknown: "",
};
const DAYS = (a: number, b: number) => Math.max(1, Math.round((b - a) / DAY));
// Pixels per day: from about two years on a laptop screen to a few weeks.
const MIN_PPD = 0.8;
const MAX_PPD = 48;
const ZOOM_STEP = 1.6;

type Tip = { x: number; y: number; bar: GBar; piece: GPiece };

/** First and last day (KL midnights) of a period; the end is the start of the day after. */
function bounds(p: Period): [number, number] {
  const a = dayMs(p.from || todayKL())!;
  const b = dayMs(p.to || todayKL())! + DAY;
  return b > a ? [a, b] : [a, a + 30 * DAY];
}

/** The same length of time, before or after. */
function shift(p: Period, n: number): Period {
  const y = Number(p.from.slice(0, 4));
  if (p.kind === "year") return yearPeriod(y + n);
  if (p.kind === "quarter") {
    const k = y * 4 + Math.floor((Number(p.from.slice(5, 7)) - 1) / 3) + n;
    const qy = Math.floor(k / 4);
    const q = ((k % 4) + 4) % 4;
    const end = new Date(Date.UTC(qy, q * 3 + 3, 0)).toISOString().slice(0, 10);
    return {
      kind: "quarter",
      from: `${qy}-${String(q * 3 + 1).padStart(2, "0")}-01`,
      to: end,
    };
  }
  const a = dayMs(p.from)!;
  const b = dayMs(p.to)!;
  const len = b - a + DAY;
  const day = (t: number) =>
    new Date(t + 8 * 3_600_000).toISOString().slice(0, 10);
  return { kind: "dates", from: day(a + n * len), to: day(b + n * len) };
}

export function Gantt({
  d,
  list,
  open,
}: {
  d: ProjectData;
  list: AiProject[];
  open: (id: string) => void;
}) {
  const { db, c, now } = d;
  const bars = useMemo(
    () =>
      list
        .map((p) => ganttBar(db, c, d.vBoard, p, now))
        .sort((a, b) => a.start - b.start),
    [list, db, c, d.vBoard, now],
  );
  const years = useMemo(() => ganttYears(bars, now), [bars, now]);
  const thisYear = new Date(now + 8 * 3_600_000).getUTCFullYear();
  const [by, setBy] = useState<By>("projects");
  const [period, setPeriod] = useState<Period>(() => yearPeriod(thisYear));
  const [tip, setTip] = useState<Tip | null>(null);
  const [sort, setSortState] = useState<Sort>(() => savedSort().sort);
  const [peopleSort, setPeopleSortState] = useState<PeopleSort>(
    () => savedSort().people,
  );
  const remember = (next: { sort: Sort; people: PeopleSort }) => {
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(next));
    } catch {
      // Private window or blocked storage: the sort still works, it just isn't remembered.
    }
  };
  const setSort = (v: Sort) => (
    setSortState(v),
    remember({ sort: v, people: peopleSort })
  );
  const setPeopleSort = (v: PeopleSort) => (
    setPeopleSortState(v),
    remember({ sort, people: v })
  );
  const [keyOpen, setKeyOpen] = useState(false);
  const keyBtn = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const headScroller = useRef<HTMLDivElement>(null);
  const nameCol = useRef<HTMLDivElement>(null);

  // The whole timeline: every year with projects, plus the picked period if it reaches further.
  const [pa, pb] = bounds(period);
  const startYear = Math.min(
    years[0],
    new Date(pa + 8 * 3_600_000).getUTCFullYear(),
  );
  const endYear = Math.max(
    years.at(-1)!,
    new Date(pb - DAY + 8 * 3_600_000).getUTCFullYear(),
  );
  const from = monthStart(startYear, 0);
  const to = monthStart(endYear + 1, 0);
  const months = useMemo(() => {
    const out: { y: number; m: number; a: number; b: number }[] = [];
    for (let y = startYear; y <= endYear; y++)
      for (let m = 0; m < 12; m++)
        out.push({ y, m, a: monthStart(y, m), b: monthStart(y, m + 1) });
    return out;
  }, [startYear, endYear]);
  const stats = useMemo(() => {
    const byYear = new Map<number, ReturnType<typeof monthly>>();
    for (let y = startYear; y <= endYear; y++) byYear.set(y, monthly(bars, y));
    return months.map((mo) => byYear.get(mo.y)![mo.m]);
  }, [bars, months, startYear, endYear]);

  // Zoom: pixels per day. `aim` is where to scroll after the width changes (a moment, at the left edge or the centre).
  const [ppd, setPpd] = useState(3);
  const aim = useRef<{ t: number; at: "left" | "center" } | null>({
    t: pa,
    at: "left",
  });
  const avail = () =>
    Math.max(
      200,
      (scroller.current?.clientWidth ?? 1000) -
        (nameCol.current?.offsetWidth ?? 248),
    );
  const fit = (p: Period) => {
    const [a, b] = bounds(p);
    aim.current = { t: a, at: "left" };
    setPpd(Math.min(MAX_PPD, Math.max(MIN_PPD, avail() / ((b - a) / DAY))));
  };
  // Fit the starting period as soon as the scroller has a width (once; zoom is the user's after that).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let done = false;
    const ro = new ResizeObserver(() => {
      if (done || !el.clientWidth) return;
      done = true;
      fit(period);
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const el = scroller.current;
    const t = aim.current;
    if (!el || !t) return;
    const px = ((t.t - from) / DAY) * ppd;
    el.scrollLeft = t.at === "left" ? px : px - avail() / 2;
    aim.current = null;
  });
  const pick = (p: Period) => {
    setPeriod(p);
    fit(p);
  };
  const zoom = (k: number) => {
    const el = scroller.current;
    if (!el) return;
    const centre = from + ((el.scrollLeft + avail() / 2) / ppd) * DAY;
    aim.current = { t: centre, at: "center" };
    setPpd((v) => Math.min(MAX_PPD, Math.max(MIN_PPD, v * k)));
  };
  const goToday = () => {
    aim.current = { t: now, at: "center" };
    setPpd((v) => v + 1e-9); // re-render so the scroll runs
  };

  const W = ((to - from) / DAY) * ppd;
  const x = (t: number) =>
    ((Math.min(Math.max(t, from), to) - from) / DAY) * ppd;
  const mw = (mo: { a: number; b: number }) => ((mo.b - mo.a) / DAY) * ppd;
  const tight = 31 * ppd < 84; // month columns too narrow for the full monthly cell
  const peak = Math.max(0, ...stats.map((s) => s.w));
  const stages = stageNames(c);
  // Legend: the board's colour groups, in stage order (delivery is the end of a bar, so not drawn).
  const groups: { tone: string; from: string; to: string }[] = [];
  for (const s of stages.slice(0, -1)) {
    const t = stageTone(c, s, false);
    const g = groups.at(-1);
    if (g && g.tone === t) g.to = s;
    else groups.push({ tone: t, from: s, to: s });
  }
  // A person carrying more than the workload rule's share of that month's weight.
  const busy = (key: string, i: number) => {
    const s = stats[i];
    return !!s.w && ((s.per.get(key) ?? 0) / s.w) * 100 > c.share;
  };
  const inPeriod = (i: number) => months[i].a < pb && months[i].b > pa;

  const label = (b: GBar) => {
    if (b.status === "unknown")
      return `${b.p.pitch_stage} · decision date not recorded`;
    if (b.status === "dropped") return `Dropped from ${b.stage}`;
    if (b.status === "delivered") return `Delivered ${fmtDay(b.end, true)}`;
    if (b.status === "won" || b.status === "lost")
      return `${STATUS[b.status]} ${fmtDay(b.end, true)}`;
    return `Now: ${b.stage}${b.due ? "" : " · No due date"}`;
  };

  // The CSV covers the picked period.
  const inPick = (b: GBar) =>
    b.start < pb && Math.max(b.end, b.due ?? 0, b.pieces.at(-1)?.b ?? 0) > pa;
  const inPeriodBars = bars.filter(inPick);
  const csv = () =>
    downloadCsv(`kult-gantt-${period.from}-to-${period.to}.csv`, [
      [
        "ID",
        "Title",
        "Kind",
        "Stage",
        "From",
        "To",
        "Days",
        "People",
        "Part",
        "Due date",
        "Weight",
      ],
      ...bars
        .filter(inPick)
        .flatMap((b) =>
          b.pieces
            .filter((pc) => pc.a < pb && pc.b > pa)
            .map((pc) => [
              b.p.code,
              b.p.title,
              b.p.kind,
              pc.stage,
              fmtDay(pc.a, true),
              fmtDay(pc.b, true),
              DAYS(pc.a, pc.b),
              pc.who.map((w) => w.name).join(", "),
              PART[pc.kind],
              b.p.due_date ?? "",
              b.weight,
            ]),
        ),
    ]);

  // A function, not a component, so bars keep focus while the tooltip state changes.
  const bar = (b: GBar, only?: string) => {
    const pieces = only
      ? b.pieces.filter(
          (pc) => pc.kind !== "plan" && pc.who.some((w) => w.key === only),
        )
      : b.pieces;
    if (!pieces.length) return null;
    const pitch = b.p.kind === "pitch";
    return (
      <>
        {pieces.map((pc, i) => {
          const L = x(pc.a);
          const w = Math.max(x(pc.b) - L, 3);
          return (
            <button
              key={i}
              type="button"
              className={cx(
                "gt-piece",
                `is-${pc.kind}`,
                pitch && "is-pitch",
                i > 0 &&
                  pieces[i - 1].stage !== pc.stage &&
                  pieces[i - 1].b >= pc.a - 60_000 &&
                  "has-div",
              )}
              data-tone={pitch ? "pitch" : stageTone(c, pc.stage, false)}
              style={{ left: L, width: w }}
              aria-label={`${b.p.code} ${b.p.title}: ${pc.stage}, ${fmtDay(pc.a)} to ${fmtDay(pc.b)}`}
              onClick={() => open(b.p.id)}
              onPointerEnter={(e) =>
                setTip({ x: e.clientX, y: e.clientY, bar: b, piece: pc })
              }
              onPointerMove={(e) =>
                setTip((t) => (t ? { ...t, x: e.clientX, y: e.clientY } : t))
              }
              onPointerLeave={() => setTip(null)}
              onFocus={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setTip({ x: r.left, y: r.bottom, bar: b, piece: pc });
              }}
              onBlur={() => setTip(null)}
            >
              {pc.kind !== "plan" && (
                <span className="gt-stage">{pc.stage}</span>
              )}
            </button>
          );
        })}
        {!only && b.due && (
          <i
            className="gt-due"
            style={{ left: x(b.due) }}
            title={`Due ${fmtDay(b.due, true)}`}
          />
        )}
        {!only && b.est && (
          <i
            className="gt-est"
            style={{ left: x(b.est) }}
            title={`Estimated finish ${fmtDay(b.est, true)}`}
          />
        )}
        {!only && (
          <span className="gt-lbl" style={{ left: x(b.start) }}>
            {label(b)}
          </span>
        )}
      </>
    );
  };

  const grid = (key?: string) => (
    <div className="gt-cols" aria-hidden>
      {months.map((mo, i) => (
        <span
          key={i}
          className={cx(mo.m === 0 && "jan", key && busy(key, i) && "busy")}
          style={{ width: mw(mo) }}
        />
      ))}
    </div>
  );
  // Week marks on the month row: a tick at each Monday (KL), with its date when weeks are wide enough.
  const weekPx = 7 * ppd;
  const mondays: number[] = [];
  {
    const dow = new Date(from + 8 * 3_600_000).getUTCDay();
    for (let t = from + ((8 - dow) % 7) * DAY; t < to; t += 7 * DAY)
      mondays.push(t);
  }
  const weekMarks = (
    <div
      className={cx(
        "gt-weeks",
        weekPx >= 26 && "has-n",
        weekPx < 7 && "is-hidden",
      )}
      aria-hidden
    >
      {mondays.map((t) => (
        <i key={t} style={{ left: x(t) }} title={`Week of ${fmtDay(t, true)}`}>
          {weekPx >= 26 && <b>{new Date(t + 8 * 3_600_000).getUTCDate()}</b>}
        </i>
      ))}
    </div>
  );
  const todayLine = now > from && now < to && (
    <i className="gt-today" style={{ left: x(now) }} aria-hidden />
  );

  // By people: everyone who held a stretch, team first (in People order), then names from the tracker.
  const seen = new Map<string, Who>();
  for (const b of bars)
    for (const pc of b.pieces)
      if (pc.kind !== "plan") for (const w of pc.who) seen.set(w.key, w);
  const sorted = sortBars(bars, sort, stages, c.pitchStages, now);
  // Each person's projects, and their weight held in the picked period (for "Busiest first").
  const held = (w: Who, b: GBar, inPick = false) =>
    b.pieces.some(
      (pc) =>
        pc.kind !== "plan" &&
        (!inPick || (pc.a < pb && pc.b > pa)) &&
        pc.who.some((x2) => x2.key === w.key),
    );
  const load = (w: Who) =>
    bars.filter((b) => held(w, b, true)).reduce((t, b) => t + b.weight, 0);
  const teamOrder = (a: Who, b: Who) =>
    Number(!a.person) - Number(!b.person) ||
    (a.person?.sort_order ?? 0) - (b.person?.sort_order ?? 0) ||
    a.name.localeCompare(b.name);
  const people = [...seen.values()].sort(
    (a, b) =>
      (peopleSort === "busy" ? load(b) - load(a) : 0) || teamOrder(a, b),
  );
  const firstDone =
    sort === "running" ? sorted.findIndex((b) => b.status !== "running") : -1;
  const nLive =
    sort === "running"
      ? sorted.filter((b) => b.status === "running").length
      : 0;
  const periodMonths = months.map((_, i) => i).filter(inPeriod);

  return (
    <div className="gantt">
      <div className="gt-bar">
        <div
          className="c-segctl c-segctl-compact"
          role="radiogroup"
          aria-label="Group by"
        >
          {(
            [
              ["projects", "By project"],
              ["people", "By people"],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              className="c-seg"
              aria-checked={by === k}
              onClick={() => setBy(k)}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="gt-period">
          <button
            type="button"
            className="icon-btn"
            aria-label="Earlier"
            onClick={() => pick(shift(period, -1))}
          >
            <CaretLeft />
          </button>
          <PeriodPicker
            label="Show"
            value={period}
            onChange={pick}
            years={years}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="Later"
            onClick={() => pick(shift(period, 1))}
          >
            <CaretRight />
          </button>
        </div>
        <div className="gt-zoom" role="group" aria-label="Zoom">
          <button
            type="button"
            className="icon-btn"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={ppd <= MIN_PPD + 1e-6}
            onClick={() => zoom(1 / ZOOM_STEP)}
          >
            <MagnifyingGlassMinus />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={ppd >= MAX_PPD - 1e-6}
            onClick={() => zoom(ZOOM_STEP)}
          >
            <MagnifyingGlassPlus />
          </button>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={goToday}
        >
          Today
        </button>
        <span className="gt-end">
          {by === "people" && (
            <Select<PeopleSort>
              size="sm"
              label="Order people"
              value={peopleSort}
              onChange={setPeopleSort}
              options={[
                {
                  value: "busy",
                  label: "Busiest first",
                },
                {
                  value: "team",
                  label: "Team order",
                },
              ]}
              style={{ width: 160 }}
            />
          )}
          <Select<Sort>
            size="sm"
            label="Sort"
            value={sort}
            onChange={setSort}
            options={SORTS}
            style={{ width: 168 }}
          />
          <button
            ref={keyBtn}
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={keyOpen}
            onClick={() => setKeyOpen((o) => !o)}
          >
            <Info /> Legend
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={csv}
          >
            <DownloadSimple /> CSV
          </button>
        </span>
      </div>
      {keyOpen && (
        <Popover
          anchor={keyBtn}
          onClose={() => setKeyOpen(false)}
          label="Legend"
          className="gt-key"
        >
          <p className="gt-key-h">Stages (same colours as the board)</p>
          {groups.map((g) => (
            <span key={g.from} className="gt-key-row">
              <i className={`k-tone k-${g.tone}`} />
              {g.from === g.to ? g.from : `${g.from} → ${g.to}`}
            </span>
          ))}
          <span className="gt-key-row">
            <i className="k-tone k-pitch" />
            Pitch
          </span>
          <p className="gt-key-h">Marks</p>
          <span className="gt-key-row">
            <i className="k-div" />
            New stage starts
          </span>
          <span className="gt-key-row">
            <i className="k-plan" />
            Still ahead, to the due date
          </span>
          <span className="gt-key-row">
            <i className="k-over" />
            Past the due date
          </span>
          <span className="gt-key-row">
            <i className="k-drop" />
            Dropped
          </span>
          <span className="gt-key-row">
            <i className="k-due" />
            Due date
          </span>
          <span className="gt-key-row">
            <i className="k-est" />
            Estimated finish
          </span>
          <span className="gt-key-row">
            <i className="k-today" />
            Today
          </span>
        </Popover>
      )}

      {/* Months and Capacity: pinned under the site's top bar once the page scrolls past them; they follow the rows sideways. */}
      <div className="gt-pin">
        <div
          className="gt-pin-x"
          ref={headScroller}
          onWheel={(e) => {
            if (e.deltaX && scroller.current)
              scroller.current.scrollLeft += e.deltaX;
          }}
        >
          <div
            className="gt-grid"
            style={{ gridTemplateColumns: `var(--gt-name) ${W}px` }}
          >
            <div className="gt-name gt-head" ref={nameCol}>
              <span className="label">
                {by === "projects"
                  ? `${inPeriodBars.length} project${inPeriodBars.length === 1 ? "" : "s"}`
                  : `${people.length} ${people.length === 1 ? "person" : "people"}`}{" "}
                · {periodLabel(period)}
              </span>
            </div>
            <div className="gt-months">
              {weekMarks}
              {months.map((mo, i) => (
                <span
                  key={i}
                  className={cx(
                    mo.m === 0 && "jan",
                    inPeriod(i) && "in",
                    now >= mo.a && now < mo.b && "now",
                  )}
                  style={{ width: mw(mo) }}
                >
                  {mo.m === 0 || i === 0 ? `${MON[mo.m]} ${mo.y}` : MON[mo.m]}
                </span>
              ))}
            </div>

            <div className="gt-name gt-work">
              <b>Capacity</b>
              <span className="meta">
                Projects running · vs last month ·{" "}
                <Barbell weight="bold" aria-label="weight" className="gt-ico" />{" "}
                weight
              </span>
            </div>
            <div className={cx("gt-vel", tight && "is-tight")}>
              {months.map((mo, i) => {
                const s = stats[i];
                const diff = i > 0 ? s.n - stats[i - 1].n : 0;
                return (
                  <div
                    key={i}
                    className={cx(
                      !s.n && "is-empty",
                      mo.m === 0 && "jan",
                      peak > 0 && s.w === peak && "is-peak",
                    )}
                    style={{
                      width: mw(mo),
                      ["--heat" as string]: peak
                        ? `${Math.round((s.w / peak) * 100)}%`
                        : "0%",
                    }}
                    title={`${MON[mo.m]} ${mo.y}: ${s.n} running, weight ${s.w}${diff ? ` (${diff > 0 ? "+" : ""}${diff} vs ${MON[(mo.m + 11) % 12]})` : ""}${peak > 0 && s.w === peak ? " · busiest month" : ""}`}
                  >
                    <b>{s.n}</b>
                    {diff !== 0 && (
                      <span className={cx("gt-diff", diff > 0 ? "up" : "down")}>
                        {diff > 0 ? `+${diff}` : diff}
                      </span>
                    )}
                    <WeightPill n={s.w} className="gt-w" />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div
        className="gt-scroll"
        ref={scroller}
        onScroll={(e) => {
          if (headScroller.current)
            headScroller.current.scrollLeft = e.currentTarget.scrollLeft;
          if (tip) setTip(null);
        }}
      >
        <div
          className="gt-grid"
          style={{ gridTemplateColumns: `var(--gt-name) ${W}px` }}
        >
          {by === "projects"
            ? sorted.map((b, i) => (
                <Fragment key={b.p.id}>
                  {sort === "running" && (i === 0 || i === firstDone) && (
                    <div className="gt-group">
                      <span className="label">
                        {i === firstDone
                          ? `Finished · ${sorted.length - nLive}`
                          : `Running · ${nLive}`}
                      </span>
                    </div>
                  )}
                  <div className="gt-row">
                    <button
                      type="button"
                      className="gt-name"
                      onClick={() => open(b.p.id)}
                    >
                      <span className="gt-code">
                        {b.p.code}
                        {b.p.kind === "pitch" && (
                          <span className="c-tag c-tag-water">Pitch</span>
                        )}
                        {b.p.kind === "gifted" && (
                          <span className="c-tag c-tag-purple">Gifted</span>
                        )}
                        {b.status === "dropped" && (
                          <span className="c-tag drop-tag">Dropped</span>
                        )}
                      </span>
                      <b>{b.p.title}</b>
                      <span className="meta">
                        <span className="gt-who">
                          {names([
                            ...new Map(
                              b.pieces
                                .flatMap((pc) => pc.who)
                                .map((w) => [w.key, w]),
                            ).values(),
                          ]) || "No one yet"}
                        </span>
                        <WeightPill n={b.weight} />
                      </span>
                    </button>
                    <div className="gt-track">
                      {grid()}
                      {todayLine}
                      {bar(b)}
                    </div>
                  </div>
                </Fragment>
              ))
            : people.map((w) => {
                const mine = sorted.filter((b) => held(w, b));
                // Counted within the picked period (e.g. only what they held in Q4).
                const counted = mine.filter((b) => held(w, b, true)).length;
                const hot = periodMonths.filter((i) => busy(w.key, i)).length;
                return (
                  <div className="gt-row" key={w.key}>
                    <div className="gt-name gt-person">
                      <WhoAvatar who={w} size={28} />
                      <span style={{ minWidth: 0 }}>
                        <b>{w.name}</b>
                        <span className="meta">
                          {counted} project{counted === 1 ? "" : "s"} in{" "}
                          {periodLabel(period)}
                          {hot > 0 && (
                            <span
                              className="c-badge c-badge-warning"
                              title={`Over ${c.share}% of the team's work in ${hot} month${hot === 1 ? "" : "s"} of the picked period (Settings → Project rules)`}
                            >
                              Busy {hot} mo
                            </span>
                          )}
                        </span>
                      </span>
                    </div>
                    <div className="gt-track gt-lanes">
                      {grid(w.key)}
                      {todayLine}
                      {mine.map((b) => (
                        <div className="gt-lane" key={b.p.id}>
                          {bar(b, w.key)}
                          <span
                            className="gt-lane-code"
                            style={{
                              left: x(
                                b.pieces.find((pc) =>
                                  pc.who.some((x2) => x2.key === w.key),
                                )!.a,
                              ),
                            }}
                          >
                            {b.p.code}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
          {!bars.length && (
            <div className="c-empty is-section gt-empty">
              <h4>Nothing to show</h4>
              <p>No projects match these filters.</p>
            </div>
          )}
        </div>
      </div>
      <p className="meta gt-note">
        Scroll sideways to move through time; the picker jumps to a year,
        quarter or dates. Bars run from the day a project was added to its due
        date, split by the stages it moved through. The first stage counts the
        people assigned; later stages count whoever took over.
      </p>

      {tip && (
        <div
          className="gt-tip"
          role="tooltip"
          style={{
            left: Math.min(tip.x + 14, innerWidth - 280),
            top: tip.y + 16,
          }}
        >
          <b>
            {tip.bar.p.code} {tip.bar.p.title}
          </b>
          <span>{tipTitle(tip)}</span>
          <span>
            {fmtDay(tip.piece.a, true)} – {fmtDay(tip.piece.b, true)} ·{" "}
            {DAYS(tip.piece.a, tip.piece.b)} day
            {DAYS(tip.piece.a, tip.piece.b) === 1 ? "" : "s"}
          </span>
          {tip.piece.who.length > 0 && (
            <span>
              {tip.piece.assigned ? "Assigned" : "Held by"}:{" "}
              {tip.piece.who.map((w) => w.name).join(", ")}
            </span>
          )}
          {tip.bar.due && <span>Due {fmtDay(tip.bar.due, true)}</span>}
          <span className="tip-hint">Click to open</span>
        </div>
      )}
    </div>
  );
}

const PART: Record<GPiece["kind"], string> = {
  done: "Stage",
  plan: "Still ahead",
  over: "Past due",
  dropped: "Before it was dropped",
  open: "Running, no due date",
};

function tipTitle({ piece, bar }: Tip) {
  if (piece.kind === "plan")
    return `Still ahead in ${piece.stage}, to the due date`;
  if (piece.kind === "over") return `${piece.stage} · past the due date`;
  if (piece.kind === "dropped") return `${piece.stage} · then dropped`;
  if (bar.status === "unknown")
    return `${bar.p.pitch_stage}; the day it was decided wasn't recorded`;
  return piece.stage;
}
