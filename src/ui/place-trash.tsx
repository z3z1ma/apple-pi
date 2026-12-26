// Confirm the captured revision, never the row that happens to occupy its position now.
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { deleteInstrument, deletedInstruments, restoreInstrument, type HostState } from "./api.ts";
import { viewTitle } from "./marks.tsx";
import { fullTime, Live } from "./time.tsx";
import { short } from "./views/file-facts.ts";

type Place = HostState["views"][number];
type Deleted = Awaited<ReturnType<typeof deletedInstruments>>[number];

function useRestore() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function restore(id: string, done: () => void) {
    setError("");
    setBusy(true);
    try {
      await restoreInstrument(id);
      done();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, restore };
}

function deletionBlock(live: boolean, current: boolean, removed: boolean, saving: boolean) {
  if (!live) return "Disconnected.";
  return !current && !removed && !saving ? "This file changed or disappeared. Check the library before deleting." : "";
}

function useDeletion({ view, current, close }: { view: Place; current: boolean; close: () => void }) {
  const live = useContext(Live);
  const [removed, setRemoved] = useState<string>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const undo = useRestore();
  const busy = saving || undo.busy;
  const blocked = deletionBlock(live, current, !!removed, saving);
  async function remove() {
    setSaving(true);
    setError("");
    try {
      const result = await deleteInstrument(view);
      setRemoved(result.undo);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return {
    busy,
    removed,
    issue: undo.error || error || blocked,
    canRemove: !blocked && !busy,
    canRestore: !busy && live,
    remove,
    restore: () => removed && undo.restore(removed, close),
  };
}

export function DeleteInstrument(props: Parameters<typeof useDeletion>[0] & { row: HTMLElement }) {
  const { view, close } = props;
  const { busy, removed, issue, canRemove, canRestore, remove, restore } = useDeletion(props);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const details = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const list = props.row.closest("[data-view-list]");
    const next = props.row.nextElementSibling ?? props.row.previousElementSibling;
    modal.showModal();
    return () => {
      modal.close();
      // A live deletion may have removed the opener. Keep keyboard focus in this list.
      const row = props.row.isConnected ? props.row : next;
      const target =
        row?.querySelector<HTMLElement>(".place-actions") ??
        list?.querySelector<HTMLElement>(".places-footer button, .place");
      target?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      className="confirm place-delete"
      ref={dialog}
      aria-labelledby={title}
      aria-describedby={details}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="form">
        <h2 id={title} role="status">
          {removed ? "Instrument deleted" : "Delete instrument?"}
        </h2>
        <div id={details} className="place-delete-details">
          <strong>
            <bdi>{view.path.split("/").at(-1)}</bdi>
          </strong>{" "}
          · <bdi>{view.agent}</bdi> · {short(view.revision)}
          <code>
            <bdi>{view.path}</bdi>
          </code>
          {removed
            ? "Restore it later from Instruments → Deleted."
            : "This moves the file to Deleted for everyone and clears automatic opening. Restoring won’t restore trust."}
          {issue && (
            <div className="fail-fact" role="alert">
              {issue}
            </div>
          )}
        </div>
        <div className="row" key={removed}>
          {removed && (
            <button className="btn" disabled={!canRestore} onClick={restore}>
              {busy ? "Restoring…" : "Undo"}
            </button>
          )}
          <button className="btn" autoFocus disabled={busy} onClick={close}>
            {removed ? "Done" : "Cancel"}
          </button>
          {!removed && (
            <button className="btn primary stop" disabled={!canRemove} onClick={remove}>
              {busy ? "Deleting…" : "Delete"}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

export function DeletedInstruments({ back }: { back: () => void }) {
  const [files, setFiles] = useState<Deleted[]>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [restored, setRestored] = useState("");
  const live = useContext(Live);
  const { restore, busy, error: failure } = useRestore();
  const heading = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    deletedInstruments().then(
      (next) => {
        if (active) setFiles(next);
      },
      (reason: Error) => {
        if (active) setError(reason.message);
      },
    );
    return () => {
      active = false;
    };
  }, [retry]);
  function recover(file: Deleted) {
    setRestored("");
    void restore(file.undo, () => {
      setRestored(`Restored ${viewTitle(file.path)}.`);
      setFiles((old) => old?.filter((f) => f.undo !== file.undo));
      heading.current?.focus();
    });
  }
  return (
    <>
      <div className="places-options">
        <button ref={heading} className="btn small" autoFocus onClick={back}>
          ‹ Instruments
        </button>
        <strong>Deleted</strong>
      </div>
      <div role="status" className="fact-line places-recovery">
        {recoveryStatus({ live, failure, restored, error, files })}
        {error && (
          <button
            className="link"
            onClick={() => {
              setError("");
              setRetry(retry + 1);
            }}
          >
            Retry
          </button>
        )}
      </div>
      <div className="places-overflow-list">
        {files?.map((file) => (
          <div key={file.undo} className="place-deleted">
            <div>
              <strong>
                <bdi>{file.path.split("/").at(-1)}</bdi>
              </strong>{" "}
              · <bdi>{file.agent}</bdi>
              <div className="fact-line">
                {short(file.revision)} · {fullTime(file.deleted)}
              </div>
              {failure && (
                <code>
                  <bdi>{file.trash}</bdi>
                </code>
              )}
            </div>
            <button
              className="btn small"
              disabled={busy || !live}
              aria-label={`Restore ${viewTitle(file.path)}`}
              onClick={() => recover(file)}
            >
              Restore
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
function recoveryStatus({
  live,
  failure,
  restored,
  error,
  files,
}: {
  live: boolean;
  failure: string;
  restored: string;
  error: string;
  files: Deleted[] | undefined;
}) {
  if (!live) return "Disconnected.";
  if (failure || error || restored) return failure || error || restored;
  if (!files) return "Reading deleted instruments…";
  return files.length ? "Restore to the original location without replacing another file." : "No deleted instruments.";
}
