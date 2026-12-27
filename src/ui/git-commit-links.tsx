import { useContext, useEffect, useRef, useState } from "react";
import type { GitCommit } from "../core/workspace-changes.ts";
import { Workspace } from "./views/host.tsx";
import { showRefusal } from "./api.ts";
import { RelatedWork } from "./related-work.tsx";
import { ReopenGlyph } from "./marks.tsx";
import { go, openSplit, paths } from "./route.ts";
import { useSearch, type Hit } from "./workspace-search.ts";

function hitPath(hit: Hit) {
  if (!hit.address) return paths.task(hit.task!);
  const line =
    hit.field === "stdout" || hit.field === "stderr"
      ? `${hit.field}:${hit.line}`
      : hit.role === "toolResult"
        ? String(hit.line)
        : undefined;
  return paths.trajectory(hit.address, hit.entry!, line);
}

// Search short Git abbreviations too. The FTS candidate may contain a longer, unrelated hash.
function mention(hit: Hit, id: string) {
  for (const match of hit.text.matchAll(/\b[a-f0-9]{7,64}\b/gi)) {
    if (!id.startsWith(match[0].toLowerCase())) continue;
    const start = hit.text.lastIndexOf("\n", match.index - 1) + 1;
    const end = hit.text.indexOf("\n", match.index + match[0].length);
    return (
      <span>
        {hit.text.slice(Math.max(start, match.index - 60), match.index)}
        <mark>{match[0]}</mark>
        {hit.text.slice(match.index + match[0].length, end < 0 ? undefined : end)}
      </span>
    );
  }
  return null;
}

function Mentions({ id, close }: { id: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [limit, setLimit] = useState(20);
  const prefix = id.slice(0, 7);
  const result = useSearch(prefix, limit);
  const hits = result.hits.flatMap((hit) => {
    const excerpt = mention(hit, id);
    return excerpt ? [{ hit, excerpt }] : [];
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="git-mentions" aria-label="Commit mentions" onClose={close}>
      <header>
        <h2>
          Mentions · <code>{prefix}</code>
        </h2>
        <button className="btn small" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </header>
      <div className="git-mention-list">
        {result.searching ? (
          <p role="status">Searching records…</p>
        ) : result.error ? (
          <p className="view-error" role="alert">
            {result.error}
          </p>
        ) : (
          !hits.length && <p role="status">No matching mentions.</p>
        )}
        {hits.map(({ hit, excerpt }) => (
          <button
            key={`${hit.address ? `agent:${hit.address}` : `task:${hit.task}`}:${hit.seq}`}
            onClick={() => {
              close();
              openSplit(hitPath(hit));
            }}
          >
            <span>
              {hit.agent ?? `Task ${hit.task}`} · {hit.field} {hit.entry && `· #${hit.seq}`}
            </span>
            {excerpt}
          </button>
        ))}
        {result.total > limit && (
          <button className="link" onClick={() => setLimit(limit + 20)}>
            Show more
          </button>
        )}
      </div>
    </dialog>
  );
}

export function CommitLinks({ commit, beforeTime }: { commit: GitCommit; beforeTime: () => void }) {
  const { annotate } = useContext(Workspace);
  const ref = `git:${commit.id}`;
  function attach() {
    const text = `Git commit ${commit.id}${commit.committedAt ? ` · ${commit.committedAt}` : ""}`;
    if (!annotate?.(text, [ref])) showRefusal("Could not attach this commit to the draft.");
  }
  const [open, setOpen] = useState(false);
  const time = Date.parse(commit.committedAt ?? commit.date);
  return (
    <div className="git-commit-links">
      {Number.isFinite(time) && (
        <button
          className="btn small"
          title={`Open Time at ${commit.committedAt ? "commit" : "author"} timestamp · ${commit.committedAt ?? commit.date}`}
          onClick={() => {
            beforeTime();
            go(
              `${paths.timeline()}?range=${time - 1800000}-${time + 1800000}&clock=wall&moment=${time}&commit=${commit.id}&${commit.committedAt ? "committed" : "authored"}=${time}`,
            );
          }}
        >
          <ReopenGlyph />
          Time
        </button>
      )}
      <button
        className="btn small"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        title={`Search records for ${commit.id.slice(0, 7)}…`}
      >
        <span aria-hidden="true">@</span> Mentions
      </button>
      <RelatedWork value={ref} />
      <button
        className="btn small"
        disabled={!annotate}
        onClick={attach}
        title="Add commit reference and time to the draft"
      >
        <span aria-hidden="true">＋</span>Attach commit
      </button>
      {open && <Mentions id={commit.id} close={() => setOpen(false)} />}
    </div>
  );
}
