import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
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
  type Step,
  tempDir,
  until,
} from "./harness.ts";

test("the record draws words, what the model saw, stack edits, keys, sends to several and a stop as the host recorded them", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(
    join(work, "trim.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(f, JSON.stringify(s.map((m) => m.role === "toolResult" && JSON.stringify(m.content).includes("NOISE") ? { ...m, content: [{ type: "text", text: "Summary." }] } : m)));`,
  );
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("bash", { command: "echo NOISE" }),
      call("bash", (messages) => ({ command: `node trim.cjs ${contextPath(messages)}` })),
      say("Here is **bold** and ![chart](https://example.invalid/chart.png)."),
    ],
    Sol: [say("Waiting.")],
    Ada: [call("send", { request: "human", message: "Should I keep the old fixture paths?" }), say("Asked.")],
    Rex: [],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "start", { name: "Sol", message: "Wait." });
    await host.call(null, "start", { name: "Ada", message: "Ask me." });
    await host.call(null, "start", { name: "Rex", message: "Fail." });
    await send(host, "Mira", "Go.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const fetched: string[] = [];
    page.on("request", (request) => fetched.push(request.url()));
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    await page.goto(`${origin}/t/Mira`);
    const log = page.locator(".log");

    await log.locator("strong", { hasText: "bold" }).waitFor();

    const result = host.entries("Mira").find(({ entry }) => (entry as any).message?.role === "toolResult")!.entry.id;
    await page.goto(`${origin}/agent/Mira?entry=${result}&line=stdout:1`);
    await log.locator(`pre[data-entry="${result}"][data-stream="stdout"] .ln.picked.arrived[data-n="1"]`).waitFor();
    await page.keyboard.press("Escape");
    await log.locator(".ln.picked").waitFor({ state: "detached" });

    const end = page.locator(".end-state");
    await page.goto(`${origin}/agent/Sol`);
    await end.waitFor();
    assert.equal(await end.innerText(), "Waiting for a message", "the idle line says what is absent, nothing more");
    await page.goto(`${origin}/agent/Ada`);
    await end.locator(".end-fact", { hasText: "Ada asked you" }).waitFor();
    await log.getByText("Should I keep the old fixture paths?").waitFor();
    assert.equal(
      await log.getByText("Should I keep the old fixture paths?").count(),
      1,
      "the question is printed once",
    );
    await page.goto(`${origin}/agent/Rex`);
    await end.locator(".end-fact", { hasText: "failed" }).waitFor();
    const error = (await log.locator(".host-note.fail-fact").innerText()).trim();
    assert.equal((await log.innerText()).split(error).length - 1, 1, "the error is printed once");
    await page.goto(`${origin}/t/Mira`);
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("tools");
    assert.doesNotMatch(await log.innerText(), /\*\*/, "Markdown marks are not printed");
    assert.ok(!fetched.some((url) => url.includes("example.invalid")), "an image in agent words is not fetched");
    await log.locator(".md-img", { hasText: "https://example.invalid/chart.png" }).waitFor();

    const entries = log.locator("article.entry[tabindex]");
    await entries.first().focus();
    await page.keyboard.press("ArrowDown");
    await entries.nth(1).and(page.locator(".chosen")).waitFor();
    assert.equal(
      await entries.nth(1).evaluate((element) => element === document.activeElement),
      true,
      "focus and selection move together",
    );

    const edited = log.locator("article.entry", { has: page.locator(".edit-fact") });
    await edited.locator(".edit-fact", { hasText: "context" }).waitFor();
    await edited.focus();
    await page.keyboard.press("c");
    await page.waitForURL((url) => /^compare:\d+:\d+$/.test(url.searchParams.get("panel") ?? ""));
    await page.locator('.panel .cmp-row[data-change="new"]', { hasText: "Summary." }).waitFor();

    const inference = Number(rows(stateDir, "SELECT max(id) FROM inferences")[0]![0]);
    await page.goto(`${origin}/t/Mira?panel=stack:${inference}`);
    const token = await page.evaluate(() => sessionStorage.getItem("apple-pi-token"));
    const stack = (await (
      await fetch(`${server.url}api/inferences/${inference}/stack`, { headers: { authorization: `Bearer ${token}` } })
    ).json()) as unknown[];
    await page.locator(".panel .si").first().waitFor();
    assert.equal(await page.locator(".panel .si").count(), stack.length, "one row per message of the stack");
    const system = await page.locator(".panel .si.system .output").first().innerText();
    assert.ok(system.includes("\n") && !system.includes("\\n"), "the system prompt keeps its real line breaks");

    scripts.Mira!.push(say("Seen."));
    scripts.Sol!.push(say("Seen too."));
    await page.goto(`${origin}/t/Mira`);
    await page.fill("form.composer textarea", "Both of you, look. ");
    await page.locator("form.composer textarea").pressSequentially("@So");
    await page.locator('#mention-list [role="option"][aria-selected="true"]', { hasText: "Sol" }).waitFor();
    await page.keyboard.press("Enter");
    await page.locator(".composer .recipient", { hasText: "Sol" }).waitFor();
    assert.equal(await page.locator("form.composer button.send").innerText(), "Send to Mira + Sol");
    await page.click("form.composer button.send");
    const recorded = page.locator(".recorded");
    await recorded.waitFor();
    assert.match(await recorded.innerText(), /Mira/);
    assert.match(await recorded.innerText(), /Sol/);
    for (const name of ["Mira", "Sol"])
      await until(
        () => host.entries(name).some(({ entry }) => JSON.stringify(entry).includes("Both of you, look.")),
        `the message in ${name}'s record`,
      );
    await settled(host);

    scripts.Mira!.push(call("bash", { command: "sleep 30" }));
    await page.fill("form.composer textarea", "Run long.");
    await page.click("form.composer button.send");
    await until(
      () => host.state().commands.some((c) => c.command === "sleep 30" && c.state === "running"),
      "the long command",
    );
    await page.locator(".record-head button.stop").click();
    const stopLine = log.locator(".host-note", { hasText: "stopped" });
    await stopLine.waitFor();
    await settled(host);
    const last = log.locator("article.entry").last();
    await last.locator(".host-note", { hasText: "stopped" }).waitFor();
    assert.equal(await stopLine.count(), 1, "a stop is one printed host line");
    assert.equal(
      await last.locator(".fail-fact, .out-end.bad, .exit.bad").count(),
      0,
      "a stop is not drawn as a failure",
    );
    assert.doesNotMatch(await log.innerText(), /aborted/);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an agent's table uses the record's width, keeps label words whole and draws a written <br> as a line break", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const long =
    "the total is re-assigned after each posting, which is right for the ledger but changes the order of operations in the loop that writes every line";
  const table = `| Area | Finding | Note |\n| --- | --- | --- |\n| Change-size | Small.<br>• ${long} | Fits one sitting. |\n| Correctness / Impact | Rounds the amount.<BR />• ${long} | Code \`a<br>b\` stays text. |\n| Best-practice alignment | Uses the shared formatter, ${long} | Good. |`;
  const host = await startHost(stateDir, work, scriptedProvider({ Mira: [say(`Some words first.\n\n${table}`)] }).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Review.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 2000, height: 1000 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/agent/Mira`);
    const drawn = page.locator(".log table");
    await drawn.waitFor();
    const { width, column, broken } = await drawn.evaluate((element) => ({
      width: element.getBoundingClientRect().width,
      column: element.closest(".bd")!.getBoundingClientRect().width,
      broken: [...element.querySelectorAll("tbody td:first-child")].flatMap((cell) => {
        const text = cell.firstChild!;
        return [...text.textContent!.matchAll(/\S+/g)]
          .filter((word) => {
            const range = document.createRange();
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            return range.getClientRects().length > 1;
          })
          .map((word) => word[0]);
      }),
    }));
    assert.ok(
      width > 1200 && width <= column,
      `the table is as wide as it needs within the column: ${width} of ${column}`,
    );
    assert.deepEqual(broken, [], "no label word breaks inside itself");
    assert.equal(
      await drawn.locator("tbody tr").first().locator("td").nth(1).locator("br").count(),
      1,
      "a written <br> is a line break",
    );
    assert.equal(await drawn.locator("code", { hasText: "a<br>b" }).count(), 1, "a <br> in code stays text");
    assert.doesNotMatch((await drawn.innerText()).replace("a<br>b", ""), /<br/i, "no <br> is printed");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
