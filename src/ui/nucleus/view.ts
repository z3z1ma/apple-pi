import { go } from "../route.ts";
import { useEffect, useMemo, useState } from "react";
import { nucleusPreference } from "../../core/desktop-preferences.ts";
import type { HostState } from "../api.ts";
import { personalKey } from "../identity.ts";
import { networkPeer } from "../network-scope.ts";
import { decodePreference, preferenceId, savePreference } from "../preferences.ts";
import type { Lens } from "./model.ts";

const key = "apple-pi-nucleus";
function restore(workspace: string) {
  try {
    const saved = decodePreference(localStorage.getItem(personalKey(key)), nucleusPreference.nullable(), null);
    return saved?.workspace === workspace ? saved : null;
  } catch {
    return null;
  }
}

// Remember the camera, never a temporary inspector/composer selection. Resolve
// the immutable identity against the live roster before restoring a name.
export function useView(state: HostState, name?: string) {
  const [workspace] = useState(() =>
    preferenceId(JSON.stringify([state.host.hostname, state.host.state_dir, state.workspaceCreatedAt])),
  );
  const explicit = new URLSearchParams(location.search).get("lens") === "orbit";
  const [saved, setLens] = useState<Lens>(() => restore(workspace)?.lens ?? "orbit");
  const lens = explicit ? "orbit" : saved;
  useEffect(() => {
    if (explicit) setLens("orbit");
  }, [explicit]);
  function change(next: Lens) {
    setLens(next);
    if (!explicit) return;
    const url = new URL(location.href);
    url.searchParams.delete("lens");
    go(url.pathname + url.search, true);
  }
  const savedId = useMemo(() => (name ? undefined : restore(workspace)?.focus), [workspace, name]);
  const focus = name ?? state.trajectories.find((t) => t.id === savedId)?.name ?? null;
  return { workspace, lens, change, focus };
}
export function useRemember(workspace: string, focus: string | undefined, lens: Lens) {
  useEffect(() => {
    if (!focus) return;
    try {
      savePreference(key, { workspace, focus, lens }, networkPeer ?? undefined);
    } catch {
      // Navigation still works in a storage-restricted webview.
    }
  }, [workspace, focus, lens]);
}

export function useAmbient(enabled: boolean) {
  const [quiet, set] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    function wake() {
      set(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.querySelector("dialog[open], :popover-open")) set(true);
      }, 4500);
    }
    const events = ["pointermove", "pointerdown", "pointerup", "keydown", "focusin", "wheel", "close"];
    for (const event of events) document.addEventListener(event, wake, true);
    wake();
    return () => {
      clearTimeout(timer);
      for (const event of events) document.removeEventListener(event, wake, true);
    };
  }, [enabled]);
  return enabled && quiet;
}
