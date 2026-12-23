import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { bareName, isAgentId, isHumanName, isNameWord, isSideThreadName } from "../core/trajectory-name.ts";
import { Folder } from "./directory-picker.tsx";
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

function nameIssue(state: HostState, value: string) {
  if (!value.trim()) return;
  const name = bareName(value);
  if (!isNameWord(name)) return "Use letters, numbers, periods, underscores or hyphens, without spaces.";
  if (isHumanName(name) || isAgentId(name) || isSideThreadName(name) || name.toLowerCase() === "workspace")
    return "That name is reserved. Choose a different name.";
  return state.trajectories.some((t) => t.name === name)
    ? "That name is in use. Try another or leave it blank."
    : undefined;
}

// The catalog is a list of suggestions, not an allowlist. Block only known ambiguities.
export function spawnIssues(state: HostState, fresh: Fresh | null, task: number | null, catalog: Catalog) {
  const ids = fresh ? [fresh.model, ...(fresh.additionalModels ?? [])] : [];
  return {
    name: nameIssue(state, fresh?.name ?? ""),
    ambiguous: ids.some((id) => id && matching(catalog, id).length > 1),
    review: Boolean(fresh?.reviewRoot),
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
  catalog: Catalog;
  stashCount: number;
  blankCopy: boolean;
  broadcast: boolean;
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
  catalog,
  stashCount,
  blankCopy,
  broadcast,
  separate,
}: SpawnProps) {
  const modelFields = useSpawnModels(fresh);
  const issues = spawnIssues(state, fresh, task, catalog);
  const id = useId();
  const closeLabel = separate ? "Close and keep this draft" : "Remove new agent from this draft";
  return (
    <>
      <header className="spawn-heading">
        <h1>
          {fresh ? "New agent" : "Saved prompt"}
          {separate && <small>Draft kept in this tab</small>}
        </h1>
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
          <details className="spawn-compact-stash" hidden={!stashCount}>
            <summary>
              Prompt stash <span>{stashCount}</span>
            </summary>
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
          {fresh && <Destination state={state} fresh={fresh} directory={directory} change={change} />}
          {fresh && (
            <Setup state={state} fresh={fresh} change={change} task={task} setTask={setTask} id={id} issues={issues}>
              <SpawnModels
                state={state}
                fresh={fresh}
                change={change}
                id={id}
                issues={issues}
                catalog={catalog}
                {...modelFields}
              />
            </Setup>
          )}
          <CopyNotice fresh={fresh} task={task} unavailable={issues.task} broadcast={broadcast} blankCopy={blankCopy} />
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

function CopyNotice({
  fresh,
  task,
  unavailable,
  broadcast,
  blankCopy,
}: Pick<SpawnProps, "fresh" | "task" | "broadcast" | "blankCopy"> & { unavailable: boolean }) {
  return (
    <>
      {" "}
      {fresh && task !== null && !unavailable && (
        <p className="spawn-model-note">
          {broadcast ? `Also send to participants of task #${task}` : `Record a copy on task #${task}`} after all agents
          start. This does not assign runs to the task.
        </p>
      )}
      {blankCopy && (
        <p role="alert">Write a message or remove the extra recipients and task to create an idle agent.</p>
      )}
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

type LaunchSetup = Pick<SpawnProps, "state" | "change"> & { fresh: Fresh };
function Destination({ state, fresh, directory, change }: LaunchSetup & Pick<SpawnProps, "directory">) {
  const machine = state.host.hostname;
  return (
    <>
      <div className="spawn-destination">
        <div className="spawn-directory">
          <Folder />
          <div>
            <span>
              Working directory
              {(!state.network || networkPeer) && (
                <>
                  {" "}
                  · <bdi>{machine}</bdi>
                </>
              )}
            </span>
            <bdi className="spawn-path">{fresh.cwd || "Choose directory"}</bdi>
          </div>
          <span aria-hidden="true">Change</span>
          {directory}
        </div>
        {state.network && !networkPeer && (
          <button
            type="button"
            className="btn"
            aria-label={`Machine: ${machine}`}
            aria-haspopup="dialog"
            onClick={() => chooseMachine(() => undefined)}
          >
            {machine} ▾
          </button>
        )}
      </div>
      {!fresh.cwd && (
        <p className="spawn-issue" role="alert">
          Choose a working directory to start the agent.
        </p>
      )}
      {fresh.reviewRoot && (
        <div className="spawn-review" role="alert">
          <strong>This draft belongs to another folder</strong>
          <span>
            You opened New agent from <bdi>{fresh.reviewRoot}</bdi>. Keep the draft folder above, or use Change to
            choose a different one.
          </span>
          <button
            className="btn"
            type="button"
            onClick={() => change({ ...fresh, suggested: false, reviewRoot: undefined })}
          >
            Keep draft folder
          </button>
        </div>
      )}
    </>
  );
}

function SetupToggle({
  state,
  fresh,
  expanded,
  toggle,
  id,
}: Pick<LaunchSetup, "state" | "fresh"> & { expanded: boolean; toggle: () => void; id: string }) {
  const extras = fresh.additionalModels?.length ?? 0;
  return (
    <button
      type="button"
      className="spawn-toggle"
      aria-label="Agent setup"
      aria-expanded={expanded}
      aria-controls={`${id}-settings`}
      onClick={toggle}
    >
      <span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="m6 3 5 5-5 5" />
        </svg>
        Setup
      </span>
      <span>
        {fresh.name && <bdi>{fresh.name}</bdi>}
        <bdi>{fresh.model || state.model}</bdi>
        {fresh.effort && <bdi>{fresh.effort}</bdi>}
        {extras > 0 && <strong>{1 + extras} agents</strong>}
      </span>
    </button>
  );
}
function setupIssue(issues: SetupProps["issues"]) {
  return Boolean(issues.name || issues.effort || issues.ambiguous || issues.task);
}
function Setup({
  state,
  fresh,
  change,
  task,
  setTask,
  issues,
  id,
  children,
}: LaunchSetup & SetupProps & Pick<SpawnProps, "task" | "setTask" | "children">) {
  const [expanded, expand] = useState(false);
  const extras = fresh.additionalModels?.length ?? 0;
  const invalid = setupIssue(issues);
  // Don't collapse the controls while someone is correcting the last error.
  useLayoutEffect(() => {
    if (invalid) expand(true);
  }, [invalid]);
  return (
    <div className="spawn-setup">
      <SetupToggle state={state} fresh={fresh} expanded={expanded} toggle={() => expand(!expanded)} id={id} />
      <div id={`${id}-settings`} hidden={!expanded}>
        <div className="spawn-details">
          <label>
            {extras ? "Name for first agent" : "Name"}
            <input
              name="name"
              value={fresh.name}
              placeholder="Automatic"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={Boolean(issues.name)}
              aria-describedby={issues.name ? `${id}-name` : undefined}
              onChange={(e) => change({ ...fresh, name: e.target.value })}
            />
            {issues.name && (
              <span id={`${id}-name`} role="alert">
                {issues.name}
              </span>
            )}
          </label>
          <SpawnTask state={state} task={task} setTask={setTask} issues={issues} id={id} />
        </div>
        {children}
      </div>
      {invalid && !expanded && <p role="alert">Review agent setup before starting.</p>}
      {extras > 0 && (
        <p className="spawn-model-note" role="status">
          {extras + 1} agents start in order with the same message, references and files. If one fails, earlier agents
          keep running.
        </p>
      )}
    </div>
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

// Mirror findModel's exact-first, unique-suffix lookup for display and ambiguity checks.
// The host still resolves the original free-text ID at launch.
function matching(catalog: Catalog, model: string) {
  const wanted = model.trim().toLowerCase();
  const exact = catalog.find((m) => m.model.toLowerCase() === wanted);
  return exact ? [exact] : catalog.filter((m) => m.model.toLowerCase().endsWith(`/${wanted}`));
}
function modelInfo(catalog: Catalog, model: string, fallback: string) {
  const matches = matching(catalog, model || fallback);
  if (matches.length > 1) return <span role="alert">Multiple matches · Include the provider in the model ID.</span>;
  const match = matches[0];
  return (
    <>
      {!model && (
        <strong>
          Host default · <bdi>{fallback}</bdi>
        </strong>
      )}
      {model && match && match.model !== model && (
        <strong>
          <bdi>{match.model}</bdi>
        </strong>
      )}
      {match ? modelSpecs(match) : "Context and pricing unavailable"}
    </>
  );
}

export function useLaunchCatalog(active: boolean) {
  const [catalog, setCatalog] = useState<Catalog>([]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    void models().then(
      (rows) => {
        if (current) setCatalog(rows);
      },
      () => {
        if (current) setCatalog([]);
      },
    );
    return () => {
      current = false;
    };
  }, [active]);
  return catalog;
}
function useSpawnModels(fresh: Fresh | null) {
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
  return { extras, modelRows, focusRow };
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
}: Pick<SpawnProps, "state" | "change"> & { fresh: Fresh } & SetupProps & { catalog: Catalog } & ReturnType<
    typeof useSpawnModels
  >) {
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
          ＋ Add another agent
        </button>
      </div>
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
            aria-invalid={Boolean(model && matching(catalog, model).length > 1)}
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
