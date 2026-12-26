import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { changeInstrument, type HostState, type InstrumentChange, type TaskFile } from "./api.ts";
import { Sources } from "./comparison-sources.tsx";
import { fileName, short } from "./views/file-facts.ts";

export type View = InstrumentChange["view"];
type Props = { view: View; file: TaskFile };
type Result = Awaited<ReturnType<typeof changeInstrument>>;
type Draft = NonNullable<Extract<Result, { draft: unknown }>["draft"]>;
type Versions = Extract<Result, { versions: unknown }>;
type Agents = HostState["trajectories"];
type Action = InstrumentChange["action"];

function useChange(view: View) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run(action: Action, receive: (result: Result) => void) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      receive(await changeInstrument(view, action));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
function Replace({ label, busy, commit }: { label: string; busy: boolean; commit: () => void }) {
  const [confirm, setConfirm] = useState(false);
  if (!confirm)
    return (
      <button type="button" className="btn small" disabled={busy} onClick={() => setConfirm(true)}>
        {label}…
      </button>
    );
  return (
    <div className="comparison-actions">
      <span>
        Replace the file for everyone? The current source stays in History. Trust is cleared. Data and past actions
        won’t change.
      </span>
      <button type="button" className="btn small" autoFocus disabled={busy} onClick={() => setConfirm(false)}>
        Cancel
      </button>
      <button type="button" className="btn small primary" disabled={busy} onClick={commit}>
        {label}
      </button>
    </div>
  );
}
function HistorySelect({
  history,
  view,
  busy,
  selected,
  load,
}: {
  history: Versions | undefined;
  view: View;
  busy: boolean;
  selected: string;
  load: (target?: string) => void;
}) {
  const older = history?.versions.filter((v) => v.revision !== view.revision);
  return (
    <div className="comparison-actions">
      <strong>
        Current · <code>{short(view.revision)}</code>
      </strong>
      {older && older.length > 0 && (
        <select
          title="What restoring this version would change"
          aria-label="Compare with saved version"
          value={selected}
          disabled={busy}
          onChange={(e) => load(e.target.value || undefined)}
        >
          {older.map((v) => (
            <option key={v.revision} value={v.revision}>
              {new Date(v.captured).toLocaleString()} · {short(v.revision)} · {v.size.toLocaleString()} B
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
export function History({ view, file }: Props) {
  const { busy, error, run } = useChange(view);
  const [history, setHistory] = useState<Versions>();
  const selected = history?.target ?? "";
  const [done, setDone] = useState(false);
  const load = (target?: string) =>
    run({ kind: "history", target }, (result) => {
      if ("versions" in result && result.versions) {
        setHistory(result);
      }
    });
  useEffect(() => {
    void load();
  }, []);
  return (
    <>
      <HistorySelect {...{ view, history, selected, busy, load }} />
      {busy && <span role="status">Working…</span>}
      {history?.versions.length === 1 && (
        <span>
          No earlier versions yet. The host saves changes it sees, up to 30 distinct sources or 32 MiB. Live data isn’t
          saved.
        </span>
      )}
      {history?.source != null && (
        <>
          <span>Changes if you restore this version</span>
          <Sources
            key={selected}
            before={file.text}
            after={history.source}
            labels={["Current source", "Saved source"]}
          />
          <div className="comparison-actions comparison-advance">
            {done ? (
              <span role="status">Restored. Waiting for the current file…</span>
            ) : (
              <Replace
                key={selected}
                label="Restore version"
                busy={busy}
                commit={() => run({ kind: "restore", target: selected }, () => setDone(true))}
              />
            )}
          </div>
        </>
      )}
      {error && (
        <div className="comparison-actions">
          <span role="alert">{error}</span>
          <button type="button" className="btn small" disabled={busy} onClick={() => load()}>
            Refresh history
          </button>
        </div>
      )}
    </>
  );
}
function Screenshot({ src, label }: { src: string; label: string }) {
  const [zoom, setZoom] = useState(false);
  return (
    <figure>
      <figcaption>{label}</figcaption>
      <button
        type="button"
        className="draft-image"
        aria-label={`Enlarge ${label} screenshot`}
        aria-pressed={zoom}
        onClick={() => setZoom(!zoom)}
      >
        <img src={src} alt={label} />
      </button>
    </figure>
  );
}
function Screenshots({ draft }: { draft: Draft }) {
  if (!draft.after) return null;
  return (
    <details className="draft-images" open>
      <summary>Agent screenshots · offline, not live data</summary>
      <div>
        {draft.before && <Screenshot src={draft.before} label="Before" />}
        <Screenshot src={draft.after} label="Proposal" />
      </div>
    </details>
  );
}
function ProposedSource({ draft, view, file }: Props & { draft: Draft }) {
  const { revision, text } = draft;
  const stale = draft.base !== view.revision;
  return (
    <>
      {stale && (
        <span role="alert">The instrument changed since this request. You can compare but not apply this draft.</span>
      )}
      {draft.error && <span role="alert">{draft.error}</span>}
      {!revision && !draft.error && (
        <span role="status">No proposal yet. Keep using the current version and return here to review.</span>
      )}
      {revision === view.revision && <span>The draft matches the current file.</span>}
      {text !== null && revision !== view.revision && (
        <>
          <Screenshots draft={draft} />
          <Sources before={file.text} after={text} labels={["Current source", "Draft source"]} />
        </>
      )}
    </>
  );
}
function Proposal({
  draft,
  view,
  file,
  busy,
  send,
}: { draft: Draft; busy: boolean; send: (action: Action) => void } & Props) {
  const [discard, setDiscard] = useState(false);
  const { id, revision } = draft;
  const stale = draft.base !== view.revision;
  return (
    <>
      <div className="comparison-actions">
        <strong>
          {draft.agent} · {revision ? "Draft received" : "Draft requested"}
        </strong>
        <button type="button" className="btn small" disabled={busy} onClick={() => send({ kind: "draft" })}>
          Check again
        </button>
      </div>
      <bdi className="draft-words">{draft.request}</bdi>
      <ProposedSource {...{ draft, view, file }} />
      <div className="comparison-actions comparison-advance">
        {discard ? (
          <>
            <span>Discard this draft? This won’t stop the agent.</span>
            <button type="button" className="btn small" autoFocus disabled={busy} onClick={() => setDiscard(false)}>
              Keep
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => send({ kind: "discard", id, revision })}
            >
              Discard draft
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn small" disabled={busy} onClick={() => setDiscard(true)}>
              Discard…
            </button>
            {!stale && revision && revision !== view.revision && (
              <Replace label="Apply draft" busy={busy} commit={() => send({ kind: "apply", id, revision })} />
            )}
          </>
        )}
      </div>
    </>
  );
}
// Scope unsent edits to the same open instrument, across permission and revision remounts.
export const ImprovementText = createContext<{ text: string; agent?: string } | null>(null);
function Request({
  agents,
  maker,
  send,
  busy,
}: {
  agents: Agents;
  maker: string;
  send: (action: Action) => void;
  busy: boolean;
}) {
  const scratch = useContext(ImprovementText)!;
  const [request, setRequest] = useState(scratch.text);
  const [agent, setAgent] = useState(() => scratch.agent ?? agents.find((a) => a.id === maker)?.id ?? "");
  return (
    <>
      <label className="draft-compose">
        What should change?
        <textarea
          value={request}
          rows={4}
          maxLength={8000}
          disabled={busy}
          onChange={(e) => {
            scratch.text = e.target.value;
            setRequest(e.target.value);
          }}
          placeholder="For example, keep my filters when new items arrive."
        />
      </label>
      <div className="comparison-actions">
        <select
          value={agent}
          aria-label="Agent to ask"
          disabled={busy}
          onChange={(e) => {
            scratch.agent = e.target.value;
            setAgent(e.target.value);
          }}
        >
          <option value="">New agent</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn small primary"
          disabled={busy || !request.trim() || (!!agent && !agents.some((a) => a.id === agent))}
          onClick={() => send({ kind: "ask", agent: agent || null, request })}
        >
          Request draft
        </button>
      </div>
      <span className="draft-note">
        The agent gets a copy and your request, not your screen. It keeps its usual workspace access. Review the draft
        here before applying.
      </span>
    </>
  );
}
function draftLabel(draft: Draft | null | undefined) {
  if (!draft) return "Improve";
  return draft.revision ? "Review draft" : "Draft requested";
}
function useDraftLabel(view: View, open: boolean, draft: Draft | null | undefined) {
  const [label, setLabel] = useState("Improve");
  useEffect(() => {
    if (open) return;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const request = ++generation;
      if (document.hidden) return;
      try {
        const result = await changeInstrument(view, { kind: "status" });
        if (request !== generation || !("ready" in result)) return;
        setLabel(result.ready ? "Review draft" : result.pending ? "Draft requested" : "Improve");
        if (result.pending && !result.ready) timer = setTimeout(check, 10000);
      } catch {
        /* Opening always checks again and reports failures. */
      }
    }
    const refresh = () => {
      clearTimeout(timer);
      void check();
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      generation++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [open, view.path, view.owner, draft]);
  return open ? draftLabel(draft) : label;
}
export function Improve({ view, file, agents, maker }: Props & { agents: Agents; maker: string }) {
  const id = useId();
  const close = useRef<HTMLButtonElement>(null);
  const scratch = useContext(ImprovementText)!;
  const [draft, setDraft] = useState<Draft | null>();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useChange(view);
  const label = useDraftLabel(view, open, draft);
  function send(action: Action) {
    void run(action, (result) => {
      if (action.kind === "ask") scratch.text = "";
      if (action.kind === "apply") setDone(true);
      else if ("draft" in result) setDraft(result.draft);
    });
  }
  useEffect(() => {
    if (!draft || draft.revision || draft.error || busy || error || !open) return;
    const timer = setTimeout(() => send({ kind: "draft" }), 4000);
    return () => clearTimeout(timer);
  }, [draft, busy, error, open]);
  return (
    <>
      <button type="button" className="btn small comparison-trigger" popoverTarget={id} title="Improve this instrument">
        {label}
      </button>
      <div
        id={id}
        popover="auto"
        className="view-info-layer view-comparison"
        role="dialog"
        aria-label="Improve this instrument"
        onToggle={(e) => {
          const showing = e.newState === "open";
          setOpen(showing);
          if (showing) {
            close.current?.focus();
            send({ kind: "draft" });
          }
        }}
      >
        <div className="comparison-actions">
          <strong>
            Improve this instrument · <bdi title={view.path}>{fileName(view.path)}</bdi>
          </strong>
          <button type="button" ref={close} className="btn small" popoverTarget={id} popoverTargetAction="hide">
            Close
          </button>
        </div>
        {draft === undefined && busy && <span role="status">Checking for a draft…</span>}
        {draft === null && <Request {...{ agents, maker, send, busy }} />}
        {done && <span role="status">Applied. Waiting for the current file…</span>}
        {open && draft && !done && (
          <Proposal key={`${draft.id}:${draft.revision}`} {...{ draft, view, file, busy, send }} />
        )}
        {error && (
          <div className="comparison-actions">
            <span role="alert">{error}</span>
            {!draft && (
              <button type="button" className="btn small" onClick={() => send({ kind: "draft" })}>
                Check for draft
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
