"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, LinkSimple, X } from "@phosphor-icons/react";
import { createProject, dropProject, linkTask, moveProject, setOutcomeNote, setPitchStage, setStuckNote, updateProject } from "@/lib/project-actions";
import { cost, firstStage, isGate, isPitchOutcome, LOST_REASONS, lastStage, minPrice, nextCode, outcomeNeedsNote, pitchOpen, pitchWon, pkg, rm, stageNames, weight, WON_REASONS } from "@/lib/projects";
import { activePeople } from "@/lib/queries";
import { useStore } from "@/lib/store";
import type { AiProject, ProjectKind } from "@/lib/types";
import { confetti } from "@/lib/confetti";
import { showToast } from "../Toaster";
import { DatePicker, MultiSelect, Select } from "../fields";
import { Avatar, cx } from "../ui";
import { useProjectData, WeightPill, type ProjectData } from "./common";

/** A stage move waiting on a dialog. `outcome`: a pitch going to Won or Lost, which needs a reason. */
export type Handover = { id: string; from: string; to: string; gate: boolean; outcome?: boolean; edit?: boolean };

/** Drop on a stage or "Move to": pitches change straight away (Won / Lost ask why); projects ask who takes it next. */
export function requestMove(d: ProjectData, p: AiProject, to: string, open: (h: Handover) => void) {
  if (p.kind === "pitch") {
    if (!d.c.pitchStages.includes(to) || p.pitch_stage === to) return;
    if (isPitchOutcome(d.c, to)) return open({ id: p.id, from: p.pitch_stage ?? "", to, gate: false, outcome: true });
    setPitchStage(p, to);
    showToast(`${p.title}: ${to}`);
    return;
  }
  const list = stageNames(d.c);
  if (!list.includes(to) || p.stage === to) return;
  // Leaving a gate forward needs the lead's approval.
  open({
    id: p.id,
    from: p.stage,
    to,
    gate: list.indexOf(to) > list.indexOf(p.stage) && isGate(d.c, p.stage),
  });
}

/** Esc closes; focus starts inside. */
function useDialog(onClose: () => void) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input, button[aria-pressed], textarea, select")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  return ref;
}

function PeoplePicker({ ids, onChange, multi }: { ids: string[]; onChange: (ids: string[]) => void; multi: boolean }) {
  const d = useActivePeople();
  return (
    <div className="people">
      {d.map((p) => (
        <button
          key={p.id}
          type="button"
          className="pp"
          aria-pressed={ids.includes(p.id)}
          onClick={() => onChange(multi ? (ids.includes(p.id) ? ids.filter((x) => x !== p.id) : [...ids, p.id]) : [p.id])}
        >
          <Avatar person={p} size={20} />
          {p.name.split(" ")[0]}
        </button>
      ))}
    </div>
  );
}

function useActivePeople() {
  const db = useStore((s) => s.db);
  return activePeople(db);
}

export function HandoverDialog({ d, h, onClose }: { d: ProjectData; h: Handover; onClose: () => void }) {
  const p = d.db.ai_projects[h.id];
  if (!p) return null;
  return h.outcome ? <OutcomeDialog d={d} p={p} to={h.edit ? undefined : h.to} onClose={onClose} /> : <StageHandover d={d} h={h} onClose={onClose} />;
}

/**
 * Why a pitch was won or lost: tick any reasons, plus a note. Asked on every
 * move into Won or Lost, and when editing it later (no `to`). The note is
 * optional once a listed reason is ticked; "Other" alone still needs one.
 */
export function OutcomeDialog({ d, p, to, onClose }: { d: ProjectData; p: AiProject; to?: string; onClose: () => void }) {
  const stage = to ?? p.pitch_stage ?? "";
  const won = stage === pitchWon(d.c);
  const editing = !to;
  const [note, setNote] = useState(editing ? (p.outcome_note ?? "") : "");
  const [tags, setTags] = useState<string[]>(editing ? (p.outcome_tags ?? []) : []);
  const ref = useDialog(onClose);
  // Reasons removed from the list since stay ticked on pitches that have them.
  const list = won ? WON_REASONS : LOST_REASONS;
  const options = [...list, ...tags.filter((t) => !list.includes(t))];
  const needNote = outcomeNeedsNote(tags);
  const ok = !needNote || !!note.trim();
  const toggle = (t: string) => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]));
  return (
    <div className="dlg-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        ref={ref}
        className="dlg drop-dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ocH"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          // Keep ticks in list order.
          const picked = options.filter((t) => tags.includes(t));
          if (editing) {
            setOutcomeNote(p, note, picked);
            showToast("Reason saved.");
          } else {
            setPitchStage(p, stage, note, picked);
            if (won) confetti(innerWidth / 2, innerHeight / 3);
            showToast(`${p.code} marked as ${stage.toLowerCase()}.`);
          }
          onClose();
        }}
      >
        <p className="label">{editing ? `Pitch ${stage.toLowerCase()} · reason` : `Pitch ${won ? "won" : "lost"}`}</p>
        <h3 id="ocH">
          {p.code} {p.title}
        </h3>
        {!editing && <p className="meta">It&apos;s in {p.pitch_stage}. {won ? "Won" : "Lost"} pitches count towards the win rate.</p>}
        <fieldset className="xf drop-why">
          <legend>Why did we {won ? "win" : "lose"} it? (pick any)</legend>
          <div className="drop-opts" role="group" aria-label="Reasons">
            {options.map((t) => (
              <button key={t} type="button" role="checkbox" className="pp" aria-checked={tags.includes(t)} onClick={() => toggle(t)}>
                {t}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="xf">
          <span>
            What happened {needNote ? <span className="req">*</span> : <span className="meta">(optional)</span>}
          </span>
          <textarea
            rows={3}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder={won ? "e.g. Client loved the animated route; we came in under their budget." : "e.g. Client went with an in-house team; our timeline was longer."}
            required={needNote}
          />
        </label>
        <span className="meta oc-count" aria-live="polite">
          {!ok ? (tags.length ? "\u201cOther\u201d needs a short note. " : "Tick a reason, or say what happened. ") : ""}
          {note.length} / 500
        </span>
        <div className="dlg-acts">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className={cx("btn", editing ? "btn-primary" : won ? "btn-ok" : "btn-danger")} type="submit" disabled={!ok}>
            {editing ? "Save reason" : won ? "Mark as won" : "Mark as lost"}
          </button>
        </div>
      </form>
    </div>
  );
}

function StageHandover({ d, h, onClose }: { d: ProjectData; h: Handover; onClose: () => void }) {
  const p = d.db.ai_projects[h.id];
  const multi = h.to === d.c.multiStage;
  const needLead = h.gate && d.c.leadApproval;
  const [ids, setIds] = useState<string[]>(() => (multi ? (p?.assignee_ids ?? []) : (p?.assignee_ids ?? []).slice(0, 1)));
  const [lead, setLead] = useState(false);
  const ref = useDialog(onClose);
  if (!p) return null;
  const ok = ids.length > 0 && (!needLead || lead);
  return (
    <div className="dlg-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        ref={ref}
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hoH"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          moveProject(p, h.to, ids, needLead && lead);
          onClose();
          if (h.to === lastStage(d.c)) {
            confetti(innerWidth / 2, innerHeight / 3);
            showToast(`${p.title} delivered!`);
          } else showToast(`${p.title} moved to ${h.to}.`);
        }}
      >
        <p className="label">Moved to</p>
        <h3 id="hoH">{h.to}</h3>
        <p className="meta">
          {p.title} · from {h.from}
        </p>
        <div className="xf">
          <span>{multi ? "Select everyone involved" : "Who takes it next"}</span>
          <PeoplePicker ids={ids} onChange={setIds} multi={multi} />
        </div>
        {needLead && (
          <label className="check">
            <input type="checkbox" checked={lead} onChange={(e) => setLead(e.target.checked)} />
            <span className={cx("c-checkbox-box", lead && "on")} aria-hidden>
              {lead && <Check weight="bold" />}
            </span>
            Lead has reviewed and approved
          </label>
        )}
        <div className="dlg-acts">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={!ok}>
            Confirm →
          </button>
        </div>
      </form>
    </div>
  );
}

/** Drop a project or pitch part-way. A preset reason and a note are both required. */
export function DropDialog({ d, p, onClose }: { d: ProjectData; p: AiProject; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const ref = useDialog(onClose);
  const from = p.kind === "pitch" ? p.pitch_stage : p.stage;
  const ok = !!reason && !!note.trim();
  return (
    <div className="dlg-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        ref={ref}
        className="dlg drop-dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dpH"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          dropProject(p, reason, note);
          onClose();
          showToast(`${p.code} dropped. Restore it from its panel any time.`);
        }}
      >
        <p className="label">Drop {p.kind === "pitch" ? "pitch" : "project"}</p>
        <h3 id="dpH">
          {p.code} {p.title}
        </h3>
        <p className="meta">
          It&apos;s in {from}. It stops counting as {p.kind === "pitch" ? "an open pitch" : "in production"}, leaves everyone&apos;s workload and can&apos;t turn stuck. You can restore it later.
        </p>
        <fieldset className="xf drop-why">
          <legend>
            Why is it dropped? <span className="req">*</span>
          </legend>
          <div className="drop-opts" role="radiogroup" aria-label="Reason">
            {d.c.dropReasons.map((r) => (
              <button key={r} type="button" role="radio" className="pp" aria-checked={reason === r} onClick={() => setReason(r)}>
                {r}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="xf">
          <span>
            What happened <span className="req">*</span>
          </span>
          <textarea rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Client paused the campaign until Q2; no budget this year." required />
        </label>
        <div className="dlg-acts">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-danger" type="submit" disabled={!ok}>
            Drop {p.kind === "pitch" ? "pitch" : "project"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ReasonDialog({ p, onClose }: { p: AiProject; onClose: () => void }) {
  const [text, setText] = useState("");
  const ref = useDialog(onClose);
  return (
    <div className="dlg-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        ref={ref}
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rsH"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          setStuckNote(p, text);
          onClose();
          showToast("Reason saved. The card shows grey until it's cleared or the project moves.");
        }}
      >
        <h3 id="rsH">Not stuck?</h3>
        <p className="meta">Say why it&apos;s waiting. The card turns grey instead of red until the reason is cleared or the project moves.</p>
        <label className="xf">
          <span>Reason</span>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Waiting on client VO, due Thu" required />
        </label>
        <div className="dlg-acts">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={!text.trim()}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}

/** New project, pitch or gifted project, or edits to one. Shown inside the side panel. */
export function ProjectForm({
  d,
  editing,
  onCancel,
  onDone,
  initialTitle,
  forTask,
  start,
}: {
  d: ProjectData;
  editing: AiProject | null;
  onCancel: () => void;
  onDone: (id: string) => void;
  initialTitle?: string;
  /** Made from a weekly task: that task gets linked by the caller, so the task picker is replaced by a note. */
  forTask?: string;
  /** Added from a stage on the board: start it there. */
  start?: { pitch: boolean; stage: string };
}) {
  const { c } = d;
  const [kind, setKind] = useState<ProjectKind>(editing?.kind ?? (start?.pitch ? "pitch" : "project"));
  const [title, setTitle] = useState(editing?.title ?? initialTitle ?? "");
  const [pkgs, setPkgs] = useState<string[]>(editing?.packages ?? []);
  const [ids, setIds] = useState<string[]>(editing?.assignee_ids ?? (d.me ? [d.me.id] : []));
  const [brief, setBrief] = useState(editing?.brief_link ?? "");
  const [due, setDue] = useState(editing?.due_date ?? "");
  // Weekly tasks this project is linked to: ones with cards in the last 8 weeks that aren't on another project.
  const linkedBefore = Object.values(d.db.tasks)
    .filter((t) => editing && t.ai_project_id === editing.id)
    .map((t) => t.id);
  const [taskIds, setTaskIds] = useState<string[]>(linkedBefore);
  const recent = new Set(
    Object.values(d.db.updates)
      .filter((u) => u.sprint_number >= d.sprint - 8)
      .map((u) => u.task_id),
  );
  const teamName = (id: string) => d.db.projects[id]?.short_name || d.db.projects[id]?.name || "Other";
  const taskOpts = Object.values(d.db.tasks)
    .filter((t) => !t.archived && (linkedBefore.includes(t.id) || (!t.ai_project_id && recent.has(t.id))))
    .sort((a, b) => teamName(a.project_id).localeCompare(teamName(b.project_id)) || a.title.localeCompare(b.title))
    .map((t) => ({
      value: t.id,
      label: t.title,
      group: teamName(t.project_id),
    }));
  const saveLinks = (projectId: string) => {
    for (const id of taskIds) if (!linkedBefore.includes(id)) linkTask(id, projectId);
    for (const id of linkedBefore) if (!taskIds.includes(id)) linkTask(id, null);
  };
  const main = pkgs.reduce<string>((a, b) => ((pkg(c, b)?.weight ?? 0) > (pkg(c, a)?.weight ?? 0) ? b : a), pkgs[0] ?? "");
  const ok = title.trim() && pkgs.length && (ids.length || editing?.assignee_names.length);
  return (
    <form
      className="pform"
      autoComplete="off"
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onCancel())}
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        if (editing) {
          updateProject(editing, {
            kind,
            title: title.trim(),
            packages: pkgs,
            assignee_ids: ids,
            brief_link: brief.trim() || null,
            due_date: kind === "pitch" ? null : due || null,
            pitch_stage: kind === "pitch" ? (editing.pitch_stage ?? pitchOpen(c)[0]) : null,
          });
          saveLinks(editing.id);
          showToast("Saved");
          onDone(editing.id);
        } else {
          const p = createProject({
            kind,
            title,
            packages: pkgs,
            assigneeIds: ids,
            briefLink: brief,
            due: due || null,
            stage: start && !start.pitch ? start.stage : null,
            pitchStage: start?.pitch ? start.stage : null,
          });
          saveLinks(p.id);
          showToast(`${p.code} added to ${kind === "pitch" ? p.pitch_stage : p.stage}.`);
          onDone(p.id);
        }
      }}
    >
      {forTask != null && (
        <p className="link-note">
          <LinkSimple weight="bold" aria-hidden />
          {forTask ? <>Will be linked to the task &ldquo;{forTask}&rdquo;</> : "Will be linked to this card's task"}
        </p>
      )}
      <div className="xf">
        <span>Type</span>
        <div className="c-segctl c-segctl-default form-seg" role="radiogroup" aria-label="Type">
          {(
            [
              ["project", "Project"],
              ["pitch", "Pitch"],
              ["gifted", "Gifted"],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" role="radio" className="c-seg" aria-checked={kind === k} onClick={() => setKind(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <label className="xf">
        <span>Title</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Shopee 12.12 Hero Film" required />
      </label>
      <div className="xf">
        <span>Packages</span>
        <div className="addons">
          {pkgs.map((a) => (
            <span key={a} className={a === main ? "c-chip-input main" : "c-chip-input"} title={a === main ? "Main package (heaviest)" : undefined}>
              {a}
              <button type="button" className="c-chip-remove" aria-label={`Remove ${a}`} onClick={() => setPkgs(pkgs.filter((x) => x !== a))}>
                <X />
              </button>
            </span>
          ))}
        </div>
        <Select
          size="sm"
          searchable
          searchPlaceholder="Search packages"
          label="Add a package"
          placeholder="+ Add package"
          value=""
          onChange={(v) => v && setPkgs([...pkgs, v])}
          options={[...c.packages]
            .sort((a, b) => a.tier - b.tier || a.weight - b.weight)
            .filter((k) => !pkgs.includes(k.name))
            .map((k) => ({
              value: k.name,
              label: k.name,
              trail: <WeightPill n={k.weight} />,
              group: `Tier ${k.tier} · ${c.tiers[String(k.tier)] ?? ""}`,
            }))}
        />
        <span className="hint">
          Weight <WeightPill n={weight(c, { packages: pkgs })} />. The heaviest package is the main one.
          {d.seeMoney && pkgs.length > 0 && ` Cost ${rm(cost(d.money, { packages: pkgs }))}, suggested price ${rm(minPrice(d.money, { packages: pkgs }))}.`}
        </span>
      </div>
      <div className="xf">
        <span>{kind === "pitch" ? "Everyone involved" : "Assignee"}</span>
        <PeoplePicker ids={ids} onChange={setIds} multi />
      </div>
      <label className="xf">
        <span>Brief link</span>
        <input value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="https://docs.google.com/…" />
      </label>
      {forTask == null && (
        <div className="xf">
          <span>Weekly tasks</span>
          <MultiSelect
            size="sm"
            label="Weekly tasks linked to this project"
            placeholder={taskOpts.length ? "Link weekly tasks (optional)" : "No recent weekly tasks to link"}
            value={taskIds}
            onChange={setTaskIds}
            options={taskOpts}
          />
          <span className="hint">Their cards show on the project and keep its health up to date. Only tasks with cards in the last 8 weeks are listed.</span>
        </div>
      )}
      {kind !== "pitch" && (
        <div className="xf">
          <span>Due date</span>
          <DatePicker size="sm" label="Due date" placeholder="No due date" value={due || null} onChange={(v) => setDue(v ?? "")} />
        </div>
      )}
      {!editing && (
        <p className="meta">
          Gets {nextCode(d.db, c.prefix)} and starts in {kind === "pitch" ? (start?.pitch ? start.stage : pitchOpen(c)[0]) : start && !start.pitch ? start.stage : firstStage(c)}.
        </p>
      )}
      <div className="dlg-acts">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn btn-primary" type="submit" disabled={!ok}>
          {editing ? "Save changes" : forTask != null ? "Create and link" : "Create"}
        </button>
      </div>
    </form>
  );
}

/**
 * "New project" from a weekly task's Project dropdown: the usual form in a
 * dialog over the board. The caller links the task once it's created.
 */
export function NewProjectDialog({ title, taskName, onCancel, onDone }: { title: string; taskName: string; onCancel: () => void; onDone: (id: string) => void }) {
  const d = useProjectData();
  return createPortal(
    // Stops clicks, keys and the form's submit reaching the weekly card underneath (React bubbles through portals).
    <div className="xp" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
      <div className="dlg-wrap" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
        <div className="dlg dlg-form" role="dialog" aria-modal="true" aria-labelledby="npH">
          <h3 id="npH">New project</h3>
          <ProjectForm d={d} editing={null} initialTitle={title} forTask={taskName} onCancel={onCancel} onDone={onDone} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
