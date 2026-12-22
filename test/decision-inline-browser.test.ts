import assert from "node:assert/strict";
import { test } from "node:test";
import { seedConsultation } from "./legacy-consultation.ts";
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

const title = "Approve this release";
const anchor = '[data-decision-anchor="elicitation:1"]';

test("a decision stays at its original conversation item, is answerable inline, and survives paging and archive", async () => {
  const scripts = {
    Mira: [
      call("elicit", { title, fields: [{ kind: "text", id: "reason", label: "Reason" }] }),
      say("I will wait for the answer."),
      say("A canary is reversible."),
      say("Thank you for deciding."),
      ...Array.from({ length: 30 }, (_, i) => say(`Later reply ${i}: the work continues.`)),
    ],
  };
  const host = await startHost(
    tempDir("decision-inline-state-"),
    tempDir("decision-inline-work-"),
    scriptedProvider(scripts).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "" });
  // Start in an otherwise folded peer turn: the decision Must be visible in Conversation, not behind Tools.
  await host.call("Kit", "send", { to: ["Mira"], wake: true, message: "Ask the human to approve the release." });
  await settled(host);
  const original = host.store.decisionAnchors(host.store.requireTrajectory("Mira").id, -1, 100)[0]!;
  const entry = host.entries("Mira").find((e) => e.seq === original.seq)!;
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const log = page.locator(".log");
  const card = log.locator(anchor);
  await card.getByRole("heading", { name: title }).waitFor();
  assert.equal(await card.count(), 1);
  assert.equal(
    await card.locator("xpath=ancestor::article[contains(@class,'entry')]").getAttribute("data-entry"),
    entry.entry.id,
  );
  assert.equal(await log.locator(".end-state.needs").count(), 0, "no duplicate answer strip");
  const reason = card.getByRole("textbox", { name: "Reason", exact: true });
  if (!(await reason.isVisible())) await card.getByRole("button", { name: /Review & decide/ }).click();
  await reason.fill("Start with a canary");
  await card.getByText("Ask Mira to investigate").click();
  await card.getByLabel("Question for Mira").fill("Is the canary reversible?");
  await card.getByRole("button", { name: "Send question" }).click();
  await log.getByText("A canary is reversible.", { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(host.store.elicitations.get(1).status, "pending");
  await card.getByRole("button", { name: /Open workspace/ }).click();
  const workspace = page.locator("dialog.decision-workspace[open]");
  const largerReason = workspace.getByRole("textbox", { name: "Reason", exact: true });
  await largerReason.waitFor();
  assert.equal(await largerReason.inputValue(), "Start with a canary", "larger workspace shares the inline draft");
  await largerReason.fill("Ship after a canary");
  await workspace.getByRole("button", { name: /Close/ }).click();
  await workspace.waitFor({ state: "hidden" });
  assert.equal(await reason.inputValue(), "Ship after a canary");
  await card.getByRole("button", { name: "Submit answer" }).click();
  await settled(host);
  assert.deepEqual(host.store.elicitations.get(1).answer, { reason: "Ship after a canary" });
  await card.getByText("Ship after a canary", { exact: true }).waitFor();
  assert.equal((await card.locator("[data-status=answered]").count()) > 0, true);
  assert.equal(await log.locator(anchor).count(), 1);
  assert.equal(await page.locator("nav .need", { hasText: title }).count(), 0);

  // Later messages cross a transcript page. Opening the old entry remains sufficient to recover the same card,
  // with no action left to submit and the recorded answer available on demand.
  for (let i = 0; i < 30; i++) {
    await send(host, "Mira", `Later request ${i}.`);
    await settled(host);
  }
  assert.ok(host.entries("Mira").length > 50);
  await page.goto(`${server.url}agent/Mira?entry=${entry.entry.id}`);
  await card.getByRole("heading", { name: title }).waitFor();
  assert.equal(await card.count(), 1);
  await card.getByRole("button", { name: "Show details" }).click();
  await card.getByText("Ship after a canary", { exact: true }).waitFor();
  assert.equal(await card.getByRole("button", { name: "Submit answer" }).count(), 0);
  const id = host.store.requireTrajectory("Mira").id;
  await host.call(null, "retire", { names: ["Mira"] });
  await page.goto(`${server.url}agent/${id}?entry=${entry.entry.id}`);
  await card.getByRole("heading", { name: title }).waitFor();
  assert.equal(await card.count(), 1);
  await card.getByRole("button", { name: "Show details" }).click();
  await card.getByText("Ship after a canary", { exact: true }).waitFor();
});

test("a script-created consultation owns the linked form at its original record position", async () => {
  const host = await startHost(
    tempDir("decision-linked-state-"),
    tempDir("decision-linked-work-"),
    scriptedProvider({ Mira: [say("Ready for the release review."), say("Thanks.")] }).faux,
  );
  await host.call(null, "task_create", { title: "Release review" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Kit", "task_join", { task: 1 });
  await send(host, "Mira", "Prepare for a team decision.");
  await settled(host);
  const origin = host.entries("Mira").at(-1)!;
  const advice = host.store.participants(1).map(({ id, name }) => ({
    participantId: id,
    recommendation: name === "Mira" ? "Alpha" : "Beta",
    rationale: name === "Mira" ? "Less work" : "Better support",
    answer: { plan: name === "Mira" ? "a" : "b" },
    dissent: "Keep minority view",
  }));
  seedConsultation(host, "Mira", {
    judgments: advice,
    reviews: advice,
    task: 1,
    title: "Team recommendation",
    reviewDecision: true,
    elicitation: {
      title: "Pick a release",
      fields: [
        {
          kind: "choice",
          id: "plan",
          label: "Plan",
          options: [
            { value: "a", label: "Alpha" },
            { value: "b", label: "Beta" },
          ],
        },
      ],
    },
  });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "linked form ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const log = page.locator(".log");
  const card = log.locator('[data-decision-anchor="consultation:1"]');
  await card.getByRole("heading", { name: "Team recommendation" }).waitFor();
  assert.equal(
    await card.locator("xpath=ancestor::article[contains(@class,'entry')]").getAttribute("data-entry"),
    origin.entry.id,
  );
  assert.equal(await log.locator("[data-decision-anchor]").count(), 1, "linked elicitation is not a second card");
  assert.equal(await log.locator(".end-state.needs").count(), 0);
  await card.getByRole("button", { name: /Review & decide/ }).click();
  await card.getByRole("radio", { name: /Beta/ }).check();
  await card.getByRole("button", { name: /Open workspace/ }).click();
  const desk = page.locator("dialog.decision-workspace[open]");
  await desk.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const perspectives = desk.locator(".decision-context-toggle");
  await perspectives.waitFor();
  assert.equal(await perspectives.getAttribute("aria-expanded"), "false");
  await perspectives.click();
  await desk.locator(".brief-concern").waitFor();
  assert.ok(await desk.locator(".decision-desk").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await perspectives.click();
  assert.ok(await desk.getByRole("radio", { name: /Beta/ }).isChecked());
  await page.setViewportSize({ width: 1280, height: 800 });
  await desk.locator(".brief-concern").waitFor();
  await desk.locator(".elicit-preview summary").click();
  await desk.locator(".elicit-preview dd").first().waitFor();
  await desk.getByRole("button", { name: /Close/ }).click();
  await desk.waitFor({ state: "hidden" });
  await card.getByRole("button", { name: "Submit answer" }).click();
  await until(() => host.store.consultations.get(1).phase === "complete", "post-decision completion");
  assert.deepEqual(host.store.consultations.get(1).decision, { plan: "b" });
  assert.equal(await log.locator("[data-decision-anchor]").count(), 1);
  await card.locator('[data-status="complete"]').first().waitFor();
});

const tradeoff = {
  title: "Choose the release path",
  fields: [
    {
      kind: "choice",
      id: "plan",
      label: "Plan",
      options: [
        { value: "a", label: "Alpha", description: "Smaller migration" },
        { value: "b", label: "Beta" },
      ],
    },
  ],
};

test("a team trade-off opens immediately; voluntary advice neither blocks nor answers it", async () => {
  const provider = scriptedProvider({ Mira: [say("Ready for the release review."), say("Thanks.")] });
  const host = await startHost(tempDir("team-state-"), tempDir("team-work-"), provider.faux);
  await host.call(null, "task_create", { title: "Ship it" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Kit", "task_join", { task: 1 });
  await send(host, "Mira", "Compare the release paths.");
  await settled(host);
  await host.call("Mira", "elicit", tradeoff);
  assert.equal(host.store.elicitations.pending().length, 1);
  assert.deepEqual(host.store.consultations.list(), []);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const card = page.locator(`.log ${anchor}`);
  await card.getByRole("heading", { name: tradeoff.title }).waitFor();
  const beta = card.getByRole("radio", { name: /Beta/ });
  if (!(await beta.isVisible())) await card.getByRole("button", { name: /Review & decide/ }).click();
  await beta.check();
  await host.call("Kit", "send", {
    to: ["decision:1"],
    revision: 1,
    message: "Keep rollback possible.",
    answer: { plan: "a" },
  });
  await card.getByText("Keep rollback possible.", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Add perspective" }).click();
  await card.getByLabel("Your perspective").fill("See the release review.");
  const search = card.getByRole("combobox", { name: "Search evidence" });
  await search.fill("Ready for the release");
  await card.getByRole("option", { name: /Mira · Entry/ }).click();
  const mira = host.store.requireTrajectory("Mira");
  const source = host.entries("Mira").find((e) => JSON.stringify(e.entry).includes("Ready for the release review."))!;
  const ref = `entry:${mira.id}/${source.entry.id}`;
  await card.getByRole("button", { name: `Remove ${ref}` }).waitFor();
  await search.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "task:1\nhttps://example.org/notes\ntask:1");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await card.getByRole("button", { name: "Post perspective" }).click();
  await card.getByText("Perspective posted").waitFor();
  assert.deepEqual(host.store.rooms.get(1).contributions.at(-1)?.refs, [ref, "task:1", "https://example.org/notes"]);
  assert.equal(await beta.isChecked(), true);
  assert.equal(host.store.elicitations.get(1).answer, null);
  assert.deepEqual(Object.keys(provider.requests), ["Mira"]);
  assert.equal(provider.requests.Mira?.length, 1);
  await card.getByRole("button", { name: "Submit answer" }).click();
  await until(() => host.store.elicitations.get(1).status === "answered", "decision recorded");
  assert.deepEqual(host.store.elicitations.get(1).answer, { plan: "b" });
  assert.equal(await page.locator(".log [data-decision-anchor]").count(), 1);
});

test("a folded decision is a live draft index, independent of the chat composer", async () => {
  const host = await startHost(
    tempDir("outline-state-"),
    tempDir("outline-work-"),
    scriptedProvider({ Mira: [say("Ready."), say("Thanks.")], Kit: [say("Standing by.")] }).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "Stand by." });
  await send(host, "Mira", "Check the launch.");
  await settled(host);
  await host.call("Mira", "elicit", {
    ...tradeoff,
    description: "Decide before launch.",
    fields: [
      { ...tradeoff.fields[0], default: "a", recommended: "b" },
      { kind: "text", id: "memo", label: "Customer message" },
    ],
  });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 900 } });
    page.setDefaultTimeout(6000);
    const reads: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/decisions/elicitation/1")) reads.push(request.url());
    });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Kit"]').click();
    const composer = page.locator("form.composer");
    const message = composer.locator("textarea");
    await message.fill("Private message draft");
    await composer.getByRole("button", { name: "Anchor composer to Kit" }).click();
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const card = page.locator(`.log ${anchor}`);
    const row = card.getByRole("button", { name: /Customer message/ });
    await row.waitFor();
    assert.match(await card.getByRole("button", { name: /Plan/ }).innerText(), /Default\s+Alpha/);
    assert.doesNotMatch(await card.innerText(), /Draft/);
    assert.equal(reads.length, 0);
    assert.equal(await card.locator(".elicit-form").count(), 0);
    await row.click();
    const memo = card.getByRole("textbox", { name: "Customer message", exact: true });
    await memo.waitFor();
    assert.equal(await memo.evaluate((el) => el === document.activeElement), true);
    const height = (await memo.boundingBox())!.height;
    await page.keyboard.press("a");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("Second\nThird\nFourth");
    assert.equal(await memo.inputValue(), "a\nSecond\nThird\nFourth");
    assert.ok((await memo.boundingBox())!.height > height);
    assert.equal(await message.inputValue(), "Private message draft");
    assert.equal(await composer.locator(".ref").count(), 0);
    const feedback = card.locator(".decision-field-feedback").last();
    const summary = feedback.locator("summary");
    await summary.click();
    const note = feedback.getByRole("textbox");
    await note.fill("Scratch");
    await note.fill("");
    assert.equal(await note.isVisible(), true);
    await note.fill("After beta");
    await summary.click();
    assert.match(await summary.innerText(), /After beta/);
    await card.getByRole("button", { name: "Hide details" }).click();
    assert.match(await row.innerText(), /Second/);
    assert.equal(host.store.elicitations.get(1).answer, null);
    await page.setViewportSize({ width: 375, height: 810 });
    assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await card.getByRole("button", { name: /Plan/ }).click();
    assert.equal(await card.getByRole("radio", { name: /Alpha/ }).isChecked(), true);
    assert.equal(await card.getByRole("radio", { name: /Beta/ }).isChecked(), false);
    await card.getByRole("radio", { name: /Beta/ }).check();
    await card.getByRole("button", { name: "Hide details" }).click();
    const plan = card.getByRole("button", { name: /Plan/ });
    assert.doesNotMatch(await plan.innerText(), /Default/);
    assert.match(await plan.innerText(), /Beta/);
    await plan.click();
    await card.locator(".elicit-preview summary").click();
    await card.getByRole("button", { name: "Customer message" }).click();
    assert.equal(await memo.evaluate((el) => el === document.activeElement), true);
    await card.getByRole("button", { name: "Submit answer" }).click();
    await until(() => host.store.elicitations.get(1).status === "answered", "decision recorded");
    assert.deepEqual(host.store.elicitations.get(1).answer, { plan: "b", memo: "a\nSecond\nThird\nFourth" });
    assert.deepEqual(host.store.elicitations.get(1).feedback, { fields: { memo: "After beta" } });
    assert.equal(await message.inputValue(), "Private message draft");
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("a long authorization is prose; only its settled transcript preview is shortened", async () => {
  const question = "Approve the release candidate?";
  const title = `${question} ${"This includes all three regions and the original conditions. ".repeat(5)}Do not deploy.`;
  const host = await startHost(
    tempDir("prose-state-"),
    tempDir("prose-work-"),
    scriptedProvider({ Mira: [say("Ready."), say("Recorded.")] }).faux,
  );
  await send(host, "Mira", "Review.");
  await settled(host);
  await host.call("Mira", "elicit", { title, fields: [{ kind: "boolean", id: "ok", label: "Approve" }] });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1760, height: 900 }, colorScheme: "dark" });
    page.setDefaultTimeout(6000);
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const card = page.locator(`.log ${anchor}`);
    const heading = card.locator(".decision-card-heading h3");
    assert.equal(await heading.textContent(), title);
    assert.equal(await heading.locator("strong").textContent(), question);
    const metrics = () =>
      heading.evaluate((el) => ({
        height: el.clientHeight,
        full: el.scrollHeight,
        line: parseFloat(getComputedStyle(el).lineHeight),
        size: parseFloat(getComputedStyle(el).fontSize),
      }));
    const pending = await metrics();
    assert.ok(pending.size <= 16 && pending.height === pending.full);
    await host.call(null, "elicitation_answer", { id: 1, answer: { ok: true } });
    await settled(host);
    await page.reload();
    await card.getByRole("button", { name: "Show details" }).waitFor();
    for (const width of [1760, 375]) {
      await page.setViewportSize({ width, height: 850 });
      const closed = await metrics();
      assert.ok(closed.height <= 2 * closed.line + 1 && closed.height < closed.full);
      await card.getByRole("button", { name: "Show details" }).click();
      await card.getByText("Recorded decision", { exact: true }).waitFor();
      const expanded = await metrics();
      assert.equal(expanded.height, expanded.full);
      assert.equal(await heading.textContent(), title);
      await card.getByRole("button", { name: "Hide details" }).click();
      assert.equal((await metrics()).height, closed.height);
    }
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});
