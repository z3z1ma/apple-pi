/** Open buffers belong to the workspace, not the mounted editor or the current route. */
import type { CodebaseFile, CodebaseSave } from "../core/codebase.ts";
export type Buffer = {
  path: string;
  pinned: boolean;
  file: CodebaseFile | null;
  text: string;
  disk: CodebaseFile | null;
  previous: CodebaseFile | null;
  previousSource: "disk" | "save" | null;
  externalChangedAt: number | null;
  error: string | null;
  saving: boolean;
};
export type Buffers = { active: string | null; tabs: readonly Buffer[] };
export type BufferIO = {
  read: (path: string) => Promise<CodebaseFile>;
  save?: (path: string, text: string, revision: string, identity?: string) => Promise<CodebaseSave>;
};
// A conflicting draft may equal the old base if the user reverted while a save was in flight.
export const dirty = (buffer: Buffer) => !!buffer.file && (buffer.text !== buffer.file.text || !!buffer.disk);
const emptyBuffer = (path: string, pinned: boolean): Buffer => ({
  path,
  pinned,
  file: null,
  text: "",
  disk: null,
  previous: null,
  previousSource: null,
  externalChangedAt: null,
  error: null,
  saving: false,
});

function rebase(
  buffer: Buffer,
  file: CodebaseFile,
  source: "disk" | "save",
  externalChangedAt: number | null = null,
): Buffer {
  return {
    ...buffer,
    file,
    disk: null,
    previous: buffer.file,
    previousSource: buffer.file ? source : null,
    externalChangedAt,
    error: null,
  };
}

function updateConflict(buffer: Buffer, disk: CodebaseFile | null): Buffer {
  if (buffer.disk?.revision === disk?.revision && buffer.error === null) return buffer;
  return { ...buffer, disk, error: null };
}

function sameRevision(base: CodebaseFile | null, file: CodebaseFile) {
  return base?.revision === file.revision && base.identity === file.identity;
}

/** Apply an observed disk revision without ever overwriting an unsaved draft. */
function observeDisk(buffer: Buffer, file: CodebaseFile, preserveDraft = false): Buffer {
  if (buffer.file && buffer.file.identity !== file.identity && dirty(buffer))
    return { ...buffer, error: "Project directory changed. Your draft is still in the original directory's buffer." };
  if (sameRevision(buffer.file, file)) return updateConflict(buffer, null);
  if ((preserveDraft || dirty(buffer)) && buffer.text !== file.text) return updateConflict(buffer, file);
  return rebase({ ...buffer, text: file.text }, file, "disk", buffer.file ? Date.now() : null);
}

export class BufferStore {
  private state: Buffers = { active: null, tabs: [] };
  private listeners = new Set<() => void>();
  private recentPaths: readonly string[] = [];
  private generations = new Map<string, number>();
  private sequence = 0;
  private io: BufferIO;

  constructor(io: BufferIO) {
    this.io = io;
  }
  get writable() {
    return this.io.save !== undefined;
  }
  snapshot = () => this.state;
  recent = () => this.recentPaths;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(state: Buffers) {
    this.state = state;
    const active = state.active && this.get(state.active);
    if (active && active.file && active.path !== this.recentPaths[0]) {
      this.recentPaths = [active.path, ...this.recentPaths.filter((path) => active.path !== path)].slice(0, 24);
    }
    for (const listener of this.listeners) listener();
  }
  get(path: string) {
    return this.state.tabs.find((tab) => tab.path === path);
  }
  private amend(path: string, update: (buffer: Buffer) => Buffer) {
    const current = this.get(path);
    if (!current) return;
    const next = update(current);
    if (next !== current)
      this.update({ ...this.state, tabs: this.state.tabs.map((tab) => (tab === current ? next : tab)) });
  }
  private generation(path: string) {
    const generation = ++this.sequence;
    this.generations.set(path, generation);
    return generation;
  }
  select(path: string) {
    if (this.get(path)) this.update({ ...this.state, active: path });
  }
  pin(path: string) {
    this.amend(path, (tab) => (tab.pinned ? tab : { ...tab, pinned: true }));
  }
  open(path: string, pin: boolean) {
    const opened = this.get(path);
    if (opened) {
      if (pin) this.pin(path);
      this.select(path);
      return;
    }
    const tabs = [...this.state.tabs];
    const preview = pin ? -1 : tabs.findIndex((tab) => !tab.pinned && !dirty(tab) && !tab.saving);
    if (preview < 0) tabs.push(emptyBuffer(path, pin));
    else {
      this.generations.delete(tabs[preview]!.path);
      tabs[preview] = emptyBuffer(path, pin);
    }
    this.update({ active: path, tabs });
    void this.refresh(path);
  }
  close(path: string, discard = false) {
    const tab = this.get(path);
    if (!tab || tab.saving || (dirty(tab) && !discard)) return false;
    const at = this.state.tabs.indexOf(tab);
    const tabs = this.state.tabs.filter((item) => item !== tab);
    this.generations.delete(path);
    const active = this.state.active === path ? (tabs[Math.min(at, tabs.length - 1)]?.path ?? null) : this.state.active;
    this.update({ active, tabs });
    return true;
  }
  change(path: string, text: string) {
    if (!this.writable) return;
    this.amend(path, (tab) => {
      if (!tab.file || tab.text === text) return tab;
      const draft = { ...tab, text, pinned: true };
      return tab.disk && tab.error === null && text === tab.disk.text ? observeDisk(draft, tab.disk) : draft;
    });
  }
  async refresh(path: string) {
    if (!this.get(path) || this.get(path)?.saving) return;
    const generation = this.generation(path);
    try {
      const file = await this.io.read(path);
      if (this.generations.get(path) === generation) this.amend(path, (tab) => observeDisk(tab, file));
    } catch (error) {
      if (this.generations.get(path) === generation)
        this.amend(path, (tab) => ({ ...tab, error: String((error as Error).message ?? error) }));
    }
  }
  resolve(path: string, keepDraft: boolean) {
    this.amend(path, (tab) => {
      if (!tab.disk || tab.saving || tab.error !== null) return tab;
      return rebase({ ...tab, text: keepDraft ? tab.text : tab.disk.text }, tab.disk, "disk");
    });
  }
  acknowledgeExternal(path: string) {
    this.amend(path, (tab) => (tab.externalChangedAt === null ? tab : { ...tab, externalChangedAt: null }));
  }
  async save(path: string) {
    if (!this.io.save) return;
    const tab = this.get(path);
    if (!tab?.file || !dirty(tab) || tab.saving || tab.disk) return;
    this.generation(path);
    const { text } = tab;
    this.amend(path, (item) => ({ ...item, saving: true, error: null }));
    try {
      const result = await this.io.save(path, text, tab.file.revision, tab.file.identity);
      this.amend(path, (item) => {
        const settled = { ...item, saving: false };
        if (result.ok) return rebase(settled, { ...tab.file, path, text, revision: result.revision }, "save");
        return observeDisk(
          settled,
          { ...tab.file, path, text: result.text, revision: result.revision },
          item.text !== text,
        );
      });
      void this.refresh(path);
    } catch (error) {
      this.amend(path, (item) => ({ ...item, saving: false, error: String((error as Error).message ?? error) }));
    }
  }
}
