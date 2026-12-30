import { useEffect, useId, useRef, useState } from "react";
import type { TaskFile, HostState, TaskInfo } from "./api.ts";
import { baselineScope, remember, sourceLimit, type Baseline } from "./view-baseline.ts";
import { fileName, short } from "./views/file-facts.ts";
import { Source, Sources } from "./comparison-sources.tsx";
import { Improve, History, type View } from "./view-changes.tsx";
import { session } from "./identity.ts";
import { appOwner } from "./view-trust.ts";
import "./view-comparison.css";

function SingleSource({
  changed,
  earlier,
  current,
}: {
  changed: boolean;
  earlier: string | null;
  current: string | null;
}) {
  return (
    <div className="comparison-sources">
      {changed && earlier === null && <p>Earlier source was too large to save. Only its revision is available.</p>}
      {current === null && <p>Current source is too large to compare. Only its revision can be saved.</p>}
      {current !== null ? (
        <details>
          <summary>Current source</summary>
          <Source label="Current source" text={current} />
        </details>
      ) : (
        changed &&
        earlier !== null && (
          <details>
            <summary>Earlier source</summary>
            <Source label="Earlier source" text={earlier} />
          </details>
        )
      )}
    </div>
  );
}

// Render both definitions as inert text. No HTML frame, live reads, JSON actions
// or command sources from a remembered revision ever mount here.
function Comparison({ prior, file, advance }: { prior: Baseline; file: TaskFile; advance: () => void }) {
  const changed = prior.revision !== file.revision;
  const available = file.text.length <= sourceLimit;
  return (
    <>
      <div className="comparison-revisions">
        <strong role="status">{changed ? "Source changed" : "Same revision"}</strong>
        <span>Baseline saved automatically in this browser · {new Date(prior.at).toLocaleString()}</span>
        <details>
          <summary>
            Baseline (old) <code>{short(prior.revision)}</code> → Current (new) <code>{short(file.revision)}</code>
          </summary>
          <div>
            Baseline · <code>{prior.revision}</code>
          </div>
          <div>
            Current · <code>{file.revision}</code>
          </div>
        </details>
      </div>
      {changed && prior.text !== null && available ? (
        <Sources before={prior.text} after={file.text} />
      ) : (
        <SingleSource changed={changed} earlier={prior.text} current={available ? file.text : null} />
      )}
      {changed && (
        <div className="comparison-actions comparison-advance">
          <span>This replaces the local baseline without changing permissions.</span>
          <button type="button" className="btn small" onClick={advance}>
            Use current as baseline
          </button>
        </div>
      )}
    </>
  );
}

function comparisonLabel(changed: boolean | undefined, failed: boolean) {
  if (changed) return "Source changed";
  return failed ? "Baseline unavailable" : "What you saw";
}

function editable(task: TaskInfo | null) {
  return task?.status !== "closed" && session()?.person.role === "owner";
}
export function ViewComparison({
  path,
  file,
  home,
  state,
}: {
  path: string;
  file: TaskFile;
  home: { agent: string | null; task: TaskInfo | null };
  state: HostState | undefined;
}) {
  const owner = appOwner(state, home.agent, home.task);
  const view: View | null =
    owner && editable(home.task) ? { path, revision: file.revision, owner, task: home.task?.id } : null;
  return (
    <>
      {view && <Improve view={view} file={file} state={state} maker={home.task?.created_by ?? view.owner} />}
      <ComparisonPanel view={view} path={path} file={file} />
    </>
  );
}
function ComparisonPanel({ path, file, view }: { path: string; file: TaskFile; view: View | null }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [prior, setPrior] = useState<Baseline>();
  const [failed, setFailed] = useState(false);
  const scope = baselineScope();
  useEffect(() => {
    // A running app records its baseline even if its options are never opened.
    const surface = trigger.current!.closest(".view-line") ?? trigger.current!;
    let alive = true;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(scope) : null;
    const load = () => {
      if (document.hidden || !surface.getClientRects().length) return;
      remember(scope, path, file).then(
        (value) => {
          if (alive) {
            setPrior(value);
            setFailed(false);
          }
        },
        () => {
          if (alive) setFailed(true);
        },
      );
    };
    if (channel)
      channel.onmessage = (event) => {
        if (event.data === path) load();
      };
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) load();
    });
    observer.observe(surface);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      channel?.close();
      observer.disconnect();
      document.removeEventListener("visibilitychange", load);
    };
  }, [scope, path, file]);
  function advance() {
    const pressed = document.activeElement;
    remember(scope, path, file, prior?.revision).then(
      (value) => {
        setPrior(value);
        setFailed(false);
        if (pressed === document.activeElement) close.current?.focus();
        if (typeof BroadcastChannel !== "function") return;
        const channel = new BroadcastChannel(scope);
        channel.postMessage(path);
        channel.close();
      },
      () => setFailed(true),
    );
  }
  const changed = prior ? prior.revision !== file.revision : undefined;
  const label = view ? "Version history" : "What you saw";
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="btn small comparison-trigger"
        data-changed={changed || undefined}
        popoverTarget={id}
        title={
          view
            ? "Version history and browser baseline"
            : "Compare with the first revision automatically saved in this browser, even after sign-out"
        }
      >
        {triggerLabel(!!view, changed, failed)}
      </button>
      <div
        id={id}
        popover="auto"
        className="view-info-layer view-comparison"
        role="dialog"
        aria-label={view ? "Version history" : "Compare view source"}
        onToggle={(event) => {
          setOpen(event.newState === "open");
          if (event.newState === "open") close.current?.focus();
        }}
      >
        <div className="comparison-actions">
          <strong>
            {label} · <bdi title={path}>{fileName(path)}</bdi>
          </strong>
          <button ref={close} className="btn small" type="button" popoverTarget={id} popoverTargetAction="hide">
            Close
          </button>
        </div>
        {open && view && <History view={view} file={file} />}
        {open && <BrowserBaseline {...{ path, file, prior, failed, advance, changed }} expanded={!view} />}
      </div>
    </>
  );
}
function BrowserBaseline({
  path,
  file,
  prior,
  failed,
  advance,
  changed,
  expanded,
}: {
  path: string;
  file: TaskFile;
  prior: Baseline | undefined;
  failed: boolean;
  advance: () => void;
  changed: boolean | undefined;
  expanded: boolean;
}) {
  return (
    <details className="comparison-baseline" open={expanded}>
      <summary>{comparisonLabel(changed, failed)} · Browser baseline</summary>
      <bdi className="comparison-path">{path}</bdi>
      <span>
        This browser keeps the baseline after sign-out. It stores source, not live data or interactions. Review changes
        before granting permission to act.
      </span>
      {failed && (
        <span role="alert">Local baseline storage unavailable.{prior && " Showing the last baseline read."}</span>
      )}
      {prior && <Comparison key={`${prior.revision}:${file.revision}`} prior={prior} file={file} advance={advance} />}
      {!failed && !prior && "Reading baseline…"}
    </details>
  );
}
function triggerLabel(history: boolean, changed: boolean | undefined, failed: boolean) {
  if (!history) return comparisonLabel(changed, failed);
  return changed ? "History · changed" : "History";
}
