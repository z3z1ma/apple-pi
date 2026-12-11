// The view is the URL: / is the floor, /agent/<name> an agent's record (/t/<name> before it), /task/<id> a task, /terminal/<id> a
// terminal, /changes the Git workspace, /view/<agent>/<name> a view in an agent's own directory. The query holds the side panel
// (panel=stack:<inference> or panel=file:<reference>, repeated tab= for side tabs) and the entry or instrument to show; line=[stdout:|stderr:]<n>
// names an output line in that entry.
import { useEffect, useState } from "react";

export type Place =
  | { view: "floor" }
  | { view: "trajectory"; name: string }
  | { view: "task"; id: number }
  | { view: "terminal"; id: string }
  | { view: "timeline" }
  | { view: "tasks" }
  | { view: "changes" }
  | { view: "observations"; id?: number }
  | { view: "place"; agent: string; name: string };

const enc = encodeURIComponent;

export const paths = {
  floor: "/",
  timeline: () => "/timeline",
  tasks: "/tasks",
  changes: "/changes",
  observations: (id?: number) => `/observations${id === undefined ? "" : `/${id}`}`,
  trajectory: (name: string, entry?: string, line?: string) =>
    `/agent/${enc(name)}${entry ? `?entry=${enc(entry)}${line ? `&line=${enc(line)}` : ""}` : ""}`,
  task: (id: number, instrument?: string) => `/task/${id}${instrument ? `?instrument=${enc(instrument)}` : ""}`,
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

function place(): Place {
  const path = location.pathname;
  const [, agent, name] = /^\/view\/([^/]+)\/([^/]+)$/.exec(path) ?? [];
  if (agent && name) return { view: "place", agent: decodeURIComponent(agent), name: decodeURIComponent(name) };
  const [, kind, value] = /^\/(agent|t|task|terminal)\/([^/]+)$/.exec(path) ?? [];
  if (value) return detailPlace(kind, value);
  return sharedPlace(path);
}

function sharedPlace(path: string): Place {
  if (path === "/timeline") return { view: "timeline" };
  const observation = /^\/observations(?:\/(\d+))?$/.exec(path);
  if (observation)
    return observation[1] ? { view: "observations", id: Number(observation[1]) } : { view: "observations" };
  if (path === "/tasks") return { view: "tasks" };
  if (path === paths.changes) return { view: "changes" };
  return { view: "floor" };
}

function detailPlace(kind: string | undefined, value: string): Place {
  switch (kind) {
    case "agent":
    case "t":
      return { view: "trajectory", name: decodeURIComponent(value) };
    case "task":
      return { view: "task", id: Number(value) };
    case "terminal":
      return { view: "terminal", id: decodeURIComponent(value) };
    default:
      return { view: "floor" };
  }
}

const changed = () => dispatchEvent(new Event("route"));

// Opens another view; the side panel stays open across views.
export function go(path: string) {
  const url = new URL(path, location.origin);
  const previous = new URLSearchParams(location.search);
  const panel = previous.get("panel");
  if (panel && !url.searchParams.has("panel")) {
    url.searchParams.set("panel", panel);
    for (const tab of previous.getAll("tab")) url.searchParams.append("tab", tab);
  }
  if (url.pathname + url.search === location.pathname + location.search) return;
  history.pushState(null, "", url.pathname + url.search);
  changed();
}

// The active address remains `panel` for existing links and single-view URLs; `tab` lists the open tabs in order.
export function sideTabs(params = new URLSearchParams(location.search)): string[] {
  const active = params.get("panel");
  return active ? [...new Set([...params.getAll("tab"), active].filter(Boolean))] : [];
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
    const values: unknown = JSON.parse(sessionStorage.getItem(RECENT) ?? "[]");
    return Array.isArray(values) ? values.filter(isClosedTab) : [];
  } catch {
    return [];
  }
}
export function recentlyClosedTabs(): string[] {
  return closedHistory().map((tab) => tab.address);
}
function rememberClosed(address: string, index: number) {
  if (address === "browse:") return;
  try {
    sessionStorage.setItem(
      RECENT,
      JSON.stringify([{ address, index }, ...closedHistory().filter((v) => v.address !== address)].slice(0, 20)),
    );
  } catch {
    // A browser refusing session storage does not prevent navigation.
  }
}
function setSideTabs(tabs: string[], active: string | null) {
  const url = new URL(location.href);
  url.searchParams.delete("tab");
  if (active) {
    url.searchParams.set("panel", active);
    if (tabs.length > 1) for (const tab of tabs) url.searchParams.append("tab", tab);
  } else url.searchParams.delete("panel");
  if (url.search === location.search) return;
  history.pushState(null, "", url.pathname + url.search);
  changed();
}

export function openSide(tab: string) {
  const tabs = sideTabs().filter((v) => v !== "browse:" || tab === "browse:");
  if (!tabs.includes(tab)) {
    const at = closedHistory().find((v) => v.address === tab)?.index ?? tabs.length;
    tabs.splice(Math.min(at, tabs.length), 0, tab);
  }
  setSideTabs(tabs, tab);
}

export function closeSide(tab = new URLSearchParams(location.search).get("panel")) {
  if (!tab) return;
  const tabs = sideTabs();
  if (!tabs.includes(tab)) return;
  rememberClosed(tab, tabs.indexOf(tab));
  const remaining = tabs.filter((v) => v !== tab);
  const active = new URLSearchParams(location.search).get("panel");
  setSideTabs(
    remaining,
    active !== tab ? active : (remaining[Math.min(tabs.indexOf(tab), remaining.length - 1)] ?? null),
  );
}

export function reopenSide() {
  openSide(recentlyClosedTabs().find((tab) => !sideTabs().includes(tab)) ?? "browse:");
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
  history.pushState(null, "", url.pathname + url.search);
  changed();
}

export function useRoute() {
  const [, render] = useState(0);
  useEffect(() => {
    const update = () => render((n) => n + 1);
    addEventListener("popstate", update);
    addEventListener("route", update);
    return () => {
      removeEventListener("popstate", update);
      removeEventListener("route", update);
    };
  }, []);
  const params = new URLSearchParams(location.search);
  return {
    place: place(),
    panel: params.get("panel"),
    entry: params.get("entry"),
    line: params.get("line"),
    instrument: params.get("instrument"),
  };
}
