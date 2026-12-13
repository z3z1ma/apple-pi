import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type Locator } from "playwright-core";
import {
  call,
  launchBrowser,
  openTask,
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

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const within = (a: Box, frame: Box) => a.x >= frame.x && a.x + a.width <= frame.x + frame.width;

// Every part of a row of the origin tree has its own box, between the boundary's edges.
async function assertLaidOut(lineage: Locator, frame: Locator, width: number) {
  const boxes = await lineage
    .locator(".node, .came-by")
    .evaluateAll((parts) => parts.map((p) => p.getBoundingClientRect().toJSON() as Box));
  const boundary = (await frame.boundingBox())!;
  assert.ok(boxes.length >= 6, `three agents, each a node and the edge it came by, at ${width}`);
  for (const [i, a] of boxes.entries()) {
    assert.ok(within(a, boundary), `part ${i} stays inside the boundary at ${width}`);
    for (const b of boxes.slice(i + 1))
      assert.ok(!overlap(a, b), `parts of the tree do not overlap at ${width}: ${JSON.stringify([a, b])}`);
  }
}

test("a lead's control room shows its fleet live from host facts, filters and selects by view state, and opens records, entries and Needs You", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const dir = join(stateDir, "tasks", "1");
  const room = join(import.meta.dirname, "fixtures", "views", "control-room.json");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("task_create", { title: "Fix the parser" }),
      call("task_join", { task: 1 }),
      call("bash", { command: `mkdir -p ${dir}/instruments && cp ${room} ${dir}/instruments/` }),
      call("spawn", { name: "Ada", message: "Join task 1 and settle the newline question." }),
      call("spawn", { name: "Kit", message: "Join task 1 and keep a shell open." }),
      say("The team is working."),
    ],
    Ada: [
      call("task_join", { task: 1 }),
      call("send", { request: "human", message: "Should a file without a final newline parse cleanly?" }),
      say("Asked."),
    ],
    Kit: [
      call("task_join", { task: 1 }),
      call("terminal", { input: "echo kit-screen-$((40 + 2))\n" }),
      call("send", { task: 1, request: "Ada", quiet: true, message: "Does fixture 204 still parse after your patch?" }),
      say("Shell open."),
    ],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Start the parser team.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(server.launch());
    await openTask(page, "Fix the parser");
    await page.locator(".instruments button", { hasText: "control room" }).click();
    const frame = page.locator(".authored");
    const view = page.locator(".authored .canvas");

    // The roster names every agent under its origin, each with the host's word for its state.
    const roster = view.locator(".live-agents:not([data-density=marks])");
    await roster.locator(".live-row[data-name=Ada]", { hasText: "waits for you" }).waitFor();
    await roster.locator(".live-row[data-name=Kit]", { hasText: "settled" }).waitFor();
    const names = () =>
      roster.locator(".live-row").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.name));
    assert.deepEqual(await names(), ["Mira", "Ada", "Kit"]);

    // The filter bound to view state changes the roster; the marks above keep everyone.
    await view.locator("select").selectOption("asks");
    await until(async () => JSON.stringify(await names()) === '["Ada"]' || undefined, "the roster to keep only Ada");
    assert.equal(await view.locator(".live-agents[data-density=marks] .live-mark").count(), 3);
    await view.locator("select").selectOption("all");
    await until(async () => (await names()).length === 3 || undefined, "the roster to show everyone again");

    // Selecting a row sets the view's agent: its desk and its tree follow, and the record does not open.
    await roster.locator(".live-row[data-name=Kit]").click();
    await view.locator(".live-desk[data-name=Kit]").waitFor();
    assert.equal(await roster.locator(".live-row[aria-current=true]").getAttribute("data-name"), "Kit");
    assert.equal(new URL(page.url()).pathname, "/task/1");

    // The score draws a lane for each agent Mira started, and the human's.
    assert.deepEqual(
      await view.locator(".score [data-lane]").evaluateAll((lanes) => lanes.map((l) => l.getAttribute("data-lane"))),
      ["Ada", "Kit", "human"],
    );

    // When Kit starts working, its state changes in the view without a reload.
    const glance = view.locator(".live-agents[data-density=marks]");
    const settledGroup = glance.locator(".live-group[data-group=settled]");
    assert.equal(await settledGroup.locator(".count").innerText(), "2 agents");
    scripts.Kit!.push(call("bash", { command: "sleep 2" }), say("Slept."));
    await send(host, "Kit", "Sleep for two seconds.");
    await roster.locator(".live-row[data-name=Kit]", { hasText: "bash" }).waitFor();
    // Grouped by state, Kit's mark stays where the human saw it; the head counts who is settled now.
    assert.equal(
      await settledGroup.locator(".live-mark[data-name=Kit]").count(),
      1,
      "a mark does not move under the reader",
    );
    assert.equal(await settledGroup.locator(".count").innerText(), "1 agent");
    await view.locator(".live-command", { hasText: "sleep 2" }).waitFor();
    await settled(host);
    await roster.locator(".live-row[data-name=Kit]", { hasText: "settled" }).waitFor();

    // The terminal's public screen shows the rows that hold text, every column inside the frame; typing reaches nothing.
    const screen = view.locator(".live-terminal .live-screen");
    await screen.getByText("kit-screen-42").waitFor();
    const fit = await screen.evaluate((pre) => ({
      wide: (pre as HTMLElement).offsetWidth,
      room: pre.parentElement!.clientWidth,
      rows: pre.textContent!.split("\n").length,
    }));
    assert.ok(fit.wide <= fit.room, `the screen fits its frame: ${JSON.stringify(fit)}`);
    assert.ok(fit.rows < 24, `only rows with text are drawn: ${fit.rows}`);
    assert.equal(await view.locator(".live-terminal").locator("input, textarea, [contenteditable]").count(), 0);
    await screen.click();
    // Letters no page shortcut takes, so the view stays to show they reached nothing.
    await page.keyboard.type("hello\n");
    await page.waitForTimeout(500);
    assert.doesNotMatch(await screen.innerText(), /hello/);
    assert.equal(host.state().terminals[0]!.controller, "Kit", "the view took no control");

    // The origin tree under Mira: no part of a row covers another or leaves the boundary, wide or narrow.
    await roster.locator(".live-row[data-name=Mira]").click();
    const lineage = view.locator(".live-lineage");
    await lineage.locator("li[data-name=Kit]").waitFor();
    await lineage.locator(".came-by", { hasText: "started by Mira at #" }).first().waitFor();
    await assertLaidOut(lineage, frame, 1440);
    await page.setViewportSize({ width: 420, height: 900 });
    await page.waitForTimeout(300);
    await assertLaidOut(lineage, frame, 420);
    await page.setViewportSize({ width: 1440, height: 1000 });

    // A request to an agent opens the entry in which it was sent.
    await view.locator('.live-request[data-to="Ada"]').click();
    await until(
      () => new URL(page.url()).searchParams.get("panel")?.startsWith("entry:Kit/") || undefined,
      "Kit's sending entry to open",
    );

    // A request to the human opens the Needs You sheet at that request.
    await view.locator('.live-request[data-to="human"]', { hasText: "final newline" }).click();
    await page
      .locator("dialog.sheet[open]", { hasText: "Should a file without a final newline parse cleanly?" })
      .waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.sheet[open]").waitFor({ state: "detached" });

    // The live Requests widget also surfaces host-owned structured decisions, without a prose message.
    scripts.Ada!.push(say("Decision received."));
    const question = await host.call("Ada", "elicit", {
      title: "Choose the scanner behavior",
      fields: [
        {
          id: "behavior",
          label: "EOF behavior",
          kind: "choice",
          options: [
            { value: "accept", label: "Parse normally" },
            { value: "reject", label: "Report an error" },
          ],
        },
      ],
    });
    const questionId = (question.elicitation as { id: number }).id;
    const structured = view.locator('.live-request[data-to="human"]', { hasText: "Choose the scanner behavior" });
    await structured.click();
    const sheet = page.locator("dialog.sheet[open]");
    await sheet.getByText("Choose the scanner behavior", { exact: true }).waitFor();
    await sheet.getByRole("radio", { name: "Parse normally" }).check();
    await sheet.getByRole("button", { name: "Submit answer" }).click();
    await until(() => host.store.elicitations.get(questionId).status === "answered" || undefined, "structured answer");
    assert.deepEqual(host.store.elicitations.get(questionId).answer, { behavior: "accept" });
    await page.keyboard.press("Escape");
    await structured.waitFor({ state: "detached" });

    // Pressing an agent's desk opens its record.
    await view.locator(".live-desk[data-name=Mira] .live-desk-h").click();
    await until(() => new URL(page.url()).pathname === "/agent/Mira" || undefined, "Mira's record to open");
    await page.locator(".record-view").waitFor();
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});
