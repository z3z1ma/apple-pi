import { useEffect, useState } from "react";
import type { PromptTemplate } from "../browser-contract.ts";
import * as api from "./api.ts";

// A fresh catalog each time the picker opens. Failure never prevents normal writing.
export function usePrompts(open: boolean) {
  const [list, setList] = useState<PromptTemplate[] | null>(null);
  useEffect(() => {
    setList(null);
    if (!open) return;
    let current = true;
    api.prompts().then(
      (list) => current && setList(list),
      () => current && setList([]),
    );
    return () => void (current = false);
  }, [open]);
  return list;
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
