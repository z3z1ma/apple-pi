// Service process lifetime and restart policy. The extension catalog owns file discovery and invokes
// reconcile when files or their owners change; this module owns the in-memory run history.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { createCommands } from "./bash.ts";
import { revisionOf } from "./instruments/files.ts";
import { what, stderrTail } from "./extension-script.ts";
import { quoteShellArgument } from "./core/shell-quote.ts";
import type { RunEnd } from "./shell.ts";
import { WORKSPACE, type ExtensionFile, type Store } from "./store.ts";

function serviceFailure(end: RunEnd) {
  if (end.state === "exited") return end.exitCode === 0 ? null : `exited with code ${end.exitCode}`;
  return end.state === "failed" ? end.error : end.state;
}

export function createServices({
  store,
  commands,
  tell,
  reconcile,
  changed,
}: {
  store: Store;
  commands: ReturnType<typeof createCommands>;
  tell: (file: ExtensionFile, body: string) => void;
  reconcile: () => void;
  changed: () => void;
}) {
  // Each service running on this host, by path, and the revision of each that ran to its end here or waits
  // for the human: it starts again only when its file changes.
  const running = new Map<string, { revision: string; controller: AbortController; ran: Promise<unknown> }>();
  const ended = new Map<string, string>();
  let serving = false;

  let closing = false;

  const resting = (file: ExtensionFile) => {
    const owner = store.trajectoryById(file.owner_id!)!;
    return owner.held === 1 || owner.retired_at !== null;
  };
  const shouldStart = (file: ExtensionFile) =>
    !running.has(file.path) && ended.get(file.path) !== file.revision && !resting(file);

  // Ends each service whose file changed or went away or whose owner is held or retired; starts each whose
  // owner can act and whose revision has not run to its end here. Nothing starts before the host serves HTTP.
  function sync(catalog: ExtensionFile[]) {
    const files = catalog.filter((file) => file.kind === "service" && file.state !== "refused");
    const wanted = new Map(files.map((file) => [file.path, file]));
    for (const [path, run] of running) {
      const file = wanted.get(path);
      if (!file || file.revision !== run.revision || resting(file))
        run.controller.abort("because its file or its owner changed");
    }
    let touched = false;
    for (const file of serving ? files : []) {
      if (!shouldStart(file)) continue;
      ended.delete(file.path);
      if (start(file)) touched = true;
    }
    return touched;
  }

  function start(file: ExtensionFile) {
    // Discovery may retain metadata while its file cannot be read. Start only a revision we can still observe.
    try {
      const info = statSync(file.path);
      if (!info.isFile() || !(info.mode & 0o111) || revisionOf(readFileSync(file.path)) !== file.revision) return false;
    } catch {
      return false;
    }
    const owner = store.trajectoryById(file.owner_id!)!;
    const controller = new AbortController();
    const run = commands.script(
      owner,
      {
        callId: `file:${file.path}@${file.revision}`,
        command: quoteShellArgument(file.path),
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
      if (end.state === "cancelled") cancelledService(file, now, controller);
      else finishedService(file, now, end, run.stderr);
      reconcile();
      changed();
    });
    running.set(file.path, { revision: file.revision, controller, ran });
    return true;
  }

  function cancelledService(file: ExtensionFile, now: ExtensionFile | undefined, controller: AbortController) {
    if (!controller.signal.aborted && !store.trajectoryById(file.owner_id!)!.held) {
      // The human cancelled its command: it waits until the human starts it.
      ended.set(file.path, file.revision);
      if (now) store.updateExtensionFile(now.id, { state: "waiting" });
    } else {
      if (now) store.updateExtensionFile(now.id, { state: "stopped" });
    }
  }

  function finishedService(file: ExtensionFile, now: ExtensionFile | undefined, end: RunEnd, stderr: string) {
    ended.set(file.path, file.revision);
    const failure = serviceFailure(end);
    if (now) store.updateExtensionFile(now.id, { state: failure ? "failed" : "exited", note: failure });
    if (now && failure && now.fact_id === null && existsSync(file.path)) {
      const tail = stderrTail(stderr);
      tell(
        now,
        `${what(now)} failed: ${failure}${tail ? `: ${tail}` : ""}. It starts again when the file changes or the host starts.`,
      );
    }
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

  // The human's answer to services waiting after a crash, a Stop of all work or a revision this workspace never ran: start them, or leave them until their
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

  // Wait for the human after a crash or previously unrun workspace service revision.
  function initialize(hostId: string) {
    // Older installations may also record a non-deliberate stop during a workspace move.
    const previous = store.previousStop(hostId);
    const unsafe = previous != null && previous !== "deliberate";
    for (const file of store.extensionFiles())
      if (
        file.kind === "service" &&
        file.state !== "refused" &&
        (unsafe || (file.owner_id === WORKSPACE && !store.ran(`file:${file.path}@${file.revision}`)))
      ) {
        ended.set(file.path, file.revision);
        store.updateExtensionFile(file.id, { state: "waiting" });
      }
  }

  return {
    initialize,
    reconcile: sync,
    serve: () => {
      serving = true;
    },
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
