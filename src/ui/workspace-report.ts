import { useContext, useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
import type { HostState } from "./api.ts";
import { Live } from "./facts.ts";
import { canReadUnderstanding, personalKey } from "./identity.ts";
import { preferenceId, savePreference } from "./preferences.ts";
import { inFront, watchVisibility } from "./reading-visibility.ts";

const key = "apple-pi-workspace-report";
const changed = "workspace-report-read";
let fallback: string | undefined;
function snapshot() {
  try {
    return fallback ?? localStorage.getItem(personalKey(key));
  } catch {
    return fallback;
  }
}
function subscribe(check: () => void) {
  window.addEventListener(changed, check);
  window.addEventListener("storage", check);
  return () => {
    window.removeEventListener(changed, check);
    window.removeEventListener("storage", check);
  };
}
function marker(state: HostState) {
  return preferenceId(
    JSON.stringify([state.host.hostname, state.host.state_dir, state.workspaceCreatedAt, state.workspaceReport]),
  );
}
export function useUnreadReport(state: HostState) {
  const read = useSyncExternalStore(subscribe, snapshot);
  return !!state.workspaceReport && read !== JSON.stringify(marker(state));
}
// Only acknowledge the latest workspace report when its text is displayed.
// Paging back, fetching a new head or viewing a worker's report cannot clear it.
export function useReadReport(state: HostState, displayed: string | undefined, reader: RefObject<HTMLElement | null>) {
  const live = useContext(Live);
  // A disconnected reader may have a stale head and overwrite a newer receipt.
  const value =
    live && displayed && displayed === state.workspaceReport && canReadUnderstanding() ? marker(state) : undefined;
  useLayoutEffect(() => {
    if (!value || snapshot() === JSON.stringify(value)) return;
    // Exclude headers, sources and steering even when the reader itself is in view.
    const root = reader.current;
    if (!root) return;
    const body = root.querySelector(".sv-document > .md, .deck-body > .md");
    const scrollport = body?.closest(".sv-reading, .deck-body");
    if (!body || !scrollport) return;
    let stopped = false;
    const read = () => {
      if (stopped || !inFront(body, scrollport) || !body.checkVisibility({ opacityProperty: true })) return;
      stop();
      if (snapshot() === JSON.stringify(value)) return;
      try {
        savePreference(key, value);
        fallback = undefined;
      } catch {
        fallback = JSON.stringify(value);
      }
      window.dispatchEvent(new Event(changed));
    };
    const observer = new IntersectionObserver(read, { threshold: [0, 0.001] });
    observer.observe(body);
    const unwatch = watchVisibility(read);
    // The deck fades in from zero opacity without changing intersection.
    root.addEventListener("animationend", read);
    scrollport.addEventListener("scroll", read);
    const stop = () => {
      stopped = true;
      observer.disconnect();
      root.removeEventListener("animationend", read);
      scrollport.removeEventListener("scroll", read);
      unwatch();
    };
    return stop;
  }, [value, reader]);
}
