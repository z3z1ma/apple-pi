import { useLayoutEffect, useRef } from "react";
import { z } from "zod";
import type { HostState } from "./api.ts";
import { indexOf } from "./facts.ts";
import { personalKey, session } from "./identity.ts";
import { decodePreference } from "./preferences.ts";
import { inFront, watchVisibility } from "./reading-visibility.ts";
import type { Place } from "./route.ts";

// Split panes share tab storage. Keep only task numbers and immutable agent
// IDs; palette labels are always resolved against the current viewer's roster.
const limit = 6;
const visits = z
  .array(z.object({ id: z.union([z.int().positive(), z.string().min(1)]), at: z.int().positive() }))
  .max(limit);
function scope(state: HostState | undefined) {
  const viewer = session();
  if (viewer && state) return personalKey(`apple-pi:recent-work:${JSON.stringify([viewer.sessionId, state.host.id])}`);
  return;
}
function read(key: string) {
  try {
    return decodePreference(sessionStorage.getItem(key), visits, []);
  } catch {
    return [];
  }
}
function remember(key: string, id: string | number) {
  const next = [{ id, at: Date.now() }, ...read(key).filter((row) => row.id !== id)];
  try {
    sessionStorage.setItem(key, JSON.stringify(next.slice(0, limit)));
  } catch {
    // Storage can be disabled. Visiting work must still succeed.
  }
}

export function recentWork(state: HostState | undefined): { id: string; at: number }[] {
  const key = scope(state);
  if (!state || !key) return [];
  return read(key).flatMap(({ id, at }) => {
    if (typeof id === "number") return state.tasks.some((t) => t.id === id) ? [{ id: `task:${id}`, at }] : [];
    const agent = indexOf(state).byId.get(id);
    return agent && !agent.sideThread ? [{ id: `go:${agent.name}`, at }] : [];
  });
}

function destination(state: HostState | undefined, place: Place) {
  if (!state) return;
  if (place.view === "task") return state.tasks.find((t) => t.id === place.id)?.id;
  if (place.view !== "trajectory") return;
  const { byName, byId } = indexOf(state);
  const agent = byName.get(place.name) ?? byId.get(place.name);
  return agent?.sideThread ? undefined : agent?.id;
}

// A phone's side panel can cover #main or collapse to a tab strip without
// changing its intersection. Recheck the actual foreground on either switch.
function whenVisible(visit: () => void) {
  const main = document.getElementById("main");
  if (!main) return;
  let visible = false;
  let stopped = false;
  const check = () => {
    if (stopped || !visible || !inFront(main)) return;
    stop();
    visit();
  };
  const observer = new IntersectionObserver((entries) => {
    visible = Boolean(entries.at(-1)?.intersectionRatio);
    check();
  });
  const unwatch = watchVisibility(check);
  observer.observe(main);
  function stop() {
    stopped = true;
    observer.disconnect();
    unwatch();
  }
  return stop;
}

export function useRememberWork(state: HostState | undefined, place: Place) {
  const key = scope(state);
  const id = destination(state, place);
  const last = useRef<{ key: string; id: string | number } | null>(null);
  useLayoutEffect(() => {
    if (place.view !== "trajectory" && place.view !== "task") last.current = null;
    if (!key || id === undefined || (last.current?.key === key && last.current.id === id)) return;
    return whenVisible(() => {
      last.current = { key, id };
      remember(key, id);
    });
  }, [key, id, place.view]);
}
