import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { agentViews } from "../src/instruments/files.ts";
import {
  call,
  contextPath,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

const fixtures = join(import.meta.dirname, "fixtures", "places");
const check = join(import.meta.dirname, "..", "src", "instruments", "check.ts");

test("a view in an agent's own directory is a place of the workspace: listed, opened at its address, drafting to its owner or its to list, recording choices to the owner and reporting its failures to the owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let views = "";
  const notes = {
    to: ["Mira", "Sol"],
    root: "b",
    elements: {
      b: {
        type: "Button",
        props: { label: "Ask both" },
        on: { press: { action: "draft", params: { text: "Status?" } } },
      },
    },
  };
  const broken = {
    root: "p",
    elements: { p: { type: "Stack", props: {}, children: ["b"] }, b: { type: "Button", props: { label: 3 } } },
  };
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", (messages) => {
        views = join(contextPath(messages)!, "..", "instruments");
        return {
          command: [
            `mkdir -p ${views} && cp ${fixtures}/board.json ${fixtures}/review-queue.json ${views}/`,
            `echo '${JSON.stringify(notes)}' > ${views}/notes.json`,
            `echo '${JSON.stringify(broken)}' > ${views}/broken.json`,
            `cat > ${views}/ask.html <<'EOF'\n<button id=ask disabled onclick='applePi.draft("From the page", { to: ["Sol"] })'>Ask Sol</button>\n<script>applePi.state().then(() => document.getElementById("ask").disabled = false)</script>\nEOF`,
          ].join("\n"),
        };
      }),
      say("Views written."),
      ...Array.from({ length: 8 }, () => say("Seen.")),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const toMira = () =>
    rows(
      stateDir,
      "SELECT m.task_id, m.body, d.reason, d.wake FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.sender_id IS NULL AND m.kind = 'message' AND t.name = 'Mira' ORDER BY m.id",
    );
  try {
    await host.call(null, "spawn", { name: "Sol", message: "" });
    await send(host, "Mira", "Make the workspace's board.");
    await settled(host);
    const listed = await until(() => host.state().views.length === 5 && host.state().views, "Mira's views");
    assert.deepEqual(
      listed.map((v): [typeof v.agent, string] => [v.agent, v.path]).sort(([, a], [, b]) => a.localeCompare(b)),
      ["ask.html", "board.json", "broken.json", "notes.json", "review-queue.json"].map((name) => [
        "Mira",
        join(views, name),
      ]),
    );
    await host.call(null, "task_create", { title: "Ship the board" });
    await host.call(null, "task_status", { task: 1, status: "ready" });

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

    // A page at its own address that survives a reload: its plain name, and its owner's mark at the end of the host line.
    await page.goto(server.launchAt("/view/Mira/board"));
    await page.locator(".view-page .view-line .place-name").waitFor();
    await page.reload();
    const title = page.locator(".view-page .view-line .place-name");
    assert.equal(await title.innerText(), "Board");
    assert.equal(await page.locator(".view-line .place-glyph").count(), 0);
    await page.locator(".view-line > .place-owner:last-child[data-agent=Mira] .mark").waitFor();
    // The places navigation, where the shell mounts it.
    const nav = page.locator('nav.places a.place[href="/view/Mira/board"]');
    await nav.first().waitFor({ state: "attached" });
    assert.equal(await page.locator("nav .need").count(), 0, "a review queue is not a request");
    assert.ok(
      (await nav.evaluateAll((links) => links.map((link) => link.getAttribute("aria-current")))).every(
        (current) => current === "page",
      ),
    );
    // Wait for the board to replace its loading header before opening that header’s popover.
    await page.locator('.board .card[data-card="1"]').waitFor();
    await page.locator(".view-line .view-info").click();
    await page.locator(".view-info-layer dd", { hasText: /^Mira$/ }).waitFor();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Fold the rail" }).click();
    await page.locator('.rail-strip .places a[href="/view/Mira/review-queue"]').click();
    await page.waitForURL((url) => url.pathname === "/view/Mira/review-queue");
    await page.locator('.rail-strip .places a[href="/view/Mira/board"]').click();
    await page.waitForURL((url) => url.pathname === "/view/Mira/board");
    await page.getByRole("button", { name: "Open the rail" }).click();

    // A move drafted from the board goes to its owner.
    const card = page.locator('.board .card[data-card="1"]');
    await card.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.getByRole("button", { name: "Draft moves" }).click();
    await page.locator(".composer .drafting", { hasText: /draft from Board/ }).waitFor();
    assert.deepEqual(
      await page
        .locator(".composer .recipient")
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.name)),
      ["Mira"],
    );
    await page.locator(".composer .send", { hasText: "Send to Mira" }).click();
    await page.waitForFunction(() => sessionStorage.getItem("apple-pi-draft:agent:Mira") === null);
    const board = join(views, "board.json");
    await until(
      () => toMira().some(([, body]) => body.startsWith("Move “Ship the board” to draft")),
      "the move sent to Mira",
    );
    const move = toMira().find(([, body]) => body.startsWith("Move"))!;
    assert.deepEqual([move[0], move[2], move[3]], [null, "to", 1]);
    assert.match(move[1], new RegExp(`- file:${board}@sha256:`));

    // A view's to list sets the recipients; the human can change them before Send.
    await page.goto(`${server.url}view/Mira/notes`);
    await page.locator(".composer textarea").focus();
    await page.locator(".composer .send", { hasText: "Send to Mira" }).waitFor();
    const both = page.locator(".authored button", { hasText: "Ask both" });
    await both.click();
    const names = () =>
      page.locator(".composer .recipient").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.name));
    await page.locator('.composer .recipient[data-name="Sol"]').waitFor();
    assert.deepEqual(await names(), ["Mira", "Sol"]);
    await page.getByRole("button", { name: "Do not send to Sol" }).click();
    await page.locator(".composer .send", { hasText: /^Send to Mira$/ }).waitFor();
    await page.locator(".composer .send").click();
    await page.waitForFunction(() => sessionStorage.getItem("apple-pi-draft:agent:Mira") === null);
    await until(() => toMira().some(([, body]) => body.startsWith("Status?")), "the note sent to Mira");
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT count(*) FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE t.name = 'Sol'",
      ),
      [[0]],
    );

    // An HTML page names its recipients in the to of applePi.draft.
    await page.goto(`${server.url}view/Mira/ask`);
    await page.locator(".composer textarea").focus();
    await page.locator(".composer .send", { hasText: "Send to Mira" }).waitFor();
    // Wait for the bridge round trip and the focus the parent requires for a draft.
    const ask = page.frameLocator(".authored iframe").locator("#ask:enabled");
    await ask.focus();
    await page.waitForFunction(() => document.activeElement?.matches(".authored iframe"));
    await ask.press("Enter");
    await page.locator(".composer .drafting", { hasText: /draft from Ask/ }).waitFor();
    assert.deepEqual(await names(), ["Sol"]);
    await page.locator(".composer .drafting button", { hasText: "Discard" }).click();

    // Found by the one search; a choice in it records a quiet message to the owner.
    await page.click(".hostbar .do-anything");
    await page.keyboard.type("review queue");
    await page.locator("dialog.palette li[aria-selected=true]", { hasText: "Review Queue" }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/view/Mira/review-queue");
    await page
      .locator(".queue .queue-item", { hasText: "Ship the board" })
      .getByRole("button", { name: "Accept" })
      .click();
    const queue = join(views, "review-queue.json");
    const chose = await until(() => toMira().find(([, body]) => body.startsWith("Chose ")), "the choice");
    assert.match(
      chose[1],
      new RegExp(
        `^Chose Accept for Ship the board \\(option accept, item task-1\\): file:${queue}@sha256:[0-9a-f]+#option=accept&item=task-1$`,
      ),
    );
    assert.deepEqual([chose[0], chose[2], chose[3]], [null, "to", 0]);
    assert.equal(await page.locator("nav .need").count(), 0);

    // An invalid view shows the checker's errors on its page, and its failure wakes the owner with a host fact.
    const checked = spawnSync(process.execPath, [check, join(views, "broken.json")], { encoding: "utf8" });
    assert.equal(checked.status, 1);
    await page.goto(`${server.url}view/Mira/broken`);
    await page.locator(".view-page .fallback li").first().waitFor();
    assert.deepEqual(await page.locator(".view-page .fallback li").allInnerTexts(), checked.stderr.trim().split("\n"));
    const fact = await until(
      () =>
        rows(
          stateDir,
          "SELECT m.body, d.wake, t.name FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.kind = 'note' AND m.body LIKE 'The view %'",
        )[0],
      "the failure fact",
    );
    assert.equal(fact[0].startsWith(`The view ${join(views, "broken.json")} at revision sha256:`), true);
    assert.deepEqual(fact.slice(1), [1, "Mira"]);
    await until(() => {
      const seen = (requests.Mira ?? []).at(-1)?.map(textOf).join("\n") ?? "";
      return (
        seen.includes("failed on the human's page") &&
        (requests.Mira ?? []).some((r) => r.map(textOf).join("\n").includes("Chose Accept for Ship the board"))
      );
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
    // Recursive watchers can still deliver setup events. Observe a real revision
    // through the watcher before measuring unrelated writes, not just its initial scan.
    const board = found.list()[0]!;
    writeFileSync(board.path, "{}");
    await until(
      () => found.list().some((v) => v.path === board.path && v.revision !== board.revision),
      "the watcher to see the board edit",
    );
    changes = 0;
    for (const id of ids) writeFileSync(join(root, id, "context.json"), "[{}]");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(changes, 0, "a change outside instruments/ is not a view change");
    mkdirSync(join(root, ids[1999]!, "instruments"));
    writeFileSync(
      join(root, ids[1999]!, "instruments", "queue.json"),
      readFileSync(join(fixtures, "review-queue.json")),
    );
    await until(() => found.list().length === 6, "the new view");
    assert.ok(changes > 0);
  } finally {
    found.close();
  }
});

test("the workspace's views show when they last changed, newest first; a pinned one stays at the top without its age, by pointer or key, through a reload and a rewrite, and never folds into the more control", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const dir = join(host.sharedRoot, "instruments");
  const board = readFileSync(join(fixtures, "board.json"));
  const write = (name: string, days: number) => {
    const path = join(dir, `${name}.json`);
    writeFileSync(path, board);
    const at = new Date(Date.now() - days * 864e5);
    utimesSync(path, at, at);
    return path;
  };
  const order = () =>
    host
      .state()
      .views.map((v) => basename(v.path))
      .join(", ");
  try {
    mkdirSync(dir, { recursive: true });
    const old = write("old", 30);
    write("this-week", 3);
    write("today", 0);
    await until(() => order() === "today.json, this-week.json, old.json", "the views by their change");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const shown = () =>
      page
        .locator("nav.places > .place-row, nav.places > .places-list > .place-row")
        .evaluateAll((rows) =>
          rows.map((row) => [
            row.querySelector("a")!.firstChild!.textContent,
            row.querySelector(".when")?.textContent ?? (row.querySelector(".pin[aria-pressed=true]") ? "pinned" : ""),
          ]),
        );
    const date = (days: number) =>
      new Intl.DateTimeFormat([], { day: "numeric", month: "short" }).format(new Date(Date.now() - days * 864e5));
    const ages = await until(async () => ((await shown()).length === 3 ? shown() : false), "the views in the rail");
    assert.deepEqual(
      ages.map(([name]) => name),
      ["Today", "This Week", "Old"],
    );
    assert.match(ages[0]![1]!, /^\d+s$/);
    assert.deepEqual(
      ages.slice(1).map(([, at]) => at),
      [date(3), date(30)],
    );
    assert.equal(await page.locator(".place-row[data-old]").count(), 1);

    // Pinned with the pointer: at the top, no age, its mark; the human's link to the file without a revision.
    const row = (name: string) =>
      page.locator("nav.places > .place-row, nav.places > .places-list > .place-row", { hasText: name });
    await row("Old").hover();
    await row("Old").getByRole("button", { name: "Pin Old" }).click();
    await until(async () => (await shown())[0]?.join() === "Old,pinned", "Old pinned at the top");
    assert.deepEqual(rows(stateDir, "SELECT from_ref, relation, to_ref, author_id FROM links"), [
      ["human", "pinned", `file:${old}`, null],
    ]);

    // Through a reload and a rewrite of its file.
    await page.reload();
    await until(async () => (await shown())[0]?.join() === "Old,pinned", "Old still pinned after a reload");
    const revision = host.state().views.find((v) => v.path === old)!.revision;
    writeFileSync(old, `${board}\n`);
    await until(() => host.state().views.find((v) => v.path === old)!.revision !== revision, "the rewrite");
    assert.equal(order(), "old.json, today.json, this-week.json");
    assert.equal((await shown())[0]?.join(), "Old,pinned");

    // Unpinned from the keyboard, the rewrite makes it the newest; pinned and unpinned again by key.
    await row("Old").locator("a").focus();
    assert.equal(
      await row("Old")
        .locator(".pin")
        .evaluate((el) => getComputedStyle(el).opacity),
      "1",
    );
    await page.keyboard.press("p");
    await until(() => !host.state().views.find((v) => v.path === old)!.pinned, "unpinned by key");
    await until(
      async () =>
        (await shown()).map(([name]) => name).join() === "Old,Today,This Week" && (await shown())[0]?.[1] !== "pinned",
      "Old by its change again",
    );
    await page.locator("nav.places .places-more").waitFor({ state: "detached" });
    await row("This Week").locator("a").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Pin This Week");
    await page.keyboard.press("Enter");
    await until(async () => (await shown())[0]?.join() === "This Week,pinned", "This Week pinned by key");
    await row("This Week").locator("a").focus();
    await page.keyboard.press("p");
    await until(
      async () => (await shown()).map(([name]) => name).join() === "Old,Today,This Week",
      "This Week back in its place",
    );
    assert.deepEqual(
      rows(stateDir, "SELECT relation, to_ref FROM links ORDER BY id").map(
        ([relation, to]) => `${relation} ${basename(to)}`,
      ),
      ["pinned old.json", "unpinned old.json", "pinned this-week.json", "unpinned this-week.json"],
    );

    // More views than fit: the oldest fold first; a pinned one never folds.
    for (let i = 0; i < 40; i++) write(`older-${String(i).padStart(2, "0")}`, 40 + i);
    await until(() => host.state().views.length === 43, "43 views");
    const more = page.locator("nav.places .places-more");
    await more.waitFor();
    assert.equal(await more.innerText(), "38 more views");
    assert.equal(await page.locator(".places-list > .place-row:visible").count(), 5);
    await more.click();
    const overflow = page.locator("#places-more");
    const search = overflow.getByRole("textbox", { name: "More instruments" });
    await search.fill("older-39");
    await overflow.getByText("1 of 38 views").waitFor();
    assert.equal(await overflow.locator(".place-row").count(), 1);
    await search.fill("nothing matches");
    await overflow.getByText("No matching views.").waitFor();
    await search.fill("older-38");
    await overflow.getByRole("link", { name: /Older 38/ }).click();
    await page.locator(".places-list a[aria-current=page]", { hasText: "Older 38" }).waitFor();
    assert.equal(await page.locator(".places-list > .place-row:visible").count(), 5);
    await page.locator("#places-more .place-row", { hasText: "Older 39" }).waitFor({ state: "attached" });
    await host.call(null, "link", { from: "human", relation: "pinned", to: `file:${join(dir, "older-39.json")}` });
    await until(async () => (await shown())[0]?.join() === "Older 39,pinned", "the oldest pinned at the top");
    assert.equal(await page.locator("#places-more .place-row", { hasText: "Older 39" }).count(), 0);
    assert.ok(await row("Older 39").isVisible());
    assert.equal(
      await page.locator("#places-more .place-row", { hasText: "Older 38" }).count(),
      0,
      "the active view stays visible in the rail",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
