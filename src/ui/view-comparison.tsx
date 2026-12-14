import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TaskFile } from "./api.ts";
import { baselineScope, remember, sourceLimit, type Baseline } from "./view-baseline.ts";
import { short } from "./views/file-facts.ts";
import { compareLines } from "./views/review-diff.tsx";

function Changes({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => {
    const a = before.split("\n");
    const b = after.split("\n");
    // Bound both the edit table and the number of DOM rows for authored input.
    return a.length + b.length <= 4000 && a.length * b.length <= 1_000_000 ? compareLines(a, b) : null;
  }, [before, after]);
  if (!diff) return <span>Too many lines for a diff.</span>;
  if (!diff.hunks.length) return <span>Revisions differ but decoded text matches.</span>;
  return (
    <section aria-label="Source changes">
      <span>
        +{diff.added} −{diff.removed}
      </span>
      {diff.hunks.map((hunk) => (
        <div key={hunk.head}>
          <div className="label">{hunk.head}</div>
          <pre>
            {hunk.rows.map((row) => (
              <span data-edit={row.kind} key={row.at}>
                {row.kind} {row.text}
                {"\n"}
              </span>
            ))}
          </pre>
        </div>
      ))}
    </section>
  );
}

// Render both definitions as inert text. No HTML frame, live reads, JSON actions
// or command sources from a remembered revision ever mount here.
function Comparison({ prior, file, advance }: { prior: Baseline; file: TaskFile; advance: () => void }) {
  const changed = prior.revision !== file.revision;
  const available = file.text.length <= sourceLimit;
  return (
    <>
      <strong>What you saw</strong>
      <span>View source only · no live data or interaction state</span>
      <span title={prior.revision}>
        Saved here {new Date(prior.at).toLocaleString()} · {short(prior.revision)}
      </span>
      <span title={file.revision}>
        Now · {short(file.revision)}
        {!changed && " · same revision"}
      </span>
      {changed && (
        <button className="btn small" onClick={advance}>
          Use current as baseline
        </button>
      )}
      {changed &&
        (prior.text === null ? (
          <span>Earlier source too large to save.</span>
        ) : (
          <details>
            <summary>Earlier source</summary>
            <pre>{prior.text}</pre>
          </details>
        ))}
      {available ? (
        <details>
          <summary>Current source</summary>
          <pre>{file.text}</pre>
        </details>
      ) : (
        <span>Current source too large to save or compare.</span>
      )}
      {changed && prior.text !== null && available && <Changes before={prior.text} after={file.text} />}
    </>
  );
}

export function ViewComparison({ path, file }: { path: string; file: TaskFile }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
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
          if (alive) setPrior(value);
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
    remember(scope, path, file, prior?.revision).then(
      (value) => {
        setPrior(value);
        if (typeof BroadcastChannel !== "function") return;
        const channel = new BroadcastChannel(scope);
        channel.postMessage(path);
        channel.close();
      },
      () => setFailed(true),
    );
  }
  return (
    <>
      <button ref={trigger} className="btn small" popoverTarget={id} title="What you saw">
        {prior && prior.revision !== file.revision ? "Source changed" : "What you saw"}
      </button>
      <div
        id={id}
        popover="auto"
        className="view-info-layer view-comparison"
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {failed && <span role="status">Local baseline storage unavailable.</span>}
        {open && prior && <Comparison prior={prior} file={file} advance={advance} />}
        {!failed && !prior && "Reading baseline…"}
      </div>
    </>
  );
}
