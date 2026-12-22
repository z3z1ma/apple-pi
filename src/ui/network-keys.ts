// The rail belongs to the shell, even when focus is inside an owned record.
// Only route named commands between our own documents. Never forward typing,
// agent-authored frame events or arbitrary keyboard input.
import { useLayoutEffect, useSyncExternalStore } from "react";
import type { HostState } from "./api.ts";
import { typing } from "./keys.tsx";
import { networkFrame, pane } from "./pane.ts";
import { go, paths, isAgentId, mainCovered, place } from "./route.ts";

type Advance = () => void;
type Shell = Window & { nextAgent?: Advance; focusAgent?: string };
function shell() {
  return (networkFrame ? window.parent : window) as Shell;
}
export function useAdvance(next: Advance | undefined) {
  useLayoutEffect(() => {
    if (networkFrame || pane) return;
    const owner = shell();
    const changed = !!owner.nextAgent !== !!next;
    if (next) owner.nextAgent = next;
    else delete owner.nextAgent;
    if (changed) owner.dispatchEvent(new Event("advance-change"));
  }, [next]);
  useLayoutEffect(
    () => () => {
      if (!networkFrame && !pane) delete shell().nextAgent;
    },
    [],
  );
}
function subscribe(update: () => void) {
  const owner = shell();
  owner.addEventListener("advance-change", update);
  return () => owner.removeEventListener("advance-change", update);
}
export function prepareAdvance() {
  return pane ? undefined : shell().nextAgent;
}
function available() {
  return !!shell().nextAgent;
}
export function useNetworkAdvance(state: HostState | undefined, custom: unknown) {
  const active = useSyncExternalStore(subscribe, available);
  if (!state?.network || custom || pane || window.frameElement?.hasAttribute("data-network-split")) return;
  return () => (active ? prepareAdvance() : undefined);
}
export function focusOnArrival(address: string) {
  const owner = shell();
  owner.focusAgent = address;
  function cancel() {
    const here = place();
    if (here.view === "network" && here.address === address && owner.focusAgent === address) return;
    if (owner.focusAgent === address) delete owner.focusAgent;
    removeEventListener("route", cancel);
    removeEventListener("popstate", cancel);
  }
  addEventListener("route", cancel);
  addEventListener("popstate", cancel);
}
export function useArrival(address: string | undefined) {
  useLayoutEffect(() => {
    if (!networkFrame || !address || window.frameElement?.hasAttribute("data-network-split")) return;
    const owner = shell();
    if (owner.focusAgent !== address) return;
    const timer = requestAnimationFrame(() => {
      if (owner.focusAgent !== address) return;
      delete owner.focusAgent;
      document.querySelector<HTMLTextAreaElement>("form.composer textarea")?.focus();
    });
    return () => cancelAnimationFrame(timer);
  }, [address]);
}
export function mainWorkspace() {
  return document.querySelector<HTMLIFrameElement>("main.main .network-window:not([hidden]) iframe:not([inert])");
}
function blocked(event: KeyboardEvent) {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    !!document.querySelector("dialog[open], [popover]:popover-open:not(#drawer,.agent-card)")
  );
}
function sendKey(event: KeyboardEvent, to: HTMLElement) {
  const forwarded = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: event.key,
    code: event.code,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
  });
  if (!to.dispatchEvent(forwarded)) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}
function railKey(event: KeyboardEvent, split: boolean) {
  if (typing(event.target)) return false;
  if (event.altKey)
    return (
      event.code === "ArrowDown" ||
      event.code === "ArrowUp" ||
      (!split && ["ArrowLeft", "ArrowRight"].includes(event.code))
    );
  return !event.metaKey && !event.ctrlKey && ["p", "d", "u", "n", "f"].includes(event.key);
}
function tasksKey(event: KeyboardEvent) {
  return event.key === "t" && !typing(event.target) && !event.metaKey && !event.ctrlKey && !event.altKey;
}
function forwardToShell(event: KeyboardEvent) {
  const frame = window.frameElement as HTMLElement | null;
  if (!frame || frame.closest("[hidden],[inert]") || blocked(event)) return;
  const split = frame.hasAttribute("data-network-split");
  if (tasksKey(event)) {
    event.preventDefault();
    go(paths.tasks);
    return;
  }
  if (railKey(event, split)) {
    const here = place();
    if (here.view !== "trajectory" || !isAgentId(here.name)) return;
    frame.dataset.agentAddress = `${frame.dataset.network}/${here.name}`;
    try {
      sendKey(event, frame);
    } finally {
      delete frame.dataset.agentAddress;
    }
  }
}
function filterKey(event: KeyboardEvent) {
  return (
    event.key === "f" &&
    !typing(event.target) &&
    !blocked(event) &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !document.querySelector("article.entry.chosen,article.entry:focus,article.entry.has-lines")
  );
}
function globalKey(event: KeyboardEvent) {
  if (filterKey(event)) return forwardToShell(event);
  if (blocked(event) || !(event.metaKey || event.ctrlKey) || !["k", "b"].includes(event.key)) return;
  const target = event.target as HTMLElement;
  if (target.closest?.(".xterm,.codebase-editor")) return;
  const frame = window.frameElement as HTMLElement | null;
  if (frame && !frame.closest("[hidden],[inert]")) sendKey(event, frame);
}
function recordKey(event: KeyboardEvent) {
  if (blocked(event) || typing(event.target) || !event.isTrusted || mainCovered()) return;
  const frame = mainWorkspace();
  const target = frame?.contentDocument?.querySelector<HTMLElement>("main.main[data-place=trajectory]");
  if (!target) return;
  if (isRecordKey(event)) sendKey(event, target);
}
function isRecordKey(event: KeyboardEvent) {
  const modified = event.ctrlKey || event.metaKey || event.altKey;
  return modified
    ? (event.altKey && event.code === "Period") || ((event.metaKey || event.ctrlKey) && event.key === "f")
    : ["t", "j", "k", "a", "s", "w", "c", ".", "[", "]"].includes(event.key);
}
export function useNetworkKeys() {
  const record = place().view === "trajectory";
  useLayoutEffect(() => {
    if (pane) return;
    if (!networkFrame) {
      addEventListener("keydown", recordKey, true);
      return () => removeEventListener("keydown", recordKey, true);
    }
    // Give the active record its own actions first (notably f to fork a
    // selected entry). The shell handles keys for the single visible rail.
    if (!record) return;
    addEventListener("keydown", globalKey, true);
    addEventListener("keydown", forwardToShell);
    return () => {
      removeEventListener("keydown", globalKey, true);
      removeEventListener("keydown", forwardToShell);
    };
  }, [record]);
}
