import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";
import { network } from "./network-fixture.ts";

test("team and rail act on descendants, keeping the lead, protected leave exceptions and detached branches", async () => {
  const scripts = Object.fromEntries(
    ["Mira", "Kit", "Ash", "Pal", "Detach", "Leaf", "Side-*"].map((name) => [name, [say("done")]]),
  );
  const host = await startHost(tempDir("team-state-"), tempDir("team-work-"), scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "Start");
  await settled(host);
  for (const [by, name] of [
    ["Mira", "Kit"],
    ["Kit", "Ash"],
    ["Mira", "Detach"],
    ["Detach", "Leaf"],
  ] as const)
    await host.call(by, "spawn", { name, message: "Start" });
  await settled(host);
  // Both forks have a roster parent but no starter. Only the named one belongs to the team.
  await host.call(null, "fork", {
    from: "Kit",
    name: "Pal",
    entry: host.entries("Kit").at(-1)!.entry.id,
    message: "Start",
  });
  await host.call(null, "fork", { from: "Kit", sideThread: true, message: "Question" });
  await settled(host);
  const side = host.state().trajectories.find((t) => t.sideThread)!;
  const id = (name: string) => host.state().trajectories.find((t) => t.name === name)!.id;
  await host.call("Kit", "elicit", { title: "Continue?", fields: [{ id: "ok", label: "OK", kind: "boolean" }] });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(server.launch());
  const fold = page.locator('.rollup[data-name="Mira"] .fold');
  await fold.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions for descendants of Mira" });
  // A direct root detached during review would still match expected_ids if explicitly named.
  await menu.getByRole("menuitem", { name: "Retire descendants (5)" }).click();
  const stale = page.getByRole("dialog", { name: "Retire 5 agents?" });
  await stale.waitFor();
  await host.call(null, "link", { from: "human", relation: "detached", to: `trajectory:${id("Detach")}` });
  await page.locator('.agents [data-walk="Detach"][data-depth="0"]').waitFor({ state: "attached" });
  await stale.getByRole("button", { name: "Retire", exact: true }).click();
  await page.getByText(/The team changed or is unavailable/).waitFor();
  await fold.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Put descendants on leave (2)" }).click();
  const marks = () =>
    page.evaluate(() =>
      Object.keys(JSON.parse(localStorage.getItem("apple-pi-done") ?? "{}") as Record<string, unknown>).sort(),
    );
  await page.locator(".archive-open", { hasText: "Leave 2" }).waitFor();
  assert.deepEqual(await marks(), [id("Ash"), id("Pal")].sort());
  await page.locator(".presentation-undo button", { hasText: "Undo" }).click();
  assert.deepEqual(await marks(), []);
  await page.getByRole("button", { name: "Team under Mira" }).click();
  await page.getByRole("button", { name: "Put descendants on leave (2)" }).click();
  await page.locator(".archive-open", { hasText: "Leave 2" }).waitFor();
  await fold.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Retire descendants (3)" }).click();
  const dialog = page.getByRole("dialog", { name: "Retire 3 agents?" });
  assert.match(await dialog.innerText(), /Mira stays.*Kit, Ash, Pal/);
  assert.doesNotMatch(await dialog.innerText(), /Detach|Leaf|Side-/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const ids = [id("Kit"), id("Ash"), id("Pal")];
  await page.getByRole("button", { name: "Retire descendants (3)" }).click();
  const request = page.waitForRequest("**/api/retire-batch");
  await dialog.getByRole("button", { name: "Retire", exact: true }).click();
  assert.deepEqual((await request).postDataJSON(), { lead: id("Mira"), ids });
  await until(() => host.state().trajectories.length === 4, "descendant retirement");
  assert.deepEqual(
    host.state().trajectories.map((t) => t.name),
    ["Mira", "Detach", "Leaf", side.name],
  );
  assert.equal(new URL(page.url()).searchParams.get("team"), "Mira");
});

test("remote branch retires only descendants on its owner machine", async (t) => {
  const { remote, local, page, id } = await network(t);
  await send(local.host, "Mira", "Local homonym");
  await remote.host.call("Mira", "spawn", { name: "Lyra", message: "Start" });
  await settled(remote.host);
  const child = remote.host.state().trajectories.find((a) => a.name === "Lyra")!;
  await page.locator('[data-remote-host="devbox"] .rollup .fold').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Retire descendants (1)" }).click();
  const retire = page.waitForRequest("**/api/network/owner/devbox/api/retire-batch");
  await page.getByRole("dialog", { name: "Retire Lyra on devbox?" }).getByRole("button", { name: "Retire" }).click();
  assert.deepEqual((await retire).postDataJSON(), { lead: id, ids: [child.id] });
  await until(() => remote.host.state().trajectories.length === 1, "remote retirement");
  assert.equal(remote.host.state().trajectories[0]!.id, id);
  assert.equal(local.host.state().trajectories[0]!.name, "Mira");
});
