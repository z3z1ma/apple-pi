import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { validateInstrument } from "../instruments/validate.ts";
import * as api from "./api.ts";
import { fileName, isHtml, short } from "./views/file-facts.ts";
import "./view-permission.css";

export function DirectControl({
  path,
  revision,
  allowed,
  pause,
  verified = true,
  refresh,
}: {
  path: string;
  revision: string;
  allowed: boolean;
  verified?: boolean;
  pause: () => void;
  refresh: () => void;
}) {
  const id = useId();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const disabled = busy || !verified;
  async function change() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    if (allowed) pause();
    try {
      const result = await api.operation("record", {
        from: "human",
        relation: allowed ? "revokes-acts" : "allows-acts",
        to: `file:${path}@${revision}`,
      });
      if (!result) {
        setError("Permission not confirmed. Check the host record.");
        return;
      }
      document.getElementById(id)?.hidePopover();
    } catch {
      setError("No confirmation. Check the host record before trying again.");
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  }
  return (
    <>
      <button
        className="btn small view-direct"
        type="button"
        aria-pressed={verified ? allowed : "mixed"}
        disabled={disabled}
        popoverTarget={id}
        title={`Review direct actions · ${short(revision)}`}
      >
        Act directly <span>{verified ? (allowed ? "On" : "Off") : "Unverified"}</span>
      </button>
      <div id={id} popover="auto" className="view-info-layer view-consent">
        <strong>{allowed ? "Direct actions are enabled" : "Allow actions without review?"}</strong>
        <code>
          {path} · {short(revision)}
        </code>
        <p>
          {allowed
            ? "This revision can act as you without stopping in the composer. Revoking won’t undo earlier actions."
            : "This revision can run permitted operations as you, including sending messages, without asking in the composer. A changed file needs a new grant."}
        </p>
        <p>Owner commands are separate. They can run even with this permission off.</p>
        {error && <p role="alert">{error}</p>}
        <div>
          <button type="button" className="btn small" popoverTarget={id} popoverTargetAction="hide">
            Cancel
          </button>
          <button type="button" disabled={disabled} className="btn small" onClick={change}>
            {allowed ? "Revoke permission" : "Allow this revision"}
          </button>
        </div>
      </div>
    </>
  );
}

export function useSourceReview(
  path: string,
  file: api.TaskFile | undefined,
  owner: string | undefined,
  tabs: ReactNode,
) {
  const [approved, setApproved] = useState("");
  const html = isHtml(path);
  const commands = useMemo(() => {
    if (!file?.ok || html) return [];
    const checked = validateInstrument(file.text);
    if (!checked.ok) return [];
    return Object.entries(checked.spec.data ?? {}).filter(([, source]) => "run" in source);
  }, [file, html]);
  const identity = JSON.stringify([path, file?.revision, owner]);
  if (!file?.ok || (!html && !commands.length) || approved === identity) return null;
  return (permission: ReactNode, ready: boolean) => (
    <div className="view-page instrument">
      {tabs && <header className="view-line">{tabs}</header>}
      <div className="view-check-wrap">
        <section className="view-check">
          <div className="label">
            {html ? "HTML instrument" : "Command sources"} · {short(file.revision)}
          </div>
          <h2>{fileName(path)}</h2>
          <code>{path}</code>
          {html && (
            <p>
              The page runs in a sandbox, separate from the workspace interface. It can still read workspace data and
              request commands through the host.
            </p>
          )}
          <p>
            Opening this revision can run commands as <strong>{owner ?? "the workspace"}</strong>. Commands can change
            files without a composer review, even with <b>Act directly</b> off.
          </p>
          {commands.map(([name, source]) => (
            <div key={name}>
              <strong>{name}</strong>
              <pre>{JSON.stringify(source, null, 2)}</pre>
            </div>
          ))}
          <details>
            <summary>Review source</summary>
            <pre>{file.text}</pre>
          </details>
          {permission}
          <button type="button" className="btn" disabled={!ready} onClick={() => setApproved(identity)}>
            Open this revision
          </button>
        </section>
      </div>
    </div>
  );
}
