"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { answerCard, answerOf, checkinCards, CHECKIN_FROM, unanswered, type Answer } from "@/lib/checkin";
import { confetti } from "@/lib/confetti";
import { currentSprintNumber, sprintRangeLabel, weekLabel } from "@/lib/sprint";
import { useStore } from "@/lib/store";
import type { Update } from "@/lib/types";
import { useUI } from "@/lib/ui-store";
import { Blob } from "../Blob";
import { ImageStrip } from "../Images";
import { RichText } from "../RichText";
import { Avatar, cx, DueChip, firstName, Logo, SizeDots } from "../ui";

const SAID: Record<Answer, string> = { done: "Done", not: "Not done", drop: "Not needed" };
const FLY_MS = 380;
const SWIPE_PX = 90;

/** In development, `?checkin=86` runs the check-in for week 86 (any week), ignoring the start date. */
function testWeek(): number | null {
  if (process.env.NODE_ENV === "production" || typeof location === "undefined") return null;
  const v = Number(new URLSearchParams(location.search).get("checkin"));
  return Number.isInteger(v) && v > 0 ? v : null;
}

/**
 * The Tuesday check-in. Shows when the board has moved on to a new week and you
 * still have Doing cards from the week before that nobody has answered. It
 * can't be closed until every card is answered (Present is never blocked).
 */
export function CheckIn() {
  const me = useStore((s) => s.currentPersonId);
  if (!me) return null;
  return <CheckInFor key={me} me={me} />;
}

function CheckInFor({ me }: { me: string }) {
  const db = useStore((s) => s.db);
  const present = useUI((s) => s.present);
  const into = currentSprintNumber();
  const [from] = useState(() => testWeek() ?? into - 1);
  // The cards are fixed when it opens, so going back and forth never reshuffles them.
  const [ids] = useState(() => {
    if (from === into - 1 && into < CHECKIN_FROM) return [];
    const cards = checkinCards(db, me, from);
    return unanswered(db, cards, into).length ? cards.map((u) => u.id) : [];
  });
  const [open, setOpen] = useState(ids.length > 0);
  const [pos, setPos] = useState(() => Math.max(0, ids.findIndex((id) => !answerOf(db.updates[id]))));
  const [leaving, setLeaving] = useState<{ id: string; a: Answer } | null>(null);
  const [enter, setEnter] = useState<"back" | "fwd" | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; dx: number } | null>(null);

  const cards = ids.map((id) => db.updates[id]).filter(Boolean);
  const atEnd = pos >= cards.length;
  const shown = open && !present && cards.length > 0;

  const decide = (a: Answer) => {
    const u = cards[pos];
    if (!u || leaving) return;
    answerCard(useStore.getState().db, u, a, into);
    setLeaving({ id: u.id, a });
    setTimeout(() => {
      // Next comes the first card still unanswered after this one (wrapping round), or the end.
      const now = useStore.getState().db;
      const left = cards.map((c, i) => ({ i, u: now.updates[c.id] })).filter((x) => x.u && !answerOf(x.u));
      const next = left.find((x) => x.i > pos) ?? left[0];
      setLeaving(null);
      setEnter(null);
      setPos(next ? next.i : cards.length);
    }, FLY_MS);
  };

  const go = (i: number) => {
    if (leaving || i < 0 || i === pos || i > cards.length) return;
    if (i === cards.length && cards.some((u) => !answerOf(u))) return;
    if (i < cards.length && i > pos && !answerOf(cards[i]) && i !== cards.findIndex((u) => !answerOf(u))) return;
    setEnter(i < pos ? "back" : "fwd");
    setPos(i);
  };

  // ← Not done, → Done, N Not needed. Caught before the board's own ← → week keys.
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const a: Answer | null = e.key === "ArrowRight" ? "done" : e.key === "ArrowLeft" ? "not" : e.key.toLowerCase() === "n" ? "drop" : null;
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      if (!atEnd) decide(a);
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });

  useEffect(() => {
    if (!shown) return;
    dialog.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [shown]);

  if (!shown) return null;

  const person = db.people[me];
  const count = (a: Answer) => cards.filter((u) => answerOf(u) === a).length;
  const cur = cards[pos];
  const curAnswer = cur ? answerOf(cur) : null;

  // Drag the top card: right for Done, left for Not done.
  const stamp = (cls: string, v: number) => {
    const el = top.current?.querySelector<HTMLElement>(cls);
    if (el) el.style.opacity = String(v);
  };
  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    drag.current = { x: e.clientX, dx: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.classList.add("dragging");
  };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    d.dx = e.clientX - d.x;
    e.currentTarget.style.transform = `translateX(${d.dx}px) rotate(${d.dx / 18}deg)`;
    stamp(".s-done", Math.max(0, Math.min(1, d.dx / SWIPE_PX)));
    stamp(".s-not", Math.max(0, Math.min(1, -d.dx / SWIPE_PX)));
  };
  const onUp = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const el = e.currentTarget;
    el.classList.remove("dragging");
    el.style.transform = "";
    if (Math.abs(d.dx) > SWIPE_PX) return decide(d.dx > 0 ? "done" : "not");
    stamp(".s-done", 0);
    stamp(".s-not", 0);
  };

  return (
    <div className="ci-scrim">
      <div className="ci" role="dialog" aria-modal="true" aria-labelledby="ci-h" tabIndex={-1} ref={dialog}>
        <div className="ci-speaker">
          <Blob id={me} pose={atEnd ? "cheer" : "wave"} size={64} className="idle" />
          <div className="ci-bubble">
            <h2 id="ci-h">{atEnd ? `Nice one, ${firstName(person?.name)}! All caught up.` : `Hey ${firstName(person?.name)}, how did last week go?`}</h2>
          </div>
        </div>

        <div className="ci-nav">
          <button type="button" className="ci-nav-btn" disabled={pos === 0 || !!leaving} onClick={() => go(pos - 1)}>
            ‹ Previous
          </button>
          <span className="ci-week">
            Tuesday check-in · {weekLabel(from)} ({sprintRangeLabel(from)})
          </span>
          <button type="button" className="ci-nav-btn" disabled={atEnd || !curAnswer || !!leaving} onClick={() => go(pos + 1)}>
            Next ›
          </button>
        </div>
        <div className="ci-pips" aria-label={`${cards.filter((u) => answerOf(u)).length} of ${cards.length} answered`}>
          {cards.map((u, i) => {
            const a = answerOf(u);
            return (
              <button
                key={u.id}
                type="button"
                className={cx("ci-pip", a, i === pos && "now")}
                disabled={!a && i !== pos}
                aria-label={`Card ${i + 1}${a ? `, ${SAID[a]}` : ""}`}
                onClick={() => go(i)}
              />
            );
          })}
        </div>

        {atEnd ? (
          <div className="ci-end">
            <div className="ci-tally">
              <div className="d">
                <b className="tab">{count("done")}</b>
                <span>to this week&apos;s Done</span>
              </div>
              <div className="n">
                <b className="tab">{count("not")}</b>
                <span>carried into Doing</span>
              </div>
            </div>
            {count("drop") > 0 && <p className="meta">{count("drop")} marked not needed</p>}
            <button
              type="button"
              className="btn btn-primary ci-big"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                confetti(r.left + r.width / 2, r.top);
                setOpen(false);
              }}
            >
              Go to the board
            </button>
          </div>
        ) : (
          <>
            <div className="ci-deck">
              {cards
                .slice(pos, pos + 4)
                .map((u, depth) => ({ u, depth }))
                .reverse()
                .map(({ u, depth }) => {
                  const fly = leaving?.id === u.id ? leaving.a : null;
                  const d = fly ? 0 : leaving ? depth - 1 : depth;
                  return (
                    <article
                      key={u.id}
                      ref={depth === 0 ? top : undefined}
                      className={cx("ci-card", fly && `fly-${fly}`, depth === 0 && !fly && enter && `enter-${enter}`)}
                      data-depth={Math.min(d, 3)}
                      aria-hidden={depth > 0}
                      onPointerDown={depth === 0 && !leaving ? onDown : undefined}
                      onPointerMove={depth === 0 ? onMove : undefined}
                      onPointerUp={depth === 0 ? onUp : undefined}
                      onPointerCancel={depth === 0 ? onUp : undefined}
                    >
                      <CardFace u={u} index={pos + depth} total={cards.length} />
                      <span className="ci-stamp s-done" style={fly === "done" ? { opacity: 1 } : undefined}>Done</span>
                      <span className="ci-stamp s-not" style={fly === "not" ? { opacity: 1 } : undefined}>Not done</span>
                      <span className="ci-stamp s-drop" style={fly === "drop" ? { opacity: 1 } : undefined}>Not needed</span>
                    </article>
                  );
                })}
            </div>
            <div className="ci-acts">
              <button type="button" className={cx("btn btn-secondary ci-big", curAnswer === "not" && "chosen")} onClick={() => decide("not")}>
                Not done
              </button>
              <button type="button" className={cx("btn ci-big ci-done", curAnswer === "done" && "chosen")} onClick={() => decide("done")}>
                <span className="ci-tick" aria-hidden>
                  <Check weight="bold" />
                </span>
                Done
              </button>
            </div>
            <button type="button" className={cx("ci-drop", curAnswer === "drop" && "chosen")} onClick={() => decide("drop")}>
              Not needed anymore
            </button>
          </>
        )}
      </div>
      {!atEnd && (
        <p className="ci-keys">
          <span className="on-keys">
            <kbd>←</kbd> Not done <kbd>→</kbd> Done <kbd>N</kbd> Not needed
          </span>
          <span className="on-touch">Swipe right for Done, left for Not done</span>
        </p>
      )}
    </div>
  );
}

/** The card as it looks on the board: project, task name, your words, size, pictures and due date. */
function CardFace({ u, index, total }: { u: Update; index: number; total: number }) {
  const db = useStore((s) => s.db);
  const project = db.projects[u.project_id];
  const parent = project?.parent_id ? db.projects[project.parent_id] : null;
  const person = db.people[u.person_id];
  const a = answerOf(u);
  return (
    <>
      <div className="ci-proj">
        <Logo project={project} size={28} />
        <b>
          {parent ? `${parent.short_name || parent.name} › ` : ""}
          {project?.name}
        </b>
        {a ? (
          <span className={cx("ci-said", a)}>You said: {SAID[a]}</span>
        ) : (
          <span className="meta tab">
            {index + 1} of {total}
          </span>
        )}
      </div>
      <div className="task-group ci-task">
        <div className="task-label">{db.tasks[u.task_id]?.title}</div>
        <div className="ci-row">
          <div className="row-main">
            <Avatar person={person} size={26} />
            <div className="row-body">
              <div className="row-who">
                <b>{firstName(person?.name)}</b>
                {u.size && (
                  <span className="row-size">
                    <SizeDots size={u.size} />
                  </span>
                )}
              </div>
              {u.text && (
                <div className="card-text">
                  <RichText text={u.text} />
                </div>
              )}
              <ImageStrip images={u.images} />
              {u.due_date && (
                <div className="card-foot">
                  <DueChip due={u.due_date} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {u.carry_count > 0 && (
        <div className="ci-carried">
          <span className="chip-carry">{u.carry_count === 1 ? "Carried from the week before" : `Carried for ${u.carry_count} weeks`}</span>
        </div>
      )}
    </>
  );
}
