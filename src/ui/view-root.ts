import { createContext, useContext } from "react";
import type { HostState } from "./api.ts";
import { session } from "./identity.ts";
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
