import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { createContexts } from "../src/context.ts";
import { openStore } from "../src/store.ts";
import { createWriter } from "../src/writer.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "writer-test-"));
  const path = join(root, "workspace.db");
  const store = openStore(path);
  t.after(() => {
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  store.claimHost({ id: "owner", hostname: "test", pid: process.pid, state_dir: root }, () => false);
  for (const id of ["A", "B"])
    store.addTrajectory(
      { id, name: id, started_by: null, cwd: root },
      { messages: [], base_seq: -1, note: null, origin: "start" },
    );
  const input = {
    host_id: "owner",
    trajectory_id: "A",
    model: "test",
    leaf_entry_id: null,
    stack_version_id: store.latestStackVersion("A").id,
    through_seq: -1,
    readings: "reading",
    effort: "off",
    context_tokens: 1,
    request_sha256: "hash",
    retainReadings: true,
  };
  const entry = {
    type: "message" as const,
    id: "response",
    timestamp: new Date().toISOString(),
    parentId: null,
    message: fauxAssistantMessage("Hi 🌞"),
  };
  return { store, path, root, input, entry };
}

test("writer acknowledges ordered commits, isolates bad jobs, drains and rejects stale owners", async (t) => {
  const { store, path, input, entry } = fixture(t);
  const before = store.trajectorySummaries();
  const writer = createWriter(store, "owner", process.env);
  try {
    const id = await writer.inference(input);
    const wire = writer.wire(id, "wire");
    const invalid = writer.append("A", 0, [entry], [999, "error", "wrong inference"]);
    const append = writer.append("A", 0, [entry], [id, "stop", null]);
    await assert.rejects(invalid, /Missing response/);
    await wire;
    const receipt = await append;
    assert.equal(store.inferenceRequest(id)?.wire_sha256, "wire");
    assert.equal(store.entries("A").length, 1);
    assert.equal(store.transcriptBytes("A"), Buffer.byteLength(receipt.text));
    const after = store.trajectorySummaries();
    assert.equal(after[0]!.last_text, "Hi 🌞");
    assert.equal(after[0]!.inference?.stop_reason, "stop");
    assert.equal(after[1], before[1]);
    assert.equal(writer.metrics().maxBatch, 3);
    const lock = new DatabaseSync(path);
    try {
      lock.exec("BEGIN IMMEDIATE");
      const waiting = writer.wire(id, "latest");
      await delay(40);
      assert.equal(writer.metrics().running, 1);
      assert.equal(store.inferenceRequest(id)?.wire_sha256, "wire");
      lock.exec("ROLLBACK");
      await waiting;
    } finally {
      lock.close();
    }
    store.markHostStopped("owner", "deliberate");
    await assert.rejects(writer.wire(id, "too late"), /no longer owns/);
    assert.equal(store.inferenceRequest(id)?.wire_sha256, "latest");
  } finally {
    await writer.close();
  }
  await assert.rejects(writer.inference(input), /closed/);
});

test("backlog is bounded and shutdown drains accepted jobs before releasing the writer", async (t) => {
  const { store, input } = fixture(t);
  const id = store.addInference(input);
  const writer = createWriter(store, "owner", process.env);
  const jobs = Array.from({ length: 256 }, (_, i) => writer.wire(id, String(i)));
  await assert.rejects(writer.wire(id, "overflow"), /backlog/);
  await Promise.all([...jobs, writer.close()]);
  assert.equal(store.inferenceRequest(id)?.wire_sha256, "255");
  assert.equal(writer.metrics().completed, 256);
  assert.equal(writer.metrics().rejected, 1);
  assert.equal(writer.metrics().bytes, 0);
});

for (const phase of ["before", "after", "acked"])
  test(`SIGKILL at ${phase} commit boundary preserves atomic response, usage and restart repair`, async (t) => {
    const { store, path, root, input, entry } = fixture(t);
    const contexts = createContexts({ store, root, defaultModel: "faux", defaultEffort: "off" });
    const trajectory = store.trajectoryById("A")!;
    contexts.writeMissing(trajectory);
    const id = store.addInference(input);
    // Inject a real kill on either side of SQLite COMMIT, without production failpoints.
    const script = `import {DatabaseSync} from 'node:sqlite';
    import {runWriter} from '${new URL("../src/writer.ts", import.meta.url).href}';
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function(sql){
      const commit = sql==='COMMIT';
      if(commit && '${phase}'==='before') process.kill(process.pid,'SIGKILL');
      const result = exec.call(this,sql);
      if(commit && '${phase}'==='after') process.kill(process.pid,'SIGKILL');
      return result;
    };
    runWriter(process.argv[1], 'owner');`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, path], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      serialization: "advanced",
    });
    let acked = false;
    child.on("message", () => {
      acked = true;
      child.kill("SIGKILL");
    });
    const exited = once(child, "exit");
    child.send([{ kind: "append", id: "A", seq: 0, entries: [entry], outcome: [id, "stop", null] }]);
    assert.deepEqual(await exited, [null, "SIGKILL"]);
    assert.equal(acked, phase === "acked");
    const expected = phase === "before" ? 0 : 1;
    const reopened = openStore(path);
    try {
      assert.equal(reopened.entries("A").length, expected);
      assert.equal(reopened.usage("A").responses, expected);
      assert.equal(reopened.trajectorySummaries()[0]!.inference?.stop_reason, expected ? "stop" : null);
      const restored = createContexts({ store: reopened, root, defaultModel: "faux", defaultEffort: "off" });
      restored.writeMissing(reopened.trajectoryById("A")!);
      const mirror = readFileSync(restored.paths(trajectory).transcript, "utf8");
      assert.equal(Buffer.byteLength(mirror), reopened.transcriptBytes("A"));
      assert.equal(mirror, expected ? `${JSON.stringify(reopened.entries("A")[0])}\n` : "");
    } finally {
      reopened.close();
    }
  });

test("an IPC serialization failure rejects the batch without wedging subsequent writes or shutdown", async (t) => {
  const { store, input, entry } = fixture(t);
  const writer = createWriter(store, "owner", process.env);
  try {
    const invalid = { ...entry, invalid: () => {} };
    await assert.rejects(writer.append("A", 0, [invalid]), /clone/i);
    assert.equal(store.entries("A").length, 0);
    assert.ok(await writer.inference(input));
  } finally {
    await writer.close();
  }
});
