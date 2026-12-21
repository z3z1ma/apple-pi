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
  const folds = (id: string, reveal: boolean) => reveal || !["box/root", "box/one"].includes(id);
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
  const rows = remoteRows("box", [agents[1]!], undefined, (_, reveal) => reveal, true, agents);
  const [dir, child] = rows;
  assert.ok(dir?.kind === "directory" && dir.fold.open && dir.label === "/b/tools");
  assert.ok(child?.kind === "agent" && child.depth === 0 && child.origin === agents[0]);
});

test("large, quiet, pinned and cyclic listings stay bounded; matching works with partial facts", () => {
  const chain = Array.from({ length: 12000 }, (_, i) => agent(String(i), { parent: String(i - 1), quiet: true }));
  const project = () => remoteRows("box", chain, undefined, (_, __, fallback = true) => fallback, false, chain);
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

test("owned rows show native facts, track starter and detach, and open a filtered child through a persisted fold", async (t) => {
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
  await roster.locator('.rollup .fold[aria-expanded="true"]:enabled').waitFor();
  await fold.click();
  await child.waitFor({ state: "detached" });
  await roster.locator(".rollup[data-here=true]").waitFor();
  await fold.click();
  await child.waitFor();
  await host.call(null, "link", { from: "human", relation: "detached", to: `trajectory:${lyra.id}` });
  await child.and(page.locator('[data-depth="0"]')).waitFor();
  assert.equal(await child.locator(".from").count(), 0);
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
  assert.match(await page.locator(".remote-host .machine-activity").innerText(), /\d+ new/);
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
  await page.getByRole("button", { name: "Nucleus", exact: true }).click();
  await page.locator(row).waitFor({ state: "detached" });
  assert.equal(await machine.getAttribute("aria-expanded"), "false");
});

test("machine and directory folds hold while their active local or remote conversation stays open", async (t) => {
  const { page, local, remote, frame, row } = await network(t);
  // One base on each machine must still produce its own directory control.
  for (const host of [local.host, remote.host]) {
    const single = page.locator(`.machine-contents .directory-heading button[title^="${host.cwd} ·"]`);
    await single.waitFor();
    assert.equal(await single.locator(".rail-label").innerText(), host.cwd.split("/").at(-1));
    await host.call(null, "spawn", { name: "Oak", cwd: tempDir("work-"), message: "" });
  }
  const remoteGroup = page.locator('[data-remote-host="devbox"]');
  const localGroup = page.locator(".agents > .machine-contents");
  const localMachine = page.locator(".agents > .rail-machine .machine-fold");
  const remoteMachine = remoteGroup.locator(".machine-fold");
  const localRow = page.locator('.agents [data-walk="Mira"]');
  for (const [host, group, machine, agent, log] of [
    [local.host, localGroup, localMachine, localRow, page.locator(".log")],
    [remote.host, remoteGroup, remoteMachine, page.locator(row), frame.locator(".log")],
  ] as const) {
    const headings = group.locator(".directory-heading");
    await headings.nth(1).waitFor();
    const heading = group.locator(`.directory-heading button[title^="${host.cwd} ·"]`);
    const machineLeft = (await machine.boundingBox())!.x;
    for (const line of await headings.all()) {
      assert.ok((await line.boundingBox())!.x >= machineLeft + 16);
      assert.ok(await line.evaluate((el) => parseFloat(getComputedStyle(el, "::before").width) > 0));
    }
    await agent.click();
    await log.waitFor();
    const url = page.url();
    await heading.click();
    await agent.waitFor({ state: "detached" });
    await group.locator(".directory-heading[data-here=true]").waitFor();
    await machine.click();
    await headings.first().waitFor({ state: "detached" });
    await host.call(null, "link", {
      from: "human",
      relation: "pinned",
      to: `trajectory:${host.state().trajectories.find((a) => a.name === "Mira")!.id}`,
    });
    await log.waitFor();
    assert.equal(await machine.getAttribute("aria-expanded"), "false");
    assert.equal(page.url(), url);
    await machine.click();
    await heading.waitFor();
    assert.equal(await heading.getAttribute("aria-expanded"), "false");
    await heading.click();
    await agent.waitFor();
  }
  assert.ok(await page.locator(".rail-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
});

test("machine counts share one edge and actions never steal the disclosure click", async (t) => {
  const { page, frame } = await network(t);
  const peer = page.locator('[data-remote-host="devbox"]');
  const counts = page.locator(".machine-count");
  const actions = peer.locator(".machine-actions");
  const heading = peer.locator(".machine-fold");
  for (const width of [292, 212]) {
    await page.locator(".rail-scroll").evaluate((node, w) => {
      node.style.width = `${w}px`;
    }, width);
    const [local, remote] = await counts.evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().right));
    assert.equal(local, remote);
    const fold = (await heading.boundingBox())!;
    const controls = (await actions.boundingBox())!;
    assert.ok(controls.y >= fold.y + fold.height - 1);
    assert.ok(await page.locator(".rail-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await heading.click();
  }
  await actions.getByRole("button", { name: "New agent on devbox" }).click();
  await frame.getByRole("heading", { name: "New agent on devbox" }).waitFor();
});
