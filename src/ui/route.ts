import { parseDirectionPath, parseDirectionRef, directionPath } from "../core/direction-path.ts";
import { parseIdeaPath } from "../core/idea-path.ts";
import { ideaRef, ideaSlug, parseIdeaRef } from "../core/ideas.ts";
import { canvasIdPattern, canvasRegion, type Box, type CanvasRef } from "../core/canvas.ts";
import { newSlot, sideState, slotHistory, refreshSide, writeSlots, type SideSlot } from "./side-slots.ts";
import { networkPeer } from "./network-scope.ts";
import { personalKey, session } from "./identity.ts";
// The view is the URL: / opens Nucleus, /agent/<name> an agent's record (/t/<name> before it), /task/<id> a task, /terminal/<id> a
// terminal, /browser/<id> a shared browser, /changes the Git workspace, /files the codebase, /view/<agent>/<name> a view in an agent's own directory. The query holds the side panel
// (panel=stack:<inference> or panel=file:<reference>, repeated tab= for side tabs) and the entry or app to show; line=[stdout:|stderr:]<n>
// names an output line in that entry.
import { networkFrame, pane } from "./pane.ts";
import type { HostState } from "./api.ts";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

// For display and copying only. Keep navigation, fetch and session checks on the actual document origin.
export const shareOrigin = () =>
  (window as Window & { applePiPrivateOrigin?: string }).applePiPrivateOrigin ?? location.origin;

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
  | { view: "direction"; address?: string }
  | { view: "ideas"; slug?: string; revision?: number; section?: string }
  | { view: "canvas"; id?: string }
  | { view: "changes" }
  | { view: "agents" }
  | { view: "apps" }
  | { view: "codebase" }
  | { view: "decisions"; decision?: { type: "elicitation" | "consultation"; id: number; revision?: number } }
  | { view: "supervisor"; id?: string }
  | { view: "observation"; id: number }
  | { view: "place"; agent: string; name: string };

const enc = encodeURIComponent;

// The peer stream may announce a newly started agent after go() runs. The
// frame retries that navigation when its roster catches up.
let roster: HostState | undefined;
let mirror: ((path: string, replace: boolean) => void) | undefined;
export function bindNetworkRoutes(state: HostState, visit?: NonNullable<typeof mirror>) {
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
  canvas: canvasPath,
  ideas: ideaPath,
  direction: directionPath,
  directionDraft: (kind: "proposal" | "inquiry", input: string) =>
    `${directionPath()}?${new URLSearchParams({ draft: kind, input })}`,
  changes: "/changes",
  agents: "/agents",
  apps: "/apps",
  codebase: "/files",
  decisions: "/decisions",
  decision: (type: "elicitation" | "consultation", id: number, revision?: number) =>
    `/decisions/${type === "consultation" ? "consultation/" : ""}${id}${revision ? `@${revision}` : ""}`,
  supervisor: (id?: string) => (id ? `/supervisor/${enc(id)}` : "/supervisor"),
  observation: (id: number) => `/observations/${id}`,
  trajectory: (name: string, entry?: string, line?: string) =>
    `/agent/${enc(name)}${entry ? `?entry=${enc(entry)}${line ? `&line=${enc(line)}` : ""}` : ""}`,
  task: (id: number, app?: string) => `/task/${id}${app ? `?app=${enc(app)}` : ""}`,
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
  for (const view of ["agents", "apps", "terminals", "browsers", "commands"] as const) {
    if (path === paths[view]) return { view };
  }
  const detail = matchDetail(path);
  if (detail) return detail;
  if (path === paths.home || path === paths.nucleus()) return { view: "nucleus" };
  return parseIdeaPath(path) ?? parseDirectionPath(path) ?? decisionPlace(path) ?? sharedPlace(path);
}

function ideaPath(slug?: string, revision?: number, section?: string) {
  if (slug === undefined && revision === undefined && section === undefined) return "/ideas";
  if (!slug || (section !== undefined && !ideaSlug.test(section))) throw new Error("Invalid idea link.");
  const path = ideaRef(slug, revision).slice("state:workspace".length);
  return section ? `${path}/${section}` : path;
}

export function ideaLabel({ slug, revision, section }: Extract<Place, { view: "ideas" }>) {
  if (!slug) return "Ideas";
  return `${slug}${revision ? ` @${revision}` : ""}${section ? ` · ${section}` : ""}`;
}

export function ideaLink(slug: string, revision?: number, section?: string) {
  return shareOrigin() + workspaceHref(ideaPath(slug, revision, section));
}

// A completion ID is a decimal cursor. Never round-trip it through Number.
export const completionRef = /^task:([1-9]\d*)@([1-9]\d*)$/;

function draftSource(input: string) {
  const completion = completionRef.exec(input);
  if (completion) return Number.isSafeInteger(Number(completion[1]));
  return parseIdeaRef(input)?.revision ?? parseDirectionRef(input)?.revision;
}

export function directionDraft(params: URLSearchParams) {
  const [kind, extra] = params.getAll("draft");
  const [input, more] = params.getAll("input");
  if (extra !== undefined || more !== undefined || !input || (kind !== "proposal" && kind !== "inquiry")) return;
  if (!draftSource(input)) return;
  return { kind, input } as const;
}

export function directionLabel(address?: string) {
  const record = address && parseDirectionRef(address);
  if (!record) return null;
  const lane = record.lane === "inquiry" ? "Research" : record.lane === "proposal" ? "Proposal" : "Direction";
  return `${lane}${record.revision ? ` @${record.revision}` : " · latest"} · ${record.slug}`;
}

export const directionReference = (value: string) => localReference(value, "/direction", parseDirectionPath);
export const ideaReference = (value: string): Extract<Place, { view: "ideas" }> | null =>
  localReference(value, "/ideas", parseIdeaPath);

function localReference<T>(value: string, prefix: string, parse: (path: string) => T | null) {
  if (networkPeer) return null;
  // Match the complete copied or relative URL; never normalize malformed paths,
  // strip a panel or reinterpret a different workspace's revision locally.
  for (const origin of ["", location.origin, shareOrigin()]) {
    if (value.startsWith(`${origin}${prefix}`)) return parse(value.slice(origin.length));
  }
  return null;
}

function canvasPath(id?: string, revision?: number, box?: Box, ids?: readonly string[]) {
  if (!id) return "/canvas";
  const params = new URLSearchParams();
  if (revision !== undefined) params.set("revision", String(revision));
  if (box) params.set("box", [box.x, box.y, box.w, box.h].join(","));
  // The complete crop remains reproducible even when naming thousands of
  // shapes would exceed HTTP limits on reload (especially inside panel=).
  if (ids && (!box || ids.reduce((size, item) => size + 6 + item.length, 0) <= 4000))
    for (const item of ids) params.append("item", item);
  return `/canvas/${enc(id)}${params.size ? `?${params}` : ""}`;
}

export function canvasLink({ id, revision, box, ids }: CanvasRef) {
  return shareOrigin() + workspaceHref(canvasPath(id, revision, box, ids));
}

function canvasBox(value = "") {
  const parts = value.split(",");
  if (parts.length !== 4 || parts.some((part) => !part.trim())) return;
  const [x, y, w, h] = parts.map(Number);
  return canvasRegion.safeParse({ x, y, w, h }).data;
}

function canvasRevision(value = "") {
  const revision = Number(value);
  if (Number.isSafeInteger(revision) && revision > 0 && String(revision) === value) return revision;
  return undefined;
}

function canvasFocus(params: URLSearchParams) {
  const revisions = params.getAll("revision");
  const boxes = params.getAll("box");
  if (revisions.length > 1 || boxes.length > 1) return null;
  const revision = canvasRevision(revisions[0]);
  const box = canvasBox(boxes[0]);
  if ((revisions.length && !revision) || (boxes.length && !box)) return null;
  return { ...(revision && { revision }), ...(box && { box }) };
}

function sessionTarget(id: string | undefined, params: URLSearchParams, ids: string[]) {
  const room = params.get("session")!;
  if (id || params.getAll("session").length !== 1 || !/^[-\w]{1,64}\/[0-9a-f-]{36}$/.test(room)) return null;
  return { room, ids };
}
// Never turn an invalid historical reference into an editable live canvas.
export function canvasTarget(
  id: string | undefined,
  params: URLSearchParams,
): { id?: string; room?: string; revision?: number; box?: Box; ids: string[] } | null {
  const focus = canvasFocus(params);
  const ids = params.getAll("item");
  if (!focus || !ids.every((item) => canvasIdPattern.test(item))) return null;
  if (id !== undefined && !canvasIdPattern.test(id)) return null;
  if (!id && (Object.keys(focus).length || ids.length)) return null;
  if (params.has("session")) return sessionTarget(id, params, ids);
  return { ...(id && { id }), ...focus, ids };
}

function canvasURL(value: string) {
  const url = URL.parse(value, location.origin);
  if (!url || ![location.origin, shareOrigin()].includes(url.origin)) return null;
  if (url.hash || url.username || url.password) return null;
  const params = url.searchParams;
  // A relative link in the record belongs to its authoring workspace,
  // whether read locally or through an owned peer.
  const peer = value.startsWith("/canvas/") && !params.has("network") ? networkPeer : params.get("network");
  if (peer !== networkPeer || params.getAll("network").length > 1) return null;
  return url;
}

// Only intercept links to this workspace. Rebuild from known fields rather
// than carrying arbitrary shell parameters from a message into the split.
export function canvasReferencePath(value: string) {
  const url = canvasURL(value);
  if (!url) return null;
  const params = url.searchParams;
  if ([...params.keys()].some((key) => !["network", "revision", "box", "item"].includes(key))) return null;
  const id = /^\/canvas\/([^/]+)$/.exec(url.pathname)?.[1];
  const target = canvasTarget(id, params);
  if (!target?.id) return null;
  if (!target.revision && (target.box || target.ids.length)) return null;
  return canvasPath(target.id, target.revision, target.box, target.ids);
}

// Only unqualified local addresses may open a local record.
export function referencePath(ref: string): string | undefined {
  if (parseDirectionRef(ref)) return paths.direction(ref);
  const idea = parseIdeaRef(ref);
  if (idea) return paths.ideas(idea.slug, idea.revision);
  const record = /^(run|observation|task):([1-9]\d*)$/.exec(ref);
  if (!record) return decisionPath(ref);
  const id = Number(record[2]);
  if (!Number.isSafeInteger(id)) return undefined;
  if (record[1] === "task") return paths.task(id);
  return record[1] === "run" ? `${paths.catchUp}?result=${id}` : paths.observation(id);
}

function decisionPath(ref: string) {
  const match = /^(decision|elicitation|consultation):([1-9]\d*)(?:@([1-9]\d*))?$/.exec(ref);
  if (!match) return undefined;
  const id = Number(match[2]);
  const revision = match[3] ? Number(match[3]) : undefined;
  if (!Number.isSafeInteger(id) || (revision && !Number.isSafeInteger(revision))) return undefined;
  return paths.decision(match[1] === "consultation" ? "consultation" : "elicitation", id, revision);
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
  const observation = /^\/observations\/(\d+)$/.exec(path);
  if (observation) return { view: "observation", id: Number(observation[1]) };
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
  if (path === paths.canvas()) return { view: "canvas" };
  if (path === paths.changes) return { view: "changes" };
  return { view: "nucleus" };
}

function matchDetail(path: string): Place | undefined {
  const [, agent, name] = /^\/view\/([^/]+)\/([^/]+)$/.exec(path) ?? [];
  if (agent && name) return { view: "place", agent: decodeURIComponent(agent), name: decodeURIComponent(name) };
  const [, kind, value] = /^\/(agent|t|task|terminal|browser|nucleus|canvas)\/([^/]+)$/.exec(path) ?? [];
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
    case "canvas":
      return { view: kind, id: value };
    case "browser":
    case "terminal":
      return { view: kind, id: decodeURIComponent(value) };
    default:
      return { view: "nucleus" };
  }
}

const changed = () => dispatchEvent(new Event("route"));
const lastCodebaseAgents = new Map<string | null, string>();

const projectKey = (params: URLSearchParams) => params.get("root") ?? session()?.cwd ?? null;
function restoreCodebaseAgent(url: URL) {
  if (location.pathname === paths.codebase) {
    lastCodebaseAgents.set(projectKey(new URLSearchParams(location.search)), codebaseAgent());
  }
  const lastCodebaseAgent = lastCodebaseAgents.get(projectKey(url.searchParams));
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
// Reading another conversation never changes the Codebase draft recipient.
function setSideTabs(slots: SideSlot[], active: SideSlot | undefined, reveal = false, replace = false) {
  const url = new URL(location.href);
  if (reveal && url.pathname === paths.codebase) url.searchParams.delete("code");
  if (reveal || !active) url.searchParams.delete("main");
  writeSlots(url, slots, active);
  if (url.search === location.search) return;
  writeRoute(url, replace, slots);
  changed();
}

// Only mark an actual push from the list to a conversation. A deep link
// must not send the header's back button out of this workspace.
function agentOrigin(url: URL, replace: boolean) {
  if (pane || networkFrame) return;
  // A quick switch replaces the conversation but not its return destination.
  if (replace) return history.state?.fromAgents ? { fromAgents: true } : undefined;
  if (location.pathname !== paths.agents || new URLSearchParams(location.search).has("compose")) return;
  const target = place(url.pathname);
  return target.view === "trajectory" || target.view === "network" ? { fromAgents: true } : undefined;
}

// A side action is not a new visit to the main reader. Preserve its opaque
// reading tokens while recording the new order and selection in the shell.
export function writeRoute(url: URL, replace = false, slots?: SideSlot[]) {
  const path = workspaceHref(url.pathname + url.search);
  if (pane && !pane.navigate(path, replace)) return;
  const state = { ...(slots && history.state), ...slotHistory(url, slots), ...agentOrigin(url, replace) };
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
  if (target) setSideTabs(slots, target, true);
}

export function openSide(tab: string) {
  if (pane) return pane.open(tab);
  if (tab === "browse:") return chooseSplit();
  if (networkPeer && tab.startsWith("agent:")) tab = `agent:${stableAgent(tab.slice(6))}`;
  const { slots, active } = sideState();
  const target = active?.address === tab ? active : slots.find((slot) => slot.address === tab);
  const tabs = slots.filter((slot) => slot.address !== "browse:");
  if (target) return setSideTabs(tabs, target, true);
  insertTab(tabs, tab);
}

function insertTab(tabs: SideSlot[], tab: string) {
  const recent = closedHistory();
  const closed = recent.find((v) => v.address === tab);
  const at = closed?.index ?? tabs.length;
  const next = newSlot(tab);
  tabs.splice(Math.min(at, tabs.length), 0, next);
  setSideTabs(tabs, next, true);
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
    app: params.get("app"),
  };
}
