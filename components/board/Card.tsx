"use client";

import { useState } from "react";
import { Clock, DotsSixVertical, HandWaving, Smiley, Trash, Circle, CheckCircle, PauseCircle } from "@phosphor-icons/react";
import { findOrCreateTask, toggleReaction, setBlockerResolved, setHoldReason, setOnHold } from "@/lib/actions";
import { COL_META, HOLD_REASONS, holdAge, onHoldIn, type BoardCard } from "@/lib/board";
import { carriedLabel } from "@/lib/checkin";
import { linkTask } from "@/lib/project-actions";
import { aiConfig, lastStage } from "@/lib/projects";
import { startDrag, justDragged } from "@/lib/dnd";
import { ageInDays, tasksForProject } from "@/lib/queries";
import { dayMonth } from "@/lib/sprint";
import { deleteRow, patchRow, restoreRow, retryUnsaved, useStore } from "@/lib/store";
import { setUI, useUI } from "@/lib/ui-store";
import { Combobox, DatePicker, Select } from "../fields";
import { ImageRow, ImageStrip, useImages } from "../Images";
import { NewProjectDialog } from "../projects/Dialogs";
import { RichText } from "../RichText";
import { showToast } from "../Toaster";
import { Avatar, ColIcon, cx, DueChip, firstName, SizeDots, Sizes } from "../ui";
import { moveWithFeedback, useBoard } from "./useBoard";

export const EMOJI = ["👍", "🎉", "👀", "🙌", "❤️", "🔥"];

export function Card({ card }: { card: BoardCard }) {
  const { db, me, history, n } = useBoard();
  const group = useUI((s) => s.group);
  const open = useUI((s) => s.open === card.u.id);
  const fresh = useUI((s) => s.fresh === card.u.id);
  const arrived = useUI((s) => !!s.arrived[card.u.id]);
  // This card was added here but the save didn't go through.
  const unsaved = useStore((s) => s.unsaved[card.u.id]);
  const [picking, setPicking] = useState(false);
  const u = card.u;
  const project = db.projects[u.project_id];
  const person = db.people[u.person_id];
  const task = db.tasks[u.task_id];
  const mine = u.person_id === me;
  const blocked = card.col === "blocked";
  // Paused on purpose: quiet grey instead of the red "needs a hand" treatment.
  const held = blocked && onHoldIn(u, n);
  const dropped = u.type === "planned" && u.status === "dropped";
  const help = u.help_from_person_id ? db.people[u.help_from_person_id]?.name : u.help_from_text;
  const reactions = new Map<string, string[]>();
  for (const r of Object.values(db.reactions))
    if (r.target_id === u.id) reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.person_id]);

  // Your own open card turns into its editor: the text, size and date live in the form, not twice.
  const editing = open && mine && !history;
  const toggleOpen = () => setUI({ open: open ? null : u.id, composer: null });

  return (
    <article
      className={cx("card", blocked && "blocked", held && "on-hold", u.resolved && "resolved", dropped && "dropped", open && "is-open", fresh && "is-new", arrived && "is-arrived", history && "readonly")}
      data-card={u.id}
      tabIndex={0}
      aria-label={`${person?.name}: ${u.text || task?.title}. ${project?.name}. ${held ? "On hold" : COL_META[card.col].label}. Press Enter to open.`}
      onPointerDown={(e) => {
        if (history || open) return;
        startDrag(e, {
          canDrop: (t) => !(group === "person" && t.lane !== u.person_id),
          onRefused: () => showToast("Cards stay with their owner. Switch to Teams to move between teams."),
          onDrop: (t, point) => moveWithFeedback(card, t.col as BoardCard["col"], group === "project" ? t.lane : null, point, t.task || undefined),
        });
      }}
      onClick={(e) => {
        if (justDragged() || (e.target as HTMLElement).closest("button, a, input, textarea, select, .editor")) return;
        toggleOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) toggleOpen();
        if (e.key === "Escape") setUI({ open: null });
      }}
    >
      {!history && (
        <span className="handle" data-handle title="Drag to move" aria-hidden>
          <DotsSixVertical />
        </span>
      )}
      <div className="row-main">
        <Avatar person={person} size={26} />
        <div className="row-body">
          <div className="row-who">
            <b>{firstName(person?.name)}</b>
            {held && <span className="chip-carry quiet">On hold</span>}
            {u.size && <span className="row-size"><SizeDots size={u.size} /></span>}
            {u.type === "planned" && u.carry_count > 0 && !dropped && <span className="chip-carry">{carriedLabel(u.carry_count)}</span>}
            {dropped && <span className="chip-carry quiet">Not needed</span>}
            {unsaved && (
              <span className="chip-unsaved" title={`Only on this screen so far. ${unsaved.error}`}>
                Not saved ·{" "}
                <button type="button" onClick={() => retryUnsaved(u.id)}>
                  Retry
                </button>
              </span>
            )}
            {!history && (
              <button type="button" className="rx-add" aria-label="Add reaction" aria-expanded={picking} onClick={() => setPicking(!picking)}>
                <Smiley />
              </button>
            )}
          </div>
          {/* The task name is the card's heading, so a row only shows its own words. */}
          {!editing && u.text && <div className="card-text"><RichText text={u.text} /></div>}
          {!editing && <ImageStrip images={u.images} />}
          {held && !editing && (
            <div className="help hold">
              <PauseCircle /> {u.hold_reason || "Other"}
            </div>
          )}
          {blocked && !held && help && !editing && (
            <div className="help">
              <HandWaving /> Needs {help}
            </div>
          )}
          {!editing && (u.due_date || (blocked && !u.resolved)) && (
            <div className="card-foot">
              <DueChip due={u.due_date} done={card.col === "done"} />
              {blocked && !u.resolved && !held && (
                <span className="pill pill-danger tab" title="Days open">
                  <Clock /> {ageInDays(u.created_at)}d
                </span>
              )}
              {held && (
                <span className="pill pill-muted tab" title={`On hold since ${dayMonth((u.on_hold_at ?? u.created_at).slice(0, 10))}`}>
                  <PauseCircle /> {holdAge(u)}
                </span>
              )}
            </div>
          )}
          {reactions.size > 0 && !editing && (
            <div className="rx">
              {[...reactions.entries()].map(([emoji, who]) => (
                <button
                  key={emoji}
                  type="button"
                  className={who.includes(me) ? "mine" : ""}
                  data-tip={`${who.map((w) => db.people[w]?.name).join(", ")}\nreacted ${emoji}`}
                  aria-label={`${emoji} from ${who.map((w) => db.people[w]?.name).join(", ")}`}
                  onClick={() => !history && toggleReaction("update", u.id, emoji)}
                >
                  {emoji}
                  {who.length > 1 && <span className="tab">{who.length}</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {picking && (
        <div className="rx-pick" onMouseLeave={() => setPicking(false)}>
          {EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React ${emoji}`}
              onClick={() => {
                toggleReaction("update", u.id, emoji);
                setPicking(false);
              }}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      {open && <Editor card={card} mine={mine} history={history} held={held} />}
    </article>
  );
}

function Editor({ card, mine, history, held }: { card: BoardCard; mine: boolean; history: boolean; held: boolean }) {
  const db = useStore((s) => s.db);
  const u = card.u;
  const shown = u.text || "";
  const taskTitle = db.tasks[u.task_id]?.title ?? "";
  const [text, setText] = useState(shown);
  const [task, setTask] = useState(taskTitle);
  const pictures = u.images ?? [];
  const imgs = useImages(pictures, (images) => patchRow("updates", u.id, { images }));
  const commit = () => {
    const v = text.trim();
    if (v !== shown.trim()) patchRow("updates", u.id, { text: v });
    // Renaming the task re-files this card under that task (a new one if it doesn't exist yet).
    const t = task.trim();
    if (t && t.toLowerCase() !== taskTitle.trim().toLowerCase()) patchRow("updates", u.id, { task_id: findOrCreateTask(u.project_id, t) });
  };
  const close = () => {
    commit();
    setUI({ open: null });
  };
  // Projects this card's task can point at: not finished ones, plus the one it points at now.
  const linkedNow = db.tasks[u.task_id]?.ai_project_id;
  const ready = useStore((s) => s.projectsReady);
  // Set while the "New project" dialog is open: the name it starts with.
  const [creating, setCreating] = useState<string | null>(null);
  const cfg = aiConfig(db);
  const linkable = Object.values(db.ai_projects)
    .filter((p) => !p.archived && ((p.kind !== "pitch" && p.stage !== lastStage(cfg) && !p.dropped_at) || p.id === linkedNow))
    .sort((a, b) => b.code.localeCompare(a.code));
  const shared = new Set(
    Object.values(db.updates)
      .filter((x) => x.task_id === u.task_id)
      .map((x) => x.person_id),
  ).size;
  const edited = u.updated_by && u.updated_at !== u.created_at ? ` · last change by ${firstName(db.people[u.updated_by]?.name)}` : "";

  return (
    <div className="editor" onClick={(e) => e.stopPropagation()} {...(mine && !history ? imgs.bind : {})}>
      {mine && !history ? (
        <>
          <div className="editor-field">
            <span className="label">Task name</span>
            <Combobox
              size="sm"
              chevron={false}
              label="Task name. Pick an existing task or type a new one."
              placeholder="Type a task name, or pick one"
              value={task}
              onChange={setTask}
              onBlur={commit}
              suggestions={tasksForProject(db, u.project_id).map((t) => t.title)}
            />
          </div>
          {ready && (
            <div className="editor-field">
              <span className="label">Project</span>
              <Select
                size="sm"
                searchable
                searchPlaceholder="Search projects"
                label="Project this card's task works towards"
                placeholder="Not linked to a project"
                value={db.tasks[u.task_id]?.ai_project_id ?? ""}
                onChange={(v) => linkTask(u.task_id, v || null)}
                onCreate={(typed) => setCreating(typed || taskTitle)}
                createLabel="Create new project"
                options={[
                  { value: "", label: "Not linked to a project" },
                  ...linkable.map((p) => ({
                    value: p.id,
                    label: `${p.code} · ${p.title}`,
                    hint: p.stage,
                  })),
                ]}
              />
              {shared > 1 && <span className="meta">Changes the project for everyone&apos;s cards on this task.</span>}
            </div>
          )}
          {creating != null && (
            <NewProjectDialog
              title={creating}
              taskName={taskTitle}
              onCancel={() => setCreating(null)}
              onDone={(id) => {
                setCreating(null);
                linkTask(u.task_id, id);
              }}
            />
          )}
          <textarea
            className="field"
            rows={6}
            placeholder="Details (optional)"
            aria-label="Card text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                close();
              }
            }}
          />
          <ImageRow images={pictures} onChange={(images) => patchRow("updates", u.id, { images })} imgs={imgs} />
          <div className="editor-row">
            <Sizes value={u.size} onChange={(size) => patchRow("updates", u.id, { size })} />
            <DatePicker size="sm" label="Due date" placeholder="Due date" value={u.due_date} onChange={(due_date) => patchRow("updates", u.id, { due_date })} />
            {card.col === "blocked" && !held && (
              <button type="button" className="mini" onClick={() => setBlockerResolved(u, !u.resolved)}>
                {u.resolved ? <CheckCircle weight="fill" /> : <Circle />} {u.resolved ? "Resolved" : "Mark resolved"}
              </button>
            )}
            {card.col === "blocked" && !held && !u.resolved && (
              <button
                type="button"
                className="mini"
                onClick={() => {
                  const undo = setOnHold(u, true);
                  showToast("Put on hold", undo);
                }}
              >
                <PauseCircle /> Put on hold
              </button>
            )}
          </div>
          {held && (
            <>
              <div className="editor-field">
                <span className="label">Why it&apos;s on hold</span>
                <div className="hold-reasons" role="group" aria-label="Why it's on hold">
                  {HOLD_REASONS.map((r) => (
                    <button key={r} type="button" className="c-chip-filter sm" aria-pressed={(u.hold_reason || "Other") === r} onClick={() => setHoldReason(u, r)}>
                      {r}
                    </button>
                  ))}
                </div>
                {u.on_hold_at && <span className="meta">On hold since {dayMonth(u.on_hold_at.slice(0, 10))}</span>}
              </div>
              <div className="hold-acts">
                <span className="label">Move it on when it&apos;s ready</span>
                <div className="editor-row">
                  <button type="button" className="mini" onClick={() => { commit(); setUI({ open: null }); moveWithFeedback(card, "doing", null); }}>
                    <ColIcon col="doing" size={14} /> Move to Doing
                  </button>
                  <button type="button" className="mini" onClick={() => { commit(); setUI({ open: null }); moveWithFeedback(card, "done", null); }}>
                    <ColIcon col="done" size={14} /> Move to Done
                  </button>
                  <button type="button" className="mini" onClick={() => { setBlockerResolved(u, true); setUI({ open: null }); showToast("Marked resolved", () => setBlockerResolved(u, false)); }}>
                    <Circle /> Mark resolved
                  </button>
                </div>
                <span className="meta">Or leave it here and it stays on hold.</span>
              </div>
            </>
          )}
        </>
      ) : (
        <p className="meta">{history ? "Past weeks are read-only." : `Only ${firstName(db.people[u.person_id]?.name)} can edit the words. Anyone can drag it or react.`}</p>
      )}
      <div className="editor-row">
        {mine && !history && (
          <button
            type="button"
            className="mini"
            onClick={() => {
              deleteRow("updates", u.id);
              setUI({ open: null });
              showToast("Card deleted", () => restoreRow("updates", u));
            }}
          >
            <Trash /> Delete
          </button>
        )}
        <span className="audit">
          Added {dayMonth(u.created_at.slice(0, 10))} by {firstName(db.people[u.created_by ?? u.person_id]?.name)}
          {edited}
        </span>
        <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: "auto" }} onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}
