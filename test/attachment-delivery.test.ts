import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import { call, say, scriptedProvider, settled, startHost, tempDir } from "./harness.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const FILE = Buffer.from([0, 1, 128, 255, 9]);
const blocks = (messages: Message[]) =>
  messages.flatMap((m) => (m.role === "user" && Array.isArray(m.content) ? m.content : []));

function assertAttachments(messages: Message[], fileId: string) {
  const content = blocks(messages);
  assert.deepEqual(
    content.filter((b) => b.type === "image"),
    [{ type: "image", mimeType: "image/png", data: PNG }],
  );
  const text = content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
  assert.ok(!text.includes(PNG));
  assert.ok(!text.includes(FILE.toString("base64")));
  assert.ok(text.includes(`/api/attachments/${fileId}`));
  const match = /Local file: ("[^"\n]+")/.exec(text);
  assert.ok(match);
  const file = JSON.parse(match[1]!) as string;
  assert.deepEqual(readFileSync(file), FILE);
  return file;
}

test("attachment IDs are validated before send or spawn; images and files reach direct, queued and forwarded messages", async () => {
  const state = tempDir("attachment-delivery-");
  const cwd = tempDir("attachment-work-");
  let ids: string[];
  const { faux, requests } = scriptedProvider({
    Mira: [call("spawn", () => ({ name: "Ada", message: "Forwarded", attachments: ids })), say("Done")],
    Ada: [say("Spawn received"), say("Quiet delivery received")],
    Sol: [say("Fork received")],
  });
  const host = await startHost(state, cwd, faux);
  const image = host.store.putAttachment({ name: "pixel.png", mimeType: "image/png", data: PNG });
  const file = host.store.putAttachment({
    name: "binary.dat",
    mimeType: "application/octet-stream",
    data: FILE.toString("base64"),
  });
  ids = [image.id, file.id];

  await assert.rejects(
    host.call(null, "spawn", { name: "Ghost", message: "bad", attachments: ["../../arbitrary"] }),
    /Unknown attachment/,
  );
  assert.equal(
    host.state().trajectories.some((t) => t.name === "Ghost"),
    false,
  );
  await assert.rejects(
    host.call(null, "send", { to: ["Mira"], message: "bad", attachments: [image.id, image.id] }),
    /Duplicate/,
  );
  await host.call(null, "send", { to: ["Mira"], message: "Look", attachments: ids });
  await settled(host);
  const sourcePath = assertAttachments(requests.Mira![0]!, file.id);
  const spawnedPath = assertAttachments(requests.Ada![0]!, file.id);
  assert.notEqual(sourcePath, spawnedPath);
  assert.equal(host.state().trajectories.find((t) => t.name === "Ada")?.purpose, "Forwarded");

  const delivered = host
    .entries("Mira")
    .find(({ entry }) => entry.type === "custom_message" && entry.customType === "human")!;
  await host.call(null, "fork", { name: "Sol", from: "Mira", entry: delivered.entry.id, message: "Continue" });
  await settled(host);
  assert.equal(assertAttachments(requests.Sol![0]!, file.id), sourcePath);

  rmSync(dirname(spawnedPath), { recursive: true });
  await host.call(null, "send", { to: ["Ada"], message: "Queued", quiet: true, attachments: ids });
  await host.call(null, "send", { to: ["Ada"], message: "Wake" });
  await settled(host);
  const queued = blocks(requests.Ada![1]!)
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const paths = [...queued.matchAll(/Local file: ("[^"\n]+")/g)].map((m) => JSON.parse(m[1]!) as string);
  assert.equal(paths.length, 2);
  assert.notEqual(paths[1], spawnedPath);
  assert.deepEqual(readFileSync(paths[1]!), FILE);

  await host.call(null, "task_create", { title: "Evidence" });
  await host.call(null, "send", { task: 1, message: "Only a task record", attachments: ids });
  assert.equal(host.store.taskMessages(1).at(-1)?.attachments, JSON.stringify(ids));
});
