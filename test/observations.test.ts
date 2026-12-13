import assert from "node:assert/strict";
import { test } from "node:test";
import {
  call,
  humanToken,
  rows,
  toolCall,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

test("observations are append-only attributed context, linked references, and no message or wake", async () => {
  const state = tempDir("apple-pi-state-");
  const body = "A finding.\n\nExact text.\n";
  const refs = ["file:/w/a path.ts@sha256:ab#L1-L9", "trajectory:kit"];
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("task_join", { task: 1 }),
      call("observe", { body, subject: "task:2", refs }),
      call("bash", { command: `${toolCall("observe")} '${JSON.stringify({ body: "From a script" })}'` }),
      call("task_join", { task: 2 }),
      say("Done"),
    ],
  });
  const host = await startHost(state, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "task_create", { title: "Work" });
    await host.call(null, "task_create", { title: "Subject" });
    await host.call(null, "spawn", { name: "Kit", message: "" });
    await send(host, "Mira", "Record findings.");
    await settled(host);
    const before = rows(state, "SELECT count(*) FROM messages");
    const result = await host.call(null, "observe", { body: "Human note", subject: "trajectory:kit" });
    assert.equal(result.ref, "observation:3");
    await assert.rejects(host.call(null, "observe", { body: "Bad", refs: ["not a ref"] }), /not a reference/);
    await assert.rejects(host.call(null, "observe", { body: "  " }), /nonempty/);
    assert.deepEqual(rows(state, "SELECT count(*) FROM messages"), before);
    assert.equal(requests.Kit?.length ?? 0, 0);
    assert.deepEqual(
      rows(
        state,
        `SELECT o.body,o.subject,o.refs,a.name,o.source_entry_id IS NOT NULL,o.script_call_id IS NOT NULL,o.focused_task_id,o.context_inference_id IS NOT NULL FROM observations o LEFT JOIN trajectories a ON a.id=o.author_id ORDER BY o.id`,
      ),
      [
        [body, "task:2", JSON.stringify(refs), "Mira", 1, 0, 1, 1],
        ["From a script", null, "[]", "Mira", 0, 1, 1, 1],
        ["Human note", "trajectory:kit", "[]", null, 0, 0, null, 0],
      ],
    );
    assert.deepEqual(
      rows(
        state,
        `SELECT from_key,relation,to_ref,to_revision,to_fragment FROM links WHERE from_kind='observation' ORDER BY id`,
      ),
      [
        ["1", "about", "task:2", null, null],
        ["1", "cites", refs[0], "sha256:ab", "L1-L9"],
        ["1", "cites", "trajectory:Kit", null, null],
        ["3", "about", "trajectory:Kit", null, null],
      ],
    );
    const observation = host.store.observations(undefined, 1)[0];
    assert.ok(observation);
    assert.equal(observation.body, body);
    assert.equal(observation.focused_task_id, 1);
    assert.ok(observation.model);
    assert.deepEqual(
      host.store.observations(3).map((o) => o.id),
      [2, 1],
    );
    const token = await humanToken(server);
    const read = (path: string) =>
      fetch(`${server.url}api/observations${path}`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await (await read("/1")).json()).body, body);
    assert.deepEqual(
      (await (await read("?before=3")).json()).map((o: any) => o.id),
      [2, 1],
    );
    assert.equal((await read("/999")).status, 404);
    await assert.rejects(
      host.call(null, "introspect", { query: "UPDATE observations SET body='changed'" }),
      /read.?only|authorized|prohibited|denied/i,
    );
  } finally {
    await host.stop();
    await server.close();
  }
});
