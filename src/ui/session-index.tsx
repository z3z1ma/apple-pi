import { useContext, useRef, useState } from "react";
import type { HostState, TerminalInfo } from "./api.ts";
import type { BrowserInfo } from "../browser-contract.ts";
import { Live } from "./facts.ts";
import { session } from "./identity.ts";
import { openTerminal, hangUpTerminal } from "./terminal.tsx";
import { openBrowser, closeBrowser } from "./browser.tsx";
import { isLocalId, localBrowser } from "./local-browser.tsx";
import { useDesktopTabs } from "./desktop-driver.ts";
import { go, openSplit, paths } from "./route.ts";
import { useRailList } from "./rail-layout.tsx";
import "./session-index.css";

type Item = TerminalInfo | BrowserInfo;
type Kind = "terminals" | "browsers";
const address = (item: Item) => ("foreground" in item ? paths.terminal : paths.browser)(item.id);
const visit = (item: Item, split: boolean) => (split ? openSplit : go)(address(item));
// Session directories use published facts, never a screen, command line or a preview stream.
function hostName(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
function facts(item: Item) {
  if ("foreground" in item)
    return {
      title: item.foreground || "Shell",
      source: item.cwd,
      detail: `${item.cols}×${item.rows}`,
      control: item.private ? "Private input" : item.controller,
    };
  const native = isLocalId(item.id);
  const source = hostName(item.url);
  return {
    title: item.url === "about:blank" ? "New tab" : item.title || source || "Untitled tab",
    source,
    detail: native ? "Desktop" : "Shared",
    control: item.driver,
  };
}
const canStart = () => session()?.person.role === "owner";
function Launch({ kind, home }: { kind: Kind; home: string }) {
  const terminal = kind === "terminals";
  const live = useContext(Live);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  // Keep keyboard focus on the button during launch; aria-disabled needs the pending guard below.
  const action = useRef<HTMLButtonElement>(null);
  async function launch(split: boolean) {
    if (!live || pending || !canStart()) return;
    setPending(true);
    setError("");
    try {
      const id = await (terminal ? openTerminal(home) : openBrowser());
      if (!action.current) return;
      if (id) (split ? openSplit : go)((terminal ? paths.terminal : paths.browser)(id));
      else setError("Could not confirm. Check the list before retrying.");
    } catch {
      setError("Could not confirm. Check the list before retrying.");
    } finally {
      setPending(false);
    }
  }
  const label = terminal ? "New terminal" : localBrowser ? "Open browser" : "New shared tab";
  return (
    <>
      <button
        className="btn primary session-launch"
        ref={action}
        disabled={!live}
        aria-disabled={pending || undefined}
        title={`${terminal ? `Start a shell in ${home}` : label} · Shift-click to split`}
        onClick={(event) => launch(event.shiftKey)}
      >
        <span aria-hidden={pending}>
          {(terminal || !localBrowser) && (
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2v12M2 8h12" />
            </svg>
          )}
          {label}
        </span>
        {pending && <span>Opening…</span>}
      </button>
      {error && (
        <span className="session-failure" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
function Row({
  item,
  readOnly,
  drag,
}: {
  item: Item;
  readOnly: boolean;
  drag: ReturnType<ReturnType<typeof useRailList>["drag"]>;
}) {
  const { title, source, control, detail } = facts(item);
  const terminal = "foreground" in item;
  const id = item.id.slice(0, isLocalId(item.id) ? 15 : 8);
  const close = terminal ? "Hang up terminal" : "Close shared tab";
  return (
    <div className="session-line">
      <button
        className="session-open"
        {...drag}
        onClick={(e) => visit(item, e.shiftKey)}
        title={`${title} · ${source || detail} · ${item.id}`}
      >
        <span className="session-identity">
          <bdi>{title}</bdi>
          <small dir="ltr">
            <span dir="ltr">{source || detail}</span>
          </small>
        </span>
        <span className="session-by">
          <bdi>{item.opened_by}</bdi>
          <small>
            {source && <span>{detail} · </span>}
            {id}
          </small>
        </span>
        <span className="session-driver" data-active={!!control} data-private={terminal && item.private}>
          <i />
          <bdi>{control || "No one"}</bdi>
        </span>
      </button>
      <button
        className="session-action"
        title="Open in split"
        aria-label={`Open ${title} · ${id} in split`}
        onClick={() => visit(item, true)}
      >
        <svg viewBox="0 0 16 16">
          <rect x="1.5" y="2" width="13" height="12" rx="1.5" />
          <path d="M8 2v12" />
        </svg>
      </button>
      {!readOnly && !isLocalId(item.id) && (
        <button
          className="session-action session-end"
          title={`${close} for everyone…`}
          aria-label={`${close} ${title} · ${id} for everyone…`}
          onClick={() => (terminal ? hangUpTerminal(item.id) : closeBrowser(item.id))}
        >
          <svg viewBox="0 0 16 16">
            <path d="m4 4 8 8m0-8-8 8" />
          </svg>
        </button>
      )}
    </div>
  );
}
function Empty({ terminal, owner }: { terminal: boolean; owner: boolean }) {
  return (
    <div className="session-empty">
      <svg viewBox="0 0 120 78" fill="none" stroke="currentColor" aria-hidden="true">
        <path opacity=".24" d="M0 11h120M0 67h120M20 0v78M100 0v78" strokeDasharray="2 3" />
        <rect x="20" y="11" width="80" height="56" rx="5" />
        <path d="M20 24h80M27 17.5h2m3 0h2m3 0h2" />
        {terminal ? (
          <path d="m32 36 6 5-6 5m10 0h12" strokeWidth="1.7" />
        ) : (
          <>
            <circle cx="60" cy="45" r="13" />
            <ellipse cx="60" cy="45" rx="6" ry="13" />
            <path d="M47 45h26M46 17.5h43" />
          </>
        )}
      </svg>
      <h2>{terminal ? "No live terminals" : "No shared tabs"}</h2>
      <p>
        {!owner
          ? `Only an owner can start ${terminal ? "a terminal" : "a shared tab"}.`
          : terminal
            ? "Start a shell here, or open one an agent starts."
            : localBrowser
              ? "Personal tabs stay in the desktop browser."
              : "Shared tabs are visible to people and agents with access."}
      </p>
    </div>
  );
}
function SessionMeta({
  terminal,
  owner,
  state,
  home,
}: {
  terminal: boolean;
  owner: boolean;
  state: HostState;
  home: string;
}) {
  return (
    <div className="session-meta">
      {terminal ? (
        <>
          <span>{owner ? "Start in" : "Home"}</span>
          <code title={home} dir="ltr">
            <span dir="ltr">{home}</span>
          </code>
          <button onClick={(event) => (event.shiftKey ? openSplit : go)(paths.commands)}>
            Live commands <span>{state.commands.length}</span> →
          </button>
        </>
      ) : (
        <span>
          {localBrowser ? "Shared and agent-accessible desktop tabs" : "Shared browser"} · {state.host.hostname}
        </span>
      )}
    </div>
  );
}
function SessionFilter({
  kind,
  total,
  rows,
  query,
  setQuery,
}: {
  kind: Kind;
  total: number;
  rows: Item[];
  query: string;
  setQuery: (query: string) => void;
}) {
  const terminal = kind === "terminals";
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="session-filter">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="6.8" cy="6.8" r="4.6" />
          <path d="m10.5 10.5 3.5 3.5" />
        </svg>
        <input
          ref={input}
          aria-label={`Filter ${kind}`}
          aria-description="Enter opens the first match. Shift-Enter opens it in a split. Escape clears the filter."
          type="search"
          placeholder={terminal ? "Find a process, person or path" : "Find a title, person or site"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && query) {
              e.preventDefault();
              setQuery("");
            }
            if (e.key === "Enter" && rows[0]) visit(rows[0], e.shiftKey);
          }}
        />
        <span role="status">
          {query ? `${rows.length} / ` : ""}
          {total} {terminal ? "live" : total === 1 ? "tab" : "tabs"}
        </span>
      </div>
      {rows.length ? (
        <div className="session-head">
          <span>{terminal ? "Process" : "Page"}</span>
          <span>Opened by</span>
          <span>In control</span>
        </div>
      ) : (
        <p className="session-empty">
          No matching {kind}{" "}
          <button
            className="link"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
          >
            Clear filter
          </button>
        </p>
      )}
    </>
  );
}
function sessions(state: HostState, terminal: boolean, native: BrowserInfo[]): Item[] {
  return terminal ? state.terminals : [...(state.browsers ?? []), ...native];
}
export function SessionIndex({ state, kind }: { state: HostState; kind: Kind }) {
  const terminal = kind === "terminals";
  const live = useContext(Live);
  const native = useDesktopTabs();
  const [query, setQuery] = useState("");
  const owner = canStart();
  const home = state.home ?? state.cwd;
  const list = useRailList<Item>(kind, sessions(state, terminal, native), address);
  const words = query.trim().toLowerCase().split(/\s+/);
  const rows = list.rows.filter((item) => {
    const text = [item.id, item.opened_by, ...Object.values(facts(item))].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return (
    <section className="session-index" data-kind={kind}>
      <div className="session-page">
        <header>
          <h1>{terminal ? "Terminals" : "Browsers"}</h1>
          {owner && <Launch kind={kind} home={home} />}
        </header>
        <SessionMeta terminal={terminal} owner={owner} state={state} home={home} />
        {list.rows.length || query ? (
          <>
            <SessionFilter kind={kind} total={list.rows.length} rows={rows} query={query} setQuery={setQuery} />
            {rows.map((item) => (
              <Row key={item.id} item={item} drag={list.drag(item, address(item))} readOnly={!owner || !live} />
            ))}
          </>
        ) : live ? (
          <Empty terminal={terminal} owner={owner} />
        ) : (
          <p className="session-empty">Waiting for the host…</p>
        )}
      </div>
    </section>
  );
}
