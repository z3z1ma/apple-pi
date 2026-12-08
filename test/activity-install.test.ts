import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  realpathSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { install } from "../examples/activity/install.ts";

test("install publishes only the configured files in the owner home and refuses overwrites", () => {
  const root = mkdtempSync(join(tmpdir(), "activity 'space'-"));
  try {
    const home = join(root, "owner"),
      config = join(root, "config.json"),
      inbox = join(root, "inbox.sqlite");
    mkdirSync(home);
    writeFileSync(config, JSON.stringify({ inbox, intervalMs: 60000, retentionDays: 30, sources: {} }));
    install(config, home, "5");
    const view = JSON.parse(readFileSync(join(home, "instruments/activity.json"), "utf8"));
    assert.equal(view.data.feed.args[0], process.execPath);
    assert.equal(view.data.feed.args[2], realpathSync(config));
    assert.deepEqual(view.data.related.params, ["5"]);
    assert.equal(statSync(join(home, "services/inbox-retention")).mode & 0o777, 0o700);
    assert.equal(existsSync(join(home, "services/activity-slack")), false);
    const db = new DatabaseSync(inbox, { readOnly: true });
    try {
      assert.equal(db.prepare("select count(*) n from review_dispositions").get()!.n, 0);
    } finally {
      db.close();
    }
    assert.throws(() => install(config, home, "5"), /already installed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
