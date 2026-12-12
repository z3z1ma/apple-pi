import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, send, settled, serve, startHost, tempDir, until } from "./harness.ts";

const token = "x".repeat(48);
async function namedHub() {
  const people = join(tempDir("team-people-"), "users.json");
  writeFileSync(
    people,
    JSON.stringify({
      users: [
        { id: "alex", name: "Alex", role: "owner" },
        { id: "sam", name: "Sam" },
      ],
    }),
  );
  const previous = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = people;
  try {
    const host = await startHost(tempDir("team-hub-"), tempDir("team-work-"), scriptedProvider({}).faux, {
      kind: "hub",
      peers: [
        { id: "devbox", name: "Dev Box", owner: "alex", token, allowStart: true },
        { id: "other", name: "Other Box", owner: "sam", token: "y".repeat(48), allowStart: false },
      ],
    });
    return await serve(host, 0, () => {});
  } finally {
    if (previous === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = previous;
  }
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function enter(page: Page, url: string) {
  await page.goto(url);
  await page.locator('nav:visible button[data-place="team"]').click();
  await page.getByLabel("Recipient", { exact: true }).waitFor();
}

test("Team shows attributed task requests, reply authority, published text and destination-bound drafts", async () => {
  const hub = await namedHub();
  const browser = await launchBrowser();
  const alex = await browser.newPage();
  const sam = await browser.newPage();
  await enter(alex, hub.launch(undefined, "alex"));
  await enter(sam, hub.launch(undefined, "sam"));
  await button(alex, "New task").click();
  await alex.getByLabel("Shared task title").fill("Review the results");
  await button(alex, "Create shared task").click();
  await alex.waitForURL(/\/team\/.+/);
  await alex.getByLabel("Team message").fill("Unsent task note");
  await alex.getByLabel("Recipient", { exact: true }).selectOption("person:sam");
  assert.equal(await alex.getByLabel("Team message").inputValue(), "");
  await alex.getByLabel("Request an answer").check();
  await alex.getByLabel("Team message").fill("From Sam: can you confirm?");
  await alex.getByText("References & published text").click();
  await alex.getByLabel("References · one per line").fill("devbox:message:7");
  await alex.getByLabel("Artifact name").fill("summary.txt");
  await alex.getByLabel("Publish text · up to 64 KiB").fill("Original bytes from Alex");
  await button(alex, "Send request").click();
  await alex.locator(".team-letter").waitFor();
  assert.equal(await button(alex, "Answer").count(), 0);
  await alex.getByLabel("Recipient", { exact: true }).selectOption("");
  assert.equal(await alex.getByLabel("Team message").inputValue(), "Unsent task note");
  await sam.locator(".team-nav").getByText("Review the results").click();
  await button(sam, "Join").click();
  await button(sam, "Leave").waitFor();
  const letter = sam.locator(".team-letter");
  await letter.getByText("person:alex", { exact: true }).waitFor();
  await letter.getByText("devbox:message:7").waitFor();
  await letter.getByText("Published text · summary.txt").click();
  assert.equal(await letter.locator("pre").innerText(), "Original bytes from Alex");
  assert.equal(await sam.getByLabel("Team message").inputValue(), "");
  await button(sam, "Answer").click();
  await sam.getByLabel("Team message").fill("Confirmed");
  await button(sam, "Send answer").click();
  await alex.locator(".team-letter").getByText("Confirmed").waitFor();
  await alex.getByText(/Answered by message/).waitFor();
  await alex.reload();
  await alex.locator(".team-task").waitFor();
  assert.equal(await alex.getByLabel("Team message").inputValue(), "Unsent task note");
});

test("Team retries an uncertain start once on the selected machine, then addresses its agent", async () => {
  const hub = await namedHub();
  const cwd = tempDir("team-machine-");
  const { faux, requests } = scriptedProvider({ Ada: [say("Started."), say("Received.")] });
  const peer = await startHost(tempDir("team-state-"), cwd, faux, {
    kind: "peer",
    url: hub.url,
    id: "devbox",
    owner: "alex",
    token,
    allowStart: true,
    agents: ["Ada"],
  });
  await serve(peer, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await enter(page, hub.launch(undefined, "alex"));
  await button(page, "Start agent on devbox").click();
  await page.getByLabel("Directory on devbox").fill(cwd);
  await page.getByLabel("Agent name (optional)").fill("Ada");
  await page.getByLabel("Team message").fill("Start on the dev box");
  const ids: string[] = [];
  await page.route("**/api/team", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || req.postDataJSON().kind !== "start") return route.continue();
    ids.push(req.postDataJSON().id);
    if (ids.length !== 1) return route.continue();
    assert.equal((await route.fetch()).ok(), true);
    return route.abort();
  });
  await button(page, "Start agent").click();
  await page.getByText(/Retry unchanged/).waitFor();
  await page.reload();
  await button(page, "Start agent on devbox").click();
  await button(page, "Start agent").click();
  await page
    .locator(".team-stream [role=status]")
    .filter({ hasText: /Start queued/ })
    .waitFor();
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  await page
    .locator(".team-starts")
    .getByText(/Created devbox\//)
    .waitFor();
  assert.equal(await page.locator(".team-starts > div").count(), 1);
  await page.locator(".team-host button.team-row", { hasText: "Ada" }).click();
  await page.getByLabel("Team message").fill("Report back");
  await button(page, "Send").click();
  await page
    .locator(".team-letter")
    .getByText(/devbox\/.*delivered/)
    .waitFor();
  await until(() => requests.Ada?.length === 2, "two unique prompts on the selected machine");
});

async function withLocalRecords(url: string, id: string, secret: string) {
  const { faux } = scriptedProvider({ Mira: [say(`Answer on ${id}`)] });
  const peer = await startHost(tempDir("paired-state-"), tempDir("paired-work-"), faux, {
    kind: "peer",
    url,
    id,
    token: secret,
    owner: id === "devbox" ? "alex" : "sam",
    allowStart: false,
    agents: ["Mira"],
  });
  const server = await serve(peer, 0, () => {});
  await send(peer, "Mira", `Question on ${id}`);
  await settled(peer);
  await peer.call(null, "task_create", { title: `Task on ${id}` });
  return { server, record: peer.entries("Mira").at(-1)!.entry.id };
}

test("Team opens exact local evidence only on the paired origin, despite colliding record IDs", async () => {
  const hub = await namedHub();
  const origin = await withLocalRecords(hub.url, "devbox", token);
  const remote = await withLocalRecords(hub.url, "other", "y".repeat(48));
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const other = await browser.newPage();
  await enter(page, origin.server.launch());
  await enter(other, remote.server.launch());
  await page.getByLabel("Recipient", { exact: true }).selectOption("person:sam");
  await page.getByLabel("Team message").fill("Check these pointers");
  await page.getByText("References & published text").click();
  await page
    .getByLabel("References · one per line")
    .fill(
      [
        "devbox:message:1",
        "devbox:task:1",
        `devbox:entry:Mira/${origin.record}`,
        "devbox:file:/tmp/example",
        "other:task:1",
        "unknown:message:1",
        "devbox:message:9007199254740993",
      ].join("\n"),
    );
  await button(page, "Send").click();
  const pointer = (tab: Page, ref: string) =>
    tab.locator(".team-letter div.team-note").filter({ has: tab.getByText(ref, { exact: true }) });
  await pointer(other, "devbox:message:1")
    .getByText(/Unavailable here/)
    .waitFor();
  assert.equal(await button(other, "Open on devbox").count(), 0);
  assert.equal(await button(page, "Open on devbox").count(), 3);
  await button(other, "Open on other").click();
  await other.waitForURL(/\/task\/1$/);
  await other.getByText("Task on other", { exact: true }).first().waitFor();
  await pointer(page, "devbox:task:1").getByRole("button", { name: "Open on devbox" }).click();
  await page.waitForURL(/\/task\/1$/);
  await page.getByText("Task on devbox", { exact: true }).first().waitFor();
  await page.goBack();
  await pointer(page, "devbox:message:1").getByRole("button", { name: "Open on devbox" }).click();
  await page.locator(".evidence-body").getByText("Question on devbox").waitFor();
  await page.goBack();
  await pointer(page, `devbox:entry:Mira/${origin.record}`).getByRole("button", { name: "Open on devbox" }).click();
  await page.locator(`article[data-entry="${origin.record}"]`).waitFor();
});
