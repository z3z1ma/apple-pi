import { useEffect, useState } from "react";
import type { GitRequest } from "../../apps/components/git.ts";
import type { RevisionPair, WorkspaceChangesList } from "../../core/workspace-changes.ts";
import { changeSourceLabel } from "../../core/workspace-changes.ts";
import { workspaceHistory } from "../api.ts";
import { commitPair } from "../git-comparison.ts";
import { ChangedFiles } from "../git-workspace.tsx";
import { useViewRoot } from "../view-root.ts";
import {
  ChangeReview,
  PatchReading,
  ResolvedRevisions,
  useChangeContext,
  useChangeReadings,
} from "../workspace-changes.tsx";
import { ViewContext } from "./host.tsx";
import "./git-comparison.css";

type Props = Extract<GitRequest, { type: "GitCompare" }>["props"] & { choose?: (value: string) => void };

function readingValue<T>(reading: { value: T } | { error: string } | null) {
  return reading && "value" in reading ? reading.value : undefined;
}

function ComparisonDetails({ value, file }: { value: WorkspaceChangesList; file: string | null | undefined }) {
  const missing = file && !value.files.some((item) => item.path === file);
  return (
    <>
      <details>
        <summary>
          {value.revisions ? `${value.revisions.base.slice(0, 10)} → ${value.revisions.target.slice(0, 10)} · ` : ""}
          {value.root}
        </summary>
        {value.revisions && <ResolvedRevisions pair={value.revisions} />}
        <span className="fact-line">Read {new Date(value.readAt).toLocaleString()}</span>
      </details>
      {missing && (
        <p role="status">
          Not in the loaded changes: <code>{file}</code>
        </p>
      )}
    </>
  );
}

function Comparison({
  source = "unstaged",
  pair,
  file,
  choose,
  reload,
}: Props & { pair?: RevisionPair; reload?: () => void }) {
  const changes = useChangeReadings(pair ? { pair, file: null } : { source });
  const [flat, setFlat] = useState(false);
  const value = readingValue(changes.listing);
  const patch = readingValue(changes.patch);
  const context = useChangeContext(null);
  // Supplied paths highlight rows only. Only a choice in the host-owned tree captures a retained patch.
  const highlight = changes.file ?? file ?? null;
  const select = (path: string) => {
    changes.select(path);
    choose?.(path);
  };
  // A bound update may reflect our own pick or move the target elsewhere. Never
  // keep the previous file's evidence under a new selection.
  useEffect(() => {
    if (changes.file && file !== changes.file) changes.clearFile();
  }, [file]);
  return (
    <ViewContext.Provider value={context}>
      <section className="git-workspace app-git-comparison" aria-label="Git comparison">
        <header>
          <span>{changeSourceLabel[changes.source]}</span>
          <button type="button" className="btn small" onClick={reload ?? changes.refresh}>
            Refresh
          </button>
        </header>
        {value && <ComparisonDetails value={value} file={changes.file ?? file} />}
        <ChangeReview dir={context.dir} task={null} currentPatch={patch} />
        <div className="app-git-files" data-reading={changes.file !== null || undefined}>
          <ChangedFiles changes={{ ...changes, file: highlight, select }} selection={{ flat, setFlat }} />
          {changes.file !== null && (
            <section className="git-diff-pane" tabIndex={-1} aria-label="Selected file diff">
              <header className="git-diff-title">
                <strong>{changes.file}</strong>
                <button
                  type="button"
                  className="btn small"
                  onClick={(e) => {
                    e.currentTarget.closest(".app-git-files")?.querySelector<HTMLElement>("[role=tree]")?.focus();
                    changes.clearFile();
                  }}
                >
                  Close diff
                </button>
              </header>
              <div className="git-diff-scroll">
                <PatchReading reading={changes.patch} />
              </div>
            </section>
          )}
        </div>
      </section>
    </ViewContext.Provider>
  );
}

function SingleCommit(props: Props & { target: string }) {
  const root = useViewRoot();
  const [result, setResult] = useState<RevisionPair | string>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    workspaceHistory(root, props.target).then(
      (history) => {
        if (!active) return;
        const commit = history.commits.find((c) => c.id === history.scope);
        setResult(commit ? commitPair(commit) : "Git did not return that commit.");
      },
      (error: Error) => {
        if (active) setResult(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [root, props.target, attempt]);
  const reload = () => {
    setResult(undefined);
    retry(attempt + 1);
  };
  if (typeof result === "string")
    return (
      <p className="view-error" role="alert">
        {result}{" "}
        <button type="button" className="btn small" onClick={reload}>
          Retry
        </button>
      </p>
    );
  if (!result) return <p role="status">Reading commit…</p>;
  return <Comparison {...props} pair={result} reload={reload} />;
}

export function GitComparison(props: Props) {
  const root = useViewRoot();
  const { base, target, source } = props;
  if (target === null) return <p className="fact-line">Select a commit to compare.</p>;
  const key = JSON.stringify([root, base, target, source]);
  if (target && !base) return <SingleCommit key={key} {...props} target={target} />;
  return <Comparison key={key} {...props} {...(base && target ? { pair: { base, target } } : {})} />;
}
