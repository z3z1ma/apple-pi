import { useEffect, useState } from "react";
import { ask } from "./controls.tsx";
import { networkPeer } from "./network-scope.ts";

type Update = { version: string; source: "GitHub" | "Homebrew" };
type Updates = { check(): Promise<Update | null>; install(): Promise<void> };
const desktop = window as Window & { applePiUpdates?: Updates };
const interval = 4 * 60 * 60 * 1000;

function useOffer(updates: Updates | undefined, busy: boolean) {
  const [offer, setOffer] = useState<Update | null>(null);
  useEffect(() => {
    if (!updates || busy) return;
    let stopped = false;
    let timer: number;
    async function check() {
      try {
        const result = await updates!.check();
        if (!stopped) setOffer(result);
      } catch {
        // Keep the last offer while offline. Only user-requested installs report errors.
      }
      if (!stopped) timer = window.setTimeout(check, interval);
    }
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [updates, busy]);
  return offer;
}

export function DesktopUpdate() {
  const updates = window === window.top && !networkPeer ? desktop.applePiUpdates : undefined;
  const [busy, setBusy] = useState(false);
  const offer = useOffer(updates, busy);
  if (!offer || !updates) return null;
  const target = `Apple Pi ${offer.version} from ${offer.source}`;
  const windows = document.documentElement.dataset.desktop === "windows";
  const action = windows ? "Open installer" : "Update and restart";
  const label = busy ? "Updating…" : action;
  async function install() {
    setBusy(true);
    for (;;) {
      try {
        await updates!.install();
        return; // The desktop app restarts or hands off to the installer.
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
        const retry = await ask(
          "Update failed",
          [target, message.trim() || "Could not install the update."],
          windows ? "Retry installer" : "Retry and restart",
        );
        if (!retry) {
          setBusy(false);
          return;
        }
      }
    }
  }
  return (
    <button
      className="row go spine-update"
      title={`${label} · ${target}`}
      aria-description={target}
      disabled={busy}
      onClick={install}
    >
      <svg viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" />
        <path d="M9 13V5m-3.5 3.5L9 5l3.5 3.5" />
      </svg>
      <span className="rail-label">{label}</span>
    </button>
  );
}
