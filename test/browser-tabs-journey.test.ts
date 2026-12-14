import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { Locator } from "playwright-core";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

// The title and the pixels arrive by different paths. Check the actual streamed image, not just the tab list.
async function background(image: Locator, color: "blue" | "green") {
  await image.waitFor();
  await until(
    () =>
      image.evaluate((element: HTMLImageElement, expected) => {
        if (!element.complete || !element.naturalWidth) return false;
        const context = document.createElement("canvas").getContext("2d")!;
        context.drawImage(element, 0, 0);
        const [, green, blue] = context.getImageData(10, 60, 1, 1).data;
        return expected === "blue" ? blue! - green! > 100 : green! - blue! > 100;
      }, color),
    `a ${color} Chrome frame`,
  );
}

test("a human starts a browser draft, an agent publishes it from Bash, and the human reopens the same live tab", async (t) => {
  const fixture = createServer((_, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><title>Draft</title>
      <style>body{background:blue} input{position:fixed;inset:20% 10%;width:80%;height:65%}</style>
      <input aria-label="Draft" oninput="document.title = publish.textContent = 'Publish ' + this.value">
      <button id="publish" onclick="document.title='Published'; document.body.style.background='lime'">Publish</button>`);
  });
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    fixture.close();
    fixture.closeAllConnections();
  });
  const location = fixture.address();
  assert.ok(location && typeof location !== "string");

  let cli = "";
  let publish = "";
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", () => ({ command: `${cli} take && ${cli} snapshot -i` })),
      say("Ready to publish."),
      call("bash", () => ({ command: `${cli} click ${publish} && ${cli} release` })),
      say("Published."),
    ],
  });
  const host = await startHost(tempDir("browser-state-"), tempDir("browser-work-"), faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Open terminal or browser" }).click();
  await page.getByRole("menuitem", { name: "Open browser" }).click();
  const pane = page.locator(".browser-view");
  const address = pane.getByLabel("Address", { exact: true });
  const image = pane.locator("img");
  const row = page.locator(".machine .proc.browser");
  await address.fill(`127.0.0.1:${location.port}`);
  await address.press("Enter");
  await background(image, "blue");
  await image.click();
  await page.keyboard.type("Orchard");
  await row.filter({ hasText: "Publish Orchard" }).waitFor();
  const route = new URL(page.url()).pathname;
  const tab = /^\/browser\/([\w-]+)$/.exec(route);
  assert.ok(tab, route);
  cli = `apple-pi-browser --tab ${tab[1]}`;
  await pane.getByRole("button", { name: "Release control" }).click();
  await pane.getByRole("button", { name: "Take control" }).waitFor();

  await send(host, "Mira", `Check browser tab ${tab[1]}.`);
  await until(() => requests.Mira?.length === 2, "Mira's snapshot");
  const snapshot = textOf(requests.Mira![1]!.findLast((message) => message.role === "toolResult"));
  const button = /(@[\w-]+) button "Publish Orchard"/.exec(snapshot);
  assert.ok(button, snapshot);
  publish = button[1]!;
  await pane.getByRole("status").filter({ hasText: "Mira controls" }).waitFor();
  await send(host, "Mira", "Publish my draft and release the tab.");
  await until(() => requests.Mira?.length === 4, "Mira's click");
  assert.match(textOf(requests.Mira![3]!.findLast((message) => message.role === "toolResult")), /exited with code 0/);
  await background(image, "green");
  await pane.getByRole("button", { name: "Hide", exact: true }).click();
  await pane.waitFor({ state: "detached" });
  await row.filter({ hasText: "Published" }).click();
  await background(image, "green");
  assert.equal(new URL(page.url()).pathname, route);
});
