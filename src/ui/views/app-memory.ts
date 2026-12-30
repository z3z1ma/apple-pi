import type { HostState } from "../api.ts";
import { session } from "../identity.ts";
import { networkPeer } from "../network-scope.ts";

type Page = { path: string; revision: string; task?: number };
type Snapshot = { revision: string; bytes: number; value: unknown; label: string | undefined };
const limit = 16 * 1024 * 1024;
const cache = Symbol.for("apple-pi.app-memory");
type Shell = typeof window & { [cache]?: Map<string, Snapshot> };
const shell = () => (window.top ?? window) as Shell;
const change = "apple-pi:app-memory-changed";

export function subscribeAppMemory(listener: () => void) {
  const target = shell();
  function unsubscribe() {
    target.removeEventListener(change, listener);
    window.removeEventListener("pagehide", leaving);
  }
  function leaving(event: PageTransitionEvent) {
    if (!event.persisted) unsubscribe();
  }
  // Removing a split iframe need not unmount its React tree.
  if (window !== target) window.addEventListener("pagehide", leaving);
  target.addEventListener(change, listener);
  return unsubscribe;
}

function notify() {
  const target = shell();
  target.dispatchEvent(new target.Event(change));
}

export function appResumeLabel(state: HostState | undefined, view: Page) {
  const key = scope(state, view);
  if (!key) return;
  const snapshot = shell()[cache]?.get(key);
  return snapshot?.revision === view.revision ? snapshot.label : undefined;
}

function shortLabel(label: unknown) {
  if (typeof label !== "string") return;
  const clean = label.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, "").trim();
  return Array.from(clean.slice(0, 240)).slice(0, 120).join("").trimEnd() || undefined;
}

// The frame cannot choose any part of this key. Task pages aren't in the
// app gallery: their home is the task (id + creator), not the current agent.
function scope(state: HostState | undefined, view: Page) {
  const person = session()?.person.id;
  if (!state || !person || !view.revision) return;
  const host = [networkPeer, state.host.id, state.host.state_dir, state.workspaceCreatedAt];
  if (view.task !== undefined) {
    const task = state.tasks.find((t) => t.id === view.task);
    return task && JSON.stringify([person, host, task.id, task.created_by, view.path]);
  }
  const app = state.views.find((v) => v.path === view.path && v.revision === view.revision);
  return app?.appId && JSON.stringify([person, host, app.appId]);
}

// Inspect only MessagePort-cloned data, in the receiving pane's realm. Charge
// container overhead, aliases and sparse arrays, but count a backing store once.
// Do not admit transferable capabilities, shared/resizable memory or host objects.
function size(value: unknown) {
  const seen = new Set<object>();
  let bytes = 0;
  function charge(n: number) {
    bytes += n;
    if (bytes > limit) throw new Error("App memory exceeds 16 MiB.");
  }
  const text = (s: string) => charge(s.length * (/[\u0100-\uffff]/.test(s) ? 2 : 1));
  function visit(item: unknown) {
    charge(8);
    if (typeof item === "string") return text(item);
    if (typeof item === "bigint") return charge(Math.ceil(item.toString(16).length / 2));
    if (!item || typeof item !== "object" || seen.has(item)) return;
    seen.add(item);
    charge(48);
    if (ArrayBuffer.isView(item)) return visit(item.buffer);
    if (item instanceof ArrayBuffer && !item.resizable) return charge(item.byteLength);
    if (item instanceof Date) return;
    collection(item);
  }
  function collection(item: object) {
    if (item instanceof Map)
      return item.forEach((v, k) => {
        charge(32);
        visit(k);
        visit(v);
      });
    if (item instanceof Set)
      return item.forEach((v) => {
        charge(24);
        visit(v);
      });
    const array = Array.isArray(item);
    if (array) charge(item.length * 8);
    else if (Object.getPrototypeOf(item) !== Object.prototype) throw new Error("Expected plain app data.");
    for (const key of Object.keys(item)) {
      if (!array || !/^\d+$/.test(key) || key.length > 10) {
        charge(24);
        text(key);
      }
      visit((item as Record<string, unknown>)[key]);
    }
  }
  visit(value);
  return bytes;
}

function replace(entries: Map<string, Snapshot>, key: string, next: Snapshot) {
  let changed = entries.get(key)?.label !== next.label;
  entries.delete(key);
  entries.set(key, next);
  let total = 0;
  for (const item of entries.values()) total += item.bytes;
  for (const [oldest, item] of entries) {
    if (entries.size <= 32 && total <= 4 * limit) break;
    changed ||= Boolean(item.label);
    entries.delete(oldest);
    total -= item.bytes;
  }
  if (changed) notify();
}

function clear(entries: Map<string, Snapshot>, key: string) {
  const previous = entries.get(key);
  entries.delete(key);
  if (previous?.label) notify();
}

function store(entries: Map<string, Snapshot>, key: string, revision: string, value: unknown, label: unknown) {
  if (value == null) clear(entries, key);
  else {
    try {
      const next = { revision, bytes: size(value), value, label: shortLabel(label) };
      const target = shell();
      replace(entries, key, target === window ? next : target.structuredClone(next));
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Invalid app memory." };
    }
  }
  return {};
}

export function appMemory(initial: HostState | undefined, view: Page) {
  const key = scope(initial, view);
  const { revision } = view;
  // Split panes can be destroyed on navigation. Keep neither the map nor
  // cached objects in a departing document's realm.
  const target = shell();
  const entries = (target[cache] ??= new target.Map<string, Snapshot>());
  if (key && entries.get(key)?.revision !== revision) clear(entries, key);
  return (state: HostState | undefined, write: boolean, value: unknown, label: unknown) => {
    if (!key || key !== scope(state, view)) return {};
    const current = entries.get(key);
    if (current && current.revision !== revision) return {};
    if (write) return store(entries, key, revision, value, label);
    if (current) replace(entries, key, current);
    return { value: current?.value };
  };
}
