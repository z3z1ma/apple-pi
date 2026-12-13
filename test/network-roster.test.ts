import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesAgent, remoteRows, type RosterAgent } from "../src/ui/remote-roster.ts";
import { tempDir } from "./harness.ts";
import { network } from "./network-fixture.ts";

function agent(id: string, extra: Partial<RosterAgent> = {}): RosterAgent {
  return { id, name: id, visibility: "private", state: "idle", ...extra };
}

test("remote tree counts each reachable descendant once and opens only the active path through saved folds", () => {
  const agents = [
    agent("root"),
    agent("one", { parent: "root", unread: 2 }),
    agent("two", { parent: "one", asks: 3, unread: 4 }),
    agent("three", { parent: "root", state: "running" }),
    agent("other", { parent: "missing" }),
  ];
  const folds = { "box/root": true, "box/one": true };
  const project = (current?: string) => remoteRows("box", agents, current, folds, false, agents);
  const rows = project();
  assert.deepEqual(
    rows.map((r) => r.key),
    ["box/root", "box/other"],
  );
  const totals = rows[0]!.fold!.totals;
  assert.deepEqual([totals.count, totals.working, totals.unread, totals.asks], [3, 1, 6, 3]);
  assert.deepEqual(
    project("two").map((r) => r.kind === "agent" && r.depth),
    [0, 1, 2, 1, 0],
  );
  assert.equal(project("three")[1]!.fold!.open, false);
  assert.equal(project()[0]!.fold!.open, false);
  assert.equal(remoteRows("another", agents, undefined, folds, false, agents).length, 5);
});

test("directory boundaries retain their origin; disambiguate basenames even when filtered", () => {
  const agents = [agent("root", { cwd: "/a/tools" }), agent("child", { parent: "root", cwd: "/b/tools" })];
  const rows = remoteRows("box", [agents[1]!], undefined, { "directory:box//b/tools": true }, true, agents);
  const [dir, child] = rows;
  assert.ok(dir?.kind === "directory" && dir.fold.forced && dir.label === "/b/tools");
  assert.ok(child?.kind === "agent" && child.depth === 0 && child.origin === agents[0]);
});

test("large, quiet, pinned and cyclic listings stay bounded; matching works with partial facts", () => {
  const chain = Array.from({ length: 12000 }, (_, i) => agent(String(i), { parent: String(i - 1), quiet: true }));
  const project = () => remoteRows("box", chain, undefined, {}, false, chain);
  assert.equal(project()[0]!.fold!.totals.quiet, chain.length - 1);
  chain.at(-1)!.pinned = true;
  assert.equal(project().length, chain.length);
  chain[0]!.parent = chain.at(-1)!.id;
  assert.equal(project().length, chain.length);
  const archived = agent("Ash", { archived: true, cwd: "/Users/dev/app", pinned: true, unread: 3 });
  assert.ok(matchesAgent(archived, "box", true, ["leave", "pinned", "box/ash", "/dev/", "unread"]));
  assert.ok(!matchesAgent(agent("Ash"), "box", true, ["leave"]));
  assert.ok(!matchesAgent(agent("Ash", { state: "running" }), "box", false, ["working"]));
});

test("owned rows show native facts, track starter and lift, and open a filtered child through a persisted fold", async (t) => {
  const { page, remote, id } = await network(t);
  const host = remote.host;
  await host.call("Mira", "spawn", { name: "Lyra", message: "Compare orchard samples" });
  const lyra = host.state().trajectories.find((a) => a.name === "Lyra")!;
  const roster = page.locator('[data-remote-host="devbox"]');
  const child = roster.locator(`[data-address="devbox/${lyra.id}"]`);
  await child.locator(".purpose").waitFor();
  assert.equal(await child.locator(".purpose").textContent(), "Compare orchard samples");
  assert.equal(await child.getAttribute("data-depth"), "1");
  assert.match((await child.locator(".cost").textContent()) ?? "", /^\$/);
  const fold = roster.locator(".rollup .fold");
  await fold.click();
  await child.waitFor({ state: "detached" });
  await page.reload();
  await roster.locator('.rollup .fold[aria-expanded="false"]').waitFor();
  const filter = page.getByRole("searchbox", { name: "Filter agents" });
  await filter.fill("devbox orchard");
  await child.waitFor();
  assert.equal(await roster.locator("[data-address]").count(), 1);
  await filter.press("Enter");
  await roster.locator("[aria-current=true][data-address]").waitFor();
  await filter.fill("");
  await roster.locator('.rollup .fold[aria-expanded="true"]:disabled').waitFor();
  await host.call(null, "link", { from: "human", relation: "lifted", to: `trajectory:${lyra.id}` });
  await child.getByText("lifted").waitFor();
  assert.equal(await child.getAttribute("data-depth"), "0");
  await host.call(null, "spawn", { name: "Oak", cwd: tempDir("orchard-work-"), message: "" });
  await roster.locator(".directory-heading").nth(1).waitFor();
  await roster.locator(".directory-heading button").nth(1).click();
  assert.equal(await roster.locator(".directory-heading button").nth(1).getAttribute("aria-expanded"), "false");
  assert.equal(await roster.locator(`[data-address="devbox/${id}"]`).count(), 1);
});

test("jumping to an unread peer reveals a folded, scoped-out machine in both rail widths", async (t) => {
  const { page, row } = await network(t);
  const machine = page.locator('[data-remote-host="devbox"] .machine-fold');
  await page.locator(`${row} .purpose`).waitFor();
  await machine.click();
  await page.locator(row).waitFor({ state: "detached" });
  assert.match(await machine.innerText(), /\d+ new/);
  const scope = page.getByRole("combobox", { name: "Filter by machine" });
  await scope.selectOption("local");
  await machine.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Next unread agent" }).click();
  await page.locator(`${row}[aria-current=true]`).waitFor();
  assert.equal(await scope.inputValue(), "");
  assert.equal(await machine.getAttribute("aria-expanded"), "true");
  await page.getByRole("button", { name: "Fold the rail" }).click();
  await page.locator(`.rail-strip ${row} .mark`).waitFor();
  assert.ok(await page.locator(".rail-strip .rail-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.getByRole("button", { name: "Open the rail" }).click();
  await page.getByRole("button", { name: "Floor", exact: true }).click();
  await page.locator(row).waitFor({ state: "detached" });
  assert.equal(await machine.getAttribute("aria-expanded"), "false");
});
