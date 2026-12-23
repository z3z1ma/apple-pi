import { useEffect } from "react";
import { openNeeds } from "./attention.ts";
import { dismissLayer } from "./keys.tsx";

// Android installs a WebMessageListener only on the paired workspace’s exact origin. Never
// send a URL, launch code or tab token over this channel. In particular, a 401
// from an embedded network workspace must not relaunch the enclosing host.
type MobileWindow = Window & {
  ApplePiMobile?: { postMessage(message: "reconnect" | "ready" | "hosts"): void };
  ApplePiAlerts?: { postMessage(message: "settings"): void };
  applePiNeeds?: () => boolean;
  applePiBack?: () => boolean;
};

function back() {
  if (dismissLayer()) return true;
  const frame = document.activeElement;
  if (!(frame instanceof HTMLIFrameElement) || !frame.contentDocument) return false;
  const nested = frame.contentWindow as MobileWindow | null;
  return nested?.applePiBack?.() ?? false;
}

// Each workspace (including split panes) owns its own top layer. Native
// addresses only the shell, which can delegate to the focused document.
const shell = window as MobileWindow;
const bridge = shell.ApplePiMobile;
if (bridge) shell.applePiBack = back;
export const showSavedHosts = window === window.top && bridge ? () => bridge.postMessage("hosts") : undefined;

// Detect the capability, not the user agent: an older shell may display new UI.
const alerts = window === window.top && bridge ? shell.ApplePiAlerts : undefined;
export const showBackgroundAlerts = alerts ? () => alerts.postMessage("settings") : undefined;
if (alerts)
  shell.applePiNeeds = () => {
    // A second tap must not reset a decision form already being edited.
    if (!document.querySelector('dialog.sheet[open][aria-label="Needs you"]')) openNeeds();
    return true;
  };

export function useMobileShell(signedIn: boolean | undefined, loaded: boolean, retry: boolean | undefined) {
  // Only a failed, non-repeatable session exchange needs a new launch.
  // Ordinary stream outages recover in place, preserving drafts and focus.
  const relaunch = signedIn === false || (signedIn === undefined && retry === false);
  const ready = signedIn && loaded;
  useEffect(() => {
    if (window !== window.top || !bridge) return;
    if (relaunch) bridge.postMessage("reconnect");
    else if (ready) bridge.postMessage("ready");
  }, [relaunch, ready]);
}
