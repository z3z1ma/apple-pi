import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "playwright-core";
import { call, launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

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

test("Side-Thread is a normal unnamed fork at the exact historical selection", async () => {
  const cwd = tempDir("side-thread-work-");
  writeFileSync(join(cwd, "evidence.txt"), "Current workspace evidence\n");
  const script = scriptedProvider({
    Mira: [say("First answer. Explore this precise phrase. Last thought."), say("A newer answer to exclude.")],
    "Side-*": [
      call("bash", { command: "cat evidence.txt" }),
      say(
        [
          "Independent assessment of the selected phrase.",
          ...Array.from({ length: 24 }, (_, i) => `Consideration ${i + 1} from the independent review.`),
        ].join("\n\n"),
      ),
    ],
  });
  const host = await startHost(tempDir("side-thread-state-"), cwd, script.faux);
  const server = await serve(host, 0, () => {});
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
  const posted = page.waitForResponse((r) => r.url().endsWith("/api/ops/fork"), { timeout: 5000 });
  await form.getByRole("button", { name: "Start Side-Thread" }).click();
  const post = await posted;
  const payload = await post.text();
  assert.equal(post.status(), 200, payload);
  const fork = JSON.parse(payload) as { id: string; name: string; entry: string };
  assert.match(fork.name, /^Side-/);
  assert.equal(fork.entry, entry);
  await page.waitForURL((url) => url.searchParams.get("panel") === `agent:${fork.id}`);
  const panelAddress = new URL(page.url()).searchParams.get("panel")!;
  const side = page.locator(".panel");
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/agent/Mira");
  await parent.waitFor();
  const sideRecord = side.getByRole("region", { name: `${fork.name} side record` });
  const latest = side.getByRole("button", { name: "Latest", exact: true });
  await page.waitForFunction(() => (document.querySelector(".side-record")?.scrollTop ?? 0) > 48);
  assert.ok(await latest.isDisabled());
  await sideRecord.focus();
  await sideRecord.press("Home");
  await page.waitForFunction(() => document.querySelector(".side-record")?.scrollTop === 0);
  await latest.click();
  await page.waitForFunction(() => (document.querySelector(".side-record")?.scrollTop ?? 0) > 48);
  assert.ok(await latest.isDisabled(), "Latest returns to the end of the current page, not only from older pages");
  const branch = host.state().trajectories.find((t) => t.id === fork.id)!;
  assert.equal(branch.parent, source.name);
  assert.equal(branch.parent_seq, seq);
  assert.equal(branch.sideThread, true);
  assert.match(JSON.stringify(script.requests[fork.name]), /Current workspace evidence/);
  assert.match(JSON.stringify(script.requests[fork.name]), /What are the limitations\?/);
  assert.match(JSON.stringify(script.requests[fork.name]), /make no edits/i);
  assert.doesNotMatch(JSON.stringify(script.requests[fork.name]), /A newer (answer|question) to exclude/);
  assert.equal(await page.locator(`nav button.trajectory[data-name="${fork.name}"]`).count(), 0);
  assert.equal(host.state().trajectories.find((t) => t.id === source.id)!.last_seq, source.last_seq);

  await page.reload();
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("panel"), panelAddress);
  const answer = host.store
    .entries(fork.id)
    .findLast(
      (row) =>
        row.entry.type === "message" &&
        row.entry.message.role === "assistant" &&
        JSON.stringify(row.entry.message.content).includes("Independent assessment of the selected phrase."),
    )!;
  const ref = `entry:${fork.id}/${answer.entry.id}`;
  await side.getByRole("button", { name: "Attach answer" }).click();
  const composer = page.locator(".composer");
  await composer.locator(`[data-ref="${ref}"]`).waitFor();
  assert.equal(host.state().trajectories.find((t) => t.id === source.id)!.last_seq, source.last_seq);

  // Retired records remain readable, but the active source Side-Thread action is not offered.
  await host.call(null, "retire", { names: ["Mira"] });
  await page.goto(`${server.url}agent/${source.id}?panel=${encodeURIComponent(panelAddress)}`);
  await side.getByText("Independent assessment of the selected phrase.", { exact: true }).waitFor();
  await prose.scrollIntoViewIfNeeded();
  await selectPassage(prose, chosen);
  const quoteTools = page.locator(".quote-tools:popover-open");
  await quoteTools.getByRole("button", { name: "Quote" }).waitFor();
  assert.equal(await quoteTools.getByRole("button", { name: "Side-Thread" }).count(), 0);
});
