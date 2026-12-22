import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TaskFile } from "./api.ts";
import { baselineScope, remember, sourceLimit, type Baseline } from "./view-baseline.ts";
import { short } from "./views/file-facts.ts";
import { compareLines } from "./views/review-diff.tsx";
import "./view-comparison.css";

function sourceDiff(before: string, after: string) {
  const lines = (text: string) => (text ? text.split("\n", 4001) : []);
  const a = lines(before);
  const b = lines(after);
  // Bound both the edit table and the number of DOM rows for authored input.
  if (a.length + b.length > 4000 || a.length * b.length > 1_000_000) return null;
  return compareLines(a, b);
}

function Changes({
  diff,
  index,
  select,
}: {
  diff: ReturnType<typeof sourceDiff>;
  index: number;
  select: (index: number) => void;
}) {
  if (!diff)
    return <p tabIndex={0}>Too many lines for a diff. Switch between Earlier source and Current source to compare.</p>;
  const hunk = diff.hunks[index];
  if (!hunk) return <p tabIndex={0}>Revisions differ but decoded text matches.</p>;
  return (
    <>
      <div className="comparison-actions">
        <strong>
          <span className="comparison-removed">−{diff.removed} removed</span> ·{" "}
          <span className="comparison-added">+{diff.added} added</span>
        </strong>
        {diff.hunks.length > 1 && (
          <select aria-label="Change group" value={index} onChange={(event) => select(Number(event.target.value))}>
            {diff.hunks.map((group, i) => (
              <option key={group.head} value={i}>
                Group {i + 1} of {diff.hunks.length} · {group.head}
              </option>
            ))}
          </select>
        )}
      </div>
      <pre key={hunk.head} tabIndex={0} aria-label={`Source changes, ${hunk.head}`} dir="ltr">
        <span className="comparison-line comparison-gutter" aria-hidden="true">
          <span>Old</span>
          <span>New</span>
        </span>
        {hunk.rows.map((row) => (
          <span className="comparison-line" data-edit={row.kind} key={row.at}>
            <span>{row.old}</span>
            <span>{row.new}</span>
            <strong>{row.kind}</strong>
            <bdi dir="ltr">{row.text}</bdi>
          </span>
        ))}
      </pre>
    </>
  );
}

// Mount just the selected text, not three copies of a potentially large source.
function Sources({ before, after }: { before: string; after: string }) {
  const id = useId();
  const [tab, setTab] = useState(0);
  const [group, setGroup] = useState(0);
  const positions = useRef([0, 0, 0]);
  const diff = useMemo(() => sourceDiff(before, after), [before, after]);
  const tabs = ["Changes", "Earlier source", "Current source"];
  return (
    <div>
      <div className="comparison-tabs" role="tablist" aria-label="View source">
        {tabs.map((label, i) => (
          <button
            type="button"
            key={label}
            id={`${id}-tab-${i}`}
            role="tab"
            tabIndex={tab === i ? 0 : -1}
            aria-selected={tab === i}
            aria-controls={`${id}-panel-${i}`}
            onClick={() => setTab(i)}
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              const next = {
                ArrowLeft: (i + tabs.length - 1) % tabs.length,
                ArrowRight: (i + 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              setTab(next);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tabs.map((label, i) => (
        <div
          key={label}
          role="tabpanel"
          id={`${id}-panel-${i}`}
          aria-labelledby={`${id}-tab-${i}`}
          hidden={tab !== i}
          onScrollCapture={(event) => {
            if (event.target instanceof HTMLPreElement) positions.current[i] = event.target.scrollTop;
          }}
          ref={(node) => {
            const pre = node?.querySelector("pre");
            if (pre) pre.scrollTop = positions.current[i]!;
          }}
        >
          {tab === i &&
            (i === 0 ? (
              <Changes
                diff={diff}
                index={group}
                select={(next) => {
                  positions.current[0] = 0;
                  setGroup(next);
                }}
              />
            ) : (
              <Source label={label} text={i === 1 ? before : after} />
            ))}
        </div>
      ))}
    </div>
  );
}

function Source({ label, text }: { label: string; text: string }) {
  return text ? (
    <pre className="comparison-source" dir="ltr" tabIndex={0} aria-label={label}>
      {text}
    </pre>
  ) : (
    <p tabIndex={0}>Empty file</p>
  );
}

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

export function ViewComparison({ path, file }: { path: string; file: TaskFile }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [prior, setPrior] = useState<Baseline>();
  const [failed, setFailed] = useState(false);
  const scope = baselineScope();
  useEffect(() => {
    const button = trigger.current!;
    let alive = true;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(scope) : null;
    const load = () => {
      if (document.hidden || !button.getClientRects().length) return;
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
    observer.observe(button);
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
  const changed = prior && prior.revision !== file.revision;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="btn small comparison-trigger"
        data-changed={changed || undefined}
        popoverTarget={id}
        title="Compare with the first revision automatically saved in this browser, even after sign-out"
      >
        {comparisonLabel(changed, failed)}
      </button>
      <div
        id={id}
        popover="auto"
        className="view-info-layer view-comparison"
        role="dialog"
        aria-label="Compare view source"
        onToggle={(event) => {
          setOpen(event.newState === "open");
          if (event.newState === "open") close.current?.focus();
        }}
      >
        <div className="comparison-actions">
          <strong>What you saw</strong>
          <button ref={close} className="btn small" type="button" popoverTarget={id} popoverTargetAction="hide">
            Close
          </button>
        </div>
        <bdi className="comparison-path">{path}</bdi>
        <span>
          This browser keeps the baseline after sign-out. It stores source, not live data or interactions. Review
          changes before granting permission to act.
        </span>
        {failed && (
          <span role="alert">Local baseline storage unavailable.{prior && " Showing the last baseline read."}</span>
        )}
        {open && prior && (
          <Comparison key={`${prior.revision}:${file.revision}`} prior={prior} file={file} advance={advance} />
        )}
        {!failed && !prior && "Reading baseline…"}
      </div>
    </>
  );
}
