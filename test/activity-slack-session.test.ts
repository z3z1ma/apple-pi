import assert from "node:assert/strict";
import { chmodSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readSlackSession, validSlackSession, type SlackSession } from "../examples/activity/slack-session.ts";
import { tempDir } from "./harness.ts";

const token = "xoxc-synthetic-token-value";
const cookie = "xoxd-synthetic-cookie-value";
const session: SlackSession = {
  version: 1,
  workspaceId: "TDEMO",
  token,
  cookie,
  capturedAt: "2026-01-01T00:00:00.000Z",
};

test("the session jar must be private and refuses links, wrong owners and invalid content", () => {
  const dir = tempDir("slack-session-jar-");
  const path = join(dir, "session.json");
  writeFileSync(path, JSON.stringify(session), { mode: 0o600 });
  assert.deepEqual(readSlackSession(path), session);
  chmodSync(path, 0o644);
  assert.throws(() => readSlackSession(path), /session_file_not_private/);
  chmodSync(path, 0o600);
  assert.throws(() => readSlackSession(path, (process.getuid?.() ?? 0) + 1), /session_file_not_private/);
  const link = join(dir, "linked.json");
  symlinkSync(path, link);
  assert.throws(() => readSlackSession(link), /session_file_not_private/);
  writeFileSync(path, JSON.stringify({ ...session, token: "xoxb-not-a-browser-token" }));
  assert.throws(() => readSlackSession(path), /session_invalid/);
  assert.equal(validSlackSession({ ...session, capturedAt: "2026-01-01" }), false);
});
