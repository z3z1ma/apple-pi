import { useEffect } from "react";
import { flushSync } from "react-dom";
import { openNeeds } from "./attention.ts";
import { panelCommand, quickKey } from "./quick-key.ts";

// The hotkey is not a synthetic keystroke. Reuse ordinary queue routing and
// dialog focus, including remote ownership. Only claim the transient window
// if we actually opened a local sheet, never an existing draft or other layer.
export function useQuickPanel(ready: boolean) {
  useEffect(() => {
    if (!quickKey || !ready) return;
    const events = new AbortController();
    const { signal } = events;
    function show(event: Event) {
      if (document.querySelector("dialog[open], .downbar")) return;
      flushSync(() => openNeeds());
      const sheet = document.querySelector<HTMLDialogElement>("dialog.sheet[open]");
      if (!sheet) return;
      event.preventDefault();
      sheet.addEventListener("close", () => panelCommand(sheet.returnValue === "return" ? "return" : "stay"), {
        once: true,
        signal,
      });
    }
    addEventListener("apple-pi-quick-panel", show, { signal });
    const stay = () => panelCommand("stay");
    addEventListener("pagehide", stay, { signal });
    return () => {
      events.abort();
      stay();
    };
  }, [ready]);
}
