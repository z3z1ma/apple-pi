import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { PromptTemplate, Skill } from "../browser-contract.ts";
import { spellbook, type SpellLanguage } from "../core/spellbook.ts";
import { useSpellLanguage } from "./preferences.ts";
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

// Names belong to the reader, not the file. A custom spell may even share a core filename.
const order = new Map(Object.keys(spellbook).map((name, i) => [name, i]));
function spell(template: PromptTemplate, language: SpellLanguage) {
  const position = template.source === "core" ? order.get(template.name) : undefined;
  const entry = position === undefined ? undefined : spellbook[template.name];
  const name = entry?.names[language] ?? template.name;
  const names = [...new Set([name, template.name, ...Object.values(entry ? entry.names : {})])];
  const shelf = entry?.shelf ?? (template.source === "core" ? "Other spells" : "Custom spells");
  return { ...template, name, names, shelf, order: position ?? order.size };
}
export type Spell = ReturnType<typeof spell>;

// Hide a previous directory's list during render, even before the old effect is cleaned up.
function useCatalog<T>(open: boolean, root: string, load: (root: string) => Promise<T[]>) {
  const [catalog, setCatalog] = useState<{ root: string; list?: T[] } | null>(null);
  useEffect(() => {
    setCatalog(null);
    if (!open || !root) return;
    let current = true;
    load(root).then(
      (list) => current && setCatalog({ root, list }),
      () => current && setCatalog({ root }),
    );
    return () => void (current = false);
  }, [open, root, load]);
  if (!root) return undefined;
  return open && catalog?.root === root ? catalog.list : null;
}

export function useSkills(open: boolean, root: string) {
  return useCatalog(open, root, api.skills);
}

export function usePrompts(open: boolean, root: string) {
  const catalog = useCatalog(open, root, api.prompts);
  const language = useSpellLanguage();
  return useMemo(
    () =>
      catalog === null ? null : (catalog ?? []).map((item) => spell(item, language)).sort((a, b) => a.order - b.order),
    [catalog, language],
  );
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

// Readers remember “fresh eyes” and “I’m thinking too small”, not the punctuation.
function searchText(text: string) {
  return text
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[-\s]+/g, " ");
}

export function matchingPrompts(list: Spell[], query: string) {
  return matching(list, query.trim().replace(/^\//, ""));
}

export function matchingSkills(list: Skill[], query: string) {
  return matching(list, query);
}

function matching<T extends Spell | Skill>(list: T[], query: string) {
  const literal = query.toLowerCase();
  const text = searchText(literal);
  if (!text) return list;
  function rank(item: T) {
    const aliases = "names" in item ? item.names : [item.name];
    if (aliases.some((name) => name.toLowerCase() === literal)) return 0;
    const names = aliases.map(searchText);
    if (names.includes(text)) return 1;
    if (names.some((name) => name.startsWith(text))) return 2;
    if (names.some((name) => name.includes(text))) return 3;
    if (searchText("shelf" in item ? `${item.description} ${item.shelf}` : item.description).includes(text)) return 4;
    return -1;
  }
  return list
    .map((item) => ({ item, rank: rank(item) }))
    .filter((match) => match.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((match) => match.item);
}
