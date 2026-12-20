import { z } from "zod";

// Textarea offsets count UTF-16 code units. A positive number retains, a negative
// number deletes, and a string inserts. Each operation consumes its entire base.
export const draftLimit = 16_384;
export const codeLimit = 128 * 1024;
function schemas(limit: number) {
  const position = z.int().min(0).max(limit);
  const selection = z.object({ anchor: position, head: position });
  const part = z.union([
    z
      .int()
      .min(-limit)
      .max(limit)
      .refine((n) => n !== 0),
    z
      .string()
      .min(1)
      .max(limit)
      .refine((s) => !s.includes("\r") && s.isWellFormed()),
  ]);
  const change = z.object({
    id: z.uuid(),
    parts: z
      .array(part)
      .max(512)
      .refine(
        (parts) =>
          parts.reduce<number>((size, p) => size + (typeof p === "string" ? p.length : Math.max(p, 0)), 0) <= limit,
      ),
  });
  const editUpdate = z.object({
    revision: z.int().nonnegative(),
    change: change.optional(),
    selection: selection.nullable(),
  });
  const editSnapshot = z.object({
    text: z
      .string()
      .max(limit)
      .refine((s) => !s.includes("\r") && s.isWellFormed()),
    revision: z.int().nonnegative(),
    history: z.array(change.extend({ client: z.string() })).max(96),
    selections: z.record(z.string(), selection),
  });
  return { editUpdate, editSnapshot };
}
export const { editUpdate, editSnapshot } = schemas(draftLimit);
export const { editUpdate: codeUpdate, editSnapshot: codeSnapshot } = schemas(codeLimit);
export type EditSnapshot = z.infer<typeof editSnapshot>;
export type EditUpdate = z.infer<typeof editUpdate>;
export type Selection = NonNullable<EditUpdate["selection"]>;
type Part = string | number;
type Parts = Part[];

export function applyParts(text: string, parts: Parts) {
  let i = 0,
    result = "";
  for (const part of parts) {
    if (typeof part === "string") result += part;
    else {
      if (part > 0) result += text.slice(i, i + part);
      i += Math.abs(part);
    }
  }
  if (i !== text.length || !result.isWellFormed()) throw new Error("Invalid shared edit");
  return result;
}

// Constrain the common prefix by the new caret, so typing a repeated
// character in the middle of a run doesn't move other people's cursors.
function localParts(before: string, after: string, caret: number) {
  let from = 0,
    tail = 0;
  while (from < Math.min(caret, after.length) && before[from] === after[from]) from++;
  if (from && !after.slice(0, from).isWellFormed()) from--;
  const limit = Math.min(before.length, after.length) - from;
  while (tail < limit && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  if (tail && !after.slice(-tail).isWellFormed()) tail--;
  return [from, after.slice(from, after.length - tail), from + tail - before.length, tail].filter(Boolean);
}

function mapPoint(parts: Parts, at: number, afterInsertion: boolean) {
  let cursor = 0;
  for (const p of parts) {
    // Keep the author's caret on their own side of a simultaneous insertion.
    if (!at && !afterInsertion) return cursor;
    if (typeof p === "string") cursor += p.length;
    else {
      if (p > at) return cursor + at;
      if (p > 0) cursor += p;
      at = Math.max(0, at - Math.abs(p));
    }
  }
  return cursor;
}
export function moveSelection(parts: Parts, s: Selection): Selection {
  // Exclude text inserted just outside either edge of a selection.
  return { anchor: mapPoint(parts, s.anchor, s.anchor < s.head), head: mapPoint(parts, s.head, s.head < s.anchor) };
}

function append(parts: Parts, p: Part) {
  const last = parts.at(-1);
  if (typeof p === "string" && typeof last === "string") parts[parts.length - 1] = last + p;
  else if (typeof p === "number" && typeof last === "number" && p * last > 0) parts[parts.length - 1] = last + p;
  else parts.push(p);
}

// Rebase two concurrent edits against one another. Host order breaks ties
// between insertions. A deletion consumes only characters its author saw.
export function transform(first: Parts, second: Parts) {
  const a = first.slice(),
    b = second.slice(),
    left: Parts = [],
    right: Parts = [];
  let i = 0,
    j = 0;
  while (a.length + b.length > i + j) {
    const x = a[i],
      y = b[j];
    if (typeof x === "string") {
      append(left, x);
      append(right, x.length);
      i++;
      continue;
    }
    if (typeof y === "string") {
      append(right, y);
      append(left, y.length);
      j++;
      continue;
    }
    if (x === undefined || y === undefined) throw new Error("Shared edit base mismatch");
    const n = Math.min(Math.abs(x), Math.abs(y));
    if (y > 0) append(left, Math.sign(x) * n);
    if (x > 0) append(right, Math.sign(y) * n);
    if (!(a[i] = x - Math.sign(x) * n)) i++;
    if (!(b[j] = y - Math.sign(y) * n)) j++;
  }
  return { first: left, second: right };
}

// Compose consecutive local input events while waiting for an acknowledgement.
// Consume the second operation against the *output* of the first.
function length(p: Part) {
  return typeof p === "string" ? p.length : Math.abs(p);
}
function take(parts: Parts, n: number) {
  const p = parts[0]!;
  if (n === length(p)) return parts.shift()!;
  if (typeof p === "string") {
    parts[0] = p.slice(n);
    return p.slice(0, n);
  }
  const chunk = Math.sign(p) * n;
  parts[0] = p - chunk;
  return chunk;
}
function compose(first: Parts, second: Parts) {
  const a = first.slice(),
    b = second.slice(),
    result: Parts = [];
  while (a.length || b.length) {
    const x = a[0],
      y = b[0];
    if (typeof x === "number" && x < 0) {
      append(result, a.shift()!);
      continue;
    }
    if (typeof y === "string") {
      append(result, b.shift()!);
      continue;
    }
    if (!x || !y) throw new Error("Shared composition mismatch");
    const n = Math.min(length(x), length(y));
    const chunk = take(a, n);
    take(b, n);
    if (y > 0) append(result, chunk);
    else if (typeof x === "number") append(result, -n);
  }
  return result;
}

type Change = NonNullable<EditUpdate["change"]>;
// Exactly one outstanding request, plus one locally composed buffer. Polls can
// acknowledge a lost response by id; we never infer acceptance from equal text.
export class EditBuffer {
  text: string;
  revision: number;
  sent?: Change | undefined;
  pending?: Change | undefined;
  constructor(snapshot: EditSnapshot) {
    this.text = snapshot.text;
    this.revision = snapshot.revision;
  }
  get dirty() {
    return !!(this.sent || this.pending);
  }
  input(text: string, caret: number) {
    if (text === this.text) return;
    const parts = localParts(this.text, text, caret);
    this.pending = this.pending
      ? { id: this.pending.id, parts: compose(this.pending.parts, parts) }
      : { id: crypto.randomUUID(), parts };
    this.text = text;
  }
  request(selection: Selection | null): EditUpdate {
    if (!this.sent) {
      this.sent = this.pending;
      this.pending = undefined;
    }
    return { revision: this.revision, change: this.sent, selection: this.pending ? null : selection };
  }
  project(cursor: Selection) {
    if (this.sent) cursor = moveSelection(this.sent.parts, cursor);
    return this.pending ? moveSelection(this.pending.parts, cursor) : cursor;
  }
  receive(client: string, snapshot: EditSnapshot, cursor: Selection) {
    const count = snapshot.revision - this.revision;
    if (count <= 0) return cursor;
    const steps = snapshot.history.slice(-count);
    if (steps.length < count && this.dirty) throw new Error("Shared edit history expired");
    let sent = this.sent,
      pending = this.pending;
    for (const step of steps) {
      if (step.client === client && sent?.id === step.id) {
        sent = undefined;
        continue;
      }
      let parts = step.parts;
      if (sent) {
        const pair = transform(parts, sent.parts);
        parts = pair.first;
        sent = { ...sent, parts: pair.second };
      }
      if (pending) {
        const pair = transform(parts, pending.parts);
        parts = pair.first;
        pending = { ...pending, parts: pair.second };
      }
      cursor = moveSelection(parts, cursor);
    }
    const text = projectText(snapshot.text, sent, pending);
    this.sent = sent;
    this.pending = pending;
    this.text = text;
    this.revision = snapshot.revision;
    return cursor;
  }
}

function projectText(text: string, sent?: Change, pending?: Change) {
  if (sent) text = applyParts(text, sent.parts);
  if (pending) text = applyParts(text, pending.parts);
  return text;
}
