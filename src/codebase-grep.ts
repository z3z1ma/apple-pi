import { spawn } from "node:child_process";
import { accessSync, constants, lstatSync, realpathSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { MAX_CODEBASE_FILE_BYTES } from "./codebase-files.ts";
import type { CodebaseGrep, CodebaseGrepMatch } from "./core/codebase.ts";
import { refuse } from "./server-http.ts";

const TIME_MS = 4000;
const MAX_FILES = 20_000;
const MAX_PATTERN_BYTES = 2048;
const MAX_MATCHES = 200;
const MAX_RANGES = 128;
const MAX_OUTPUT = 6 * 1024 * 1024;
const MAX_STDERR = 4096;
const GLOB_BATCH_BYTES = 48 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const globLiteral = (path: string) => path.replaceAll(/[[\]{}*?\\]/g, "\\$&");
const folded = (path: string) => path.normalize("NFC").toLowerCase();
const within = (root: string, path: string) =>
  path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

function ripgrep() {
  const agentBin = join(getAgentDir(), "bin");
  const binDirs = [agentBin, ...(process.env.PATH ?? "").split(delimiter)];
  for (const dir of binDirs) {
    // Never run a workspace binary because PATH contains an empty or relative entry.
    if (!isAbsolute(dir)) continue;
    const executable = join(dir, process.platform === "win32" ? "rg.exe" : "rg");
    try {
      accessSync(executable, constants.X_OK);
      return executable;
    } catch {
      // No downloads and no subprocess probes; try the next installed location.
    }
  }
  return refuse(503, "Search in Files requires ripgrep. Install rg and make it available on the host's PATH.");
}

function exclusions(root: string, state: string) {
  const globs = ["!.git", "!.apple-pi", "!node_modules", "!.apple-pi-save-*"];
  const path = relative(root, state).split(sep).join("/");
  if (path && path !== ".." && !path.startsWith("../") && !isAbsolute(path)) {
    for (const form of new Set([path, path.normalize("NFC"), path.normalize("NFD")])) {
      const glob = `!/${globLiteral(form)}`;
      globs.push(glob, `${glob}/**`);
    }
  }
  return globs.flatMap((glob) => ["--iglob", glob]);
}

const scopeArgs = [
  "--no-config",
  "--no-follow",
  "--hidden",
  "--no-require-git",
  "--sort=path",
  `--max-filesize=${MAX_CODEBASE_FILE_BYTES}`,
];

type SearchRun = {
  executable: string;
  root: string;
  signal: AbortSignal;
  remainingBytes: number;
};

// Both stages share one output/deadline budget. Frame bytes before UTF-8 decoding (including
// paths containing newlines or delimiters split across chunks), and kill the child on any limit.
function runRg(run: SearchRun, args: string[], separator: number, onRecord: (record: Buffer) => boolean) {
  if (run.signal.aborted || run.remainingBytes <= 0) return Promise.resolve(false);
  return new Promise<boolean>((resolve, reject) => {
    const child = spawn(run.executable, args, { cwd: run.root, stdio: ["ignore", "pipe", "pipe"], shell: false });
    let stopped = false;
    const stop = () => {
      stopped = true;
      child.kill("SIGKILL");
    };
    run.signal.addEventListener("abort", stop, { once: true });
    const stderr: Buffer[] = [];
    let stderrLength = 0;
    child.stderr.on("data", (chunk: Buffer) => {
      if (stopped) return;
      const kept = chunk.subarray(0, Math.min(MAX_STDERR - stderrLength, run.remainingBytes));
      if (kept.length) stderr.push(kept);
      stderrLength += kept.length;
      run.remainingBytes -= chunk.length;
      if (run.remainingBytes < 0) stop();
    });
    let pending: Buffer[] = [];
    const consume = (chunk: Buffer) => {
      let start = 0;
      for (let end = chunk.indexOf(separator); end >= 0; end = chunk.indexOf(separator, start)) {
        const last = chunk.subarray(start, end);
        const record = pending.length ? Buffer.concat([...pending, last]) : last;
        pending = [];
        if (!onRecord(record)) return stop();
        start = end + 1;
      }
      if (start < chunk.length) pending.push(chunk.subarray(start));
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (stopped) return;
      const kept = chunk.subarray(0, run.remainingBytes);
      run.remainingBytes -= kept.length;
      try {
        consume(kept);
        if (kept.length < chunk.length) stop();
      } catch (error) {
        stop();
        reject(error);
      }
    });
    child.once("error", (error) =>
      reject(Object.assign(new Error(`Could not start ripgrep: ${error.message}`), { status: 503 })),
    );
    child.once("close", (code) => {
      run.signal.removeEventListener("abort", stop);
      if (stopped) return resolve(false);
      if (code === 0 || code === 1) return resolve(true); // 1 means there were no matches/files.
      const message = Buffer.concat(stderr).toString("utf8").trim();
      reject(Object.assign(new Error(message || "ripgrep did not finish the search."), { status: 400 }));
    });
  });
}

function listedPath(record: Buffer, root: string, state: string) {
  let path: string;
  try {
    path = decoder.decode(record).split(sep).join("/").replace(/^\.\//, "");
  } catch {
    return; // Unrepresentable UTF-8 paths cannot be opened in the workspace editor.
  }
  if (
    path.length > 4096 ||
    path.includes("\\") ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    return;
  const absolute = folded(join(root, path));
  if (within(state, absolute)) return;
  return path;
}

function* pathGlobs(paths: string[]) {
  let args: string[] = [];
  let bytes = 0;
  // Use literal, root-anchored positive globs over the listed files, not explicit file operands:
  // ripgrep follows explicit symlink operands and exempts explicit files from some walk filters.
  for (const path of paths) {
    const arg = `--glob=/${globLiteral(path)}`;
    const size = Buffer.byteLength(arg) + 9; // argv string terminator and pointer
    if (bytes + size > GLOB_BATCH_BYTES) {
      yield args;
      args = [];
      bytes = 0;
    }
    args.push(arg);
    bytes += size;
  }
  // Also invoke rg with no allowed files for regex validation when the listing is empty.
  yield args.length ? args : ["--glob=!*"];
}

type RgEvent =
  | { type: "begin" | "summary" }
  | { type: "end"; data: { binary_offset: number | null } }
  | {
      type: "match";
      data: {
        path: { text?: string };
        lines: { text?: string };
        line_number: number;
        submatches: { start: number; end: number }[];
      };
    };

function utf16Ranges(text: string, submatches: { start: number; end: number }[]) {
  const bytes = Buffer.from(text);
  let byte = 0;
  let unit = 0;
  // Walk each gap and match once. A regex can opt out of Unicode and match interior UTF-8
  // bytes; in that case highlight the whole code point rather than slicing a surrogate pair.
  const indexAt = (offset: number, roundUp = false) => {
    let boundary = Math.min(offset, bytes.length);
    while (boundary > byte && ((bytes[boundary] ?? 0) & 0xc0) === 0x80) boundary--;
    unit += bytes.toString("utf8", byte, boundary).length;
    byte = boundary;
    return roundUp && boundary < offset ? unit + ((bytes[boundary] ?? 0) >= 0xf0 ? 2 : 1) : unit;
  };
  const ranges: [number, number][] = [];
  for (const { start, end } of submatches.slice(0, MAX_RANGES)) {
    const from = indexAt(start);
    const to = indexAt(end, start !== end);
    const previous = ranges.at(-1);
    if (previous && from < previous[1]) previous[1] = Math.max(previous[1], to);
    else ranges.push([from, to]);
  }
  return ranges;
}

function lineMatch(data: Extract<RgEvent, { type: "match" }>["data"]): CodebaseGrepMatch | undefined {
  const raw = data.lines.text;
  if (data.path.text === undefined || raw === undefined) return;
  const path = data.path.text.split(sep).join("/").replace(/^\.\//, "");
  const text = raw.replace(/\r?\n$/, "");
  const ranges = utf16Ranges(text, data.submatches);
  return { path, line: data.line_number, column: (ranges[0]?.[0] ?? 0) + 1, text, ranges };
}

function isCurrentFile(root: string, path: string) {
  const at = join(root, path);
  try {
    const info = lstatSync(at);
    return info.isFile() && info.size <= MAX_CODEBASE_FILE_BYTES && realpathSync(at) === at;
  } catch {
    return false;
  }
}

function matchRecords(root: string, result: CodebaseGrep, paths: ReadonlySet<string>) {
  let pending: CodebaseGrepMatch[] = [];
  return (record: Buffer) => {
    const event = JSON.parse(decoder.decode(record)) as RgEvent;
    if (event.type === "match") {
      const match = lineMatch(event.data);
      if (match && paths.has(match.path)) pending.push(match);
      return true;
    }
    if (event.type === "end") {
      // rg can emit matches before encountering a NUL later in a file.
      const room = MAX_MATCHES - result.matches.length;
      const path = pending[0]?.path;
      if (path && event.data.binary_offset === null && isCurrentFile(root, path)) {
        result.matches.push(...pending.slice(0, room));
        if (pending.length > room) return false;
      }
      pending = [];
    }
    return true;
  };
}

async function search(run: SearchRun, state: string, query: string, regex: boolean): Promise<CodebaseGrep> {
  const result: CodebaseGrep = { matches: [], truncated: false };
  const excludeArgs = exclusions(run.root, state);
  const paths: string[] = [];
  const privateDir = folded(state);
  const complete = await runRg(run, [...scopeArgs, ...excludeArgs, "--files", "--null", "--", "."], 0, (record) => {
    const path = listedPath(record, run.root, privateDir);
    if (!path) return true;
    if (paths.length === MAX_FILES) return false;
    paths.push(path);
    return true;
  });
  result.truncated = !complete;
  const accept = new Set(paths);
  for (const globs of pathGlobs(paths)) {
    const finished = await runRg(
      run,
      [
        ...scopeArgs,
        ...globs,
        ...excludeArgs,
        "--json",
        "--crlf",
        "--encoding=none",
        "--no-binary",
        "--smart-case",
        "--engine=default",
        "--regex-size-limit=4M",
        "--dfa-size-limit=4M",
        `--max-count=${MAX_MATCHES + 1}`,
        ...(regex ? [] : ["--fixed-strings"]),
        "-e",
        query,
        "--",
        ".",
      ],
      10,
      matchRecords(run.root, result, accept),
    );
    if (!finished) {
      result.truncated = true;
      break;
    }
  }
  return result;
}

function validatePattern(query: string) {
  if (Buffer.byteLength(query) > MAX_PATTERN_BYTES) refuse(400, "Search pattern is too long (2 KiB limit).");
  if (!query.isWellFormed() || /[\0\r\n]/.test(query)) refuse(400, "Search pattern must be a single line of text.");
}

let active = 0;
export async function codebaseGrep(
  cwd: string,
  stateDir: string,
  query: string,
  regex = false,
  disconnected?: AbortSignal,
): Promise<CodebaseGrep> {
  const empty = { matches: [], truncated: false };
  if (!query || disconnected?.aborted) return empty;
  validatePattern(query);
  if (active >= 4) return refuse(429, "Too many searches are running. Try again in a moment.");
  active++;
  try {
    const deadline = AbortSignal.timeout(TIME_MS);
    const signal = disconnected ? AbortSignal.any([deadline, disconnected]) : deadline;
    const [root, state] = await Promise.all([realpath(cwd), realpath(stateDir)]);
    if (within(folded(state), folded(root))) return empty;
    const result = await search(
      { executable: ripgrep(), root, signal, remainingBytes: MAX_OUTPUT },
      state,
      query,
      regex,
    );
    return disconnected?.aborted ? empty : result;
  } finally {
    active--;
  }
}
