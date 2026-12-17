import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

type Message = {
  action: string;
  id?: string;
  url?: string;
  command?: { action: string; grant?: string; url?: string };
};

// Mock only the native child view, not the workspace adapter, driver or host.
async function desktop() {
  const { faux } = scriptedProvider({ Mira: [] });
  const host = await startHost(tempDir("desktop-host-"), tempDir("desktop-work-"), faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(10000);
  const calls: Message[] = [];
  await page.exposeFunction("nativeChild", (message: Message) => {
    calls.push(message);
    return message.action === "execute" ? { text: "Page contents" } : null;
  });
  await page.addInitScript(() => {
    const postMessage = (window as Window & { nativeChild?: unknown }).nativeChild;
    Object.defineProperty(window, "applePiBrowser", { value: { postMessage } });
  });
  await page.goto(server.launch(host.cwd, "solo", true));
  await until(() => host.browsers.local.native(), "desktop connected");
  const act = (action: string, id?: string) => host.browsers.agent("Mira", { action, id });
  const open = async (url: string) =>
    ((await host.browsers.agent("Mira", { action: "open", url })) as { id: string }).id;
  const list = async () => ((await act("list")) as { tabs: { id: string; title: string }[] }).tabs;
  const pane = page.getByRole("region", { name: "Local browser" });
  return { host, page, pane, calls, act, list, open };
}

test("desktop agent tabs work hidden, select the right child from Machine, and end on take-back or close", async () => {
  const { page, pane, host, calls, act, list, open } = await desktop();
  const one = await open("https://one.test/");
  const two = await open("https://two.test/");
  assert.match(one, /^native-/);
  const child = calls.find((c) => c.action === "create" && c.url === "https://two.test/")!.id;
  assert.deepEqual(await act("text", two), { text: "Page contents" });
  const execution = calls.find((c) => c.action === "execute")!;
  assert.equal(execution.id, child);
  assert.equal(execution.command?.grant, two);
  assert.ok(!calls.some((c) => c.action === "show"));
  assert.deepEqual(host.state().browsers, []);
  await page.evaluate(
    (id) =>
      dispatchEvent(
        new CustomEvent("apple-pi-browser-update", { detail: { id, title: "Second page", canGoBack: true } }),
      ),
    child,
  );
  await until(async () => (await list()).some((t) => t.title === "Second page"), "agent metadata");
  await page.getByRole("button", { name: "Go to or do anything" }).click();
  const palette = page.getByRole("dialog", { name: "Go to or do anything" });
  await palette.getByRole("combobox", { name: "Go to or do" }).fill("Second page");
  const prefix = await palette
    .getByRole("option", { name: /Second page/ })
    .locator(".hint")
    .innerText();
  assert.equal(prefix, two.slice(0, 15));
  assert.deepEqual(await act("text", prefix), { text: "Page contents" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Browser: Second page" }).click();
  await until(() => calls.at(-1)?.action === "show" && calls.at(-1)?.id === child, "second native view");
  await pane.getByRole("button", { name: /Take back.*Mira/ }).click();
  await until(async () => (await list()).length === 1, "revoked agent tab");
  await assert.rejects(act("text", two));
  assert.ok(!calls.some((c) => c.action === "close"));
  await pane.getByRole("button", { name: "Hide" }).click();
  await until(() => calls.at(-1)?.action === "hide", "hidden pane");
  assert.deepEqual(await act("text", one), { text: "Page contents" });
  await act("close", one);
  assert.deepEqual(await list(), []);
  assert.equal(calls.filter((c) => c.action === "close").length, 1);
  assert.notEqual(calls.find((c) => c.action === "close")?.id, child);
});

test("desktop handoff requires confirmation and cannot follow the human to a new tab", async () => {
  const { page, pane, calls, list, act } = await desktop();
  await page.getByRole("button", { name: "Open terminal or browser" }).click();
  await page.getByRole("menuitem", { name: "Open browser", exact: true }).click();
  async function chooseMira() {
    await pane.getByRole("button", { name: "Share this tab with an agent" }).click();
    await page.getByRole("combobox", { name: "Find an agent" }).fill("Mira");
    await page.getByRole("option", { name: "Mira", exact: true }).click();
  }
  await chooseMira();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.locator("dialog.confirm").waitFor({ state: "detached" });
  assert.deepEqual(await list(), []);
  await chooseMira();
  await page.getByRole("button", { name: "Give control" }).click();
  const id = await until(async () => (await list())[0]?.id, "handoff");
  assert.deepEqual(await act("text", id), { text: "Page contents" });
  await pane.getByTitle("New tab", { exact: true }).click();
  await until(async () => !(await list()).length, "switch revoked handoff");
  assert.ok(calls.some((c) => c.action === "revoke"));
  await assert.rejects(act("text", id));
  await chooseMira();
  await page.getByRole("button", { name: "Give control" }).click();
  const next = await until(async () => (await list())[0]?.id, "new handoff");
  assert.notEqual(next, id);
  await pane.getByRole("button", { name: "Hide" }).click();
  await until(async () => !(await list()).length, "hiding revoked handoff");
  await assert.rejects(act("text", next));
});

test("desktop search keeps intranet URLs and local paths out of search queries", async () => {
  const { page, pane, calls } = await desktop();
  await page.getByRole("button", { name: "Open terminal or browser" }).click();
  await page.getByRole("menuitem", { name: "Open browser", exact: true }).click();
  const address = pane.getByRole("textbox", { name: "Search or enter web address" });
  for (const value of [
    "intranet/reset?token=private",
    "intranet?token=private",
    "\\\\server\\private",
    "../private",
    "apple pie",
  ]) {
    await address.fill(value);
    await address.press("Enter");
  }
  const urls = () => calls.filter((c) => c.command?.action === "navigate").map((c) => c.command?.url);
  await until(() => urls().length > 0, "search request");
  assert.deepEqual(urls(), ["https://duckduckgo.com/?q=apple%20pie"]);
});
