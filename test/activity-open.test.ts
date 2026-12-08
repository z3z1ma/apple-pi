import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { main } from "../examples/activity/collect.ts";
import { Inbox } from "../examples/activity/inbox.ts";

function fixture(name: "github" | "atlassian", intervalMs = 10, approvalMs = 10000) {
  const root = mkdtempSync(join(tmpdir(), "activity-open-"));
  const gh = join(root, "gh");
  writeFileSync(gh, "#!/bin/sh\necho fixture-token\n", { mode: 0o700 });
  const src = {
    sourceKey: "fixture",
    policyVersion: "1",
    initialCutoff: new Date(Date.now() - 60000).toISOString(),
    approvedUntil: new Date(Date.now() + approvalMs).toISOString(),
    pageSize: 10,
    maxPages: 2,
    timeoutMs: 1000,
    ...(name === "github" ? { account: "fixture", gh } : { site: "https://fixture.atlassian.net" }),
  };
  const config = join(root, "config.json"),
    path = join(root, "inbox.sqlite");
  writeFileSync(config, JSON.stringify({ inbox: path, intervalMs, retentionDays: 30, sources: { [name]: src } }));
  const inbox = new Inbox(path);
  return {
    src,
    config,
    inbox,
    close() {
      inbox.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
for (const name of ["github", "atlassian"] as const) {
  test(`${name} retries startup 503, then registers verified identity`, { timeout: 5000 }, async (t) => {
    const f = fixture(name);
    t.after(() => f.close());
    const env = { ...process.env };
    process.env.JIRA_EMAIL = "fixture@example.invalid";
    process.env.JIRA_API_TOKEN = "fixture-token";
    t.after(() => {
      for (const key of ["JIRA_EMAIL", "JIRA_API_TOKEN"]) {
        if (env[key] === undefined) delete process.env[key];
        else process.env[key] = env[key];
      }
    });
    const identityUrl =
      name === "github" ? "https://api.github.com/user" : "https://fixture.atlassian.net/_edge/tenant_info";
    let calls = 0,
      poll = 0;
    t.mock.method(globalThis, "fetch", async (url: string) => {
      if (url === identityUrl) {
        assert.equal(f.inbox.getSource(f.src.sourceKey), undefined);
        if (++calls === 1) return new Response("", { status: 503 });
        return Response.json(name === "github" ? { login: "fixture" } : { cloudId: "fixture" });
      }
      poll++;
      assert.equal(f.inbox.getSource(f.src.sourceKey)?.adapter, `${name}-attention`);
      process.emit("SIGTERM");
      throw new Error("stop fixture");
    });
    await main(f.config, name);
    assert.equal(calls, 2);
    assert.equal(poll, 1);
    const row = f.inbox.getSource(f.src.sourceKey)!;
    assert.equal(row.error_code, null);
    assert.equal(row.retry_at, null);
    assert.equal(row.cursor_version, 0);
  });
}
test("unverified existing source row is unchanged during retry and scope failure", { timeout: 5000 }, async (t) => {
  const f = fixture("github");
  t.after(() => f.close());
  f.inbox.registerSource({ ...f.src, adapter: "github-attention", scopeFingerprint: "other-scope", mode: "list" });
  const before = f.inbox.getSource(f.src.sourceKey);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "https://api.github.com/user");
    assert.deepEqual(f.inbox.getSource(f.src.sourceKey), before);
    return ++calls === 1 ? new Response("", { status: 503 }) : Response.json({ login: "fixture" });
  });
  await assert.rejects(main(f.config, "github"), { code: "setup_failed_github" });
  assert.equal(calls, 2);
  assert.deepEqual(f.inbox.getSource(f.src.sourceKey), before);
});
test("permanent identity failures are not retried", { timeout: 5000 }, async (t) => {
  const f = fixture("github");
  t.after(() => f.close());
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response("", { status: 401 });
  });
  await assert.rejects(main(f.config, "github"), { code: "setup_failed_github" });
  assert.equal(calls, 1);
  assert.equal(f.inbox.getSource(f.src.sourceKey), undefined);
});
for (const mode of ["stop", "expiry"] as const) {
  test(`${mode} interrupts setup backoff without source writes`, { timeout: 5000 }, async (t) => {
    const f = fixture("github", 10000, mode === "expiry" ? 300 : 10000);
    t.after(() => f.close());
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
      calls++;
      if (mode === "stop") setTimeout(() => process.emit("SIGTERM"), 25);
      return new Response("", { status: 503 });
    });
    await main(f.config, "github");
    assert.equal(calls, 1);
    assert.equal(f.inbox.getSource(f.src.sourceKey), undefined);
  });
}
