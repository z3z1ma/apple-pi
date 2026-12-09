import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openStore } from "../src/store.ts";
import {
  call,
  contextPath,
  humanToken,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

const DERIVED = ["lineage", "entry_usage", "usage_totals"];

test("an edit records the entries it dropped, a fork's file holds only its own entries, the wire hash is kept and served, and derived tables rebuild from the record without refusing the database", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const trim = join(work, "trim.cjs");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(
    trim,
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify([s[0], s[1]]));`,
  );
  let host: Awaited<ReturnType<typeof startHost>>;
  const { faux, wire } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo DROPPED-NOISE" }),
      call("bash", (messages) => ({ command: `node ${trim} ${contextPath(messages)}` })),
      call("fork", () => ({ name: "Kid", from: "Mira", entry: host.entries("Mira").at(-1)!.entry.id, message: "go" })),
      say("done"),
    ],
    Kid: [
      call("fork", () => ({
        name: "Grandkid",
        from: "Kid",
        entry: host.entries("Kid").at(-1)!.entry.id,
        message: "go",
      })),
      say("kid done"),
    ],
    Grandkid: [say("grandkid done")],
  });
  host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Begin.");
    await settled(host);

    const dropped = rows(
      stateDir,
      `SELECT t.role, t.entry LIKE '%DROPPED-NOISE%' FROM dropped_entries d JOIN stack_versions v ON v.id = d.stack_version_id
       JOIN transcript t ON t.trajectory_id = v.trajectory_id AND t.seq = d.seq WHERE v.origin = 'edit' ORDER BY d.seq`,
    );
    assert.ok(
      dropped.some(([role, noise]) => role === "toolResult" && noise === 1),
      JSON.stringify(dropped),
    );

    const grandkid = host.store.trajectory("Grandkid")!;
    const file = readFileSync(join(host.agentsRoot, grandkid.id, "transcript.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).seq);
    assert.equal(file[0], grandkid.parent_seq! + 1, "the file starts after the cut");
    assert.equal(host.entries("Grandkid")[0]!.seq, 0, "the transcript view holds the whole");

    for (const name of ["Mira", "Kid", "Grandkid"]) {
      const kept = host.store.inferences(name).map((inference) => host.dispatched(inference.id)!.wire);
      assert.deepEqual(kept, wire[name], `${name}: each inference keeps the sha256 of the payload handed to the SDK`);
    }
    const [inference] = host.store.inferences("Mira");
    assert.ok(inference);
    const response = await fetch(`${server.url}api/inferences/${inference.id}/stack`, {
      headers: { authorization: `Bearer ${await humanToken(server)}` },
    });
    assert.equal(response.headers.get("x-request-sha256"), host.dispatched(inference.id)!.recorded);
    assert.equal(response.headers.get("x-wire-sha256"), wire.Mira![0]);
    const [responses, input] = rows(stateDir, "SELECT responses, input_tokens FROM usage WHERE name = 'Mira'")[0]!;
    const sums =
      "SELECT count(*), coalesce(sum(json_extract(e.entry, '$.message.usage.input')), 0) FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = 'Mira' AND e.role = 'assistant'";
    assert.deepEqual([responses, input], rows(stateDir, sums)[0], "the running totals equal the sums over the entries");
  } finally {
    await server.close();
    await host.stop();
  }

  const path = join(stateDir, "workspace.db");
  const snapshot = () => {
    const db = new DatabaseSync(path, { readOnly: true });
    const all = DERIVED.map((table) =>
      db
        .prepare(`SELECT * FROM ${table} ORDER BY 1, 2`)
        .all()
        .map((row) => JSON.stringify(row, (_, v) => (typeof v === "number" ? Math.round(v * 1e9) / 1e9 : v))),
    );
    db.close();
    return all;
  };
  const original = snapshot();
  assert.ok(original.every((table) => table.length > 0));
  for (const change of [
    "DROP TABLE lineage; DROP TABLE entry_usage; DROP TABLE usage_totals; DROP TABLE derived;",
    "UPDATE derived SET schema_id = 0;",
  ]) {
    const db = new DatabaseSync(path);
    db.exec(change);
    db.close();
    openStore(path).close();
    assert.deepEqual(snapshot(), original, change);
  }
});

test("score delivery lookup retains the first entry when a reused lane and entry ID coincide", () => {
  const store = openStore(":memory:");
  try {
    const add = (id: string) => {
      store.addTrajectory(
        { id, name: "Kit", started_by: null, cwd: "/" },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
      const { id: messageId } = store.acceptMessage(
        {
          send_id: null,
          sender_id: null,
          task_id: null,
          kind: "message",
          body: id,
          is_request: false,
          responder_id: null,
          answers: null,
        },
        [{ trajectory_id: id, reason: "to", wake: true }],
      );
      return messageId;
    };
    const from = Date.now() - 60_000;
    const entry = (messageId: number, at: number) => ({
      type: "custom_message" as const,
      customType: "human",
      id: "same-entry",
      parentId: null,
      timestamp: new Date(at).toISOString(),
      content: "Hello",
      display: true,
      details: { messageId },
    });
    const first = add("old");
    store.addEntry("old", 0, entry(first, from + 1000));
    store.retire(["old"]);
    const second = add("new");
    store.addEntry("new", 0, entry(second, from + 2000));
    const score = store.score({ from, to: Date.now() + 1000 }, 100, 1);
    assert.equal(score.entries.length, 2);
    assert.equal(score.marks.find((mark) => mark.kind === "said")?.entry?.at, from + 1000);
  } finally {
    store.close();
  }
});
