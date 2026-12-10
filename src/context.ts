import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import { operationAliases } from "./core/operation-names.ts";
import { withAmbient } from "./ambient.ts";
import { EFFORTS } from "./parameters.ts";
import { entryMessages, stackError } from "./stack.ts";
import type { StackVersion, StoredEntry, Store, Trajectory } from "./store.ts";

// Replaces the file instead of writing through it, so whatever was put at its path or its directory's path, a
// link or a directory included, is replaced and never followed.
function replaceFile(file: string, text: string) {
  const dir = dirname(file);
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === false) rmSync(dir);
  mkdirSync(dir, { recursive: true });
  if (lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) rmSync(file, { recursive: true });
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

// Mirror Pi's hiddenDeclarations projection so the recorded dispatch is the same as the provider receives.
// Aliases remain declared in the editable/replayable session stack, but never in model-facing declarations.
export function withCanonicalDeclarations(stack: Message[]): Message[] {
  const visible = (tool: { name: string }) => !Object.hasOwn(operationAliases, tool.name);
  return stack.map((message) => {
    if (message.role !== "system" || (!message.toolsAdded && !message.toolsRemoved)) return message;
    const { toolsAdded, toolsRemoved, ...rest } = message;
    const added = toolsAdded?.filter(visible) ?? [];
    const removed = toolsRemoved?.filter(visible) ?? [];
    return {
      ...rest,
      ...(added.length ? { toolsAdded: added } : {}),
      ...(removed.length ? { toolsRemoved: removed } : {}),
    };
  });
}

export const requestSha256 = (messages: Message[]) =>
  createHash("sha256").update(JSON.stringify(messages)).digest("hex");

const transcriptLines = (entries: StoredEntry[]) => entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");

// The file's text. A missing file, or anything but a regular file such as a link, is refused.
function readRegular(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${basename(file)} does not exist`);
  if (!stat.isFile()) throw new Error(`${basename(file)} is not a regular file`);
  return readFileSync(file, "utf8");
}

export { EFFORTS };
export type Effort = (typeof EFFORTS)[number];
// The effort of a trajectory that chose none; a model without it uses the nearest level it supports.
export const DEFAULT_EFFORT: Effort = "medium";

// Keeps each trajectory's context.json, model.json and transcript.jsonl in step with the database, adopts or
// rejects edits to context.json and model.json as host facts, and builds the stack each request sends.
export function createContexts({
  store,
  root,
  defaultModel,
  defaultEffort,
}: {
  store: Store;
  root: string;
  defaultModel: string;
  defaultEffort: Effort;
}) {
  // What the host last wrote to each context.json, and the last entry that text covers.
  const written = new Map<string, { text: string; through: number }>();
  const writtenModels = new Map<string, string>();

  const paths = (trajectory: Trajectory) => ({
    context: join(root, trajectory.id, "context.json"),
    transcript: join(root, trajectory.id, "transcript.jsonl"),
    model: join(root, trajectory.id, "model.json"),
  });

  // Interleave retained dispatch snapshots with entries, in order. Stack versions already absorb the
  // readings through their base; only later readings (or new attempts at that same base) are replayed.
  function stackFrom(
    version: StackVersion,
    trajectoryId: string,
    throughSeq?: number,
    beforeId?: number,
    atEntry = false,
  ) {
    const entries = store.entries(trajectoryId, version.base_seq, throughSeq);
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
    for (const { seq, entry } of entries) {
      stack.push(...entryMessages(entry));
      apply(seq);
    }
    return { stack, through };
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
    let stack = ambient ? withAmbient(base, ambient) : base;
    let sha256 = requestSha256(withReadings(stack, inference.readings));
    // Requests recorded before aliases became hidden retain their original exact declarations.
    // If the old reconstruction is not a match, try the projection used by the current recorder.
    if (sha256 !== inference.request_sha256) {
      stack = withCanonicalDeclarations(stack);
      sha256 = requestSha256(withReadings(stack, inference.readings));
    }
    return { stack, sha256, recorded: inference.request_sha256, wire: inference.wire_sha256 };
  }

  // A fork's file holds its own entries; its ancestors' are in theirs and in the transcript view.
  function writeTranscript(trajectory: Trajectory) {
    const text = transcriptLines(store.entries(trajectory.id, trajectory.parent_seq ?? -1));
    replaceFile(paths(trajectory).transcript, text);
    store.setTranscriptBytes(trajectory.id, Buffer.byteLength(text));
  }

  // Appends one line per new entry. A file that is not the regular file of the size last written is written whole again.
  function appendTranscript(trajectory: Trajectory, entries: StoredEntry[]) {
    const file = paths(trajectory).transcript;
    const bytes = store.transcriptBytes(trajectory.id);
    if (!regularFile(file) || lstatSync(file).size !== bytes) return writeTranscript(trajectory);
    const text = transcriptLines(entries);
    appendFileSync(file, text);
    store.setTranscriptBytes(trajectory.id, bytes + Buffer.byteLength(text));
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
    return { version, ...stackFrom(version, trajectory.id) };
  }

  // Writes the current stack to context.json and returns it with its version and the last entry it covers.
  function materialize(trajectory: Trajectory) {
    const result = current(trajectory);
    publish(trajectory, result.stack, result.through);
    return result;
  }

  function publish(trajectory: Trajectory, stack: Message[], through: number) {
    const text = JSON.stringify(stack, null, 2);
    replaceFile(paths(trajectory).context, text);
    written.set(trajectory.id, { text, through });
  }

  // Records each entry through base_seq that the previous stack carried and the version adopted after it does not; an
  // entry is carried when each of its messages is in the stack as written.
  function recordDropped(
    trajectory: Trajectory,
    previous: Message[],
    version: number,
    messages: Message[],
    baseSeq: number,
  ) {
    const carried = (stack: Message[]) => {
      const key = (message: Message) => {
        if (message.role !== "user" && message.role !== "toolResult") return JSON.stringify(message);
        const content =
          typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
        return JSON.stringify({
          ...message,
          content: content.filter((block) => block.type !== "text" || !block.text.startsWith("[host] inference ")),
        });
      };
      const texts = new Set(stack.map(key));
      return (messages: Message[]) => messages.length > 0 && messages.every((message) => texts.has(key(message)));
    };
    const [before, after] = [carried(previous), carried(messages)];
    const dropped = store.entries(trajectory.id, -1, baseSeq).filter(({ entry }) => {
      const own = entryMessages(entry);
      return before(own) && !after(own);
    });
    store.addDroppedEntries(
      version,
      dropped.map((entry) => entry.seq),
    );
  }

  // Adopts or rejects a changed context.json. An adopted edit stands for the stack through the entry the
  // file showed; every later entry stays in the stack after it.
  function reconcile(trajectory: Trajectory, cause: string, contextWindow: number) {
    const last = written.get(trajectory.id);
    if (!last) return;
    let text = "";
    let error: string | undefined;
    try {
      text = readRegular(paths(trajectory).context);
    } catch (readError) {
      error = (readError as Error).message;
    }
    if (!error && text === last.text) return;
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
      recordDropped(trajectory, previous, id, candidate as Message[], last.through);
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
    const entries = store.entries(trajectory.id);
    const assistant = entries.findLastIndex(
      ({ entry }) => entry.type === "message" && entry.message.role === "assistant",
    );
    if (assistant < 0) throw new Error("A checkpoint requires a current assistant tool call.");
    const batch = entries.slice(assistant).flatMap(({ entry }) => entryMessages(entry));
    const summary: Message = {
      role: "user",
      content: `Context checkpoint (your own retained working memory; refer to the transcript for evidence):\n${JSON.stringify(options, null, 2)}`,
      timestamp: Date.now(),
    };
    const messages = options.reset ? [previous[0]!, summary, ...batch] : previous;
    const error = stackError(messages, contextWindow);
    if (error) throw new Error(`Checkpoint rejected: ${error}`);
    const id = store.transaction(() => {
      const id = store.addStackVersion({
        trajectory_id: trajectory.id,
        base_seq: through,
        messages,
        origin: "edit",
        note: `context_checkpoint ${JSON.stringify(options)}`,
      });
      recordDropped(trajectory, previous, id, messages, through);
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
    const id = store.transaction(() => {
      const id = store.addStackVersion({
        trajectory_id: trajectory.id,
        base_seq: through,
        messages,
        origin: "edit",
        note: `context_rewind ${JSON.stringify({ entry: cut.entry.id, seq: cut.seq })}`,
      });
      recordDropped(trajectory, previous, id, messages, through);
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
    recordDropped(trajectory, failed.messages, id, messages, failed.base_seq);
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
      const text = readRegular(paths(trajectory).model);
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
    publish,
    reconcile,
    rollback,
    checkpoint,
    rewind,
    writeModel,
    reconcileModel,
  };
}
