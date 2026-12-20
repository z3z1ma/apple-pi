import type { RoomEntry, RoomView } from "../core/code-room.ts";
import { EditBuffer, type Selection } from "../core/shared-edit.ts";
import { request } from "./api.ts";

export async function postRoom<T>(body: unknown, keepalive = false): Promise<T> {
  const response = await request("/api/network/code-room", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    keepalive,
    signal: AbortSignal.timeout(12000),
  });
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
    window.addEventListener("beforeunload", guard);
    return () => {
      window.removeEventListener("beforeunload", guard);
      this.#changed = undefined;
      clearTimeout(this.#timer);
      void postRoom({ type: "leave", ...this.scope }, true).catch(() => {});
    };
  }
  wake(delay = 0) {
    if (this.#busy || !this.#changed) return;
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
  input(anchor: number, head: number, text?: string) {
    this.selection = { anchor, head };
    if (text !== undefined) {
      this.doc?.buffer.input(text, head);
      this.notice = "";
      this.#changed?.();
    }
    this.wake(16);
  }
  #receive(view: RoomView) {
    if (!this.doc || this.doc.view.path !== view.path) {
      this.doc = { view, buffer: new EditBuffer(view.draft) };
      this.selection = start();
    } else {
      this.selection = this.doc.buffer.receive(view.key, view.draft, this.selection);
      this.doc.view = view;
    }
    const target = view.members.find((m) => m.key === this.follow);
    if (!target) this.follow = null;
    this.#path = target?.path ?? view.path;
    this.error = "";
    this.#changed?.();
  }
  #delay() {
    return this.error ? 1600 : this.switching || this.doc?.buffer.dirty ? 0 : 200;
  }
  async #poll() {
    if (this.composing) return this.wake(100);
    this.#busy = true;
    const path = this.#path;
    const update = this.switching ? undefined : this.doc?.buffer.request(this.selection);
    try {
      const { view, agents } = await postRoom<{ view: RoomView; agents: Agents }>({
        type: "sync",
        ...this.scope,
        path: path || undefined,
        update,
      });
      if (this.#changed && !this.composing && path === this.#path) {
        this.agents = agents;
        this.#receive(view);
      }
    } catch (e) {
      this.error = String(e);
      this.#changed?.();
    } finally {
      this.#busy = false;
      this.wake(this.#delay());
    }
  }
  async save() {
    if (!this.entry.root || !this.doc || this.switching) return;
    if (this.blocked || this.error) {
      this.notice = "Wait for edits to sync, then save.";
      this.#changed?.();
      return;
    }
    const { view, buffer } = this.doc;
    this.saving = true;
    this.notice = "";
    this.#changed?.();
    try {
      await postRoom({ type: "save", id: this.entry.id, path: view.path, revision: buffer.revision });
    } catch (e) {
      this.notice = String(e);
    } finally {
      this.saving = false;
      this.#changed?.();
      this.wake();
    }
  }
}
