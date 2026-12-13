import assert from "node:assert/strict";
import { test } from "node:test";
import { remoteRows, type RosterAgent } from "../src/ui/remote-roster.ts";
import { network } from "./network-fixture.ts";

test("remote leave belongs to one directory and never inflates live branch counts or search results", () => {
  const root: RosterAgent = { id: "a", name: "Root", cwd: "/a/work", state: "idle", visibility: "private" };
  const child = { ...root, id: "b", name: "Child", parent: "a", hidden: true, archived: true, unread: 4 };
  const other = { ...child, id: "c", name: "Other", cwd: "/b/work" };
  const all = [root, child, other];
  const opened = new Set<string>();
  const folds = (key: string, reveal: boolean, fallback = true) => reveal || fallback || opened.has(key);
  const rows = () => remoteRows("box", [root], child.id, folds, false, all);
  const [dir, parent, leave, second, secondLeave] = rows();
  assert.ok(dir?.kind === "directory");
  assert.equal(dir.label, root.cwd);
  assert.equal(dir.leave, 1);
  assert.ok(dir.fold.totals.current);
  assert.equal(dir.fold.totals.unread, 0);
  assert.ok(parent?.kind === "agent" && !parent.fold);
  assert.ok(leave?.kind === "leave");
  assert.ok(leave.fold.totals.current);
  assert.ok(!leave.fold.open);
  assert.ok(second?.kind === "directory");
  assert.equal(second.label, other.cwd);
  assert.equal(second.leave, 1);
  assert.ok(secondLeave?.kind === "leave" && !secondLeave.fold.open);
  opened.add(leave.key);
  assert.deepEqual(
    rows().map((r) => r.key),
    [dir.key, parent.key, leave.key, "box/b", second.key, secondLeave.key],
  );
  const filtered = remoteRows("box", [child], undefined, folds, true, all);
  assert.deepEqual(
    filtered.map((r) => r.key),
    [dir.key, "box/b"],
  );
});

test("folding a remote directory hides Leave, even with only archived agents; reopening permits restore", async (t) => {
  const { page, row, remote } = await network(t);
  const roster = page.locator('[data-remote-host="devbox"]');
  const agent = roster.locator(row);
  const directory = roster.locator(".directory-heading button");
  const leave = roster.getByRole("button", { name: `Leave on devbox · ${remote.host.cwd} · 1`, exact: true });
  await agent.locator(".purpose").waitFor();
  await agent.click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Leave/ }).click();
  await leave.waitFor();
  assert.equal(await leave.getAttribute("aria-expanded"), "false");
  assert.equal(await agent.count(), 0);
  await directory.click();
  await leave.waitFor({ state: "detached" });
  await directory.click();
  await leave.click();
  await agent.waitFor();
  assert.equal(await agent.getAttribute("data-depth"), "1");
  assert.equal(await directory.count(), 1);
  await directory.click();
  await agent.waitFor({ state: "detached" });
  assert.equal(await leave.count(), 0);
  await directory.click();
  await roster.getByRole("button", { name: "Restore Mira on devbox" }).click();
  await leave.waitFor({ state: "detached" });
  assert.equal(await agent.count(), 1);
});
