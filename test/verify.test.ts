import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall, type JsonObject, type ToolResultMessage } from "@earendil-works/pi-ai";
import { useInstalledEngines } from "../src/verify.ts";
import {
  alive,
  descendants,
  toolCall,
  rows,
  scriptedProvider,
  send,
  serve,
  startHost,
  type Step,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

useInstalledEngines();
const engines = join(import.meta.dirname, "..", ".engines");

const runs = (command: string, args: string[]) =>
  spawnSync(command, args, { env: { ...process.env, TMPDIR: tempDir("apple-pi-engine-") } }).status === 0;
const missing = {
  tlc:
    existsSync(process.env.TLA2TOOLS_JAR!) && runs("java", ["-version"])
      ? false
      : `TLC needs java and TLA2TOOLS_JAR (${process.env.TLA2TOOLS_JAR})`,
  apalache: runs("apalache-mc", ["version"]) ? false : "apalache-mc is not on PATH",
  alloy:
    existsSync(process.env.ALLOY_JAR!) && runs("java", ["-version"])
      ? false
      : `Alloy needs java and ALLOY_JAR (${process.env.ALLOY_JAR})`,
  lean: runs("lean", ["--version"]) ? false : "lean is not on PATH",
};

const fixtures = join(import.meta.dirname, "fixtures", "verify");

// A scripted agent calls verify once per argument set; each returned tool result is what the model saw.
async function verifyThroughHost(calls: JsonObject[]) {
  const steps: Step[] = [
    ...calls.map(
      (args): Step =>
        () =>
          fauxAssistantMessage(fauxToolCall("verify", args)),
    ),
    () => fauxAssistantMessage("done"),
  ];
  const { faux, requests } = scriptedProvider({ Mira: steps });
  const host = await startHost(tempDir("apple-pi-state-"), fixtures, faux);
  await send(host, "Mira", "Verify the fixtures.");
  await until(
    () => requests.Mira?.length === calls.length + 1 && host.state().trajectories.every((t) => t.state === "idle"),
    "verify calls",
    120_000,
  );
  await host.stop();
  return requests.Mira!.slice(1).map((request) => {
    const result = request.at(-1) as ToolResultMessage;
    assert.equal(result.role, "toolResult");
    return { isError: result.isError, text: textOf(result), json: () => JSON.parse(textOf(result)) };
  });
}

test("verify through the host: TLC", { skip: missing.tlc }, async () => {
  const [pass, violation, timeout, foreign, two] = await verifyThroughHost([
    { path: "Counter.tla", engine: { tlc: {} } },
    { path: "Counter.tla", engine: { tlc: { config: "CounterSmall.cfg" } } },
    { path: "Big.tla", engine: { tlc: {} }, timeoutSeconds: 2 },
    { path: "Counter.tla", engine: { tlc: { length: 5 } } },
    { path: "Counter.tla", engine: { tlc: {}, apalache: { length: 5 } } },
  ]);
  assert.ok(pass && violation && timeout && foreign && two);

  const ok = pass.json();
  assert.match(ok.version, /^2\.\d+/);
  assert.equal(ok.verdict, "no_violation");
  assert.equal(ok.exhaustive, true);
  assert.deepEqual(ok.states, { generated: 6, distinct: 6, leftOnQueue: 0 });
  assert.match(ok.config.text, /CONSTANT Max = 5/);

  const bad = violation.json();
  assert.equal(bad.verdict, "violation");
  assert.equal(bad.violation, "safety");
  assert.deepEqual(bad.errors, ["Error: Invariant Small is violated."]);
  assert.equal(bad.trace.length, 4);
  assert.match(bad.trace.at(-1), /x = 3$/);

  const late = timeout.json();
  assert.equal(late.verdict, "timeout");
  assert.match(late.output, /Starting\.\.\./, "TLC was checking when it was stopped");

  assert.equal(foreign.isError, true);
  assert.match(foreign.text, /engine\.tlc\.length: unknown field/);
  assert.equal(two.isError, true, "one call checks with one engine");
});

test("verify through the host: Apalache", { skip: missing.apalache }, async () => {
  const [pass, violation, inductive, notInductive, timeout, foreign, both] = await verifyThroughHost([
    { path: "Counter.tla", engine: { apalache: { cinit: "CInit", length: 4, inv: ["Bounded"] } } },
    { path: "Counter.tla", engine: { apalache: { cinit: "CInit", length: 5, inv: ["Small"] } } },
    { path: "Counter.tla", engine: { apalache: { cinit: "CInit", invariant: "IndInv", inv: ["Bounded"] } } },
    { path: "Counter.tla", engine: { apalache: { cinit: "CInit", invariant: "NotInductive" } } },
    { path: "Big.tla", engine: { apalache: { length: 200, inv: ["TypeOK"] } }, timeoutSeconds: 8 },
    { path: "Counter.tla", engine: { apalache: { length: 4, theorems: ["Bounded"] } } },
    { path: "Counter.tla", engine: { apalache: { cinit: "CInit", length: 4, invariant: "IndInv" } } },
  ]);
  assert.ok(pass && violation && inductive && notInductive && timeout && foreign && both);

  const ok = pass.json();
  assert.match(ok.version, /^0\.\d+/);
  assert.equal(ok.verdict, "no_violation_up_to_length");
  assert.equal(ok.length, 4);
  assert.match(ok.meaning, /at most 4 steps/);

  const bad = violation.json();
  assert.equal(bad.verdict, "violation");
  assert.deepEqual(
    bad.trace.map((state: any) => state.x["#bigint"]),
    ["0", "1", "2", "3"],
  );

  const ind = inductive.json();
  assert.equal(ind.verdict, "inductive");
  assert.deepEqual(
    ind.steps.map((step: any) => step.outcome),
    ["NoError", "NoError", "NoError"],
  );

  const notInd = notInductive.json();
  assert.equal(notInd.verdict, "refuted");
  assert.deepEqual(
    notInd.steps.map((step: any) => step.outcome),
    ["NoError", "Error"],
  );
  assert.deepEqual(
    notInd.trace.map((state: any) => state.x["#bigint"]),
    ["-2", "-1"],
  );

  const late = timeout.json();
  assert.equal(late.verdict, "timeout");
  assert.match(late.output, /BoundedChecker/, "Apalache was checking when it was stopped");

  assert.equal(foreign.isError, true);
  assert.match(foreign.text, /engine\.apalache\.theorems: unknown field/);
  assert.equal(both.isError, true);
  assert.match(both.text, /Apalache needs either length, for a bounded check, or invariant, for an inductive check\./);
});

test("verify through the host: Alloy", { skip: missing.alloy }, async () => {
  const [commands, timeout, foreign] = await verifyThroughHost([
    { path: "list.als", engine: { alloy: {} } },
    { path: "closure.als", engine: { alloy: {} }, timeoutSeconds: 5 },
    { path: "list.als", engine: { alloy: { simulate: { traces: 1, depth: 1 } } } },
  ]);
  assert.ok(commands && timeout && foreign);

  const result = commands.json();
  assert.match(result.version, /^6\.\d+/);
  assert.deepEqual(
    result.commands.map((c: any) => [c.name, c.type, c.scope, c.outcome]),
    [
      ["cycle", "run", 4, "unsatisfiable_within_scope"],
      ["noSelfLoop", "check", 5, "no_counterexample_within_scope"],
    ],
  );

  assert.equal(timeout.json().verdict, "timeout");

  assert.equal(foreign.isError, true);
  assert.match(foreign.text, /engine\.alloy\.simulate: unknown field/);
});

test("verify through the host: Lean", { skip: missing.lean }, async () => {
  const [clean, axiom, sorry, foreign] = await verifyThroughHost([
    { path: "proofs.lean", engine: { lean: { theorems: ["add_zero'", "em'"] } } },
    { path: "proofs.lean", engine: { lean: { theorems: ["cheat"] } } },
    { path: "proofs.lean", engine: { lean: { theorems: ["holey"] } } },
    { path: "proofs.lean", engine: { lean: { theorems: ["holey"], command: "holey" } } },
  ]);
  assert.ok(clean && axiom && sorry && foreign);

  const ok = clean.json();
  assert.match(ok.version, /^Lean \(version 4\./);
  assert.equal(ok.verdict, "proved");
  assert.deepEqual(ok.axioms, { "add_zero'": [], "em'": ["propext", "Classical.choice", "Quot.sound"] });

  const extra = axiom.json();
  assert.equal(extra.verdict, "proved_assuming_axioms");
  assert.deepEqual(extra.extraAxioms, ["magic"]);

  const hole = sorry.json();
  assert.equal(hole.verdict, "incomplete");
  assert.deepEqual(hole.axioms, { holey: ["sorryAx"] });

  assert.equal(foreign.isError, true);
  assert.match(foreign.text, /engine\.lean\.command: unknown field/);
});

test("verify names the engine it could not find", async () => {
  const jar = process.env.ALLOY_JAR;
  process.env.ALLOY_JAR = join(engines, "absent.jar");
  try {
    const [absent] = await verifyThroughHost([{ path: "list.als", engine: { alloy: {} } }]);
    assert.ok(absent);
    assert.equal(absent.isError, true);
    assert.match(absent.text, /Alloy is not available: ALLOY_JAR points to .*absent\.jar, which does not exist\./);
  } finally {
    process.env.ALLOY_JAR = jar;
  }
});

test("a host stop during a verify call kills the engine and wakes no one", { skip: missing.tlc }, async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [
      () => fauxAssistantMessage(fauxToolCall("verify", { path: "Big.tla", engine: { tlc: {} } })),
      () => fauxAssistantMessage("never"),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), fixtures, faux);
  await send(host, "Mira", "Check Big.");
  const engines = await until(() => descendants(/tla2tools/).length > 0 && descendants(/tla2tools/), "TLC to run");
  await host.stop();
  await until(() => engines.every((pid) => !alive(pid)), "the engine to die", 3000);
  assert.equal(requests.Mira!.length, 1);
});

test(
  "a running Apalache check ends when its call is aborted, when its agent is stopped and when its host stops",
  { skip: missing.apalache },
  async () => {
    const big = { path: "Big.tla", engine: { apalache: { length: 200, inv: ["TypeOK"] } } };
    const { faux } = scriptedProvider({
      Mira: [() => fauxAssistantMessage(fauxToolCall("verify", big)), () => fauxAssistantMessage("stopped")],
    });
    const host = await startHost(tempDir("apple-pi-state-"), fixtures, faux);
    const running = (what: string) =>
      until(() => descendants(/apalache/).length > 0 && descendants(/apalache/), what, 30_000);
    const ended = (engines: number[], what: string) => until(() => engines.every((pid) => !alive(pid)), what, 5000);
    try {
      const aborted = new AbortController();
      const call = host.call(null, "verify", big, aborted.signal);
      const first = await running("the human's check to run");
      aborted.abort();
      await assert.rejects(call, /aborted/);
      await ended(first, "the engine to end with its aborted call");

      await send(host, "Mira", "Check Big.");
      const second = await running("Mira's check to run");
      await host.stopTrajectory("Mira");
      await ended(second, "the engine to end with its stopped agent");

      const last = host.call(null, "verify", big).catch((error: Error) => error);
      const third = await running("the last check to run");
      await host.stop();
      await ended(third, "the engine to end with its host");
      await last;
    } finally {
      await host.stop();
    }
  },
);

test("an engine process that left its process group ends with its host's stop", async () => {
  const bin = tempDir("apple-pi-engine-");
  const escapedPid = join(bin, "escaped.pid");
  writeFileSync(
    join(bin, "lean"),
    `#!/bin/sh\nperl -e 'use POSIX; setsid(); open my $f, ">", "${escapedPid}"; print $f $$; close $f; exec "sleep", "303"' > /dev/null 2>&1 &\nexec sleep 304\n`,
    { mode: 0o755 },
  );
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const { faux } = scriptedProvider({
    Mira: [
      () =>
        fauxAssistantMessage(
          fauxToolCall("verify", { path: "proofs.lean", engine: { lean: { theorems: ["cheat"] } } }),
        ),
      () => fauxAssistantMessage("never"),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), fixtures, faux);
  let escaped = 0;
  try {
    await send(host, "Mira", "Check the proofs.");
    escaped = await until(
      () => Number(existsSync(escapedPid) && readFileSync(escapedPid, "utf8")),
      "the engine to start",
    );
    await host.stop();
    assert.equal(alive(escaped), false);
  } finally {
    process.env.PATH = path;
    if (escaped && alive(escaped)) process.kill(escaped, "SIGKILL");
  }
});

test("a verify call by a script ends its engine and releases its budget when the script's client goes away", async () => {
  const bin = tempDir("apple-pi-engine-");
  const enginePid = join(bin, "engine.pid");
  writeFileSync(join(bin, "lean"), `#!/bin/sh\necho $$ > ${enginePid}\nexec sleep 305\n`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const verifyCall = `${toolCall("verify")} '{"path":"proofs.lean","engine":{"lean":{"theorems":["cheat"]}}}' &`;
  const { faux } = scriptedProvider({
    Mira: [
      () => fauxAssistantMessage(fauxToolCall("bash", { command: verifyCall })),
      () => fauxAssistantMessage("started"),
    ],
  });
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, fixtures, faux);
  const server = await serve(host, 0, () => {});
  let engine = 0;
  try {
    await send(host, "Mira", "Verify from a script.");
    engine = await until(() => Number(existsSync(enginePid) && readFileSync(enginePid, "utf8")), "the engine to start");
    // The background client can start the engine before its launching shell releases its own slot.
    await until(
      () => rows(stateDir, "SELECT 1 FROM commands WHERE state = 'exited'").length === 1,
      "the launching shell to exit",
    );
    assert.equal(host.state().bash.reserved, 1);
    const [pgid] = rows(stateDir, "SELECT pgid FROM commands")[0]!;
    process.kill(-Number(pgid), "SIGKILL");
    await until(
      () => !alive(engine) && host.state().bash.reserved === 0,
      "the engine to end and its budget to return when its client went away",
      5000,
    );
    await until(
      () => rows(stateDir, "SELECT is_error FROM script_calls WHERE name = 'verify'")[0]?.[0] === 1,
      "the script call to end as an error",
    );
  } finally {
    process.env.PATH = path;
    await host.stop();
    await server.close();
    if (engine && alive(engine)) process.kill(engine, "SIGKILL");
  }
});

test("a verify call waits for the host Bash budget without inference, as a Bash launch does", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [
      () => fauxAssistantMessage(fauxToolCall("verify", { path: "Missing.tla", engine: { tlc: {} } })),
      () => fauxAssistantMessage("done"),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), fixtures, faux);
  host.setBashBudget(0);
  await send(host, "Mira", "Verify.");
  await until(() => host.state().bash.queued === 1, "the verify call to queue");
  assert.equal(
    requests.Mira!.length,
    1,
    "no result and no inference while it waits; the result below is the next request",
  );
  host.setBashBudget(500);
  await until(
    () => requests.Mira!.length === 2 && host.state().trajectories.every((t) => t.state === "idle"),
    "the verify result",
  );
  assert.match(textOf(requests.Mira![1]!.at(-1)), /Missing\.tla/);
  assert.deepEqual(host.state().bash, { reserved: 0, total: 500, queued: 0 });
  await host.stop();
});
