"use client";

import { useEffect, useRef, useState } from "react";
import { PauseCircle, Plus, Prohibit, X } from "@phosphor-icons/react";
import { addUpdate, findOrCreateTask } from "@/lib/actions";
import { linkTask } from "@/lib/project-actions";
import { aiConfig, lastStage } from "@/lib/projects";
import { COL_META, HOLD_PROMPT, HOLD_REASONS, TYPE_OF, type Col } from "@/lib/board";
import { sprintDates } from "@/lib/sprint";
import { activePeople, projectsInOrder, tasksForProject, usualProjectIds } from "@/lib/queries";
import { useStore } from "@/lib/store";
import { setUI } from "@/lib/ui-store";
import type { Size } from "@/lib/types";
import { Combobox, DatePicker, Select } from "../fields";
import { ImageRow, useImages } from "../Images";
import { NewProjectDialog } from "../projects/Dialogs";
import { Avatar, Logo, Sizes } from "../ui";
import { useBoard } from "./useBoard";

/** Inline "add a card" form. Enter adds and keeps the form open for the next one. */
export function Composer({ lane, col, task: presetTask }: { lane: string; col: Col; task?: string }) {
  const { db, me, n, current } = useBoard();
  const byProject = !!db.projects[lane];
  const [projectId, setProjectId] = useState(() => (byProject ? lane : usualProjectIds(db, me, n)[0] ?? projectsInOrder(db)[0]?.id ?? ""));
  // The task is required and starts empty (unless you came from a task's own "Add card"): pick one that exists or type a new name.
  const [task, setTask] = useState(presetTask ?? "");
  const [invalid, setInvalid] = useState(false);
  const [text, setText] = useState("");
  const [size, setSize] = useState<Size | null>(null);
  const [due, setDue] = useState("");
  const [help, setHelp] = useState("");
  // Blocked column only: a blocker (needs a hand) or on hold (paused on purpose).
  const [kind, setKind] = useState<"blocked" | "hold">("blocked");
  const [reason, setReason] = useState<string>("Other");
  const hold = col === "blocked" && kind === "hold";
  const [added, setAdded] = useState(0);
  const [images, setImages] = useState<string[]>([]);
  // Optional: the project (Projects tab) this task works towards. "" = not linked; undefined = leave as it is.
  const [link, setLink] = useState<string | undefined>(undefined);
  // Set while the "New project" dialog is open: the name it starts with.
  const [creating, setCreating] = useState<string | null>(null);
  const ready = useStore((s) => s.projectsReady);
  const imgs = useImages(images, setImages);
  const ta = useRef<HTMLTextAreaElement>(null);
  const taskBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (presetTask) ta.current?.focus();
  }, [presetTask]);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const t = task.trim();
    const body = text.trim();
    if (!t) {
      setInvalid(true);
      taskBox.current?.querySelector("input")?.focus();
      return;
    }
    const title = t.slice(0, 120);
    const note = body;
    const taskId = findOrCreateTask(projectId, title);
    if (link !== undefined && (db.tasks[taskId]?.ai_project_id ?? "") !== link) linkTask(taskId, link || null);
    const helpPerson = help && db.people[help] ? help : null;
    const u = addUpdate({
      sprint: n,
      projectId,
      taskId,
      type: TYPE_OF[col],
      text: note,
      size,
      due: due || null,
      helpFromPersonId: hold ? null : helpPerson,
      helpFromText: hold ? null : help && !helpPerson ? help : null,
      images,
      holdReason: hold ? reason : null,
    });
    setUI({ fresh: u.id });
    setText("");
    setSize(null);
    setImages([]);
    setDue("");
    setHelp("");
    setAdded((a) => a + 1);
    ta.current?.focus();
  };

  // Projects a task can point at: not finished ones (plus whatever this task already points at), newest first.
  const existing = Object.values(db.tasks).find((x) => x.project_id === projectId && !x.archived && x.title.trim().toLowerCase() === task.trim().toLowerCase());
  const cfg = aiConfig(db);
  const linkable = Object.values(db.ai_projects)
    .filter((p) => !p.archived && ((p.kind !== "pitch" && p.stage !== lastStage(cfg) && !p.dropped_at) || p.id === existing?.ai_project_id || p.id === link))
    .sort((a, b) => b.code.localeCompare(a.code));

  return (
    <form className="composer" onSubmit={submit} {...imgs.bind} onKeyDown={(e) => e.key === "Escape" && setUI({ composer: null })}>
      {col === "blocked" && (
        <div className="seg kind-seg" role="group" aria-label="Kind of card">
          <button type="button" aria-pressed={kind === "blocked"} onClick={() => setKind("blocked")}>
            <Prohibit /> Blocked
          </button>
          <button type="button" aria-pressed={kind === "hold"} onClick={() => setKind("hold")}>
            <PauseCircle /> On hold
          </button>
        </div>
      )}
      {!byProject && (
        <Select
          size="sm"
          label="Team"
          value={projectId}
          onChange={setProjectId}
          options={projectsInOrder(db).map((p) => ({
            value: p.id,
            label: `${p.parent_id ? `${db.projects[p.parent_id]?.short_name || db.projects[p.parent_id]?.name} › ` : ""}${p.name}`,
            lead: <Logo project={p} size={22} />,
          }))}
        />
      )}
      <div className="task-field" ref={taskBox}>
        <label className="label">Task name</label>
        <Combobox
          size="sm"
          chevron={false}
          invalid={invalid}
          autoFocus={!presetTask}
          label="Task name (required). Pick an existing task or type a new one."
          placeholder="Type a task name, or pick one"
          value={task}
          onChange={(v) => {
            setTask(v);
            setInvalid(false);
          }}
          suggestions={tasksForProject(db, projectId)
            .sort((a, b) => Number(!!link && b.ai_project_id === link) - Number(!!link && a.ai_project_id === link))
            .map((t) => t.title)}
        />
        {invalid ? (
          <p className="field-error" role="alert">
            Add a task name. Type a new one or pick an existing task.
          </p>
        ) : (
          <p className="composer-hint">Start typing to see existing tasks, or enter a new name.</p>
        )}
      </div>
      {ready && (
        <div className="task-field">
          <label className="label">Project (optional)</label>
          <Select
            size="sm"
            searchable
            searchPlaceholder="Search projects"
            label="Project this task works towards (optional)"
            placeholder="Not linked to a project"
            value={link ?? existing?.ai_project_id ?? ""}
            onChange={setLink}
            onCreate={(typed) => setCreating(typed || task.trim())}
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
        </div>
      )}
      {creating != null && (
        <NewProjectDialog
          title={creating}
          taskName={task.trim()}
          onCancel={() => setCreating(null)}
          onDone={(id) => {
            setCreating(null);
            setLink(id);
          }}
        />
      )}
      <textarea
        ref={ta}
        className="field"
        rows={4}
        aria-label={hold ? HOLD_PROMPT : COL_META[col].prompt}
        placeholder={hold ? HOLD_PROMPT : COL_META[col].prompt}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
        }}
      />
      <ImageRow images={images} onChange={setImages} imgs={imgs} />
      {hold && (
        <div className="task-field">
          <span className="label">Why it&apos;s on hold (optional)</span>
          <div className="hold-reasons" role="group" aria-label="Why it's on hold">
            {HOLD_REASONS.map((r) => (
              <button key={r} type="button" className="c-chip-filter sm" aria-pressed={reason === r} onClick={() => setReason(r)}>
                {r}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="composer-row">
        <Sizes value={size} onChange={setSize} />
        <DatePicker size="sm" near={n > current ? sprintDates(n).start_date : undefined} label="Due date (optional)" placeholder="Due date" value={due || null} onChange={(v) => setDue(v ?? "")} style={{ flex: "1 1 120px" }} />
        {col === "blocked" && !hold && (
          <Select
            size="sm"
            label="Need help from"
            placeholder="Help from…"
            value={help}
            onChange={setHelp}
            style={{ flex: "1 1 120px", width: "auto" }}
            options={[
              { value: "", label: "Nobody yet" },
              ...activePeople(db)
                .filter((p) => p.id !== me)
                .map((p) => ({ value: p.id, label: p.name, lead: <Avatar person={p} size={18} /> })),
              { value: "Eng team", label: "Eng team" },
            ]}
          />
        )}
      </div>
      <div className="composer-row">
        <button className="btn btn-primary btn-sm">
          <Plus weight="bold" /> Add card
        </button>
        <button type="button" className="icon-btn sm" aria-label="Close" onClick={() => setUI({ composer: null })}>
          <X />
        </button>
        <span className="composer-hint">{added ? `Added ${added}. Keep going, or Esc to close.` : "Enter adds · Shift+Enter new line"}</span>
      </div>
    </form>
  );
}
