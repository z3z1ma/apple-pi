import { fork, spawn, type ChildProcess } from "node:child_process";
import type { SQLInputValue } from "node:sqlite";
import { isNative } from "./layout.ts";
import { openReader } from "./store.ts";

type Result = ReturnType<ReturnType<typeof openReader>["query"]>;

// Read-only queries of the workspace database in child processes, each with its own read-only connection and one query
// at a time, so a query that never ends blocks no other query and not the host, and is killed when its signal aborts (a
// thread cannot stop SQLite mid-query). A child that finishes waits for the next query: starting a process or opening a
// connection per query costs far more than the query when several watches read at once.
export function createReader(path: string, env: NodeJS.ProcessEnv) {
  const idle: ChildProcess[] = [];
  const all = new Set<ChildProcess>();
  let closed = false;

  function started() {
    const options = { env, serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"] } as const;
    const child = isNative
      ? spawn(process.execPath, ["__reader", path], { ...options, stdio: [...options.stdio] })
      : fork(import.meta.filename, [path], { ...options, stdio: [...options.stdio] });
    all.add(child);
    child.unref();
    return child.on("exit", () => {
      all.delete(child);
      if (idle.includes(child)) idle.splice(idle.indexOf(child), 1);
    });
  }

  function query(sql: string, params: SQLInputValue[], signal?: AbortSignal, lossless = false) {
    return new Promise<Result>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("aborted"));
      if (closed) return reject(new Error("The host stopped."));
      const child = idle.pop() ?? started();
      // An idle child keeps no one waiting for it.
      child.channel?.ref?.();
      const settle = (then: () => void) => {
        child.off("message", answered).off("exit", exited);
        signal?.removeEventListener("abort", aborted);
        then();
      };
      const answered = (result: Result | { error: string }) =>
        settle(() => {
          child.channel?.unref?.();
          idle.push(child);
          if ("error" in result) reject(new Error(result.error));
          else resolve(result);
        });
      const exited = () => settle(() => reject(new Error("The host stopped.")));
      const aborted = () => settle(() => (child.kill("SIGKILL"), reject(new Error("aborted"))));
      child.on("message", answered).on("exit", exited);
      signal?.addEventListener("abort", aborted, { once: true });
      child.send({ sql, params, lossless });
    });
  }

  return { query, close: () => ((closed = true), all.forEach((child) => child.kill("SIGKILL"))) };
}

/** @public Called by the generated native launcher in scripts/build-native.ts. */
export function runReader(path: string) {
  const reader = openReader(path);
  process.on("message", ({ sql, params, lossless }: { sql: string; params: SQLInputValue[]; lossless?: boolean }) => {
    try {
      process.send!(reader.query(sql, params, lossless));
    } catch (error) {
      process.send!({ error: (error as Error).message });
    }
  });
}

if (import.meta.main && !isNative) {
  const path = process.argv[2];
  if (path === undefined) throw new Error("Missing reader database path.");
  runReader(path);
}
