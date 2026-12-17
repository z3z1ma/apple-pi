import { transcriptLines } from "./transcript-read.ts";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import { droppedEntries } from "./context-drops.ts";
import { withAmbient, type AmbientSnapshot } from "./ambient.ts";
import { estimateStackTokens } from "./stack-validation.ts";
import { EFFORTS } from "./parameters.ts";
import { entryMessages, stackError } from "./stack.ts";
import type { StackVersion, StoredEntry, Store, Trajectory } from "./store.ts";

// Replaces the file instead of writing through it, so whatever was put at its path or its directory's path, a
// link or a directory included, is replaced and never followed.
function prepareDestination(file: string) {
  const dir = dirname(file);
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === false) rmSync(dir);
  mkdirSync(dir, { recursive: true });
  if (lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) rmSync(file, { recursive: true });
}

function replaceFile(file: string, text: string | Buffer) {
  prepareDestination(file);
  const temporary = `${file}.${randomUUID()}`;
  writeFileSync(temporary, text, { flag: "wx" });
  renameSync(temporary, file);
}

const regularFile = (file: string) =>
  lstatSync(dirname(file), { throwIfNoEntry: false })?.isDirectory() === true &&
  lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;

// The request as dispatched: the stack with the readings put first in its last message.
function addReading(message: Message, readings: string): Message {
  const content =
    typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
  return { ...message, content: [{ type: "text", text: readings }, ...content] } as Message;
}

export function withReadings(stack: Message[], readings: string) {
  return [...stack.slice(0, -1), addReading(stack.at(-1)!, readings)];
}

export const requestSha256 = (messages: Message[]) =>
  createHash("sha256").update(JSON.stringify(messages)).digest("hex");

// The file's bytes. A missing file, or anything but a regular file such as a link, is refused.
function readRegular(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${basename(file)} does not exist`);
  if (!stat.isFile()) throw new Error(`${basename(file)} is not a regular file`);
  return readFileSync(file);
}

export { EFFORTS };
export type Effort = (typeof EFFORTS)[number];
// The effort of a trajectory that chose none; a model without it uses the nearest level it supports.
export const DEFAULT_EFFORT: Effort = "medium";

// A published request is an open JSON array: the hash omits its closing bracket,
// and the editable file includes it. Never hold a reference to provider messages.
type Published = {
  version: number;
  ambient: string;
  inference: number;
  attempts: number;
  length: number;
  tokens: number;
  hash: ReturnType<typeof createHash>;
};

type Saved = { bytes: Buffer; prefix?: Published };
type Marker = { through: number; data: Saved | string };
const hotData = (marker?: Marker) => (typeof marker?.data === "object" ? marker.data : undefined);
const fingerprint = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const matches = ({ data }: Marker, bytes: Buffer) =>
  typeof data === "string" ? data === fingerprint(bytes) : bytes.equals(data.bytes);

// A marker survives eviction: an unpublished edit still belongs to the through
// cursor shown on disk, and an in-flight publisher checks the marker by identity.
// Only the hot set retains editable bytes, ambient text and resumable hash state.
export function publicationCache(limit = 32 * 1024 * 1024) {
  const markers = new Map<string, Marker>();
  const hot = new Map<string, number>();
  let used = 0;
  function remove(id: string) {
    used -= hot.get(id) ?? 0;
    hot.delete(id);
  }
  function get(id: string) {
    const size = hot.get(id);
    if (size !== undefined) {
      hot.delete(id);
      hot.set(id, size);
    }
    return markers.get(id);
  }
  function set(id: string, { through, ...data }: Saved & { through: number }) {
    remove(id);
    // Charge the whole backing store (including pooled buffers) and allow for
    // the open hash state, containers and two-byte ambient strings.
    const size = data.bytes.buffer.byteLength + 1024 + 2 * (data.prefix?.ambient.length ?? 0);
    if (size > limit) {
      markers.set(id, { through, data: fingerprint(data.bytes) });
      return;
    }
    while (used + size > limit) {
      const oldest = hot.keys().next().value!;
      const marker = markers.get(oldest)!;
      marker.data = fingerprint(hotData(marker)!.bytes);
      remove(oldest);
    }
    used += size;
    hot.set(id, size);
    markers.set(id, { through, data });
  }
  return { get, set, has: (id: string) => markers.has(id) };
}

// Keeps each trajectory's context.json, model.json and transcript.jsonl in step with the database, adopts or
// rejects edits to context.json and model.json as host facts, and builds the stack each request sends.
export function createContexts({
  store,
  root,
  defaultModel,
  defaultEffort,
  written = publicationCache(),
}: {
  store: Store;
  root: string;
  defaultModel: string;
  defaultEffort: Effort;
  written?: ReturnType<typeof publicationCache>;
}) {
  const writtenModels = new Map<string, string>();

  const paths = (trajectory: Trajectory) => ({
    context: join(root, trajectory.id, "context.json"),
    transcript: join(root, trajectory.id, "transcript.jsonl"),
    model: join(root, trajectory.id, "model.json"),
  });

  // Projected messages are plain JSON. Copy containers but share immutable strings, including
  // large tool results, rather than serializing and decoding them on every inference.
  function copy<T>(value: T): T {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(copy) as T;
    const result = { ...value };
    for (const key of Object.keys(result) as (keyof T)[]) result[key] = copy(result[key]);
    return result;
  }

  // Only cache projections of committed, immutable entries. Re-read retained attempts on every
  // call (even at the same sequence) and never let providers mutate a cached message. Budget
  // both message text and object overhead across all trajectories, evicting least recent first.
  type Projection = { seq: number; messages: Message[] };
  type Prefix = { rows: Projection[]; weight: number };
  const prefixes = new Map<number, Prefix>();
  const budget = 32 * 1024 * 1024;
  let weight = 0;

  // Decline unusually deep JSON rather than recursively copying arbitrary tool payloads.
  function charge(value: unknown, depth = 0): number {
    if (depth > 64) return Infinity;
    if (typeof value === "string") return 32 + 2 * value.length;
    if (!value || typeof value !== "object") return 16;
    let size = 64;
    for (const key of Object.keys(value)) {
      size += 16 + 2 * key.length + charge((value as Record<string, unknown>)[key], depth + 1);
    }
    return size;
  }

  function project(entries: StoredEntry[]): Projection[] {
    return entries.map(({ seq, entry }) => ({ seq, messages: entryMessages(entry) }));
  }

  function currentRows(version: StackVersion) {
    if (store.inTransaction()) return project(store.entries(version.trajectory_id, version.base_seq));
    const prefix: Prefix = prefixes.get(version.id) ?? { rows: [], weight: 0 };
    const after = prefix.rows.at(-1)?.seq ?? version.base_seq;
    const entries = store.entries(version.trajectory_id, after);
    const tail = project(entries);
    prefixes.delete(version.id);
    prefixes.set(version.id, prefix);
    const rows = prefix.rows.map(({ seq, messages }) => ({ seq, messages: copy(messages) }));
    for (const [index, row] of tail.entries()) {
      // A projected string may be a slice retaining the input JSON. Charge the whole entry.
      const cost = charge(entries[index]);
      if (row.seq !== after + index + 1 || prefix.weight + cost > budget) break;
      prefix.rows.push({ seq: row.seq, messages: copy(row.messages) });
      weight += cost;
      prefix.weight += cost;
    }
    while (weight > budget || prefixes.size > 32) {
      const oldest = prefixes.keys().next().value!;
      weight -= prefixes.get(oldest)!.weight;
      prefixes.delete(oldest);
    }
    return rows.concat(tail);
  }

  // Interleave retained dispatch snapshots with entries, in order. Stack versions already absorb the
  // readings through their base; only later readings (or new attempts at that same base) are replayed.
  function stackFrom(
    version: StackVersion,
    trajectoryId: string,
    throughSeq?: number,
    beforeId?: number,
    atEntry = false,
  ) {
    const entries =
      throughSeq === undefined
        ? currentRows(version)
        : project(store.entries(trajectoryId, version.base_seq, throughSeq));
    const through = entries.at(-1)?.seq ?? version.base_seq;
    const snapshots = store.retainedReadings(version, atEntry ? through - 1 : through, beforeId);
    const stack = [...version.messages];
    let next = 0;
    const apply = (seq: number) => {
      while (next < snapshots.length && snapshots[next]!.through_seq <= seq) {
        stack[stack.length - 1] = addReading(stack.at(-1)!, snapshots[next++]!.readings);
      }
    };
    apply(version.base_seq);
    for (const { seq, messages } of entries) {
      stack.push(...messages);
      apply(seq);
    }
    return { stack, through, snapshots, contiguous: through - version.base_seq === entries.length };
  }

  function stackAt(trajectoryId: string, seq: number) {
    const [entry] = store.entries(trajectoryId, seq - 1, seq);
    if (!entry) throw new Error(`No entry at sequence ${seq} for trajectory ${trajectoryId}`);
    return stackFrom(store.stackVersion(entry.stack_version_id), trajectoryId, seq, undefined, true).stack;
  }

  // The stack an inference dispatched, rebuilt from its records, with the sha256 of the rebuilt request and the one recorded at dispatch.
  function dispatched(id: number) {
    const inference = store.inferenceRequest(id);
    if (!inference) return undefined;
    const { stack: base } = stackFrom(
      store.stackVersion(inference.stack_version_id),
      inference.trajectory_id,
      inference.through_seq,
      id,
    );
    const ambient = store.ambientContext(id);
    const stack = ambient ? withAmbient(base, ambient) : base;
    const sha256 = requestSha256(withReadings(stack, inference.readings));
    return { stack, sha256, recorded: inference.request_sha256, wire: inference.wire_sha256 };
  }

  // A fork's file holds its own entries; its ancestors' are in theirs and in the transcript view.
  function writeTranscript(trajectory: Trajectory) {
    const text = transcriptLines(store.entries(trajectory.id, trajectory.parent_seq ?? -1));
    replaceFile(paths(trajectory).transcript, text);
    store.setTranscriptBytes(trajectory.id, Buffer.byteLength(text));
  }

  // Appends one line per new entry. A file that is not the regular file of the size last written is written whole again.
  function appendTranscript(
    trajectory: Trajectory,
    entries: StoredEntry[],
    committed?: { before: number; text: string },
  ) {
    const file = paths(trajectory).transcript;
    const bytes = committed?.before ?? store.transcriptBytes(trajectory.id);
    if (!regularFile(file) || lstatSync(file).size !== bytes) return writeTranscript(trajectory);
    const text = committed?.text ?? transcriptLines(entries);
    appendFileSync(file, text);
    if (!committed) store.setTranscriptBytes(trajectory.id, bytes + Buffer.byteLength(text));
  }

  // Writes each of the trajectory's files that is missing, and transcript.jsonl when its size is not the size last
  // written, without reading any of them.
  function writeMissing(trajectory: Trajectory) {
    const { context, transcript, model } = paths(trajectory);
    if (!regularFile(context)) materialize(trajectory);
    if (!regularFile(transcript) || lstatSync(transcript).size !== trajectory.transcript_bytes)
      writeTranscript(trajectory);
    if (!regularFile(model)) writeModel(trajectory);
  }

  // Writes context.json and model.json where this host has not written them yet; an edit made since this host wrote
  // them is left for reconcile and reconcileModel.
  function writeUnwritten(trajectory: Trajectory) {
    if (!written.has(trajectory.id)) materialize(trajectory);
    if (!writtenModels.has(trajectory.id)) writeModel(trajectory);
  }

  function current(trajectory: Trajectory) {
    const version = store.latestStackVersion(trajectory.id);
    const { stack, through } = stackFrom(version, trajectory.id);
    return { version, stack, through };
  }

  // Writes the current stack to context.json and returns it with its version and the last entry it covers.
  function materialize(trajectory: Trajectory) {
    const result = current(trajectory);
    publish(trajectory, result.stack, result.through);
    return result;
  }

  function publish(trajectory: Trajectory, stack: Message[], through: number) {
    const bytes = Buffer.from(JSON.stringify(stack, null, 2));
    replaceFile(paths(trajectory).context, bytes);
    written.set(trajectory.id, { bytes, through });
  }

  // Rows and retained attempts are append-only. With a contiguous committed history,
  // exactly the attempt we just published and no other new readings, the old carriers
  // cannot have changed. A same-entry retry (or a tail with no messages) changes the
  // last carrier, so rebuild it all, as for an edit, a rollback, or an ambient change.
  function reusable(
    prior: Published | undefined,
    version: number,
    ambient: string,
    result: ReturnType<typeof stackFrom>,
  ) {
    if (!prior || prior.version !== version || prior.ambient !== ambient) return;
    if (prior.length >= result.stack.length || prior.attempts !== result.snapshots.length) return;
    return prior.inference === result.snapshots.at(-1)?.id ? prior : undefined;
  }

  function prepare(trajectory: Trajectory, ambient: AmbientSnapshot, readings: (tokens: number) => string) {
    const version = store.latestStackVersion(trajectory.id);
    const result = stackFrom(version, trajectory.id);
    const { stack, through, snapshots } = result;
    const cacheable = result.contiguous && !store.inTransaction();
    const key = JSON.stringify(ambient);
    const last = written.get(trajectory.id);
    const saved = hotData(last);
    const prefix = cacheable ? reusable(saved?.prefix, version.id, key, result) : undefined;
    const start = prefix?.length ?? 0;
    const dispatched = withAmbient(stack, ambient);
    const beforeLast = (prefix?.tokens ?? 0) + estimateStackTokens(dispatched.slice(start, -1));
    const tokens = beforeLast + estimateStackTokens(dispatched.slice(-1));
    const reading = readings(tokens);
    const messages = withReadings(dispatched, reading);
    const hash = prefix ? prefix.hash.copy().update(",") : createHash("sha256").update("[");
    hash.update(JSON.stringify(messages.slice(start)).slice(1, -1));
    const sha256 = hash.copy().update("]").digest("hex");
    const retained = beforeLast + estimateStackTokens(messages.slice(-1));
    // Pretty-print a whole array even for a suffix to preserve nested indentation.
    // Replace only the final ASCII newline and bracket, never decode the old bytes.
    const pretty = JSON.stringify(withReadings(stack.slice(start), reading), null, 2);
    const bytes = prefix
      ? Buffer.concat([saved!.bytes.subarray(0, -2), Buffer.from("," + pretty.slice(1))])
      : Buffer.from(pretty);
    async function publish(inference: number) {
      // Stage outside the editable trajectory directory. A directory swap during
      // the write must redirect neither the temporary file nor its cleanup.
      const file = paths(trajectory).context;
      const temporary = join(root, `.context-${randomUUID()}`);
      const handle = await open(temporary, "wx", 0o600);
      let renamed = false;
      try {
        try {
          await handle.writeFile(bytes);
        } finally {
          await handle.close();
        }
        // Both the commit and the write yielded. Leave intervening edits for
        // reconcile, with their original through cursor and the committed tail.
        if (written.get(trajectory.id) !== last) return;
        if (!last) prepareDestination(file);
        else if (!regularFile(file) || !matches(last, readRegular(file))) return;
        renameSync(temporary, file);
        renamed = true;
      } finally {
        if (!renamed) rmSync(temporary, { force: true });
      }
      written.set(trajectory.id, {
        bytes,
        through,
        ...(cacheable && {
          prefix: {
            version: version.id,
            ambient: key,
            inference,
            attempts: snapshots.length + 1,
            length: messages.length,
            tokens: retained,
            hash,
          },
        }),
      });
    }
    return { version, through, tokens, reading, messages, sha256, publish };
  }

  const dropped = droppedEntries(store);

  // Adopts or rejects a changed context.json. An adopted edit stands for the stack through the entry the
  // file showed; every later entry stays in the stack after it.
  function reconcile(trajectory: Trajectory, cause: string, contextWindow: number) {
    const last = written.get(trajectory.id);
    if (!last) return;
    let text = "";
    let error: string | undefined;
    try {
      const bytes = readRegular(paths(trajectory).context);
      if (matches(last, bytes)) return;
      text = bytes.toString("utf8");
    } catch (readError) {
      error = (readError as Error).message;
    }
    let candidate: unknown;
    try {
      if (!error) candidate = JSON.parse(text);
    } catch (parseError) {
      error = `context.json is not valid JSON (${(parseError as Error).message})`;
    }
    const tail = store.entries(trajectory.id, last.through).flatMap(({ entry }) => entryMessages(entry));
    error ??= stackError(Array.isArray(candidate) ? [...candidate, ...tail] : candidate, contextWindow);
    if (error) {
      store.addFact(
        trajectory.id,
        `Rejected the context.json edit ${cause}: ${error}. The stack stays at version ${store.latestStackVersion(trajectory.id).id}; context.json shows it again.`,
      );
    } else {
      const previous = stackFrom(store.latestStackVersion(trajectory.id), trajectory.id, last.through).stack;
      const id = store.addStackVersion({
        trajectory_id: trajectory.id,
        base_seq: last.through,
        messages: candidate as any[],
        origin: "edit",
        note: cause,
      });
      store.addDroppedEntries(id, dropped(trajectory.id, previous, candidate as Message[], last.through));
      store.addFact(
        trajectory.id,
        `Adopted the context.json edit ${cause} as stack version ${id}. Events after it stay in the stack; context.json shows the result.`,
      );
    }
    materialize(trajectory);
  }

  // A checkpoint is an ordinary versioned edit rather than a rewrite of transcript history. Retain the entire
  // current assistant tool batch so even a result arriving after the checkpoint still has its call in the stack.
  function checkpoint(
    trajectory: Trajectory,
    options: { memory: string; commitments: string[]; reset: boolean },
    contextWindow: number,
  ) {
    const { stack: previous, through } = current(trajectory);
    const assistant = store.lastAssistantSeq(trajectory.id);
    if (assistant === undefined) throw new Error("A checkpoint requires a current assistant tool call.");
    const batch = options.reset
      ? store.entries(trajectory.id, assistant - 1).flatMap(({ entry }) => entryMessages(entry))
      : [];
    const summary: Message = {
      role: "user",
      content: `Context checkpoint (your own retained working memory; refer to the transcript for evidence):\n${JSON.stringify(options, null, 2)}`,
      timestamp: Date.now(),
    };
    const messages = options.reset ? [previous[0]!, summary, ...batch] : previous;
    const error = stackError(messages, contextWindow);
    if (error) throw new Error(`Checkpoint rejected: ${error}`);
    const removed = dropped(trajectory.id, previous, messages, through);
    const id = store.transaction(() => {
      const id = store.addStackVersion({
        trajectory_id: trajectory.id,
        base_seq: through,
        messages,
        origin: "edit",
        note: `checkpoint ${JSON.stringify(options)}`,
      });
      store.addDroppedEntries(id, removed);
      return id;
    });
    materialize(trajectory);
    return id;
  }

  // A human rewind adopts the exact historical stack through the selected entry,
  // but its version stands for the *current* transcript head. The discarded tail
  // stays in the record and is not appended to the new stack on the next dispatch.
  function rewind(trajectory: Trajectory, cut: StoredEntry, messages: Message[]) {
    const { stack: previous, through } = current(trajectory);
    const removed = dropped(trajectory.id, previous, messages, through);
    const id = store.transaction(() => {
      const id = store.addStackVersion({
        trajectory_id: trajectory.id,
        base_seq: through,
        messages,
        origin: "edit",
        note: `context_rewind ${JSON.stringify({ entry: cut.entry.id, seq: cut.seq })}`,
      });
      store.addDroppedEntries(id, removed);
      store.cancelSelect(trajectory.id);
      store.releaseHold(trajectory.id);
      store.addFact(
        trajectory.id,
        `The human rewound your conversation to entry ${cut.entry.id}. Continue from that point. The later conversation remains in the historical record; workspace changes, deliveries and other effects were not undone.`,
        { wake: true },
      );
      // Keep the wake durable even if the task is paused or the host stops before dispatch.
      store.taskExecution.defer(trajectory.id);
      return id;
    });
    materialize(trajectory);
    return id;
  }

  // After the provider failed on an unproven edit, continues from the last known-good stack plus every
  // event since the edit, and wakes the trajectory with the fact.
  function rollback(trajectory: Trajectory, failedVersionId: number, error: string) {
    const failed = store.stackVersion(failedVersionId);
    const good = store.knownGoodStackVersion(trajectory.id);
    if (failed.id !== store.latestStackVersion(trajectory.id).id || good.id === failed.id) return;
    const messages = stackFrom(good, trajectory.id, failed.base_seq).stack;
    const id = store.addStackVersion({
      trajectory_id: trajectory.id,
      base_seq: failed.base_seq,
      messages,
      origin: "rollback",
      note: `provider rejected stack version ${failed.id}: ${error}`,
    });
    store.addDroppedEntries(id, dropped(trajectory.id, failed.messages, messages, failed.base_seq));
    materialize(trajectory);
    const fact = `The provider rejected stack version ${failed.id} (${error}). The stack was rolled back to known-good version ${good.id} plus every later event, as stack version ${id}; context.json shows it.`;
    store.addFact(trajectory.id, fact, { wake: true });
  }

  // model.json holds the model and effort of the trajectory's next inferences.
  function writeModel(trajectory: Trajectory) {
    const stored = store.trajectoryById(trajectory.id)!;
    const text = JSON.stringify({ model: stored.model ?? defaultModel, effort: stored.effort });
    replaceFile(paths(trajectory).model, text);
    writtenModels.set(trajectory.id, text);
  }

  async function reconcileModel(
    trajectory: Trajectory,
    setModel: (name: string, choice: { model: string; effort?: Effort }) => Promise<void>,
  ) {
    try {
      const text = readRegular(paths(trajectory).model).toString("utf8");
      if (text === writtenModels.get(trajectory.id)) return;
      const edit = JSON.parse(text);
      if (typeof edit?.model !== "string" || !(edit.effort === null || typeof edit.effort === "string"))
        throw new Error('model.json must hold {"model": "<provider/id>", "effort": <effort or null>}');
      await setModel(trajectory.name, { model: edit.model, effort: edit.effort ?? undefined });
      const chosen = store.trajectoryById(trajectory.id)!;
      store.addFact(
        trajectory.id,
        `Adopted the model.json edit: model ${chosen.model ?? defaultModel}, effort ${chosen.effort ?? defaultEffort} from the next inference.`,
      );
    } catch (error) {
      writeModel(trajectory);
      store.addFact(
        trajectory.id,
        `Rejected the model.json edit: ${(error as Error).message.replace(/\.$/, "")}. Nothing changed; model.json shows the current model and effort again.`,
      );
    }
  }

  return {
    paths,
    stackAt,
    dispatched,
    writeTranscript,
    appendTranscript,
    writeMissing,
    writeUnwritten,
    materialize,
    current,
    prepare,
    reconcile,
    rollback,
    checkpoint,
    rewind,
    writeModel,
    reconcileModel,
  };
}
