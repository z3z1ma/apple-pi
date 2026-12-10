import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("agent pins, unpins, archive undo and legacy pins survive host restarts and browser origins", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const start = () => startHost(stateDir, cwd, scriptedProvider({ Mira: [], Kit: [] }).faux);
  const host = await start();
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await host.call(null, "start", { name: "Kit", message: "Hello" });
  await settled(host);
  const kit = host.store.trajectory("Kit")!;
  const mira = host.store.trajectory("Mira")!;
  // Legacy origin-local pins import once into the workspace.
  await page.addInitScript(() => localStorage.setItem("apple-pi-pins", '["Mira"]'));
  await page.goto(server.launch());
  const pinned = (name: string) => page.locator(`nav .agent-row[data-pinned="true"] .row[data-name="${name}"]`);
  await pinned("Mira").waitFor();
  await page.waitForFunction(() => localStorage.getItem("apple-pi-pins") === null);
  await page.getByRole("button", { name: "More for Kit" }).click();
  await page.getByRole("menuitem", { name: /^Pin/ }).click();
  await pinned("Kit").waitFor();
  assert.deepEqual(
    host.store.agentPins([mira.id, kit.id]),
    new Map([
      [mira.id, true],
      [kit.id, true],
    ]),
  );

  // An agent's own assertion cannot set or remove the human's pin.
  await host.call("Kit", "link", { from: "human", relation: "unpinned", to: `trajectory:${kit.id}` });
  assert.equal(host.store.agentPins([kit.id]).get(kit.id), true);
  await page.close();
  await server.close();
  await host.stop();

  const restarted = await start();
  const nextServer = await serve(restarted, 0, () => {});
  // A separate browser context has no prior pins, even if the OS reuses the port.
  const next = await browser.newPage();
  await next.goto(nextServer.launch());
  const row = (name: string) => next.locator(`nav .agent-row[data-pinned="true"] .row[data-name="${name}"]`);
  await row("Mira").waitFor();
  await row("Kit").waitFor();
  await next.getByRole("button", { name: "More for Kit" }).click();
  await next.getByRole("menuitem", { name: /^Archive/ }).click();
  await row("Kit").waitFor({ state: "detached" });
  await next.locator(".presentation-undo").getByRole("button", { name: "Undo", exact: true }).click();
  await row("Kit").waitFor();
  await next.getByRole("button", { name: "More for Mira" }).click();
  await next.getByRole("menuitem", { name: /^Unpin/ }).click();
  await row("Mira").waitFor({ state: "detached" });
  await next.locator(".presentation-undo").getByRole("button", { name: "Undo", exact: true }).click();
  await row("Mira").waitFor();
  await next.getByRole("button", { name: "More for Mira" }).click();
  await next.getByRole("menuitem", { name: /^Unpin/ }).click();
  await row("Mira").waitFor({ state: "detached" });
  await next.close();
  await nextServer.close();
  await restarted.stop();

  const final = await start();
  const finalServer = await serve(final, 0, () => {});
  const oldBrowser = await browser.newPage();
  await oldBrowser.addInitScript(() => localStorage.setItem("apple-pi-pins", '["Mira"]'));
  await oldBrowser.goto(finalServer.launch());
  await oldBrowser.waitForFunction(() => localStorage.getItem("apple-pi-pins") === null);
  assert.equal(final.state().trajectories.find((t) => t.id === mira.id)?.pinned, false);
  assert.equal(final.state().trajectories.find((t) => t.id === kit.id)?.pinned, true);
  // A retired agent's pin cannot be inherited by a new agent with the same name.
  await final.call(null, "retire", { names: ["Kit"] });
  await final.call(null, "start", { name: "Kit", message: "New Kit" });
  await until(() => final.state().trajectories.some((t) => t.name === "Kit" && t.id !== kit.id), "new Kit");
  assert.equal(final.state().trajectories.find((t) => t.name === "Kit")?.pinned, null);
});
