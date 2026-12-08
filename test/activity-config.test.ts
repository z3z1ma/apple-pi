import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readConfig } from "../examples/activity/config.ts";
import { install } from "../examples/activity/install.ts";
import { main } from "../examples/activity/collect.ts";
import { Inbox } from "../examples/activity/inbox.ts";

const common = {
  sourceKey: "fixture",
  policyVersion: "1",
  initialCutoff: "2026-01-01T00:00:00Z",
  approvedUntil: "2030-01-01T00:00:00.000Z",
  pageSize: 10,
  maxPages: 2,
  timeoutMs: 1000,
};
test("installer and collector reject invalid/duplicate feed configs before side effects", async () => {
  const root = mkdtempSync(join(tmpdir(), "activity-config-"));
  try {
    const config = join(root, "config.json"),
      home = join(root, "owner"),
      inbox = join(root, "inbox.sqlite");
    mkdirSync(home);
    const github = { ...common, account: "fixture", gh: join(root, "never-execute") };
    const cases = [
      { github, atlassian: { ...common, site: "https://fixture.atlassian.net" } },
      { github: { ...github, account: "" } },
      { github, extra: {} },
      { github: { ...github, approvedUntil: "not-a-date" } },
      { github: { ...github, pageSize: 0 } },
    ];
    for (const sources of cases) {
      writeFileSync(config, JSON.stringify({ inbox, intervalMs: 60000, retentionDays: 30, sources }));
      assert.throws(() => readConfig(config), { code: "invalid_config" });
      assert.throws(() => install(config, home, "1"), { code: "invalid_config" });
      await assert.rejects(main(config, "github"), { code: "invalid_config" });
      assert.equal(existsSync(inbox), false);
      assert.equal(existsSync(join(home, "services")), false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("wrong adapter binding cannot alter a durable source or publish wrappers", async () => {
  const root = mkdtempSync(join(tmpdir(), "activity-binding-"));
  try {
    const config = join(root, "config.json"),
      home = join(root, "owner"),
      path = join(root, "inbox.sqlite");
    mkdirSync(home);
    const inbox = new Inbox(path);
    inbox.registerSource({ ...common, adapter: "slack-attention", scopeFingerprint: "fixture-scope", mode: "list" });
    const before = inbox.getSource(common.sourceKey);
    inbox.close();
    writeFileSync(
      config,
      JSON.stringify({
        inbox: path,
        intervalMs: 60000,
        retentionDays: 30,
        sources: { github: { ...common, account: "fixture", gh: join(root, "never-execute") } },
      }),
    );
    assert.throws(() => install(config, home, "1"), { code: "source_config_changed" });
    await assert.rejects(main(config, "github"), { code: "source_config_changed" });
    const after = new Inbox(path);
    try {
      assert.deepEqual(after.getSource(common.sourceKey), before);
    } finally {
      after.close();
    }
    assert.equal(existsSync(join(home, "services")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("changed provider scope cannot poison an existing source or wake for its pending rows", async () => {
  const root = mkdtempSync(join(tmpdir(), "activity-scope-"));
  try {
    const config = join(root, "config.json"),
      path = join(root, "inbox.sqlite");
    const inbox = new Inbox(path);
    inbox.registerSource({ ...common, adapter: "slack-attention", scopeFingerprint: "different-scope", mode: "list" });
    inbox.commitPage(common.sourceKey, 0, {
      items: [
        {
          eventId: "fixture",
          revision: "1",
          conversationKey: "c",
          occurredAt: common.initialCutoff,
          kind: "slack.fixture",
          title: "fixture",
          excerpt: "fixture",
          direct: false,
        },
      ],
      nextCursor: "opaque",
      more: false,
    });
    const before = inbox.getSource(common.sourceKey);
    inbox.close();
    writeFileSync(
      config,
      JSON.stringify({
        inbox: path,
        intervalMs: 60000,
        retentionDays: 30,
        sources: {
          slack: {
            ...common,
            workspace: "T123",
            sessionPath: join(root, "unused"),
            browserProfilePath: join(root, "unused-profile"),
          },
        },
      }),
    );
    const lines: string[] = [];
    const log = console.log;
    console.log = (line) => lines.push(line);
    try {
      await assert.rejects(
        main(config, "slack", {
          async readFeed() {
            assert.fail("scope mismatch must precede reading");
          },
        }),
        { code: "setup_failed_slack" },
      );
    } finally {
      console.log = log;
    }
    assert.deepEqual(lines, []);
    const after = new Inbox(path);
    try {
      assert.deepEqual(after.getSource(common.sourceKey), before);
    } finally {
      after.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
