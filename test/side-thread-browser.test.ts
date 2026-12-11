import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "playwright-core";
import type { EphemeralBranch } from "../src/core/ephemeral.ts";
import {
  call,
  humanToken,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

async function selectPassage(prose: Locator, words: string) {
  await prose.evaluate((element, quote) => {
    const node = element.firstChild as Text;
    const start = node.data.indexOf(quote);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + quote.length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    dispatchEvent(new PointerEvent("pointerup"));
  }, words);
}

test("Side-Thread keeps the exact historical selection and creates no agent or delivery", async () => {
  const cwd = tempDir("side-thread-work-");
  writeFileSync(join(cwd, "evidence.txt"), "Current workspace evidence\n");
  const script = scriptedProvider({
    Mira: [say("First answer. Explore this precise phrase. Last thought."), say("A newer answer to exclude.")],
    unknown: [call("read", { path: "evidence.txt" }), say("Independent assessment of the selected phrase.")],
  });
  const host = await startHost(tempDir("side-thread-state-"), cwd, script.faux);
  const server = await serve(host, 0, () => {});
  const token = await humanToken(server);
  await send(host, "Mira", "First question.");
  await settled(host);
  await send(host, "Mira", "A newer question to exclude.");
  await settled(host);
  const source = host.state().trajectories.find((t) => t.name === "Mira")!;
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const parent = page.locator(".main article.entry", { hasText: "Explore this precise phrase." });
  const prose = parent.locator(".said p", { hasText: "Explore this precise phrase." });
  await prose.scrollIntoViewIfNeeded();
  const chosen = "Explore this precise phrase.";
  const entry = await parent.getAttribute("data-entry");
  const seq = Number(await parent.getAttribute("data-seq"));
  await selectPassage(prose, chosen);
  await page.locator(".quote-tools:popover-open").getByRole("button", { name: "Side-Thread" }).click();
  const form = page.locator("#side-thread-form:popover-open");
  assert.equal(await form.locator("blockquote").textContent(), chosen);
  assert.equal(await form.getByRole("textbox", { name: "Name of the new agent" }).count(), 0);
  await form.getByRole("textbox", { name: "Question" }).fill("What are the limitations?");
  const posted = page.waitForResponse((r) => r.url().endsWith("/api/ops/ephemeral_ask"), { timeout: 5000 });
  await form.getByRole("button", { name: "Start Side-Thread" }).click();
  const post = await posted;
  const payload = await post.text();
  assert.equal(post.status(), 200, payload);
  assert.match(payload, /"id":\d+/, payload);
  await page.waitForURL((url) => url.searchParams.get("panel")?.startsWith("ephemeral:") === true);
  const panelAddress = new URL(page.url()).searchParams.get("panel")!;
  const id = Number(panelAddress.slice(10));
  const side = page.locator(".panel");
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/agent/Mira");
  await parent.waitFor();
  const response = await fetch(`${server.url}api/ephemeral/${id}`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  const branch = (await response.json()) as EphemeralBranch;
  assert.equal(branch.sourceId, source.id);
  assert.equal(branch.entry, entry);
  assert.equal(branch.seq, seq);
  assert.equal(branch.question, `Selected passage (entry:Mira/${entry}):\n> ${chosen}\n\nWhat are the limitations?`);
  assert.deepEqual(branch.refs, [`entry:Mira/${entry}`]);
  assert.equal(branch.status, "complete");
  assert.equal(branch.toolCalls?.[0]?.name, "read");
  assert.match(branch.toolCalls?.[0]?.result ?? "", /Current workspace evidence/);
  assert.match(JSON.stringify(script.requests.unknown), /Current workspace evidence/);
  await side.getByText("Exploration · 1 tool call", { exact: true }).click();
  await side.getByText("read · complete", { exact: true }).click();
  await side.getByText("Current workspace evidence", { exact: false }).waitFor();
  assert.deepEqual(
    host.state().trajectories.map((t) => t.name),
    ["Mira"],
  );
  assert.equal(host.state().trajectories.find((t) => t.id === source.id)!.last_seq, source.last_seq);
  assert.doesNotMatch(JSON.stringify(script.requests.unknown), /A newer (answer|question) to exclude/);

  await page.reload();
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("panel"), panelAddress);
  await side.getByRole("button", { name: "Attach answer" }).click();
  const composer = page.locator(".composer");
  const attached = composer.locator(`[data-ref="${branch.ref}"]`);
  await attached.waitFor();
  await side.getByRole("button", { name: `Close Ephemeral answer ${id} tab` }).click();
  await side.waitFor({ state: "detached" });
  await attached.click();
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  await side.getByRole("button", { name: "Draft answer to agent" }).click();
  assert.match(await composer.locator("textarea").inputValue(), /Independent assessment of the selected phrase/);
  await composer.locator(`[data-ref="entry:Mira/${entry}"]`).waitFor();
  await attached.waitFor();
  assert.equal(host.state().trajectories.find((t) => t.id === source.id)!.last_seq, source.last_seq);

  // Retired records remain readable, but the active source Side-Thread action is not offered.
  await host.call(null, "retire", { names: ["Mira"] });
  await page.goto(`${server.url}agent/${source.id}?panel=${encodeURIComponent(branch.ref)}`);
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  await prose.scrollIntoViewIfNeeded();
  await selectPassage(prose, chosen);
  const quoteTools = page.locator(".quote-tools:popover-open");
  await quoteTools.getByRole("button", { name: "Quote" }).waitFor();
  assert.equal(await quoteTools.getByRole("button", { name: "Side-Thread" }).count(), 0);
});
