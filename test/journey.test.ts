import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  alive,
  call,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
  type Step,
} from "./harness.ts";

test("Mira starts Sol, a busy Sol is steered while Mira runs, host stop kills owned Bash, and a restart resumes Mira", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("start", { name: "Sol", message: "Run the long job." }),
      call("bash", { command: `until [ -f ${work}/mira-go ]; do sleep 0.05; done; echo mira-step` }),
      call("introspect", { query: "SELECT name, state FROM trajectories ORDER BY name" }),
      say("Mira done."),
    ],
    Sol: [
      call("bash", {
        command: `sleep 60 & echo $! > ${work}/bg.pid; until [ -f ${work}/sol-go ]; do sleep 0.05; done; echo sol-step`,
      }),
      say("Sol got it."),
      call("bash", { command: `echo $$ > ${work}/fg.pid; sleep 60` }),
    ],
  };
  const { faux, requests } = scriptedProvider(scripts);

  const host = await startHost(stateDir, work, faux);
  assert.deepEqual(
    host.state().trajectories.map((t) => t.name),
    ["Mira"],
  );

  await send(host, "Mira", "Start Sol on the long job.");
  await until(() => host.state().trajectories.find((t) => t.name === "Sol"), "Sol to exist");
  await until(
    () => host.entries("Sol").some(({ entry }) => entry.type === "message" && entry.message.role === "assistant"),
    "Sol's first tool call",
  );

  const busy = host.state().trajectories;
  assert.deepEqual(
    busy.map((t) => [t.name, t.state]),
    [
      ["Mira", "running"],
      ["Sol", "running"],
    ],
  );
  await send(host, "Sol", "Sol, also report the step name.");
  assert.equal(
    host.state().trajectories.find((t) => t.name === "Sol")?.pending,
    1,
    "the steer waits for Sol's safe boundary",
  );
  assert.equal(host.state().trajectories.find((t) => t.name === "Mira")?.state, "running", "Mira keeps running");

  writeFileSync(join(work, "sol-go"), "");
  await until(
    () => requests.Sol?.length === 2 && host.state().trajectories.find((t) => t.name === "Sol")?.state === "idle",
    "Sol to finish while Mira's command runs",
  );
  writeFileSync(join(work, "mira-go"), "");
  await settled(host);

  const miraFirst = requests.Mira![0]!;
  const system = miraFirst[0] as { sections: Record<string, string> };
  assert.deepEqual(Object.keys(system.sections), ["preamble", "model", "cwd"]);

  const solSecond = requests.Sol![1]!;
  assert.match(textOf(solSecond[1]), /^From: Mira · message \d+\n\nRun the long job\./);
  assert.equal(solSecond.at(-2)?.role, "toolResult");
  assert.match(textOf(solSecond.at(-2)), /sol-step/);
  assert.equal(
    textOf(solSecond.at(-1)),
    "Sol, also report the step name.",
    "the human message arrives after the tool result",
  );

  const miraSql = requests.Mira![3]!.at(-1);
  assert.equal(miraSql?.role, "toolResult");
  assert.deepEqual(
    JSON.parse(textOf(miraSql)),
    {
      columns: ["name", "state"],
      rows: [
        ["Mira", "running"],
        ["Sol", "idle"],
        ["workspace", "idle"],
      ],
    },
    "SQL shows who is running",
  );

  const solSources = host
    .entries("Sol")
    .map(({ source, entry }) => [source, entry.type === "message" ? entry.message.role : entry.type]);
  assert.deepEqual(
    solSources.filter(([source]) => source !== "note"),
    [
      ["peer", "custom_message"],
      ["self", "assistant"],
      ["tool", "toolResult"],
      ["human", "custom_message"],
      ["self", "assistant"],
    ],
  );

  const bgPid = Number(readFileSync(join(work, "bg.pid"), "utf8"));
  assert.ok(alive(bgPid), "Sol's background child outlives its bash call");

  await send(host, "Sol", "Now run forever.");
  await until(() => {
    try {
      return readFileSync(join(work, "fg.pid"), "utf8").trim();
    } catch {
      return false;
    }
  }, "Sol's foreground bash");
  const fgPid = Number(readFileSync(join(work, "fg.pid"), "utf8"));
  assert.ok(alive(fgPid));

  const miraEntries = host.entries("Mira").length;
  const first = host.dispatched(1)!;
  assert.deepEqual(
    JSON.parse(JSON.stringify(first.stack)),
    JSON.parse(JSON.stringify(requests.Mira![0]!)),
    "the rebuilt stack is what the provider received",
  );
  assert.equal(first.sha256, first.recorded);
  await host.stop();
  await until(() => !alive(bgPid) && !alive(fgPid), "owned Bash processes to die", 3000);

  const db = new DatabaseSync(join(stateDir, "workspace.db"), { readOnly: true });
  const inferences = db
    .prepare(
      "SELECT t.name, i.model, i.effort FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id ORDER BY i.id",
    )
    .all() as any[];
  assert.equal(inferences.filter((i) => i.name === "Mira").length, 4);
  assert.equal(inferences.filter((i) => i.name === "Sol").length, 3);
  assert.equal(inferences[0].model, `${faux.getModel().provider}/${faux.getModel().id}`);
  const solLast = db
    .prepare(
      "SELECT e.entry FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = 'Sol' ORDER BY seq DESC LIMIT 2",
    )
    .all() as any[];
  assert.deepEqual(
    solLast.map((row) => JSON.parse(row.entry).message?.role),
    ["assistant", "toolResult"],
  );
  assert.match(JSON.stringify(JSON.parse(solLast[1].entry).message.content), /cancelled because the host stopped/);
  const hosts = db.prepare("SELECT stopped_at FROM hosts").all() as any[];
  assert.ok(hosts.every((h) => h.stopped_at));
  db.close();

  scripts.Mira!.push(say("I started Sol earlier."));
  const restarted = await startHost(stateDir, work, faux);
  assert.deepEqual(
    restarted.state().trajectories.map((t) => [t.name, t.state]),
    [
      ["Mira", "idle"],
      ["Sol", "idle"],
    ],
  );
  assert.equal(restarted.entries("Mira").length, miraEntries);
  await send(restarted, "Mira", "What did you do?");
  await settled(restarted);

  const json = (value: unknown) => JSON.parse(JSON.stringify(value));
  const before = requests.Mira![3]!;
  const resumed = requests.Mira!.at(-1)!;
  assert.deepEqual(
    json(resumed.slice(0, before.length)),
    json(before),
    "the resumed request starts with Mira's prior context",
  );
  assert.equal(textOf(resumed.at(-2)), "Mira done.");
  assert.equal(textOf(resumed.at(-1)), "What did you do?");
  assert.equal(textOf(resumed[1]), "Start Sol on the long job.");
  await restarted.stop();
});
