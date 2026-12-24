import { useContext, useEffect, useId, useRef, useState } from "react";
import { operation, type TaskInfo } from "./api.ts";
import { Live } from "./facts.ts";
import { paneGeneration } from "./pane.ts";
import { session } from "./identity.ts";
import { go, paths } from "./route.ts";

// The title is a host operation. Only creation writes a brief; never overwrite an existing task.md.
export function TaskEditor({ task, compact = false }: { task?: TaskInfo; compact?: boolean }) {
  const live = useContext(Live);
  const [open, setOpen] = useState(false);
  if (session()?.person.role !== "owner") return null;
  const label = task ? "Rename task" : "New task";
  return (
    <>
      <button
        type="button"
        className={compact ? "task-edit" : "btn small"}
        disabled={!live}
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <svg
          viewBox="0 0 16 16"
          width="15"
          height="15"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {task ? (
            <path d="M2 14l.8-3.6L11.6 1.6a1 1 0 0 1 1.4 0L14.4 3a1 1 0 0 1 0 1.4l-8.8 8.8L2 14zM10 3.2 12.8 6" />
          ) : (
            <path d="M8 2v12M2 8h12" />
          )}
        </svg>
        {!compact && label}
      </button>
      {open && <TaskEditorDialog task={task} close={() => setOpen(false)} />}
    </>
  );
}

function validTitle(title: string, original: string | undefined, current: string | undefined) {
  return original === current && title.trim() !== "" && title.trim() !== current;
}

function renameConflict(original: string | undefined, current: string | undefined, saving: boolean) {
  return !saving && original !== current;
}

function TaskEditorDialog({ task, close }: { task: TaskInfo | undefined; close: () => void }) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const current = task?.title;
  const [original] = useState(current);
  const [title, setTitle] = useState(original ?? "");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => dialog.current?.showModal(), []);
  const disabled = !live || saving || !validTitle(title, original, current);
  function finish(id: unknown, submittedFrom: string, generation: number) {
    if (!dialog.current?.open) return;
    // Native close() would restore focus inside a pane the writer has left.
    if (!document.hasFocus() || generation !== paneGeneration()) return close();
    dialog.current.close();
    // A different Tasks tab may now occupy this same pane.
    if (!task && typeof id === "number" && location.href === submittedFrom) go(paths.task(id));
  }
  async function save() {
    if (disabled) return;
    const submittedFrom = location.href;
    const generation = paneGeneration();
    setSaving(true);
    setError("");
    try {
      const result = task
        ? await operation("task", { id: task.id, action: "rename", title: title.trim() })
        : await operation("task_create", { title: title.trim(), body });
      if (!result) return setError("Task not saved.");
      finish(result.id, submittedFrom, generation);
    } catch (error) {
      setError(String(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <dialog
      className="task-editor"
      ref={dialog}
      aria-labelledby={heading}
      onCancel={(event) => {
        if (saving) event.preventDefault();
      }}
      onClose={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <h2 id={heading}>{task ? `Rename task #${task.id}` : "New task"}</h2>
        <label>
          Title
          <input
            type="text"
            autoFocus
            required
            readOnly={saving}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        {!task && (
          <label>
            Brief (optional)
            <textarea rows={5} readOnly={saving} value={body} onChange={(event) => setBody(event.target.value)} />
          </label>
        )}
        {renameConflict(original, current, saving) && (
          <p role="alert">The title changed to “{current}”. Reopen to rename it.</p>
        )}
        {error && (
          <p role="alert" className="fail-fact">
            {error}
          </p>
        )}
        <div className="row">
          <button type="button" className="btn" disabled={saving} onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="btn primary" disabled={disabled} aria-busy={saving}>
            {task ? "Rename" : "Create draft"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
