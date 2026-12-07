import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { agentViews } from "../src/instruments/files.ts";
import { serve } from "../src/server.ts";
import { call, contextPath, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until } from "./harness.ts";

const fixtures = join(import.meta.dirname, "fixtures", "places");
const check = join(import.meta.dirname, "..", "src", "instruments", "check.ts");

test("a view in an agent's own directory is a place of the workspace: listed, opened at its address, drafting to its owner or its to list, recording choices to the owner and reporting its failures to the owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let views = "";
  const notes = { to: ["Mira", "Sol"], root: "b", elements: { b: { type: "Button", props: { label: "Ask both" }, on: { press: { action: "draft", params: { text: "Status?" } } } } } };
  const broken = { root: "p", elements: { p: { type: "Stack", props: {}, children: ["b"] }, b: { type: "Button", props: { label: 3 } } } };
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", (messages) => {
        views = join(contextPath(messages), "..", "instruments");
        return {
          command: [
            `mkdir -p ${views} && cp ${fixtures}/board.json ${fixtures}/review-queue.json ${views}/`,
            `echo '${JSON.stringify(notes)}' > ${views}/notes.json`,
            `echo '${JSON.stringify(broken)}' > ${views}/broken.json`,
            `cat > ${views}/ask.html <<'EOF'\n<button id=b onclick='applePi.draft("From the page", ["Sol"])'>Ask Sol</button>\nEOF`,
          ].join("\n"),
        };
      }),
      say("Views written."),
      ...Array.from({ length: 8 }, () => say("Seen.")),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const toMira = () => rows(stateDir, "SELECT m.task_id, m.body, d.reason, d.wake FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.sender_id IS NULL AND m.kind = 'message' AND t.name = 'Mira' ORDER BY m.id");
  try {
    await host.call(null, "start", { name: "Sol", message: "" });
    await send(host, "Mira", "Make the workspace's board.");
    await settled(host);
    const listed = await until(() => host.state().views.length === 5 && host.state().views, "Mira's views");
    assert.deepEqual(
      listed.map((v) => [v.agent, v.path]),
      ["ask.html", "board.json", "broken.json", "notes.json", "review-queue.json"].map((name) => ["Mira", join(views, name)]),
    );
    await host.call(null, "create_task", { goal: "Ship the board" });
    await host.call(null, "set_task_status", { task: 1, status: "ready" });

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());

    // Its open choice waits in Needs You like a task view's.
    await page.locator('nav .need[data-kind="Choose"]', { hasText: "Review Queue" }).waitFor();

    // A page at its own address that survives a reload: its plain name, and its owner's mark at the end of the host line.
    await page.goto(`${server.url}view/Mira/board`);
    await page.reload();
    const title = page.locator(".view-page .view-line .place-name");
    assert.equal(await title.innerText(), "Board");
    assert.equal(await page.locator(".view-line .place-glyph").count(), 0);
    await page.locator(".view-line > .place-owner:last-child[data-agent=Mira] .mark").waitFor();
    // The places navigation, where the shell mounts it.
    const nav = page.locator('nav.places a.place[href="/view/Mira/board"]');
    if (await nav.count()) assert.equal(await nav.getAttribute("aria-current"), "page");
    await page.locator(".view-line .view-info").click();
    await page.locator(".view-info-layer dd", { hasText: /^Mira$/ }).waitFor();
    await page.keyboard.press("Escape");

    // A move drafted from the board goes to its owner.
    const card = page.locator('.board .card[data-card="1"]');
    await card.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.getByRole("button", { name: "Draft moves" }).click();
    await page.locator(".composer .drafting", { hasText: /draft from Board/ }).waitFor();
    assert.deepEqual(await page.locator(".composer .recipient").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.name)), ["Mira"]);
    await page.locator(".composer .send", { hasText: "Send to Mira" }).click();
    const board = join(views, "board.json");
    await until(() => toMira().some(([, body]) => body.startsWith("Move “Ship the board” to draft")), "the move sent to Mira");
    const move = toMira().find(([, body]) => body.startsWith("Move"))!;
    assert.deepEqual([move[0], move[2], move[3]], [null, "to", 1]);
    assert.match(move[1], new RegExp(`- file:${board}@sha256:`));

    // A view's to list sets the recipients; the human can change them before Send.
    await page.goto(`${server.url}view/Mira/notes`);
    await page.locator('.composer .send', { hasText: "Send to Mira" }).waitFor();
    await page.locator(".authored button", { hasText: "Ask both" }).click();
    const names = () => page.locator(".composer .recipient").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.name));
    await page.locator('.composer .recipient[data-name="Sol"]').waitFor();
    assert.deepEqual(await names(), ["Mira", "Sol"]);
    await page.getByRole("button", { name: "Do not send to Sol" }).click();
    await page.locator(".composer .send", { hasText: /^Send to Mira$/ }).waitFor();
    await page.locator(".composer .send").click();
    await until(() => toMira().some(([, body]) => body.startsWith("Status?")), "the note sent to Mira");
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE t.name = 'Sol'"), [[0]]);

    // An HTML page names its recipients as the second argument of applePi.draft.
    await page.goto(`${server.url}view/Mira/ask`);
    await page.locator('.composer .send', { hasText: "Send to Mira" }).waitFor();
    await page.frameLocator(".authored iframe").locator("#b").click();
    await page.locator(".composer .drafting", { hasText: /draft from Ask/ }).waitFor();
    assert.deepEqual(await names(), ["Sol"]);
    await page.locator(".composer .drafting button", { hasText: "Discard" }).click();

    // Found by the one search; a choice in it records a quiet message to the owner and leaves Needs You.
    await page.click(".hostbar .do-anything");
    await page.keyboard.type("review queue");
    await page.locator("dialog.palette li[aria-selected=true]", { hasText: "Review Queue" }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/view/Mira/review-queue");
    await page.locator(".queue .queue-item", { hasText: "Ship the board" }).getByRole("button", { name: "Accept" }).click();
    const queue = join(views, "review-queue.json");
    const chose = await until(() => toMira().find(([, body]) => body.startsWith("Chose ")), "the choice");
    assert.match(chose[1], new RegExp(`^Chose Accept for Ship the board \\(option accept, item task-1\\): file:${queue}@sha256:[0-9a-f]+#option=accept&item=task-1$`));
    assert.deepEqual([chose[0], chose[2], chose[3]], [null, "to", 0]);
    await page.locator('nav .need[data-kind="Choose"]').waitFor({ state: "detached" });

    // An invalid view shows the checker's errors on its page, and its failure wakes the owner with a host fact.
    const checked = spawnSync(process.execPath, [check, join(views, "broken.json")], { encoding: "utf8" });
    assert.equal(checked.status, 1);
    await page.goto(`${server.url}view/Mira/broken`);
    await page.locator(".view-page .fallback li").first().waitFor();
    assert.deepEqual(await page.locator(".view-page .fallback li").allInnerTexts(), checked.stderr.trim().split("\n"));
    const fact = await until(() => rows(stateDir, "SELECT m.body, d.wake, t.name FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.kind = 'note' AND m.body LIKE 'The view %'")[0], "the failure fact");
    assert.equal(fact[0].startsWith(`The view ${join(views, "broken.json")} at revision sha256:`), true);
    assert.deepEqual(fact.slice(1), [1, "Mira"]);
    await until(() => {
      const seen = (requests.Mira ?? []).at(-1)?.map(textOf).join("\n") ?? "";
      return seen.includes("failed on the human's page") && requests.Mira.some((r) => r.map(textOf).join("\n").includes("Chose Accept for Ship the board"));
    }, "Mira reads the choice and the failure");

    // A held owner's views stay.
    await settled(host);
    await host.stopTrajectory("Mira");
    await page.goto(`${server.url}view/Mira/board`);
    await page.locator(".view-page .view-line .place-name", { hasText: "Board" }).waitFor();
    assert.equal(host.state().views.length, 5);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the host finds views in agents' directories with one watch: 2,000 agents, five with views, and a change elsewhere reads nothing", async () => {
  const root = tempDir("apple-pi-agents-");
  const ids = Array.from({ length: 2000 }, (_, i) => `agent-${String(i).padStart(4, "0")}`);
  for (const id of ids) {
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, "context.json"), "[]");
  }
  for (const id of ids.slice(0, 5)) {
    mkdirSync(join(root, id, "instruments"));
    writeFileSync(join(root, id, "instruments", "board.json"), readFileSync(join(fixtures, "board.json")));
  }
  let changes = 0;
  const found = agentViews(root, () => changes++);
  try {
    assert.deepEqual(
      found.list().map((v) => v.trajectory),
      ids.slice(0, 5),
    );
    for (const id of ids) writeFileSync(join(root, id, "context.json"), "[{}]");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(changes, 0, "a change outside instruments/ is not a view change");
    mkdirSync(join(root, ids[1999], "instruments"));
    writeFileSync(join(root, ids[1999], "instruments", "queue.json"), readFileSync(join(fixtures, "review-queue.json")));
    await until(() => found.list().length === 6, "the new view");
    assert.ok(changes > 0);
  } finally {
    found.close();
  }
});
