import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import assert from "node:assert/strict";
import { test } from "node:test";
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

test("a working agent opens on Turn, follows the run without taking over Results and resets on the next run", async () => {
  const gate = Promise.withResolvers<void>();
  const { faux, requests } = scriptedProvider({
    Mira: [
      say("First report."),
      call("runs", {}),
      call("send", { to: ["human"], message: "Checking." }),
      async (messages) => {
        await gate.promise;
        return say("Second report.")(messages);
      },
      say("Third report."),
    ],
  });
  const host = await startHost(tempDir("turn-ui-"), tempDir("work-"), faux);
  await send(host, "Mira", "Start.");
  await settled(host);
  await send(host, "Mira", "Check again.");
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  const deck = page.locator(".workspace-deck");
  const button = (name: string) => deck.getByRole("button", { name, exact: true });
  const steps = deck.locator(".turn-meters div").filter({ hasText: "Steps" }).locator("dd");
  try {
    await until(() => requests.Mira?.length === 4, "waiting on the second run");
    await page.goto(app.launchAt(`/nucleus/${host.store.requireTrajectory("Mira").id}`));
    await page.getByRole("button", { name: "Inspect Mira", exact: true }).click();
    await deck.getByText("1 out", { exact: true }).waitFor();
    assert.equal(await button("Turn").getAttribute("aria-pressed"), "true");
    await button("Turn").locator(".nu-dot").waitFor();
    await deck.locator(".turn-hint").filter({ hasText: "→ human" }).waitFor();
    await deck.locator(".turn-excerpt").filter({ hasText: "Check again." }).waitFor();
    assert.equal(await steps.textContent(), "2");
    await deck.getByRole("slider").press("ArrowLeft");
    await deck.getByText(/Step 1 · runs/).waitFor();
    await button("Results").click();
    await deck.getByText("First report.").waitFor();
    await deck.locator(".reply-question").filter({ hasText: "Start." }).waitFor();
    await button("Collapse").click();
    await button("Show input").click();
  } finally {
    gate.resolve();
  }
  await settled(host);
  await button("Older reply").waitFor();
  assert.ok(await deck.getByText("First report.").isVisible());
  await button("Turn").locator(".nu-dot").waitFor({ state: "detached" });
  await page.keyboard.press("[");
  await deck.getByText("Replied", { exact: true }).waitFor();
  await deck.getByText(/Last turn/).waitFor();
  assert.equal(await deck.locator(".nu-pages").evaluate((el) => getComputedStyle(el).outlineStyle), "none");
  await steps.filter({ hasText: "3" }).waitFor();
  const run = await deck.locator(".nu-byline").textContent();
  await button("Show composer").click();
  const draft = page.locator(".composer textarea");
  await draft.fill("A follow-up");
  await send(host, "Mira", "Once more.");
  await settled(host);
  await deck.getByText("Third report.").waitFor();
  assert.equal(await button("Results").getAttribute("aria-pressed"), "true");
  assert.ok(await draft.evaluate((el) => el === document.activeElement));
  await button("Turn").click();
  await steps.filter({ hasText: "1" }).waitFor();
  assert.notEqual(await deck.locator(".nu-byline").textContent(), run);
  await button("Read latest reply").click();
  await deck.getByText("Third report.").waitFor();
  await button("Older reply").click();
  await deck.getByText("Second report.").waitFor();
  await deck.locator(".reply-question").filter({ hasText: "Check again." }).waitFor();
  await deck.getByText("Second report.").waitFor();
  await page.keyboard.press("ArrowRight");
  await deck.getByText("First report.").waitFor();
  await page.keyboard.press("Shift+ArrowLeft");
  await deck.getByText("Third report.").waitFor();
  await button("Close reading").click();
  await page.getByRole("button", { name: "Inspect Mira", exact: true }).click();
  await deck.getByText("Third report.").waitFor();
  assert.equal(await button("Results").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("[");
  await deck.getByText("Replied", { exact: true }).waitFor();
  await page.keyboard.press("]");
  await deck.getByText("Third report.").waitFor();
});

test("reader retries unavailable history and shows the original input separately from a resume", async () => {
  const { faux } = scriptedProvider({
    Mira: [call("select", { any: [{ message: { from: "Kit" } }] }), say("The blue sample passed.")],
    Kit: [],
  });
  const host = await startHost(tempDir("turn-resume-"), tempDir("work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "Which sample passed?");
  await settled(host);
  await host.call("Kit", "send", { to: ["Mira"], wake: true, message: "Blue passed." });
  await settled(host);
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 390, height: 844 } });
  for (const api of ["turn", "replies"])
    await page.route(`**/api/trajectories/*/${api}`, (route) => route.fulfill({ status: 404 }), { times: 1 });
  await page.goto(app.launchAt("/nucleus/Mira"));
  const deck = page.locator(".workspace-deck");
  const button = (name: string) => deck.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "Inspect Mira", exact: true }).click();
  await deck.getByText("The blue sample passed.").waitFor();
  await button("Retry history").click();
  await deck.locator(".reply-question").filter({ hasText: "Which sample passed?" }).waitFor();
  await button("Turn input").click();
  const dialog = deck.getByRole("dialog");
  await dialog.getByText("Original input · Human").waitFor();
  await dialog.getByText("Which sample passed?").waitFor();
  await button("Next input").click();
  await dialog.getByText("Resumed by · Kit").waitFor();
  await dialog.getByText("Blue passed.").waitFor();
  await button("Close input").click();
  await button("Turn").click();
  await button("Retry").waitFor();
  assert.equal(await button("Retry").evaluate((b) => getComputedStyle(b).borderWidth), "0px");
  await button("Retry").click();
  await deck.locator(".turn-excerpt").filter({ hasText: "Which sample passed?" }).waitFor();
});

test("Results pairs a long ask with delivered follow-ups, not a later turn", async () => {
  const gate = Promise.withResolvers<void>();
  const { faux, requests } = scriptedProvider({
    Mira: [
      async () => {
        await gate.promise;
        return fauxAssistantMessage([fauxText("Checking now."), fauxToolCall("runs", {})], { stopReason: "toolUse" });
      },
      say("First answer."),
      say("Next answer."),
    ],
  });
  const host = await startHost(tempDir("turn-follow-"), tempDir("work-"), faux);
  await send(host, "Mira", "Check mobile. ".repeat(100));
  try {
    await until(() => requests.Mira?.length === 1, "inference underway");
    await send(host, "Mira", "Check Safari.");
    await send(host, "Mira", "Keep the composer.");
  } finally {
    gate.resolve();
  }
  await settled(host);
  await send(host, "Mira", "New request.");
  await settled(host);
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(app.launchAt("/nucleus/Mira"));
  await page.getByRole("button", { name: "Inspect Mira", exact: true }).click();
  const deck = page.locator(".workspace-deck");
  const button = (name: string) => deck.getByRole("button", { name, exact: true });
  const input = deck.locator(".reply-input");
  await input.getByText("New request.").waitFor();
  assert.equal(await input.locator(".reply-question").count(), 1);
  await button("Older reply").click();
  await input.getByText("Keep the composer.").waitFor();
  await input.getByText(/Check mobile/).waitFor();
  assert.equal(await input.getByText("Check Safari.").count(), 0);
  const first = input.locator(".reply-question").first();
  assert.ok(await first.evaluate((el) => el.scrollHeight > el.clientHeight));
  await button("Show all").click();
  await input.getByText("Check Safari.").waitFor();
  assert.ok(await first.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  await button("Show less").click();
  await button("Older reply").click();
  await deck.getByText("Checking now.").waitFor();
  await input.getByText(/Check mobile/).waitFor();
  assert.equal(await input.locator(".reply-question").count(), 1);
  await button("Show all").click();
  await button("Newer reply").click();
  await input.getByText("Keep the composer.").waitFor();
  await button("Collapse").click();
  await button("Newer reply").click();
  await input.getByText("New request.").waitFor();
  await button("Older reply").click();
  await button("Show input").click();
  await input.getByText("Keep the composer.").waitFor();
});
