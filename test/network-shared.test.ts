import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { network, other } from "./network-fixture.ts";

async function shared(t: TestContext) {
  const { remote, join, row, id } = await network(t);
  const share = (level: "read" | "write" | "private") => remote.host.network!.mail.share(id, level);
  share("write");
  const guest = await (await join(other, {})).open();
  const agent = guest.locator(row);
  await agent.waitFor();
  const thread = guest.locator(".remote-thread");
  const refresh = thread.getByRole("button", { name: "Refresh" });
  const input = thread.getByLabel("Message Mira", { exact: true });
  return { guest, agent, thread, refresh, share, input };
}
const timestamp = new Date().toISOString();
const line = (seq: number) => ({
  seq,
  source: "human",
  entry: { type: "custom_message", timestamp, content: `Question ${seq}` },
});
const answer = {
  seq: 100,
  source: "self",
  entry: {
    type: "message",
    timestamp,
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "[local](/task/1) ![img](https://example.invalid/img)\n\n<script>alert(1)</script>\n\n- [ ] unchecked",
        },
        { type: "toolCall", name: "test", id: "1", arguments: { info: "needle" } },
      ],
    },
  },
};

test("shared paging keeps the reader anchored; keys navigate and search loaded prose without activating it", async (t) => {
  const { guest, agent, thread, refresh } = await shared(t);
  let arrived = false;
  await guest.route("**/api/network/transcript?*", (route) => {
    const page = new URL(route.request().url()).searchParams;
    if (page.has("before")) return route.fulfill({ json: [line(0), line(1), line(2)] });
    if (page.has("after")) return route.fulfill({ json: arrived && page.get("after") === "100" ? [line(101)] : [] });
    return route.fulfill({ json: [...Array.from({ length: 24 }, (_, i) => line(i + 3)), answer] });
  });
  await agent.click();
  const log = thread.locator(".log");
  await log.getByText("test · Call").waitFor();
  assert.equal(await log.locator("a,img,iframe,input,script").count(), 0);
  await log.evaluate((el) => {
    el.scrollTop = 0;
  });
  await thread.locator(".arrivals").waitFor();
  const rowTop = () => log.locator('[data-seq="3"]').evaluate((row) => row.getBoundingClientRect().top);
  const before = await rowTop();
  await log.getByText("Load earlier entries").click();
  await log.locator('[data-seq="0"]').waitFor();
  assert.ok(Math.abs((await rowTop()) - before) < 2);
  arrived = true;
  await refresh.click();
  await thread.getByText(/1 new ↓/).waitFor();
  assert.ok(Math.abs((await rowTop()) - before) < 2);
  await thread.locator(".arrivals").click();
  await guest.keyboard.press("k");
  await log.locator('[data-seq="101"]:focus').waitFor();
  await guest.keyboard.press("ArrowUp");
  await log.locator('[data-seq="100"]:focus').waitFor();
  await guest.keyboard.press("Control+f");
  const find = thread.getByLabel("Find in loaded entries");
  await find.fill("NEEDLE");
  await log.locator(".highlight details[open] pre").waitFor();
  await find.press("Escape");
  await find.waitFor({ state: "hidden" });
  await guest.setViewportSize({ width: 360, height: 680 });
  assert.ok(await log.evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1));
});

test("shared drafts survive downgrades and transcript failures without exposing stale projections or accepting broken decisions", async (t) => {
  const { guest, agent, thread, refresh, share, input } = await shared(t);
  await guest.route("**/api/network/decisions?*", (route) => route.fulfill({ json: [{ questions: [{}] }] }));
  await agent.click();
  await thread.getByText(/Could not check pending decisions/).waitFor();
  await guest.keyboard.press("/");
  await thread.locator("textarea:focus").waitFor();
  await input.fill("my draft");
  await input.press("Shift+Enter");
  await input.press("k");
  await input.press("Escape");
  assert.equal(await input.inputValue(), "my draft\nk");
  assert.equal(await thread.locator("textarea:focus").count(), 0);
  share("read");
  await refresh.click();
  await thread.getByText(/Your draft is kept/).waitFor();
  assert.equal(await input.count(), 0);
  share("write");
  await refresh.click();
  assert.equal(await input.inputValue(), "my draft\nk");
  await guest.route("**/api/network/transcript?*", (route) => route.fulfill({ json: [line(0), line(0)] }));
  await refresh.click();
  await thread.getByText(/Invalid transcript sequence/).waitFor();
  assert.equal(await thread.locator("textarea, .log, .remote-decisions").count(), 0);
  await guest.unroute("**/api/network/transcript?*");
  await thread.getByText("Retry").click();
  assert.equal(await input.inputValue(), "my draft\nk");
  await input.fill("x".repeat(16385));
  assert.equal(await thread.locator("button.send").isDisabled(), true);
  assert.equal((await input.inputValue()).length, 16385);
});

test("a shared send stays locked across navigation and clears only after the destination confirms", async (t) => {
  const { guest, agent, thread, input } = await shared(t);
  const held = Promise.withResolvers<void>();
  let requests = 0;
  await guest.route("**/api/network/send", async (route) => {
    requests++;
    await held.promise;
    return route.continue();
  });
  await agent.click();
  await input.fill("send once");
  const sending = guest.waitForRequest("**/api/network/send");
  await input.press("Enter");
  await sending;
  try {
    await guest.goBack();
    await thread.waitFor({ state: "detached" });
    await guest.goForward();
    await thread.locator("textarea[readonly]").waitFor();
    assert.equal(await input.inputValue(), "send once");
    await input.press("Enter");
    assert.equal(await thread.locator("button.send").isDisabled(), true);
  } finally {
    held.resolve();
  }
  await thread.getByText("Message accepted.").waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(requests, 1);
});

test("an owner can offer one machine messaging without transcript or decisions and remove it", async (t) => {
  const { page, frame, join, row, remote, id } = await network(t);
  const visitor = await join(other, {});
  const guest = await visitor.open();
  await page.locator(row).click();
  const audience = frame.getByLabel("Sharing audience");
  const sharing = frame.getByLabel("Network sharing");
  await audience.selectOption({ label: "sam@work (other · sam) · Inherit" });
  await sharing.selectOption("contact");
  await frame
    .locator(".confirm")
    .getByText(/cannot read history/)
    .waitFor();
  await frame.locator('.confirm button[value="yes"]').click();
  const reads: string[] = [];
  guest.on("request", (request) => {
    if (/\/api\/network\/(transcript|decisions)\?/.test(request.url())) reads.push(request.url());
  });
  await guest.locator(row).click();
  const thread = guest.locator(".remote-thread");
  await thread.getByText(/Transcript and pending decisions are private/).waitFor();
  const input = thread.getByLabel("Message Mira", { exact: true });
  await input.fill("Hello without history");
  await input.press("Enter");
  await thread.getByText("Message accepted.").waitFor();
  assert.deepEqual(reads, []);
  assert.equal(await thread.locator(".log,.remote-decisions").count(), 0);
  assert.equal(remote.host.network!.mail.sharing().rules.length, 1);
  await assert.rejects(visitor.host.network!.decisions("devbox", id), /not available/);
  await sharing.selectOption("default");
  await frame.locator('.confirm button[value="yes"]').click();
  await guest.locator(row).waitFor({ state: "detached" });
  assert.equal(remote.host.network!.mail.sharing().rules.length, 0);
});
