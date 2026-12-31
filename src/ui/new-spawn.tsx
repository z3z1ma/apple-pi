import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { bareName, isAgentId, isHumanName, isNameWord, isSideThreadName } from "../core/trajectory-name.ts";
import { useFavoriteFolders } from "./favorite-folders.ts";
import { Path } from "./path.tsx";
import { directoryLabels } from "./remote-roster.ts";
import { DirectoryPicker, Folder } from "./directory-picker.tsx";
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
  root: string;
  disabled: boolean;
  toolbar: ReactNode;
  hint: string;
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
  return Boolean(e.target.closest(".spawn-details, .spawn-models")) && !e.target.closest("[popover], dialog");
}

export function NewSpawn({
  state,
  fresh,
  change,
  task,
  setTask,
  root,
  disabled,
  children,
  toolbar,
  hint,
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
        <header className="spawn-heading">
          <svg
            className="spawn-mark"
            width="38"
            height="38"
            viewBox="-20 -20 40 40"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            {Array.from({ length: 12 }, (_, i) => (
              <ellipse key={i} cy="-9" rx="4.2" ry="9.5" transform={`rotate(${i * 30})`} />
            ))}
          </svg>
          <h1>
            {fresh ? "New Agent" : "Saved prompt"}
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
        <details className="spawn-compact-stash" hidden={!stashCount}>
          <summary>
            Prompt stash <span>{stashCount}</span>
          </summary>
          {stash}
        </details>
        <div className="spawn-desk">
          <div className="spawn-brief">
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
            {fresh && <Destination state={state} fresh={fresh} root={root} disabled={disabled} change={change} />}
            <CopyNotice
              fresh={fresh}
              task={task}
              unavailable={issues.task}
              broadcast={broadcast}
              blankCopy={blankCopy}
            />
            <div className="spawn-paper">
              {children}
              {toolbar}
            </div>
            {fresh && <p className="spawn-hint">{hint}</p>}
          </div>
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
        </div>
      </div>
    </section>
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
      Copy message to task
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
function Machine({ state, disabled }: Pick<SpawnProps, "state" | "disabled">) {
  const machine = state.host.hostname;
  const label = (
    <>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="9" rx="1.5" />
        <path d="M8 12v2m-3 0h6" />
      </svg>
      <bdi>{machine}</bdi>
    </>
  );
  if (!state.network || networkPeer) return <span className="spawn-machine">{label}</span>;
  return (
    <button
      type="button"
      className="spawn-machine"
      disabled={disabled}
      aria-label={`Machine: ${machine}`}
      aria-haspopup="dialog"
      onClick={() => chooseMachine(() => undefined)}
    >
      {label} ▾
    </button>
  );
}

function FolderLabel({ cwd, home }: { cwd: string; home: string | undefined }) {
  const path = home && cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
  const cut = path.lastIndexOf("/") + 1;
  return (
    <>
      <Folder />
      <bdi className="spawn-path" title={cwd}>
        {cwd && cwd === home ? (
          <>
            <strong>Home</strong> · {cwd}
          </>
        ) : (
          <>
            {path.slice(0, cut)}
            <strong>{path.slice(cut)}</strong>
          </>
        )}
      </bdi>
      <span>{cwd ? "Change" : "Choose a folder…"}</span>
    </>
  );
}

function QuickFolders({
  state,
  fresh,
  root,
  disabled,
  choose,
}: Pick<SpawnProps, "state" | "root" | "disabled"> & { fresh: Fresh; choose: (path: string) => void }) {
  const favorites = useFavoriteFolders();
  const folders = favorites.length ? favorites : state.trajectories.map((t) => t.cwd).reverse();
  const choices = [...new Set([fresh.reviewRoot, ...folders, root, state.home])]
    .filter((p): p is string => !!p)
    .slice(0, 3);
  const label = directoryLabels(new Set([...choices, fresh.cwd || "/"]));
  return (
    <div className="spawn-quick">
      {choices.some((p) => p !== fresh.cwd) &&
        choices.map((p) => {
          const name = p === state.home ? "Home" : label(p);
          return (
            <button
              type="button"
              key={p}
              title={p}
              aria-current={p === fresh.cwd ? "location" : undefined}
              disabled={disabled}
              onClick={() => choose(p)}
            >
              <Folder />
              <bdi>{name.startsWith("/") ? <Path value={p} /> : name}</bdi>
            </button>
          );
        })}
      <button type="button" popoverTarget="agent-directories" aria-haspopup="dialog" disabled={disabled}>
        <Folder />
        Choose another folder…
      </button>
    </div>
  );
}

function Destination({ state, fresh, root, disabled, change }: LaunchSetup & Pick<SpawnProps, "root" | "disabled">) {
  const choose = (cwd: string) => change({ ...fresh, cwd, suggested: false, reviewRoot: undefined });
  const cwd = fresh.cwd ?? "";
  return (
    <>
      <h2 className="spawn-question">Where should this agent work?</h2>
      <div className="spawn-destination">
        <Machine state={state} disabled={disabled} />
        <DirectoryPicker state={state} cwd={cwd} root={root} disabled={disabled} choose={choose}>
          <FolderLabel cwd={cwd} home={state.home} />
        </DirectoryPicker>
      </div>
      <QuickFolders state={state} fresh={fresh} root={root} disabled={disabled} choose={choose} />
      {!fresh.cwd && (
        <p className="spawn-issue" role="alert">
          Choose a working directory to start the agent.
        </p>
      )}
      {fresh.reviewRoot && (
        <div className="spawn-review" role="alert">
          <strong>This draft belongs to another folder</strong>
          <span>
            You opened New Agent from <bdi>{fresh.reviewRoot}</bdi>. Keep the draft folder above, or use Change to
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
  const extras = fresh.additionalModels?.length ?? 0;
  return (
    <section className="spawn-setup" aria-label="Agent setup">
      {children}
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
      {extras > 0 && (
        <p className="spawn-model-note" role="status">
          {extras + 1} agents start in order with the same message, references and files. If one fails, earlier agents
          keep running.
        </p>
      )}
    </section>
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
  if (!fallback && !model) return "Set a default model before starting agents.";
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

function useSpawnModels(fresh: Fresh | null) {
  const extras = fresh?.additionalModels ?? [];
  const modelRows = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    // Only explicit edits move focus. Restoring a stash or completing one of
    // several launches can also change the number of rows.
    const index = focusRow.current;
    focusRow.current = null;
    if (index !== null) modelRows.current?.querySelectorAll<HTMLInputElement>(".spawn-model > input")[index]?.focus();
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
      <header>
        <h2>{extras.length ? `${extras.length + 1} agents` : "Agent setup"}</h2>
        <button
          type="button"
          onClick={() => {
            focusRow.current = extras.length + 1;
            change({ ...fresh, additionalModels: [...extras, ""] });
          }}
        >
          + Add agent
        </button>
      </header>
      {[fresh.model, ...extras].map((model, i) => {
        const choose = (value: string) =>
          change(
            i
              ? { ...fresh, additionalModels: extras.map((m, j) => (j === i - 1 ? value : m)) }
              : { ...fresh, model: value },
          );
        return (
          <div key={i} className="spawn-model">
            <label htmlFor={`${id}-field-${i}`}>{extras.length ? `Model ${i + 1}` : "Model"}</label>
            <ModelBrowser catalog={catalog} fallback={state.model} value={model} choose={choose} />

            <input
              name={i ? "additional-model" : "model"}
              aria-label={i ? `Model ${i + 1}` : "Model"}
              aria-describedby={`${id}-model-${i}`}
              aria-invalid={Boolean(model && matching(catalog, model).length > 1)}
              id={`${id}-field-${i}`}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={model}
              title={model || (state.model ? `Host default: ${state.model}` : "No default model")}
              placeholder={modelTitle(state.model) || "No default model"}
              onChange={(e) => choose(e.target.value)}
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
        );
      })}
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
          <option value="">Default · {state.defaultEffort}</option>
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
      {issues.effort && (
        <p className="spawn-issue" id={`${id}-effort`} role="alert">
          Effort “{fresh.effort}” is unavailable. Choose another level or select Default.
        </p>
      )}
    </div>
  );
}

function catalogResults(catalog: Catalog, query: string, order: string) {
  const filter = query.trim().toLowerCase().split(/\s+/);
  const rows = catalog.filter((row) => filter.every((term) => row.model.toLowerCase().includes(term)));
  return rows.sort((a, b) => {
    if (order === "context") return b.context_window - a.context_window;
    if (order === "input_price" || order === "output_price") return (a[order] ?? Infinity) - (b[order] ?? Infinity);
    return a.model.localeCompare(b.model);
  });
}

function browseKeys(
  event: KeyboardEvent<HTMLDialogElement>,
  pick: (model: string) => void,
  rows: Catalog,
  query: string,
) {
  if (event.nativeEvent.isComposing) return;
  const target = event.target;
  if (target instanceof HTMLInputElement && event.key === "Enter") {
    event.preventDefault();
    if (query.trim() && rows.length === 1) pick(rows[0]!.model);
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
  const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, .spawn-results button"));
  const i = fields.findIndex((field) => field === target);
  if (i < 0) return;
  event.preventDefault();
  fields[i + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
}

function ModelBrowser({
  catalog,
  fallback,
  value,
  choose,
}: {
  catalog: Catalog;
  fallback: string;
  value: string;
  choose: (value: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, search] = useState("");
  const [open, show] = useState(false);
  const [order, sort] = useState("name");
  const rows = open ? catalogResults(catalog, query, order) : [];
  function pick(model: string) {
    dialog.current?.close();
    choose(model);
  }
  return (
    <>
      <button
        type="button"
        className="spawn-browse"
        aria-haspopup="dialog"
        onClick={() => {
          search("");
          show(true);
          dialog.current?.showModal();
          dialog.current?.querySelector("input")?.focus();
        }}
      >
        Browse
      </button>
      <dialog
        ref={dialog}
        className="spawn-catalog"
        aria-label="Choose model"
        onClose={() => show(false)}
        onKeyDown={(event) => browseKeys(event, pick, rows, query)}
      >
        <header>
          <h2>Choose model</h2>
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </header>
        <div className="spawn-filter">
          <input
            type="search"
            aria-label="Filter models"
            placeholder="Search models or providers"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select aria-label="Sort models" value={order} onChange={(e) => sort(e.target.value)}>
            <option value="name">Name: A–Z</option>
            <option value="context">Largest context</option>
            <option value="input_price">Lowest input price</option>
            <option value="output_price">Lowest output price</option>
          </select>
        </div>
        <div className="spawn-results" key={query + order}>
          {fallback && !query.trim() && (
            <button type="button" aria-current={!value} onClick={() => pick("")}>
              Host default <small>{fallback}</small>
            </button>
          )}
          {rows.map((m) => (
            <button type="button" key={m.model} aria-current={value === m.model} onClick={() => pick(m.model)}>
              <bdi>{m.model}</bdi>
              <small>{modelSpecs(m)}</small>
            </button>
          ))}
          {!rows.length && <p>No models listed. You can enter an ID directly in the model field.</p>}
        </div>
      </dialog>
    </>
  );
}
