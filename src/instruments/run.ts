import { readFile } from "node:fs/promises";
import { truncateTail } from "@earendil-works/pi-coding-agent";
import type { Host } from "../host.ts";
import type { Task, Trajectory } from "../store.ts";
import { parse, type Format } from "./parse.ts";

type Outcome = { value: unknown } | { error: string };
type Pending = { start: (signal: AbortSignal) => Promise<Outcome>; waiting: number; controller: AbortController; result: Promise<Outcome>; settle: (outcome: Promise<Outcome>) => void };

function pending(start: Pending["start"]): Pending {
  let settle!: Pending["settle"];
  const result = new Promise<Outcome>((resolve) => (settle = resolve));
  return { start, waiting: 0, controller: new AbortController(), result, settle };
}

// One run at a time per view source. A request during a run waits for exactly one more run, with the latest request's
// command and arguments, and shares its outcome. A run ends when no request waits for it any more, and a run nobody
// waits for by its turn does not start.
const lines = new Map<string, { next?: Pending }>();

function begin(key: string, run: Pending) {
  lines.set(key, {});
  run.settle(run.waiting ? run.start(run.controller.signal) : Promise.resolve({ error: "no page shows the view; nothing ran" }));
  run.result.finally(() => {
    const next = lines.get(key)!.next;
    if (next) begin(key, next);
    else lines.delete(key);
  });
}

function enqueue(key: string, start: Pending["start"], signal: AbortSignal) {
  const line = lines.get(key);
  const run = line ? (line.next ??= pending(start)) : pending(start);
  run.start = start;
  run.waiting++;
  signal.addEventListener("abort", () => --run.waiting || run.controller.abort("because no page shows the view"), { once: true });
  if (!line) begin(key, run);
  return run.result;
}

// The agent a view's commands run as: the agent whose own directory holds the view, or the agent that created its task.
function ownerOf(host: Host, home: { task: Task | null; agent: Trajectory | null }) {
  if (home.agent) return home.agent.name;
  const id = home.task!.created_by;
  if (id === null) throw new Error(`the human created task ${home.task!.id}, so no agent owns the commands of its views; nothing ran`);
  return host.store.trajectories().find((t) => t.id === id)!.name;
}

const stopped = (name: string) => `the human stopped ${name}; nothing runs as ${name} until the human writes to it`;

// A view's command, run as the view's owner in the directory that holds instruments/, with args as $1, $2…; its stdout
// parsed as the author says, or else as JSON if it parses and as text if not. Its one record is the commands row keyed
// by the view and source, which each run resets.
export function runView(host: Host, view: { home: { task: Task | null; agent: Trajectory | null; dir: string }; key: string; command: string; args: string[]; as?: Format }, signal: AbortSignal) {
  const owner = ownerOf(host, view.home);
  return enqueue(
    view.key,
    async (ended) => {
      try {
        if (host.store.requireTrajectory(owner).held) return { error: stopped(owner) };
        const run = await host.viewCommand(host.store.requireTrajectory(owner), view.key, { command: view.command, args: view.args, cwd: view.home.dir }, ended);
        if (host.store.requireTrajectory(owner).held) return { error: stopped(owner) };
        const { end } = run;
        if (end.state === "failed") return { error: end.error };
        if (end.state !== "exited") return { error: `the command was cancelled ${ended.reason ?? ""}`.trim() };
        if (end.exitCode !== 0) {
          const stderr = truncateTail(await readFile(run.stderr, "utf8")).content.trim();
          return { error: `exited with code ${end.exitCode}${stderr ? `: ${stderr}` : ""}` };
        }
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
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
    signal,
  );
}
