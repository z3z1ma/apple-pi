import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { entryMessages, stackError } from "./stack.ts";
import type { StackVersion, Store, Trajectory } from "./store.ts";

// Keeps each trajectory's context.json and transcript.json in step with the database, adopts or rejects
// edits to context.json, and builds the stack each request sends.
export function createContexts({ store, root, contextWindow }: { store: Store; root: string; contextWindow: number }) {
  // What the host last wrote to each context.json, and the last entry that text covers.
  const written = new Map<string, { text: string; through: number }>();
  const facts = new Map<string, string[]>();

  const paths = (trajectory: Trajectory) => ({
    context: join(root, trajectory.id, "context.json"),
    transcript: join(root, trajectory.id, "transcript.json"),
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
    const file = paths(trajectory).transcript;
    mkdirSync(join(file, ".."), { recursive: true });
    const transcript = {
      trajectory,
      entries: store.entries(trajectory.id),
      stack_versions: store.stackVersions(trajectory.id),
    };
    writeFileSync(file, JSON.stringify(transcript, null, 2));
  }

  // Writes the current stack to context.json and returns it with its version.
  function materialize(trajectory: Trajectory) {
    const version = store.latestStackVersion(trajectory.id);
    const stack = stackFrom(version, trajectory.id);
    const text = JSON.stringify(stack, null, 2);
    const file = paths(trajectory).context;
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
    written.set(trajectory.id, { text, through: store.entries(trajectory.id).at(-1)?.seq ?? -1 });
    return { version, stack };
  }

  const note = (trajectory: Trajectory, fact: string) => facts.set(trajectory.id, [...(facts.get(trajectory.id) ?? []), fact]);

  // Adopts or rejects a changed context.json. An adopted edit stands for the stack through the entry the
  // file showed; every later entry stays in the stack after it.
  function reconcile(trajectory: Trajectory, cause: string) {
    const last = written.get(trajectory.id);
    if (!last) return;
    let text = "";
    try {
      text = readFileSync(paths(trajectory).context, "utf8");
    } catch {}
    if (text === last.text) return;
    let error: string | undefined;
    let candidate: unknown;
    try {
      candidate = JSON.parse(text);
    } catch (parseError) {
      error = `context.json is not valid JSON (${(parseError as Error).message})`;
    }
    const tail = store.entries(trajectory.id, last.through).flatMap(({ entry }) => entryMessages(entry));
    error ??= stackError(Array.isArray(candidate) ? [...candidate, ...tail] : candidate, contextWindow);
    if (error) {
      note(trajectory, `Rejected the context.json edit ${cause}: ${error}. The stack stays at version ${store.latestStackVersion(trajectory.id).id}; context.json shows it again.`);
    } else {
      const id = store.addStackVersion({ trajectory_id: trajectory.id, base_seq: last.through, messages: candidate as any[], origin: "edit", note: cause });
      note(trajectory, `Adopted the context.json edit ${cause} as stack version ${id}. Events after it stay in the stack; context.json shows the result.`);
    }
    materialize(trajectory);
  }

  // After the provider failed on an unproven edit, continues from the last known-good stack plus every
  // event since the edit. Returns the fact to tell the agent, or nothing when there was no such edit.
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
    return `The provider rejected stack version ${failed.id} (${error}). The stack was rolled back to known-good version ${good.id} plus every later event, as stack version ${id}; context.json shows it.`;
  }

  function takeFacts(trajectory: Trajectory) {
    const taken = facts.get(trajectory.id) ?? [];
    facts.delete(trajectory.id);
    return taken.join("\n");
  }

  return { paths, stackAt, writeTranscript, materialize, reconcile, rollback, takeFacts };
}
