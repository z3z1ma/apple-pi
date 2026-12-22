import { useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { BrowserEvent, BrowserInfo } from "../browser-contract.ts";
import { AgentPicker } from "./agent-picker.tsx";
import { post, showRefusal } from "./api.ts";
import { bindBrowserInput } from "./browser-input.ts";
import { browserFrame } from "./browser-frame.ts";
import { browserStream, type BrowserStreamEvent } from "./browser-stream.ts";
import { Workspace } from "./views/host.tsx";
import { ask } from "./controls.tsx";
import { LocalBrowser, isLocalId, localBrowser, localId } from "./local-browser.tsx";
import { go, navigateSplit, paths } from "./route.ts";
import { useWindow } from "./windowing.ts";
import "./browser.css";

const path = (id: string) => `/api/browsers/${encodeURIComponent(id)}`;
type Status = Extract<BrowserEvent, { type: "status" }>;
type Props = { id: string; onClose: () => void };

async function write<T>(url: string, body: object = {}) {
  try {
    return await post<T>(url, body);
  } catch (error) {
    showRefusal((error as Error).message);
    return null;
  }
}

export async function openBrowser() {
  if (localBrowser) return localId;
  return (await write<{ id: string }>("/api/browsers"))?.id;
}

export async function closeBrowser(id: string) {
  const confirmed = await ask(
    "Close shared tab?",
    `This closes tab ${id.slice(0, 8)} for everyone. Unsaved changes will be lost. Hide only removes the tab from your view.`,
    "Close tab",
  );
  if (!confirmed) return false;
  return Boolean(await write(`${path(id)}/close`));
}

// Hidden splits must not keep a control lease, screencast or HTTP connection.
function useViewport() {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = box.current!;
    const measure = () => setVisible(!document.hidden && node.clientWidth > 0 && node.clientHeight > 0);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    document.addEventListener("visibilitychange", measure);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", measure);
    };
  }, []);
  return { box, visible };
}

function useBrowser(id: string) {
  const { box, visible } = useViewport();
  const input = useRef<HTMLInputElement>(null);
  const image = useRef<HTMLCanvasElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("Connecting…");
  const control = useRef<(action: string, params?: object) => Promise<boolean>>(async () => false);

  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    const { signal } = abort;
    const screen = image.current!;
    const keyboard = field.current!;
    let closed = false;
    let disconnect: (() => void) | undefined;
    let retry: number;

    async function connect() {
      const view = crypto.randomUUID();
      const frames = browserFrame(screen);
      signal.addEventListener("abort", frames.clear, { once: true });
      let current: Status | undefined;
      let claiming: Promise<boolean> | undefined;
      const act = async (action: string, params?: object) =>
        Boolean(await write(`${path(id)}/${action}`, { view, ...params }));
      // A click or navigation can start driving an idle tab, but never steal it.
      // The host tests availability atomically (two viewers can click together).
      const connected = () => current && !signal.aborted;
      const drive = async (action: string, params?: object) => {
        if (!current || signal.aborted) return false;
        if (["take", "release", "handoff"].includes(action)) return act(action, params);
        if (!current.control) {
          if (action === "resize") return false;
          if (!canDrive(current)) return false;
          claiming ??= act("claim").finally(() => {
            claiming = undefined;
          });
          if (!(await claiming) || !connected()) return false;
        }
        return act(action, params);
      };
      control.current = drive;
      function updateStatus(event: Status) {
        if (!event.control && (current?.control || !canDrive(event))) {
          disconnect?.();
          disconnect = undefined;
        }
        current = event;
        setStatus(event);
        setConnection("");
        if (canDrive(event))
          disconnect ??= bindBrowserInput(
            screen,
            keyboard,
            (events) => drive("input", { events }),
            () => Boolean(current?.control),
          );
      }
      function receive(event: BrowserStreamEvent) {
        if (signal.aborted) return;
        switch (event.type) {
          case "frame":
            void frames.next(event);
            break;
          case "status":
            updateStatus(event);
            break;
          case "error":
            setError(event.error);
            break;
          case "closed":
            closed = true;
            setConnection("Tab closed");
            break;
        }
      }
      try {
        await browserStream(`${path(id)}/stream?view=${view}`, receive, signal);
      } catch (error) {
        if (/\b4\d\d\b/.test((error as Error).message)) {
          closed = true;
          setConnection("Tab unavailable");
        }
      }
      current = undefined;
      if (signal.aborted) return;
      disconnect?.();
      disconnect = undefined;
      signal.removeEventListener("abort", frames.clear);
      frames.clear();
      setStatus(undefined);
      if (closed) return;
      setConnection("Reconnecting…");
      retry = window.setTimeout(connect, 1000);
    }
    connect();
    return () => {
      abort.abort();
      clearTimeout(retry);
      disconnect?.();
      setStatus(undefined);
      setConnection("Connecting…");
    };
  }, [id, visible]);

  useEffect(() => {
    if (!status?.control) return;
    const node = box.current!;
    let timer: number;
    const resize = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!node.clientWidth || !node.clientHeight) return;
        const width = Math.max(320, Math.min(2560, node.clientWidth));
        const height = Math.max(200, Math.min(1600, node.clientHeight));
        const scale = Math.min(2, Math.max(1, window.devicePixelRatio));
        if (width !== status.width || height !== status.height || scale !== (status.scale ?? 1))
          control.current("resize", { width, height, scale });
      }, 90);
    };
    const observer = new ResizeObserver(resize);
    window.addEventListener("resize", resize);
    observer.observe(node);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [box, status?.control, status?.width, status?.height, status?.scale]);
  return { box, image, input, field, status, connection, error, setError, control };
}
type Browser = ReturnType<typeof useBrowser>;

function canDrive(status: Status | undefined) {
  return status && (status.control || status.driver === null);
}

function Icon({ path, size = 18 }: { path: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

const globe = "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20Z";

function currentAddress(status: Status | undefined) {
  return status?.url === "about:blank" ? "" : (status?.url ?? "");
}

function Navigation({ browser }: { browser: Browser }) {
  const { status, control, field, input } = browser;
  const [draft, setDraft] = useState<string>();
  const allowed = canDrive(status);
  const url = currentAddress(status);
  const address = draft ?? url;
  // Keep short intranet names and malformed URLs out of third-party search.
  // Only an explicit question-mark prefix sends a query to DuckDuckGo.
  const target = address.trim();
  const query = target.startsWith("?") ? target.slice(1).trim() : "";
  const first = useRef(true);
  useEffect(() => {
    if (!status || !first.current) return;
    first.current = false;
    if (allowed && !url && document.activeElement === document.body) input.current?.focus({ preventScroll: true });
  }, [status, allowed, url, input]);
  // A page can update history while the user edits its address.
  useEffect(() => {
    if (!allowed) setDraft(undefined);
  }, [allowed]);
  const navigate = async (action: string) => {
    const focused = document.activeElement;
    const url = query ? `https://duckduckgo.com/?q=${encodeURIComponent(query)}` : target;
    const ok = await control.current(action, action === "navigate" ? { url } : {});
    if (!ok || document.activeElement !== focused || input.current?.value !== address) return;
    setDraft(undefined);
    field.current?.focus({ preventScroll: true });
  };
  const button = (label: string, d: string) => (
    <button
      type="button"
      className="browser-icon"
      aria-label={label}
      title={label}
      disabled={!allowed}
      onClick={() => navigate(label.toLowerCase())}
    >
      <Icon path={d} />
    </button>
  );
  return (
    <form
      className="browser-nav"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDraft(undefined);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (allowed && address.trim()) navigate("navigate");
      }}
    >
      {button("Back", "M10 5 3 12l7 7M3 12h18")}
      {button("Forward", "M14 5l7 7-7 7M3 12h18")}
      {status?.loading ? button("Stop", "M5 5l14 14M5 19 19 5") : button("Reload", "M20 10a8 8 0 1 0-.7 6M20 4v6h-6")}
      <div className="browser-address">
        <input
          ref={input}
          aria-label="Address"
          dir="ltr"
          type="text"
          inputMode="url"
          enterKeyHint="go"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Web address or ? search"
          value={address}
          readOnly={!allowed}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            e.currentTarget.scrollLeft = 0;
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(undefined);
              e.currentTarget.blur();
            }
            e.stopPropagation();
          }}
        />
        <button
          type="submit"
          className="browser-icon"
          aria-label="Go"
          title={query ? "Search DuckDuckGo" : "Go"}
          onMouseDown={(e) => e.preventDefault()}
          disabled={!allowed || !address.trim()}
        >
          <Icon path={query ? "M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0Zm-2 4 6 6" : "M5 12h14m-6-6 6 6-6 6"} />
        </button>
      </div>
    </form>
  );
}

function PassControl({ browser }: { browser: Browser }) {
  const { state } = useContext(Workspace);
  const agents = useMemo(() => state?.trajectories.filter((a) => !a.held) ?? [], [state?.trajectories]);
  if (!agents.length) return null;
  return (
    <div className="browser-pass">
      <AgentPicker
        title="Give control to an agent. Control expires after 30 seconds of inactivity. No message is sent."
        state={state}
        agents={agents}
        icon={
          <Icon path="M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 10h6m-3-3 3 3-3 3" />
        }
        label="Give control to an agent"
        placeholder="Give control"
        selected=""
        onSelect={(id) => {
          const agent = agents.find((a) => a.id === id);
          if (agent) browser.control.current("handoff", { agent: agent.id, name: agent.name });
        }}
      />
    </div>
  );
}

function controlInfo({ control, driver }: Status) {
  if (control) return { label: "You control", hint: "Release to let someone else control this tab" };
  if (driver)
    return {
      label: `Control: ${driver}`,
      detail: "Viewing only",
      hint: `Taking control replaces ${driver}.`,
    };
  return {
    label: "Available",
    detail: "Input takes control",
    hint: "Click, scroll or navigate to control this tab",
  };
}

// An idle, human-opened tab is usable immediately: input claims it atomically.
// Keep explicit takeover when somebody else is driving, regardless of who opened it.
function useControlButton(id: string, status: Status | undefined) {
  const { state } = useContext(Workspace);
  if (!status) return false;
  if (status.control || status.driver) return true;
  const opener = state?.browsers?.find((tab) => tab.id === id)?.opened_by;
  return opener !== undefined && opener !== "human";
}

function Handoff({ browser, id }: { browser: Browser; id: string }) {
  const showControl = useControlButton(id, browser.status);
  const { status, control, connection, input, field } = browser;
  if (!status) return <span role="status">{connection}</span>;
  const { label, detail, hint } = controlInfo(status);
  return (
    <>
      <span role="status" title={`${label} · ${hint}`} data-active={status.control}>
        <bdi>{label}</bdi>
        {detail && <small>{detail}</small>}
      </span>
      {status.control && <PassControl browser={browser} />}
      {showControl && (
        <button
          className={status.control || status.driver ? "btn" : "btn primary"}
          title={hint}
          aria-description={hint}
          onClick={async () => {
            if (status.control) return void control.current("release");
            const focused = document.activeElement;
            if (!(await control.current("take")) || document.activeElement !== focused) return;
            const target = status.url === "about:blank" ? input : field;
            target.current?.focus({ preventScroll: true });
          }}
        >
          {status.control ? "Release control" : "Take control"}
        </button>
      )}
    </>
  );
}

function pageTitle(status: Pick<BrowserInfo, "url" | "title"> | undefined) {
  if (!status) return "Browser";
  return status.url === "about:blank" ? "New tab" : status.title || status.url;
}

// Stay in the same pane. Viewing another shared page does not take control.
function switchPage(from: string, to: string) {
  if (from === to) return;
  const path = paths.browser(to);
  const inPanel =
    location.pathname !== paths.browser(from) &&
    new URLSearchParams(location.search).get("panel") === `browser:${from}`;
  if (inPanel) navigateSplit(path, false);
  else go(path);
}

function TabOption({ tab, current }: { tab: BrowserInfo; current: boolean }) {
  return (
    <>
      <span>
        <bdi title={pageTitle(tab)}>{pageTitle(tab)}</bdi>
        {current && <strong>Current</strong>}
        <code title={tab.id}>{tab.id.slice(0, 8)}</code>
      </span>
      <bdi dir="ltr" title={tab.url}>
        {tab.url}
      </bdi>
      <span>
        <bdi title={tab.opened_by}>Opened by {tab.opened_by}</bdi>
        <bdi title={tab.driver ?? undefined}>{tab.driver ? `Control: ${tab.driver}` : "Available"}</bdi>
      </span>
    </>
  );
}

function TabResults({ tabs, current, pick }: { tabs: BrowserInfo[]; current: string; pick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("");
  const list = useId();
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tabs;
    return tabs.filter((tab) =>
      [pageTitle(tab), tab.url, tab.id, tab.opened_by, tab.driver].some((text) => text?.toLowerCase().includes(q)),
    );
  }, [tabs, query]);
  const index = active ? results.findIndex((tab) => tab.id === active) : 0;
  const { ref, start, end, style } = useWindow<HTMLDivElement>(results.length);
  const drawn = index >= start && index < end;
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !results.length) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 }[event.key];
    if (step === undefined && event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    if (step === undefined) {
      if (drawn) pick(results[index]!.id);
      return;
    }
    const next = Math.min(results.length - 1, Math.max(0, index + step));
    setActive(results[next]!.id);
    const box = ref.current!.parentElement!;
    const row = ref.current!.firstElementChild?.clientHeight ?? 0;
    box.scrollTop = Math.min(next * row, Math.max(box.scrollTop, (next + 1) * row - box.clientHeight));
  }
  return (
    <>
      <div className="browser-tab-query">
        <input
          type="text"
          role="combobox"
          aria-label="Find a shared tab"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={list}
          aria-activedescendant={drawn ? `${list}-${index}` : undefined}
          placeholder="Find by title, URL, name or tab ID"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onKeyDown={keys}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive("");
            ref.current!.parentElement!.scrollTop = 0;
          }}
        />
        <span role="status" className="count">
          {results.length} / {tabs.length}
        </span>
      </div>
      <div role="listbox" id={list} aria-label="Shared tabs" className="browser-tab-list">
        <div ref={ref} style={style}>
          {results.slice(start, end).map((tab, i) => (
            <div
              key={tab.id}
              role="option"
              id={`${list}-${start + i}`}
              aria-selected={start + i === index}
              aria-current={tab.id === current || undefined}
              aria-posinset={start + i + 1}
              aria-setsize={results.length}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(tab.id)}
            >
              <TabOption tab={tab} current={tab.id === current} />
            </div>
          ))}
        </div>
      </div>
      {!results.length && <p>No matching shared tabs</p>}
    </>
  );
}

function TabSwitcher({ id, status }: { id: string; status: Status | undefined }) {
  const { state } = useContext(Workspace);
  const menu = useId();
  const layer = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const roster = state?.browsers;
  const { current, others } = useMemo(
    () => ({
      current: roster?.find((tab) => tab.id === id),
      others: roster?.filter((tab) => tab.id !== id && !isLocalId(tab.id)) ?? [],
    }),
    [roster, id],
  );
  // The active stream reports changes before the workspace roster. Keep its
  // page at the top even when the list spans many screens.
  const tabs = useMemo(() => {
    if (!open) return others;
    const first = status ? { ...status, id, opened_by: current?.opened_by ?? "unknown" } : current;
    return first ? [first, ...others] : others;
  }, [open, others, id, current, status]);
  const count = others.length + Number(Boolean(status ?? current));
  const title = pageTitle(status ?? current);
  return (
    <>
      <h1 aria-label={title}>
        <button
          type="button"
          className="browser-tab-switch"
          popoverTarget={menu}
          aria-expanded={open}
          aria-label="Switch shared tab"
          aria-description={`${title} · ${id} · ${count} shared tabs`}
          title={`${title} · ${id} · Switch shared tab`}
        >
          <span className="browser-tab-count">
            <Icon path="M7 7h14v14H7zM3 16V3h13" size={16} />
            {count}
          </span>
          <span className="browser-tab-title">
            <bdi>{title}</bdi>
            <small>
              <code>{id.slice(0, 8)}</code>
              {current && <bdi title={`Opened by ${current.opened_by}`}>Opened by {current.opened_by}</bdi>}
            </small>
          </span>
          <Icon path="m6 9 6 6 6-6" size={14} />
        </button>
      </h1>
      <div
        ref={layer}
        id={menu}
        popover="auto"
        role="region"
        aria-label="Switch shared tab"
        className="browser-tabs"
        onBeforeToggle={(event) => setOpen(event.newState === "open")}
        onToggle={(event) => {
          if (event.newState === "open") layer.current?.querySelector("input")?.focus({ preventScroll: true });
        }}
      >
        {open && (
          <TabResults
            tabs={tabs}
            current={id}
            pick={(next) => {
              layer.current?.hidePopover();
              switchPage(id, next);
            }}
          />
        )}
      </div>
    </>
  );
}

export function BrowserView(props: Props) {
  return isLocalId(props.id) ? <LocalBrowser id={props.id} onClose={props.onClose} /> : <SharedBrowser {...props} />;
}

function SharedBrowser({ id, onClose }: Props) {
  const browser = useBrowser(id);
  const { status, box, field, image, error, setError } = browser;
  const blank = status?.url === "about:blank";
  return (
    <section className="browser-view browser-shared" aria-label="Shared browser">
      <header className="browser-bar">
        <TabSwitcher id={id} status={status} />
        <div className="browser-control">
          <Handoff browser={browser} id={id} />
        </div>
        <button
          className="browser-hide"
          aria-label="Hide"
          onClick={onClose}
          title="Hide this view and leave the tab open for everyone"
          aria-description="Leaves the shared tab open"
        >
          Hide
        </button>
        <button
          className="browser-close"
          aria-label="Close tab"
          title="Close tab for everyone"
          aria-description="Closes this tab for everyone after confirmation"
          disabled={!status}
          onClick={async () => {
            if (await closeBrowser(id)) onClose();
          }}
        >
          Close<span> for all</span>…
        </button>
      </header>
      <Navigation browser={browser} />
      {error && (
        <p className="browser-error" role="alert">
          {error}
          <button className="link" onClick={() => setError("")}>
            Dismiss
          </button>
        </p>
      )}
      <div className="browser-viewport" data-watching={!canDrive(status)} data-loading={status?.loading} ref={box}>
        {blank && (
          <div className="browser-start">
            <Icon path={globe} size={36} />
            <h2>Shared browser</h2>
            <p>
              {canDrive(status)
                ? "Enter an address above, or start with ? to search DuckDuckGo."
                : "Take control to navigate this tab."}
            </p>
            <p>People and agents share this browser profile and its signed-in sessions.</p>
          </div>
        )}
        <canvas ref={image} aria-label="Shared browser page" />
        <textarea
          ref={field}
          tabIndex={status?.control ? 0 : -1}
          aria-label="Page input"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </div>
      <BrowserFooter browser={browser} />
    </section>
  );
}

function BrowserFooter({ browser }: { browser: Browser }) {
  const { status, field } = browser;
  const blank = status?.url === "about:blank";
  return (
    <footer className="browser-footer">
      <span className="browser-notice">
        <Icon
          size={16}
          path="M2 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM17 4a3.5 3.5 0 0 1 0 6.5M17 13a5 5 0 0 1 5 5v2"
        />
        Shared profile · people and agents
      </span>
      <span className="browser-unfocus">Shift + Esc to leave page input</span>
      {status && (
        <span className="browser-size">
          {status.width} × {status.height}
        </span>
      )}
      {!blank && canDrive(status) && (
        <button
          className="browser-icon browser-keyboard"
          aria-label="Show page keyboard"
          onClick={() => field.current?.focus({ preventScroll: true })}
        >
          <Icon path="M2 5h20v14H2zM6 9h.2M10 9h.2M14 9h.2M18 9h.2M6 12h.2M10 12h.2M14 12h.2M18 12h.2M8 15h8" />
        </button>
      )}
    </footer>
  );
}
