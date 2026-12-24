import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DEFAULT_MAX_BYTES, truncateTail } from "@earendil-works/pi-coding-agent";
import { dirname, extname, join } from "node:path";
import { Type } from "typebox";
import type { ExtensionFile, Store } from "./store.ts";
import type { createCommands } from "./bash.ts";
import type { Caller, Result } from "./operations.ts";
import { revisionOf } from "./instruments/files.ts";
import type { RunEnd } from "./shell.ts";
import { quoteShellArgument } from "./core/shell-quote.ts";

export const what = (file: ExtensionFile) => `The ${file.kind} ${file.path} at revision ${file.revision}`;
// A long-running service can leave gigabytes of diagnostics. Read past the
// display limit by a UTF-8 character and a final newline so truncateTail still
// sees an over-budget first line even when the read starts inside a character.
export function stderrTail(path: string) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const bytes = Buffer.alloc(Math.min(size, DEFAULT_MAX_BYTES + 5));
    let read = 0;
    while (read < bytes.length) {
      const n = readSync(fd, bytes, read, bytes.length - read, size - bytes.length + read);
      if (!n) break;
      read += n;
    }
    return truncateTail(bytes.toString("utf8", 0, read)).content.trim();
  } finally {
    closeSync(fd);
  }
}

// The author's own words for an operation: the first comment line after the shebang.
export function descriptionOf(path: string, revision?: string) {
  try {
    const source = readFileSync(path);
    if (revision && revisionOf(source) !== revision) return undefined;
    const comment = source
      .toString("utf8")
      .split("\n")
      .slice(1)
      .find((line) => line.startsWith("#"));
    return comment?.replace(/^#\s?/, "").trim() ?? "";
  } catch {
    return revision ? undefined : "";
  }
}

function operationFailure(end: RunEnd) {
  if (end.state === "exited") return `exited with code ${end.exitCode}`;
  return end.state === "failed" ? end.error : `was ${end.state.replace("_", " ")}`;
}

// An operation an agent made, run as its owner in the directory that holds operations/, the call's parameters as JSON
// on stdin and the caller in APPLE_PI_CALLER. Its stdout is the result; a last line "Recorded <reference>." names the
// record it made.
export function scriptOperation(
  store: Store,
  commands: ReturnType<typeof createCommands>,
  file: ExtensionFile,
  pinned?: string,
  remote?: string,
) {
  const name = file.name;
  return {
    name,
    description: descriptionOf(file.path) ?? "",
    parameters: Type.Object({}),
    run: async (caller: Caller, params: unknown, signal = new AbortController().signal) => {
      const owner = store.trajectoryById(file.owner_id!)!;
      if (owner.held) throw new Error(`${owner.name} is stopped, so its operation ${name} is refused; nothing ran.`);
      signal.throwIfAborted();
      const bytes = readFileSync(file.path);
      const revision = revisionOf(bytes);
      const source = pinned === undefined ? file.path : snapshot(file.path, bytes, pinned, revision);
      try {
        const run = commands.script(
          owner,
          {
            callId: `file:${file.path}@${revision}`,
            command: quoteShellArgument(source),
            cwd: dirname(dirname(file.path)),
            input: JSON.stringify(params),
            env: { APPLE_PI_CALLER: remote ?? caller.trajectory?.name ?? "human" },
            steer: false,
          },
          signal,
        );
        store.setScriptCallCommand(caller.position().callId!, run.id);
        const { end } = await run.ran;
        const result = scriptResult(name, run, end, !!remote);
        return caller.fullResult ? { ...result, name, revision } : result;
      } finally {
        if (source !== file.path) rmSync(source, { force: true });
      }
    },
  };
}

// A command may queue before Bash starts. Never hash one revision but then
// execute a replacement at the same path. Keep relative imports working.
function snapshot(path: string, bytes: Buffer, pinned: string, revision: string) {
  if (pinned !== revision || !(statSync(path).mode & 0o111)) throw new Error("Operation revision unavailable.");
  const copy = join(dirname(path), `.apple-pi-${randomUUID()}${extname(path)}`);
  writeFileSync(copy, bytes, { flag: "wx", mode: 0o700 });
  return copy;
}

function scriptResult(name: string, run: { stdout: string; stderr: string }, end: RunEnd, remote: boolean): Result {
  if (remote && statSync(run.stdout).size > 1024 * 1024) throw new Error("Operation result too large.");
  if (end.state === "exited" && end.exitCode === 0) {
    const text = readFileSync(run.stdout, "utf8").replace(/\n$/, "");
    const ref = /(?:^|\n)Recorded (\S+)\.$/.exec(text)?.[1];
    return ref ? { text, ref } : { text };
  }
  const failure = operationFailure(end);
  const tail = remote ? "" : stderrTail(run.stderr);
  throw new Error(`${name} ${failure}${tail ? `: ${tail}` : ""}`);
}
