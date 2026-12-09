"use client";

import { useEffect, useState } from "react";
import { ArrowCounterClockwise, ArrowRight, ArrowSquareOut, CheckCircle, ImageSquare, Info, LinkSimple, NotePencil, PauseCircle, PencilSimple, Prohibit, Trash, Warning, WarningOctagon, X } from "@phosphor-icons/react";
import { COL_META, isOnHold, isOpenBlocker } from "@/lib/board";
import { addComment, deleteComment, deleteProject, editComment, linkTask, setPrice, setStuckNote } from "@/lib/project-actions";
import {
  droppedFrom,
  isDropped,
  isPitchOutcome,
  pitchWon,
  ago,
  assignees,
  commentsOf,
  cost,
  dayStart,
  deliveredAt,
  estimate,
  fmtDay,
  health,
  isGate,
  lastStage,
  mainPackage,
  movesOf,
  ms,
  names,
  price,
  rm,
  schedule,
  SCHEDULE_LABEL,
  stageNames,
  takenBy,
  weight,
} from "@/lib/projects";
import { weekLabel } from "@/lib/sprint";
import type { AiComment, AiProject, Update } from "@/lib/types";
import { ImageRow, ImageStrip, openViewer, useImages } from "../Images";
import { RichText } from "../RichText";
import { showToast } from "../Toaster";
import { cx } from "../ui";
import { NumberField, WeightPill, WhoAvatar, type ProjectData } from "./common";
import { ProjectForm } from "./Dialogs";
import { Select } from "../fields";

const COL_OF = { done: "done", planned: "doing", blocker: "blocked" } as const;

/** The side panel: a project's details, its edit form, or the form for a new one ("new"). */
export function ProjectDrawer({
  d,
  id,
  onClose,
  onOpen,
  onMove,
  onReason,
  onDrop,
  onRestore,
  onOutcome,
}: {
  d: ProjectData;
  id: string;
  onClose: () => void;
  onOpen: (id: string) => void;
  onMove: (to: string) => void;
  onReason: () => void;
  onDrop: () => void;
  onRestore: (to?: string) => void;
  onOutcome: () => void;
}) {
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".dlg-wrap, .c-pop") && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  const p = d.db.ai_projects[id];
  const start = newStart(id);
  if (id === "new" || start || (editing && p))
    return (
      <Shell onClose={onClose} label={p ? `Edit ${p.code}` : "New project"}>
        <div className="dr-head">
          <div className="dr-top">
            <span className="meta">{p ? `${p.code} · editing` : "New"}</span>
            <span style={{ marginLeft: "auto" }} />
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <X />
            </button>
          </div>
          <h2 id="drTitle">{p ? `Edit ${p.title}` : "New project or pitch"}</h2>
        </div>
        <div className="dr-body">
          <ProjectForm
            d={d}
            editing={p ?? null}
            start={start ?? undefined}
            onCancel={() => (p ? setEditing(false) : onClose())}
            onDone={(newId) => {
              setEditing(false);
              onOpen(newId);
            }}
          />
        </div>
      </Shell>
    );
  if (!p) return null;
  return <ProjectView d={d} p={p} onClose={onClose} onMove={onMove} onReason={onReason} onDrop={onDrop} onRestore={onRestore} onOutcome={onOutcome} onEdit={() => setEditing(true)} />;
}

/** "new" opens the empty form; "new:p:<stage>" / "new:x:<pitch stage>" start it in that stage. */
export const newAt = (pitch: boolean, stage: string) => `new:${pitch ? "x" : "p"}:${stage}`;
function newStart(id: string) {
  const m = /^new:([px]):([^]+)$/.exec(id);
  return m ? { pitch: m[1] === "x", stage: m[2] } : null;
}

function Shell({ onClose, label, children }: { onClose: () => void; label: string; children: React.ReactNode }) {
  return (
    <div className="xp-layer">
      <div className="xp-scrim" onClick={onClose} />
      <aside className="xp-drawer" role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </aside>
    </div>
  );
}

type DrawerTab = "history" | "weekly" | "media" | "log";

/** The "Dropped" choice in the stage menu (not a real stage name). */
const DROP = "\u0000drop";

function ProjectView({
  d,
  p,
  onClose,
  onMove,
  onReason,
  onDrop,
  onRestore,
  onOutcome,
  onEdit,
}: {
  d: ProjectData;
  p: AiProject;
  onClose: () => void;
  onMove: (to: string) => void;
  onReason: () => void;
  onDrop: () => void;
  onRestore: (to?: string) => void;
  onOutcome: () => void;
  onEdit: () => void;
}) {
  const { c, db, now } = d;
  const pitch = p.kind === "pitch";
  const done = p.stage === lastStage(c);
  const dropped = isDropped(p);
  // Live and not finished: can still be dropped.
  const canDrop = !dropped && (pitch ? !isPitchOutcome(c, p.pitch_stage) : !done);
  const [tab, setTab] = useState<DrawerTab>(pitch ? "log" : "history");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const cards: Update[] = d.cards.get(p.id) ?? [];
  const h = health(db, c, p, cards, now);
  const e = estimate(c, d.vBoard, p, now);
  const sch = schedule(c, d.vBoard, p, now);
  const list = stageNames(c);
  // The stage track in the panel: a pitch moves through its own stages the same way.
  const track = pitch ? c.pitchStages : list;
  const cur = (pitch ? p.pitch_stage : p.stage) ?? track[0];
  const i = track.indexOf(cur);
  const finished = pitch ? isPitchOutcome(c, cur) : done;
  const moves = movesOf(db, p.id);
  const log = commentsOf(db, p.id);
  const main = mainPackage(c, p);
  const tasks = Object.values(db.tasks).filter((t) => t.ai_project_id === p.id && !t.archived);
  // Tasks with cards in the last 8 weeks that aren't linked to a project yet, for "Link a weekly task".
  const recent = new Set(Object.values(db.updates).filter((u) => u.sprint_number >= d.sprint - 8).map((u) => u.task_id));
  const linkable = Object.values(db.tasks)
    .filter((t) => !t.archived && !t.ai_project_id && recent.has(t.id))
    .sort((a, b) => (db.projects[a.project_id]?.name ?? "").localeCompare(db.projects[b.project_id]?.name ?? "") || a.title.localeCompare(b.title));
  const weekly = [...cards].sort((a, b) => b.sprint_number - a.sprint_number || Date.parse(b.created_at) - Date.parse(a.created_at));
  const blocked = cards.filter(isOpenBlocker);
  const held = cards.filter(isOnHold);
  const pr = price(db, p);

  // Health as a DLS banner: tone, icon, what it means, and what you can do.
  let banner: { tone: "success" | "warning" | "danger" | "neutral" | "info"; title: string; body: React.ReactNode; action?: React.ReactNode };
  if (dropped) {
    const by = p.dropped_by ? db.people[p.dropped_by]?.name.split(" ")[0] : null;
    const after = Math.max(0, Math.round((ms(p.dropped_at) - ms(p.created_at)) / 86_400_000));
    banner = {
      tone: "neutral",
      title: `Dropped from ${droppedFrom(p)}`,
      body: (
        <>
          {p.drop_reason && <span className="drop-chip">{p.drop_reason}</span>} {p.drop_note}
          <span className="meta drop-meta">
            {[by, fmtDay(ms(p.dropped_at), true), `${after} day${after === 1 ? "" : "s"} after it was added`].filter(Boolean).join(" · ")}
          </span>
        </>
      ),
      action: (
        <button type="button" className="action" onClick={() => onRestore()}>
          Restore to {droppedFrom(p)}
        </button>
      ),
    };
  } else if (pitch && isPitchOutcome(c, p.pitch_stage)) {
    // Won or lost: why, who said so and when.
    const won = p.pitch_stage === pitchWon(c);
    const by = p.outcome_by ? db.people[p.outcome_by]?.name.split(" ")[0] : null;
    banner = p.outcome_note || p.outcome_tags?.length
      ? {
          tone: won ? "success" : "danger",
          title: won ? "Won" : "Lost",
          body: (
            <>
              {p.outcome_tags?.map((t) => (
                <span key={t} className="drop-chip">
                  {t}
                </span>
              ))}{" "}
              {p.outcome_note}
              <span className="meta drop-meta">{[by, p.outcome_at ? fmtDay(ms(p.outcome_at), true) : null].filter(Boolean).join(" · ")}</span>
            </>
          ),
          action: (
            <button type="button" className="action" onClick={onOutcome}>
              Edit reason
            </button>
          ),
        }
      : {
          tone: "warning",
          title: `${won ? "Won" : "Lost"}, no reason yet`,
          body: "This was set before reasons were asked for.",
          action: (
            <button type="button" className="action" onClick={onOutcome}>
              Add a reason
            </button>
          ),
        };
  } else if (pitch) banner = { tone: "info", title: `Pitch · ${p.pitch_stage}`, body: `A pitch stays in ${list[0]}, so it counts in pipeline weight and workload until it's deleted (as in the tracker).` };
  else if (done) banner = { tone: "success", title: "Delivered", body: fmtDay(deliveredAt(c, p, moves), true) };
  else if (h.inFirst) banner = { tone: "success", title: "On track", body: `Projects in ${list[0]} are always green.` };
  else if (h.k === "ack")
    banner = {
      tone: "neutral",
      title: "Waiting, with a reason",
      body: p.stuck_note,
      action: (
        <button type="button" className="action" onClick={() => setStuckNote(p, null)}>
          Clear the reason
        </button>
      ),
    };
  else
    banner = {
      tone: h.k === "healthy" ? "success" : h.k === "at-risk" ? "warning" : "danger",
      title: h.label,
      body: (
        <>
          Last activity was <b>{h.last?.what}</b>, {ago(h.last?.at ?? now, now)}. A project this size stays on track for {h.band?.green} day{h.band?.green === 1 ? "" : "s"} without activity, is at risk up to {h.band?.amber}, then stuck.
        </>
      ),
      action:
        h.k === "stuck" ? (
          <button type="button" className="action" onClick={onReason}>
            Not stuck? Add a reason
          </button>
        ) : undefined,
    };
  const BannerIcon = { success: CheckCircle, warning: Warning, danger: WarningOctagon, neutral: NotePencil, info: Info }[banner.tone];

  const media = mediaOf(d, p, cards);
  const tabs = [
    { key: "history" as const, label: "Stage history", n: moves.length },
    { key: "weekly" as const, label: "Weekly cards", n: weekly.length },
    { key: "media" as const, label: "Media & links", n: media.images.length + media.links.length },
    { key: "log" as const, label: "Log", n: log.length },
  ];
  return (
    <Shell onClose={onClose} label={p.title}>
        <div className="dr-head">
          <div className="dr-top">
            <span className="pc-code">
              {p.code}
              {p.old_code ? ` · was ${p.old_code}` : ""}
            </span>
            {pitch && <span className="c-tag c-tag-water">Pitch</span>}
            {p.kind === "gifted" && <span className="c-tag c-tag-purple">Gifted</span>}
            {dropped && <span className="c-tag drop-tag">Dropped</span>}
            <span style={{ marginLeft: "auto" }} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={onEdit}>
              <PencilSimple /> Edit
            </button>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <X />
            </button>
          </div>
          <h2 id="drTitle">{p.title}</h2>
          {(
            <div className="dr-stage">
              <div className="dr-stage-line">
                <span className="label">
                  {pitch ? "Pitch stage" : "Stage"} {dropped ? `· stopped at ${i + 1} of ${track.length}` : `${i + 1} of ${track.length}`}
                </span>
                <b>{dropped ? `Dropped · from ${cur}` : cur}</b>
                {!pitch && !dropped && isGate(c, p.stage) && (
                  <span className="c-badge c-badge-neutral" title="Moving forward needs the lead's approval">
                    Approval
                  </span>
                )}
                {(dropped || !pitch) && <span className="meta">since {fmtDay(ms(dropped ? p.dropped_at : p.stage_entered_at), true)}</span>}
              </div>
              <div className={cx("steps", dropped && "is-dropped")} style={{ gridTemplateColumns: `repeat(${track.length}, minmax(0, 1fr))` }} aria-hidden>
                {track.map((s, j) => (
                  <i key={s} className={j === i ? "now" : j < i && !(pitch && isPitchOutcome(c, s)) ? "past" : ""} title={s} />
                ))}
              </div>
              <div className="dr-stage-acts">
                {dropped ? (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => onRestore()}>
                    <ArrowCounterClockwise /> Restore to {cur}
                  </button>
                ) : (
                  !finished && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => onMove(track[i + 1])}>
                      Move to {track[i + 1]} <ArrowRight />
                    </button>
                  )
                )}
                <Select
                  size="sm"
                  label="Move to another stage"
                  placeholder={dropped ? "Restore to another stage…" : "Move to another stage…"}
                  value=""
                  onChange={(v) => (v === DROP ? onDrop() : v && (dropped ? onRestore(v) : onMove(v)))}
                  options={[
                    ...track
                      .filter((s) => dropped || s !== cur)
                      .map((s) => ({ value: s, label: s, hint: pitch ? (isPitchOutcome(c, s) ? "Outcome" : undefined) : isGate(c, s) ? "Approval" : undefined })),
                    ...(canDrop ? [{ value: DROP, label: "Dropped", hint: "Needs a reason" }] : []),
                  ]}
                  style={{ width: 220 }}
                />
              </div>
            </div>
          )}
        </div>
        <div className="dr-body">
          <div className={`c-banner c-banner-${banner.tone}`} role="status">
            <BannerIcon className="icon" weight="fill" />
            <div className="body">
              <p className="message">
                <b>{banner.title}.</b> {banner.body}
              </p>
              {banner.action && <div className="actions">{banner.action}</div>}
            </div>
          </div>
          {blocked.length > 0 && (
            <div className="c-banner c-banner-danger">
              <Prohibit className="icon" weight="fill" />
              <div className="body">
                <p className="message">
                  <b>Blocked on the weekly board.</b>
                </p>
                {blocked.map((u) => (
                  <p key={u.id} className="message">
                    {u.text} <span className="meta">({db.people[u.person_id]?.name.split(" ")[0]})</span>
                  </p>
                ))}
              </div>
            </div>
          )}
          {held.length > 0 && (
            <div className="c-banner c-banner-neutral">
              <PauseCircle className="icon" weight="fill" />
              <div className="body">
                <p className="message">
                  <b>On hold on the weekly board.</b>
                </p>
                {held.map((u) => (
                  <p key={u.id} className="message">
                    {u.text} <span className="meta">({db.people[u.person_id]?.name.split(" ")[0]} · {u.hold_reason || "Other"})</span>
                  </p>
                ))}
              </div>
            </div>
          )}
          {!pitch && (
            <div className="c-stats dr-kpis">
              <div className="c-stat c-stat-secondary">
                <span className="c-stat-label">Due</span>
                <span className="c-stat-value">{p.due_date ? fmtDay(dayStart(p.due_date), true) : "—"}</span>
              </div>
              <div className="c-stat c-stat-secondary">
                <span className="c-stat-label">Est. finish</span>
                <span className="c-stat-value">{e ? fmtDay(e, true) : "—"}</span>
                {sch !== "none" && <span className={cx("c-badge", sch === "on-track" ? "c-badge-success" : sch === "tight" ? "c-badge-warning" : "c-badge-error")}>{SCHEDULE_LABEL[sch]}</span>}
              </div>
              <div className="c-stat c-stat-secondary">
                <span className="c-stat-label">Weight</span>
                <span className="c-stat-value">
                  <WeightPill n={weight(c, p)} />
                </span>
              </div>
            </div>
          )}
          <dl className="dr-facts">
            <div>
              <dt>Packages</dt>
              <dd>
                {main && <span className="c-tag c-tag-water" title="Main package">{main}</span>}
                {p.packages
                  .filter((n) => n !== main)
                  .map((a) => (
                    <span key={a} className="c-tag">
                      {a}
                    </span>
                  ))}
              </dd>
            </div>
            <div>
              <dt>{pitch ? "Involved" : "Assignee"}</dt>
              <dd>
                {assignees(db, p).map((w) => (
                  <span key={w.key} className="dr-person">
                    <WhoAvatar who={w} /> {w.name.split(" ")[0]}
                  </span>
                ))}
              </dd>
            </div>
            {d.seeMoney && (
              <div>
                <dt>Cost · price</dt>
                <dd>
                  <span>{rm(cost(d.money, p))}</span>
                  {p.kind === "project" ? (
                    <>
                      <span className="price-edit">
                        RM <NumberField value={pr.suggested ? null : pr.value} placeholder={String(pr.value)} allowBlank min={0} label="Selling price (RM)" width={110} onSave={(v) => setPrice(p, v)} />
                      </span>
                      {pr.suggested && <span className="meta">suggested</span>}
                    </>
                  ) : (
                    <span className="meta">not sold</span>
                  )}
                </dd>
              </div>
            )}
            {p.brief_link && (
              <div>
                <dt>Brief</dt>
                <dd>
                  <a className="dr-link" href={/^https?:\/\//.test(p.brief_link) ? p.brief_link : `https://${p.brief_link}`} target="_blank" rel="noreferrer">
                    Open brief <ArrowSquareOut />
                  </a>
                </dd>
              </div>
            )}
            <div>
              <dt>Weekly tasks</dt>
              <dd>
                {tasks.map((t) => (
                  <span key={t.id} className="c-chip-input">
                    {t.title}
                    <button type="button" className="c-chip-remove" aria-label={`Unlink ${t.title}`} title="Unlink" onClick={() => linkTask(t.id, null)}>
                      <X />
                    </button>
                  </span>
                ))}
                {linkable.length > 0 ? (
                  <Select
                    size="sm"
                    searchable
                    searchPlaceholder="Search weekly tasks"
                    label="Link a weekly task"
                    placeholder="+ Link a weekly task"
                    value=""
                    onChange={(v) => v && linkTask(v, p.id)}
                    options={linkable.map((t) => ({ value: t.id, label: t.title, group: db.projects[t.project_id]?.short_name || db.projects[t.project_id]?.name || "Other" }))}
                    style={{ width: 220 }}
                  />
                ) : (
                  !tasks.length && <span className="meta">None linked.</span>
                )}
              </dd>
            </div>
          </dl>
          <div>
            <div className="c-tabs" role="tablist">
              {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" className={cx("c-tab", tab === t.key && "active")} aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
                  {t.label}
                  {t.n > 0 && <span className="count">{t.n}</span>}
                </button>
              ))}
            </div>
            <div style={{ display: "grid", gap: 10, paddingTop: 12 }}>
              {tab === "history" &&
                (moves.length || dropped ? (
                  <div className="hist">
                    {dropped && (
                      <div>
                        <span>
                          <b>Dropped from {droppedFrom(p)}</b>
                          <br />
                          <span className="meta">
                            {[p.drop_reason, p.dropped_by ? db.people[p.dropped_by]?.name.split(" ")[0] : null].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <span className="meta">{fmtDay(ms(p.dropped_at), true)}</span>
                      </div>
                    )}
                    {[...moves].reverse().map((m) => (
                      <div key={m.id}>
                        <span>
                          <b>
                            {m.from_stage} → {m.to_stage}
                          </b>
                          <br />
                          <span className="meta">
                            Taken by {names(takenBy(db, m)) || "—"}
                            {m.lead_approved ? " · Lead approved at checkpoint" : ""}
                          </span>
                        </span>
                        <span className="meta">{fmtDay(ms(m.moved_at), true)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="empty">No stage history yet.</p>
                ))}
              {tab === "weekly" &&
                (weekly.length ? (
                  weekly.map((u) => (
                    <div key={u.id} className="wkc">
                      <WhoAvatar who={{ key: u.person_id, name: db.people[u.person_id]?.name ?? "?", person: db.people[u.person_id] ?? null }} />
                      <div className="body">
                        <div className="who">
                          {db.people[u.person_id]?.name.split(" ")[0]}
                          <span className={cx("col-tag", COL_OF[u.type])}>{u.type === "blocker" ? (u.on_hold ? "On hold" : "Blocked") : COL_META[COL_OF[u.type]].label}</span>
                          <span>{db.tasks[u.task_id]?.title}</span>
                          <span className="meta">{weekLabel(u.sprint_number)}</span>
                        </div>
                        <div className="txt">{u.text}</div>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="empty">No weekly cards. Link a weekly task to this project and its cards show here.</p>
                ))}
              {tab === "media" && <Media media={media} />}
              {tab === "log" && <Log d={d} p={p} log={log} />}
            </div>
          </div>
          {d.manage && (
            <div style={{ borderTop: "1px solid var(--line-soft)", paddingTop: 12 }}>
              {confirmDelete ? (
                <div className="toolbar" role="alertdialog" aria-label="Delete this project?">
                  <span className="meta grow">Delete {p.code} with its stage history and log? This can&apos;t be undone.</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      deleteProject(p);
                      onClose();
                      showToast(`Deleted ${p.code}`);
                    }}
                  >
                    Delete
                  </button>
                </div>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(true)}>
                  <Trash /> Delete project
                </button>
              )}
            </div>
          )}
        </div>
    </Shell>
  );
}

// Media & links --------------------------------------------------------------

const URL_RE = /https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g;

type MediaImage = { src: string; who: string; when: number; where: string };
type MediaLink = { url: string; who: string; when: number; where: string };

/**
 * Everything attached to the project, gathered where it was posted: pictures and
 * links on its linked weekly cards, on its log, and the brief link. Nothing is
 * copied: delete the card or comment and it leaves here too.
 */
function mediaOf(d: ProjectData, p: AiProject, cards: Update[]) {
  const { db } = d;
  const first = (id: string | null | undefined) => (id ? db.people[id]?.name.split(" ")[0] : undefined) ?? "Someone";
  const images: MediaImage[] = [];
  const links: MediaLink[] = [];
  const seen = new Set<string>();
  const addLinks = (text: string, who: string, when: number, where: string) => {
    for (const url of text.match(URL_RE) ?? []) {
      if (seen.has(url)) continue;
      seen.add(url);
      links.push({ url, who, when, where });
    }
  };
  if (p.brief_link) addLinks(/^https?:\/\//.test(p.brief_link) ? p.brief_link : `https://${p.brief_link}`, "Brief", ms(p.created_at), "Brief link");
  for (const u of cards) {
    const where = `${db.tasks[u.task_id]?.title ?? "Weekly card"} · ${weekLabel(u.sprint_number)}`;
    for (const src of u.images ?? []) images.push({ src, who: first(u.person_id), when: ms(u.created_at), where });
    addLinks(u.text ?? "", first(u.person_id), ms(u.created_at), where);
  }
  for (const cm of commentsOf(db, p.id)) {
    const who = cm.person_id ? first(cm.person_id) : (cm.author_name ?? "Someone");
    for (const src of cm.images ?? []) images.push({ src, who, when: ms(cm.created_at), where: "Log" });
    addLinks(cm.text, who, ms(cm.created_at), "Log");
  }
  images.sort((a, b) => b.when - a.when);
  links.sort((a, b) => b.when - a.when);
  return { images, links };
}

function Media({ media }: { media: ReturnType<typeof mediaOf> }) {
  if (!media.images.length && !media.links.length)
    return <p className="empty">No pictures or links yet. Anything added to a linked weekly card or to the Log collects here.</p>;
  const all = media.images.map((m) => m.src);
  return (
    <>
      {media.images.length > 0 && (
        <section className="media-sec">
          <p className="label">
            <ImageSquare /> Pictures · {media.images.length}
          </p>
          <div className="media-grid">
            {media.images.map((m, i) => (
              <button key={i} type="button" className="media-tile" title={`${m.who} · ${m.where} · ${fmtDay(m.when)}`} onClick={() => openViewer(all, i)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.src} alt={`Picture from ${m.who}, ${m.where}`} />
              </button>
            ))}
          </div>
        </section>
      )}
      {media.links.length > 0 && (
        <section className="media-sec">
          <p className="label">
            <LinkSimple /> Links · {media.links.length}
          </p>
          {media.links.map((l) => {
            let host = l.url;
            try {
              const u = new URL(l.url);
              host = u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname.slice(0, 32) + (u.pathname.length > 32 ? "…" : "") : "");
            } catch {}
            return (
              <a key={l.url} className="media-link" href={l.url} target="_blank" rel="noopener noreferrer">
                <span className="media-ico">
                  <LinkSimple />
                </span>
                <span style={{ minWidth: 0 }}>
                  <b>{host}</b>
                  <span className="meta">
                    {l.who} · {l.where} · {fmtDay(l.when, true)}
                  </span>
                </span>
                <ArrowSquareOut className="media-out" />
              </a>
            );
          })}
        </section>
      )}
      <p className="meta">Collected from linked weekly cards, the Log and the brief link. To add one, post it in the Log.</p>
    </>
  );
}

// Log ------------------------------------------------------------------------

function Log({ d, p, log }: { d: ProjectData; p: AiProject; log: AiComment[] }) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const imgs = useImages(images, setImages);
  return (
    <>
      {log.length ? log.map((cm) => <Comment key={cm.id} d={d} cm={cm} />) : <p className="empty">No log entries yet.</p>}
      <form
        className="cmt-new"
        {...imgs.bind}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!text.trim() && !images.length) return;
          addComment(p, text, images);
          setText("");
          setImages([]);
          showToast("Comment added. It counts as activity.");
        }}
      >
        <textarea
          className="field"
          aria-label="Comment"
          rows={3}
          placeholder={`Write a comment as ${d.me?.name.split(" ")[0] ?? "you"}. Paste or drop pictures here.`}
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) (ev.currentTarget.form as HTMLFormElement).requestSubmit();
          }}
        />
        <ImageRow images={images} onChange={setImages} imgs={imgs} />
        <div className="cmt-acts">
          <span className="meta">⌘ Enter to send</span>
          <button className="btn btn-primary btn-sm" type="submit" disabled={!text.trim() && !images.length}>
            Send
          </button>
        </div>
      </form>
    </>
  );
}

function Comment({ d, cm }: { d: ProjectData; cm: AiComment }) {
  const { db, now, me } = d;
  const who = cm.person_id ? db.people[cm.person_id] : null;
  const name = who?.name ?? cm.author_name ?? "Someone";
  const mine = !!me && cm.person_id === me.id;
  const canDelete = mine || d.manage;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(cm.text);
  const pictures = cm.images ?? [];
  const imgs = useImages(pictures, (next) => editComment(cm, { images: next }));
  const edited = Date.parse(cm.updated_at) - Date.parse(cm.created_at) > 60_000;
  const save = () => {
    if (text.trim() !== cm.text) editComment(cm, { text: text.trim() });
    setEditing(false);
  };
  return (
    <div className="cmt" {...(editing ? imgs.bind : {})}>
      <div className="cmt-head">
        <WhoAvatar who={{ key: cm.id, name, person: who }} />
        <b>{name.split(" ")[0]}</b>
        <span className="meta" title={fmtDay(ms(cm.created_at), true)}>
          {ago(ms(cm.created_at), now)}
          {edited ? " · edited" : ""}
        </span>
        {!editing && (
          <span className="cmt-tools">
            {mine && (
              <button type="button" className="icon-btn sm" aria-label="Edit comment" title="Edit" onClick={() => {
                  setText(cm.text);
                  setEditing(true);
                }}>
                <PencilSimple />
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="icon-btn sm"
                aria-label="Delete comment"
                title="Delete"
                onClick={() => {
                  const undo = deleteComment(cm);
                  showToast("Comment deleted", undo);
                }}
              >
                <Trash />
              </button>
            )}
          </span>
        )}
      </div>
      {editing ? (
        <div className="cmt-edit">
          <textarea
            className="field"
            rows={3}
            aria-label="Edit comment"
            autoFocus
            value={text}
            onChange={(ev) => setText(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Escape") {
                ev.preventDefault();
                setEditing(false);
              }
              if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) save();
            }}
          />
          <ImageRow images={pictures} onChange={(next) => editComment(cm, { images: next })} imgs={imgs} />
          <div className="cmt-acts">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={save}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <>
          {cm.text && (
            <div className="cmt-text">
              <RichText text={cm.text} />
            </div>
          )}
          <ImageStrip images={pictures} />
        </>
      )}
    </div>
  );
}
