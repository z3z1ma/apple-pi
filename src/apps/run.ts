import { isAbsolute } from "node:path";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { truncateTail } from "@earendil-works/pi-coding-agent";
import type { Host } from "../host.ts";
import { WORKSPACE, type Task, type Trajectory } from "../store.ts";
import { parse, type Format } from "./parse.ts";

// What a source gives a view: its value, the error the view prints, or the few words saying its owner is stopped.
export type Outcome = { value: unknown } | { error: string } | { stopped: string };

type Home = { task: Task | null; agent: Trajectory | null; dir: string };
type Command = { home: () => Promise<Home>; key: string; command: string; args: string[]; input?: string };

// One run at a time per stored row: a run waits for the one before it on its key, and starts only if still wanted.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, signal: AbortSignal, work: () => Promise<T>, unwanted: T): Promise<T> {
  const turn = (queues.get(key) ?? Promise.resolve()).then(() => (signal.aborted ? unwanted : work()));
  const settled = turn.catch(() => {});
  queues.set(key, settled);
  settled.then(() => queues.get(key) === settled && queues.delete(key));
  return turn;
}

// The agent a view's commands run as: the agent whose own directory holds the view, the workspace for the shared home,
// or the agent that created its task, the workspace if the human did.
function ownerOf(host: Host, home: Home) {
  if (home.agent) return host.store.trajectoryById(home.agent.id)!;
  const owner = host.store.trajectoryById(home.task!.created_by ?? WORKSPACE)!;
  if (owner.retired_at)
    throw new Error(
      `${owner.name}, which created task ${home.task!.id}, is retired, so no agent owns the commands of its views; nothing ran`,
    );
  return owner;
}

const held = (host: Host, owner: Trajectory): Outcome | null =>
  host.store.trajectoryById(owner.id)!.held ? { stopped: `${owner.name} is stopped` } : null;

const terminal = z.union([
  z.strictObject({
    cwd: z.string().refine(isAbsolute, "expected an absolute path").optional(),
    input: z.string().optional(),
  }),
  z.strictObject({ id: z.uuid(), input: z.string().optional() }),
  z.strictObject({ id: z.uuid(), close: z.literal(true) }),
]);

// Interactive equivalent of an HTML run source. A PTY survives closing the page,
// but its app identity does not travel to another file, revision, task or owner.
export async function runTerminal(
  host: Host,
  home: Command["home"],
  path: string,
  revision: string,
  input: unknown,
  signal: AbortSignal,
) {
  const params = terminal.parse(input);
  const place = await home();
  const owner = ownerOf(host, place);
  function check(current: Home) {
    signal.throwIfAborted();
    if (ownerOf(host, current).id !== owner.id || held(host, owner) || current.task?.status === "closed")
      throw new Error("App owner changed, stopped, or task closed.");
  }
  check(place);
  return {
    value: await host.terminals.appCall(
      {
        key: JSON.stringify([path, revision, place.task?.id, owner.id]),
        owner: owner.name,
        cwd: place.dir,
        check: async () => check(await home()),
      },
      params,
      signal,
    ),
  };
}

async function launch(host: Host, view: Command, signal: AbortSignal, onStdout?: (text: string) => void) {
  const home = await view.home();
  signal.throwIfAborted();
  const owner = ownerOf(host, home);
  const stopped = held(host, owner);
  if (stopped) return { outcome: stopped };
  const run = await host.viewCommand(
    owner,
    view.key,
    {
      command: view.command,
      args: view.args,
      cwd: home.dir,
      input: view.input,
    },
    signal,
    onStdout,
  );
  const { end } = run;
  const outcome: Outcome | null =
    held(host, owner) ??
    (end.state === "failed"
      ? { error: end.error }
      : end.state !== "exited"
        ? { error: `the command was cancelled ${signal.reason ?? ""}`.trim() }
        : null);
  if (outcome || end.state !== "exited" || end.exitCode === 0) return { outcome, run };
  const stderr = truncateTail(await readFile(run.stderr, "utf8")).content.trim();
  return { outcome: { error: `exited with code ${end.exitCode}${stderr ? `: ${stderr}` : ""}` }, run };
}

const failed = (error: unknown): Outcome => ({ error: (error as Error).message });
const unwanted: Outcome = { error: "no page shows the view; nothing ran" };

// A view's command, run as the view's owner in the directory that holds apps/, with args as $1, $2…; its stdout
// parsed as the author says, or else as JSON if it parses and as text if not. Its one record is the commands row keyed
// by the view and source, which each run resets.
export function runView(host: Host, view: Command & { as?: Format }, signal: AbortSignal): Promise<Outcome> {
  return inTurn(
    view.key,
    signal,
    async () => {
      const { outcome, run } = await launch(host, view, signal);
      if (outcome || !run) return outcome!;
      const stdout = await readFile(run.stdout, "utf8");
      try {
        if (view.as) return { value: parse(stdout, view.as) };
      } catch (error) {
        return { error: `stdout ${(error as Error).message}` };
      }
      try {
        return { value: JSON.parse(stdout) };
      } catch {
        return { value: stdout };
      }
    },
    unwanted,
  ).catch(failed);
}

// A command that keeps running while it is wanted: its value is the lines it has printed so far, the last `last` of them
// if given, each a string or, as jsonl, a value; told as each line arrives. Its end leaves the value as it is.
export function streamView(
  host: Host,
  view: Command & { as?: "lines" | "jsonl"; last?: number },
  told: (outcome: Outcome) => void,
  signal: AbortSignal,
) {
  const lines: unknown[] = [];
  let partial = "";
  let count = 0;
  let broken: Outcome | null = null;
  const take = (text: string) => {
    const complete = (partial + text).split("\n");
    partial = complete.pop()!;
    for (const line of complete) {
      count++;
      if (view.as !== "jsonl") lines.push(line);
      else if (line.trim())
        try {
          lines.push(JSON.parse(line));
        } catch (error) {
          broken ??= { error: `stdout line ${count}: ${(error as Error).message}` };
        }
      if (view.last !== undefined && lines.length > view.last) lines.shift();
    }
    if (complete.length) told(broken ?? { value: [...lines] });
  };
  return inTurn(
    view.key,
    signal,
    async () => {
      told({ value: [] });
      const { outcome, run } = await launch(host, view, signal, take);
      if (partial) take("\n");
      if (outcome && !signal.aborted && (run?.end.state !== "exited" || "stopped" in outcome)) told(outcome);
    },
    undefined,
  ).catch((error) => told(failed(error)));
}
