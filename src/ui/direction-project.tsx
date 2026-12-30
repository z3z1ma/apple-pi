import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DirectionRead, DirectionShare } from "../core/tool-results.d.ts";
import { parseDirectionRef } from "../core/direction-path.ts";
import { localOwner } from "./identity.ts";
import { shareDirection } from "./direction-api.ts";
import { projectLabel } from "./direction-labels.ts";
import "./direction-project.css";

export function FileWarnings({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null;
  return (
    <details className="dir-warnings">
      <summary>Project file warnings · {warnings.length}</summary>
      {warnings.map((warning, i) => (
        <p key={i}>{warning}</p>
      ))}
    </details>
  );
}

type Props = { reading: DirectionRead; disabled: boolean; done: (ref: string) => void; retry: () => void };
function fileState({ edition: e, head }: DirectionRead) {
  if (e.scope === "workspace") return "Workspace only · not shared with a project";
  if (e.ref !== head) return e.origin ? "From file" : null;
  if (e.project?.status === "conflict") return "File conflict · local version retained";
  if (e.project?.status === "missing") return "File missing from this checkout";
  return projectLabel(e);
}
function FileLabel({ reading }: { reading: DirectionRead }) {
  const e = reading.edition;
  const label = fileState(reading);
  const path = e.project?.path ?? e.origin;
  const attention = e.project?.status === "conflict" || e.project?.status === "missing";
  return (
    <span className={attention ? "dir-changed" : "dir-muted"}>
      {label}
      {path && (
        <>
          {" "}
          · <code dir="ltr">{path}</code>
        </>
      )}
    </span>
  );
}
function shareable({ edition: e, head }: DirectionRead) {
  return localOwner() && e.ref === head && e.scope !== "workspace" && parseDirectionRef(e.ref)?.lane !== "proposal";
}
export function ProjectFile(props: Props) {
  const [open, show] = useState(false);
  const conflict = props.reading.edition.project?.status === "conflict";
  if (!fileState(props.reading)) return null;
  return (
    <div className="dir-controls dir-locality">
      <FileLabel reading={props.reading} />
      {shareable(props.reading) && (
        <button className="link" aria-haspopup="dialog" disabled={props.disabled} onClick={() => show(true)}>
          {conflict ? "Resolve conflict…" : "Review Markdown…"}
        </button>
      )}
      {open && <ReviewFile {...props} close={() => show(false)} />}
    </div>
  );
}

type Choice = "local" | "project";
function Markdown({ preview: p, choice }: { preview: DirectionShare; choice: Choice | undefined }) {
  const importing = choice === "project";
  return (
    <>
      {importing ? (
        <div>This entry from the file will replace the local revision in Direction. The file won’t change.</div>
      ) : (
        <div>
          This writes to the checkout without committing or pushing. Workspace references stay local
          {p.omitted > 0 && ` (${p.omitted} omitted)`}. Check the text for private details.
        </div>
      )}
      {!importing && p.before !== null && p.before !== p.after && (
        <details>
          <summary>Current file</summary>
          <pre>{p.before}</pre>
        </details>
      )}
      <strong>{importing ? "Source file" : "Markdown to write"}</strong>
      <pre>{importing ? p.before : p.after}</pre>
    </>
  );
}
function usePreview(ref: string) {
  const [request, load] = useState<{ choice?: Choice }>({});
  const { choice } = request;
  const [loaded, set] = useState<{ preview: DirectionShare; request: typeof request }>();
  const [issue, fail] = useState("");

  useEffect(() => {
    let active = true;
    void shareDirection(ref, choice).then(
      (p) => {
        if (active) set({ preview: p, request });
      },
      (error: Error) => {
        if (active) fail(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [ref, request]);
  const preview = loaded?.preview;
  const ready = loaded?.request === request && !!preview?.expected && (!preview.conflicts.length || !!choice);
  function choose(next: Choice) {
    if (next !== choice) load({ choice: next });
  }
  return { choice, choose, preview, issue, fail, ready };
}
function Preview({ state, busy }: { state: ReturnType<typeof usePreview>; busy: boolean }) {
  const { choice, choose, preview, issue, ready } = state;
  if (issue) return <div role="alert">{issue}</div>;
  if (!preview) return <div role="status">Loading preview…</div>;
  return (
    <>
      <p dir="ltr">{preview.path}</p>
      {!!preview.conflicts.length && (
        <>
          <div>
            <strong>Conflicting fields:</strong> {preview.conflicts.join(", ")}
          </div>
          <div className="dir-controls">
            {(["local", "project"] as const).map((key) => (
              <button
                key={key}
                aria-pressed={choice === key}
                className="btn"
                disabled={busy}
                onClick={() => choose(key)}
              >
                {key === "local" ? "Keep local" : "Use file"}
              </button>
            ))}
          </div>
        </>
      )}
      {ready ? (
        <Markdown preview={preview} choice={choice} />
      ) : (
        <div role="status">{choice ? "Loading preview…" : "Choose a version to preview the result."}</div>
      )}
    </>
  );
}
function ReviewFile({ reading, disabled, done, retry, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ref = reading.edition.ref;
  const state = usePreview(ref);
  const { choice, preview, ready, fail, issue } = state;
  const [busy, saving] = useState(false);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  const locked = busy || disabled || !ready;
  async function apply() {
    if (locked || !preview) return;
    saving(true);
    try {
      const result = await shareDirection(ref, choice, preview.expected);
      if (!result.applied || !result.ref) throw Error(result.text);
      dialog.current?.close();
      done(result.ref);
    } catch (error) {
      fail(`Update not confirmed. ${error instanceof Error ? error.message : ""} Check the file before trying again.`);
    } finally {
      saving(false);
    }
  }
  const applyLabel = choice === "project" ? "Import file" : "Write file";
  return (
    <dialog
      className="confirm dir-dialog dir-file"
      aria-label="Review project Markdown"
      ref={dialog}
      onKeyDown={(ev) => ev.stopPropagation()}
      onCancel={(ev) => {
        if (busy) ev.preventDefault();
      }}
      onClose={() => {
        close();
        if (issue) retry();
      }}
    >
      <div className="form">
        <h2>Project Markdown · r{reading.edition.revision}</h2>
        <div className="dir-preview" tabIndex={0}>
          <Preview state={state} busy={busy} />
          {disabled && <div role="status">Refresh the record before applying changes.</div>}
        </div>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => dialog.current!.close()}>
            {issue ? "Close and refresh" : "Cancel"}
          </button>
          {!issue && (
            <button className="btn primary" disabled={locked} onClick={() => void apply()}>
              {busy ? "Applying…" : applyLabel}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
