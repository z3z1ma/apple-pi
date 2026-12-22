import { useLayoutEffect, useRef } from "react";
import { z } from "zod";
import type { HostState } from "./api.ts";
import { indexOf } from "./facts.ts";
import { personalKey, session } from "./identity.ts";
import { decodePreference } from "./preferences.ts";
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

// A background tab can contain an intersecting page, and an embedded peer
// can be inert while its route catches up. Wait for both before counting it.
function whenVisible(visit: () => void) {
  const main = document.getElementById("main");
  if (!main) return;
  const frame = window.frameElement;
  let visible = false;
  let stopped = false;
  function check() {
    if (stopped || !visible || document.visibilityState !== "visible" || frame?.closest("[hidden],[inert]")) return;
    // On phones the side panel covers the main view without clipping it.
    const panel = document.querySelector(".body > .panel");
    if (panel && getComputedStyle(panel).position === "fixed") return;
    stop();
    visit();
  }
  const observer = new IntersectionObserver((entries) => {
    visible = Boolean(entries.at(-1)?.intersectionRatio);
    check();
  });
  const changes = new MutationObserver(check);
  if (frame) changes.observe(frame, { attributeFilter: ["inert", "hidden"] });
  if (main.parentElement) changes.observe(main.parentElement, { childList: true });
  observer.observe(main);
  window.addEventListener("resize", check);
  document.addEventListener("visibilitychange", check);
  function stop() {
    stopped = true;
    observer.disconnect();
    changes.disconnect();
    window.removeEventListener("resize", check);
    document.removeEventListener("visibilitychange", check);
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
