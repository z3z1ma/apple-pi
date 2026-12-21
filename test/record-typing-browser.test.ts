import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxText, fauxThinking } from "@earendil-works/pi-ai";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const name = "Writer";

test("the chat caret tracks live text and stays still with reduced motion", async () => {
  // Keep streaming the same line after the matching prefix so a slow frame cannot skip the code caret.
  const code = "const count = readings.filter((reading) => reading.value > 0).length;";
  const answer =
    "A short opening paragraph.\n\n- A first item\n- This final item keeps growing for a while.\n\n```js\n" +
    code +
    "\n```";
  const response = Promise.withResolvers<void>();
  const provider = scriptedProvider(
    {
      [name]: [
        say("Ready."),
        async () => {
          await response.promise;
          return fauxAssistantMessage([fauxText(answer), fauxThinking("Reviewing what I wrote. ".repeat(3))]);
        },
      ],
    },
    { tokensPerSecond: 8, tokenSize: { min: 1, max: 1 } },
  );
  const host = await startHost(tempDir("record-typing-state-"), tempDir("record-typing-work-"), provider.faux);
  await host.call(null, "spawn", { name, message: "Ready?" });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.goto(server.launch());
  await page.locator(".hostbar").waitFor();
  await page.goto(new URL(`/agent/${name}`, server.url).href);
  const chat = page.locator(".record-view .log");
  await chat.getByText("Ready.", { exact: true }).waitFor();
  const live = chat.locator(".streaming");
  const caret = chat.locator(".typing-caret");
  try {
    await send(host, name, "Write an answer.");
    await chat.getByText("Write an answer.", { exact: true }).waitFor();
    assert.equal(await caret.count(), 0, "waiting for the provider is not typing");
  } finally {
    response.resolve();
  }

  const paragraphCaret = live.locator(".said > p > .typing-caret");
  await paragraphCaret.waitFor();
  const paragraph = await paragraphCaret.evaluate((element) => {
    const before = element.previousSibling!;
    const last = document.createRange();
    last.selectNodeContents(before);
    const text = Array.from(last.getClientRects()).at(-1)!;
    const marker = element.getBoundingClientRect();
    return {
      gap: marker.left - text.right,
      sameLine: marker.top < text.bottom && marker.bottom > text.top,
      animation: getComputedStyle(element).animationName,
      hiddenFromAT: element.getAttribute("aria-hidden"),
    };
  });
  assert.ok(paragraph.sameLine && paragraph.gap >= 0 && paragraph.gap <= 3);
  assert.equal(paragraph.animation, "none");
  assert.equal(paragraph.hiddenFromAT, "true");

  const item = live.locator("li").filter({ hasText: "This final item" });
  await item.locator(".typing-caret").waitFor();
  const codeLine = live.locator(".ln").filter({ hasText: "const count" });
  await codeLine.locator(".typing-caret").waitFor();
  await caret.waitFor({ state: "detached" });
  assert.ok(await live.isVisible(), "the text preview can remain while the provider is no longer typing text");
  await settled(host);
  await chat.getByText(code, { exact: true }).waitFor();
  assert.equal(await caret.count(), 0, "the finalized answer has no caret");
});
