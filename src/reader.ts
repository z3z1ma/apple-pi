import { fork, spawn } from "node:child_process";
import type { SQLInputValue } from "node:sqlite";
import { createReaderPool } from "./reader-pool.ts";
import type { openReports, ReportArgs, ReportName, ReportResult } from "./reports.ts";
import { isNative } from "./layout.ts";
import { openPredicateReader, type Predicate } from "./select-sql.ts";
import { openReader } from "./sql-reader.ts";

type Request =
  | { kind: "predicate"; query: Predicate }
  | { kind: "query"; sql: string; params: SQLInputValue[] }
  | { kind: "report"; name: ReportName; args: unknown[] };
type Result = ReturnType<ReturnType<typeof openReader>["query"]>;

function lane(name: ReportName, args: unknown[]) {
  if (["inferences", "scriptCalls", "commandTail", "entries"].includes(name))
    return Number(args[1]) > 0 ? "interactive" : "history";
  return [
    "previewReferenceRules",
    "commands",
    "timeline",
    "score",
    "mentions",
    "usage",
    "stackEdits",
    "compare",
  ].includes(name)
    ? "history"
    : "interactive";
}

// One read at a time per child, so abort can stop even a nonterminating SQLite statement.
export function createReader(path: string, env: NodeJS.ProcessEnv) {
  function start() {
    const options = { env, serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"] } as const;
    return isNative
      ? spawn(process.execPath, ["__reader", path], { ...options, stdio: [...options.stdio] })
      : fork(import.meta.filename, [path], { execArgv: [], ...options, stdio: [...options.stdio] });
  }
  const { request, metrics, close } = createReaderPool(start);
  // SQLite's hard heap limit is process-wide. Never lend a capped child to an unrestricted reader.
  const predicates = createReaderPool(start, { maxWorkers: 2, queueMs: 5000, runMs: 2000 });
  function predicate(query: Predicate, signal: AbortSignal) {
    return predicates.request<ReturnType<ReturnType<typeof openPredicateReader>>>(
      "sql",
      { kind: "predicate", query } satisfies Request,
      signal,
    );
  }

  function query(sql: string, params: SQLInputValue[], signal?: AbortSignal) {
    return request<Result>("sql", { kind: "query", sql, params } satisfies Request, signal);
  }

  function report<K extends ReportName>(name: K, signal: AbortSignal | undefined, ...args: ReportArgs<K>) {
    return request<ReportResult<K>>(lane(name, args), { kind: "report", name, args } satisfies Request, signal);
  }

  return {
    query,
    predicate,
    report,
    metrics,
    close() {
      predicates.close();
      close();
    },
  };
}

/** @public Called by the generated native launcher in scripts/build-native.ts. */
export function runReader(path: string) {
  let predicate: ReturnType<typeof openPredicateReader> | undefined;
  let reader: ReturnType<typeof openReader> | undefined;
  let reports: ReturnType<typeof openReports> | undefined;
  // The parent sends only one request at a time. SQL-only children never need the report graph.
  process.on("message", async (input: Request) => {
    try {
      const value =
        input.kind === "predicate"
          ? (predicate ??= openPredicateReader(path))(input.query)
          : input.kind === "query"
            ? (reader ??= openReader(path)).query(input.sql, input.params)
            : (reports ??= (await import("./reports.ts")).openReports(path))(input.name, input.args);
      process.send!({ value });
    } catch (error) {
      const message = (error as Error).message;
      process.send!({ error: input.kind === "predicate" ? message.slice(0, 1024) : message });
    }
  });
}

if (import.meta.main && !isNative) {
  const path = process.argv[2];
  if (path === undefined) throw new Error("Missing reader database path.");
  runReader(path);
}
