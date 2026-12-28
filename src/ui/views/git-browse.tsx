import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { RevisionPair, WorkspaceHistory } from "../../core/workspace-changes.ts";
import { workspaceHistory } from "../api.ts";
import { comparisonDraft, type StartComparison } from "../git-comparison.ts";
import { GitHistory } from "../git-history.tsx";
import { RefBrowser } from "../git-refs.tsx";
import { HistoryScope } from "../git-workspace.tsx";
import { useViewRoot } from "../view-root.ts";
import { RevisionControls } from "../workspace-changes.tsx";
import { GitComparison } from "./git-comparison.tsx";
import "./git-browse.css";

type Props = {
  type: "GitHistory" | "GitRefs";
  revision?: string | undefined;
  selected: string | null;
  choose: (id: string | null) => void;
  inspect: (id: string) => void;
};

export function GitBrowse(props: Props) {
  const root = useViewRoot();
  return <Browser key={JSON.stringify([root, props.type, props.revision])} {...props} root={root} />;
}

function find(event: KeyboardEvent<HTMLElement>) {
  if (
    event.key !== "f" ||
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.nativeEvent.isComposing
  )
    return;
  if (!(event.target instanceof HTMLElement) || !event.target.closest(".git-graph-row")) return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.querySelector<HTMLInputElement>(".git-history-search input")?.focus();
}

function Browser({ root, ...props }: Props & { root: string }) {
  const [trail, setTrail] = useState([props.revision]);
  const scope = trail.at(-1);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(true);
  const [history, setHistory] = useState<WorkspaceHistory>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current = true;
    setPending(true);
    setError(undefined);
    void workspaceHistory(root, scope).then(
      (data) => {
        if (!current) return;
        setHistory(data);
        setPending(false);
      },
      (problem) => {
        if (!current) return;
        setError(problem instanceof Error ? problem.message : String(problem));
        setPending(false);
      },
    );
    return () => {
      current = false;
    };
  }, [root, scope, retry]);
  const failure = error !== undefined && (
    <div className="git-browse-bar">
      <span className="view-error" role="alert">
        {history && "Showing previous history. "}
        {error}
      </span>
      <button className="btn small" onClick={() => setRetry((n) => n + 1)}>
        Retry
      </button>
      {scope && (
        <button className="btn small" onClick={() => setTrail([undefined])}>
          All branches
        </button>
      )}
    </div>
  );
  if (!history)
    return (
      failure || (
        <p className="fact-line" role="status">
          Reading Git history…
        </p>
      )
    );
  return (
    <section className="git-workspace git-browse" onKeyDown={find}>
      {failure}
      {pending && (
        <span role="status" className="fact-line">
          Updating history…
        </span>
      )}
      <div className="git-browse-list">
        {props.type === "GitRefs" ? (
          <RefBrowser
            readOnly
            history={history}
            selection={props.selected}
            select={(ref) => props.choose(ref.commit)}
          />
        ) : (
          <Log
            {...props}
            history={history}
            pending={pending}
            all={() => setTrail([undefined])}
            older={(id) => {
              if (!pending && scope !== id) setTrail([...trail, id]);
            }}
            back={trail.length > 1 ? () => setTrail(trail.slice(0, -1)) : undefined}
          />
        )}
      </div>
      <Preview {...props} history={history} refresh={() => setRetry((n) => n + 1)} />
    </section>
  );
}

function Preview({
  selected,
  history,
  inspect,
  choose,
  refresh,
}: Props & { history: WorkspaceHistory; refresh: () => void }) {
  const commit = history.commits.find((c) => c.id === selected);
  return (
    <div className="git-browse-bar">
      {selected ? (
        <>
          <div className="git-browse-selection" aria-live="polite">
            <bdi>{commit ? commit.subject || "(no subject)" : "Outside loaded history"}</bdi>
            <div className="fact-line">
              <code title={selected}>{selected.slice(0, 8)}</code>
              {commit && (
                <>
                  {" "}
                  · <bdi>{commit.author}</bdi>
                </>
              )}
            </div>
          </div>
          <button type="button" className="btn small" onClick={() => inspect(selected)}>
            Review commit
          </button>
          <button type="button" className="link" onClick={() => choose(null)}>
            Clear
          </button>
        </>
      ) : (
        <span className="fact-line">
          {history.currentBranch || (history.head ? "Detached HEAD" : "No commits")} {history.head?.slice(0, 8)}
        </span>
      )}
      <button type="button" className="btn small" title={`Read ${history.readAt}`} onClick={refresh}>
        Refresh
      </button>
    </div>
  );
}

type LogProps = Props & {
  history: WorkspaceHistory;
  pending: boolean;
  all: () => void;
  older: (id: string) => void;
  back: (() => void) | undefined;
};
function Log({ history, pending, all, older, back, selected, choose, inspect }: LogProps) {
  const [overview, setOverview] = useState(true);
  const [draft, setDraft] = useState<RevisionPair>();
  const [pair, setPair] = useState<RevisionPair>();
  const controls = useRef<HTMLDivElement>(null);
  const edit = (next?: RevisionPair) => {
    setDraft(next);
    setPair(undefined);
  };
  const compare: StartComparison = (id, side) => {
    edit(comparisonDraft(history, draft, id, side));
    if (!side) requestAnimationFrame(() => controls.current?.querySelector("input")?.focus());
  };
  return (
    <>
      <GitHistory
        key={history.scope}
        workingCopy={false}
        commits={history.commits}
        refs={history.refs}
        head={history.head}
        currentBranch={history.currentBranch}
        truncated={history.truncated}
        overview={overview}
        setOverview={setOverview}
        loading={pending}
        browseTip={older}
        selected={selected}
        onSelect={choose}
        onOpen={inspect}
        scopeActions={
          back && (
            <button className="btn small git-newer" type="button" disabled={pending} onClick={back}>
              ← Newer
            </button>
          )
        }
        footer={<HistoryScope history={history} all={all} older={older} />}
        onCompare={compare}
        comparison={draft}
        actions={
          <button
            type="button"
            className="btn small git-compare"
            aria-pressed={!!draft}
            onClick={() => (draft ? edit() : compare(selected ?? undefined))}
          >
            Compare
          </button>
        }
      />
      {draft && (
        <div className="git-detail-summary" ref={controls}>
          <RevisionControls history={history} pair={draft} edit={edit} compare={setPair} />
        </div>
      )}
      {pair && <GitComparison key={JSON.stringify(pair)} {...pair} />}
    </>
  );
}
