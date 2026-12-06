import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { alive, scriptedProvider, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const call = (name: string, args: Record<string, string>): Step => () => fauxAssistantMessage(fauxToolCall(name, args));
const say = (text: string): Step => () => fauxAssistantMessage(text);

test("Mira starts Sol, a busy Sol is steered while Mira runs, host stop kills owned Bash, and a restart resumes Mira", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("start", { name: "Sol", message: "Run the long job." }),
      call("bash", { command: "sleep 3; echo mira-step" }),
      call("workspace_sql", { query: "SELECT name, state FROM trajectories ORDER BY name" }),
      say("Mira done."),
    ],
    Sol: [
      call("bash", { command: `sleep 60 & echo $! > ${work}/bg.pid; sleep 2; echo sol-step` }),
      say("Sol got it."),
      call("bash", { command: `echo $$ > ${work}/fg.pid; sleep 60` }),
    ],
  };
  const { faux, requests } = scriptedProvider(scripts);

  const host = await startHost(stateDir, work, faux);
  assert.deepEqual(host.state().trajectories.map((t) => t.name), ["Mira"]);

  await host.send("Mira", "Start Sol on the long job.");
  await until(() => host.state().trajectories.find((t) => t.name === "Sol"), "Sol to exist");
  await until(() => host.entries("Sol").some(({ entry }) => entry.type === "message" && entry.message.role === "assistant"), "Sol's first tool call");

  const busy = host.state().trajectories;
  assert.deepEqual(busy.map((t) => [t.name, t.state]), [["Mira", "running"], ["Sol", "running"]]);
  await host.send("Sol", "Sol, also report the step name.");
  assert.equal(host.state().trajectories.find((t) => t.name === "Sol")?.pending, 1, "the steer waits for Sol's safe boundary");
  assert.equal(host.state().trajectories.find((t) => t.name === "Mira")?.state, "running", "Mira keeps running");

  await settled(host);

  const miraFirst = requests.Mira[0];
  const system = miraFirst[0] as { sections: Record<string, string>; toolsAdded: { name: string }[] };
  assert.deepEqual(system.toolsAdded.map((t) => t.name).sort(), ["bash", "create_task", "fork", "leave_task", "link", "send", "set_task_status", "start", "verify", "work_on", "workspace_sql"]);
  assert.deepEqual(Object.keys(system.sections), ["preamble", "cwd"]);

  const solSecond = requests.Sol[1];
  assert.match(textOf(solSecond[1]), /^From: Mira\n\nRun the long job\./);
  assert.equal(solSecond.at(-2)?.role, "toolResult");
  assert.match(textOf(solSecond.at(-2)), /sol-step/);
  assert.equal(textOf(solSecond.at(-1)), "Sol, also report the step name.", "the human message arrives after the tool result");

  const miraSql = requests.Mira[3].at(-1);
  assert.equal(miraSql?.role, "toolResult");
  assert.deepEqual(JSON.parse(textOf(miraSql)), { columns: ["name", "state"], rows: [["Mira", "running"], ["Sol", "idle"]] }, "SQL shows who is running");

  const solSources = host.entries("Sol").map(({ source, entry }) => [source, entry.type === "message" ? entry.message.role : entry.type]);
  assert.deepEqual(
    solSources.filter(([source]) => source !== "note"),
    [["peer", "custom_message"], ["self", "assistant"], ["tool", "toolResult"], ["human", "custom_message"], ["self", "assistant"]],
  );

  const bgPid = Number(readFileSync(join(work, "bg.pid"), "utf8"));
  assert.ok(alive(bgPid), "Sol's background child outlives its bash call");

  await host.send("Sol", "Now run forever.");
  await until(() => { try { return readFileSync(join(work, "fg.pid"), "utf8").trim(); } catch { return false; } }, "Sol's foreground bash");
  const fgPid = Number(readFileSync(join(work, "fg.pid"), "utf8"));
  assert.ok(alive(fgPid));

  const miraEntries = host.entries("Mira").length;
  await host.stop();
  await until(() => !alive(bgPid) && !alive(fgPid), "owned Bash processes to die", 3000);

  const db = new DatabaseSync(join(stateDir, "workspace.db"), { readOnly: true });
  const inferences = db.prepare("SELECT t.name, i.provider, i.model, i.effort, i.stack FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id ORDER BY i.id").all() as any[];
  assert.equal(inferences.filter((i) => i.name === "Mira").length, 4);
  assert.equal(inferences.filter((i) => i.name === "Sol").length, 3);
  assert.deepEqual(JSON.parse(inferences[0].stack), requests.Mira[0], "the recorded stack is what the provider received");
  assert.equal(inferences[0].model, faux.getModel().id);
  const solLast = db.prepare("SELECT e.entry FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = 'Sol' ORDER BY seq DESC LIMIT 2").all() as any[];
  assert.deepEqual(solLast.map((row) => JSON.parse(row.entry).message?.role), ["assistant", "toolResult"]);
  assert.match(JSON.stringify(JSON.parse(solLast[1].entry).message.content), /aborted/);
  const hosts = db.prepare("SELECT stopped_at FROM hosts").all() as any[];
  assert.ok(hosts.every((h) => h.stopped_at));
  db.close();

  scripts.Mira.push(say("I started Sol earlier."));
  const restarted = await startHost(stateDir, work, faux);
  assert.deepEqual(restarted.state().trajectories.map((t) => [t.name, t.state]), [["Mira", "idle"], ["Sol", "idle"]]);
  assert.equal(restarted.entries("Mira").length, miraEntries);
  await restarted.send("Mira", "What did you do?");
  await settled(restarted);

  const json = (value: unknown) => JSON.parse(JSON.stringify(value));
  const before = requests.Mira[3];
  const resumed = requests.Mira.at(-1)!;
  assert.deepEqual(json(resumed.slice(0, before.length)), json(before), "the resumed request starts with Mira's prior context");
  assert.equal(textOf(resumed.at(-2)), "Mira done.");
  assert.equal(textOf(resumed.at(-1)), "What did you do?");
  assert.equal(textOf(resumed[1]), "Start Sol on the long job.");
  await restarted.stop();
});
