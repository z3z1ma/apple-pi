import { copyCheckpoint } from "../src/checkpoint.ts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decodeAttachment } from "../src/attachments.ts";
import {
  isImageMimeType,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  validateAttachmentSelection,
} from "../src/core/attachments.ts";
import { openStore, restoreDatabase } from "../src/store.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO2XZk0AAAAASUVORK5CYII=",
  "base64",
);
const upload = (name: string, mimeType: string, bytes: Buffer) => ({ name, mimeType, data: bytes.toString("base64") });

test("attachment validation bounds bytes, checks canonical base64 and verifies inline image signatures", () => {
  const imageSamples = [
    ["image/png", png],
    ["image/jpeg", Buffer.from([255, 216, 255, 224])],
    ["image/gif", Buffer.from("GIF89a")],
    ["image/webp", Buffer.from("RIFF0000WEBPVP8 ")],
  ] as const;
  for (const [mimeType, bytes] of imageSamples) {
    assert.ok(isImageMimeType(mimeType));
    assert.deepEqual(decodeAttachment(upload("x", mimeType, bytes)).bytes, bytes);
    assert.throws(() => decodeAttachment(upload("x", mimeType, Buffer.from("not an image"))), /image MIME type/);
  }
  assert.equal(isImageMimeType("image/svg+xml"), false);
  const raw = upload("a.txt", "text/plain", Buffer.from("a"));
  for (const data of ["!!!!", "YQ", "YQ===", "YR==", "Y Q=="]) {
    assert.throws(() => decodeAttachment({ ...raw, data }), /base64/);
  }
  for (const name of ["", "a/b", "a\\b", "a\n.txt"]) {
    assert.throws(() => decodeAttachment({ ...raw, name }), /filename/);
  }
  assert.throws(() => decodeAttachment({ ...raw, mimeType: "text/plain\r\n" }), /MIME type/);
  assert.equal(
    decodeAttachment(upload("limit", "application/octet-stream", Buffer.alloc(MAX_ATTACHMENT_BYTES))).size,
    MAX_ATTACHMENT_BYTES,
  );
  assert.throws(
    () => decodeAttachment(upload("too-large", "application/octet-stream", Buffer.alloc(MAX_ATTACHMENT_BYTES + 1))),
    /10 MiB/,
  );
});

test("attachment selection rejects duplicate, unknown, excessive count and excessive total", () => {
  const lookup = (id: string) =>
    id === "missing" ? undefined : { id, name: id, mimeType: "text/plain", size: MAX_ATTACHMENT_BYTES };
  assert.deepEqual(
    validateAttachmentSelection(["b", "a"], lookup).map((a) => a.id),
    ["b", "a"],
  );
  assert.throws(() => validateAttachmentSelection(["a", "a"], lookup), /Duplicate/);
  assert.throws(() => validateAttachmentSelection(["missing"], lookup), /Unknown/);
  assert.throws(
    () =>
      validateAttachmentSelection(
        Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => `${i}`),
        lookup,
      ),
    /At most/,
  );
  assert.throws(() => validateAttachmentSelection(["a", "b", "c"], lookup), /total/);
});

test("SQLite attachment bytes and message relationships survive a checkpoint and restore", async () => {
  const root = tempDir("attachment-store-");
  const checkpoint = join(root, "checkpoint");
  mkdirSync(checkpoint);
  const store = openStore(join(root, "workspace.db"));
  const attachment = store.putAttachment(upload("photo.png", "image/png", png));
  const second = store.putAttachment(upload("notes.txt", "text/plain", Buffer.from("notes")));
  const ids = JSON.stringify([attachment.id, second.id]);
  const assertRecord = (db: typeof store, task: number, id: number) => {
    assert.deepEqual(db.attachmentMetadata(attachment.id), attachment);
    assert.deepEqual(db.attachment(attachment.id), { ...attachment, bytes: png });
    assert.equal(db.message(id)?.attachments, ids);
    assert.equal(db.taskMessages(task)[0]?.attachments, ids);
    assert.equal(db.pendingDeliveries("a")[0]?.attachments, ids);
  };
  let task: number;
  let id: number;
  try {
    store.claimHost({ id: "host", hostname: "local", pid: 1, state_dir: root }, () => false);
    store.addTrajectory(
      { id: "a", name: "A", started_by: null, cwd: root },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
    task = store.addTask({ title: "attachments", dir: null, parent_id: null, created_by: null }, root).id;
    const message = {
      send_id: "send",
      sender_id: null,
      task_id: task,
      kind: "message" as const,
      body: "photos",
      is_request: false,
      responder_id: null,
      answers: null,
      attachments: ids,
    };
    const audience = [{ trajectory_id: "a", reason: "to" as const, wake: false }];
    assert.throws(() => store.acceptMessage({ ...message, attachments: '["missing"]' }, audience), /Unknown/);
    id = store.acceptMessage(message, audience).id;
    assert.deepEqual(store.acceptMessage(message, audience), { id, accepted: false });
    assertRecord(store, task, id);
    await copyCheckpoint(
      store,
      { id: "cut", host_id: "host", dir: checkpoint, cwd: root, stateDir: root },
      process.env,
      new AbortController().signal,
    );
  } finally {
    store.close();
  }
  const restoredPath = join(root, "restored.db");
  restoreDatabase(checkpoint, restoredPath, root, join(root, "tasks"));
  const restored = openStore(restoredPath);
  try {
    assertRecord(restored, task, id);
  } finally {
    restored.close();
  }
});

test("attachment routes authenticate uploads and serve only verified images inline", async () => {
  const work = tempDir("attachment-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready")],
  });
  const host = await startHost(tempDir("attachment-host-"), work, faux);
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}`, "content-type": "application/json" };
  const endpoint = `${server.url}api/attachments`;
  const post = (body: unknown, auth: Record<string, string> = {}) =>
    fetch(endpoint, { method: "POST", headers: auth, body: JSON.stringify(body) });
  const image = upload("résumé.png", "image/png", png);
  assert.equal((await post(image)).status, 401);
  await send(host, "Mira", "start");
  await settled(host);
  const agentAuth = { authorization: `Bearer ${readFileSync(join(work, "token"), "utf8")}` };
  assert.equal((await post(image, agentAuth)).status, 403);
  assert.equal((await post({ ...image, data: "ZmFrZQ==" }, headers)).status, 400);
  const oversized = { ...image, data: "A".repeat(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 5000) };
  assert.equal((await post(oversized, headers)).status, 413);
  const response = await post(image, headers);
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.deepEqual(Object.keys(metadata).sort(), ["id", "mimeType", "name", "size"]);
  const url = `${endpoint}/${metadata.id}`;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(`${url}/meta`)).status, 401);
  assert.deepEqual(await (await fetch(`${url}/meta`, { headers })).json(), metadata);
  const bytes = await fetch(url, { headers });
  assert.equal(bytes.headers.get("content-type"), "image/png");
  assert.match(bytes.headers.get("content-disposition")!, /^inline;.*r%C3%A9sum%C3%A9.png$/);
  assert.equal(bytes.headers.get("x-content-type-options"), "nosniff");
  assert.match(bytes.headers.get("content-security-policy")!, /sandbox/);
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), png);
  const svg = await (await post(upload("unsafe.svg", "image/svg+xml", Buffer.from("<svg/>")), headers)).json();
  const download = await fetch(`${endpoint}/${svg.id}`, { headers });
  assert.equal(download.headers.get("content-type"), "application/octet-stream");
  assert.match(download.headers.get("content-disposition")!, /^attachment;/);
  assert.equal(await download.text(), "<svg/>");
  assert.equal((await fetch(`${endpoint}/missing`, { headers })).status, 404);
});
