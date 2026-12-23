import { flushSync } from "react-dom";
import { go } from "../route.ts";
import { NucleusCore } from "./core.ts";

// A route switch replaces the canvas, not the agent. Pass only its optical
// state (gaze springs, gesture clock and mesh), never a scene or a transcript.
let handoff: { id: string; core: NucleusCore; at: number } | undefined;
export function releaseCore(id: string, core: NucleusCore) {
  handoff = { id, core, at: performance.now() };
}
export function acquireCore(id: string) {
  const previous = handoff;
  handoff = undefined;
  return previous?.id === id && performance.now() - previous.at < 500 ? previous.core : new NucleusCore();
}

// Only the main surface changes depth. The rail, split, and live widgets in
// other panes must stay interactive instead of freezing in a root snapshot.
export function changeDepth(path: string, replace = false) {
  const root = document.documentElement;
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches || root.dataset.depth)
    return go(path, replace);
  const from = location.href;
  root.dataset.depth = path.startsWith("/agent/") ? "chat" : "map";
  const transition = document.startViewTransition(() => {
    if (location.href === from) flushSync(() => go(path, replace));
  });
  void transition.finished.finally(() => {
    delete root.dataset.depth;
  });
}
