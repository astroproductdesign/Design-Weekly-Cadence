// The landing page's team: one blob per person, drawn like components/Blob.tsx
// (same squircle, dot eyes, tick brow, smile, noodle limbs, ground line), in
// each person's own colour. The design lead stands in the middle with the
// crown and runs a quick sync; the two beside them listen; everyone further
// out pairs up and chats. Any blob can be poked, dragged anywhere on the page,
// or thrown, and falls and bounces until it settles.

"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import { blobOf } from "./Blob";
import type { Person } from "@/lib/types";

type Role = { kind: "lead" | "nod" | "notes" | "chat" | "coffee" | "idle"; pair?: number; lean?: "l" | "r"; speaks?: 0 | 1; extra?: "coffee" | "gesture"; gaze: [number, number] };
type Body = { x: number; y: number; vx: number; vy: number; rot: number; free: boolean };
type Drag = { i: number; ox: number; oy: number; sx: number; sy: number; lx: number; ly: number; lt: number; vx: number; vy: number; moved: boolean };

const LEAD = ["Okay team, quick sync!", "This one’s up next.", "Who’s free to take it?", "Nice work this week!", "Let’s keep it moving.", "Check-in Tuesday, yes?"];
const CHAT = ["Ooh, nice.", "Same!", "Hmm…", "Coffee after?", "Love that.", "…", "Did you see the new one?", "Ha!"];
const POKE = ["Coffee first.", "Ship it!", "One more round of feedback?", "Is it Tuesday yet?", "Pixel-perfect, promise.", "Hi there!", "Make the logo bigger?", "Lunch?"];
const GRAVITY = 0.9;
const MAX_THROW = 38;

/** Lead in the middle, everyone else alternating out to the left and right (in People order). */
function arrange(people: Person[]) {
  const lead = people.find((p) => p.role === "lead") ?? null;
  const rest = people.filter((p) => p !== lead);
  const left: Person[] = [];
  const right: Person[] = [];
  rest.forEach((p, i) => (i % 2 ? right : left).push(p));
  return { order: [...left.reverse(), ...(lead ? [lead] : []), ...right], lead };
}

/** Who does what, for any team size. */
function cast(order: Person[], lead: Person | null): { roles: Role[]; pairs: number } {
  const roles: Role[] = order.map(() => ({ kind: "idle", gaze: [0, 1] }));
  const L = lead ? order.indexOf(lead) : -1;
  let pair = 0;
  const pairUp = (side: number[], dir: number, from: number) => {
    for (let k = from; k + 1 < side.length; k += 2) {
      roles[side[k]] = { kind: "chat", pair, lean: dir < 0 ? "l" : "r", gaze: [dir * 2, 0.6], speaks: 0 };
      roles[side[k + 1]] = { kind: "chat", pair, lean: dir < 0 ? "r" : "l", gaze: [-dir * 2, 0.6], speaks: 1, extra: pair % 2 ? "coffee" : "gesture" };
      pair++;
    }
    if ((side.length - from) % 2 === 1) roles[side[side.length - 1]] = { kind: "coffee", gaze: [-dir * 1.5, 0.8] };
  };
  if (L < 0) {
    // No lead: everyone pairs up from the left.
    pairUp(order.map((_, i) => i), 1, 0);
    return { roles, pairs: pair };
  }
  roles[L] = { kind: "lead", gaze: [-1.6, -1.2] };
  for (const dir of [-1, 1]) {
    const side: number[] = [];
    for (let i = L + dir; i >= 0 && i < order.length; i += dir) side.push(i);
    if (side.length) roles[side[0]] = { kind: dir < 0 ? "nod" : "notes", gaze: [-dir * 2, 0.5] };
    pairUp(side, dir, 1);
  }
  return { roles, pairs: pair };
}

const hand = (x: number) => `M${x} 20 l-4 -5 M${x} 20 l0 -7 M${x} 20 l4 -5`;
const ARMS = {
  idle: ["M22 50 C14 58 14 66 18 72", "M78 50 C86 58 86 66 82 72"],
  wave: ["M22 50 C14 58 14 66 18 72", `M78 46 C90 40 92 30 89 20 ${hand(89)}`],
  cheer: [`M22 46 C10 40 8 30 11 20 ${hand(11)}`, `M78 46 C90 40 92 30 89 20 ${hand(89)}`],
  point: ["M22 46 C14 40 8 32 3 25 M3 25 l-4 -2 M3 25 l-1 -5", "M78 50 C88 52 89 62 80 66"],
} as const;
const GESTURE = "M78 48 C88 44 92 38 92 31 M92 31 l-3 -4 M92 31 l2 -5 M92 31 l4 -2";
const line = { stroke: "var(--blob-ink)", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" } as const;

export function BlobStage({ people, holiday, stageRef, homeRef }: { people: Person[]; holiday: boolean; stageRef: RefObject<HTMLElement | null>; homeRef: RefObject<HTMLElement | null> }) {
  const { order, lead } = useMemo(() => arrange(people), [people]);
  const { roles } = useMemo(() => cast(order, lead), [order, lead]);
  const n = order.length;

  // Sizes and home spots, from the space the hero gives them.
  const [layout, setLayout] = useState<{ homes: { x: number; y: number }[]; sizes: { w: number; h: number }[]; floor: number; width: number; slot: DOMRect | null }>({ homes: [], sizes: [], floor: 0, width: 0, slot: null });
  const bodies = useRef<Body[]>([]);
  const drag = useRef<Drag | null>(null);
  const mouse = useRef({ x: -1, y: -1, at: 0 });
  // What's drawn: a copy of the moving parts, taken whenever something changes.
  const [snap, setSnap] = useState<{ bodies: Body[]; held: number; mouse: { x: number; y: number; at: number }; now: number }>({ bodies: [], held: -1, mouse: { x: -1, y: -1, at: 0 }, now: 0 });
  const redraw = useCallback(() => setSnap({ bodies: bodies.current, held: drag.current?.i ?? -1, mouse: { ...mouse.current }, now: performance.now() }), []);
  const [beat, setBeat] = useState(0);
  const [poke, setPoke] = useState<{ i: number; line: string } | null>(null);
  const pokes = useRef(0);
  const [hover, setHover] = useState(-1);
  // Briefly true after "Line them back up", so everyone glides home instead of jumping.
  const [homing, setHoming] = useState(false);

  const measure = useCallback(() => {
    const stage = stageRef.current;
    const home = homeRef.current;
    if (!stage || !home || !n) return;
    const s = stage.getBoundingClientRect();
    const h = home.getBoundingClientRect();
    const slot = new DOMRect(h.left - s.left, h.top - s.top, h.width, h.height);
    // Pairs stand close; groups get room between them.
    const gaps: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const a = roles[i];
      const b = roles[i + 1];
      gaps.push(a.kind === "chat" && b.kind === "chat" && a.pair === b.pair ? 1 : 4);
    }
    const base = order.map((p) => (p === lead ? 96 : 62));
    const need = base.reduce((t, w) => t + w, 0) + gaps.reduce((t, g) => t + g, 0) * 4;
    const k = Math.min(1, slot.width / need);
    const sizes = base.map((w) => ({ w: w * k, h: w * k * 1.24 }));
    const free = slot.width - sizes.reduce((t, z) => t + z.w, 0);
    const unit = Math.max(0, free / Math.max(1, gaps.reduce((t, g) => t + g, 0)));
    let x = slot.left;
    const homes = sizes.map((z, i) => {
      const spot = { x, y: slot.bottom - z.h };
      x += z.w + (gaps[i] ?? 0) * unit;
      return spot;
    });
    const floor = s.height;
    // Anyone standing at home moves with the layout; thrown ones stay put inside the page.
    bodies.current = homes.map((spot, i) => {
      const b = bodies.current[i];
      if (b?.free) return { ...b, x: Math.min(Math.max(0, b.x), s.width - sizes[i].w), y: Math.min(b.y, floor - sizes[i].h - 6) };
      return { x: spot.x, y: spot.y, vx: 0, vy: 0, rot: 0, free: false };
    });
    setLayout({ homes, sizes, floor, width: s.width, slot });
    redraw();
  }, [stageRef, homeRef, n, roles, order, lead, redraw]);

  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (stageRef.current) ro.observe(stageRef.current);
    if (homeRef.current) ro.observe(homeRef.current);
    return () => ro.disconnect();
  }, [measure, stageRef, homeRef]);

  // Who's talking changes on a beat (and eyes drift back to the scene after the mouse stops).
  useEffect(() => {
    const t = setInterval(() => {
      setBeat((b) => b + 1);
      redraw();
    }, 2400);
    return () => clearInterval(t);
  }, [redraw]);

  // Physics for thrown blobs (and eyes that follow the mouse).
  useEffect(() => {
    let raf = 0;
    const step = () => {
      const { sizes, floor, width } = layout;
      let moving = false;
      bodies.current = bodies.current.map((b, i) => {
        if (!b.free || drag.current?.i === i || !sizes[i]) return b;
        const z = sizes[i];
        let { x, y, vx, vy, rot } = b;
        vy += GRAVITY;
        x += vx;
        y += vy;
        rot += vx * 0.6;
        const ground = floor - z.h - 6;
        if (y > ground) {
          y = ground;
          vy = Math.abs(vy) > 2 ? -vy * 0.55 : 0;
          vx *= 0.88;
          rot *= 0.8;
        }
        if (y < 0) {
          y = 0;
          vy = -vy * 0.6;
        }
        if (x < 0) {
          x = 0;
          vx = -vx * 0.7;
        }
        if (x > width - z.w) {
          x = width - z.w;
          vx = -vx * 0.7;
        }
        if (y === ground && Math.abs(vx) < 0.2) {
          vx = 0;
          rot *= 0.7;
        }
        if (vx || vy || Math.abs(rot) > 0.5) moving = true;
        return { ...b, x, y, vx, vy, rot };
      });
      if (moving || drag.current) redraw();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [layout, redraw]);

  useEffect(() => {
    let pending = false;
    const onMove = (e: PointerEvent) => {
      const s = stageRef.current?.getBoundingClientRect();
      if (!s) return;
      mouse.current = { x: e.clientX - s.left, y: e.clientY - s.top, at: performance.now() };
      if (!pending && !drag.current) {
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          redraw();
        });
      }
    };
    addEventListener("pointermove", onMove);
    return () => removeEventListener("pointermove", onMove);
  }, [stageRef, redraw]);

  const say = (i: number) => {
    pokes.current++;
    setPoke({ i, line: POKE[(i * 3 + pokes.current) % POKE.length] });
  };
  useEffect(() => {
    if (!poke) return;
    const t = setTimeout(() => setPoke(null), 1800);
    return () => clearTimeout(t);
  }, [poke]);

  const point = (e: React.PointerEvent) => {
    const s = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - s.left, y: e.clientY - s.top };
  };
  const onDown = (i: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const q = point(e);
    const b = bodies.current[i];
    drag.current = { i, ox: q.x - b.x, oy: q.y - b.y, sx: q.x, sy: q.y, lx: q.x, ly: q.y, lt: e.timeStamp, vx: 0, vy: 0, moved: false };
    redraw();
  };
  const onMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const q = point(e);
    const now = e.timeStamp;
    const dt = Math.max(1, now - d.lt);
    const moved = d.moved || Math.hypot(q.x - d.sx, q.y - d.sy) > 6;
    const z = layout.sizes[d.i];
    if (moved && z) {
      const b = bodies.current[d.i];
      bodies.current[d.i] = { ...b, x: Math.max(0, Math.min(layout.width - z.w, q.x - d.ox)), y: Math.max(0, Math.min(layout.floor - z.h, q.y - d.oy)), vx: 0, vy: 0, free: true, rot: (q.x - d.lx) * 0.8 };
    }
    drag.current = { ...d, lx: q.x, ly: q.y, lt: now, vx: ((q.x - d.lx) / dt) * 16, vy: ((q.y - d.ly) / dt) * 16, moved };
    redraw();
  };
  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (!d.moved) return say(d.i);
    const b = bodies.current[d.i];
    const clamp = (v: number) => Math.max(-MAX_THROW, Math.min(MAX_THROW, v));
    bodies.current[d.i] = { ...b, vx: clamp(d.vx), vy: clamp(d.vy), free: true };
    redraw();
  };
  const lineUp = () => {
    drag.current = null;
    bodies.current = layout.homes.map((spot) => ({ x: spot.x, y: spot.y, vx: 0, vy: 0, rot: 0, free: false }));
    setHoming(true);
    redraw();
  };
  useEffect(() => {
    if (!homing) return;
    const t = setTimeout(() => setHoming(false), 650);
    return () => clearTimeout(t);
  }, [homing]);

  if (!n || !layout.sizes.length || snap.bodies.length !== n) return null;
  const anyFree = snap.bodies.some((b) => b.free);
  const watching = snap.now - snap.mouse.at < 2500;
  const ph = beat % 4;
  const round = Math.floor(beat / 4);
  const slot = layout.slot!;

  return (
    <div className={`blob-stage${homing ? " homing" : ""}`}>
      <div className="bs-foot" style={{ left: slot.left, top: slot.bottom + 4, width: slot.width }}>
        <p className="bs-hint">{anyFree ? "They’ll be fine. Probably." : "Psst: poke one, or grab one and throw it."}</p>
        {anyFree && (
          <button type="button" className="btn btn-ghost btn-sm bs-lineup" onClick={lineUp}>
            <ArrowCounterClockwise weight="bold" aria-hidden />
            Line them back up
          </button>
        )}
      </div>
      {order.map((p, i) => {
        const b = snap.bodies[i];
        const z = layout.sizes[i];
        const role = roles[i];
        const held = snap.held === i;
        const inScene = !b.free && !held;
        const flying = b.free && (held || Math.abs(b.vx) + Math.abs(b.vy) > 3);
        const isLead = p === lead;
        // Scene lines: beats 0–1 the lead, 2 the first pair, 3 the second; speakers alternate.
        let scene: string | null = null;
        if (inScene && !poke) {
          if (role.kind === "lead" && ph < 2) scene = LEAD[(round * 2 + ph) % LEAD.length];
          if (role.kind === "chat" && ph === 2 + ((role.pair ?? 0) % 2) && role.speaks === round % 2) scene = CHAT[(round + (role.pair ?? 0) * 3 + i) % CHAT.length];
        }
        const poked = poke?.i === i;
        // Picked up or sent flying: scared until it lands.
        const scared = held || flying;
        const bubble = held ? "Put me down!" : flying ? "Aaaah!" : poked ? poke.line : scene;
        const pose = scared ? "cheer" : poked ? "wave" : inScene && role.kind === "lead" ? "point" : "idle";
        const arms: string[] = [...ARMS[pose]];
        const gesture = inScene && role.extra === "gesture" && pose === "idle";
        if (gesture) arms[1] = GESTURE;
        const kind = inScene ? role.kind : "free";
        const { color, v } = blobOf(p.id, p.blob_color);
        const cx = b.x + z.w / 2;
        const cy = b.y + z.h * 0.3;
        const [dx, dy] = watching ? [Math.max(-2, Math.min(2, (snap.mouse.x - cx) / 70)), Math.max(-1.5, Math.min(2, (snap.mouse.y - cy) / 70))] : role.gaze;
        const eyeY = 35 + (v % 3);
        const head = (isLead ? 26 : 6) * (z.w / (isLead ? 96 : 62));
        const named = hover === i && !held;
        const cls = [
          "bs-fig",
          b.free || held ? "still" : "",
          kind === "lead" ? "r-point" : "",
          kind === "nod" ? "r-nod" : "",
          kind === "chat" ? `r-lean-${role.lean}` : "",
          gesture ? "r-gesture" : "",
          scared ? "scared" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <div key={p.id} className="bs-blob" style={{ left: b.x, top: b.y, width: z.w, height: z.h, transform: `rotate(${Math.round(b.rot)}deg)`, zIndex: held ? 5 : isLead ? 3 : 2 }}>
            {named && (
              <span className="bs-name" style={{ marginBottom: head }}>
                {p.name}
              </span>
            )}
            {bubble && (
              <span key={bubble} className="bs-say" style={{ marginBottom: head + (named ? 28 : 0) }}>
                {bubble}
              </span>
            )}
            <button
              type="button"
              className="bs-btn"
              aria-label={`${p.name}${isLead ? ", design lead" : ""}. Drag to move or throw, press Enter to say hi`}
              onPointerDown={onDown(i)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover((h) => (h === i ? -1 : h))}
              onFocus={() => setHover(i)}
              onBlur={() => setHover((h) => (h === i ? -1 : h))}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), say(i))}
            >
              <svg className={cls} viewBox="0 0 100 124" width={z.w} height={z.h} aria-hidden style={{ ["--d" as string]: `${-((i * 0.73) % 3.4)}s` }}>
                <g className="fig">
                  <g className="parm">
                    <path d={arms[0]} {...line} />
                  </g>
                  <g className="garm">
                    <path d={arms[1]} {...line} />
                  </g>
                  <path d="M42 72 C41 86 45 96 40 110 M40 110 h-8 M58 72 C59 86 55 96 60 110 M60 110 h8" {...line} />
                  <g className="core">
                    <rect className="breath" x="20" y="14" width="60" height="60" rx="25" fill={`var(--p-${color})`} />
                    {isLead && <path d="M34 15 l-2 -14 l12 8 l6 -11 l6 11 l12 -8 l-2 14 z" fill="var(--p-amber)" stroke="var(--blob-ink)" strokeWidth={2.2} strokeLinejoin="round" />}
                    {holiday && !isLead && (
                      <>
                        <path d="M34 16 L50 -8 L66 16 Z" fill="var(--p-orange)" stroke="var(--blob-ink)" strokeWidth={2.2} strokeLinejoin="round" />
                        <circle cx="50" cy="-10" r="4" fill="var(--p-amber)" stroke="var(--blob-ink)" strokeWidth={2} />
                      </>
                    )}
                    {scared ? (
                      <>
                        {/* Wide eyes, worried brows, a small open "oh", and a sweat drop. */}
                        <circle cx="42" cy="36" r="5" fill="#fff" stroke="var(--blob-ink)" strokeWidth={2} />
                        <circle cx="58" cy="36" r="5" fill="#fff" stroke="var(--blob-ink)" strokeWidth={2} />
                        <circle cx="42" cy="36.5" r="1.9" fill="var(--blob-ink)" />
                        <circle cx="58" cy="36.5" r="1.9" fill="var(--blob-ink)" />
                        <path d="M35 27.5 L44 25 M56 25 L65 27.5" {...line} />
                        <ellipse cx="50" cy="48.5" rx="3.6" ry="4.6" fill="var(--blob-ink)" />
                        <path d="M75 20 q4 6 0 9 q-4 -3 0 -9z" fill="#CFF4FF" stroke="var(--blob-ink)" strokeWidth={1.6} strokeLinejoin="round" />
                      </>
                    ) : (
                      <>
                        <g className="eyes">
                          <circle cx={43 + dx} cy={eyeY + dy} r="2.8" fill="var(--blob-ink)" />
                          <circle cx={57 + dx} cy={eyeY + dy} r="2.8" fill="var(--blob-ink)" />
                        </g>
                        <path d={v % 2 === 0 ? "M38 28 l7 -1.6" : "M55 26.4 l7 1.6"} {...line} />
                        <path d={scene ? "M45 45 Q50 51 55 45 Q50 48 45 45" : pose === "wave" || v % 3 === 1 ? "M43 44 Q50 52 57 44" : "M44.5 44 Q50 49 55.5 44"} {...line} />
                      </>
                    )}
                  </g>
                  {kind === "notes" && (
                    <>
                      <rect x="62" y="52" width="22" height="27" rx="3" fill="var(--surface)" stroke="var(--blob-ink)" strokeWidth={2} />
                      <path d="M66 59 h14 M66 64 h14 M66 69 h9" stroke="var(--blob-ink)" strokeWidth={1.6} strokeLinecap="round" />
                      <path className="pencil" d="M54 74 l9 -9" stroke="var(--p-amber)" strokeWidth={3.2} strokeLinecap="round" />
                    </>
                  )}
                  {(kind === "coffee" || (kind === "chat" && role.extra === "coffee")) && (
                    <g className="mug">
                      <path d="M13 60 h13 v10 a4 4 0 0 1 -4 4 h-5 a4 4 0 0 1 -4 -4 z" fill="var(--surface)" stroke="var(--blob-ink)" strokeWidth={2} strokeLinejoin="round" />
                      <path d="M26 63 a3 3 0 0 1 0 6" stroke="var(--blob-ink)" strokeWidth={2} fill="none" />
                      <path className="steam" d="M17 56 q2 -3 0 -6 M22 56 q2 -3 0 -6" stroke="var(--blob-ink)" strokeWidth={1.4} fill="none" strokeLinecap="round" />
                    </g>
                  )}
                </g>
                <path d="M24 114 H76" {...line} strokeWidth={1.8} />
              </svg>
            </button>
          </div>
        );
      })}
    </div>
  );
}
