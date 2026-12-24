// What a directory adds to the host by convention, for as long as its owner lives: views in instruments/, operations
// in operations/ and services in services/ of an agent's own directory, of a task directory or of the shared home,
// which the workspace owns, as it owns the tasks the human created. The finders keep the agents' and the shared files;
// this keeps the record of all of them (extension_files), runs an operation when it is called and keeps each service
// running.
import { basename, extname } from "node:path";
import type { createCommands } from "./bash.ts";
import { agentViews, homeFiles, homeViews, type HomeFile } from "./instruments/files.ts";
import { madeName } from "./instruments/catalog.ts";
import { what, descriptionOf, scriptOperation } from "./extension-script.ts";
import { createServices } from "./extension-services.ts";
import { WORKSPACE, type ExtensionFile, type Store, type Trajectory } from "./store.ts";

const kinds = { instruments: "view", operations: "operation", services: "service" } as const;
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
  // Only tasks contributing files belong on the host-change path. The task creator is fixed;
  // retirement and holds are read live. Sort at discovery, not on every burst of host changes.
  type Contributor = { id: number; creator: string; files: HomeFile[] };
  const taskFiles = new Map<number, Contributor>();
  let contributors: Contributor[] = [];
  let closing = false;

  function scanTasks(id?: number) {
    for (const task of id === undefined ? store.tasks() : [store.task(id)]) {
      const files = task.status === "closed" ? [] : homeFiles(task.dir, taskFiles.get(task.id)?.files);
      if (files.length) taskFiles.set(task.id, { id: task.id, creator: task.created_by ?? WORKSPACE, files });
      else taskFiles.delete(task.id);
    }
    contributors = [...taskFiles.values()].sort((a, b) => a.id - b.id);
  }

  // The files of agents that are not retired and of open tasks; a task whose creator is retired keeps only its views.
  type OwnedFile = HomeFile & { owner_id: string | null; task_id: number | null };

  function owners(ids: Set<string>) {
    const rows = ids.size ? store.extensionOwners([...ids]) : [];
    return new Map(rows.map((owner) => [owner.id, owner]));
  }

  function found() {
    const agents = finder.all();
    const ids = new Set(agents.map((file) => file.trajectory));
    for (const { creator } of contributors) ids.add(creator);
    const current = owners(ids);
    const files: OwnedFile[] = [];
    for (const file of agents)
      if (current.get(file.trajectory)?.retired_at === null)
        files.push({ ...file, owner_id: file.trajectory, task_id: null });
    for (const file of shared.all()) files.push({ ...file, owner_id: WORKSPACE, task_id: null });
    return [...files, ...taskOwnedFiles(current)];
  }

  function taskOwnedFiles(current: ReturnType<typeof owners>) {
    // Tasks that share a directory share its files; each file belongs to the newest of them.
    const byPath = new Map<string, OwnedFile>();
    for (const { id, creator, files } of contributors) {
      const retired = current.get(creator)!.retired_at !== null;
      for (const file of files)
        if (!retired || file.folder === "instruments")
          byPath.set(file.path, { ...file, owner_id: retired ? null : creator, task_id: id });
    }
    return byPath.values();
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

  function syncFiles(catalog: ExtensionFile[]) {
    let touched = false;
    const byPath = new Map(catalog.map((file) => [file.path, file]));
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
    return touched;
  }

  function syncRefusals(catalog: ExtensionFile[]) {
    let touched = false;
    const taken = new Map<string, ExtensionFile>();
    for (const file of catalog) {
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
    return touched;
  }

  // Brings the record and the services in line with the files, their owners and tasks.
  function reconcile() {
    if (closing) return;
    let catalog = store.extensionFiles();
    const filesChanged = syncFiles(catalog);
    if (filesChanged) catalog = store.extensionFiles();
    const refusalsChanged = syncRefusals(catalog);
    if (services.reconcile(refusalsChanged ? store.extensionFiles() : catalog) || filesChanged || refusalsChanged)
      changed();
  }

  function operation(name: string, revision?: string, remote?: string) {
    const file = store.extensionFiles().find((f) => f.kind === "operation" && f.state === "live" && f.name === name);
    return file && scriptOperation(store, commands, file, revision, remote);
  }

  // Every file with its owner's name; a live one whose owner is held is stopped.
  function list() {
    const files = store.extensionFiles();
    const ids = new Set<string>();
    for (const file of files) if (file.owner_id) ids.add(file.owner_id);
    const current = owners(ids);
    return files.map((file) => {
      const owner = file.owner_id ? current.get(file.owner_id) : null;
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

  function describe(word: string) {
    const lower = word.toLowerCase();
    return operations()
      .map(({ name, owner, task, revision, state, path }) => ({
        name,
        owner,
        task,
        revision,
        state,
        description: descriptionOf(path) ?? "",
        parameters: {},
      }))
      .filter((file) => `${file.name}\n${file.description}`.toLowerCase().includes(lower));
  }

  function help(word: string) {
    const all = operations();
    if (!word)
      return `\n${all.length} operation${all.length === 1 ? " was" : "s were"} made by agents; GET /api/ops?q=<word> lists the operations whose name or description has the word.`;
    const matched = describe(word);
    if (!matched.length) return `No operation made by agents has ${word} in its name or description.`;
    return matched
      .map(
        (file) =>
          `${file.name} (by ${file.owner}${file.task === null ? "" : `, task ${file.task}`}${file.state === "stopped" ? ", stopped" : ""})\n  ${file.description}`,
      )
      .join("\n");
  }

  // At start, a service waits for the human after a crash or a restore, and so does one of the workspace whose
  // revision never ran here, such as one that came with a checkout.
  const services = createServices({ store, commands, tell, reconcile, changed });
  scanTasks();
  reconcile();
  services.initialize(hostId);

  return {
    reconcile,
    taskChanged: (id: number) => (scanTasks(id), reconcile()),
    tasksChanged: (id?: number) => (scanTasks(id), reconcile()),
    serve: () => {
      services.serve();
      reconcile();
    },
    describe,
    operation,
    names: () => operations().map((file) => file.name),
    list,
    help,
    answer: services.answer,
    pause: services.pause,
    async close() {
      closing = true;
      await services.close();
    },
  };
}
