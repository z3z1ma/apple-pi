import { createContext, useContext } from "react";
import type { HostState } from "./api.ts";
import { personalKey, session } from "./identity.ts";
import type { Place } from "./route.ts";

export const ViewRoot = createContext("");
export const useViewRoot = () => useContext(ViewRoot);
export const projectPath = (path: string, root: string) => `${path}?${new URLSearchParams({ root })}`;
export const launchRoot = (state?: HostState) => session()?.cwd ?? state?.cwd ?? "";
export const projectRoot = (state?: HostState) => new URLSearchParams(location.search).get("root") ?? launchRoot(state);

function ownerDirectory(place: Place, state: HostState) {
  if (place.view === "terminal") return state.terminals.find((terminal) => terminal.id === place.id)?.cwd;
  if (place.view !== "trajectory" && place.view !== "place") return undefined;
  const name = place.view === "trajectory" ? place.name : place.agent;
  return state.trajectories.find((agent) => agent.name === name || agent.id === name)?.cwd;
}

// Each pane owns its own route. Pairing a conversation beside an existing
// editor changes the addressee, not the project or open files.
export function rootFor(place: Place, state: HostState | undefined) {
  if (place.view === "codebase" || place.view === "changes") return projectRoot(state);
  return (state && ownerDirectory(place, state)) ?? launchRoot(state);
}

// An explicit choice sticks to project navigation in this tab, never to
// another person's workspace, an agent's cwd, or a terminal.
const projectKey = () => personalKey(`apple-pi:projects:${session()?.sessionId}`);
export function recentProjects(): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(projectKey()) ?? "[]");
    return Array.isArray(value) ? value.filter((p): p is string => typeof p === "string" && p.startsWith("/")) : [];
  } catch {
    return [];
  }
}
export function rememberProject(root: string, previous: string) {
  const recent = [...new Set([root, previous, ...recentProjects()])].slice(0, 8);
  try {
    sessionStorage.setItem(projectKey(), JSON.stringify(recent));
  } catch {
    /* The URL still works. */
  }
}
export function projectDestination(fallback: string) {
  if (location.pathname === "/files" || location.pathname === "/changes") return fallback;
  return recentProjects()[0] ?? fallback;
}
