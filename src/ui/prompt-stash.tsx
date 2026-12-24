import { useMemo, useRef, useState, useLayoutEffect } from "react";
import type { Parked } from "./drafts.ts";
import { recipientLabel } from "./identity.ts";

export function draftTarget({ to, task, broadcast }: Parked["delivery"], fresh: Parked["message"]["fresh"]) {
  return (
    [
      ...to.map(recipientLabel),
      ...(task === null ? [] : [`#${task} ${broadcast ? "broadcast" : "record"}`]),
      ...(fresh
        ? [
            `New agent${fresh.name ? ` · ${fresh.name}` : ""}${fresh.additionalModels?.length ? ` + ${fresh.additionalModels.length}` : ""}`,
          ]
        : []),
    ].join(" + ") || "Unaddressed"
  );
}
function origin(record: Parked) {
  if (record.context === "launch:new") return "New agent";
  return record.context
    .replace(/^agent:/, "")
    .replace(/^task:/, "Task #")
    .replace(/^codebase:/, "Code · ");
}
function savedAt(time: number) {
  return new Date(time).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
function contents({ message: m }: Parked) {
  return [
    ...m.refs,
    ...m.attachments.map((f) => f.name),
    ...(m.fresh
      ? [m.fresh.cwd, m.fresh.model, m.fresh.effort, ...(m.fresh.additionalModels ?? [])].filter(Boolean)
      : []),
  ];
}

function parkedInfo(r: Parked) {
  const m = r.message;
  return [
    m.refs.length && `${m.refs.length} ref${m.refs.length === 1 ? "" : "s"}`,
    m.attachments.length && `${m.attachments.length} file${m.attachments.length === 1 ? "" : "s"}`,
    r.savedAt && savedAt(r.savedAt),
  ]
    .filter(Boolean)
    .join(" · ");
}

function ParkedSummary({
  record,
  target,
  open,
  toggle,
}: {
  record: Parked;
  target: string;
  open: boolean;
  toggle: () => void;
}) {
  // The launch editor keeps the stash mounted even when collapsed.
  const info = useMemo(() => parkedInfo(record), [record]);
  return (
    <button
      className="parked-summary"
      type="button"
      aria-expanded={open}
      onClick={() => {
        if (open && window.getSelection()?.toString()) return;
        toggle();
      }}
    >
      <span className="parked-delivery">{target}</span>
      <span className="parked-preview">{record.message.text || contents(record).join(" · ") || "Agent setup"}</span>
      {info && <span className="parked-meta">{info}</span>}
    </button>
  );
}

export function PromptStash({
  records,
  here,
  anchor,
  blocked,
  protectSetup,
  close,
  remove,
  restore,
}: {
  records: Parked[];
  here: string;
  anchor: boolean;
  blocked: boolean;
  protectSetup: boolean;
  close: (() => void) | null;
  remove: (id: string) => void;
  restore: (r: Parked, here: boolean) => void;
}) {
  const [query, search] = useState("");
  const [opened, expand] = useState("");
  const [discard, confirm] = useState("");
  const dismiss = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const filter = query.trim().toLowerCase();
  const rows = records.filter(
    (r) =>
      !filter ||
      [origin(r), draftTarget(r.delivery, r.message.fresh), r.message.text, ...contents(r)].some((x) =>
        x.toLowerCase().includes(filter),
      ),
  );
  function escape(stash: HTMLElement) {
    if (discard) confirm("");
    else if (opened) expand("");
    else if (query) search("");
    else if (close) close();
    else stash.querySelector("input")?.blur();
  }
  function restoreActions(r: Parked, target: string) {
    const keepSetup = anchor || protectSetup;
    return (
      <div className="parked-actions">
        {!keepSetup && (
          <button
            type="button"
            className="btn small"
            disabled={blocked}
            title={`Restore draft with original destination: ${target}`}
            onClick={() => restore(r, false)}
          >
            {target === here ? "Restore" : "Keep destination"}
          </button>
        )}
        {(keepSetup || target !== here || r.message.fresh || here.startsWith("New agent")) && (
          <button
            type="button"
            className="link"
            disabled={blocked}
            title="Keep words, files and references. Replace original recipients and setup."
            onClick={() => restore(r, true)}
          >
            {here === "Unaddressed" ? "Use without recipients" : `Use for ${here}`}
          </button>
        )}
      </div>
    );
  }
  const dock = Boolean(close);
  useLayoutEffect(() => {
    if (dock) (field.current ?? dismiss.current)?.focus({ preventScroll: true });
  }, [dock]);
  return (
    <section
      className="prompt-stash"
      aria-label="Prompt stash"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && e.target === field.current) {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.querySelector<HTMLButtonElement>(".parked-summary")?.focus();
        }
        if (e.key !== "Escape") return;
        e.stopPropagation();
        e.preventDefault();
        escape(e.currentTarget);
      }}
    >
      <header className="stash-head">
        <h2>Prompt stash</h2>
        <span className="count" aria-live="polite">
          {filter ? `${rows.length} / ` : ""}
          {records.length}
        </span>
        <span className="stash-scope">This tab</span>
        {close && (
          <button ref={dismiss} type="button" className="link" aria-label="Close stash" onClick={close}>
            ×
          </button>
        )}
      </header>
      {(records.length > 0 || query) && (
        <input
          ref={field}
          type="search"
          placeholder="Find words, files or recipients"
          aria-label="Search parked prompts"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            expand("");
            confirm("");
          }}
        />
      )}
      {records.length === 0 ? (
        <p className="empty">Park a draft with ⌘ / Ctrl + S to pick it up here.</p>
      ) : (
        <>
          {blocked ? (
            <p>Park the current draft before restoring another.</p>
          ) : anchor ? (
            <p>Anchored to {here}. Unanchor to restore other recipients.</p>
          ) : protectSetup ? (
            <p>Use this setup or park it first to restore a different one.</p>
          ) : null}
          {!rows.length && <p className="empty">No matching prompts</p>}
          <div className="stash-list">
            {rows.map((r) => {
              const { message: m, id } = r;
              const target = draftTarget(r.delivery, m.fresh);
              const open = opened === id;
              return (
                <article className="parked-prompt" key={id}>
                  <div className="parked-content">
                    <ParkedSummary
                      record={r}
                      target={target}
                      open={open}
                      toggle={() => {
                        expand(open ? "" : id);
                        confirm("");
                      }}
                    />
                    {open && (
                      <div className="parked-detail">
                        <span>Parked in {origin(r)}</span>
                        {contents(r).map((x, i) => (
                          <span key={i}>{x}</span>
                        ))}
                        {discard === id ? (
                          <div className="parked-actions">
                            <button type="button" className="link" onClick={() => confirm("")}>
                              Keep
                            </button>
                            <button
                              type="button"
                              className="link stash-delete"
                              onClick={() => {
                                remove(id);
                                expand("");
                                confirm("");
                                field.current?.focus();
                              }}
                            >
                              Delete draft
                            </button>
                          </div>
                        ) : (
                          <button type="button" className="link" onClick={() => confirm(id)}>
                            Discard…
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {restoreActions(r, target)}
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
