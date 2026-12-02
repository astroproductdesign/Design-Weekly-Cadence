"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Kanban, UsersThree, X } from "@phosphor-icons/react";
import { activePeople, allPeople } from "@/lib/queries";
import { requestCode, verifyCode, type Who } from "@/lib/auth-client";
import { insertRow, newId, setCurrentPerson, useStore } from "@/lib/store";
import { currentSprintNumber, dayMs, sprintRangeLabel, todayKL, weekLabel } from "@/lib/sprint";
import { Blob } from "./Blob";
import type { Person } from "@/lib/types";
import { BrandMark } from "./AppShell";
import { BlobStage } from "./BlobStage";

/** First visit on a device: pick your name (or add yourself). */
export function WhoAreYou() {
  const db = useStore((s) => s.db);
  const authOn = useStore((s) => s.authOn);
  const people = activePeople(db);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) dialog.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    setAdding(false);
  };
  const [name, setName] = useState("");

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    const id = newId();
    // Become this person first so the new row is recorded as created by them.
    setCurrentPerson(id);
    insertRow("people", { id, name: clean, avatar_url: null, blob_color: null, role: "member", active: true, sort_order: allPeople(db).length + 1 });
  };

  const week = currentSprintNumber();
  const stage = useRef<HTMLDivElement>(null);
  const home = useRef<HTMLDivElement>(null);
  // Today in KL: Tuesday is check-in day, Friday wraps the week, a public holiday is a day off.
  const weekday = new Date(dayMs(todayKL())).getUTCDay();
  const [holiday, setHoliday] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/holiday-today")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { holiday?: string | null } | null) => setHoliday(j?.holiday ?? null))
      .catch(() => {});
  }, []);
  const day = holiday ? "holiday" : weekday === 2 ? "tuesday" : weekday === 5 ? "friday" : "any";
  const chip = { holiday: `${holiday} · enjoy the day off`, tuesday: "Tuesday · check-in day", friday: "Friday · nearly there", any: `${weekLabel(week)} · ${sprintRangeLabel(week)}` }[day];
  const tagline = {
    holiday: "Nothing due today. The board will be right here tomorrow.",
    tuesday: "It\u2019s check-in day. Add your cards before the meeting and see what everyone\u2019s been up to.",
    friday: "Wrap up the week: tick off what\u2019s done and line up next week.",
    any: "Our home for the week\u2019s work, our projects, and who\u2019s carrying what. Built by the team, for the team.",
  }[day];

  return (
    <div className="welcome" ref={stage}>
      <header className="welcome-bar">
        <span className="brand">
          <BrandMark />
          Astro Design Team
        </span>
        <span className="welcome-week">{chip}</span>
      </header>

      <section className="welcome-hero">
        <div className="hero-copy">
          <span className="hero-tag reveal">Internal · team members only</span>
          <h1 className="reveal" style={{ ["--i" as string]: 1 }}>
            Astro Design Team
          </h1>
          <p className="lead reveal" style={{ ["--i" as string]: 2 }}>
            {tagline}
          </p>
          <ul className="hero-feats reveal" style={{ ["--i" as string]: 3 }}>
            <li>
              <span className="ico ok">
                <Check weight="bold" />
              </span>
              <span>
                <b>The week</b> · what&apos;s done, what&apos;s next, who needs a hand
              </span>
            </li>
            <li>
              <span className="ico info">
                <Kanban weight="fill" />
              </span>
              <span>
                <b>Projects</b> · every piece of work, start to finish
              </span>
            </li>
            <li>
              <span className="ico pp">
                <UsersThree weight="fill" />
              </span>
              <span>
                <b>Team &amp; workload</b> · so no one carries too much
              </span>
            </li>
          </ul>
          <div className="hero-go reveal" style={{ ["--i" as string]: 4 }}>
            <button type="button" className="btn btn-primary hero-cta" onClick={() => setOpen(true)}>
              Sign in
            </button>
            <span className="meta">{authOn ? "With your work email. A code arrives in seconds." : "Pick your name to start."}</span>
          </div>
        </div>
        <div className="hero-stage reveal" style={{ ["--i" as string]: 2 }} aria-label="The team">
          <div className="hero-board" aria-hidden>
            <div className="c-done">
              <b>Done</b>
              <i />
              <i />
            </div>
            <div className="c-doing">
              <b>Doing</b>
              <i className="moving" />
              <i />
            </div>
            <div className="c-next">
              <b>Next</b>
              <i />
            </div>
          </div>
          <div className="hero-home" ref={home} />
        </div>
      </section>
      <BlobStage people={people} holiday={!!holiday} stageRef={stage} homeRef={home} />

      {open && (
        <>
          <div className="scrim" onClick={close} />
          <div
            ref={dialog}
            tabIndex={-1}
            className="signin"
            role="dialog"
            aria-modal="true"
            aria-labelledby="signin-h"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                if (adding) setAdding(false);
                else close();
              }
            }}
          >
            <button type="button" className="icon-btn signin-x" aria-label="Cancel" onClick={close}>
              <X />
            </button>
            {authOn ? (
              <CodeSignIn people={people} />
            ) : people.length === 0 ? (
              <>
                <h2 id="signin-h">Welcome! Who are you?</h2>
                <p className="sub">Nobody is on the team yet. Add yourself to get started.</p>
                <form className="signin-form" onSubmit={add}>
                  <input className="field" autoFocus aria-label="Your name" placeholder="First and last name" value={name} onChange={(e) => setName(e.target.value)} />
                  <button className="btn btn-primary" disabled={!name.trim()}>
                    Join
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2 id="signin-h">Who&apos;s checking in?</h2>
                <p className="sub">Tap your name. This device will remember you.</p>
                <PeopleGrid people={people} onPick={(p) => setCurrentPerson(p.id)} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function PeopleGrid({ people, onPick }: { people: Person[]; onPick: (p: Person) => void }) {
  return (
    <div className="people-grid">
      {people.map((p) => (
        <button key={p.id} type="button" className="person-tile" onClick={() => onPick(p)}>
          <Blob id={p.id} pose={p.role === "lead" ? "wave" : "idle"} size={72} />
          <b>{p.name}</b>
          <span className="label" style={p.role === "member" ? { visibility: "hidden" } : undefined}>
            {p.role === "admin" ? "Admin" : "Design lead"}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Tap your name, then enter the 6-digit code sent to your work email. */
function CodeSignIn({ people }: { people: Person[] }) {
  const [who, setWho] = useState<Who | null>(null);
  const [masked, setMasked] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const codeField = useRef<HTMLInputElement>(null);

  // The field is disabled while the email goes out or a code is being checked; give focus back after.
  useEffect(() => {
    if (!busy) codeField.current?.focus();
  }, [busy]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const back = () => {
    setWho(null);
    setCode("");
    setError(null);
  };

  const send = async (target: Who) => {
    // Move to the code screen at once; the email takes a few seconds to go out.
    setWho(target);
    setMasked(null);
    setSending(true);
    setBusy(true);
    setError(null);
    const r = await requestCode(target);
    setBusy(false);
    setSending(false);
    if (r.error) {
      setWho(null);
      return setError(r.error);
    }
    setMasked(r.masked ?? null);
    setCode("");
    setWait(60);
  };

  const check = async (value: string) => {
    if (!who || busy) return;
    setBusy(true);
    setError(null);
    const problem = await verifyCode(who, value);
    // On success the page reloads into the board, so only a failure comes back here.
    if (problem) {
      setError(problem);
      setCode("");
      setBusy(false);
    }
  };

  if (who) {
    const person = people.find((p) => p.id === who.personId);
    return (
      <>
        <button type="button" className="signin-back" onClick={back}>
          <ArrowLeft /> Back
        </button>
        <h2 id="signin-h">Check your email</h2>
        <p className="sub">
          {sending ? (
            <>{person && <b>{person.name}, </b>}sending a 6-digit code to your work email…</>
          ) : (
            <>{person && <b>{person.name}, </b>}we sent a 6-digit code to {masked ? <b>{masked}</b> : "your work email"}.</>
          )}
        </p>
        <form
          className="signin-form"
          onSubmit={(e) => {
            e.preventDefault();
            void check(code);
          }}
        >
          <input
            ref={codeField}
            className="field code-input"
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            aria-label="6-digit code"
            placeholder="······"
            value={code}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCode(v);
              if (v.length === 6) void check(v);
            }}
          />
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary" disabled={busy || code.length !== 6}>
            {sending ? "Sending code…" : busy ? "Checking…" : "Sign in"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy || wait > 0} onClick={() => void send(who)}>
            {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
          </button>
        </form>
      </>
    );
  }

  return (
    <>
      <h2 id="signin-h">Who&apos;s checking in?</h2>
      <p className="sub">Tap your name. We&apos;ll email you a 6-digit code.</p>
      <PeopleGrid people={people} onPick={(p) => void send({ personId: p.id })} />
      {error && (
        <p className="field-error" role="alert" style={{ textAlign: "center" }}>
          {error}
        </p>
      )}
    </>
  );
}
