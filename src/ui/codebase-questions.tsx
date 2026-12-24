import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { codebaseFile, introspect, operation, type HostState, type TrajectoryInfo } from "./api.ts";
import { dirty, type BufferStore } from "./codebase-buffers.ts";
import { AgentPicker } from "./agent-picker.tsx";
import { searchAgents } from "./agent-search.ts";
import { Live, primaryAgents } from "./facts.ts";
import { codebaseAgent } from "./route.ts";
import { startSideThread } from "./side-thread.ts";
import { ForkSharing } from "./network-sharing.tsx";
import { Mark } from "./marks.tsx";
import "./codebase-questions.css";

type Target = { path: string; revision?: string; lines?: [number, number] };
type Question = { id: string; path: string; revision: string; range: string; question: string };
type Index = Map<string, Question[]>;
const fresh = "new";
const opening = "Answer this question without editing. Scope: ";
const marker = "\n\nCodebase question: ";
const prefix = (root: string) => `file:${root.replace(/\/$/, "")}/`;

// Only the agent's first human delivery anchors a question. Later follow-ups, inherited
// messages and text that merely mentions a path must not move the thread.
// Spawn takes a message, not a refs array. Its fixed opening puts the exact
// reference before the question; forks carry it as structured evidence.
const historyQuery = `WITH questions AS (
 SELECT t.value, m.id,
   CASE WHEN substr(m.body,1,length(?4))=?4
     THEN substr(m.body,length(?4)+1,instr(m.body,?1)-length(?4)-1)
     ELSE json_extract(m.refs,'$[0]') END AS ref,
   substr(m.body,instr(m.body,?1)+length(?1),240) AS question
 FROM json_each(?2) t JOIN messages m ON m.id=(
   SELECT d.message_id FROM deliveries d JOIN messages a ON a.id=d.message_id
   WHERE d.trajectory_id=t.value AND a.sender_id IS NULL AND a.kind='message'
   ORDER BY d.message_id LIMIT 1)
 WHERE instr(m.body,?1)>0)
 SELECT value,ref,question FROM questions WHERE instr(ref,?3)=1 ORDER BY id DESC LIMIT 500`;

function questionTarget(relative: string) {
  if (relative.endsWith("/")) return { path: relative, revision: "", range: "" };
  const match = /^(.+)@(sha256:[0-9a-f]{64})(?:#(L\d+-L\d+))?$/.exec(relative);
  if (!match) return;
  return { path: match[1]!, revision: match[2]!, range: match[3] ?? "" };
}

function readQuestion(root: string, [id, ref, question]: unknown[]): Question | undefined {
  if (
    typeof id !== "string" ||
    typeof ref !== "string" ||
    typeof question !== "string" ||
    !ref.startsWith(prefix(root))
  )
    return;
  const target = questionTarget(ref.slice(prefix(root).length));
  if (!target) return;
  return { id, ...target, question: question.split("\n\n")[0]! };
}

function indexQuestions(root: string, rows: unknown[][]) {
  const index: Index = new Map();
  for (const row of rows) {
    const item = readQuestion(root, row);
    if (!item) continue;
    const { path } = item;
    const keys = [path];
    for (let i = path.indexOf("/"); i >= 0 && i < path.length - 1; i = path.indexOf("/", i + 1))
      keys.push(path.slice(0, i + 1));
    for (const key of keys) {
      const group = index.get(key) ?? [];
      group.push(item);
      index.set(key, group);
    }
  }
  return index;
}

function useQuestions(state: HostState, root: string) {
  const threads = useMemo(
    () => JSON.stringify(state.trajectories.filter((t) => t.lastSent).map((t) => t.id)),
    [state.trajectories],
  );
  const [index, setIndex] = useState<Index>(() => new Map());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (threads === "[]") {
      setFailed(false);
      setIndex(new Map());
      return;
    }
    const controller = new AbortController();
    void introspect(historyQuery, controller.signal, [marker, threads, prefix(root), opening]).then(
      (result) => {
        if (controller.signal.aborted) return;
        setFailed("error" in result);
        if ("rows" in result) setIndex(indexQuestions(root, result.rows));
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [threads, root]);
  return { index, failed };
}

export const Questions = createContext<{
  ask: (target: Target) => void;
  index: Index;
  state?: HostState;
  open: (tab: string) => void;
}>({
  open: () => {},
  ask: () => {},
  index: new Map(),
});

export function useCodeQuestions(state: HostState, root: string, store: BufferStore, open: (tab: string) => void) {
  const [target, ask] = useState<Target>();
  const { index, failed } = useQuestions(state, root);
  return {
    value: { ask, index, state, open },
    dialog: target && (
      <QuestionDialog
        state={state}
        root={root}
        store={store}
        target={target}
        history={index.get(target.path) ?? []}
        failed={failed}
        close={() => ask(undefined)}
        open={open}
      />
    ),
  };
}

// Only pin a thread to a line when the displayed bytes still match the question.
// One annotation per ending line keeps repeated questions from pushing the code away.
export function useLineQuestions(path: string, revision: string, visible: boolean) {
  const { index } = useContext(Questions);
  const byLine = useMemo(() => {
    const result = new Map<number, Question>();
    for (const item of index.get(path) ?? []) {
      if (!item.range || item.revision !== revision) continue;
      const line = Number(item.range.split("-L")[1]);
      if (Number.isSafeInteger(line) && line > 0 && !result.has(line)) result.set(line, item);
    }
    return result;
  }, [index, path, revision]);
  const lineAnnotations = useMemo(
    () => [...byLine.keys()].sort((a, b) => a - b).map((lineNumber) => ({ lineNumber })),
    [byLine],
  );
  return {
    lineAnnotations,
    renderAnnotation: ({ lineNumber }: { lineNumber: number }) => {
      const item = byLine.get(lineNumber);
      return visible && item ? <LineQuestion item={item} /> : null;
    },
  };
}

function LineQuestion({ item }: { item: Question }) {
  const { state, open } = useContext(Questions);
  const thread = state?.trajectories.find((agent) => agent.id === item.id);
  if (!thread) return null;
  const name = thread.sideThread ? (thread.parent ?? "Side-Thread") : thread.name;
  return (
    <button
      type="button"
      className="code-line-question"
      contentEditable={false}
      onClick={() => open(`agent:${item.id}`)}
      title={`Open in split · ${item.range} · ${item.question}`}
    >
      <Mark state={state} name={name} size="xs" />
      <b>{name}</b>
      <span>{item.question}</span>
      {thread.last_text ? <span>{thread.last_text.slice(0, 240)}</span> : <span>{thread.state}</span>}
    </button>
  );
}

type Scope = { ref: string; excerpt: string; revision?: string };
function blocked(store: BufferStore, path: string) {
  const tab = store.get(path);
  return Boolean(tab && (dirty(tab) || tab.saving || tab.error));
}

function useScope(root: string, store: BufferStore, target: Target) {
  const [read, setRead] = useState<Scope | { error: string }>();
  const { path, lines, revision } = target;
  const folder = path.endsWith("/");
  const unsafe = blocked(store, path);
  useEffect(() => {
    if (folder || unsafe) return;
    const controller = new AbortController();
    void codebaseFile(root, path, controller.signal).then(
      (file) => {
        if (controller.signal.aborted) return;
        if (revision && revision !== file.revision) return setRead({ error: "File changed. Select the code again." });
        const range = lines ? `#L${lines[0]}-L${lines[1]}` : "";
        const code = lines
          ? file.text
              .split(/\r\n|\r|\n/)
              .slice(lines[0] - 1, lines[1])
              .join("\n")
          : "";
        const excerpt = code.length > 12000 ? `${code.slice(0, 12000)}\n[Selection truncated]` : code;
        setRead({ ref: `${prefix(root)}${path}@${file.revision}${range}`, excerpt, revision: file.revision });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setRead({ error: String(error) });
      },
    );
    return () => controller.abort();
  }, [root, folder, path, revision, lines, unsafe]);
  if (folder) return { ref: prefix(root) + path, excerpt: "" };
  if (unsafe) return { error: "Save or resolve the open draft before asking about this file." };
  const saved = store.get(path)?.file?.revision;
  if (saved && read && "ref" in read && read.revision !== saved)
    return { error: "File changed. Reopen the question to use the new revision." };
  return read;
}

function shortRevision(revision: string) {
  return revision.replace(/^sha256:/, "").slice(0, 10);
}

function History({
  items,
  state,
  show,
  revision,
}: {
  items: Question[];
  state: HostState;
  show: (id: string) => void;
  revision: string | undefined;
}) {
  const agents = useMemo(() => new Map(state.trajectories.map((agent) => [agent.id, agent])), [state]);
  return (
    <section className="code-questions-history" aria-label="Previous questions">
      <h3 className="label">Previous questions · {items.length}</h3>
      {items.map((item) => {
        const agent = agents.get(item.id);
        if (!agent) return null;
        const parent = agent.sideThread ? (agent.parent ?? "Side-Thread") : agent.name;
        return (
          <button type="button" key={item.id} onClick={() => show(item.id)} title="Open in split">
            <span className="code-question-meta">
              <Mark name={parent} state={state} size="xs" />
              <span>{parent}</span> · {agent.state}
              {item.revision && <code title={item.revision}>{shortRevision(item.revision)}</code>}
              {revision && item.revision !== revision && <strong>Different revision</strong>}
            </span>
            <code>
              {item.path} {item.range}
            </code>
            <b>{item.question}</b>
            {agent.last_text && <span className="code-question-preview">{agent.last_text.slice(0, 320)}</span>}
          </button>
        );
      })}
    </section>
  );
}

function defaultSource(agents: TrajectoryInfo[], root: string) {
  const paired = codebaseAgent();
  if (paired === fresh) return fresh;
  return agents.find((a) => a.id === paired)?.id ?? searchAgents(agents, "", root)[0]?.agent.id ?? fresh;
}

function ScopeDetails({ scope }: { scope: ReturnType<typeof useScope> }) {
  if (!scope) return <p role="status">Checking saved revision…</p>;
  if ("error" in scope) return <p role="alert">{scope.error}</p>;
  return (
    <>
      <details>
        <summary>
          {scope.revision ? `Saved revision · ${shortRevision(scope.revision)}` : "Folder path only · no snapshot"}
        </summary>
        <code>{scope.ref}</code>
      </details>
      {scope.excerpt && (
        <pre tabIndex={0} aria-label="Selected code">
          {scope.excerpt}
        </pre>
      )}
    </>
  );
}

function QuestionScope({ target, scope }: { target: Target; scope: ReturnType<typeof useScope> }) {
  const [start, end] = target.lines ?? [];
  return (
    <section className="code-question-scope" aria-label="Question scope">
      <code>
        {target.path}
        {start && ` · L${start}${start !== end ? `–${end}` : ""}`}
      </code>
      <ScopeDetails scope={scope} />
    </section>
  );
}

function canAsk(scope: Scope | undefined, live: boolean, busy: boolean, source: boolean, question: string) {
  return Boolean(scope && live && !busy && source && question.trim());
}

function QuestionNotice({ live, from }: { live: boolean; from: string }) {
  return (
    <>
      <p role="status">
        {!live
          ? "Disconnected. Reconnect to ask."
          : from === fresh
            ? "Starts a new agent in this project without prior context. It’s asked not to edit."
            : "The Side-Thread copies the agent’s context and is asked not to edit."}
      </p>
      {from !== fresh && <ForkSharing id={from} />}
    </>
  );
}

function QuestionStarted({ isNew, open, close }: { isNew: boolean; open: () => void; close: () => void }) {
  return (
    <div className="form">
      <h2 role="status">{isNew ? "New agent started" : "Side-Thread started"}</h2>
      <p>Your question is in a separate conversation. Your π draft hasn’t changed.</p>
      <div className="code-question-actions">
        <button type="button" className="btn" onClick={open}>
          Open in split
        </button>
        <button type="button" className="btn primary" onClick={close} autoFocus>
          Back to code
        </button>
      </div>
    </div>
  );
}

function QuestionForm({
  target,
  root,
  state,
  scope,
  historyCount,
  show,
  close,
}: {
  target: Target;
  root: string;
  state: HostState;
  scope: ReturnType<typeof useScope>;
  historyCount: number;
  show: (id: string) => void;
  close: () => void;
}) {
  const live = useContext(Live);
  const agents = primaryAgents(state);
  const [from, setFrom] = useState(() => defaultSource(agents, root));
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState("");
  const [error, setError] = useState("");
  const ready = scope && "ref" in scope ? scope : undefined;
  const source = agents.find((a) => a.id === from);
  const isNew = from === fresh;
  const canSubmit = canAsk(ready, live, busy, isNew || !!source, question);
  const submit = async () => {
    if (!canSubmit || !ready) return;
    setBusy(true);
    setError("");
    try {
      const excerpt = ready.excerpt ? `\n\nSelected code:\n${ready.excerpt}` : "";
      const body = `${marker.trimStart()}${question.trim()}`;
      const result = isNew
        ? await operation("spawn", { cwd: root, message: `${opening}${ready.ref}\n\n${body}${excerpt}` })
        : await startSideThread({ from, refs: [ready.ref], question: `${body}\n\nScope: ${ready.ref}${excerpt}` });
      if (!result || typeof result.id !== "string") throw new Error("Could not start the conversation.");
      setStarted(result.id);
    } catch (cause) {
      setError(String(cause));
      setBusy(false);
    }
  };
  if (started) return <QuestionStarted isNew={isNew} open={() => show(started)} close={close} />;
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <header>
        <h2>Ask separately</h2>
        {historyCount > 0 && (
          <button
            type="button"
            className="link"
            onClick={(event) =>
              event.currentTarget
                .closest("dialog")
                ?.querySelector<HTMLButtonElement>(".code-questions-history button")
                ?.focus()
            }
          >
            Previous · {historyCount}
          </button>
        )}
        <button type="button" className="codebase-file-more" aria-label="Close question" onClick={close}>
          ×
        </button>
      </header>
      <QuestionScope target={target} scope={scope} />
      <div className="code-question-agent">
        <span className="label">Use context from</span>
        <AgentPicker
          state={state}
          label="Use context from"
          placeholder={isNew ? "New agent · fresh context" : "Choose an agent…"}
          selected={from}
          disabled={busy}
          onSelect={setFrom}
          onNew={() => setFrom(fresh)}
        />
      </div>
      <label>
        Question
        <textarea
          rows={3}
          maxLength={4000}
          value={question}
          disabled={busy}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="What should I know before changing this?"
        />
      </label>
      <QuestionNotice live={live} from={from} />
      {error && <p role="alert">{error}</p>}
      <button className="btn primary" disabled={!canSubmit}>
        {busy ? "Starting…" : isNew ? "Ask new agent" : "Ask in Side-Thread"}
      </button>
    </form>
  );
}

function QuestionDialog({
  state,
  root,
  store,
  target,
  history,
  failed,
  close,
  open,
}: {
  state: HostState;
  root: string;
  store: BufferStore;
  target: Target;
  history: Question[];
  failed: boolean;
  close: () => void;
  open: (tab: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scope = useScope(root, store, target);
  const ready = scope && "ref" in scope ? scope : undefined;
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector("textarea")?.focus();
  }, []);
  const show = (id: string) => {
    if (!dialog.current?.open) return;
    dialog.current.close();
    close();
    open(`agent:${id}`);
  };
  return (
    <dialog ref={dialog} aria-label="Ask separately" className="code-question" onCancel={close}>
      <QuestionForm
        target={target}
        root={root}
        state={state}
        scope={scope}
        historyCount={history.length}
        show={show}
        close={close}
      />
      {failed && <p role="status">Could not load previous questions.</p>}
      {!!history.length && <History state={state} items={history} show={show} revision={ready?.revision} />}
    </dialog>
  );
}
