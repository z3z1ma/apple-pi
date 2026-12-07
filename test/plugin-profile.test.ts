import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { profileProblem } from "../extensions/profile.ts";

const enabled = { compaction: { enabled: false }, cacheWarming: "off" } as const;
function check(settings: unknown, mode = "tui", file: string | undefined = "/tmp/native-record.jsonl") {
  const api = { getSettings: () => settings } as ExtensionAPI;
  const ctx = { mode, sessionManager: { getSessionFile: () => file } } as ExtensionContext;
  return profileProblem(api, ctx);
}

test("native profile is opt-in and refuses unsupported modes and settings", () => {
  assert.equal(check(enabled), undefined);
  assert.equal(check(enabled, "rpc"), undefined);
  assert.match(check(enabled, "print")!, /interactive/);
  assert.match(check(enabled, "json")!, /interactive/);
  assert.match(check(enabled, "tui", "")!, /persistent/);
  assert.match(check({})!, /compaction/);
  assert.match(check({ ...enabled, compaction: { enabled: true } })!, /compaction/);
  assert.match(check({ ...enabled, cacheWarming: "idle" })!, /cacheWarming/);
});
