import { createContext, useContext, useLayoutEffect } from "react";

// The launcher reflects the actual draft, including @ mentions, not just the URL selection.
export const CodebaseAudience = createContext<((label: string) => void) | null>(null);
export function useCodebaseAudience(describe: () => string) {
  const publish = useContext(CodebaseAudience);
  const label = publish ? describe() : "";
  useLayoutEffect(() => {
    if (!publish) return;
    publish(label);
    return () => publish("");
  }, [publish, label]);
}

export const COMPOSER_REVEAL = "codebase-composer-reveal";
export const COMPOSER_DISMISS = "codebase-composer-dismiss";

export function revealCodebaseComposer(focus = false) {
  if (!document.querySelector(".codebase-compose-launcher")) return false;
  dispatchEvent(new CustomEvent(COMPOSER_REVEAL, { detail: focus }));
  return true;
}

export function dismissCodebaseComposer() {
  if (!document.querySelector(".codebase-compose-dock:not([hidden])")) return false;
  dispatchEvent(new Event(COMPOSER_DISMISS));
  return true;
}
