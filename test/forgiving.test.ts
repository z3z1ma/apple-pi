import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf } from "./harness.ts";

test("a name matches without regard to case or a leading @, results print the stored name, and a name differing only in case cannot be created", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("send", { to: "kIT", wake: true, message: "from a model" }),
      call("task_status", { task: "1", status: " Ready " }),
      say("Done."),
    ],
    Kit: [say("one"), say("two"), say("three"), say("four")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await host.call(null, "spawn", { name: "Kit", message: "" });
    await host.call(null, "task_create", { title: "Ship it" });
    await assert.rejects(host.call(null, "spawn", { name: "kit", message: "" }), {
      message: "A trajectory named Kit already exists.",
    });
    await assert.rejects(host.call(null, "spawn", { name: "@KIT", message: "" }), {
      message: "A trajectory named Kit already exists.",
    });

    assert.equal(
      (await host.call(null, "send", { to: ["@Kit"], message: "at" })).text,
      "Accepted message 1 for Kit (wakes).",
    );
    await settled(host);
    assert.equal(
      (await host.call(null, "send", { to: "kit", message: "single" })).text,
      "Accepted message 2 for Kit (wakes).",
    );
    await settled(host);
    assert.equal(
      (await host.call("Mira", "send", { message: "ask", request: "@KIT" })).text,
      "Accepted message 3 for Kit (wakes).",
    );
    await settled(host);
    assert.match(
      (await host.call(null, "task_status", { task: " 1 ", status: "CLOSED", outcome: "done" })).text,
      /^Task 1 is closed\./,
    );

    const entry = host.entries("Kit").at(-1)!.entry.id;
    assert.equal(
      (await host.call(null, "fork", { name: "Ada", from: "kit", entry: ` ${entry} `, message: "" })).text,
      `Forked Ada from Kit at entry ${entry}.`,
    );
    await host.call(null, "link", { from: "trajectory:@kit", relation: "reviews", to: `entry:KIT/${entry}` });
    assert.deepEqual(rows(stateDir, "SELECT from_ref, to_ref FROM links"), [["trajectory:Kit", `entry:Kit/${entry}`]]);
    assert.deepEqual(
      { ...host.store.entryOwner(`entry:kit/${entry}`) },
      {
        trajectory: "Kit",
        id: host.store.trajectory("Kit")!.id,
        retired_at: null,
        seq: host.entries("Kit").at(-1)!.seq,
      },
    );
    assert.equal(host.entries("@kit").length, host.entries("Kit").length);

    // A model's tool call is forgiven the same way: a single name for a list, a task id as text, an enum in other case.
    await send(host, "Mira", "Tell Kit and mark the task ready.");
    await settled(host);
    assert.match(textOf(requests.Mira![1]!.at(-1)), /^Accepted message \d+ for Kit \(wakes\)\.$/);
    // Kit can finish concurrently, appending a host fact after the tool result.
    assert.equal(textOf(requests.Mira![2]!.findLast((m) => m.role === "toolResult")), "Task 1 is ready.");
    assert.match(textOf(requests.Kit!.at(-1)!.at(-1)), /^From: Mira · message \d+\n\nfrom a model$/);
  } finally {
    await host.stop();
  }
});

test("a model id matches provider/id or a unique ending of it without regard to case; an ambiguous ending is refused with its candidates", async () => {
  const { faux } = scriptedProvider({}, { models: [{ id: "plain" }, { id: "one/kimi-pro" }, { id: "two/kimi-pro" }] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await host.call(null, "spawn", { name: "Sol", message: "", model: "PLAIN", effort: "High" });
    await host.call(null, "spawn", { name: "Ada", message: "", model: "One/Kimi-Pro" });
    assert.deepEqual(
      host
        .state()
        .trajectories.filter((t) => t.name !== "Mira")
        .map((t) => [t.name, t.model, t.effort]),
      [
        ["Sol", "faux/plain", "high"],
        ["Ada", "faux/one/kimi-pro", null],
      ],
    );
    await assert.rejects(host.call(null, "spawn", { name: "Bo", message: "", model: "kimi-pro" }), {
      message: "Model kimi-pro is ambiguous; it ends each of faux/one/kimi-pro, faux/two/kimi-pro.",
    });
    await assert.rejects(host.call(null, "spawn", { name: "Bo", message: "", model: "faux/plane" }), (error: Error) =>
      /^Unknown model faux\/plane; nearest of \d+: faux\/plain, [^;]+; \S+models\.tsv lists the models this host can use\.$/.test(
        error.message,
      ),
    );
  } finally {
    await host.stop();
  }
});

test("a fork runs on its source's current model and effort unless the fork names others", async () => {
  const { faux, readings } = scriptedProvider(
    { Mira: [say("Ready.")], Bo: [say("On b.")], Ada: [say("On a.")] },
    { models: [{ id: "a" }, { id: "b" }] },
  );
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Get ready.");
    await settled(host);
    await host.setModel("Mira", { model: "faux/b", effort: "high" });
    const entry = host.entries("Mira").at(-1)!.entry.id;
    await host.call(null, "fork", { name: "Bo", from: "Mira", entry, message: "Go on." });
    await host.call(null, "fork", { name: "Ada", from: "Mira", entry, message: "Go on.", model: "a", effort: "low" });
    await settled(host);
    assert.deepEqual(
      host.state().trajectories.map((t) => [t.name, t.model, t.effort]),
      [
        ["Mira", "faux/b", "high"],
        ["Bo", "faux/b", "high"],
        ["Ada", "faux/a", "low"],
      ],
    );
    assert.match(readings.Bo![0]!, / \| faux\/b \| /);
    assert.match(readings.Ada![0]!, / \| faux\/a \| /);
  } finally {
    await host.stop();
  }
});

test("with nine hundred agents a wrong name's refusal names the nearest few and the count, never the whole list", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    host.store.transaction(() => {
      for (let i = 0; i < 899; i++)
        host.store.addTrajectory(
          { id: randomUUID(), name: `Agent${i}`, started_by: null, cwd: host.cwd },
          { base_seq: -1, messages: [], origin: "start", note: null },
        );
    });
    const refusal = await host.call(null, "send", { to: ["Mria"], message: "hi" }).then(
      () => "",
      (error: Error) => error.message,
    );
    assert.match(refusal, /^No trajectory named Mria; nearest of 900: Mira, /);
    // The whole list was about 8,000 characters; three names and a count stay under 100.
    assert.ok(refusal.length < 100, refusal);
    await assert.rejects(host.call(null, "stpo", {}), {
      message: /^No operation stpo; nearest of \d+: stop, /,
    });
  } finally {
    await host.stop();
  }
});
