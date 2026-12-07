import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { entryMessages, stackError } from "./stack.ts";
import type { StackVersion, Store, Trajectory } from "./store.ts";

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

// The file's text. A missing file, or anything but a regular file such as a link, is refused.
function readRegular(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${basename(file)} does not exist`);
  if (!stat.isFile()) throw new Error(`${basename(file)} is not a regular file`);
  return readFileSync(file, "utf8");
}

export const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
// The effort of a trajectory that chose none; a model without it uses the nearest level it supports.
export const DEFAULT_EFFORT: Effort = "medium";

// Keeps each trajectory's context.json, model.json and transcript.json in step with the database, adopts or
// rejects edits to context.json and model.json as host facts, and builds the stack each request sends.
export function createContexts({ store, root, defaultModel }: { store: Store; root: string; defaultModel: string }) {
  // What the host last wrote to each context.json, and the last entry that text covers.
  const written = new Map<string, { text: string; through: number }>();
  const writtenModels = new Map<string, string>();

  const paths = (trajectory: Trajectory) => ({
    context: join(root, trajectory.id, "context.json"),
    transcript: join(root, trajectory.id, "transcript.json"),
    model: join(root, trajectory.id, "model.json"),
  });

  const stackFrom = (version: StackVersion, trajectoryId: string, throughSeq?: number) => [
    ...version.messages,
    ...store.entries(trajectoryId, version.base_seq, throughSeq).flatMap(({ entry }) => entryMessages(entry)),
  ];

  function stackAt(trajectoryId: string, seq: number) {
    const [entry] = store.entries(trajectoryId, seq - 1, seq);
    return stackFrom(store.stackVersion(entry.stack_version_id), trajectoryId, seq);
  }

  function writeTranscript(trajectory: Trajectory) {
    const transcript = {
      trajectory,
      entries: store.entries(trajectory.id),
      stack_versions: store.stackVersions(trajectory.id),
    };
    replaceFile(paths(trajectory).transcript, JSON.stringify(transcript, null, 2));
  }

  // Writes the current stack to context.json and returns it with its version.
  function materialize(trajectory: Trajectory) {
    const version = store.latestStackVersion(trajectory.id);
    const stack = stackFrom(version, trajectory.id);
    const text = JSON.stringify(stack, null, 2);
    replaceFile(paths(trajectory).context, text);
    written.set(trajectory.id, { text, through: store.entries(trajectory.id).at(-1)?.seq ?? -1 });
    return { version, stack };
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
      store.addFact(trajectory.id, `Rejected the context.json edit ${cause}: ${error}. The stack stays at version ${store.latestStackVersion(trajectory.id).id}; context.json shows it again.`);
    } else {
      const id = store.addStackVersion({ trajectory_id: trajectory.id, base_seq: last.through, messages: candidate as any[], origin: "edit", note: cause });
      store.addFact(trajectory.id, `Adopted the context.json edit ${cause} as stack version ${id}. Events after it stay in the stack; context.json shows the result.`);
    }
    materialize(trajectory);
  }

  // After the provider failed on an unproven edit, continues from the last known-good stack plus every
  // event since the edit, and wakes the trajectory with the fact.
  function rollback(trajectory: Trajectory, failedVersionId: number, error: string) {
    const failed = store.stackVersion(failedVersionId);
    const good = store.knownGoodStackVersion(trajectory.id);
    if (failed.id !== store.latestStackVersion(trajectory.id).id || good.id === failed.id) return;
    const id = store.addStackVersion({
      trajectory_id: trajectory.id,
      base_seq: failed.base_seq,
      messages: stackFrom(good, trajectory.id, failed.base_seq),
      origin: "rollback",
      note: `provider rejected stack version ${failed.id}: ${error}`,
    });
    materialize(trajectory);
    const fact = `The provider rejected stack version ${failed.id} (${error}). The stack was rolled back to known-good version ${good.id} plus every later event, as stack version ${id}; context.json shows it.`;
    store.addFact(trajectory.id, fact, { wake: true });
  }

  // model.json holds the model and effort of the trajectory's next inferences.
  function writeModel(trajectory: Trajectory) {
    const stored = store.trajectory(trajectory.name)!;
    const text = JSON.stringify({ model: stored.model ?? defaultModel, effort: stored.effort });
    replaceFile(paths(trajectory).model, text);
    writtenModels.set(trajectory.id, text);
  }

  async function reconcileModel(trajectory: Trajectory, setModel: (name: string, choice: { model: string; effort?: Effort }) => Promise<void>) {
    try {
      const text = readRegular(paths(trajectory).model);
      if (text === writtenModels.get(trajectory.id)) return;
      const edit = JSON.parse(text);
      if (typeof edit?.model !== "string" || !(edit.effort === null || typeof edit.effort === "string"))
        throw new Error('model.json must hold {"model": "<provider/id>", "effort": <effort or null>}');
      await setModel(trajectory.name, { model: edit.model, effort: edit.effort ?? undefined });
      const chosen = store.trajectoryById(trajectory.id)!;
      store.addFact(trajectory.id, `Adopted the model.json edit: model ${chosen.model ?? defaultModel}, effort ${chosen.effort ?? DEFAULT_EFFORT} from the next inference.`);
    } catch (error) {
      writeModel(trajectory);
      store.addFact(trajectory.id, `Rejected the model.json edit: ${(error as Error).message.replace(/\.$/, "")}. Nothing changed; model.json shows the current model and effort again.`);
    }
  }

  return { paths, stackAt, writeTranscript, materialize, reconcile, rollback, writeModel, reconcileModel };
}
