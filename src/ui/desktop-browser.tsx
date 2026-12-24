import { useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AgentPicker } from "./agent-picker.tsx";
import { showRefusal } from "./api.ts";
import { ask } from "./controls.tsx";
import { networkPeer } from "./network-scope.ts";
import { Workspace } from "./views/host.tsx";
import "./desktop-browser.css";

type Bridge = { postMessage: (message: object) => Promise<unknown> };
type Grant = { id: string; name: string; background: boolean };
type Tab = {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  ready: boolean;
  grant: Grant | undefined;
};
const desktop = window as Window & { applePiBrowser?: Bridge };
const native = window === window.top && !networkPeer ? desktop.applePiBrowser : undefined;
const blank = "about:blank";
const ended = { error: "Tab access ended." };

// The workspace owns the tabs, not the pane. In particular an agent can open
// and use a background tab without the person ever opening the Browser split.
const tabs: Tab[] = [];
let selected: Tab | undefined;
let slot: HTMLElement | undefined;
const listeners = new Set<() => void>();
let revision = 0;
const snapshot = () => revision;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function changed() {
  revision++;
  listeners.forEach((listener) => listener());
}
function failure(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
async function send(message: object) {
  const result = await native!.postMessage(message);
  if (result && typeof result === "object" && "error" in result) throw new Error(String(result.error));
  return result;
}
function notify(message: object) {
  void send(message).catch((error) => showRefusal(failure(error)));
}
function revoke(tab: Tab) {
  const grant = tab.grant;
  if (!grant) return;
  tab.grant = undefined;
  if (tab.ready && tabs.includes(tab)) notify({ action: "revoke", id: tab.id, grant: grant.id });
  window.dispatchEvent(new CustomEvent("apple-pi-browser-ended", { detail: grant.id }));
  changed();
}
function releaseSelection() {
  if (selected?.grant && !selected.grant.background) revoke(selected);
}
function select(tab: Tab | undefined) {
  if (tab === selected) return;
  releaseSelection();
  selected = tab;
  changed();
}
function remove(tab: Tab) {
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  tabs.splice(index, 1);
  revoke(tab);
  if (tab === selected) select(tabs[index] ?? tabs.at(-1));
  else changed();
}
function close(tab: Tab) {
  remove(tab);
  notify({ action: "close", id: tab.id });
  if (slot && !tabs.length) newTab();
}
const reset = native
  ? send({ action: "reset" }).then(
      () => null,
      (error) => ({ error: failure(error) }),
    )
  : null;
async function create(url: string, grant?: Grant) {
  const id = crypto.randomUUID();
  const tab: Tab = { id, url, title: "", loading: false, canGoBack: false, canGoForward: false, ready: false, grant };
  tabs.push(tab);
  if (!grant || !selected) select(tab);
  else changed();
  try {
    const problem = await reset;
    if (problem) throw new Error(problem.error);
    if (!tabs.includes(tab)) return ended;
    await send({ action: "create", id, url });
    // A close can reach the native UI thread before the original create.
    if (!tabs.includes(tab)) {
      notify({ action: "close", id });
      return ended;
    }
    tab.ready = true;
    changed();
    return grant && tab.grant !== grant ? ended : true;
  } catch (error) {
    if (!tabs.includes(tab)) return ended;
    // The driver still needs the open failure reply, not an ended event.
    tab.grant = undefined;
    remove(tab);
    return { error: failure(error) };
  }
}
function newTab(url = blank) {
  void create(url).then((result) => {
    if (result !== true && result !== ended) showRefusal(result.error);
  });
}
function visible(tab: Tab) {
  return tab === selected && tab.ready && !document.hidden && !!slot?.clientWidth && !!slot.clientHeight;
}
function siteDescription(url: string) {
  const site = URL.parse(url)?.origin;
  return url === blank ? "This tab is blank." : `Current site: ${site && site !== "null" ? site : "Unknown"}`;
}

async function share(name: string) {
  const tab = selected;
  if (!tab || tab.grant || !visible(tab)) return false;
  const url = tab.url;
  const ok = await ask(
    `Give ${name} control of this tab?`,
    [
      siteDescription(url),
      "The agent can read, screenshot and act on any page it visits in this tab, including signed-in pages. Results may appear in the workspace record.",
      "Control does not give the agent permission to use your accounts. Give that permission separately.",
      "Access ends in 10 minutes. To end it sooner, choose Take back control, switch tabs or hide the browser.",
    ],
    "Give control",
  );
  if (!ok || tab.grant || tab.url !== url || !visible(tab)) return false;
  tab.grant = { id: `native-${crypto.randomUUID()}`, name, background: false };
  changed();
  return tab.grant.id;
}
async function closeOwned(tab: Tab, grant: Grant) {
  if (!grant.background) return { error: "Only the person can close a shared tab." };
  await send({ action: "close", id: tab.id });
  remove(tab);
  if (slot && !tabs.length) newTab();
  return {};
}
async function execute(tab: Tab, command: { action: string }) {
  const grant = tab.grant!;
  if (!tab.ready) return { error: "Tab is opening." };
  if (!grant.background && !visible(tab)) return { error: "The browser is covered. Wait for the person to return." };
  try {
    if (command.action === "close") return await closeOwned(tab, grant);
    const result = await send({ action: "execute", id: tab.id, command: { ...command, grant: grant.id } });
    // A snapshot may have started before a switch, release or take-back.
    return tab.grant === grant ? result : ended;
  } catch (error) {
    return tab.grant === grant ? { error: failure(error) } : ended;
  }
}
type Request =
  | { open: { id: string; name: string; url: string } }
  | { share: string }
  | { select: string }
  | { id: string; revoke: true }
  | { id: string; command: { action: string } };
async function postMessage(message: object) {
  const request = message as Request;
  if ("open" in request) {
    const { id, name, url } = request.open;
    if (tabs.some((t) => t.grant?.id === id)) return { error: "Tab already open." };
    return create(url, { id, name, background: true });
  }
  if ("share" in request) return share(request.share);
  const id = "select" in request ? request.select : request.id;
  const tab = tabs.find((t) => t.grant && t.grant.id === id);
  if (!tab) return ended;
  if ("select" in request) select(tab);
  else if ("revoke" in request) revoke(tab);
  else return execute(tab, request.command);
  return true;
}
export const desktopAdapter: Bridge | undefined = native ? { postMessage } : undefined;

if (native) {
  window.addEventListener("apple-pi-browser-update", (event) => {
    const update = (event as CustomEvent<Partial<Tab>>).detail;
    const tab = tabs.find((t) => t.id === update.id);
    if (!tab) return;
    tab.url = update.url ?? tab.url;
    tab.title = update.title ?? tab.title;
    tab.loading = update.loading ?? tab.loading;
    tab.canGoBack = update.canGoBack ?? tab.canGoBack;
    tab.canGoForward = update.canGoForward ?? tab.canGoForward;
    if (tab.grant?.background) {
      const detail = { id: tab.grant.id, title: tab.title, url: tab.url };
      window.dispatchEvent(new CustomEvent("apple-pi-desktop-tab", { detail }));
    }
    changed();
  });
  window.addEventListener("apple-pi-browser-popup", (event) =>
    newTab((event as CustomEvent<{ url: string }>).detail.url),
  );
}

// Unlike a web page inside the DOM, a native child view would cover workspace
// dialogs. The shared .local-browser-slot rule collapses it under overlays.
function position() {
  if (!slot || document.hidden || !slot.parentElement?.clientWidth || !slot.parentElement.clientHeight)
    releaseSelection();
  if (!selected || !visible(selected)) return notify({ action: "hide" });
  const rect = slot!.getBoundingClientRect();
  const left = Math.max(0, rect.left),
    top = Math.max(0, rect.top);
  const width = Math.min(innerWidth, rect.right) - left,
    height = Math.min(innerHeight, rect.bottom) - top;
  if (width <= 0 || height <= 0) return notify({ action: "hide" });
  const frame = [left / innerWidth, top / innerHeight, width / innerWidth, height / innerHeight];
  notify({ action: "show", id: selected.id, frame });
}
function mount(node: HTMLElement) {
  slot = node;
  if (!tabs.length) newTab();
  const observer = new ResizeObserver(position);
  observer.observe(node);
  observer.observe(node.parentElement!);
  const controller = new AbortController();
  const { signal } = controller;
  function hide() {
    releaseSelection();
    notify({ action: "hide" });
  }
  window.addEventListener("resize", position, { signal });
  window.addEventListener("pageshow", position, { signal });
  window.addEventListener("pagehide", hide, { signal });
  document.addEventListener("visibilitychange", position, { signal });
  return () => {
    observer.disconnect();
    controller.abort();
    slot = undefined;
    hide();
  };
}

const paths = {
  Back: "M10.5 3 5 8l5.5 5",
  Forward: "m5.5 3 5.5 5-5.5 5",
  Reload: "M13 7a5.2 5.2 0 1 0 0 3M13 2.5V7H8.5",
  Stop: "M3 3l10 10M3 13 13 3",
  Close: "m4 4 8 8m0-8-8 8",
  New: "M8 2v12M2 8h12",
  Go: "M2 8h12M9 3l5 5-5 5",
};
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d={paths[name]} />
    </svg>
  );
}
function TabButton({ tab }: { tab: Tab }) {
  const current = tab === selected;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (current) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);
  const label = tab.title || (tab.url === blank ? "New tab" : tab.url);
  return (
    <div
      className="desktop-tab"
      ref={ref}
      data-current={current}
      data-loading={tab.loading}
      onAuxClick={(event) => {
        if (event.button === 1) close(tab);
      }}
    >
      <button
        type="button"
        aria-current={current}
        aria-label={`Switch to ${label}${tab.grant ? `, controlled by ${tab.grant.name}` : ""}`}
        title={`${tab.grant ? `${tab.grant.name} · ` : ""}${label}\n${tab.url}`}
        onClick={() => select(tab)}
      >
        {tab.grant && <strong dir="auto">{tab.grant.name}</strong>}
        <bdi>{label}</bdi>
      </button>
      <button type="button" aria-label={`Close tab: ${label}`} title="Close tab" onClick={() => close(tab)}>
        <Icon name="Close" />
      </button>
    </div>
  );
}
function controlMode(grant?: Grant) {
  if (!grant) return "person";
  return grant.background ? "background" : "shared";
}

function Access({ tab }: { tab: Tab }) {
  const { state } = useContext(Workspace);
  const agents = useMemo(() => state?.trajectories.filter((agent) => !agent.held) ?? [], [state?.trajectories]);
  const grant = tab.grant;
  const row = useRef<HTMLDivElement>(null);
  const previous = useRef(grant);
  useLayoutEffect(() => {
    // Keep keyboard focus on the replacement action after a handoff, not on tab switches.
    if (grant !== previous.current && document.activeElement === document.body)
      row.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    previous.current = grant;
  }, [grant]);
  return (
    <div className="desktop-access" ref={row} data-control={controlMode(grant)}>
      <span role="status" aria-atomic="true">
        {grant ? (
          <>
            <bdi>{grant.name}</bdi> controls this tab
          </>
        ) : (
          "You control this tab"
        )}
      </span>
      {grant ? (
        <button
          type="button"
          className="btn stop"
          onClick={() => revoke(tab)}
          aria-label={`Take back control from ${grant.name}`}
        >
          Take back control
        </button>
      ) : (
        <AgentPicker
          state={state}
          agents={agents}
          label="Give control of this tab to an agent"
          placeholder={agents.length ? "Give control…" : "No agents available"}
          selected=""
          disabled={!tab.ready || !agents.length}
          onSelect={(id) => window.dispatchEvent(new CustomEvent("apple-pi-browser-share", { detail: id }))}
        />
      )}
      <span className="desktop-profile">
        {grant?.background && "Control continues when you switch tabs or hide the browser. "}
        Tabs share sign-ins. Agents need separate permission to use your accounts.
      </span>
    </div>
  );
}
function webAddress(url: URL) {
  return /^https?:$/.test(url.protocol) && !url.username && !url.password;
}
function invalidAddress(value: string) {
  return !value || /^(?:~|\.{0,2})\//.test(value) || value.includes("\\");
}
function destination(text: string) {
  const value = text.trim();
  const invalid = new Error("Enter a search or a web address without embedded credentials.");
  if (invalidAddress(value)) throw invalid;
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/?#]|$)/i.test(value);
  const scheme = /^[a-z][\w+.-]*:/i.test(value) && !/^[\w.-]+:\d+(?:[/?#]|$)/.test(value);
  if (!scheme && !local && !/^[^\s/?#]+[.@:]/.test(value)) {
    // Never send a short intranet path or query string to a search engine.
    if (/^[^\s]*[/?#@:]/.test(value)) throw invalid;
    return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
  }
  const url = new URL(scheme ? value : `${local ? "http" : "https"}://${value}`);
  if (!webAddress(url)) throw invalid;
  return url.href;
}
function Navigation({ tab }: { tab: Tab }) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string>();
  const url = tab.url === blank ? "" : tab.url;
  const disabled = !tab.ready || !!tab.grant;
  useLayoutEffect(() => {
    if (!disabled && !url) input.current?.focus({ preventScroll: true });
  }, [disabled, url]);
  function navigate(action: string) {
    if (tab !== selected || disabled) return;
    try {
      const command = action === "navigate" ? { action, url: destination(draft ?? url) } : { action };
      notify({ action: "execute", id: tab.id, command });
      setDraft(undefined);
      input.current?.blur();
    } catch (error) {
      showRefusal(failure(error));
      input.current?.select();
    }
  }
  const button = (name: "Back" | "Forward" | "Stop" | "Reload", available = true) => (
    <button
      className="browser-icon"
      type="button"
      title={name}
      aria-label={name}
      disabled={disabled || !available}
      onClick={() => navigate(name.toLowerCase())}
    >
      <Icon name={name} />
    </button>
  );
  return (
    <form
      className="browser-nav desktop-nav"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDraft(undefined);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        navigate("navigate");
      }}
    >
      {button("Back", tab.canGoBack)}
      {button("Forward", tab.canGoForward)}
      {button(tab.loading ? "Stop" : "Reload")}
      <div className="browser-address">
        <input
          ref={input}
          type="text"
          aria-label="Search or enter web address"
          dir="ltr"
          placeholder="Search or enter web address"
          autoComplete="off"
          spellCheck={false}
          value={draft ?? url}
          readOnly={disabled}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              event.currentTarget.blur();
            }
          }}
        />
        <button
          className="browser-icon"
          type="submit"
          title="Go"
          aria-label="Go"
          disabled={disabled || !(draft ?? url).trim()}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Icon name="Go" />
        </button>
      </div>
    </form>
  );
}
export function DesktopBrowser({ onClose }: { onClose: () => void }) {
  useSyncExternalStore(subscribe, snapshot);
  const ref = useRef<HTMLDivElement>(null);
  const tab = selected;
  useLayoutEffect(() => mount(ref.current!), []);
  // The parent may select a Machine row in its layout effect. Do not flash
  // the previously selected native page before that selection takes effect.
  useLayoutEffect(() => {
    queueMicrotask(() => {
      if (ref.current === slot && selected === tab) position();
    });
  }, [tab, tab?.ready]);
  return (
    <section className="browser-view desktop-browser" aria-label="Local browser">
      <header className="desktop-strip">
        <nav aria-label="Browser tabs">
          {tabs.map((item) => (
            <TabButton key={item.id} tab={item} />
          ))}
        </nav>
        <button type="button" className="btn" aria-label="New tab" title="New tab" onClick={() => newTab()}>
          <Icon name="New" />
        </button>
        <button type="button" className="btn" onClick={onClose} title="Minimize without closing your tabs">
          Minimize
        </button>
      </header>
      {tab && <Access key={`access-${tab.id}`} tab={tab} />}
      {tab && <Navigation key={tab.id} tab={tab} />}
      <div ref={ref} className="local-browser-slot" />
    </section>
  );
}
