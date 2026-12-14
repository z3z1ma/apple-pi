import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { session } from "../examples/shared-browser/session.ts";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

test("shared browser only admits a loopback test origin and refuses redirects and cross-origin subresources", async (t) => {
  const browser = await launchBrowser("chromium");
  const task = tempDir("browser-block-");
  const open = (url: string) => session(browser, browser, url, task, () => {});
  for (const url of [
    "file:///etc/hosts",
    "https://example.invalid",
    "http://user@127.0.0.1:5050",
    "http://localhost:5050",
    "http://127.1:5050",
  ])
    await assert.rejects(open(url), /disposable/);
  let leaked = false;
  const other = await listen(t, (_, res) => {
    leaked = true;
    res.end();
  });
  const origin = await listen(t, (req, res) => {
    if (req.url === "/away") {
      res.writeHead(302, { location: other });
      res.end();
      return;
    }
    res.end(
      `<img src="${other}/image"><script>Promise.allSettled([fetch('/away'),fetch('${other}/data')]).then(()=>document.body.textContent='complete')</script>`,
    );
  });
  await assert.rejects(open(origin + "/away"));
  const output: string[] = [];
  const { terminal } = await session(browser, browser, origin, task, (line) => output.push(line));
  await until(async () => String(await terminal(prefix(output) + "read")).includes("complete"), "fetches settled");
  assert.equal(leaked, false);
});
function prefix(lines: string[]) {
  return /with (\w+ )/.exec(lines.at(-1)!)![1]!;
}

async function review(task: string) {
  mkdirSync(join(task, "instruments"));
  copyFileSync(
    join(import.meta.dirname, "../examples/shared-browser/browser-review.html"),
    join(task, "instruments/browser-review.html"),
  );
  const host = await startHost(tempDir("browser-host-"), task, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Shared frames", path: task });
  const web = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  await page.goto(web.launch());
  await page.locator('nav [data-place="tasks"]').first().waitFor();
  await openTask(page, "Shared frames");
  await page.locator(".instruments button", { hasText: /browser review/i }).click();
  return page.frameLocator(".instrument.whole iframe");
}

test("shared browser interlocks both input paths, publishes only a reviewed frame and compares it in a task", async (t) => {
  const origin = await listen(t, (_, res) =>
    res.end(`<button style="width:200px;height:100px" onclick="this.textContent='Changed'">Original</button>`),
  );
  const task = tempDir("browser-session-");
  const lines: string[] = [];
  const browser = await launchBrowser("chromium");
  const { terminal, panel } = await session(browser, browser, origin, task, (line) => lines.push(line));
  const old = prefix(lines);
  assert.match(String(await terminal(old + "read")), /Original/);
  await assert.rejects(terminal(old + "take"));
  await assert.rejects(terminal(old + "click 1024 1"));
  await panel.getByRole("button", { name: "Take control" }).click();
  await panel.getByText("You control this page").waitFor();
  for (const command of ["read", "save", "release", "click 40 40"]) await assert.rejects(terminal(old + command));
  await panel.locator("img").click({ position: { x: 40, y: 40 } });
  await panel.getByText("Freeze frame").click();
  await panel.getByText(/Frozen · app/).waitFor();
  const frozen = Buffer.from((await panel.locator("img").getAttribute("src"))!.split(",")[1]!, "base64");
  const dir = join(task, "browser-shots");
  assert.deepEqual(readdirSync(dir), []);
  await panel.getByText("Share frozen frame with task").click();
  await panel.locator("#notice", { hasText: "Shared file:" }).waitFor();
  const hash = createHash("sha256").update(frozen).digest("hex");
  assert.ok(lines.at(-1)!.endsWith("@sha256:" + hash));
  assert.deepEqual(
    readFileSync(
      join(
        dir,
        readdirSync(dir).find((f) => f.endsWith(".jpg"))!,
      ),
    ),
    frozen,
  );
  await panel.getByText("Give control back").click();
  await panel.getByText("Terminal in control", { exact: true }).waitFor();
  await assert.rejects(terminal(old + "save"), /stale/);
  const next = prefix(lines);
  assert.match(String(await terminal(next + "read")), /Changed/);
  const view = await review(task);
  await view.locator("main img").first().waitFor();
  await terminal(next + "save");
  await view.getByLabel("Earlier frame").selectOption({ index: 2 });
  await view.getByRole("slider").waitFor();
});
