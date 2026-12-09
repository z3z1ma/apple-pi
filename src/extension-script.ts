import { readFileSync } from "node:fs";
import { truncateTail } from "@earendil-works/pi-coding-agent";
import { dirname } from "node:path";
import { Type } from "typebox";
import type { ExtensionFile, Store } from "./store.ts";
import type { createCommands } from "./bash.ts";
import type { Caller, Operation } from "./operations.ts";
import { revisionOf } from "./instruments/files.ts";
import type { RunEnd } from "./shell.ts";

export const quoted = (path: string) => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);
export const what = (file: ExtensionFile) => `The ${file.kind} ${file.path} at revision ${file.revision}`;
export const stderrTail = (path: string) => truncateTail(readFileSync(path, "utf8")).content.trim();

// The author's own words for an operation: the first comment line after the shebang.
export function descriptionOf(path: string) {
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
): Operation {
  const name = file.name;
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
      const failure = operationFailure(end);
      const tail = stderrTail(run.stderr);
      throw new Error(`${name} ${failure}${tail ? `: ${tail}` : ""}`);
    },
  } as unknown as Operation;
}
