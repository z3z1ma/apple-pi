import { useMemo, useSyncExternalStore } from "react";
import {
  nativePlaces,
  navigationPreference,
  storedRailLayout,
  type DesktopPreferences,
} from "../core/desktop-preferences.ts";
import { personalKey } from "./identity.ts";
import { networkPeer } from "./network-scope.ts";
import { showRefusal, type HostState } from "./api.ts";
import { decodePreference, preferenceId, savePreference, subscribePreference } from "./preferences.ts";
import { insertion } from "./rail-drag.ts";

const key = "apple-pi-navigation";
const subscribe = subscribePreference(key);
const read = () => localStorage.getItem(personalKey(key));
type Layout = NonNullable<DesktopPreferences[typeof key]>[string];
export type Native = (typeof nativePlaces)[number];
export type Shortcut = Layout["apps"][string];
export function workspaceKey(state: HostState) {
  return preferenceId(JSON.stringify([state.host.hostname, state.host.state_dir, state.workspaceCreatedAt]));
}
function initial(): Layout {
  // Preserve a previous drag order for the subset that used to move.
  const saved = decodePreference(localStorage.getItem(personalKey("apple-pi-rail-layout")), storedRailLayout, {
    order: {},
    folded: [],
  }).order[preferenceId("navigation")];
  // Legacy lists predate Direction. Let layout insert it next to Tasks.
  const middle = nativePlaces.slice(2, -1).filter((id) => !saved || id !== "direction");
  if (saved) {
    const rank = new Map(saved.map((id, i) => [id, i]));
    middle.sort((a, b) => (rank.get(preferenceId(a)) ?? rank.size) - (rank.get(preferenceId(b)) ?? rank.size));
  }
  return { order: ["nucleus", "agents", ...middle, "apps"], hidden: [], apps: {} };
}
function layout(raw: string | null, space: string) {
  const all = decodePreference(raw, navigationPreference, {});
  const current = all[space] ?? initial();
  // Add the new native destination beside Tasks without resetting a customized order.
  if (current.order.includes("tasks") && !current.order.includes("direction"))
    current.order.splice(current.order.indexOf("tasks") + 1, 0, "direction");
  const ids = [...nativePlaces, ...Object.keys(current.apps)];
  const known = new Set<string>(ids);
  current.order = [...new Set([...current.order.filter((id) => known.has(id)), ...ids])];
  return { all, current };
}
export function useNavigation(space: string) {
  const raw = useSyncExternalStore(subscribe, read);
  return useMemo(() => layout(raw, space).current, [raw, space]);
}
function update(space: string, edit: (value: Layout) => void) {
  try {
    const { all, current } = layout(read(), space);
    edit(current);
    all[space] = current;
    savePreference(key, navigationPreference.parse(all), networkPeer ?? undefined);
    dispatchEvent(new Event(key));
  } catch {
    showRefusal("Could not save navigation. Check the label and available storage.");
  }
}
export function reset(space: string) {
  update(space, (nav) => Object.assign(nav, { order: [...nativePlaces], hidden: [], apps: {} }));
}
export function remove(space: string, id: string) {
  update(space, (nav) => {
    if (nav.apps[id]) {
      delete nav.apps[id];
      nav.order = nav.order.filter((key) => key !== id);
    } else {
      const native = nativePlaces.find((key) => key === id);
      if (native && !nav.hidden.includes(native)) nav.hidden.push(native);
    }
  });
}
export function reveal(space: string, id: string) {
  update(space, (nav) => {
    nav.hidden = nav.hidden.filter((key) => key !== id);
  });
}
export function customize(space: string, id: string, values: Pick<Shortcut, "label" | "icon">) {
  update(space, (nav) => {
    const item = nav.apps[id];
    if (item) Object.assign(item, values);
  });
}
export function move(space: string, id: string, target?: string, after = false, adding?: Shortcut) {
  update(space, (nav) => {
    if (target === id || (target && !nav.order.includes(target))) return;
    if (adding) nav.apps[id] ??= adding;
    else if (!nav.order.includes(id)) return;
    nav.order = nav.order.filter((key) => key !== id);
    nav.order.splice(target ? nav.order.indexOf(target) + Number(after) : nav.order.length, 0, id);
  });
}
export function navigationDrop(space: string, id: string, adding?: Shortcut) {
  return (event: DragEvent) => {
    const element = event.target as Element;
    const spine = element.closest<HTMLElement>(".rail-spine");
    if (!spine) return;
    const row =
      element.closest<HTMLElement>('[data-rail-group="navigation"]') ??
      element.closest(".destination")?.querySelector<HTMLElement>('[data-rail-group="navigation"]') ??
      [...spine.querySelectorAll<HTMLElement>('[data-rail-group="navigation"]')].find(
        (button) => button.getBoundingClientRect().top >= event.clientY,
      );
    const target = row?.dataset.railItem;
    if (target === id) return;
    const after = row ? insertion(event, row) : false;
    return {
      element: row ?? spine.querySelector<HTMLElement>(".navigation-more")!,
      cue: after ? "after" : "before",
      apply: () => move(space, id, target, after, adding),
    };
  };
}
export function navigationAction(state: HostState | undefined, appId: string | undefined, task?: number) {
  if (!state || !appId) return;
  const space = workspaceKey(state);
  const id = appId;
  const shown = !!layout(read(), space).current.apps[id];
  return {
    label: shown ? "Remove from navigation" : "Add to navigation",
    detail: shown ? "Keep the app in your collection" : "Show on your navigation bar",
    keepLibrary: true,
    run: () => (shown ? remove(space, id) : move(space, id, undefined, false, { task })),
  };
}
