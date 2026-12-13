import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readAmbient, withAmbient } from "../src/ambient.ts";
import { call, contextPath, rows, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

const humanKey = "apple-pi:ambient:AGENTS.md";
const sharedKey = "apple-pi:ambient:INVARIANTS.md";

test("bounded UTF-8 observations are exact, reject invalid revisions and strip stale reserved sections", () => {
  const root = tempDir("apple-pi-ambient-");
  const human = join(root, "AGENTS.md"),
    shared = join(root, "INVARIANTS.md");
  const content = "🌱".repeat(1024);
  writeFileSync(human, content);
  writeFileSync(shared, Buffer.from([0xff]));
  const [h, c] = readAmbient(root);
  assert.ok(h && c);
  const { section, ...source } = h;
  assert.ok(section?.endsWith(content));
  assert.deepEqual(source, {
    path: human,
    file: "AGENTS.md",
    status: "accepted",
    bytes: 4096,
    sha256: createHash("sha256").update(content).digest("hex"),
    text: content,
  });
  assert.equal(c.status, "rejected");
  const stack = withAmbient(
    [
      { role: "system", content: "original", sections: { [humanKey]: "stale" }, timestamp: 1 },
      { role: "system", content: "", sections: { [sharedKey]: null }, timestamp: 2 },
    ],
    [h, c],
  );
  assert.match(JSON.stringify(stack[0]), /takes precedence/);
  assert.match(JSON.stringify(stack[0]), /not valid UTF-8/);
  assert.doesNotMatch(JSON.stringify(stack), /stale/);
  assert.deepEqual((stack[1] as any).sections, {});
  writeFileSync(human, content + "x");
  assert.match(JSON.stringify(readAmbient(root)[0]), /4097 bytes exceeds/);
  rmSync(shared);
  symlinkSync(human, shared);
  assert.equal(readAmbient(root)[1]!.status, "rejected");
  rmSync(shared);
  mkdirSync(shared);
  assert.equal(readAmbient(root)[1]!.status, "rejected");
});

test("ambient context reloads every inference, never enters editable stack, is recorded per base and survives restart", async () => {
  const state = tempDir("apple-pi-state-"),
    root = tempDir("apple-pi-root-"),
    elsewhere = tempDir("apple-pi-other-");
  const human = join(root, "AGENTS.md"),
    shared = join(root, "INVARIANTS.md");
  writeFileSync(human, "human revision one\n");
  writeFileSync(shared, "first invariant\n");
  writeFileSync(join(elsewhere, "AGENTS.md"), "other marker");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", (messages) => ({
        command: `node -e 'const fs=require("fs"),p=process.argv[1],s=JSON.parse(fs.readFileSync(p)); if(JSON.stringify(s).includes("first invariant")) throw Error("ambient leaked"); s[0].sections["${humanKey}"]="stale forged"; fs.writeFileSync(p,JSON.stringify(s)); fs.writeFileSync(process.argv[2],"second invariant");' ${JSON.stringify(contextPath(messages))} ${JSON.stringify(shared)}`,
      })),
      say("done"),
      say("new turn"),
      say("removed"),
    ],
    Other: [say("other done")],
    Forked: [say("fork done")],
  });
  let host = await startHost(state, root, faux);
  await send(host, "Mira", "begin");
  await settled(host);
  assert.equal(requests.Mira!.length, 2);
  assert.match(JSON.stringify(requests.Mira![0]![0]), /first invariant/);
  assert.match(JSON.stringify(requests.Mira![1]![0]), /second invariant/);
  assert.doesNotMatch(JSON.stringify(requests.Mira![1]![0]), /stale forged/);
  assert.equal(JSON.parse(readFileSync(contextPath(requests.Mira![1]!)!, "utf8"))[0].sections[sharedKey], undefined);
  writeFileSync(human, "Z".repeat(4097));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(requests.Mira!.length, 2, "edits do not wake idle agents");
  await host.call(null, "spawn", { name: "Other", cwd: elsewhere, message: "check" });
  await settled(host);
  assert.match(JSON.stringify(requests.Other![0]![0]), /other marker/);
  assert.doesNotMatch(JSON.stringify(requests.Other![0]![0]), /4097 bytes exceeds|second invariant/);
  const cut = host.entries("Mira").find(({ entry }) => entry.type === "message" && entry.message.role === "assistant")!;
  await host.call(null, "fork", {
    name: "Forked",
    from: "Mira",
    entry: cut.entry.id,
    message: "check current ambient",
  });
  await settled(host);
  assert.match(JSON.stringify(requests.Forked![0]![0]), /4097 bytes exceeds/);
  assert.match(JSON.stringify(requests.Forked![0]![0]), /second invariant/);
  assert.doesNotMatch(JSON.stringify(requests.Forked![0]![0]), /first invariant/);
  assert.doesNotMatch(JSON.stringify(requests.Other![0]![0]), /first invariant|ZZZZZZ/);
  await send(host, "Mira", "check rejection");
  await settled(host);
  assert.match(JSON.stringify(requests.Mira![2]![0]), /rejected/);
  const first = host.dispatched(1)!;
  assert.deepEqual(JSON.parse(JSON.stringify(first.stack)), JSON.parse(JSON.stringify(requests.Mira![0])));
  assert.equal(first.sha256, first.recorded);
  const observations = rows(state, "SELECT snapshot FROM ambient_contexts ORDER BY inference_id").map(([s]) =>
    JSON.parse(s),
  );
  assert.equal(observations[0][0].text, "human revision one\n");
  assert.equal(observations[1][1].text, "second invariant");
  assert.equal(observations[2][0].text, "other marker");
  assert.equal(observations[3][0].status, "rejected");
  await host.stop();
  rmSync(human);
  rmSync(shared);
  host = await startHost(state, root, faux);
  assert.deepEqual(host.dispatched(1), first);
  await send(host, "Mira", "files absent");
  await settled(host);
  assert.doesNotMatch(JSON.stringify(requests.Mira![3]![0]), /first invariant|second invariant|stale forged/);
  assert.equal((requests.Mira![3]![0] as any).sections[humanKey], undefined);
  assert.equal((requests.Mira![3]![0] as any).sections[sharedKey], undefined);
});
