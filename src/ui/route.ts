import { newSlot, sideState, slotHistory, refreshSide, writeSlots, type SideSlot } from "./side-slots.ts";
import { networkPeer } from "./network-scope.ts";
import { personalKey } from "./identity.ts";
// The view is the URL: / opens Nucleus, /agent/<name> an agent's record (/t/<name> before it), /task/<id> a task, /terminal/<id> a
// terminal, /browser/<id> a shared browser, /changes the Git workspace, /files the codebase, /view/<agent>/<name> a view in an agent's own directory. The query holds the side panel
// (panel=stack:<inference> or panel=file:<reference>, repeated tab= for side tabs) and the entry or instrument to show; line=[stdout:|stderr:]<n>
// names an output line in that entry.
import { networkFrame, pane } from "./pane.ts";
import type { HostState } from "./api.ts";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

export type Place =
  | { view: "terminals" }
  | { view: "browsers" }
  | { view: "commands" }
  | { view: "catchUp" }
  | { view: "nucleus"; name?: string }
  | { view: "trajectory"; name: string }
  | { view: "task"; id: number }
  | { view: "terminal"; id: string }
  | { view: "browser"; id: string }
  | { view: "timeline" }
  | { view: "tasks" }
  | { view: "network"; address: string }
  | { view: "changes" }
  | { view: "codebase" }
  | { view: "decisions"; decision?: { type: "elicitation" | "consultation"; id: number; revision?: number } }
  | { view: "supervisor"; id?: string }
  | { view: "observations"; id?: number }
  | { view: "place"; agent: string; name: string };

const enc = encodeURIComponent;

// The peer stream may announce a newly started agent after go() runs. The
// frame retries that navigation when its roster catches up.
let roster: HostState | undefined;
let mirror: ((path: string, replace: boolean) => void) | undefined;
export function bindNetworkRoutes(state: HostState, visit: NonNullable<typeof mirror>) {
  roster = state;
  mirror = visit;
  return () => {
    roster = undefined;
    mirror = undefined;
  };
}

export const isAgentId = (value: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
function stableAgent(address: string) {
  if (isAgentId(address)) return address;
  const agents = (pane?.host.state ?? roster)?.trajectories;
  return agents?.find((a) => a.name === address)?.id ?? address;
}

// A copied link or a page reload must open the same machine as the live view.
export function workspaceHref(path: string) {
  if (!networkPeer) return path;
  const url = new URL(path, location.origin);
  const route = place(url.pathname);
  if (route.view === "trajectory") url.pathname = paths.trajectory(stableAgent(route.name));
  if (route.view === "nucleus" && route.name) url.pathname = paths.nucleus(stableAgent(route.name));
  url.searchParams.set("network", networkPeer);
  return url.pathname + url.search;
}

export const paths = {
  home: "/",
  terminals: "/terminal/all",
  browsers: "/browser/all",
  commands: "/terminal/commands",
  catchUp: "/catch-up",
  nucleus: (name?: string) => (name ? `/nucleus/${enc(name)}` : "/nucleus"),
  timeline: () => "/timeline",
  tasks: "/tasks",
  remote: (address: string, path?: string) => `/network/${enc(address)}${path ? `?remote=${enc(path)}` : ""}`,
  changes: "/changes",
  codebase: "/files",
  decisions: "/decisions",
  decision: (type: "elicitation" | "consultation", id: number, revision?: number) =>
    `/decisions/${type === "consultation" ? "consultation/" : ""}${id}${revision ? `@${revision}` : ""}`,
  supervisor: (id?: string) => (id ? `/supervisor/${enc(id)}` : "/supervisor"),
  observations: (id?: number) => `/observations${id === undefined ? "" : `/${id}`}`,
  trajectory: (name: string, entry?: string, line?: string) =>
    `/agent/${enc(name)}${entry ? `?entry=${enc(entry)}${line ? `&line=${enc(line)}` : ""}` : ""}`,
  task: (id: number, instrument?: string) => `/task/${id}${instrument ? `?instrument=${enc(instrument)}` : ""}`,
  browser: (id: string) => `/browser/${enc(id)}`,
  terminal: (id: string) => `/terminal/${enc(id)}`,
  // A view's address is its owner and its file name without the suffix.
  place: (agent: string, path: string) =>
    `/view/${enc(agent)}/${enc(
      path
        .split("/")
        .pop()!
        .replace(/\.(json|html)$/i, ""),
    )}`,
};

export function place(path = location.pathname): Place {
  if (path === paths.terminals) return { view: "terminals" };
  if (path === paths.browsers) return { view: "browsers" };
  if (path === paths.commands) return { view: "commands" };
  const detail = matchDetail(path);
  if (detail) return detail;
  if (path === paths.home || path === paths.nucleus()) return { view: "nucleus" };
  return decisionPlace(path) ?? sharedPlace(path);
}

export function decisionPath(ref: string) {
  const decision = /^(decision|elicitation|consultation):([1-9]\d*)(?:@([1-9]\d*))?$/.exec(ref);
  return (
    decision &&
    paths.decision(
      decision[1] === "consultation" ? "consultation" : "elicitation",
      Number(decision[2]),
      Number(decision[3]) || undefined,
    )
  );
}

function decisionPlace(path: string): Place | undefined {
  if (path === paths.decisions) return { view: "decisions" };
  const decision = /^\/decisions\/(consultation\/)?([1-9]\d*)(?:@([1-9]\d*))?$/.exec(path);
  if (decision)
    return {
      view: "decisions",
      decision: {
        type: decision[1] ? "consultation" : "elicitation",
        id: Number(decision[2]),
        ...(decision[3] && { revision: Number(decision[3]) }),
      },
    };
  return undefined;
}

function recordPlace(path: string): Place | undefined {
  if (path === paths.supervisor()) return { view: "supervisor" };
  const report = /^\/supervisor\/([^/]+)$/.exec(path)?.[1];
  if (report) return { view: "supervisor", id: decodeURIComponent(report) };
  const observation = /^\/observations(?:\/(\d+))?$/.exec(path);
  if (observation)
    return observation[1] ? { view: "observations", id: Number(observation[1]) } : { view: "observations" };
  return undefined;
}

function sharedPlace(path: string): Place {
  const record = recordPlace(path);
  if (record) return record;
  if (path === paths.catchUp) return { view: "catchUp" };
  if (path === "/timeline") return { view: "timeline" };
  const remote = /^\/network\/([^/]+)$/.exec(path)?.[1];
  if (remote) return { view: "network", address: decodeURIComponent(remote) };
  if (path === "/tasks") return { view: "tasks" };
  if (path === paths.codebase) return { view: "codebase" };
  if (path === paths.changes) return { view: "changes" };
  return { view: "nucleus" };
}

function matchDetail(path: string): Place | undefined {
  const [, agent, name] = /^\/view\/([^/]+)\/([^/]+)$/.exec(path) ?? [];
  if (agent && name) return { view: "place", agent: decodeURIComponent(agent), name: decodeURIComponent(name) };
  const [, kind, value] = /^\/(agent|t|task|terminal|browser|nucleus)\/([^/]+)$/.exec(path) ?? [];
  return value ? detailPlace(kind, value) : undefined;
}

function detailPlace(kind: string | undefined, value: string): Place {
  switch (kind) {
    case "nucleus":
      return { view: kind, name: decodeURIComponent(value) };
    case "agent":
    case "t":
      return { view: "trajectory", name: decodeURIComponent(value) };
    case "task":
      return { view: "task", id: Number(value) };
    case "browser":
    case "terminal":
      return { view: kind, id: decodeURIComponent(value) };
    default:
      return { view: "nucleus" };
  }
}

const changed = () => dispatchEvent(new Event("route"));
const lastCodebaseAgents = new Map<string | null, string>();

function restoreCodebaseAgent(url: URL) {
  if (location.pathname === paths.codebase) {
    lastCodebaseAgents.set(new URLSearchParams(location.search).get("root"), codebaseAgent());
  }
  const lastCodebaseAgent = lastCodebaseAgents.get(url.searchParams.get("root"));
  if (
    url.pathname === paths.codebase &&
    !url.searchParams.has("agent") &&
    !url.searchParams.has("file") &&
    lastCodebaseAgent
  ) {
    url.searchParams.set("agent", lastCodebaseAgent);
  }
}

function alreadyInProject(url: URL) {
  return (
    url.pathname === paths.codebase &&
    location.pathname === url.pathname &&
    (!url.search ||
      (url.searchParams.size === 1 &&
        url.searchParams.has("root") &&
        url.searchParams.get("root") === new URLSearchParams(location.search).get("root")))
  );
}

// A narrow workspace keeps both panes mounted. The selected surface, like
// the active side tab, is part of the address so Back restores it too.
const phone = "(max-width: 760px)";
const workbench = "(max-width: 1100px)";
function mainFlag(path: string) {
  if (path === paths.codebase) return matchMedia(workbench).matches ? "code" : null;
  return matchMedia(phone).matches ? "main" : null;
}
function surface() {
  const params = new URLSearchParams(location.search);
  if (pane || !params.get("panel")) return null;
  const flag = mainFlag(location.pathname);
  if (!flag) return null;
  return params.get(flag) === "1" ? "main" : "side";
}
export const mainCovered = () => surface() === "side";
export const sideCovered = () => surface() === "main";

// For user-initiated focus, remove inert in the same gesture as focus().
export function revealMain() {
  const flag = mainFlag(location.pathname);
  if (flag && mainCovered()) flushSync(() => setParam(flag, "1"));
}

function retainPanel(url: URL) {
  const previous = new URLSearchParams(location.search);
  const panel = previous.get("panel");
  if (!panel || url.searchParams.has("panel")) return;
  url.searchParams.set("panel", panel);
  for (const tab of previous.getAll("tab")) url.searchParams.append("tab", tab);
  if (previous.has("tabIndex")) url.searchParams.set("tabIndex", previous.get("tabIndex")!);
  const flag = mainFlag(url.pathname);
  if (flag) url.searchParams.set(flag, "1");
}

// Opens another view; the side panel stays open across views.
export function go(path: string, replace = false) {
  const url = new URL(path, location.origin);
  if (alreadyInProject(url)) return revealMain();
  restoreCodebaseAgent(url);
  retainPanel(url);
  if (workspaceHref(url.pathname + url.search) === location.pathname + location.search) return;
  writeRoute(url, replace);
  changed();
}

const RECENT = "apple-pi:closed-side-tabs";
type ClosedTab = { address: string; index: number };
function isClosedTab(value: unknown): value is ClosedTab {
  return (
    typeof value === "object" &&
    value !== null &&
    "address" in value &&
    typeof value.address === "string" &&
    "index" in value &&
    typeof value.index === "number" &&
    Number.isInteger(value.index) &&
    value.index >= 0
  );
}
function closedHistory(): ClosedTab[] {
  try {
    const values: unknown = JSON.parse(sessionStorage.getItem(personalKey(RECENT)) ?? "[]");
    return Array.isArray(values) ? values.filter(isClosedTab) : [];
  } catch {
    return [];
  }
}
function rememberClosed(address: string, index: number) {
  if (address !== "browse:") saveClosed([{ address, index }, ...closedHistory()].slice(0, 20));
}
function saveClosed(tabs: ClosedTab[]) {
  try {
    sessionStorage.setItem(personalKey(RECENT), JSON.stringify(tabs));
  } catch {
    // A browser refusing session storage does not prevent navigation.
  }
}
function updatePairing(url: URL, pairing: string | undefined, reveal: boolean) {
  if (pairing !== undefined) {
    if (pairing) url.searchParams.set("agent", pairing);
    else url.searchParams.delete("agent");
  }
  if (reveal && url.pathname === paths.codebase) url.searchParams.delete("code");
}
function setSideTabs(
  slots: SideSlot[],
  active: SideSlot | undefined,
  pairing?: string,
  reveal = false,
  replace = false,
) {
  const url = new URL(location.href);
  updatePairing(url, pairing, reveal);
  if (reveal || !active) url.searchParams.delete("main");
  writeSlots(url, slots, active);
  if (url.search === location.search) return;
  writeRoute(url, replace, slots);
  changed();
}

// A side action is not a new visit to the main reader. Preserve its opaque
// reading tokens while recording the new order and selection in the shell.
export function writeRoute(url: URL, replace = false, slots?: SideSlot[]) {
  const path = workspaceHref(url.pathname + url.search);
  if (pane && !pane.navigate(path, replace)) return;
  const state = { ...(slots && history.state), ...slotHistory(url, slots) };
  if (pane || networkFrame || replace) history.replaceState(state, "", path);
  else history.pushState(state, "", path);
  refreshSide();
  mirror?.(path, replace);
}

function splitAddress(path: string) {
  const url = new URL(path, location.origin);
  url.searchParams.delete("network");
  url.searchParams.delete("panel");
  url.searchParams.delete("main");
  url.searchParams.delete("tab");
  url.searchParams.delete("tabIndex");
  if (!url.search) {
    const target = place(url.pathname);
    if (target.view === "trajectory") return `agent:${target.name}`;
    if (target.view === "terminal" || target.view === "browser") return `${target.view}:${target.id}`;
    if (target.view === "changes") return "changes:";
  }
  return `route:${url.pathname}${url.search}`;
}

export function chooseSplit() {
  if (pane) return pane.open("browse:");
  dispatchEvent(new Event("split-palette"));
}

export function openSplit(path: string) {
  openSide(splitAddress(workspaceHref(path)));
}

export function navigateSplit(path: string, replace: boolean) {
  const { slots, active } = sideState();
  if (!active) return;
  const next = { ...active, address: splitAddress(path) };
  setSideTabs(
    slots.map((slot) => (slot === active ? next : slot)),
    next,
    undefined,
    false,
    replace,
  );
}

// Change project views in one shell history entry, including inactive side
// tabs. Never carry a relative file or a paired recipient into another tree.
function retarget(url: URL, root: string) {
  if (url.pathname !== paths.codebase && url.pathname !== paths.changes) return;
  if (url.searchParams.get("root") === root) return;
  url.searchParams.set("root", root);
  url.searchParams.delete("file");
  url.searchParams.delete("agent");
}
function projectTab(tab: string, root: string) {
  if (tab === "changes:") tab = `route:${paths.changes}`;
  if (!/^route:\/(files|changes)(?:\?|$)/.test(tab)) return tab;
  const url = new URL(tab.slice(6), location.origin);
  retarget(url, root);
  return `route:${url.pathname}${url.search}`;
}
export function switchProject(root: string): void {
  if (pane) return pane.switchProject(root);
  const url = new URL(location.href);
  retarget(url, root);
  const { slots, active } = sideState();
  const next = slots.map((slot) => ({ ...slot, address: projectTab(slot.address, root) }));
  if (active) writeSlots(url, next, next[slots.indexOf(active)]);
  if (url.search === location.search) return;
  writeRoute(url, false, next);
  changed();
}

export function activateSide(id: string) {
  const { slots } = sideState();
  const target = slots.find((slot) => slot.id === id);
  if (target) setSideTabs(slots, target, undefined, true);
}

export function openSide(tab: string, codebaseAgent?: string) {
  if (pane) {
    if (codebaseAgent !== undefined) setParam("agent", codebaseAgent || null);
    return pane.open(tab);
  }
  if (tab === "browse:") return chooseSplit();
  if (networkPeer && tab.startsWith("agent:")) tab = `agent:${stableAgent(tab.slice(6))}`;
  const { slots, active } = sideState();
  const target = active?.address === tab ? active : slots.find((slot) => slot.address === tab);
  const tabs = slots.filter((slot) => slot.address !== "browse:");
  if (target) return setSideTabs(tabs, target, codebaseAgent, true);
  insertTab(tabs, tab, codebaseAgent);
}

function insertTab(tabs: SideSlot[], tab: string, pairing?: string) {
  const recent = closedHistory();
  const closed = recent.find((v) => v.address === tab);
  const at = closed?.index ?? tabs.length;
  const next = newSlot(tab);
  tabs.splice(Math.min(at, tabs.length), 0, next);
  setSideTabs(tabs, next, pairing, true);
  if (closed) saveClosed(recent.filter((v) => v !== closed));
}

export function closeSide(id = sideState().active?.id) {
  const { slots, active } = sideState();
  const i = slots.findIndex((slot) => slot.id === id);
  if (i < 0) return;
  rememberClosed(slots[i]!.address, i);
  const remaining = slots.filter((slot) => slot.id !== id);
  setSideTabs(remaining, active?.id !== id ? active : remaining[Math.min(i, remaining.length - 1)]);
}

export function reopenSide() {
  const last = closedHistory()[0]?.address;
  if (!last) return chooseSplit();
  insertTab([...sideState().slots], last);
}

export function setParam(name: string, value: string | null) {
  if (name === "panel") {
    if (value === null) closeSide();
    else openSide(value);
    return;
  }
  const url = new URL(location.href);
  if (value === null) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  writeRoute(url);
  changed();
}

export const codebaseAgent = () => new URLSearchParams(location.search).get("agent") ?? "";
export const codebaseOnly = () => new URLSearchParams(location.search).get("code") === "1";

export function clearCodebaseAgent(activeAgentName: string | undefined) {
  const old = new URLSearchParams(location.search).get("panel");
  if (!activeAgentName || old !== `agent:${stableAgent(activeAgentName)}`) return setParam("agent", null);
  const { slots, active } = sideState();
  const tabs = slots.filter((slot) => slot !== active);
  setSideTabs(tabs, tabs.at(-1), "");
}

export const codebaseFilePath = () => new URLSearchParams(location.search).get("file");

// Jump from retained evidence to a live working file, leaving the original evidence beside it.
export function openCodebaseFile(root: string, path: string) {
  const params = new URLSearchParams({ root, file: path });
  if (location.pathname === paths.codebase && codebaseAgent()) params.set("agent", codebaseAgent());
  params.set("code", "1");
  go(`${paths.codebase}?${params}`);
}

// Browsing files keeps the address shareable without adding a browser Back stop for every preview.
export function showCodebaseFile(path: string | null) {
  if (location.pathname !== paths.codebase || codebaseFilePath() === path) return;
  const url = new URL(location.href);
  if (path) url.searchParams.set("file", path);
  else url.searchParams.delete("file");
  writeRoute(url, true);
}

export function useRoute() {
  const [, render] = useState(0);
  useEffect(() => {
    const update = () => render((n) => n + 1);
    const media = [matchMedia(phone), matchMedia(workbench)];
    for (const query of media) query.addEventListener("change", update);
    addEventListener("popstate", update);
    addEventListener("route", update);
    return () => {
      for (const query of media) query.removeEventListener("change", update);
      removeEventListener("popstate", update);
      removeEventListener("route", update);
    };
  }, []);
  const params = new URLSearchParams(location.search);
  return {
    place: place(),
    panel: pane ? null : params.get("panel"),
    entry: params.get("entry"),
    line: params.get("line"),
    instrument: params.get("instrument"),
  };
}
