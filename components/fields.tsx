"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CalendarBlank, CaretDown, CaretLeft, CaretRight, Check, Plus, X } from "@phosphor-icons/react";
import { addDays, dayMonth, dayMs, isoFromMs, MONTH_NAMES, shortDate, todayKL } from "@/lib/sprint";
import { Popover } from "./Popover";
import { cx } from "./ui";

// DLS form controls: Dropdown (single select), a searchable variant for
// free-text fields with suggestions, and Date picker. Native <select> and
// <input type="date"> draw the browser's own UI, so they're not used.

export type Option<T extends string = string> = {
  value: T;
  label: string;
  lead?: ReactNode;
  hint?: string;
  /** Shown at the row's end, after the hint (e.g. a weight pill). */ trail?: ReactNode;
  /** Heading the option sits under (consecutive options share one). */ group?: string;
};
type Size = "sm" | "md";

/** Moves the highlighted row with the arrow keys; returns the new index. */
function step(e: KeyboardEvent, i: number, count: number): number | null {
  if (e.key === "ArrowDown") return Math.min(count - 1, i + 1);
  if (e.key === "ArrowUp") return Math.max(0, i - 1);
  if (e.key === "Home") return 0;
  if (e.key === "End") return count - 1;
  return null;
}

function Rows<T extends string>({
  id,
  options,
  value,
  active,
  onPick,
  onHover,
}: {
  id: string;
  options: Option<T>[];
  value: string;
  active: number;
  onPick: (v: T) => void;
  onHover: (i: number) => void;
}) {
  return (
    <ul className="c-dd-list" role="listbox" id={id}>
      {options.map((o, i) => [
        o.group && o.group !== options[i - 1]?.group && (
          <li key={`g-${o.group}`} role="presentation" className="c-dd-group">
            {o.group}
          </li>
        ),
        <li
          key={o.value}
          id={`${id}-${i}`}
          role="option"
          aria-selected={o.value === value}
          className={cx("c-dd-row", o.value === value && "selected", i === active && "active")}
          onPointerEnter={() => onHover(i)}
          // Keep focus on the field so picking doesn't count as leaving it.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(o.value)}
          ref={i === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
        >
          {o.lead}
          <span className="c-dd-label">{o.label}</span>
          {o.hint && <span className="c-dd-hint">{o.hint}</span>}
          {o.trail}
          <Check className="c-dd-check" />
        </li>,
      ])}
    </ul>
  );
}

/** DLS Dropdown, single select. Focus stays on the trigger; arrows move, Enter picks. */
export function Select<T extends string>({
  value,
  onChange,
  options,
  placeholder = "Select",
  label,
  size = "md",
  borderless,
  className,
  style,
  searchable,
  searchPlaceholder = "Search",
  onCreate,
  createLabel = "Create new",
}: {
  value: T | "";
  onChange: (v: T) => void;
  options: Option<T>[];
  placeholder?: string;
  label: string;
  size?: Size;
  borderless?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Adds a search box at the top of the list (for long lists). */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Adds a "Create …" row pinned under the list; gets whatever was typed in the search. */
  onCreate?: (typed: string) => void;
  createLabel?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // The panel is hidden until it's been placed, so focus the search box once it shows.
  useEffect(() => {
    if (!open || !searchable) return;
    const f = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(f);
  }, [open, searchable]);
  const selected = options.find((o) => o.value === value);
  const shown = searchable && q.trim() ? options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) : options;

  const show = () => {
    setQ("");
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };
  const pick = (v: T) => {
    onChange(v);
    setOpen(false);
    trigger.current?.focus();
  };
  const create = () => {
    setOpen(false);
    onCreate?.(q.trim());
  };

  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    const next = step(e, active, shown.length);
    if (next != null) {
      e.preventDefault();
      setActive(next);
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault();
      if (shown[active]) pick(shown[active].value);
      else if (onCreate) create();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Tab") setOpen(false);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={cx("c-select", size, open && "open", selected && "filled", borderless && "borderless", className)}
        style={style}
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        {selected?.lead}
        <span className={cx("c-select-value", !selected && "ph")}>{selected?.label ?? placeholder}</span>
        <CaretDown className="c-select-chev" />
      </button>
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} matchWidth role="presentation">
          {searchable && (
            <div className="c-dd-search">
              <input
                ref={search}
                type="search"
                className="field sm"
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                aria-controls={id}
                aria-activedescendant={`${id}-${active}`}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKey}
              />
            </div>
          )}
          <Rows id={id} options={shown} value={value} active={active} onPick={pick} onHover={setActive} />
          {searchable && !shown.length && (
            <p className="c-dd-hint" style={{ padding: "8px 12px" }}>
              No match
            </p>
          )}
          {onCreate && (
            <div className="c-dd-create">
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={create}>
                <Plus weight="bold" aria-hidden />
                {q.trim() ? `Create "${q.trim()}"` : createLabel}
              </button>
            </div>
          )}
        </Popover>
      )}
    </>
  );
}

/**
 * DLS Dropdown, Multiple select: pick any number; the trigger summarises
 * ("Moon", then "3 selected") and the panel stays open across picks.
 */
export function MultiSelect<T extends string>({
  value,
  onChange,
  options,
  placeholder = "Select",
  label,
  size = "md",
  className,
  style,
}: {
  value: T[];
  onChange: (v: T[]) => void;
  options: Option<T>[];
  placeholder?: string;
  label: string;
  size?: Size;
  className?: string;
  style?: CSSProperties;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const chosen = options.filter((o) => value.includes(o.value));
  const summary = chosen.length === 0 ? placeholder : chosen.length === 1 ? chosen[0].label : `${chosen.length} selected`;
  const flip = (v: T) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);

  const onKey = (e: KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        setActive(0);
        setOpen(true);
      }
      return;
    }
    const next = step(e, active, options.length);
    if (next != null) {
      e.preventDefault();
      setActive(next);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (options[active]) flip(options[active].value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Tab") setOpen(false);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        className={cx("c-select", size, open && "open", chosen.length > 0 && "filled", className)}
        style={style}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? setOpen(false) : (setActive(0), setOpen(true)))}
        onKeyDown={onKey}
      >
        {chosen.length === 1 && chosen[0].lead}
        <span className={cx("c-select-value", chosen.length === 0 && "ph")}>{summary}</span>
        <CaretDown className="c-select-chev" />
      </button>
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} matchWidth role="presentation">
          <ul className="c-dd-list" role="listbox" aria-multiselectable id={id}>
            {options.map((o, i) => {
              const on = value.includes(o.value);
              return (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={on}
                  className={cx("c-dd-row", i === active && "active")}
                  onPointerEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => flip(o.value)}
                >
                  <span className={cx("c-checkbox-box", on && "on")}>{on && <Check weight="bold" />}</span>
                  {o.lead}
                  <span className="c-dd-label">{o.label}</span>
                </li>
              );
            })}
          </ul>
          <div className="c-dd-foot">
            <button type="button" className="btn btn-ghost btn-sm" disabled={!value.length} onClick={() => onChange([])}>
              Clear
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </Popover>
      )}
    </>
  );
}

/**
 * DLS Dropdown, Searchable: a text field that suggests existing values as you
 * type but still accepts anything new.
 */
export function Combobox({
  value,
  onChange,
  suggestions,
  placeholder,
  label,
  size = "md",
  className,
  onBlur,
  chevron = true,
  invalid,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  /** Hide the dropdown arrow when the field is really a text box that only suggests. */
  chevron?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  suggestions: string[];
  placeholder?: string;
  label: string;
  size?: Size;
  className?: string;
}) {
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const q = value.trim().toLowerCase();
  const matches = suggestions.filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q).slice(0, 8);
  const options = matches.map((s) => ({ value: s, label: s }));
  const showing = open && options.length > 0;

  return (
    <div ref={wrap} className={cx("c-select c-combo", size, showing && "open", value && "filled", invalid && "invalid", className)}>
      <input
        role="combobox"
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        aria-label={label}
        aria-expanded={showing}
        aria-controls={showing ? id : undefined}
        aria-autocomplete="list"
        aria-activedescendant={showing && active >= 0 ? `${id}-${active}` : undefined}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          // Suggestions show once you start typing, not as soon as the field is focused.
          setOpen(e.target.value.trim().length > 0);
          setActive(-1);
        }}
        onBlur={() => {
          setOpen(false);
          onBlur?.();
        }}
        onKeyDown={(e) => {
          if (!showing) {
            if (e.key === "ArrowDown") setOpen(true);
            return;
          }
          const next = step(e, active, options.length);
          if (next != null) {
            e.preventDefault();
            setActive(next);
          } else if (e.key === "Enter" && active >= 0) {
            e.preventDefault();
            onChange(options[active].value);
            setOpen(false);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === "Tab") setOpen(false);
        }}
      />
      {chevron && <CaretDown className="c-select-chev" aria-hidden onClick={() => setOpen(!open)} />}
      {showing && (
        <Popover anchor={wrap} onClose={() => setOpen(false)} matchWidth role="presentation">
          <Rows
            id={id}
            options={options}
            value={value}
            active={active}
            onHover={setActive}
            onPick={(v) => {
              onChange(v);
              setOpen(false);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function monthStart(iso: string) {
  return `${iso.slice(0, 7)}-01`;
}
function addMonths(iso: string, n: number) {
  const d = new Date(dayMs(iso));
  return isoFromMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
}

/** DLS Date picker: calendar trigger + month grid popover. Today is outlined, the pick is filled. */
export function DatePicker({
  value,
  onChange,
  label,
  placeholder = "Pick a date",
  size = "md",
  clearable = true,
  near,
  className,
  style,
}: {
  value: string | null;
  /** Month to open on when there's no value yet (defaults to today). */
  near?: string;
  onChange: (v: string | null) => void;
  label: string;
  placeholder?: string;
  size?: Size;
  clearable?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const today = todayKL();
  const [focus, setFocus] = useState(value ?? today);
  const month = monthStart(focus);

  const show = () => {
    setFocus(value ?? near ?? today);
    setOpen(true);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus());
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const moveTo = (iso: string) => {
    setFocus(iso);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-day="${iso}"]`)?.focus());
  };

  // Monday-first grid covering the whole month.
  const lead = (new Date(dayMs(month)).getUTCDay() + 6) % 7;
  const first = addDays(month, -lead);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const weeks = days[35].slice(0, 7) === month.slice(0, 7) ? 6 : 5;
  const m = new Date(dayMs(month));

  const onDayKey = (e: KeyboardEvent, iso: string) => {
    const delta: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (delta[e.key] != null) {
      e.preventDefault();
      moveTo(addDays(iso, delta[e.key]));
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const target = addMonths(iso, e.key === "PageUp" ? -1 : 1);
      moveTo(
        `${target.slice(0, 8)}${Math.min(Number(iso.slice(8)), 28)
          .toString()
          .padStart(2, "0")}`,
      );
    }
  };

  return (
    <span className={cx("c-date", className)} style={style}>
      <button
        ref={trigger}
        type="button"
        className={cx("c-select", size, open && "open", value && "filled", value && clearable && "has-clear")}
        aria-label={value ? `${label}: ${shortDate(value)}` : label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <CalendarBlank weight="fill" className="c-select-lead" />
        <span className={cx("c-select-value", !value && "ph")}>{value ? shortDate(value) : placeholder}</span>
        {!(value && clearable) && <CaretDown className="c-select-chev" />}
      </button>
      {value && clearable && (
        <button type="button" className="c-date-clear" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)}>
          <X />
        </button>
      )}
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} label={label} className="c-datepicker">
          <div
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
            }}
          >
            <div className="c-dp-head">
              <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setFocus(addMonths(month, -1))}>
                <CaretLeft />
              </button>
              <b aria-live="polite">
                {MONTH_NAMES[m.getUTCMonth()]} {m.getUTCFullYear()}
              </b>
              <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setFocus(addMonths(month, 1))}>
                <CaretRight />
              </button>
            </div>
            <div className="c-dp-grid" role="grid" ref={grid}>
              {WD.map((d) => (
                <span key={d} className="c-dp-wd" role="columnheader">
                  {d.slice(0, 2)}
                </span>
              ))}
              {days.slice(0, weeks * 7).map((iso) => {
                const out = iso.slice(0, 7) !== month.slice(0, 7);
                return (
                  <button
                    key={iso}
                    type="button"
                    data-day={iso}
                    role="gridcell"
                    tabIndex={iso === focus ? 0 : -1}
                    disabled={out}
                    aria-selected={iso === value}
                    aria-current={iso === today ? "date" : undefined}
                    aria-label={shortDate(iso)}
                    className={cx("c-dp-day tab", iso === today && "today", iso === value && "selected", out && "out")}
                    onClick={() => {
                      onChange(iso);
                      close();
                    }}
                    onKeyDown={(e) => onDayKey(e, iso)}
                  >
                    {Number(iso.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
        </Popover>
      )}
    </span>
  );
}

// Period picker ---------------------------------------------------------------------------
// The DLS Date picker trigger and panel, with three ways to pick a period: a whole
// year, a quarter, or a date range (the DLS range mode, with Cancel / Apply).

export type Period = {
  kind: "all" | "year" | "quarter" | "dates";
  from: string;
  to: string;
};

const QUARTERS = [
  ["Q1", "01-01", "03-31", "Jan – Mar"],
  ["Q2", "04-01", "06-30", "Apr – Jun"],
  ["Q3", "07-01", "09-30", "Jul – Sep"],
  ["Q4", "10-01", "12-31", "Oct – Dec"],
] as const;

export const yearPeriod = (y: number): Period => ({
  kind: "year",
  from: `${y}-01-01`,
  to: `${y}-12-31`,
});

export function periodLabel(p: Period): string {
  if (p.kind === "all") return "All time";
  if (p.kind === "year") return p.from.slice(0, 4);
  if (p.kind === "quarter") return `${QUARTERS.find((q) => q[1] === p.from.slice(5))?.[0] ?? "Q"} ${p.from.slice(0, 4)}`;
  if (!p.from && !p.to) return "Any date";
  const sameYear = p.from.slice(0, 4) === p.to.slice(0, 4);
  return `${p.from ? dayMonth(p.from) + (sameYear ? "" : ` ${p.from.slice(0, 4)}`) : "Start"} – ${p.to ? `${dayMonth(p.to)} ${p.to.slice(0, 4)}` : "today"}`;
}

export function PeriodPicker({
  value,
  onChange,
  label,
  years,
  allowAll,
  size = "sm",
}: {
  value: Period;
  onChange: (p: Period) => void;
  label: string;
  years: number[];
  allowAll?: boolean;
  size?: Size;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"year" | "quarter" | "dates">(value.kind === "all" ? "year" : value.kind);
  const today = todayKL();
  const [qYear, setQYear] = useState(Number((value.from || today).slice(0, 4)));
  // Dates mode: a range being picked, applied only on Apply.
  const [start, setStart] = useState<string | null>(value.kind === "dates" ? value.from || null : null);
  const [end, setEnd] = useState<string | null>(value.kind === "dates" ? value.to || null : null);
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState(value.from || today);
  const month = monthStart(focus);
  const pick = (p: Period) => {
    onChange(p);
    setOpen(false);
    trigger.current?.focus();
  };
  const show = () => {
    setMode(value.kind === "all" ? "year" : value.kind);
    setQYear(Number((value.from || today).slice(0, 4)));
    setStart(value.kind === "dates" ? value.from || null : null);
    setEnd(value.kind === "dates" ? value.to || null : null);
    setFocus(value.from || today);
    setOpen(true);
  };
  const lead = (new Date(dayMs(month)).getUTCDay() + 6) % 7;
  const first = addDays(month, -lead);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const weeks = days[35].slice(0, 7) === month.slice(0, 7) ? 6 : 5;
  const m = new Date(dayMs(month));
  const lo = start && (end ?? hover) ? (start < (end ?? hover)! ? start : (end ?? hover)!) : start;
  const hi = start && (end ?? hover) ? (start < (end ?? hover)! ? (end ?? hover)! : start) : start;
  const ys = [...years].sort((a, b) => b - a);

  return (
    <span className="c-date">
      <button
        ref={trigger}
        type="button"
        className={cx("c-select", size, open && "open", "filled")}
        aria-label={`${label}: ${periodLabel(value)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <CalendarBlank weight="fill" className="c-select-lead" />
        <span className="c-select-value">{periodLabel(value)}</span>
        <CaretDown className="c-select-chev" />
      </button>
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} label={label} className="c-datepicker c-period">
          <div onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), setOpen(false))}>
            <div className="c-segctl c-segctl-compact c-period-modes" role="radiogroup" aria-label="Pick by">
              {(["year", "quarter", "dates"] as const).map((k) => (
                <button key={k} type="button" role="radio" className="c-seg" aria-checked={mode === k} onClick={() => setMode(k)}>
                  {k === "year" ? "Year" : k === "quarter" ? "Quarter" : "Dates"}
                </button>
              ))}
            </div>
            {mode === "year" && (
              <div className="c-period-list">
                {allowAll && (
                  <button type="button" className={cx("c-period-opt", value.kind === "all" && "on")} onClick={() => pick({ kind: "all", from: "", to: "" })}>
                    All time
                  </button>
                )}
                {ys.map((y) => (
                  <button key={y} type="button" className={cx("c-period-opt", value.kind === "year" && value.from === `${y}-01-01` && "on")} onClick={() => pick(yearPeriod(y))}>
                    {y}
                    {y === Number(today.slice(0, 4)) && <span className="c-dd-hint">This year</span>}
                  </button>
                ))}
              </div>
            )}
            {mode === "quarter" && (
              <>
                <div className="c-dp-head">
                  <button type="button" className="icon-btn" aria-label="Previous year" onClick={() => setQYear(qYear - 1)}>
                    <CaretLeft />
                  </button>
                  <b aria-live="polite">{qYear}</b>
                  <button type="button" className="icon-btn" aria-label="Next year" onClick={() => setQYear(qYear + 1)}>
                    <CaretRight />
                  </button>
                </div>
                <div className="c-period-quarters">
                  {QUARTERS.map(([q, f, t, months]) => (
                    <button
                      key={q}
                      type="button"
                      className={cx("c-period-q", value.kind === "quarter" && value.from === `${qYear}-${f}` && "on")}
                      onClick={() =>
                        pick({
                          kind: "quarter",
                          from: `${qYear}-${f}`,
                          to: `${qYear}-${t}`,
                        })
                      }
                    >
                      <b>{q}</b>
                      <span>{months}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            {mode === "dates" && (
              <>
                <div className="c-dp-head">
                  <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setFocus(addMonths(month, -1))}>
                    <CaretLeft />
                  </button>
                  <b aria-live="polite">
                    {MONTH_NAMES[m.getUTCMonth()]} {m.getUTCFullYear()}
                  </b>
                  <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setFocus(addMonths(month, 1))}>
                    <CaretRight />
                  </button>
                </div>
                <div className="c-dp-grid" role="grid" onMouseLeave={() => setHover(null)}>
                  {WD.map((d) => (
                    <span key={d} className="c-dp-wd" role="columnheader">
                      {d.slice(0, 2)}
                    </span>
                  ))}
                  {days.slice(0, weeks * 7).map((iso) => {
                    const out = iso.slice(0, 7) !== month.slice(0, 7);
                    const inRange = !!lo && !!hi && iso > lo && iso < hi;
                    const edge = iso === lo || iso === hi;
                    return (
                      <button
                        key={iso}
                        type="button"
                        role="gridcell"
                        disabled={out}
                        aria-selected={edge}
                        aria-current={iso === today ? "date" : undefined}
                        aria-label={shortDate(iso)}
                        className={cx("c-dp-day tab", iso === today && "today", edge && "selected", iso === lo && "range-start", iso === hi && "range-end", inRange && "in-range", out && "out")}
                        onMouseEnter={() => start && !end && setHover(iso)}
                        onClick={() => {
                          if (!start || end) {
                            setStart(iso);
                            setEnd(null);
                          } else setEnd(iso);
                        }}
                      >
                        {Number(iso.slice(8))}
                      </button>
                    );
                  })}
                </div>
                <p className="c-period-hint">{!start ? "Pick the first day." : !end ? "Now pick the last day." : `${dayMonth(lo!)} – ${dayMonth(hi!)} ${hi!.slice(0, 4)}`}</p>
                <div className="c-period-foot">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={!start || !end} onClick={() => lo && hi && pick({ kind: "dates", from: lo, to: hi })}>
                    Apply
                  </button>
                </div>
              </>
            )}
          </div>
        </Popover>
      )}
    </span>
  );
}
