import assert from "node:assert/strict";
import { test } from "node:test";
import { type Page } from "playwright-core";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import {
  call,
  launchBrowser,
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

const act =
  (text: string, tool: string, args: Parameters<typeof fauxToolCall>[1]): Step =>
  () =>
    fauxAssistantMessage([fauxText(text), fauxToolCall(tool, args)]);
const TURNS = 16;

const gapToEnd = (page: Page) =>
  page.locator(".log").evaluate((log) => log.scrollHeight - log.scrollTop - log.clientHeight);
const firstShown = (page: Page) =>
  page.locator(".log").evaluate((log) => {
    const top = log.getBoundingClientRect().top;
    const article = [...log.querySelectorAll<HTMLElement>("article.entry[data-seq]")].find(
      (a) => a.getBoundingClientRect().bottom > top + 1,
    );
    return article && { seq: article.dataset.seq, offset: Math.round(article.getBoundingClientRect().top - top) };
  });

test("the record keeps the human's place, folds finished turns, and forks and quotes from what it shows", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = { Vera: [] };
  for (let k = 1; k <= TURNS; k++)
    scripts.Vera!.push(
      act(`Turn ${k}: looking at part ${k}.`, "bash", { command: `echo part ${k}` }),
      call("bash", { command: k === 3 ? `echo "fixture ${k} missing" >&2; exit 1` : `echo "check ${k}: ok"` }),
      call("bash", { command: `echo "again ${k}: ok"` }),
      say(`Part ${k} is done. The scanner closes the string at the end of input.`),
    );
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "start", { name: "Vera", message: "Turn 1. Read the scanner." });
    await settled(host);
    for (let k = 2; k <= TURNS; k++) {
      await send(host, "Vera", `Turn ${k}. Check part ${k}.`);
      await settled(host);
    }
    const fromMira = async (message: string, answer: string) => {
      scripts.Vera!.push(say(answer));
      await host.call("Mira", "send", { to: ["Vera"], wake: true, message });
    };

    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    const veraId = host.store.trajectory("Vera")!.id;
    const transcript = host.entries("Vera");
    assert.ok(transcript.length > 50, "the record contains more than one page");
    const log = page.locator(".log");
    // Even if the human has not seen most of this long record, opening it without a saved reading position
    // should load its newest page rather than a window around the unread boundary.
    await page.evaluate(
      ({ id, seq }) => {
        localStorage.setItem("apple-pi-seen", JSON.stringify({ [id]: seq }));
        sessionStorage.removeItem("apple-pi-reading-v2");
        // The previous storage format could not distinguish a deliberate reading position from an unread jump.
        sessionStorage.setItem("apple-pi-reading", JSON.stringify({ Vera: { seq, offset: 0, follow: false } }));
      },
      { id: veraId, seq: transcript[0]!.seq },
    );
    // Subsequent opens reuse whatever position the opening scroll persisted.
    for (let i = 0; i < 3; i++) {
      if (i === 2) {
        // A stale saved position (e.g. from an earlier holder of this name) cannot take precedence over the tail.
        await page.evaluate(
          (seq) => {
            sessionStorage.setItem("apple-pi-reading-v2", JSON.stringify({ Vera: { seq, offset: 0, follow: false } }));
          },
          transcript.at(-1)!.seq + 1000,
        );
      }
      await page.goto(`${origin}/t/Vera`);
      await page.getByRole("combobox", { name: "Record detail" }).selectOption("tools");
      await log.getByText(`Part ${TURNS} is done.`).waitFor();
      await page.waitForFunction(() => {
        const el = document.querySelector(".log")!;
        return el.scrollHeight - el.scrollTop - el.clientHeight < 8;
      });
      // Delayed layout (e.g. content-visibility, fonts) must not turn an opening scroll into a saved reading place.
      for (let frame = 0; frame < 3; frame++) {
        await page.waitForTimeout(100);
        assert.ok((await gapToEnd(page)) < 8, "an opened record stays at its end");
      }
      if (i < 2) await page.goto(origin);
    }
    const third = page.locator(".turn.folded", { has: page.getByText("Turn 3. Check part 3.") });
    const first = log.getByText("Turn 1. Read the scanner.");
    await until(
      async () => (await log.evaluate((element) => (element.scrollTop = 0)), (await first.count()) > 0),
      "the record to read back to its start",
    );
    await third.locator(".turn-fold .fail-fact", { hasText: "1 failed" }).waitFor();
    await third.locator(".output.stderr", { hasText: "fixture 3 missing" }).waitFor();
    assert.equal(await third.getByText("echo part 3").count(), 0, "a folded turn hides the calls that did not fail");
    await third.getByText("Part 3 is done.").waitFor();
    // Folded turns use content-visibility; newly laid-out turns can change the
    // bottom between assigning scrollTop and the queued scroll event. Wait for
    // the record to acknowledge following, not just a transient zero gap.
    await until(async () => {
      await log.evaluate((element) => (element.scrollTop = element.scrollHeight));
      return (
        (await gapToEnd(page)) < 8 &&
        (await page.evaluate(
          () => JSON.parse(sessionStorage.getItem("apple-pi-reading-v2") ?? "{}").Vera?.follow === true,
        ))
      );
    }, "the record back at its end and following");
    // This section checks raw peer arrivals and transcript navigation, rather than the default conversation summary.
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("full");
    await fromMira("Vera, one more look.", "Looked once more.");
    await log.getByText("Looked once more.").waitFor();
    await page.waitForFunction(() => {
      const element = document.querySelector(".log")!;
      return element.scrollHeight - element.scrollTop - element.clientHeight < 8;
    });

    await log.evaluate((element) => (element.scrollTop = 400));
    await page.waitForTimeout(300);
    const before = await log.evaluate((element) => element.scrollTop);
    await fromMira("Vera, and one more.", "Looked again.");
    const arrivals = page.locator(".arrivals");
    await arrivals.waitFor();
    assert.match(await arrivals.innerText(), /new/);
    assert.equal(
      await log.evaluate((element) => element.scrollTop),
      before,
      "nothing moves while the human reads above",
    );
    await arrivals.click();
    await page.waitForFunction(() => {
      const frame = document.querySelector(".log")!.getBoundingClientRect();
      const unseen = [...document.querySelectorAll(".log article.entry")].find((a) =>
        a.textContent!.includes("Vera, and one more."),
      );
      const box = unseen?.getBoundingClientRect();
      return box && box.top >= frame.top - 1 && box.top < frame.bottom - box.height / 2;
    });

    await log.evaluate((element) => (element.scrollTop = 600));
    await page.waitForTimeout(300);
    const reading = await firstShown(page);
    await page.goto(`${origin}/t/Mira`);
    await page.locator(".record-view").waitFor();
    await page.goto(`${origin}/t/Vera`);
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("full");
    await log.locator("article.entry").last().waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(await firstShown(page), reading, "the record opens where the human was reading");

    // The fork form opens at its entry, goes with it, and gives focus back to it.
    const human = log.locator("article.entry.human", { hasText: "Turn 5. Check part 5." });
    await human.scrollIntoViewIfNeeded();
    await human.focus();
    await human.locator(".edit-fork").click();
    const fork = page.locator("#fork-form:popover-open");
    await fork.waitFor();
    assert.equal(await fork.locator("textarea").inputValue(), "Turn 5. Check part 5.");
    const beside = async () => {
      const [form, entry, frame] = [
        (await fork.boundingBox())!,
        (await human.boundingBox())!,
        (await log.boundingBox())!,
      ];
      return Math.abs(form.y - entry.y) < 48 && form.x > entry.x && form.y >= frame.y;
    };
    assert.ok(await beside(), "the form opens beside its entry");
    await page.mouse.move(640, 700);
    await log.evaluate((element) => (element.scrollTop += 60));
    await page.waitForTimeout(100);
    assert.ok(await beside(), "the form goes with its entry when the record scrolls");
    await page.keyboard.press("Escape");
    await fork.waitFor({ state: "hidden" });
    await page.waitForFunction(
      () =>
        document.activeElement?.textContent?.includes("Turn 5. Check part 5.") &&
        document.activeElement.matches("article.entry"),
    );
    await log.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await page.keyboard.press("f");
    await fork.waitFor();
    assert.ok(await beside(), "f brings the chosen entry back into view and opens the form beside it");
    await page.keyboard.press("Escape");

    const words = log.locator("article.entry", { hasText: "Part 6 is done." }).locator(".said p");
    const tools = page.locator(".quote-tools:popover-open");
    const offer = async () => {
      await words.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await words.selectText();
      await page.mouse.up();
      await log.dispatchEvent("pointerup");
      await tools.waitFor();
    };
    const below = async () => Math.round((await tools.boundingBox())!.y - (await words.boundingBox())!.y);
    await offer();
    const gap = await below();
    await log.evaluate((element) => (element.scrollTop -= 40));
    await page.waitForTimeout(100);
    assert.equal(await below(), gap, "the quote tools stay with the selected text while the record scrolls");
    await page.evaluate(() => getSelection()!.removeAllRanges());
    await tools.waitFor({ state: "hidden" });
    await offer();
    await page.locator(".quote-tools .quote").click();
    const id = await log.locator("article.entry", { hasText: "Part 6 is done." }).getAttribute("data-entry");
    const draft = await page.locator("form.composer textarea").inputValue();
    assert.ok(draft.startsWith("> Part 6 is done. The scanner closes the string at the end of input."), draft);
    assert.ok(!draft.includes("entry:"), "the message keeps only words");
    await page.locator(`form.composer .ref[data-ref="entry:Vera/${id}"]`).waitFor();

    const open = log.locator("section.turn:not(.folded)", {
      has: page.locator("article.entry", { hasText: "Part 6 is done." }),
    });
    await open.locator(".turn-readings").waitFor();
    assert.equal(await open.locator(".readings").count(), 1, "an open turn has one readings line, at its head");
    await open.locator(".author .inf").first().click();
    const own = open.locator(".readings:not(.turn-readings)");
    assert.match(await own.innerText(), /inference \d+/, "each inference's mark opens its own readings");
    await own.locator(".saw").click();
    await page.waitForURL((url) => /^stack:\d+$/.test(url.searchParams.get("panel") ?? ""));

    // A sent quote reads as words and a chip by what it points to, in the record and in the turn bar.
    scripts.Vera!.push(say("Noted."));
    await page.locator("form.composer textarea").fill(`${draft}Why?`);
    await page.click("form.composer button.send");
    const sent = log.locator("article.entry.human", { hasText: "Why?" });
    await sent.locator(`.ref[data-ref="entry:Vera/${id}"]`).waitFor();
    await log.getByText("Noted.").waitFor();
    await page.waitForTimeout(300);
    assert.doesNotMatch(await log.innerText(), /References:|entry:Vera\//, "no raw reference is printed in the record");
    assert.doesNotMatch(
      await page.locator(".turn-bar").innerText(),
      /References:|entry:/,
      "no raw reference is printed in the turn bar",
    );

    // On a fresh record page the record's keys work at once and win over the rail's.
    await page.goto(`${origin}/t/Vera`);
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("full");
    await log.locator("article.entry").last().waitFor();
    await page.getByRole("combobox", { name: "Record detail" }).blur();
    await page.keyboard.press("j");
    await log.locator("article.entry.chosen").waitFor();
    assert.equal(
      await log.locator("article.entry.chosen").getAttribute("data-seq"),
      await log.locator("article.entry[tabindex]").last().getAttribute("data-seq"),
      "the first j chooses the latest entry",
    );
    await page.keyboard.press("f");
    await fork.waitFor();
    await page.waitForFunction(() => document.querySelector("#fork-form")!.contains(document.activeElement));
    assert.equal(await page.locator(".rail input:focus").count(), 0, "f forks the chosen entry, not the rail filter");
    await page.keyboard.press("Escape");
    await log.evaluate((element) => (element.scrollTop = 0));
    await page.waitForTimeout(200);
    await page.locator(".turn-bar .turn-at", { hasText: "turn 1 of" }).waitFor();
    await page.keyboard.press("[");
    await page.waitForTimeout(200);
    assert.equal(await log.evaluate((element) => element.scrollTop), 0, "[ at the first turn does nothing");
    const output = log.locator('pre[data-stream="stderr"]').first();
    await output.focus();
    await page.keyboard.press("ArrowDown");
    await output.locator(".ln.picked").waitFor();
    await page.keyboard.press("a");
    await page.locator('form.composer .ref[data-ref*="#stderr:L1-L1"]').waitFor();

    // Retired records have no live trajectory info (and no unread boundary), but still open at the end.
    await host.call(null, "retire", { names: ["Vera"] });
    await page.evaluate(() => sessionStorage.removeItem("apple-pi-reading-v2"));
    await page.goto(`${origin}/agent/${veraId}`);
    await page.locator(".record-head .head-facts", { hasText: "retired" }).waitFor();
    await log.getByText("Noted.").waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector(".log")!;
      return el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    });
    await page.waitForTimeout(300);
    assert.ok((await gapToEnd(page)) < 8, "the retired record opens at its end");
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("the record follows growing streamed text until the reader moves up, then resumes at the end", async () => {
  const text = Array.from(
    { length: 100 },
    (_, n) => `Paragraph ${n}: streamed output fills another line of the conversation.\n\n`,
  ).join("");
  const { faux } = scriptedProvider({ Mira: [say(text)] }, { tokensPerSecond: 500, tokenSize: { min: 20, max: 20 } });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/t/Mira`);
    await send(host, "Mira", "Write a long answer.");
    const log = page.locator(".log");
    await page.locator(".streaming").waitFor();
    await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForFunction(() => document.querySelector(".log")!.scrollHeight > 1000);
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(200);
      assert.ok((await gapToEnd(page)) < 8, "stream follows the bottom as it grows");
    }
    // A script-only scroll during a reflow is indistinguishable from a layout clamp.
    // Exercise actual reader input and require the record to acknowledge detachment.
    await log.hover();
    await page.mouse.wheel(0, -500);
    await page.locator(".log:not(.following)").waitFor();
    const top = await log.evaluate((el) => el.scrollTop);
    await page.waitForTimeout(500);
    assert.equal(await log.evaluate((el) => el.scrollTop), top, "reading above the stream does not jump down");
    await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForFunction(() => {
      const el = document.querySelector(".log")!;
      return el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    });
    await settled(host);
    await page.waitForFunction(() => {
      const el = document.querySelector(".log")!;
      return !document.querySelector(".streaming") && el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    });
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a temporary layout clamp does not detach the chat from its tail", async () => {
  const answer = "A paragraph of the answer.\n\n".repeat(60);
  const { faux } = scriptedProvider({ Mira: [say(answer)] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Write an answer.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  await page.goto(server.launch());
  await page.locator(".hostbar").waitFor();
  await page.goto(new URL("/agent/Mira", server.url).href);
  const log = page.locator(".log");
  await page.waitForFunction(() => (document.querySelector(".log")?.scrollTop ?? 0) > 500);
  // Like replacing a streaming preview with measured content, the intermediate layout clamps
  // scrollTop before the browser delivers a single resize/scroll notification for the result.
  await log.evaluate((el) => {
    const body = el.querySelector<HTMLElement>(".log-in")!;
    body.style.display = "none";
    if (el.scrollTop !== 0) throw new Error("expected an intermediate clamp");
    body.style.display = "";
    body.style.paddingBottom = "100px";
  });
  await page.waitForFunction(
    () => {
      const el = document.querySelector(".log.following");
      return el && el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    },
    undefined,
    { timeout: 3000 },
  );
  await log.hover();
  await page.mouse.wheel(0, -250);
  await page.locator(".log:not(.following)").waitFor();
  const reading = await log.evaluate((el) => el.scrollTop);
  await log.locator(".log-in").evaluate(async (el) => {
    (el as HTMLElement).style.paddingBottom = "250px";
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
  assert.equal(await log.evaluate((el) => el.scrollTop), reading);
  await log.focus();
  await page.keyboard.press("End");
  await page.locator(".log.following").waitFor();
  assert.ok((await gapToEnd(page)) < 2);
});
