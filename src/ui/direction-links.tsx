import { useRef, useState } from "react";
import type { TaskCompletion } from "../core/task-outcome.ts";
import type { DirectionEdition } from "../core/tool-results.d.ts";
import { subject, standing } from "./direction-labels.ts";
import { listDirections } from "./direction-api.ts";
import { go, paths } from "./route.ts";
import { useTaskRead } from "./task-read.ts";
import "./direction-links.css";

function Drafts({ input }: { input: string }) {
  return (
    <div className="direction-drafts">
      <button className="link" onClick={() => go(paths.directionDraft("inquiry", input))}>
        Draft a research question
      </button>
      <button className="link" onClick={() => go(paths.directionDraft("proposal", input))}>
        Draft a proposal
      </button>
    </div>
  );
}

export function OutcomeDirection({ record }: { record: TaskCompletion }) {
  return (
    <details className="direction-outcome">
      <summary>Use outcome in Direction</summary>
      <Drafts input={`task:${record.task}@${record.id}`} />
    </details>
  );
}

type Source = { task: number } | { input: string };
function Citation({ entry, source }: { entry: DirectionEdition; source: Source }) {
  const { ref, title, revision, refs } = entry;
  const label = entry.kind === "inquiry" && !entry.verdict ? standing(entry) : `${subject(entry)} · ${standing(entry)}`;
  const outcomes = "task" in source ? refs.filter((input) => input.startsWith(`task:${source.task}@`)) : [];
  return (
    <button className="link" title={ref} onClick={() => go(paths.direction(ref))}>
      <bdi>{title}</bdi>
      <span>
        {label} · r{revision}
        {outcomes.length > 0 && ` · cites ${outcomes.join(", ")}`}
      </span>
    </button>
  );
}

const limit = 5;
function useCitations(source: Source) {
  const [offset, page] = useState(0);
  const { data, failed, retry } = useTaskRead(
    undefined,
    async () => ({ ...(await listDirections({ ...source, scope: "all", offset, limit })), offset }),
    String(offset),
    0,
  );
  const current = data?.offset === offset ? data : undefined;
  return { source, offset, page, current, failed, retry };
}

function Citations({ source, offset, page, current, failed, retry }: ReturnType<typeof useCitations>) {
  const list = useRef<HTMLDivElement>(null);
  // Keep Tab inside the list when the pressed pager disappears.
  function move(to: number) {
    list.current?.focus();
    page(to);
  }
  const next = current?.nextOffset;
  if (!failed && current?.total === 0 && !offset) return null;
  return (
    <div className="direction-links" ref={list} tabIndex={-1}>
      {failed ? (
        <p role="status">
          Could not load Direction.{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </p>
      ) : !current ? (
        <p role="status">Loading Direction…</p>
      ) : (
        current.entries.map((entry) => <Citation key={entry.ref} entry={entry} source={source} />)
      )}
      {offset > 0 && (
        <button className="link" onClick={() => move(Math.max(0, offset - limit))}>
          Previous in Direction
        </button>
      )}
      {next != null && (
        <button className="link" onClick={() => move(next)}>
          Next in Direction
        </button>
      )}
    </div>
  );
}

export function DirectionLinks(source: Source) {
  const citations = useCitations(source);
  const { current, failed, retry, offset } = citations;
  if ("input" in source)
    return (
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && current) retry();
        }}
      >
        <summary>
          Direction
          {failed
            ? " · unavailable"
            : current && ` · ${current.total} ${current.total === 1 ? "citation" : "citations"}`}
        </summary>
        <Drafts input={source.input} />
        <Citations {...citations} />
      </details>
    );
  if (current?.total === 0 && !offset) return null;
  return (
    <div>
      <h3 className="label">Direction citing this task</h3>
      <Citations {...citations} />
    </div>
  );
}
