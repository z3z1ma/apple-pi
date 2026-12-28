import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { sameMutationState, type GitRef, type WorkspaceHistory } from "../core/workspace-changes.ts";
import { mutateWorkspaceGit } from "./api.ts";
import { useViewRoot } from "./view-root.ts";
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
} & ({ readOnly: true } | { readOnly?: false; all: () => void; refresh: () => void; busy?: boolean });

// Only remote HEAD supplies a declared default. Otherwise promote one conventional
// name, never a nested branch such as feature/main or another ref at the same tip.
function defaultFirst(branches: GitRef[], prefix: string) {
  const head = prefix ? branches.find((ref) => ref.shortName === `${prefix}HEAD`) : undefined;
  const preferred = head?.symbolicTarget
    ? branches.find((ref) => ref.name === head.symbolicTarget)
    : (branches.find((ref) => ref.shortName === `${prefix}main`) ??
      branches.find((ref) => ref.shortName === `${prefix}master`));
  const first = new Set<GitRef>();
  if (head) first.add(head);
  if (preferred) first.add(preferred);
  return [...first, ...branches.filter((ref) => !first.has(ref))];
}

function orderedRefs(refs: GitRef[]) {
  const local = refs.filter((ref) => ref.kind === "local");
  const remotes = Map.groupBy(
    refs.filter((ref) => ref.kind === "remote"),
    (ref) => ref.shortName.slice(0, ref.shortName.indexOf("/") + 1),
  );
  return [
    ...defaultFirst(local, ""),
    ...Array.from(remotes).flatMap(([prefix, branches]) => defaultFirst(branches, prefix)),
    ...refs.filter((ref) => ref.kind === "tag"),
  ];
}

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
        accessibleLabel: `${ref.shortName} · ${short(ref.commit)}${kind === "local" && ref.shortName === history.currentBranch ? " · HEAD" : ""}`,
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
  if (Object.values(history.workingTree).includes(null))
    return "Cannot verify a clean working tree. Refresh before checkout.";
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
  const blocked = disabled || !!picked.symbolicTarget;
  const action = (name: LocalAction) => open({ action: name, ref: picked });
  return (
    <>
      <div className="git-branch-actions-target" title={picked.name}>
        <span dir="auto">{picked.shortName}</span>
        {current && <span className="count">HEAD</span>}
      </div>
      <div className="git-branch-actions-buttons">
        <button
          data-branch-action="switch-branch"
          className="btn small"
          disabled={blocked || !!checkoutBlocked}
          onClick={() => action("switch-branch")}
        >
          Checkout…
        </button>
        <button
          data-branch-action="rename-branch"
          className="btn small"
          disabled={blocked}
          onClick={() => action("rename-branch")}
        >
          Rename…
        </button>
        <button
          data-branch-action="delete-branch"
          className="btn small"
          disabled={blocked || current || !history.head}
          onClick={() => action("delete-branch")}
        >
          Delete…
        </button>
      </div>
      {picked.symbolicTarget ? (
        <p className="fact-line">
          Symbolic branch · read-only. Points to <bdi>{picked.symbolicTarget}</bdi>.
        </p>
      ) : (
        checkoutBlocked && !current && <p className="fact-line">{checkoutBlocked}</p>
      )}
    </>
  );
}

const confirmation = {
  "create-branch": "Create branch",
  "switch-branch": "Checkout branch",
  "rename-branch": "Rename branch",
  "delete-branch": "Delete branch",
};

const effect = {
  "create-branch": "Creates a local branch without switching.",
  "switch-branch": "Switches this working tree to the selected branch.",
  "rename-branch": "Renames the local branch only.",
  "delete-branch": "Deletes only the local branch. It must be merged into HEAD and not checked out in any worktree.",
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
      </p>
    );
  return (
    <div className="git-branch-target">
      <code dir="auto" title={intent.ref.name}>
        {intent.ref.shortName}
      </code>
      <span className="count" title={intent.ref.commit}>
        {short(intent.ref.commit)}
      </span>
    </div>
  );
}

function nameRefused(intent: BranchIntent, name: string) {
  if (intent.action === "rename-branch") return !name.trim() || name === intent.ref.shortName;
  return intent.action === "create-branch" && !name.trim();
}

function branchSyntaxError(name: string) {
  if (name.length > 1024) return "Use at most 1,024 characters.";
  if (name.startsWith("refs/")) return "Enter just the branch name, without the refs/ prefix.";
  if (["HEAD", "@"].includes(name) || name.startsWith("-")) return "Choose a different branch name.";
  if (/[ ~^:?*[\\]/.test(name)) return "Spaces and these characters are not allowed: ~ ^ : ? * [ \\";
  if (/\.\.|@\{|\.$/.test(name)) return "Avoid .., @{ and trailing dots.";
  if (name.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock")))
    return "Each part between slashes needs a name that doesn't start with . or end in .lock.";
  return undefined;
}

// Catch common mistakes before closing a draft. Git still checks the complete,
// current set of refs (the browser may only have the first page).
function branchNameError({ intent, history }: Editor, name: string) {
  if (intent.action !== "create-branch" && intent.action !== "rename-branch") return;
  if (!name || (intent.action === "rename-branch" && intent.ref.shortName === name)) return;
  const error = branchSyntaxError(name);
  if (error) return error;
  if (history.refs.some((ref) => ref.kind === "local" && ref.shortName === name))
    return "That local branch already exists.";
  return undefined;
}

function cancelOnEscape(event: KeyboardEvent, submitting: boolean, cancel: () => void) {
  if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  if (!submitting) cancel();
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
  const errorId = useId();
  const error = branchNameError(editor, name);
  const canSubmit = !blocked && !error && !nameRefused(intent, name);
  return (
    <form
      className="git-branch-form"
      aria-label={confirmation[intent.action]}
      onKeyDown={(event) => cancelOnEscape(event, submitting, cancel)}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) submit(name);
      }}
    >
      <h3>{confirmation[intent.action]}</h3>
      <BranchTarget intent={intent} history={history} />
      <p className="git-branch-effect">{effect[intent.action]}</p>
      {nameRequired && (
        <label>
          Branch name
          <input
            type="text"
            autoFocus
            autoCapitalize="none"
            autoCorrect="off"
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="topic/new-branch"
            value={name}
            onFocus={(event) => {
              if (intent.action === "rename-branch" && name === intent.ref.shortName) event.target.select();
            }}
            onChange={(event) => setName(event.target.value)}
            disabled={blocked}
            required
          />
        </label>
      )}
      {error && (
        <p id={errorId} role="alert">
          {error}
        </p>
      )}
      {stale && (
        <p role="alert" className="fact-line">
          Selection or repository state changed. Cancel and reopen to review the new target.
        </p>
      )}
      <div className="git-branch-actions-buttons">
        <button className="btn small primary" data-confirm={intent.action} type="submit" disabled={!canSubmit}>
          {confirmation[intent.action]}
        </button>
        <button className="btn small" type="button" autoFocus={!nameRequired} disabled={submitting} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

async function runBranchIntent(root: string, editor: Editor, name: string): Promise<Feedback> {
  const { intent } = editor;
  const expected = editor.history.mutationState;
  if (!expected) throw new Error("No current Git mutation snapshot. Refresh first.");
  if (intent.action === "create-branch") {
    await mutateWorkspaceGit(root, { expected, action: intent.action, name, startCommit: intent.commit });
    return { message: `Created ${name}.` };
  }
  const local = { expected, name: intent.ref.shortName, commit: intent.ref.commit };
  if (intent.action === "rename-branch") {
    await mutateWorkspaceGit(root, { ...local, action: intent.action, newName: name });
    return { message: `Renamed ${local.name} to ${name}.` };
  }
  await mutateWorkspaceGit(root, { ...local, action: intent.action });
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
  const root = useViewRoot();
  const [editor, setEditor] = useState<Editor>();
  const pending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [usedSnapshot, setUsedSnapshot] = useState<WorkspaceHistory>();
  const [feedback, setFeedback] = useState<Feedback>();
  const base = selectedCommit(history, selection);
  const disabled = busy || submitting || usedSnapshot === history || !history.mutationState;
  const stale =
    !!editor &&
    (!sameMutationState(editor.history.mutationState, history.mutationState) ||
      !intentMatches(editor.intent, base, picked));
  const open = (intent: BranchIntent) => {
    setFeedback(undefined);
    setEditor({ intent, history });
  };
  const submit = async (name: string) => {
    if (
      !editor ||
      pending.current ||
      disabled ||
      stale ||
      nameRefused(editor.intent, name) ||
      branchNameError(editor, name)
    )
      return;
    pending.current = true;
    setSubmitting(true);
    setFeedback(undefined);
    try {
      setFeedback(await runBranchIntent(root, editor, name));
      if (editor.intent.action === "rename-branch") renamePick(`refs/heads/${name}`);
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      pending.current = false;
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
      <p
        data-branch-result
        tabIndex={-1}
        className={feedback.error ? "view-error" : "fact-line"}
        role={feedback.error ? "alert" : "status"}
      >
        {feedback.message}
      </p>
    );
  return null;
}

function BranchOperations(props: BranchOperationsProps & { children: ReactNode }) {
  const { history, picked } = props;
  const { editor, open, submit, cancel, feedback, submitting, base, disabled, stale } = useBranchOperations(props);
  const actionsDisabled = disabled || !!editor;
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const status = panel.current?.querySelector<HTMLElement>("[data-branch-result]");
    // Report late results without moving focus if the user has moved elsewhere.
    if (feedback && document.activeElement === document.body) status?.focus();
  }, [feedback]);
  const dismiss = () => {
    const action = editor?.intent.action;
    cancel();
    requestAnimationFrame(() => {
      const opener = panel.current?.querySelector<HTMLButtonElement>(`button[data-branch-action="${action}"]:enabled`);
      (opener ?? panel.current?.querySelector("input"))?.focus();
    });
  };
  return (
    <section ref={panel} className="git-branch-actions" aria-label="Branch operations">
      <div className="git-search">
        {props.children}
        <button
          data-branch-action="create-branch"
          title="New branch…"
          aria-label="+ New branch…"
          className="btn small"
          disabled={actionsDisabled || !base}
          onClick={() => base && open({ action: "create-branch", commit: base })}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
            <path d="M8 2v12M2 8h12" />
          </svg>
          <span>New</span>
        </button>
      </div>
      {!editor && picked && (
        <LocalBranchActions history={history} picked={picked} disabled={actionsDisabled} open={open} />
      )}
      {!history.mutationState && <p className="fact-line">Git state unavailable. Refresh to retry.</p>}
      {history.mutationState && !base && <p className="fact-line">Select a commit to create a branch.</p>}
      {editor && (
        <BranchForm
          editor={editor}
          disabled={disabled}
          stale={stale}
          submitting={submitting}
          cancel={dismiss}
          submit={(name) => void submit(name)}
        />
      )}
      <BranchFeedback submitting={submitting} feedback={feedback} />
    </section>
  );
}

type RefKind = GitRef["kind"] | "all";

function RefFilters({
  history,
  active,
  change,
  count,
  filtering,
}: {
  history: WorkspaceHistory;
  active: RefKind;
  change: (kind: RefKind) => void;
  count: number;
  filtering: boolean;
}) {
  const total = history.refs.length;
  return (
    <>
      {(total > 50 || active !== "all") && (
        <div className="git-ref-kinds" role="group" aria-label="Filter by reference type">
          {(["all", "local", "remote", "tag"] as const).map((kind) => (
            <button type="button" key={kind} aria-pressed={active === kind} onClick={() => change(kind)}>
              {{ all: "All", local: "Local", remote: "Remote", tag: "Tags" }[kind]}
            </button>
          ))}
        </div>
      )}
      {(filtering || history.refsTruncated) && (
        <p className="git-ref-count" role="status">
          {filtering ? `${count} of ${total} refs` : `First ${total} refs`}
          {history.refsTruncated && " loaded"}
        </p>
      )}
    </>
  );
}

function browseRefs(input: HTMLInputElement) {
  const tree = input.closest(".git-refs")?.querySelector<HTMLElement>("[role=tree]");
  tree?.focus({ preventScroll: true });
  tree?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
}

function preferredMatch(refs: GitRef[], literal: string, query: string) {
  return (
    refs.find((ref) => ref.name === literal) ??
    refs.find((ref) => ref.shortName === literal) ??
    refs.find((ref) => ref.name.toLowerCase() === query || ref.shortName.toLowerCase() === query) ??
    refs[0]!
  );
}

function filterKeys(
  event: KeyboardEvent<HTMLInputElement>,
  query: string,
  refs: GitRef[],
  pick: (name: string) => void,
  clear: () => void,
) {
  if (event.nativeEvent.isComposing || [event.altKey, event.metaKey, event.ctrlKey, event.shiftKey].some(Boolean))
    return;
  if (event.key === "Escape" && event.currentTarget.value) clear();
  else if (event.key === "Enter" && query && refs.length) {
    pick(preferredMatch(refs, event.currentTarget.value.trim(), query).name);
  } else if (event.key === "ArrowDown" && refs.length) {
    browseRefs(event.currentTarget);
  } else return;
  event.preventDefault();
  event.stopPropagation();
}

function matchingSelection(
  history: WorkspaceHistory,
  matching: GitRef[],
  pickedRef: string | undefined,
  selection: string | null,
) {
  // A tag and a branch can share a tip. Filtering the picked ref out must not
  // transfer its selection (or its branch actions) to a different name.
  const exact = history.refs.find((ref) => ref.name === pickedRef && ref.commit === selection);
  const picked = exact && matching.includes(exact) ? exact : undefined;
  const chosen = exact ? picked : matching.find((ref) => ref.commit === selection);
  return { picked, chosen };
}

function useRefFilter(history: WorkspaceHistory) {
  const [filter, setFilter] = useState("");
  const groups = useState(["local", "remote", "tag"]);
  const filteredGroups = useState(groups[0]);
  const [kind, setKind] = useState<RefKind>("all");
  const query = filter.trim().toLowerCase();
  const filtering = !!query || kind !== "all";
  const [expanded, setExpanded] = filtering ? filteredGroups : groups;
  const ordered = useMemo(() => orderedRefs(history.refs), [history.refs]);
  const matching = useMemo(
    () =>
      ordered.filter(
        (ref) =>
          (kind === "all" || ref.kind === kind) &&
          (ref.shortName.toLowerCase().includes(query) ||
            ref.commit.startsWith(query) ||
            (query.startsWith("refs/") && ref.name.toLowerCase().includes(query))),
      ),
    [ordered, query, kind],
  );
  function changeFilter(value: string, nextKind = kind) {
    filteredGroups[1](kinds.map(([id]) => id));
    setFilter(value);
    setKind(nextKind);
  }
  return {
    filter,
    changeFilter,
    kind,
    changeKind: (next: RefKind) => changeFilter(filter, next),
    query,
    filtering,
    expanded,
    setExpanded,
    matching,
  };
}

export function RefBrowser(props: RefBrowserProps) {
  const { history, selection, select } = props;
  const [pickedRef, setPickedRef] = useState<string>();
  const { filter, changeFilter, kind, changeKind, query, filtering, expanded, setExpanded, matching } =
    useRefFilter(history);
  const { picked, chosen } = matchingSelection(history, matching, pickedRef, selection);
  const results = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [query, kind]);
  // Opening the local commands shrinks the list after TreeList has already scrolled.
  useLayoutEffect(() => {
    if (!picked) return;
    const list = results.current;
    const row = list?.querySelector('[role="treeitem"][aria-selected="true"]');
    if (!list || !row) return;
    const bounds = list.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
    else if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top;
  }, [picked?.name, filtering]);
  const pick = (name: string) => {
    const ref = matching.find((r) => r.name === name);
    if (ref) {
      if (!expanded.includes(ref.kind)) setExpanded([...expanded, ref.kind]);
      setPickedRef(name);
      select(ref);
    } else setExpanded((old) => (old.includes(name) ? old.filter((id) => id !== name) : [...old, name]));
  };
  const search = (
    <input
      type="search"
      placeholder="Filter refs"
      aria-label="Filter Git references"
      value={filter}
      autoCorrect="off"
      autoCapitalize="none"
      spellCheck={false}
      autoComplete="off"
      title="Filter by name or commit prefix · Enter to view · ↓ Browse · Esc Clear"
      onKeyDown={(event) => filterKeys(event, query, matching, pick, () => changeFilter(""))}
      onChange={(e) => changeFilter(e.target.value)}
    />
  );
  return (
    <nav className="git-refs" aria-label="Git references">
      {props.readOnly ? (
        <div className="git-search">{search}</div>
      ) : (
        <BranchOperations
          history={history}
          selection={selection}
          picked={picked?.kind === "local" ? picked : undefined}
          busy={!!props.busy}
          refresh={props.refresh}
          renamePick={setPickedRef}
        >
          {search}
        </BranchOperations>
      )}
      <RefFilters history={history} active={kind} count={matching.length} filtering={filtering} change={changeKind} />
      <div
        ref={results}
        className="git-ref-results"
        onFocus={(event) => {
          if (event.target.matches('[role="tree"]:focus-visible'))
            event.target.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
        }}
      >
        {!props.readOnly && (
          <button className="git-ref-all" onClick={props.all} aria-current={!history.scope ? "true" : undefined}>
            <GitGlyph /> All branches
          </button>
        )}
        {matching.length ? (
          <TreeList
            label="Branches and tags"
            items={refItems(history, matching).filter((item) => !filtering || item.children?.length)}
            selected={chosen?.name}
            onSelect={pick}
            expanded={expanded}
            onExpandedChange={setExpanded}
          />
        ) : (
          <p className="git-no-refs" role="status">
            {history.refsTruncated ? "No matches in loaded refs." : "No matching refs."}
          </p>
        )}
      </div>
    </nav>
  );
}
