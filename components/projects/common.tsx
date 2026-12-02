"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Barbell, CaretLeft, CaretRight, DotsThreeVertical } from "@phosphor-icons/react";
import { Popover } from "../Popover";
import { aiConfig, canSeeMoney, canSeeStats, cardsByProject, moneyRow, velocity, type Who } from "@/lib/projects";
import { currentSprintNumber } from "@/lib/sprint";
import { useStore } from "@/lib/store";
import { Avatar, cx, initials } from "../ui";

/** The clock the project maths runs on; ticks once a minute so ages stay fresh. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Everything the Projects and Stats pages work from, worked out once per change. */
export function useProjectData() {
  const db = useStore((s) => s.db);
  const me = useStore((s) => (s.currentPersonId ? s.db.people[s.currentPersonId] : null));
  const ready = useStore((s) => s.projectsReady);
  const mode = useStore((s) => s.mode);
  const now = useNow();
  const c = useMemo(() => aiConfig(db), [db]);
  // The Projects page counts pitches' time in Brief; Stats leaves it out (both as the tracker does).
  const vBoard = useMemo(() => velocity(db, c, true, now), [db, c, now]);
  const vStats = useMemo(() => velocity(db, c, false, now), [db, c, now]);
  const cards = useMemo(() => cardsByProject(db), [db]);
  const sprint = currentSprintNumber();
  return {
    db,
    me,
    ready,
    mode,
    now,
    c,
    vBoard,
    vStats,
    cards,
    sprint,
    money: moneyRow(db),
    seeMoney: canSeeMoney(db, me?.role),
    seeStats: canSeeStats(c, me?.role),
    manage: me?.role === "lead" || me?.role === "admin",
  };
}

export type ProjectData = ReturnType<typeof useProjectData>;

/** A person's grey initials circle, or a dashed one for a name from the tracker who isn't on the team. */
export function WhoAvatar({ who, size = 24 }: { who: Who; size?: number }) {
  if (who.person) return <Avatar person={who.person} size={size} />;
  return (
    <span className="av ghost" title={`${who.name} (not on the team)`} style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}>
      {initials(who.name)}
    </span>
  );
}

export function Avatars({ list, size = 24 }: { list: Who[]; size?: number }) {
  return (
    <span className="avs">
      {list.map((w) => (
        <WhoAvatar key={w.key} who={w} size={size} />
      ))}
    </span>
  );
}

export function Lockbox({ title, children, tag }: { title: string; children?: React.ReactNode; tag?: string }) {
  return (
    <div className="lockbox">
      {tag && (
        <span className="chip" style={{ background: "var(--warn-bg-2)", color: "var(--warn-ink)" }}>
          {tag}
        </span>
      )}
      <h3>{title}</h3>
      {children && <p className="meta">{children}</p>}
    </div>
  );
}

/** Shown until supabase/projects.sql has been run. */
export function NotSetUp() {
  return (
    <Lockbox title="Projects isn't set up yet" tag="One step left">
      Run <b>supabase/projects.sql</b> in Supabase → SQL Editor (see the README), then reload. The weekly board works as usual in the meantime.
    </Lockbox>
  );
}

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" className={cx("switch")} aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />;
}

/** Number box that saves on blur or Enter; blank saves null when allowed. */
export function NumberField({
  value,
  onSave,
  label,
  min,
  max,
  allowBlank,
  placeholder,
  width,
}: {
  value: number | null;
  onSave: (v: number | null) => void;
  label: string;
  min?: number;
  max?: number;
  allowBlank?: boolean;
  placeholder?: string;
  width?: number;
}) {
  return (
    <input
      key={String(value)}
      type="number"
      inputMode="decimal"
      aria-label={label}
      min={min}
      max={max}
      placeholder={placeholder}
      defaultValue={value ?? ""}
      style={width ? { width } : undefined}
      onBlur={(e) => {
        const raw = e.target.value.trim();
        if (!raw) {
          if (allowBlank && value != null) onSave(null);
          else if (!allowBlank) e.target.value = String(value ?? "");
          return;
        }
        let n = Number(raw);
        if (Number.isNaN(n)) return;
        if (min != null) n = Math.max(min, n);
        if (max != null) n = Math.min(max, n);
        if (n !== value) onSave(n);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** Text box that saves on blur or Enter. */
export function TextField({ value, onSave, label, placeholder, className, style }: { value: string; onSave: (v: string) => void; label: string; placeholder?: string; className?: string; style?: React.CSSProperties }) {
  return (
    <input
      key={value}
      type="text"
      aria-label={label}
      placeholder={placeholder}
      className={className}
      style={style}
      defaultValue={value}
      onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== value && onSave(e.target.value.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** CSV download of the rows on screen. */
export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * A row that scrolls sideways (the pipeline, wide tables). Fades the edge that
 * has more, shows arrow buttons on that side and a short hint, so it's clear
 * there's more to see.
 */
export function HScroll({ children, className, hint }: { children: ReactNode; className?: string; hint?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdge((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Fires once straight away, then whenever the row or its content changes size.
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [update]);
  // While a card is being dragged, holding it near the left or right edge scrolls the row that way
  // (faster the closer it gets), so far-off stages can be reached without letting go.
  useEffect(() => {
    let x = -1;
    let y = -1;
    let raf = 0;
    const ZONE = 96;
    const tick = () => {
      const el = ref.current;
      if (el && x >= 0) {
        const r = el.getBoundingClientRect();
        if (y >= r.top && y <= r.bottom) {
          const left = x - r.left;
          const right = r.right - x;
          const speed = (d: number) => Math.ceil(((ZONE - Math.max(0, d)) / ZONE) * 22);
          // "instant": the row's smooth scrolling would otherwise swallow these small steps.
          if (left < ZONE) el.scrollBy({ left: -speed(left), behavior: "instant" });
          else if (right < ZONE) el.scrollBy({ left: speed(right), behavior: "instant" });
        }
      }
      raf = requestAnimationFrame(tick);
    };
    const onOver = (e: DragEvent) => {
      x = e.clientX;
      y = e.clientY;
    };
    const start = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      x = y = -1;
    };
    addEventListener("dragstart", start);
    addEventListener("dragover", onOver);
    addEventListener("dragend", stop);
    addEventListener("drop", stop);
    return () => {
      stop();
      removeEventListener("dragstart", start);
      removeEventListener("dragover", onOver);
      removeEventListener("dragend", stop);
      removeEventListener("drop", stop);
    };
  }, []);
  const by = (dir: number) => ref.current?.scrollBy({ left: dir * Math.max(240, ref.current.clientWidth * 0.7), behavior: "smooth" });
  return (
    <div className={cx("hscroll", edge.left && "more-l", edge.right && "more-r")}>
      {hint && (edge.left || edge.right) && (
        <p className="hs-hint meta" aria-hidden>
          {hint} <CaretRight weight="bold" />
        </p>
      )}
      <div className="hs-frame">
        <div ref={ref} className={cx("hs-track", className)} onScroll={update} tabIndex={-1}>
          {children}
        </div>
        {edge.left && (
          <button type="button" className="hs-btn l" aria-label="Scroll left" onClick={() => by(-1)}>
            <CaretLeft weight="bold" />
          </button>
        )}
        {edge.right && (
          <button type="button" className="hs-btn r" aria-label="Scroll right to see more" onClick={() => by(1)}>
            <CaretRight weight="bold" />
          </button>
        )}
      </div>
    </div>
  );
}

/** A project's (or package's) weight: the same small grey pill everywhere it shows. */
export function WeightPill({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cx("wt-pill", className)} title={`Weight ${n}`} aria-label={`Weight ${n}`}>
      <Barbell weight="bold" aria-hidden />
      {n}
    </span>
  );
}

/** Project health as a DLS badge: a coloured dot plus the words, never colour alone. */
export function HealthBadge({ h }: { h: { k: string; label: string } }) {
  const tone = h.k === "healthy" ? "success" : h.k === "at-risk" ? "warning" : h.k === "stuck" ? "error" : "neutral";
  return (
    <span className={`c-badge c-badge-${tone} health-badge`}>
      <i className={`hd ${h.k}`} aria-hidden />
      {h.label}
    </span>
  );
}

export type MenuItem = { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean } | { heading: string };

/** "⋯" action menu (DLS dropdown look): a button that opens a short list of actions. */
export function ActionMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={btn} type="button" className="icon-btn sm" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <DotsThreeVertical weight="bold" />
      </button>
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} role="menu" label={label} className="action-menu">
          <ul className="c-dd-list" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
            {items.map((it, i) =>
              "heading" in it ? (
                <li key={`h${i}`} role="presentation" className="c-dd-group">
                  {it.heading}
                </li>
              ) : (
                <li key={i} role="menuitem" aria-disabled={it.disabled} className={cx("c-dd-row", it.danger && "danger", it.disabled && "disabled")} onClick={() => !it.disabled && (setOpen(false), it.onClick())}>
                  {it.icon}
                  <span className="c-dd-label">{it.label}</span>
                </li>
              ),
            )}
          </ul>
        </Popover>
      )}
    </>
  );
}

/** Are you sure? Used before deleting something that can't be undone. */
export function ConfirmDialog({ title, children, confirm, onCancel, onConfirm }: { title: string; children: ReactNode; confirm: string; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="xp">
      <div className="dlg-wrap" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
        <div className="dlg" role="alertdialog" aria-modal="true" aria-labelledby="cfH">
          <h3 id="cfH">{title}</h3>
          <div className="meta" style={{ fontSize: 14, lineHeight: "20px" }}>
            {children}
          </div>
          <div className="dlg-acts">
            <button type="button" className="btn btn-ghost" onClick={onCancel} autoFocus>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={onConfirm}>
              {confirm}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
