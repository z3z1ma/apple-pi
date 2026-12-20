import { useEffect, useSyncExternalStore } from "react";
import type { HostState } from "./api.ts";
import { canReadUnderstanding, personalKey } from "./identity.ts";
import { preferenceId, savePreference } from "./preferences.ts";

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
export function useReadReport(state: HostState, displayed: string | undefined) {
  const value = displayed && displayed === state.workspaceReport && canReadUnderstanding() ? marker(state) : undefined;
  useEffect(() => {
    if (!value) return;
    function read() {
      if (document.hidden || !value || snapshot() === JSON.stringify(value)) return;
      try {
        savePreference(key, value);
        fallback = undefined;
      } catch {
        fallback = JSON.stringify(value);
      }
      window.dispatchEvent(new Event(changed));
    }
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [value]);
}
