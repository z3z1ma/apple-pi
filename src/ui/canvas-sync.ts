import {
  parseDiagram,
  type CanvasSave,
  type CanvasSnapshot,
  type CanvasSummary,
  type Diagram,
} from "../core/canvas.ts";
import type { CanvasConnection } from "./canvas-room-client.ts";
import type { ApiResults } from "../core/api-results.d.ts";
import { apiPath, request } from "./api.ts";
import { personalKey } from "./identity.ts";
import { networkSplit, pane } from "./pane.ts";

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await request(path, {
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok)
    throw new Error((await response.json().catch(() => null))?.error ?? `Canvas request failed (${response.status}).`);
  return response.json();
}
export const listCanvases = (archived = false) =>
  api<CanvasSummary[]>(apiPath("canvases", { archived: archived || undefined })) satisfies Promise<
    ApiResults["canvases"]
  >;
export const readCanvas = (id: string, revision?: number) =>
  api<CanvasSnapshot>(apiPath("canvas", { id, revision: revision || undefined })) satisfies Promise<
    ApiResults["canvas"]
  >;
const saveCanvas = (body: unknown) => api<CanvasSave>("/api/canvases", body);
async function apply(body: unknown) {
  const result = await saveCanvas(body);
  if (!result.applied) throw new Error(result.error);
  return result.snapshot;
}
export const createCanvas = (document: Diagram) => apply({ id: crypto.randomUUID(), expected: null, document });
export const archiveCanvas = ({ id, revision, archived }: CanvasSummary) =>
  apply({ id, expected: revision, archived: !archived });

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Rebase edits to independent objects. If both sides change stacking order, an
// object, or a binding loses its target, require a human choice instead.
function rebase(base: Diagram, local: Diagram, remote: Diagram): Diagram | null {
  const order = (d: Diagram) => d.items.map((it) => it.id);
  const title = local.title === base.title ? remote.title : local.title;
  if (remote.title !== base.title && local.title !== base.title && local.title !== remote.title) return null;
  const items = mergeItems(base, local, remote);
  if (!items) return null;
  const sequence = mergeOrder(order(base), order(local), order(remote), new Set(items.keys()));
  if (!sequence) return null;
  try {
    return parseDiagram({ title, items: sequence.map((id) => items.get(id)) });
  } catch {
    return null;
  }
}
// Preserve the other writer's layer order when our only structural edits
// were deletions and appends. Concurrent additions stack in commit order.
function mergeOrder(base: string[], local: string[], remote: string[], live: Set<string>) {
  const keep = (id: string) => live.has(id);
  const prior = base.filter(keep),
    left = local.filter(keep),
    right = remote.filter(keep);
  if (same(left, right)) return left;
  function append(source: string[], target: string[]) {
    if (!same(prior, source.slice(0, prior.length))) return null;
    const present = new Set(target);
    return [...target, ...source.slice(prior.length).filter((id) => !present.has(id))];
  }
  return append(left, right) ?? append(right, left);
}
function mergeItems(base: Diagram, local: Diagram, remote: Diagram) {
  const map = (d: Diagram) => new Map(d.items.map((it) => [it.id, it]));
  const a = map(parseDiagram(local)),
    b = map(remote),
    original = map(parseDiagram(base));
  const merged = new Map(original);
  for (const id of new Set([...a.keys(), ...b.keys(), ...original.keys()])) {
    const left = a.get(id),
      right = b.get(id),
      prior = original.get(id);
    const value = same(left, prior) ? right : left;
    if (!same(left, prior) && !same(right, prior) && !same(left, right)) return null;
    if (value) merged.set(id, value);
    else merged.delete(id);
  }
  return merged;
}

// A guest can navigate away via the shell while a write is in flight.
// Keep only unconfirmed work in this window, never the ticket or a disk draft.
const drafts = new Map<string, Diagram>();
const observers = new Set<() => void>();
function recover(tab: string, doc?: Diagram) {
  if (doc) drafts.set(tab, doc);
  else if (!drafts.delete(tab)) return;
  observers.forEach((fn) => fn());
}
export const unconfirmed = {
  subscribe: (fn: () => void) => {
    observers.add(fn);
    return () => {
      observers.delete(fn);
    };
  },
  size: () => drafts.size,
  entries: () => drafts.entries(),
  discard: (tab: string) => recover(tab),
};

type Draft = { expected: number; document: Diagram };
const draftKey = (id: string) => personalKey(`canvas:${networkSplit || pane ? "side" : "main"}:${id}`);
export function hasCanvasDraft(id: string) {
  return sessionStorage.getItem(draftKey(id)) !== null;
}

// One writer per mounted editor. Every outgoing snapshot has an immutable
// base. Further edits remain queued until we know what the host accepted.
export class CanvasSession {
  base: CanvasSnapshot;
  document: Diagram;
  error = "";
  offline = false;
  conflict: CanvasSnapshot | null = null;
  saving = false;
  #editing = false;
  #options = false;
  incoming: { author: string; revision: number; ids: string[] } | null = null;
  dismiss = () => {
    this.incoming = null;
    this.#update();
  };
  options = (open: boolean) => {
    this.#options = open;
    if (!open) this.#adopt();
  };
  #pending: CanvasSnapshot | null = null;
  #version = 0;
  #listeners = new Set<() => void>();
  #draft: string | null = null;
  #key: string;
  #timer: number | undefined;
  readonly guest: CanvasConnection | undefined;
  room: CanvasConnection | undefined;
  constructor(snapshot: CanvasSnapshot, live: boolean, guest?: CanvasConnection) {
    this.guest = guest;
    this.base = snapshot;
    this.document = snapshot.document;
    this.#key = draftKey(snapshot.id);
    if (live && !guest) this.#recover();
  }
  #recover() {
    this.#draft = sessionStorage.getItem(this.#key);
    if (!this.#draft) return;
    const saved: Draft = JSON.parse(this.#draft);
    this.document = parseDiagram(saved.document);
    if (same(this.document, this.base.document)) this.document = this.base.document;
    else if (this.base.revision !== saved.expected) this.conflict = this.base;
    else this.error = "Unsaved edits recovered in this tab.";
  }
  get sharing() {
    return this.guest ?? this.room;
  }
  get dirty() {
    return this.base.document !== this.document;
  }
  subscribe = (notify: () => void) => {
    this.#listeners.add(notify);
    return () => {
      this.#listeners.delete(notify);
    };
  };
  version = () => this.#version;
  #update() {
    this.#version++;
    this.#listeners.forEach((fn) => fn());
  }
  #cache() {
    if (this.guest) {
      if (!this.dirty) recover(this.guest.scope.tab);
      return;
    }
    try {
      if (sessionStorage.getItem(this.#key) !== this.#draft) return;
      const next = this.dirty ? JSON.stringify({ expected: this.base.revision, document: this.document }) : null;
      if (next) sessionStorage.setItem(this.#key, next);
      else sessionStorage.removeItem(this.#key);
      this.#draft = next;
    } catch {
      if (this.error) this.error += " Tab recovery unavailable.";
    }
  }
  busy = (active: boolean) => {
    this.#editing = active;
    if (!active) queueMicrotask(() => this.#adopt());
  };
  share(room: CanvasConnection) {
    this.room = room;
    this.#update();
    const stop = room.start(
      () => this.#pending ?? this.conflict ?? this.base,
      (next) => {
        if (next && next.revision > this.base.revision) this.#pending = next;
        this.#adopt();
        this.#update();
      },
    );
    return () => {
      stop();
      this.room = undefined;
      this.#update();
    };
  }
  #adopt() {
    const next = this.#pending;
    if (!next || this.#editing || this.#options || this.saving || this.conflict) return;
    this.#pending = null;
    if (next.revision <= this.base.revision) return;
    if (this.dirty) {
      this.#merge(next);
      this.#cache();
      if (!this.error && !this.conflict) void this.save();
    } else {
      this.#highlight(next);
      this.base = next;
      this.document = next.document;
    }
    this.#update();
  }
  #highlight(next: CanvasSnapshot) {
    const old = new Map(parseDiagram(this.base.document).items.map((it) => [it.id, it]));
    const ids = next.document.items.filter((it) => !same(it, old.get(it.id))).map((it) => it.id);
    this.incoming = { author: next.author, revision: next.revision, ids };
  }
  async refresh() {
    try {
      const heads = await listCanvases(this.base.archived);
      const current = heads.find((it) => it.id === this.base.id);
      if (!current || current.revision > this.base.revision) this.#pending = await readCanvas(this.base.id);
      this.#adopt();
      if (this.offline) {
        this.offline = false;
        this.#update();
      }
    } catch {
      this.offline = true;
      this.#update();
    }
  }
  change = (document: Diagram) => {
    this.incoming = null;
    this.document = document;
    this.error = "";
    this.#cache();
    this.#update();
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(this.save, 250);
  };
  #accept(result: CanvasSave, sent: Diagram) {
    if (result.applied) {
      this.base = { ...result.snapshot, document: sent };
      return;
    }
    const next = result.current;
    if (!next || next.revision === this.base.revision) throw new Error(result.error);
    if (this.#editing || this.#options) {
      this.#pending = next;
      return;
    }
    this.#merge(next);
  }
  #merge(next: CanvasSnapshot) {
    this.conflict = next;
    if (next.archived) return;
    const merged = rebase(this.base.document, this.document, next.document);
    if (!merged) return;
    this.#highlight(next);
    this.base = next;
    this.document = same(merged, next.document) ? next.document : merged;
    this.conflict = null;
    if (!this.dirty) this.error = "";
  }
  save = async () => {
    if (this.saving || !this.dirty || this.conflict || this.#pending) return;
    this.saving = true;
    this.error = "";
    this.#update();
    const sent = this.document;
    try {
      const result = this.guest
        ? await this.guest.save(this.base, sent)
        : await saveCanvas({ id: this.base.id, expected: this.base.revision, document: sent });
      this.#accept(result, sent);
    } catch (error) {
      this.error = (error as Error).message;
    }
    this.saving = false;
    this.#cache();
    this.#adopt();
    this.#update();
    if (!this.error && this.dirty && !this.conflict) void this.save();
  };
  discard = () => {
    this.base = this.conflict ?? this.base;
    this.document = this.base.document;
    this.error = "";
    this.conflict = null;
    this.#adopt();
    this.#cache();
    this.#update();
  };
  connect = () => {
    if (!this.dirty) this.#cache();
    let alive = true;
    let timer: number;
    const poll = async () => {
      if (!document.hidden && !this.guest && !this.room) await this.refresh();
      if (alive) timer = window.setTimeout(poll, 2000);
    };
    timer = window.setTimeout(poll, 2000);
    const warn = (event: BeforeUnloadEvent) => {
      if (this.dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("beforeunload", warn);
      clearTimeout(this.#timer);
      if (this.guest && this.dirty) recover(this.guest.scope.tab, this.document);
      if (!this.error) void this.save();
    };
  };
}
