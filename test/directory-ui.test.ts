import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const newAgent = (page: Page) => page.locator(".roster .add").click();
const directory = (page: Page, cwd: string) => page.locator(`.agent-directory .path[title="${cwd}"]`);

async function start(page: Page, name: string) {
  await page.getByRole("button", { name: "Name, model and effort of the new agent" }).click();
  await page.locator("#new-agent input[name=name]").fill(name);
  await page.locator("form.composer textarea").fill("Confirm your location");
  await page.locator(".composer button.send").click();
  await page.locator(`.recorded button[data-agent=${name}]`).waitFor();
}

function fixture() {
  const root = tempDir("new-agent-");
  const folder = (name: string) => {
    const cwd = join(root, name, "work");
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "AGENTS.md"), `Rules for ${name}`);
    return cwd;
  };
  return { root, a: folder("Alpha"), b: folder("Beta") };
}

test("New keeps an explicit directory per draft and per tab; the chosen base supplies rules and pwd", async () => {
  const { root, a, b } = fixture();
  const script = () => [call("bash", { command: "pwd -P > here" }), say("Done"), say("Back")];
  const { faux, requests } = scriptedProvider({ One: script(), Two: script() });
  const host = await startHost(tempDir("new-state-"), a, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const one = await context.newPage(),
      two = await context.newPage();
    await one.goto(server.launch(a));
    await two.goto(server.launch(root));
    await newAgent(one);
    await directory(one, a).waitFor();
    assert.equal(await one.locator(".directory-heading").count(), 0);
    await newAgent(two);
    await directory(two, root).click();
    const field = two.getByLabel("Directory on this host");
    const use = two.getByRole("button", { name: "Use directory" });
    await field.fill(join(root, "missing"));
    await two.locator('#agent-directories [role="alert"]').waitFor();
    assert.ok(await use.isDisabled());
    await field.press("Enter");
    assert.equal(host.state().trajectories.length, 1);
    await field.fill(join(root, "Beta"));
    await two.locator(`.directory-options button .path[title="${b}"]`).click();
    await use.click();
    await directory(two, b).waitFor();
    await two.reload();
    await directory(two, b).waitFor();
    await directory(one, a).waitFor();
    await start(two, "Two");
    await start(one, "One");
    await settled(host);
    assert.match(JSON.stringify(requests.One![0]), /Rules for Alpha/);
    assert.doesNotMatch(JSON.stringify(requests.One![0]), /Rules for Beta/);
    assert.match(JSON.stringify(requests.Two![0]), /Rules for Beta/);
    for (const cwd of [a, b]) assert.equal(readFileSync(join(cwd, "here"), "utf8").trim(), realpathSync(cwd));
    await one.locator('.agents [data-walk="Two"]').click();
    await one.locator(`main .path[title="${b}"]`).first().waitFor();
    await newAgent(one);
    await directory(one, b).waitFor();
    await one.getByRole("button", { name: `New agent in ${a}` }).click();
    await directory(one, a).waitFor();
    renameSync(b, b + "-away");
    await send(host, "Two", "resume later");
    const retry = one.getByRole("button", { name: "Retry directory" });
    await retry.waitFor();
    renameSync(b + "-away", b);
    await retry.click();
    await until(() => requests.Two?.length === 3, "retry dispatches the pending message");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("directory groups distinguish duplicate basenames, retain attention and link a cross-base fork without lifting it", async () => {
  const { a, b } = fixture();
  const { faux } = scriptedProvider({ Mira: [say("Here")], Kid: [say("There")] });
  const host = await startHost(tempDir("group-state-"), a, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "go");
    await settled(host);
    await host.call(null, "fork", {
      name: "Kid",
      from: "Mira",
      entry: host.entries("Mira").at(-1)!.entry.id,
      cwd: b,
      message: "go",
    });
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const launch = new URL(server.launch());
    launch.pathname = "/timeline";
    await page.goto(launch.toString());
    const kid = page.locator('.agents [data-walk="Kid"]');
    await kid.waitFor();
    assert.deepEqual(await page.locator(".directory-heading .rail-label").allTextContents(), [a, b]);
    assert.equal(await kid.count(), 1);
    await page.locator(".other-base", { hasText: "Forked from Mira" }).waitFor();
    const fold = page.locator(`.directory-heading button[title^="${b} ·"]`);
    await fold.click();
    assert.match(await fold.innerText(), /[1-9]\d* new/);
    assert.equal(await kid.count(), 0);
    await page.reload();
    await fold.and(page.locator('[aria-expanded="false"]')).waitFor();
    const filter = page.getByRole("searchbox", { name: "Filter agents" });
    await filter.fill("/beta/");
    await kid.waitFor();
    assert.equal(await page.locator(".directory-heading .rail-label").innerText(), b);
    await filter.fill("");
    await fold.and(page.locator('[aria-expanded="false"]')).waitFor();
    await fold.click();
    await kid.dragTo(page.locator("main.main"));
    await page.frameLocator("iframe.workspace-pane").locator(".log").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("panel"), "agent:Kid");
    assert.ok(!host.state().trajectories.find((t) => t.name === "Kid")!.lifted);
    await kid.dragTo(page.locator(".roster-tools"));
    await until(() => host.state().trajectories.some((t) => t.name === "Kid" && t.lifted), "explicit lift");
    await page.locator(".other-base", { hasText: "Forked from Mira" }).click();
    await page.waitForURL((url) => url.pathname.endsWith("/Mira"));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
