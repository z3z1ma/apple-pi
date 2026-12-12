import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { PromptTemplate } from "../browser-contract.ts";
import * as api from "./api.ts";

// The palette is a sibling of the composer. Each pane has its own document and composer;
// a New draft may select a directory different from the one shown behind it.
let currentRoot = "";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function publish(root: string) {
  currentRoot = root;
  for (const listener of listeners) listener();
}
export function usePublishPromptRoot(root: string) {
  useLayoutEffect(() => {
    publish(root);
    return () => publish("");
  }, [root]);
}
export function usePromptRoot() {
  return useSyncExternalStore(subscribe, () => currentRoot);
}

// Hide a previous directory's list during render, even before the old effect is cleaned up.
export function usePrompts(open: boolean, root: string) {
  const [catalog, setCatalog] = useState<{ root: string; list: PromptTemplate[] } | null>(null);
  useEffect(() => {
    setCatalog(null);
    if (!open || !root) return;
    let current = true;
    api.prompts(root).then(
      (list) => current && setCatalog({ root, list }),
      () => current && setCatalog({ root, list: [] }),
    );
    return () => void (current = false);
  }, [open, root]);
  return catalog?.root === root ? catalog.list : null;
}

export function slashAt(text: string, caret: number) {
  const match = /(^|\s)\/([\p{L}\p{N}_.-]*)$/u.exec(text.slice(0, caret));
  // A path with another separator (including after the caret) is not a prompt.
  if (!match || /^[^\s]*\//.test(text.slice(caret))) return null;
  return {
    start: caret - match[2]!.length - 1,
    end: caret + (/^[\p{L}\p{N}_.-]*/u.exec(text.slice(caret))?.[0].length ?? 0),
    query: match[2]!,
  };
}

export function matchingPrompts(list: PromptTemplate[], query: string) {
  return list
    .filter((prompt) => `${prompt.name} ${prompt.description}`.toLowerCase().includes(query))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(query)) - Number(!b.name.toLowerCase().startsWith(query)));
}
