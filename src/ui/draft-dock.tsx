import { useLayoutEffect, type ReactNode } from "react";
import { mainCovered } from "./route.ts";
import { focusDraft } from "./reading-composer.ts";
export function DraftDock({ place, ready, children }: { place: string; ready: boolean; children: ReactNode }) {
  useLayoutEffect(() => {
    if (place === "trajectory" || place === "nucleus") return;
    const form = document.querySelector<HTMLFormElement>(".main > form.composer");
    if (!form) return;
    const show = () => {
      form.hidden = false;
    };
    const hide = () => {
      if (!form.hasAttribute("data-spawn")) form.hidden = true;
    };
    const toggle = () => {
      if (form.hidden) focusDraft(form.querySelector("textarea"));
      else hide();
    };
    const sync = () => {
      if (form.hasAttribute("data-spawn")) show();
      else hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !mainCovered() &&
        !document.querySelector("dialog:modal,:popover-open") &&
        !form.hidden &&
        !form.hasAttribute("data-spawn")
      )
        hide();
    };
    const observer = new MutationObserver(sync);
    observer.observe(form, { attributes: true, attributeFilter: ["data-spawn"] });
    if (!form.contains(document.activeElement)) hide();
    form.addEventListener("reading-composer-reveal", show);
    window.addEventListener("toggle-draft", toggle);
    window.addEventListener("keydown", onKey);
    return () => {
      observer.disconnect();
      show();
      form.removeEventListener("reading-composer-reveal", show);
      window.removeEventListener("toggle-draft", toggle);
      window.removeEventListener("keydown", onKey);
    };
  }, [place, ready]);
  return children;
}
