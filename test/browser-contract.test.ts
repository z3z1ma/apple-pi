import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostState, HostStreamEvent } from "../src/browser-contract.ts";
import { applyChanges, stateChanges } from "../src/changes.ts";
import { humanToken, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

// Exercise the actual transport: the state endpoint and first stream snapshot agree, then subsequent events
// retain their existing envelope and reconstruct the same state as a fresh read, including a new task and a field.
test("browser state snapshots and deltas have the same wire shape and value", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const signal = AbortSignal.timeout(15000);
  const abort = new AbortController();
  const readState = async (): Promise<HostState> => (await fetch(`${server.url}api/state`, { headers, signal })).json();
  try {
    const response = await fetch(`${server.url}api/events`, {
      headers,
      signal: AbortSignal.any([signal, abort.signal]),
    });
    assert.equal(response.status, 200);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    async function next(): Promise<HostStreamEvent> {
      while (!buffer.includes("\n")) {
        const { done, value } = await reader.read();
        assert.ok(!done, "stream ended before next event");
        buffer += value;
      }
      const end = buffer.indexOf("\n");
      const event = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      return event;
    }
    const first = await next();
    assert.equal(first.type, "state");
    assert.ok("state" in first);
    assert.deepEqual(Object.keys(first), ["type", "state"]);
    assert.deepEqual(first.state, await readState());
    assert.deepEqual(first.state, json(host.state()));
    let state = first.state;
    await host.call(null, "create_task", { title: "Wire contract" });
    host.setBashBudget(123);
    while (!state.tasks.length || state.bash.total !== 123) {
      const event = await next();
      if (event.type !== "state") continue;
      assert.ok("changes" in event, "only the first state should be whole");
      assert.deepEqual(Object.keys(event), ["type", "changes"]);
      assert.deepEqual(Object.keys(event.changes), ["fields", "lists"]);
      state = applyChanges(state, event.changes);
    }
    assert.deepEqual(state, await readState());
    assert.equal(state.tasks[0]?.title, "Wire contract");

    // A reordered ID list, an updated item, removal, insertion, and the non-ID list of views go through
    // the JSON codec without depending on the host's table layout or mutation semantics.
    const task = state.tasks[0]!;
    const before = { ...state, tasks: [task, { ...task, id: 2 }, { ...task, id: 3 }] };
    const after = {
      ...before,
      tasks: [{ ...task, id: 4 }, { ...task, id: 3, title: "Updated" }, task],
      views: [{ trajectory: "t", agent: "a", path: "/v", revision: "r", created: "c", changed: "c", pinned: false }],
    };
    const changes = json(stateChanges(before, after));
    assert.deepEqual(changes, {
      fields: { views: after.views },
      lists: { tasks: { set: after.tasks.slice(0, 2), removed: [2], order: [4, 3, task.id] } },
    });
    assert.deepEqual(applyChanges(before, changes), after);
    assert.deepEqual(stateChanges(after, after), { fields: {}, lists: {} });
  } finally {
    abort.abort();
  }
});
