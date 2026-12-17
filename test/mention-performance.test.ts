import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("mentions on a long record stay small and responsive, while searching older entries by text and number", async (t) => {
  const host = await startHost(
    tempDir("mention-state-"),
    tempDir("mention-work-"),
    scriptedProvider({ Mira: [], Sol: [] }).faux,
  );
  await host.call(null, "spawn", { name: "Sol", message: "" });
  const id = host.store.trajectory("Mira")!.id;
  const timestamp = new Date().toISOString();
  const first = (host.entries("Mira").at(-1)?.seq ?? -1) + 1;
  const count = 800;
  // Long message records, including a match past the display limit and deep in the entry itself.
  host.store.transaction(() => {
    for (let i = 0; i < count; i++) {
      const text = `Recorded step ${i}. ${"Long recorded text. ".repeat(600)}${i === 0 ? " unique-search-word" : ""}`;
      host.store.addEntry(id, first + i, {
        type: "message",
        id: `mention-${i}`,
        parentId: i ? `mention-${i - 1}` : null,
        timestamp,
        message: { role: "user", content: [{ type: "text", text }], timestamp: 0 },
      });
    }
  });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const field = page.locator("form.composer textarea");
  const fullReads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/entries") && !new URL(request.url()).search)
      fullReads.push(request.url());
  });
  await page.goto(server.launchAt("/floor"));
  await page.locator(".hostbar").waitFor();
  // Address Mira from the floor; there is no agent record viewer to confuse the measured requests.
  await field.fill("@Mira");
  await page.locator('#mention-list [data-agent="Mira"]').click();
  const entryRows = page.locator('#mention-list [data-group="Entries of Mira"]');
  const response = page.waitForResponse(
    (response) => response.url().includes("/entry-mentions?q=") && new URL(response.url()).searchParams.get("q") === "",
  );
  await field.pressSequentially("@");
  const completion = await response;
  const payload = await completion.text();
  await entryRows.first().waitFor();
  assert.equal(await entryRows.count(), 40, "the broad query has a bounded result list");
  assert.ok(payload.length < 20_000, `the entire suggestion payload is small (${payload.length} characters)`);
  assert.deepEqual(fullReads, [], "completion never downloads the whole record");
  const formerSize = JSON.stringify(host.entries("Mira")).length;
  t.diagnostic(
    `Full transcript ${formerSize.toLocaleString()} chars; completion ${payload.length.toLocaleString()} chars`,
  );

  await field.fill("@Mira @unique-search-word");
  await entryRows.first().waitFor();
  assert.equal(await entryRows.count(), 1);
  assert.match(await entryRows.first().innerText(), /Recorded step 0\..*unique-search-word/);
  await field.press("Enter");
  await page.locator('.composer [data-ref="entry:Mira/mention-0"]').waitFor();

  await field.fill(`@Mira @#${first + 1}`);
  await entryRows.first().waitFor();
  assert.match(await entryRows.first().innerText(), /Recorded step 1\./, "exact sequence outranks prefix matches");
  await field.press("Enter");
  await page.locator('.composer [data-ref="entry:Mira/mention-1"]').waitFor();

  // Even a delayed entry search must not block local agent completions or re-open the picker after Escape.
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested!: () => void;
  const requestSeen = new Promise<void>((resolve) => {
    requested = resolve;
  });
  await page.route("**/entry-mentions?*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("q") === "recorded") {
      requested();
      await delayed;
    }
    await route.continue().catch(() => {});
  });
  await field.fill("@Mira @recorded");
  await requestSeen;
  await field.press("Enter");
  assert.equal(await field.inputValue(), "@Mira @recorded", "pending search does not pick a fresh agent or send");
  await field.fill("@Mira @Sol");
  await page.locator('#mention-list [data-agent="Sol"]').waitFor();
  await field.press("Enter");
  assert.equal(await field.inputValue(), "@Mira @Sol ");
  release();
  assert.equal(await page.locator("#mention-list:popover-open").count(), 0);
  assert.deepEqual(fullReads, []);
});
