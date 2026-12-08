// What a directory adds to the host by convention, for as long as its owner lives: views in instruments/, operations
// in operations/ and services in services/ of an agent's own directory, of a task directory or of the shared home,
// which the workspace owns, as it owns the tasks the human created. The finders keep the agents' and the shared files;
// this keeps the record of all of them (extension_files), runs an operation when it is called and keeps each service
// running.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import { truncateTail } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { createCommands } from "./bash.ts";
import { agentViews, homeFiles, homeViews, revisionOf, type HomeFile } from "./instruments/files.ts";
import { madeName } from "./instruments/catalog.ts";
import type { Caller, Operation } from "./operations.ts";
import { WORKSPACE, type ExtensionFile, type Store, type Trajectory } from "./store.ts";

const kinds = { instruments: "view", operations: "operation", services: "service" } as const;
const quoted = (path: string) => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);
const what = (file: ExtensionFile) => `The ${file.kind} ${file.path} at revision ${file.revision}`;
const stderrTail = (path: string) => truncateTail(readFileSync(path, "utf8")).content.trim();

// The author's own words for an operation: the first comment line after the shebang.
function descriptionOf(path: string) {
  try {
    const comment = readFileSync(path, "utf8")
      .split("\n")
      .slice(1)
      .find((line) => line.startsWith("#"));
    return comment?.replace(/^#\s?/, "").trim() ?? "";
  } catch {
    return "";
  }
}

export function createExtensions({
  store,
  hostId,
  finder,
  shared,
  commands,
  hostOperations,
  deliver,
  changed,
}: {
  store: Store;
  hostId: string;
  finder: ReturnType<typeof agentViews>;
  shared: ReturnType<typeof homeViews>;
  commands: ReturnType<typeof createCommands>;
  hostOperations: string[];
  deliver: (trajectory: Trajectory) => Promise<void>;
  changed: () => void;
}) {
  // The open tasks' files, read when a task or one of its folders changes, not at every change of the host.
  const taskFiles = new Map<number, HomeFile[]>();
  // Each service running on this host, by path, and the revision of each that ran to its end here or waits
  // for the human: it starts again only when its file changes.
  const running = new Map<string, { revision: string; controller: AbortController; ran: Promise<unknown> }>();
  const ended = new Map<string, string>();
  let serving = false;
  let closing = false;

  function scanTasks() {
    const open = new Set<number>();
    for (const task of store.tasks()) {
      if (task.status === "closed") continue;
      open.add(task.id);
      if (!taskFiles.has(task.id)) taskFiles.set(task.id, homeFiles(task.dir));
    }
    for (const id of taskFiles.keys()) if (!open.has(id)) taskFiles.delete(id);
  }

  // The files of agents that are not retired and of open tasks; a task whose creator is retired keeps only its views.
  function found() {
    const files: (HomeFile & { owner_id: string | null; task_id: number | null })[] = [];
    for (const file of finder.all())
      if (store.trajectoryById(file.trajectory)?.retired_at === null)
        files.push({ ...file, owner_id: file.trajectory, task_id: null });
    for (const file of shared.all()) files.push({ ...file, owner_id: WORKSPACE, task_id: null });
    // Tasks that share a directory share its files; each file belongs to the newest of them.
    const byPath = new Map<string, (typeof files)[number]>();
    for (const [id, list] of [...taskFiles].sort(([a], [b]) => a - b)) {
      if (!list.length) continue;
      const creator = store.task(id).created_by ?? WORKSPACE;
      const retired = store.trajectoryById(creator)!.retired_at !== null;
      for (const file of list)
        if (!retired || file.folder === "instruments")
          byPath.set(file.path, { ...file, owner_id: retired ? null : creator, task_id: id });
    }
    return [...files, ...byPath.values()];
  }

  // The author of a refused or failed file learns why, once per revision: the agent whose directory holds it, or the
  // participants of its task, as with a view's failure. The shared home has no author to tell.
  function tell(file: ExtensionFile, body: string) {
    const to =
      file.task_id !== null
        ? store.participants(file.task_id)
        : file.owner_id === WORKSPACE
          ? []
          : [store.trajectoryById(file.owner_id!)!];
    if (!to.length) return;
    const { id } = store.addFact(
      to.map((t) => t.id),
      body,
      { wake: true },
    );
    store.updateExtensionFile(file.id, { fact_id: id });
    for (const t of to) deliver(store.requireTrajectory(t.name)).catch(() => {});
  }

  function refusal(file: ExtensionFile, taken: Map<string, ExtensionFile>) {
    if (file.kind === "view") return null;
    if (file.kind === "service") return null;
    if (!madeName.test(file.name)) return `its name ${file.name} is not lower-case letters, digits and hyphens`;
    if (hostOperations.includes(file.name)) return `${file.name} is a host operation`;
    const holder = taken.get(file.name);
    if (holder) return `${holder.path} has the name ${file.name}`;
    taken.set(file.name, file);
    return null;
  }

  // Brings the record and the services in line with the files, their owners and tasks.
  function reconcile() {
    if (closing) return;
    let touched = false;
    const byPath = new Map(store.extensionFiles().map((file) => [file.path, file]));
    for (const file of found()) {
      const known = byPath.get(file.path);
      byPath.delete(file.path);
      const kind = kinds[file.folder];
      if (!known)
        store.addExtensionFile({
          kind,
          name: kind === "operation" ? basename(file.path, extname(file.path)) : basename(file.path),
          path: file.path,
          owner_id: file.owner_id,
          task_id: file.task_id,
          revision: file.revision,
        });
      else if (known.revision !== file.revision || known.owner_id !== file.owner_id)
        store.updateExtensionFile(known.id, {
          revision: file.revision,
          owner_id: file.owner_id,
          state: "live",
          note: null,
          fact_id: null,
        });
      else continue;
      touched = true;
    }
    for (const gone of byPath.values()) {
      store.removeExtensionFile(gone.id);
      touched = true;
    }
    const taken = new Map<string, ExtensionFile>();
    for (const file of store.extensionFiles()) {
      const refused = refusal(file, taken);
      if (refused && file.state !== "refused") {
        store.updateExtensionFile(file.id, { state: "refused", note: refused });
        touched = true;
      }
      if (!refused && file.state === "refused") {
        store.updateExtensionFile(file.id, { state: "live", note: null });
        touched = true;
      }
      if (refused && file.fact_id === null) tell(file, `${what(file)} is refused: ${refused}.`);
    }
    if (services() || touched) changed();
  }

  // Ends each service whose file changed or went away or whose owner is held or retired; starts each whose
  // owner can act and whose revision has not run to its end here. Nothing starts before the host serves HTTP.
  function services() {
    const files = store.extensionFiles().filter((file) => file.kind === "service" && file.state !== "refused");
    const wanted = new Map(files.map((file) => [file.path, file]));
    const resting = (file: ExtensionFile) => {
      const owner = store.trajectoryById(file.owner_id!)!;
      return owner.held === 1 || owner.retired_at !== null;
    };
    for (const [path, run] of running) {
      const file = wanted.get(path);
      if (!file || file.revision !== run.revision || resting(file))
        run.controller.abort("because its file or its owner changed");
    }
    let touched = false;
    for (const file of serving ? files : []) {
      if (running.has(file.path) || ended.get(file.path) === file.revision || resting(file)) continue;
      ended.delete(file.path);
      start(file);
      touched = true;
    }
    return touched;
  }

  function start(file: ExtensionFile) {
    // A watcher can observe a removal between reconciliation and process launch.
    // Do not turn a deliberately removed service into a misleading failure.
    if (!existsSync(file.path)) return;
    const owner = store.trajectoryById(file.owner_id!)!;
    const controller = new AbortController();
    const run = commands.script(
      owner,
      {
        callId: `file:${file.path}@${file.revision}`,
        command: quoted(file.path),
        cwd: dirname(dirname(file.path)),
        steer: owner.id !== WORKSPACE,
      },
      controller.signal,
    );
    store.updateExtensionFile(file.id, { state: "running", note: null, command_id: run.id });
    const ran = run.ran.then(({ end }) => {
      running.delete(file.path);
      if (closing) return;
      const now = store.extensionFiles().find((f) => f.path === file.path && f.revision === file.revision);
      if (end.state === "cancelled" && !controller.signal.aborted && !store.trajectoryById(file.owner_id!)!.held) {
        // The human cancelled its command: it waits until the human starts it.
        ended.set(file.path, file.revision);
        if (now) store.updateExtensionFile(now.id, { state: "waiting" });
      } else if (end.state === "cancelled") {
        if (now) store.updateExtensionFile(now.id, { state: "stopped" });
      } else {
        ended.set(file.path, file.revision);
        const failure =
          end.state === "exited"
            ? end.exitCode === 0
              ? null
              : `exited with code ${end.exitCode}`
            : end.state === "failed"
              ? end.error
              : end.state;
        if (now) store.updateExtensionFile(now.id, { state: failure ? "failed" : "exited", note: failure });
        const tail = stderrTail(run.stderr);
        if (now && failure && now.fact_id === null && existsSync(file.path))
          tell(
            now,
            `${what(now)} failed: ${failure}${tail ? `: ${tail}` : ""}. It starts again when the file changes or the host starts.`,
          );
      }
      reconcile();
      changed();
    });
    running.set(file.path, { revision: file.revision, controller, ran });
  }

  // An operation an agent made, run as its owner in the directory that holds operations/, the call's parameters as JSON
  // on stdin and the caller in APPLE_PI_CALLER. Its stdout is the result; a last line "Recorded <reference>." names the
  // record it made.
  function operation(name: string): Operation | undefined {
    const file = store.extensionFiles().find((f) => f.kind === "operation" && f.state === "live" && f.name === name);
    if (!file) return undefined;
    return {
      name,
      description: descriptionOf(file.path),
      parameters: Type.Object({}),
      run: async (caller: Caller, params: unknown, signal = new AbortController().signal) => {
        const owner = store.trajectoryById(file.owner_id!)!;
        if (owner.held) throw new Error(`${owner.name} is stopped, so its operation ${name} is refused; nothing ran.`);
        const revision = revisionOf(readFileSync(file.path));
        const env = { APPLE_PI_CALLER: caller.trajectory?.name ?? "human" };
        const run = commands.script(
          owner,
          {
            callId: `file:${file.path}@${revision}`,
            command: quoted(file.path),
            cwd: dirname(dirname(file.path)),
            input: JSON.stringify(params),
            env,
            steer: false,
          },
          signal,
        );
        store.setScriptCallCommand(caller.position().callId!, run.id);
        const { end } = await run.ran;
        if (end.state === "exited" && end.exitCode === 0) {
          const text = readFileSync(run.stdout, "utf8").replace(/\n$/, "");
          return { text, ref: /(?:^|\n)Recorded (\S+)\.$/.exec(text)?.[1] };
        }
        const failure =
          end.state === "exited"
            ? `exited with code ${end.exitCode}`
            : end.state === "failed"
              ? end.error
              : `was ${end.state.replace("_", " ")}`;
        const tail = stderrTail(run.stderr);
        throw new Error(`${name} ${failure}${tail ? `: ${tail}` : ""}`);
      },
    } as unknown as Operation;
  }

  // Every file with its owner's name; a live one whose owner is held is stopped.
  function list() {
    return store.extensionFiles().map((file) => {
      const owner = file.owner_id ? store.trajectoryById(file.owner_id)! : null;
      return {
        id: file.id,
        kind: file.kind,
        name: file.name,
        path: file.path,
        owner: owner?.name ?? null,
        task: file.task_id,
        revision: file.revision,
        state: owner?.held && file.kind !== "view" && ["live", "running"].includes(file.state) ? "stopped" : file.state,
      };
    });
  }
  const operations = () => list().filter((file) => file.kind === "operation" && file.state !== "refused");

  // What the operations list says of the operations agents made: how many there are, or those whose name or description has the word.
  function help(word: string) {
    const all = operations();
    if (!word)
      return `\n${all.length} operation${all.length === 1 ? " was" : "s were"} made by agents; GET /api/ops?q=<word> lists the operations whose name or description has the word.`;
    const lower = word.toLowerCase();
    const matched = all
      .map((file) => ({ ...file, description: descriptionOf(file.path) }))
      .filter((file) => `${file.name}\n${file.description}`.toLowerCase().includes(lower));
    if (!matched.length) return `No operation made by agents has ${word} in its name or description.`;
    return matched
      .map(
        (file) =>
          `${file.name} (by ${file.owner}${file.task === null ? "" : `, task ${file.task}`}${file.state === "stopped" ? ", stopped" : ""})\n  ${file.description}`,
      )
      .join("\n");
  }

  // Ends the workspace's services; they wait for the human.
  async function pause() {
    const files = store
      .extensionFiles()
      .filter((file) => file.kind === "service" && file.owner_id === WORKSPACE && file.state !== "refused");
    for (const file of files) ended.set(file.path, file.revision);
    const runs = files.flatMap((file) => running.get(file.path) ?? []);
    runs.forEach((run) => run.controller.abort("because the human stopped all work"));
    await Promise.allSettled(runs.map((run) => run.ran));
    for (const file of files) store.updateExtensionFile(file.id, { state: "waiting" });
    changed();
  }

  // The human's answer to services waiting after a crash, a restore, a Stop of all work or a revision this workspace never ran: start them, or leave them until their
  // files change or the host starts again.
  function answer(start: boolean) {
    const waiting = store.extensionFiles().filter((file) => file.kind === "service" && file.state === "waiting");
    if (!waiting.length) throw new Error("No service waits; nothing changed.");
    for (const file of waiting) {
      if (start) ended.delete(file.path);
      else store.updateExtensionFile(file.id, { state: "left" });
    }
    reconcile();
    changed();
    return { text: `${start ? "Started" : "Left"} ${waiting.length} service${waiting.length === 1 ? "" : "s"}.` };
  }

  // At start, a service waits for the human after a crash or a restore, and so does one of the workspace whose
  // revision never ran here, such as one that came with a checkout.
  scanTasks();
  reconcile();
  const unsafe = ["crash", "checkpoint"].includes(store.previousStop(hostId) ?? "");
  for (const file of store.extensionFiles())
    if (
      file.kind === "service" &&
      file.state !== "refused" &&
      (unsafe || (file.owner_id === WORKSPACE && !store.ran(`file:${file.path}@${file.revision}`)))
    ) {
      ended.set(file.path, file.revision);
      store.updateExtensionFile(file.id, { state: "waiting" });
    }

  return {
    reconcile,
    taskChanged: (id: number) => (taskFiles.delete(id), scanTasks(), reconcile()),
    tasksChanged: () => (scanTasks(), reconcile()),
    serve: () => ((serving = true), reconcile()),
    operation,
    names: () => operations().map((file) => file.name),
    list,
    help,
    answer,
    pause,
    async close() {
      closing = true;
      const runs = [...running.values()];
      runs.forEach((run) => run.controller.abort("because the host stopped"));
      await Promise.allSettled(runs.map((run) => run.ran));
    },
  };
}
