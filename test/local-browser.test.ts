import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("desktop places a native browser in the split, yields to dialogs and never requests a shared tab", async () => {
  const host = await startHost(tempDir("local-state-"), tempDir("local-work-"), scriptedProvider({ Mira: [] }).faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(10000);
  const messages: unknown[] = [];
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/browsers")) requests.push(r.url());
  });
  await page.exposeFunction("nativeFrame", (value: unknown) => messages.push(value));
  await page.addInitScript(() => {
    const bridge = { postMessage: (window as Window & { nativeFrame?: unknown }).nativeFrame };
    Object.defineProperty(window, "webkit", { value: { messageHandlers: { applePiBrowser: bridge } } });
  });
  await page.goto(server.launch());
  const add = page.getByRole("button", { name: "Open terminal or browser" });
  await add.click();
  assert.equal(await page.getByRole("menuitem", { name: /browser/i }).count(), 1);
  const open = page.getByRole("menuitem", { name: "Open browser", exact: true });
  await open.click({ modifiers: ["Shift"] });
  const pane = page.getByRole("region", { name: "Local browser" });
  await pane.getByText(/Not shared/).waitFor();
  const shown = () => Array.isArray(messages.at(-1));
  const hidden = () => messages.at(-1) === "hide";
  await until(shown, "a native split");
  const split = messages.at(-1) as number[];
  assert.ok(split[0]! > 0.3 && split[2]! > 0.1);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await until(hidden, "workspace dialog above browser");
  await page.keyboard.press("Escape");
  await until(shown, "browser restored");
  await pane.getByRole("button", { name: "Hide" }).click();
  await until(hidden, "split closed");
  await add.click();
  await open.click();
  await until(shown, "main browser");
  assert.ok((messages.at(-1) as number[])[2]! > split[2]!);
  assert.equal(await pane.locator("img,textarea,iframe").count(), 0);
  assert.ok(messages.every((m) => m === "hide" || (Array.isArray(m) && m.length === 4 && m.every(Number.isFinite))));
  assert.deepEqual(requests, []);
});

test("the Mac share picker relays the selected agent's commands and Stop sharing cuts off the tab", async () => {
  const host = await startHost(tempDir("share-state-"), tempDir("share-work-"), scriptedProvider({ Mira: [] }).faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(10000);
  const id = `native-${crypto.randomUUID()}`;
  const calls: unknown[] = [];
  const roster: unknown[] = [];
  await page.exposeFunction("nativeRoster", (data: unknown) => roster.push(data));
  await page.exposeFunction("nativeAccess", (body: { share?: string }) => {
    calls.push(body);
    return body.share ? id : { text: "Same page" };
  });
  await page.addInitScript(() => {
    const bridge = { postMessage: (window as Window & { nativeAccess?: unknown }).nativeAccess };
    const messageHandlers = {
      applePiBrowser: { postMessage: async () => true },
      applePiBrowserAgent: bridge,
      applePiBrowserControls: { postMessage: (window as Window & { nativeRoster?: unknown }).nativeRoster },
    };
    Object.defineProperty(window, "webkit", { value: { messageHandlers } });
  });
  await page.goto(server.launch(host.cwd, "solo", true));
  await page.getByRole("button", { name: "Open terminal or browser" }).click();
  await page.getByRole("menuitem", { name: "Open browser", exact: true }).click({ modifiers: ["Shift"] });
  const selected = host.store.requireTrajectory("Mira").id;
  await until(() => roster.length, "native handoff roster");
  assert.deepEqual(roster[0], [{ id: selected, name: "Mira" }]);
  assert.equal(await page.locator(".browser-bar").count(), 0);
  const agent = (action: string) => host.browsers.agent("Mira", { action, id });
  const list = async () => ((await agent("list")) as { tabs: unknown[] }).tabs;
  assert.deepEqual(await list(), []);
  await page.evaluate((detail) => dispatchEvent(new CustomEvent("apple-pi-browser-share", { detail })), selected);
  await until(async () => (await list()).length, "agent permission");
  assert.deepEqual(await agent("text"), { text: "Same page" });
  await page.evaluate((detail) => dispatchEvent(new CustomEvent("apple-pi-browser-ended", { detail })), id);
  await until(async () => !(await list()).length && calls.length === 3, "revoked on both sides");
  assert.deepEqual(calls, [{ share: "Mira" }, { id, command: { action: "text", id } }, { id, revoke: true }]);
  await assert.rejects(agent("text"));
  await page.evaluate(() => dispatchEvent(new Event("apple-pi-browser-hide")));
  await page.locator(".local-browser-slot").waitFor({ state: "detached" });
});
