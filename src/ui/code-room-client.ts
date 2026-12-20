import type { RoomEntry, RoomView } from "../core/code-room.ts";
import { EditBuffer, type Selection } from "../core/shared-edit.ts";
import { request } from "./api.ts";

class AccessEnded extends Error {}

export async function postRoom<T>(body: unknown, keepalive = false): Promise<T> {
  const response = await request("/api/network/code-room", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    keepalive,
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 410) throw new AccessEnded();
  if (!response.ok)
    throw new Error((await response.json().catch(() => ({}))).error ?? `Session request failed (${response.status}).`);
  return response.json();
}
export function scope({ host, id, access }: RoomEntry, tab: string = crypto.randomUUID()) {
  return { host, id, access, tab };
}
type Agents = { id: string; name: string }[];
const start = () => ({ anchor: 0, head: 0 });
export class RoomClient {
  entry: RoomEntry;
  readonly scope: ReturnType<typeof scope>;
  agents: Agents = [];
  doc?: { buffer: EditBuffer; view: RoomView };
  selection: Selection = start();
  follow: string | null = null;
  viewport: { first: number; last: number } | undefined;
  comparison: string | undefined;
  #original = new Map<string, string>();
  ended = false;
  composing = false;
  error = "";
  notice = "";
  saving = false;
  #timer = 0;
  #busy = false;
  #path = "";
  #changed: (() => void) | undefined;
  constructor(entry: RoomEntry) {
    this.entry = entry;
    this.scope = scope(entry);
  }
  get switching() {
    return !!this.#path && this.#path !== this.doc?.view.path;
  }
  get blocked() {
    return this.composing || this.doc?.buffer.dirty || this.saving;
  }
  start(change: () => void) {
    this.#changed = change;
    this.wake();
    const guard = (event: BeforeUnloadEvent) => {
      if (this.doc?.buffer.dirty) event.preventDefault();
    };
    const depart = () => void postRoom({ type: "leave", ...this.scope }, true).catch(() => {});
    window.addEventListener("beforeunload", guard);
    window.addEventListener("pagehide", depart);
    return () => {
      window.removeEventListener("beforeunload", guard);
      this.#changed = undefined;
      clearTimeout(this.#timer);
      window.removeEventListener("pagehide", depart);
      depart();
    };
  }
  wake(delay = 0) {
    if (this.ended || this.#busy || !this.#changed) return;
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => void this.#poll(), delay);
  }
  select(path: string, follow: string | null = null) {
    if (this.blocked) return;
    this.follow = follow;
    this.#path = path;
    this.notice = "";
    this.#changed?.();
    this.wake();
  }
  limit() {
    this.notice = "That edit would exceed the shared file limit (128K UTF-16 units).";
    this.#changed?.();
  }
  async compare() {
    const doc = this.doc;
    if (!doc) return;
    const path = doc.view.path;
    try {
      const base =
        this.comparison !== undefined
          ? undefined
          : this.entry.root
            ? (await postRoom<{ base: string }>({ type: "base", id: this.entry.id, path })).base
            : this.#original.get(path);
      if (this.doc === doc) this.comparison = base;
    } catch (e) {
      this.notice = String(e);
    }
    this.#changed?.();
  }
  input(anchor: number, head: number, text?: string) {
    this.follow = null;
    this.selection = { anchor, head };
    if (text !== undefined) {
      this.doc?.buffer.input(text, head);
      this.notice = "";
      this.#changed?.();
    }
    this.wake(16);
  }
  #remember(view: RoomView) {
    if (this.entry.root) return;
    // Don't accumulate comparison bases for every file ever opened in a repository.
    const resident = new Set(view.files.map((f) => f.path));
    for (const path of this.#original.keys()) if (!resident.has(path)) this.#original.delete(path);
    if (!this.#original.has(view.path)) this.#original.set(view.path, view.draft.text);
  }
  #receive(view: RoomView) {
    if (!this.doc || this.doc.view.path !== view.path) {
      this.doc = { view, buffer: new EditBuffer(view.draft) };
      this.selection = start();
      this.viewport = undefined;
      this.comparison = undefined;
      this.#remember(view);
    } else {
      this.selection = this.doc.buffer.receive(view.key, view.draft, this.selection);
      if (Math.max(this.selection.anchor, this.selection.head) > this.doc.buffer.text.length) this.selection = start();
      this.doc.view = view;
    }
    const target = view.members.find((m) => m.key === this.follow);
    if (!target) this.follow = null;
    this.#path = this.blocked ? view.path : (target?.path ?? view.path);
    this.error = "";
    this.#changed?.();
  }
  #delay() {
    return this.error ? 1600 : this.switching || this.doc?.buffer.dirty ? 0 : 200;
  }
  #next() {
    if (this.switching || !this.doc?.view.path) return {};
    // A read-only tab may have slept through the merge window. Request a fresh
    // base on retry only if no outstanding local operation needs rebasing.
    if (this.error && !this.doc.buffer.dirty) return {};
    return { update: this.doc.buffer.request(this.selection), viewport: this.viewport };
  }
  async #poll() {
    if (this.composing) return this.wake(100);
    this.#busy = true;
    const path = this.#path;

    try {
      const { view, agents } = await postRoom<{ view: RoomView; agents: Agents }>({
        type: "sync",
        ...this.scope,
        path: path || undefined,
        ...this.#next(),
      });
      if (this.#changed && !this.composing && path === this.#path) {
        this.agents = agents;
        this.#receive(view);
      }
    } catch (e) {
      this.#syncFailed(path, e);
    } finally {
      this.#busy = false;
      this.wake(this.#delay());
    }
  }
  #syncFailed(path: string, reason: unknown) {
    if (path !== this.#path) return;
    if (reason instanceof AccessEnded) {
      this.ended = true;
      this.agents = [];
    } else if (this.switching && this.doc) {
      // A tracked name may not be an editable file. Keep the current buffer live.
      this.#path = this.doc.view.path;
      this.follow = null;
      this.notice = `Could not open ${path}. Check that it’s available and is a supported text file. If the session is full, the host can save an inactive draft to free space.`;
    } else this.error = String(reason);
    this.#changed?.();
  }
  #stale(view: RoomView) {
    return this.doc?.view.path !== view.path || this.doc.view.draft.revision !== view.draft.revision;
  }
  async save(view: RoomView) {
    if (!this.entry.root || this.switching) return;
    if (this.blocked || this.error || this.#stale(view)) {
      this.notice = "Wait for edits to sync, then save.";
      this.#changed?.();
      return;
    }

    this.saving = true;
    this.notice = "";
    this.#changed?.();
    try {
      await postRoom({ type: "save", id: this.entry.id, path: view.path, revision: view.draft.revision });
      this.comparison = undefined;
    } catch (e) {
      this.notice = String(e);
    } finally {
      this.saving = false;
      this.#changed?.();
      this.wake();
    }
  }
}
