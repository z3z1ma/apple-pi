import { useContext, useEffect, useId, useRef, useState } from "react";
import { operation, type TaskInfo } from "./api.ts";
import { Live } from "./facts.ts";
import { RefChip } from "./words.tsx";

const references = (task: TaskInfo): string[] => JSON.parse(task.blocked_refs ?? "[]");

export function BlockerDetails({ task, edit }: { task: TaskInfo; edit?: () => void }) {
  const live = useContext(Live);
  return (
    <div className="task-blocker" aria-label="Current blocker">
      <p>{task.blocked_reason}</p>

      {references(task).map((ref, i) => (
        <RefChip key={i} value={ref} />
      ))}
      {edit && (
        <button type="button" className="link" disabled={!live} onClick={edit}>
          Edit blocker
        </button>
      )}
    </div>
  );
}

export function BlockTaskDialog({ task, close }: { task: TaskInfo; close: () => void }) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [reason, setReason] = useState(task.blocked_reason ?? "");
  const [refs, setRefs] = useState(() => references(task).join("\n"));
  const [busy, setBusy] = useState(false);
  useEffect(() => dialog.current?.showModal(), []);
  const dismiss = () => {
    if (document.hasFocus()) dialog.current?.close();
    close();
  };
  return (
    <dialog
      className="task-block-dialog"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      aria-labelledby={title}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        className="form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!reason.trim() || busy || !live) return;
          setBusy(true);
          const links = refs
            .split("\n")
            .map((ref) => ref.trim())
            .filter(Boolean);
          try {
            if (await operation("task", { id: task.id, action: "block", reason: reason.trim(), refs: links }))
              dismiss();
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 id={title}>
          {task.status === "blocked" ? "Edit blocker" : "Block task"} #{task.id} · {task.title}
        </h2>
        <label>
          Blocker reason
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} required rows={3} autoFocus />
        </label>
        <label>
          References (optional, one per line)
          <textarea value={refs} onChange={(e) => setRefs(e.target.value)} rows={3} placeholder="task:12" />
        </label>
        <div className="row">
          <button type="button" className="btn" onClick={dismiss}>
            Cancel
          </button>
          <button className="btn primary" disabled={!live || busy || !reason.trim()}>
            {task.status === "blocked" ? "Save blocker" : "Block task"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
