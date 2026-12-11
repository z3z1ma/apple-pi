import { useState } from "react";
import type { GitRef, WorkspaceHistory } from "../core/workspace-changes.ts";
import { mutateWorkspaceGit } from "./api.ts";
import { GIT_WORKING_COPY_ID } from "./git-history.tsx";
import { GitGlyph } from "./marks.tsx";
import { TreeList, type TreeItem } from "./tree-list.tsx";
import "./git-refs.css";

const kinds = [
  ["local", "Local branches"],
  ["remote", "Remote branches"],
  ["tag", "Tags"],
] as const;

const short = (id: string) => id.slice(0, 8);

type LocalAction = "switch-branch" | "rename-branch" | "delete-branch";
type BranchIntent = { action: "create-branch"; commit: string } | { action: LocalAction; ref: GitRef };
type Editor = { intent: BranchIntent; history: WorkspaceHistory };
type Feedback = { message: string; error?: boolean };

type RefBrowserProps = {
  history: WorkspaceHistory;
  selection: string | null;
  select: (ref: GitRef) => void;
  all: () => void;
  refresh: () => void;
  busy?: boolean;
};

function refItems(history: WorkspaceHistory, matching: GitRef[]): TreeItem[] {
  return kinds.map(([kind, label]) => {
    const refs = matching.filter((ref) => ref.kind === kind);
    return {
      id: kind,
      label,
      detail: String(refs.length),
      children: refs.map((ref) => ({
        id: ref.name,
        label: ref.shortName,
        marker: kind === "tag" ? "◇" : kind === "remote" ? "↗" : "⑂",
        detail: kind === "local" && ref.shortName === history.currentBranch ? "HEAD" : undefined,
      })),
    };
  });
}

function selectedCommit(history: WorkspaceHistory, selection: string | null) {
  // Null and the working-tree row are not revisions. In those cases create from the observed HEAD.
  return selection && selection !== GIT_WORKING_COPY_ID ? selection : history.head;
}

function checkoutRefusal(history: WorkspaceHistory, ref: GitRef) {
  if (ref.shortName === history.currentBranch) return "Already checked out.";
  if (Object.values(history.workingTree).some((n) => n !== 0)) return "Checkout requires a clean working tree.";
  return undefined;
}

function LocalBranchActions({
  history,
  picked,
  disabled,
  open,
}: {
  history: WorkspaceHistory;
  picked: GitRef;
  disabled: boolean;
  open: (intent: BranchIntent) => void;
}) {
  const current = picked.shortName === history.currentBranch;
  const checkoutBlocked = checkoutRefusal(history, picked);
  const action = (name: LocalAction) => open({ action: name, ref: picked });
  return (
    <>
      <div className="git-branch-actions-target" title={picked.name}>
        <span>{picked.shortName}</span>
        {current && <span className="count">HEAD</span>}
      </div>
      <div className="git-branch-actions-buttons">
        <button className="btn small" disabled={disabled || !!checkoutBlocked} onClick={() => action("switch-branch")}>
          Checkout…
        </button>
        <button className="btn small" disabled={disabled} onClick={() => action("rename-branch")}>
          Rename…
        </button>
        <button className="btn small" disabled={disabled || current} onClick={() => action("delete-branch")}>
          Delete…
        </button>
      </div>
      {checkoutBlocked && !current && <p className="fact-line">{checkoutBlocked}</p>}
    </>
  );
}

const confirmation = {
  "create-branch": "Create branch",
  "switch-branch": "Checkout branch",
  "rename-branch": "Rename branch",
  "delete-branch": "Delete branch",
};

function BranchTarget({ intent, history }: { intent: BranchIntent; history: WorkspaceHistory }) {
  if (intent.action === "create-branch")
    return (
      <p className="fact-line">
        From{" "}
        <code title={intent.commit}>
          {intent.commit === history.head ? "HEAD · " : ""}
          {short(intent.commit)}
        </code>
        . Keeps the current checkout.
      </p>
    );
  return (
    <div className="git-branch-target">
      <code title={intent.ref.name}>{intent.ref.shortName}</code>
      <span className="count" title={intent.ref.commit}>
        {short(intent.ref.commit)}
      </span>
      {intent.action === "switch-branch" && (
        <p className="fact-line">Changes the shared working tree. Requires it to be clean.</p>
      )}
      {intent.action === "delete-branch" && (
        <p className="fact-line">Delete only if Git considers the branch merged. No force delete.</p>
      )}
    </div>
  );
}

function nameRefused(intent: BranchIntent, name: string) {
  if (intent.action === "rename-branch") return !name.trim() || name === intent.ref.shortName;
  return intent.action === "create-branch" && !name.trim();
}

function BranchForm({
  editor,
  disabled,
  stale,
  submitting,
  cancel,
  submit,
}: {
  editor: Editor;
  disabled: boolean;
  stale: boolean;
  submitting: boolean;
  cancel: () => void;
  submit: (name: string) => void;
}) {
  const { intent, history } = editor;
  const [name, setName] = useState(intent.action === "rename-branch" ? intent.ref.shortName : "");
  const nameRequired = intent.action === "rename-branch" || intent.action === "create-branch";
  const blocked = disabled || stale;
  return (
    <form
      className="git-branch-form"
      aria-label={confirmation[intent.action]}
      onSubmit={(event) => {
        event.preventDefault();
        submit(name);
      }}
    >
      <h3>{confirmation[intent.action]}</h3>
      <BranchTarget intent={intent} history={history} />
      {nameRequired && (
        <label>
          Branch name
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="topic/new-branch"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={blocked}
            required
          />
        </label>
      )}
      {stale && (
        <p role="alert" className="fact-line">
          Selection or repository state changed. Cancel and reopen.
        </p>
      )}
      <div className="git-branch-actions-buttons">
        <button className="btn small primary" type="submit" disabled={blocked || nameRefused(intent, name)}>
          {confirmation[intent.action]}
        </button>
        <button className="btn small" type="button" disabled={submitting} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

async function runBranchIntent(editor: Editor, name: string): Promise<Feedback> {
  const { intent } = editor;
  const expected = editor.history.mutationState;
  if (!expected) throw new Error("No current Git mutation snapshot. Refresh first.");
  if (intent.action === "create-branch") {
    await mutateWorkspaceGit({ expected, action: intent.action, name, startCommit: intent.commit });
    return { message: `Created ${name} without checking it out.` };
  }
  const local = { expected, name: intent.ref.shortName, commit: intent.ref.commit };
  if (intent.action === "rename-branch") {
    await mutateWorkspaceGit({ ...local, action: intent.action, newName: name });
    return { message: `Renamed ${local.name} to ${name}.` };
  }
  await mutateWorkspaceGit({ ...local, action: intent.action });
  return { message: intent.action === "switch-branch" ? `Checked out ${local.name}.` : `Deleted ${local.name}.` };
}

type BranchOperationsProps = {
  history: WorkspaceHistory;
  selection: string | null;
  picked: GitRef | undefined;
  busy: boolean;
  refresh: () => void;
  renamePick: (name: string) => void;
};

function intentMatches(intent: BranchIntent, base: string | null, picked: GitRef | undefined) {
  if (intent.action === "create-branch") return intent.commit === base;
  return intent.ref.name === picked?.name && intent.ref.commit === picked.commit;
}

function useBranchOperations({ history, selection, picked, busy, refresh, renamePick }: BranchOperationsProps) {
  const [editor, setEditor] = useState<Editor>();
  const [submitting, setSubmitting] = useState(false);
  const [usedSnapshot, setUsedSnapshot] = useState<WorkspaceHistory>();
  const [feedback, setFeedback] = useState<Feedback>();
  const base = selectedCommit(history, selection);
  const disabled = busy || submitting || usedSnapshot === history || !history.mutationState;
  const stale = !!editor && (editor.history !== history || !intentMatches(editor.intent, base, picked));
  const open = (intent: BranchIntent) => {
    setFeedback(undefined);
    setEditor({ intent, history });
  };
  const submit = async (name: string) => {
    if (!editor || disabled || stale || nameRefused(editor.intent, name)) return;
    setSubmitting(true);
    setFeedback(undefined);
    try {
      setFeedback(await runBranchIntent(editor, name));
      if (editor.intent.action === "rename-branch") renamePick(`refs/heads/${name}`);
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      setUsedSnapshot(editor.history);
      setSubmitting(false);
      setEditor(undefined);
      refresh();
    }
  };
  return { editor, open, submit, cancel: () => setEditor(undefined), feedback, submitting, base, disabled, stale };
}

function BranchFeedback({ submitting, feedback }: { submitting: boolean; feedback: Feedback | undefined }) {
  if (submitting)
    return (
      <p role="status" className="fact-line">
        Updating branch…
      </p>
    );
  if (feedback)
    return (
      <p className={feedback.error ? "view-error" : "fact-line"} role={feedback.error ? "alert" : "status"}>
        {feedback.message}
      </p>
    );
  return null;
}

function BranchOperations(props: BranchOperationsProps) {
  const { history, picked } = props;
  const { editor, open, submit, cancel, feedback, submitting, base, disabled, stale } = useBranchOperations(props);
  const actionsDisabled = disabled || !!editor;
  return (
    <section className="git-branch-actions" aria-label="Branch operations">
      <button
        className="btn small"
        disabled={actionsDisabled || !base}
        onClick={() => base && open({ action: "create-branch", commit: base })}
      >
        + New branch…
      </button>
      {picked && <LocalBranchActions history={history} picked={picked} disabled={actionsDisabled} open={open} />}
      {!picked && !editor && <p className="fact-line">Select a local branch to manage it.</p>}
      {!history.mutationState && (
        <p className="fact-line">Operations unavailable. Refresh to obtain the current Git state.</p>
      )}
      {editor && (
        <BranchForm
          editor={editor}
          disabled={disabled}
          stale={stale}
          submitting={submitting}
          cancel={cancel}
          submit={(name) => void submit(name)}
        />
      )}
      <BranchFeedback submitting={submitting} feedback={feedback} />
    </section>
  );
}

export function RefBrowser({ history, selection, select, all, refresh, busy = false }: RefBrowserProps) {
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState(["local", "remote"]);
  const [pickedRef, setPickedRef] = useState<string>();
  const query = filter.trim().toLowerCase();
  const matching = history.refs.filter((ref) => ref.shortName.toLowerCase().includes(query));
  const picked = matching.find((ref) => ref.name === pickedRef && ref.commit === selection);
  const chosen = picked ?? matching.find((ref) => ref.commit === selection);
  const pick = (name: string) => {
    const ref = matching.find((r) => r.name === name);
    if (ref) {
      setPickedRef(name);
      select(ref);
    } else setExpanded((old) => (old.includes(name) ? old.filter((id) => id !== name) : [...old, name]));
  };
  return (
    <nav className="git-refs" aria-label="Git references">
      <header className="git-pane-title">
        <span>References</span>
        <span className="count">
          {history.refs.length}
          {history.refsTruncated ? "+" : ""}
        </span>
      </header>
      <BranchOperations
        history={history}
        selection={selection}
        picked={picked?.kind === "local" ? picked : undefined}
        busy={busy}
        refresh={refresh}
        renamePick={setPickedRef}
      />
      <div className="git-search">
        <input
          type="search"
          placeholder="Filter refs…"
          aria-label="Filter Git references"
          value={filter}
          onChange={(e) => {
            if (!filter && e.target.value) setExpanded(kinds.map(([kind]) => kind));
            setFilter(e.target.value);
          }}
        />
      </div>
      <button className="git-ref-all" onClick={all} aria-current={!history.scope ? "true" : undefined}>
        <GitGlyph /> All branches
      </button>
      <TreeList
        label="Branches and tags"
        items={refItems(history, matching)}
        selected={chosen?.name}
        onSelect={pick}
        expanded={expanded}
        onExpandedChange={setExpanded}
      />
      {history.refsTruncated && <p className="fact-line git-no-refs">Reference list limited.</p>}
    </nav>
  );
}
