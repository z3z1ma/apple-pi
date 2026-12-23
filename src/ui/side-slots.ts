import type { PaneVisit } from "./pane.ts";

export type SideSlot = { id: string; address: string };
export const newSlot = (address: string): SideSlot => ({ id: crypto.randomUUID(), address });

// Addresses stay shareable. Only an ambiguous address needs a zero-based
// index in the URL. Stable IDs are private to the session history entry.
function addresses(params: URLSearchParams) {
  const panel = params.get("panel");
  if (!panel) return [];
  const tabs = params.getAll("tab").filter(Boolean);
  if (!tabs.includes(panel)) tabs.push(panel);
  return tabs;
}
function selection(params: URLSearchParams, tabs: string[]) {
  const panel = params.get("panel") ?? "";
  const index = Number(params.get("tabIndex"));
  return Number.isSafeInteger(index) && tabs[index] === panel ? index : tabs.indexOf(panel);
}
function restoreSlots(tabs: string[]) {
  const ids: unknown = history.state?.sideSlots;
  if (
    Array.isArray(ids) &&
    ids.length === tabs.length &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === "string" && id)
  ) {
    return tabs.map((address, i) => ({ id: ids[i] as string, address }));
  }
  const slots = tabs.map(newSlot);
  if (slots.length) history.replaceState({ ...history.state, sideSlots: slots.map((s) => s.id) }, "");
  return slots;
}

let current: ReturnType<typeof read> | undefined;
function read() {
  const params = new URLSearchParams(location.search);
  const tabs = addresses(params);
  const slots = restoreSlots(tabs);
  const active = slots[selection(params, tabs)];
  const covered = params.get(location.pathname === "/files" ? "code" : "main") === "1";
  return { slots, active, covered, id: active?.id, address: active?.address };
}
let generation = 0;
export function refreshSide(traversal = false) {
  const next = read();
  if (
    next.id !== current?.id ||
    (next.active && next.covered !== current?.covered) ||
    (traversal && next.address !== current?.address)
  )
    generation++;
  current = next;
}
if (typeof window !== "undefined") window.addEventListener("popstate", () => refreshSide(true));
export function sideState() {
  if (!current) refreshSide();
  return current!;
}
export function sideVisit(): PaneVisit {
  return { slot: sideState().active?.id ?? "", generation };
}
export function inSideVisit(visit: PaneVisit) {
  const now = sideVisit();
  return now.slot === visit.slot && now.generation === visit.generation;
}
export function slotHistory(url: URL, slots = sideState().slots) {
  const tabs = addresses(url.searchParams);
  if (!tabs.length) return {};
  return { sideSlots: tabs.map((tab, i) => (slots[i]?.address === tab ? slots[i].id : newSlot(tab).id)) };
}
export function writeSlots(url: URL, slots: SideSlot[], active: SideSlot | undefined) {
  const params = url.searchParams;
  params.delete("tab");
  params.delete("tabIndex");
  if (!active) return params.delete("panel");
  params.set("panel", active.address);
  if (slots.length < 2) return;
  for (const slot of slots) params.append("tab", slot.address);
  if (slots.filter((s) => s.address === active.address).length > 1)
    params.set("tabIndex", String(slots.indexOf(active)));
}
