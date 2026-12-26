import { useId, useMemo, useRef, useState } from "react";
import { compareLines } from "./views/review-diff.tsx";
function sourceDiff(before: string, after: string) {
  if (before.length + after.length > 1_048_576) return null;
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
  if (!diff) return <p tabIndex={0}>Too large for a line diff. Switch between the two sources to compare.</p>;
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
export function Sources({
  before,
  after,
  labels = ["Earlier source", "Current source"],
}: {
  before: string;
  after: string;
  labels?: [string, string];
}) {
  const id = useId();
  const [tab, setTab] = useState(0);
  const [group, setGroup] = useState(0);
  const positions = useRef([0, 0, 0]);
  const diff = useMemo(() => sourceDiff(before, after), [before, after]);
  const tabs = ["Changes", ...labels];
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

export function Source({ label, text }: { label: string; text: string }) {
  return text ? (
    <pre className="comparison-source" dir="ltr" tabIndex={0} aria-label={label}>
      {text}
    </pre>
  ) : (
    <p tabIndex={0}>Empty file</p>
  );
}
