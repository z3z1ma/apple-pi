import {
  applyParts,
  draftLimit,
  codeLimit,
  codeUpdate,
  editUpdate,
  moveSelection,
  transform,
  type EditSnapshot,
  type Selection,
} from "./core/shared-edit.ts";

function valid(text: string, limit: number) {
  if (text.length > limit || text.includes("\r") || !text.isWellFormed())
    throw new Error("Invalid shared draft or message too long");
  return text;
}

const lineStride = 256;

export class SharedEdit {
  #text: string;
  #revision = 0;
  #history: EditSnapshot["history"] = [];
  #selections = new Map<string, Selection>();
  #lines = [1];
  #limit: number;
  constructor(text = "", limit = draftLimit, initialRevision = 0) {
    if (limit !== draftLimit && limit !== codeLimit) throw new Error("Invalid editor limit");
    this.#revision = initialRevision;
    this.#limit = limit;
    this.#text = valid(text, limit);
  }
  get text() {
    return this.#text;
  }
  get revision() {
    return this.#revision;
  }
  remove(client: string) {
    this.#selections.delete(client);
  }
  // Sparse line numbers shared by all cursors. Scan full blocks only once
  // per revision, without splitting the whole prefix for every room member.
  selectionLine(client: string) {
    const head = this.#selections.get(client)?.head;
    if (head === undefined) return 0;
    const block = Math.min(Math.floor(head / lineStride), this.#lines.length - 1);
    let line = this.#lines[block]!;
    for (let i = block * lineStride; i < head; i++) {
      if (this.#text.charCodeAt(i) === 10) line++;
      if ((i + 1) % lineStride === 0) this.#lines.push(line);
    }
    return line;
  }
  snapshot(since = 0): EditSnapshot {
    return {
      text: this.text,
      revision: this.revision,
      history: this.#history.slice(Math.max(0, this.#history.length + since - this.revision)),
      selections: Object.fromEntries(this.#selections),
    };
  }
  apply(client: string, update: unknown) {
    const { revision, change, selection } = this.#schema().parse(update);
    const offset = this.#offset(revision);
    if (change && this.#history.some((entry) => entry.client === client && entry.id === change.id)) return;
    const { parts, cursor } = rebase(this.#history.slice(offset), change?.parts, selection);
    const next = parts ? valid(applyParts(this.text, parts), this.#limit) : this.text;
    if (cursor && Math.max(cursor.head, cursor.anchor) > next.length) throw new Error("Invalid shared selection");
    if (change && parts) this.#commit(client, change.id, parts, next);
    if (cursor) this.#selections.set(client, cursor);
    else this.remove(client);
  }
  #schema() {
    return this.#limit === codeLimit ? codeUpdate : editUpdate;
  }
  #offset(revision: number) {
    const offset = this.#history.length + revision - this.revision;
    if (offset < 0 || revision > this.revision) throw new Error("Shared draft history expired");
    return offset;
  }
  #commit(client: string, id: string, parts: (string | number)[], text: string) {
    if (parts.length > 512) throw new Error("Shared edit too complex");
    this.#text = text;
    this.#lines.length = 1;
    this.#revision++;
    this.#history.push({ client, id, parts });
    for (const [key, value] of this.#selections) this.#selections.set(key, moveSelection(parts, value));
    // Keep ordinary typing for 96 revisions, but discard large pastes sooner.
    let size = 0;
    for (let i = this.#history.length - 1; i >= 0; i--) {
      const item = this.#history[i]!;
      for (const part of item.parts) size += typeof part === "string" ? part.length : 8;
      if (size > 2 * this.#limit || this.#history.length - i > 96) {
        this.#history.splice(0, i + 1);
        break;
      }
    }
  }
}

function rebase(steps: EditSnapshot["history"], parts: (string | number)[] | undefined, cursor: Selection | null) {
  for (const entry of steps) {
    const pair = parts ? transform(entry.parts, parts) : { first: entry.parts, second: undefined };
    parts = pair.second;
    if (cursor) cursor = moveSelection(pair.first, cursor);
  }
  return { parts, cursor };
}
