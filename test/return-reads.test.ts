import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openStore } from "../src/store.ts";
import { humanToken, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const tie = Date.parse("2026-01-02");
function seed(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/','2026-01-01');
      INSERT INTO hosts(id,hostname,pid,state_dir,started_at) VALUES ('host','local',1,'/','2026-01-01');
      INSERT INTO messages(id,sender_id,kind,body,created_at) VALUES
        (1,NULL,'message','anonymous','2026-01-01'), (2,NULL,'message','member','2026-01-01'),
        (3,NULL,'message','owner','2026-01-01');
      INSERT INTO message_people(message_id,person_id) VALUES (2,'sam'),(3,'alex');`);
    function complete(id: number, wakes: number[], message?: string, detail?: string, outcome = "suspended") {
      db.prepare(`INSERT INTO coordination_runs(id,trajectory_id,host_id,start_seq,wake_ids,started_at,ended_at)
        VALUES (?,'a','host',0,?,'2026-01-01',?)`).run(
        id,
        JSON.stringify(wakes),
        new Date(tie + Number(id === 1)).toISOString(),
      );
      db.prepare(`INSERT INTO run_completions VALUES (?,?,'null',?,?)`).run(
        id,
        outcome,
        detail ?? null,
        JSON.stringify({ message }),
      );
    }
    complete(1, [1, 2, 3], "shared");
    complete(2, [1, 2], "member");
    complete(3, [1, 3], "owner");
    complete(4, [1], undefined, "Select armed.");
    complete(5, [1], " \n\t");
    complete(6, [1], undefined, "Host stopped.", "interrupted");
    complete(7, [1], undefined, "Provider unavailable", "failure");
    complete(8, [1], undefined, "Run aborted.", "cancelled");
  } finally {
    db.close();
  }
}

test("individual receipts and forward-only marks survive reopen, use finish order and combine with legacy marks", () => {
  const path = join(tempDir("read-returns-"), "workspace.db");
  const store = openStore(path);
  try {
    seed(path);
    assert.deepEqual(
      store.workReturns().rows.map((r) => r.run_id),
      [1, 7, 3, 2],
    );
    assert.equal(store.workReturn(4)?.body, "Select armed.");
    assert.equal(store.readReturns(4, true), false);
    assert.equal(store.readReturns(1, false), true);
    assert.equal(store.readReturns(1, false), true);
    assert.deepEqual(store.catchUpSummary(0, 0), { count: 3, latest: 1 });
    assert.deepEqual(
      store.workReturns(undefined, tie, 3).rows.map((r) => r.unread),
      [0, 1, 0, 0],
    );
    assert.deepEqual(
      store.workReturns(7, 0, 0, true).rows.map((r) => r.run_id),
      [3, 2],
    );
    assert.equal(store.readReturns(3, true), true);
    assert.equal(store.readReturns(2, true), true);
  } finally {
    store.close();
  }
  const reopened = openStore(path);
  try {
    assert.deepEqual(
      reopened.workReturns(undefined, 0, 0, true).rows.map((r) => r.run_id),
      [7],
    );
    assert.deepEqual(reopened.catchUpSummary(0, 0), { count: 1, latest: 1 });
    assert.deepEqual(reopened.catchUpSummary(tie, 7), { count: 0, latest: 1 });
  } finally {
    reopened.close();
  }
});

test("member and owner only see their own wakes and read a shared reply independently", async () => {
  const home = tempDir("read-users-");
  const roster = join(home, "people.json");
  writeFileSync(
    roster,
    JSON.stringify({
      users: [
        { id: "sam", name: "Sam" },
        { id: "alex", name: "Alex", role: "owner" },
      ],
    }),
  );
  const old = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(home, tempDir("read-work-"), scriptedProvider({}).faux).finally(() => {
    if (old === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = old;
  });
  seed(host.store.path);
  const server = await serve(host, 0, () => {});
  async function viewer(person: string) {
    const token = await humanToken({ url: server.url, launch: () => server.launch(undefined, person) });
    return (suffix: string, body?: object) =>
      fetch(`${server.url}api/returns${suffix}`, {
        headers: { authorization: `Bearer ${token}` },
        ...(body && { method: "POST", body: JSON.stringify(body) }),
      });
  }
  const sam = await viewer("sam");
  const alex = await viewer("alex");
  assert.equal((await sam("/read", { runId: 3, all: true })).status, 404);
  assert.equal((await sam("/read", { runId: 1, all: "false" })).status, 400);
  assert.equal((await sam("/read", { runId: 1, all: false, person: "alex" })).status, 200);
  assert.deepEqual(await (await sam("/summary")).json(), { count: 1, latest: 1 });
  assert.deepEqual(await (await alex("/summary")).json(), { count: 2, latest: 1 });
  const page = (await (await sam("?unread=1")).json()) as ReturnType<typeof host.store.workReturns>;
  assert.deepEqual(
    page.rows.map((r) => r.run_id),
    [2],
  );
  assert.equal((await sam("/read", { runId: 1, all: true })).status, 200);
  assert.deepEqual(await (await sam("/summary")).json(), { count: 0, latest: 1 });
});
