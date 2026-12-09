// A workspace after weeks of use: six agents on twenty tasks, sixty open tasks in all (some nested three deep), a
// request to the human on one of them, twenty-five task views over open and closed tasks, and history that piles up:
// 340 closed tasks, ended terminals and finished commands. It starts with four tasks; `grow` adds the other 396 and
// `pile` the history, so a test can look at each stage.
import { copyFileSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until, type Step } from "./harness.ts";

const view = join(import.meta.dirname, "fixtures", "board", "status.json");
const AGENTS = ["Ada", "Bea", "Cal", "Dov", "Eli", "Fay"];

// Task views by task id: twenty-five in all, on open and closed tasks.
const VIEWS: Record<number, string[]> = {
  1: ["design-review", "kanban-board", "bundle-sizes", "release-notes"],
  2: ["fixture-runs", "flame-graph"],
  5: ["deploy-checklist", "token-scopes", "cdn-headers"],
  8: ["survey"],
  12: ["entry-counts", "failed-inferences"],
  21: ["cold-start", "warm-start"],
  22: ["font-loading"],
  30: ["lighthouse"],
  41: ["parser-bugs"],
  45: ["callers"],
  61: ["old-board", "old-notes"],
  62: ["retro"],
  70: ["timings", "flags"],
  90: ["incident"],
  120: ["cache-audit"],
};

const GOALS = [
  "Fix the scanner at end of input",
  "Check the staging deploy",
  "Profile the cold start",
  "Survey the workspace records",
  "Compare the bundle sizes",
  "Trace the font loading",
  "Measure the tokenizer",
  "Draft the release note",
  "Verify the health checks",
  "Find stack edits without a note",
];
const title = (id: number) => `${GOALS[id % GOALS.length]} (${id})`;
// Parents: 2 under 1, 3 under 2 (three deep), 4 under 1; 22 under 21, 23 under 22; 42 under 41; 62 under 61.
const PARENT: Record<number, number> = { 2: 1, 3: 2, 4: 1, 22: 21, 23: 22, 42: 41, 62: 61 };

export const viewFile = (dir: string, name: string) => (
  mkdirSync(join(dir, "instruments"), { recursive: true }),
  copyFileSync(view, join(dir, "instruments", `${name}.json`))
);

// Tasks 1 to 20 are taken up by agents, 21 to 40 are ready, 41 to 60 are drafts, the rest are closed.
async function createTasks(host: Awaited<ReturnType<typeof startHost>>, from: number, to: number) {
  for (let id = from; id <= to; id++) {
    await host.call(null, "create_task", {
      title: title(id),
      body: "Worked out with the agents on it.\n",
      ...(PARENT[id] ? { parent: PARENT[id] } : {}),
    });
    if ((id > 20 && id <= 40) || id > 60) await host.call(null, "set_task_status", { task: id, status: "ready" });
    if (id > 60) await host.call(null, "set_task_status", { task: id, status: "closed", outcome: "Done" });
    for (const name of VIEWS[id] ?? []) viewFile(host.store.task(id).dir, name);
  }
}

export async function backlog() {
  const stateDir = tempDir("apple-pi-backlog-state-");
  const dir = tempDir("apple-pi-backlog-work-");
  // Ada works on every task in work, so its row has more agents than fit; the others share them.
  const onTasks = (name: string, from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, k) => from + k)
      .filter((id) => name === "Ada" || id % AGENTS.length === AGENTS.indexOf(name))
      .map((task) => call("work_on", { task }));
  const scripts: Record<string, Step[]> = Object.fromEntries(
    AGENTS.map((name) => [name, [...onTasks(name, 1, 4), say("On it.")]]),
  );
  scripts.Bea!.splice(-1, 0, call("send", { task: 2, request: "human", message: "May I rotate the deploy token?" }));
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, dir, faux);
  try {
    await createTasks(host, 1, 4);
    for (const name of AGENTS) await host.call(null, "start", { name, message: "Work on your tasks." });
    await until(() => AGENTS.every((name) => host.state().trajectories.some((t) => t.name === name)), "the agents");
    await settled(host);
  } catch (error) {
    await host.stop();
    throw error;
  }

  // The other 396 tasks, with the agents on tasks 5 to 20.
  async function grow() {
    await createTasks(host, 5, 400);
    for (const name of AGENTS) {
      scripts[name]!.push(...onTasks(name, 5, 20), say("On those too."));
      await send(host, name, "Take the new tasks.");
    }
    await settled(host);
  }

  // History written as the host records it: ended terminals and finished commands.
  async function pile({ terminals, commands }: { terminals: number; commands: number }) {
    const db = new DatabaseSync(join(stateDir, "workspace.db"));
    db.exec("PRAGMA busy_timeout = 5000");
    const hostId = (db.prepare("SELECT id FROM hosts LIMIT 1").get() as { id: string }).id;
    const ids = (db.prepare("SELECT id FROM trajectories ORDER BY created_at").all() as { id: string }[]).map(
      (t) => t.id,
    );
    const at = (k: number) => new Date(Date.parse("2026-11-08T09:00:00Z") + k * 60_000).toISOString();
    const terminal = db.prepare(
      "INSERT INTO terminals (id, host_id, cwd, opened_by, controlled, controller, state, exit_code, created_at, ended_at) VALUES (?, ?, ?, ?, 0, NULL, 'ended', ?, ?, ?)",
    );
    const command = db.prepare(
      "INSERT INTO commands (trajectory_id, host_id, call_id, command, background, steer_lines, load, state, exit_code, stdout_path, stderr_path, queued_at, started_at, ended_at) VALUES (?, ?, ?, ?, 0, 0, 1, 'exited', ?, '', '', ?, ?, ?)",
    );
    db.exec("BEGIN");
    for (let k = 0; k < terminals; k++)
      terminal.run(
        `ended-${k}`,
        hostId,
        `${dir}/fixtures/${k}`,
        k % 3 ? ids[k % ids.length]! : null,
        k % 7 ? 0 : 1,
        at(k),
        at(k + 1),
      );
    for (let k = 0; k < commands; k++)
      command.run(
        ids[k % ids.length]!,
        hostId,
        `call-${k}`,
        `npm test -- fixture-${k}`,
        k % 11 ? 0 : 1,
        at(k),
        at(k),
        at(k + 1),
      );
    db.exec("COMMIT");
    db.close();
    scripts.Fay!.push(say("Noted."));
    await send(host, "Fay", "The history is in.");
    await settled(host);
  }
  return { host, stateDir, dir, grow, pile };
}
