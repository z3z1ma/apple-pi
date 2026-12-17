import { fork, spawn } from "node:child_process";
import type { SQLInputValue } from "node:sqlite";
import { createReaderPool } from "./reader-pool.ts";
import type { openReports, ReportArgs, ReportName, ReportResult } from "./reports.ts";
import { isNative } from "./layout.ts";
import { openReader } from "./sql-reader.ts";

type Request =
  | { kind: "query"; sql: string; params: SQLInputValue[]; lossless: boolean }
  | { kind: "report"; name: ReportName; args: unknown[] };
type Result = ReturnType<ReturnType<typeof openReader>["query"]>;

function lane(name: ReportName, args: unknown[]) {
  if (["inferences", "scriptCalls", "commandTail", "entries"].includes(name))
    return Number(args[1]) > 0 ? "interactive" : "history";
  return ["commands", "timeline", "score", "mentions", "usage", "stackEdits", "compare"].includes(name)
    ? "history"
    : "interactive";
}

// One read at a time per child, so abort can stop even a nonterminating SQLite statement.
export function createReader(path: string, env: NodeJS.ProcessEnv) {
  const { request, metrics, close } = createReaderPool(() => {
    const options = { env, serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"] } as const;
    return isNative
      ? spawn(process.execPath, ["__reader", path], { ...options, stdio: [...options.stdio] })
      : fork(import.meta.filename, [path], { execArgv: [], ...options, stdio: [...options.stdio] });
  });

  function query(sql: string, params: SQLInputValue[], signal?: AbortSignal, lossless = false) {
    return request<Result>("sql", { kind: "query", sql, params, lossless } satisfies Request, signal);
  }

  function report<K extends ReportName>(name: K, signal: AbortSignal | undefined, ...args: ReportArgs<K>) {
    return request<ReportResult<K>>(lane(name, args), { kind: "report", name, args } satisfies Request, signal);
  }

  return { query, report, metrics, close };
}

/** @public Called by the generated native launcher in scripts/build-native.ts. */
export function runReader(path: string) {
  let reader: ReturnType<typeof openReader> | undefined;
  let reports: ReturnType<typeof openReports> | undefined;
  // The parent sends only one request at a time. SQL-only children never need the report graph.
  process.on("message", async (input: Request) => {
    try {
      const value =
        input.kind === "query"
          ? (reader ??= openReader(path)).query(input.sql, input.params, input.lossless)
          : (reports ??= (await import("./reports.ts")).openReports(path))(input.name, input.args);
      process.send!({ value });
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
