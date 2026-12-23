import { useEffect, useRef, useState } from "react";
import { sameMutationState, type GitMutationRequest, type WorkspaceHistory } from "../core/workspace-changes.ts";
import { mutateWorkspaceGit } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
import "./git-sync.css";

const actions = {
  fetch: [
    "Fetch",
    "Update remote branches without changing your files or local branches.",
    "M8 2v7m-3-3 3 3 3-3M2 9v4h12V9",
  ],
  pull: [
    "Pull",
    "Fetch, then fast-forward the checked-out branch. No merge commit, rebase or automatic stash.",
    "M8 2v12m-5-5 5 5 5-5",
  ],
  push: ["Push", "Send committed changes on this branch only. No force push or tags.", "M8 14V2M3 7l5-5 5 5"],
  publish: [
    "Publish",
    "Push this branch under the same name and set its upstream. Never overwrite an existing remote branch.",
    "M8 10V2M4 6l4-4 4 4M2 10v4h12v-4",
  ],
  track: [
    "Track",
    "Set an existing remote branch as the upstream for future pulls and pushes. No commits or files change.",
    "M6 5H4a3 3 0 0 0 0 6h2M10 5h2a3 3 0 0 1 0 6h-2M5 8h6",
  ],
} as const;
type Action = keyof typeof actions;
type Intent = { action: Action; snapshot: WorkspaceHistory };
type Props = {
  afterSync: () => void;
  history: WorkspaceHistory | undefined;
  busy: boolean;
  error: string | undefined;
  refresh: () => void;
};

function targetLabel(history: WorkspaceHistory) {
  const upstream = history.sync?.upstream;
  if (!upstream) return history.currentBranch ?? "Detached HEAD";
  return `${history.currentBranch} → ${upstream.remote}/${upstream.branch}`;
}

function blocked(history: WorkspaceHistory, action: Action) {
  if (!history.mutationState) return "Git state unavailable. Refresh before continuing.";
  if (!history.sync?.remotes.length) return "No configured remote.";
  if (action === "fetch") return;
  if (!history.currentBranch) return "Check out a local branch first.";
  if (!history.head) return "Create the first commit before syncing this branch.";
  if (action === "pull" && Object.values(history.workingTree).some((n) => n !== 0))
    return "Pull requires a clean working tree, including untracked files. Commit or move changes first.";
  return undefined;
}

function choices(history: WorkspaceHistory, remote: string) {
  const prefix = `refs/remotes/${remote}/`;
  return history.refs
    .filter((ref) => ref.kind === "remote" && !ref.symbolicTarget && ref.name.startsWith(prefix))
    .map((ref) => ref.name.slice(prefix.length));
}

function requestFor({ action, snapshot }: Intent, remote: string, branch: string, prune: boolean): GitMutationRequest {
  const base = { expected: snapshot.mutationState!, token: snapshot.sync!.token, remote };
  if (action === "fetch") return { ...base, action, prune };
  if (action === "publish") return { ...base, action };
  return { ...base, action, branch };
}

function useSubmission(intent: Intent, refresh: () => void, done: (message: string) => void) {
  const root = useViewRoot();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const submit = async (remote: string, branch: string, prune: boolean) => {
    if (pending || failure) return;
    setPending(true);
    try {
      await mutateWorkspaceGit(root, requestFor(intent, remote, branch, prune));
      done(`${actions[intent.action][0]} complete · ${remote}${branch ? `/${branch}` : ""}`);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
      refresh();
    }
  };
  return { pending, failure, submit };
}

function useDestination({ snapshot, action }: Intent) {
  const { remotes, upstream } = snapshot.sync!;
  const [remote, setRemote] = useState(upstream?.remote ?? (remotes.includes("origin") ? "origin" : remotes[0]!));
  const [picked, pick] = useState("");
  const branches = choices(snapshot, remote);
  const branch =
    action === "fetch" ? "" : action === "track" ? picked : (upstream?.branch ?? snapshot.currentBranch ?? "");
  const changeRemote = (next: string) => {
    setRemote(next);
    pick("");
  };
  return { remote, remotes, changeRemote, branch, branches, pick };
}

function Destination({ action, target }: { action: Action; target: ReturnType<typeof useDestination> }) {
  const { remote, remotes, changeRemote, branch, branches, pick } = target;
  const choose = action !== "pull" && action !== "push" && remotes.length > 1;
  return (
    <>
      <label>
        Remote
        {choose ? (
          <select value={remote} onChange={(e) => changeRemote(e.target.value)}>
            {remotes.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        ) : (
          <code>{remote}</code>
        )}
      </label>
      {action === "track" ? (
        <label>
          Remote branch
          <select value={branch} onChange={(e) => pick(e.target.value)}>
            <option value="" disabled>
              {branches.length ? "Choose a branch…" : "No branches loaded · Fetch first"}
            </option>
            {branches.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      ) : (
        branch && (
          <label>
            Remote branch<code>{branch}</code>
          </label>
        )
      )}
    </>
  );
}

function snapshotChanged(history: WorkspaceHistory | undefined, snapshot: WorkspaceHistory) {
  return (
    history?.sync?.token !== snapshot.sync?.token || !sameMutationState(history?.mutationState, snapshot.mutationState)
  );
}

function SyncFields({
  intent,
  disabled,
  target,
  prune,
  setPrune,
}: {
  intent: Intent;
  disabled: boolean;
  target: ReturnType<typeof useDestination>;
  prune: boolean;
  setPrune: (next: boolean) => void;
}) {
  const { action, snapshot } = intent;
  return (
    <fieldset disabled={disabled}>
      <label>
        Repository<code>{snapshot.root}</code>
      </label>
      {action !== "fetch" && (
        <label>
          Local branch
          <code>
            {snapshot.currentBranch ?? "Detached HEAD"} · {snapshot.head?.slice(0, 8)}
          </code>
        </label>
      )}
      <Destination action={action} target={target} />
      {action === "fetch" && (
        <label className="git-prune">
          <input type="checkbox" checked={prune} onChange={(e) => setPrune(e.target.checked)} />
          Prune local tracking refs for deleted remote branches
        </label>
      )}
    </fieldset>
  );
}

function UpstreamStatus({ intent }: { intent: Intent }) {
  const { action, snapshot } = intent;
  const up = snapshot.sync?.upstream;
  if (!up || (action !== "pull" && action !== "push")) return null;
  if (up.ahead === null || up.behind === null)
    return <p className="fact-line">No local copy of the upstream branch. Fetch to check its status.</p>;
  const diverged = up.ahead > 0 && up.behind > 0;
  return (
    <p className="fact-line">
      Last known upstream: {up.ahead} ahead · {up.behind} behind.
      {diverged && " Histories have diverged. Fetch to check, then reconcile outside this view."}
    </p>
  );
}

function SyncDialog({
  intent,
  history,
  refresh,
  done,
  close,
}: {
  intent: Intent;
  history: WorkspaceHistory | undefined;
  refresh: () => void;
  done: (message: string) => void;
  close: () => void;
}) {
  const { snapshot, action } = intent;
  const target = useDestination(intent);
  const [prune, setPrune] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = () => dialog.current?.close();
  const { pending, failure, submit } = useSubmission(intent, refresh, (message) => {
    done(message);
    dismiss();
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const reason = snapshotChanged(history, snapshot)
    ? "Repository changed. Close and reopen to review the new state."
    : blocked(history!, action);
  const [label, description] = actions[action];
  return (
    <dialog
      ref={dialog}
      aria-label={`${label} options`}
      className="git-sync-dialog"
      onClose={close}
      onCancel={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      <h2>{label}</h2>
      <p>{description}</p>
      <SyncFields intent={intent} disabled={pending || !!failure} target={target} prune={prune} setPrune={setPrune} />
      <UpstreamStatus intent={intent} />
      <SyncStatus pending={pending} problem={failure ?? reason} />
      <footer>
        <button className="btn" disabled={pending} autoFocus onClick={dismiss}>
          {failure ? "Close" : "Cancel"}
        </button>
        {!failure && (
          <button
            className="btn primary"
            disabled={pending || !!reason || (action === "track" && !target.branch)}
            onClick={() => void submit(target.remote, target.branch, prune)}
          >
            {label}
            {prune ? " & prune" : ""}
          </button>
        )}
      </footer>
    </dialog>
  );
}

function SyncStatus({ pending, problem }: { pending: boolean; problem: string | undefined }) {
  if (pending) return <p role="status">Running Git…</p>;
  return (
    problem && (
      <p role="alert" className="view-error">
        {problem}
      </p>
    )
  );
}

function SyncButtons({
  history,
  open,
  disabled,
}: {
  history: WorkspaceHistory;
  open: (next: Intent) => void;
  disabled: boolean;
}) {
  const up = history.sync?.upstream;
  const buttons: Action[] = up ? ["fetch", "pull", "push"] : ["fetch", "track", "publish"];
  return buttons.map((action) => {
    const [label, description, path] = actions[action];
    const count = action === "pull" ? up?.behind : action === "push" ? up?.ahead : null;
    const title = `${label} · ${targetLabel(history)}\n${blocked(history, action) ?? description}`;
    return (
      <button
        key={action}
        aria-label={label}
        aria-description={
          count == null
            ? description
            : `${count} commits ${action === "push" ? "ahead of" : "behind"} the last fetched upstream`
        }
        aria-haspopup="dialog"
        title={title}
        disabled={disabled}
        onClick={() => open({ action, snapshot: history })}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d={path} />
        </svg>
        {label}
        {count != null && (
          <span data-changes={count > 0 || undefined} title="Compared with the last fetched upstream">
            {count}
          </span>
        )}
      </button>
    );
  });
}

function syncSummary(history: WorkspaceHistory | undefined) {
  if (!history) return "";
  if (!history.sync) return "Remote actions unavailable";
  if (!history.sync.remotes.length) return `${targetLabel(history)} · No remote`;
  const up = history.sync.upstream;
  if (up && up.ahead === null) return `${targetLabel(history)} · Fetch to check`;
  return targetLabel(history);
}

function hasRemote(history: WorkspaceHistory | undefined): history is WorkspaceHistory {
  return !!history?.sync?.remotes.length;
}

export function GitSync({ history, busy, error, refresh, afterSync }: Props) {
  const [intent, open] = useState<Intent>();
  const [notice, done] = useState<string>();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => done(undefined), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const summary = error ? "Refresh failed" : (notice ?? syncSummary(history));
  const enabled = hasRemote(history);
  return (
    <div className="git-sync" role="group" aria-label="Remote actions">
      <button
        onClick={refresh}
        aria-label="Refresh changes"
        title="Refresh changes and recapture the selected patch · Local Git state refreshes every 15 seconds"
        disabled={busy}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M14 2v5h-5M14 7a6 6 0 1 0-.5 3" />
        </svg>
      </button>
      {enabled ? <SyncButtons history={history} open={open} disabled={busy || !!error} /> : null}
      <span
        className="git-ellipsis"
        role="status"
        data-notice={!!notice || undefined}
        title={error ?? `${summary} · Counts use the last fetched upstream`}
      >
        {summary}
      </span>
      {intent && (
        <SyncDialog
          history={error ? undefined : history}
          intent={intent}
          refresh={afterSync}
          done={done}
          close={() => open(undefined)}
        />
      )}
    </div>
  );
}
