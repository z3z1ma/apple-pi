import { type ReactNode, useSyncExternalStore } from "react";
import { networkFrame, networkSplit, pane } from "./pane.ts";

// Owned records live in an iframe. Use the enclosing workspace's breakpoint
// and ask its shell to navigate, without handing the frame any roster data.
const shell = networkFrame ? window.parent : window;
const narrow = shell.matchMedia("(width <= 760px)");
const subscribe = (update: () => void) => {
  narrow.addEventListener("change", update);
  return () => narrow.removeEventListener("change", update);
};
export function useMobileHeader() {
  return useSyncExternalStore(subscribe, () => !pane && !networkSplit && narrow.matches);
}
export const openSwitcher = "apple-pi:switch-agent";
export const browseAgents = "apple-pi:browse-agents";

export function MobileRecordTitle({ name, subtitle, mark }: { name: string; subtitle: string; mark: ReactNode }) {
  return (
    <>
      <button type="button" className="agents-back" onClick={() => shell.dispatchEvent(new Event(browseAgents))}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m10.5 2-6 6 6 6" />
        </svg>
        Agents
      </button>
      <h1 className="switch-title" aria-label={name}>
        <button
          type="button"
          aria-label={`Switch agent · ${name}`}
          aria-haspopup="dialog"
          onClick={() => shell.dispatchEvent(new Event(openSwitcher))}
        >
          {mark}
          <span>
            <strong>{name}</strong>
            <small>{subtitle}</small>
          </span>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m3 6 5 5 5-5" />
          </svg>
        </button>
      </h1>
    </>
  );
}
