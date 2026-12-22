import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { models, type HostState } from "./api.ts";
import type { Fresh } from "./drafts.ts";
import { EFFORTS } from "./model-efforts.ts";
import { networkPeer } from "./network-scope.ts";
import { chooseMachine } from "./remote-start.tsx";
import "./new-spawn.css";

function modelTitle(id: string) {
  const name = id.split("/").pop() || id;
  return name.replace(
    /^gpt-(\d+(?:\.\d+)*)(.*)$/i,
    (_, version: string, edition: string) =>
      `GPT-${version}${edition.replace(/-(\w)/g, (_, c: string) => ` ${c.toUpperCase()}`)}`,
  );
}

// Restored values must not look like (or silently fall back to) the first option.
// Model IDs are free text: the catalog is a list of suggestions, not an allowlist.
export function spawnIssues(state: HostState, fresh: Fresh | null, task: number | null) {
  return {
    task: task !== null && !state.tasks.some((t) => t.id === task),
    effort: Boolean(fresh?.effort && !EFFORTS.includes(fresh.effort)),
    directory: Boolean(fresh && !fresh.cwd),
  };
}

type SpawnProps = {
  state: HostState;
  fresh: Fresh | null;
  separate: boolean;
  change: (f: Fresh) => void;
  task: number | null;
  setTask: (id: number | null) => void;
  directory: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
  stash: ReactNode;
  park: (() => void) | undefined;
  close: () => void;
  back: () => void;
};

function isSetupKey(e: KeyboardEvent<HTMLElement>) {
  // The message editor owns its shortcuts. Keep stash available from
  // the setup fields too, without intercepting picker or IME input.
  if (e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof Element)) return false;
  return Boolean(e.target.closest(".spawn-details, .spawn-models")) && !e.target.closest("[popover]");
}

export function NewSpawn({
  state,
  fresh,
  change,
  task,
  setTask,
  directory,
  children,
  toolbar,
  stash,
  park,
  close,
  back,
  separate,
}: SpawnProps) {
  const modelFields = useSpawnModels(fresh);
  const issues = spawnIssues(state, fresh, task);
  const id = useId();
  const closeLabel = separate ? "Close and keep this draft" : "Remove new agent from this draft";
  return (
    <>
      <aside className="spawn-stash">
        <h1>{fresh ? "New agent" : "Saved prompt"}</h1>
        {stash}
        <button type="button" onClick={back}>
          ← Back to Nucleus
        </button>
      </aside>
      <header className="spawn-heading">
        <h2>
          {fresh ? "Start a conversation" : "Send without starting an agent"}
          {separate && <small>Kept in this tab · Reopen with +</small>}
        </h2>
        <button
          type="button"
          className="btn"
          disabled={!park}
          onClick={park}
          title="Stash draft (⌘/Ctrl+S)"
          aria-keyshortcuts="Meta+S Control+S"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M1 2h14v3H1zM2 5v9h12V5M6 8h4" />
          </svg>
          Stash draft
        </button>
        <button type="button" aria-label={closeLabel} title={closeLabel} onClick={close}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden="true"
          >
            <path d="M3 3l10 10M3 13 13 3" />
          </svg>
        </button>
      </header>
      <section
        className="spawn-scroll"
        onKeyDown={(e) => {
          if (!isSetupKey(e)) return;
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
          if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
            e.preventDefault();
            park?.();
          }
        }}
      >
        <div className="spawn-content">
          <details className="spawn-compact-stash">
            <summary>Prompt stash</summary>
            {stash}
          </details>
          {issues.task && (
            <p className="spawn-issue" id={`${id}-task`} role="alert">
              Task #{task} is unavailable.{" "}
              {fresh ? (
                "Choose another task or select No task."
              ) : (
                <button className="link" type="button" onClick={() => setTask(null)}>
                  Remove task
                </button>
              )}
            </p>
          )}
          {fresh && (
            <>
              <SpawnDetails
                state={state}
                fresh={fresh}
                change={change}
                directory={directory}
                task={task}
                setTask={setTask}
                id={id}
                issues={issues}
              />
              <SpawnModels state={state} fresh={fresh} change={change} id={id} issues={issues} {...modelFields} />
            </>
          )}
          <h3>{fresh ? "First message" : "Message"}</h3>
          {children}
        </div>
      </section>
      <footer className="spawn-footer">
        <div className="spawn-content">{toolbar}</div>
      </footer>
    </>
  );
}

type SetupProps = { id: string; issues: ReturnType<typeof spawnIssues> };

function SpawnTask({ state, task, setTask, issues, id }: Pick<SpawnProps, "state" | "task" | "setTask"> & SetupProps) {
  return (
    <label>
      Record prompt on task
      <select
        aria-invalid={issues.task || undefined}
        aria-describedby={issues.task ? `${id}-task` : undefined}
        title="Also record this first message on a task"
        value={task ?? ""}
        onChange={(e) => setTask(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">No task</option>
        {issues.task && task !== null && (
          <option value={task} disabled>
            #{task} · Unavailable
          </option>
        )}
        {state.tasks.map((t) => (
          <option key={t.id} value={t.id}>
            #{t.id} {t.title}
          </option>
        ))}
      </select>
    </label>
  );
}

function SpawnDetails({
  state,
  fresh,
  change,
  directory,
  task,
  setTask,
  issues,
  id,
}: Pick<SpawnProps, "state" | "change" | "directory" | "task" | "setTask"> & SetupProps & { fresh: Fresh }) {
  return (
    <>
      <div className="spawn-details">
        <label>
          {fresh.additionalModels?.length ? "Name for first agent" : "Name"}
          <input
            name="name"
            value={fresh.name}
            placeholder="Choose automatically"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => change({ ...fresh, name: e.target.value })}
          />
        </label>
        <div>
          Machine
          <button
            type="button"
            className="spawn-select"
            aria-label={`Machine: ${state.host.hostname}`}
            aria-haspopup="dialog"
            title={state.host.hostname}
            disabled={!state.network || Boolean(networkPeer)}
            onClick={() => chooseMachine(() => undefined)}
          >
            <span>{state.host.hostname}</span>
          </button>
        </div>
        <div>
          Working directory
          <div className="spawn-select spawn-directory">
            <span>{fresh.cwd?.split("/").pop() || fresh.cwd || "Choose directory"}</span>
            {directory}
          </div>
        </div>
        <SpawnTask state={state} task={task} setTask={setTask} issues={issues} id={id} />
      </div>
      {issues.directory ? (
        <p className="spawn-issue" role="alert">
          Choose a working directory to start the agent.
        </p>
      ) : (
        <p className="spawn-path">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M1.5 3h5l2 2h6v8h-13z" />
          </svg>
          <bdi>{fresh.cwd}</bdi>
        </p>
      )}
    </>
  );
}

type Catalog = Awaited<ReturnType<typeof models>>;

function modelSpecs(m: Catalog[number]) {
  const price = (n: number | null) => (n === null ? "?" : `$${n}`);
  const rates =
    m.input_price === null && m.output_price === null
      ? "Pricing unavailable"
      : `${price(m.input_price)} in · ${price(m.output_price)} out per 1M tokens`;
  return `${m.context_window.toLocaleString()} context · ${rates}`;
}

// Mirror findModel's exact-first, unique-suffix lookup for display only.
// The host still resolves the original free-text ID at launch.
function modelInfo(catalog: Catalog, model: string, fallback: string) {
  const wanted = (model || fallback).trim().toLowerCase();
  const exact = catalog.find((m) => m.model.toLowerCase() === wanted);
  const matches = exact ? [exact] : catalog.filter((m) => m.model.toLowerCase().endsWith(`/${wanted}`));
  if (matches.length > 1) return "Multiple matches · Include the provider in the model ID.";
  const match = matches[0];
  return (
    <>
      {!model && (
        <strong>
          Host default · <bdi>{fallback}</bdi>
        </strong>
      )}
      {model && match && !exact && (
        <strong>
          <bdi>{match.model}</bdi>
        </strong>
      )}
      {match ? modelSpecs(match) : "Context and pricing unavailable"}
    </>
  );
}

function useSpawnModels(fresh: Fresh | null) {
  const [catalog, setCatalog] = useState<Catalog>([]);
  useEffect(() => {
    void models().then(setCatalog, () => setCatalog([]));
  }, []);
  const extras = fresh?.additionalModels ?? [];
  const modelRows = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    // Only explicit edits move focus. Restoring a stash or completing one of
    // several launches can also change the number of rows.
    const index = focusRow.current;
    focusRow.current = null;
    if (index !== null) modelRows.current?.querySelectorAll<HTMLInputElement>(".spawn-model input")[index]?.focus();
  }, [extras.length]);
  return { catalog, extras, modelRows, focusRow };
}

function SpawnModels({
  state,
  fresh,
  change,
  id,
  issues,
  catalog,
  extras,
  modelRows,
  focusRow,
}: Pick<SpawnProps, "state" | "change"> & { fresh: Fresh } & SetupProps & ReturnType<typeof useSpawnModels>) {
  return (
    <div className="spawn-models" ref={modelRows}>
      <div>
        <h3>{extras.length ? "Models" : "Model"}</h3>
        <label className="spawn-effort">
          {extras.length ? "Shared effort" : "Effort"}
          <select
            aria-label="Effort for all models"
            aria-invalid={issues.effort || undefined}
            aria-describedby={issues.effort ? `${id}-effort` : undefined}
            name="effort"
            value={fresh.effort}
            onChange={(e) => change({ ...fresh, effort: e.target.value })}
          >
            <option value="">Default</option>
            {issues.effort && (
              <option value={fresh.effort} disabled>
                {fresh.effort} · Unavailable
              </option>
            )}
            {EFFORTS.map((e) => (
              <option key={e} value={e}>
                {e[0]!.toUpperCase() + e.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            focusRow.current = extras.length + 1;
            change({ ...fresh, additionalModels: [...extras, ""] });
          }}
        >
          ＋ Add model
        </button>
      </div>
      {extras.length > 0 && (
        <p className="spawn-model-note" role="status">
          {extras.length + 1} agents start in order with the same message, references and files. If one fails, earlier
          agents keep running.
        </p>
      )}
      <datalist id={`${id}-models`}>
        {catalog.map((m) => (
          <option key={m.model} value={m.model} label={modelSpecs(m)} />
        ))}
      </datalist>
      {[fresh.model, ...extras].map((model, i) => (
        <div key={i} className="spawn-model">
          <span aria-hidden="true">{i + 1}</span>
          <input
            name={i ? "additional-model" : "model"}
            aria-label={i ? `Model ${i + 1}` : "Model"}
            aria-describedby={`${id}-model-${i}`}
            list={`${id}-models`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={model}
            title={model || `Host default: ${state.model}`}
            placeholder={modelTitle(state.model)}
            onChange={(e) =>
              change(
                i
                  ? { ...fresh, additionalModels: extras.map((m, j) => (j === i - 1 ? e.target.value : m)) }
                  : { ...fresh, model: e.target.value },
              )
            }
          />
          <div className="spawn-model-info" id={`${id}-model-${i}`}>
            {modelInfo(catalog, model, state.model)}
          </div>
          {i > 0 && (
            <button
              type="button"
              aria-label={`Remove model ${i + 1}`}
              onClick={() => {
                focusRow.current = Math.min(i, extras.length - 1);
                change({ ...fresh, additionalModels: extras.filter((_, j) => j !== i - 1) });
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {issues.effort && (
        <p className="spawn-issue" id={`${id}-effort`} role="alert">
          Effort “{fresh.effort}” is unavailable. Choose another level or select Default.
        </p>
      )}
    </div>
  );
}
