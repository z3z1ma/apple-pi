import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("web browser fits narrow panes, maps Retina touch input and hands the same live page to an agent and back", async (t) => {
  const fixture = createServer((_, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><title>Ready</title>
      <style>body{height:300vh}button{position:fixed;top:40%;left:40%;height:20%;width:20%}</style>
      <button onclick="document.title='Tapped'">Tap</button>
      <script>onscroll=()=>{if(scrollY>30)document.title='Scrolled'}</script>`);
  });
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    fixture.close();
    fixture.closeAllConnections();
  });
  const site = fixture.address();
  assert.ok(site && typeof site !== "string");
  const host = await startHost(tempDir("pane-state-"), tempDir("pane-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const { id } = await host.browsers.open();
  const page = await (await launchBrowser("chromium")).newPage({ deviceScaleFactor: 2, hasTouch: true });
  await page.goto(server.launch());
  await page.locator(".machine .proc.browser").click();
  const pane = page.locator(".browser-shared");
  const input = pane.getByLabel("Address", { exact: true });
  await input.fill(`127.0.0.1:${site.port}`);
  await input.press("Enter");
  const img = pane.locator("img");
  await pane.getByRole("heading", { name: "Ready" }).waitFor();
  await pane.evaluate((node: HTMLElement) => (node.style.width = "320px"));
  await until(
    () => img.evaluate((el: HTMLImageElement) => el.naturalWidth === 640 && el.dataset.viewportWidth === "320"),
    "Retina frame at the split's CSS size",
  );
  const controls = pane.locator(".browser-control");
  assert.ok(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await img.tap();
  await until(() => host.browsers.list()[0]?.title === "Tapped", "tap at CSS coordinates");
  await controls.getByRole("combobox").selectOption({ label: "Mira" });
  await controls.getByText("Mira controls").waitFor();
  assert.equal(await input.getAttribute("readonly"), "");
  await img.tap();
  await controls.getByRole("button", { name: "Take control" }).click();
  await pane.locator("textarea:focus").waitFor({ state: "attached" });
  await assert.rejects(host.browsers.agent("Mira", { id, action: "take" }), /controls/);
  await page.keyboard.press("Shift+Escape");
  await pane.locator("textarea:focus").waitFor({ state: "detached" });
  const box = (await img.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  for (const [type, dy] of [
    ["touchStart", 0],
    ["touchMove", 80],
    ["touchEnd", 80],
  ] as const) {
    await cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: box.x + 20, y: box.y + 150 - dy }],
    });
  }
  await until(() => host.browsers.list()[0]?.title === "Scrolled", "a touch gesture scrolls the remote page");

  // Intercept before the host acts: the fixture never sends a search to the internet.
  await page.route("**/browsers/*/navigate", (route) => route.fulfill({ json: {} }));
  await input.fill("? apples + pears & plums");
  const request = page.waitForRequest("**/browsers/*/navigate");
  await input.press("Enter");
  assert.equal((await request).postDataJSON().url, "https://duckduckgo.com/?q=apples%20%2B%20pears%20%26%20plums");
});
