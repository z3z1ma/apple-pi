import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { say, send, until } from "./harness.ts";
import { network } from "./network-fixture.ts";

async function onLaptop(t: TestContext) {
  const fixture = await network(t, { local: [say("Laptop follow-up")] });
  const { local, page, frame, row } = fixture;
  await send(local.host, "Mira", "Local question");
  const laptop = 'nav button.trajectory[data-name="Mira"]:not([data-address])';
  await page.locator(laptop).click();
  const record = page.locator(".log");
  await record.getByText("Laptop record").waitFor();
  await page.locator(`${laptop}[data-fresh=false]`).waitFor();
  await page.locator(`${row}[data-fresh=true]`).waitFor();
  return {
    ...fixture,
    laptop,
    record,
    peerRecord: frame.locator(".log"),
    next: page.getByRole("button", { name: "Next unread agent" }),
  };
}

test("Next unread and u cross machines in both directions, but never take letters from a draft", async (t) => {
  const { local, remote, page, frame, row, laptop, record, peerRecord, next } = await onLaptop(t);
  await next.click();
  await peerRecord.getByText("Devbox record").waitFor();
  await page.locator(`${row}[data-fresh=false]`).waitFor();
  await next.waitFor({ state: "hidden" });

  await send(local.host, "Mira", "What changed?");
  await page.locator(`${laptop}[data-fresh=true]`).waitFor();
  await next.waitFor();
  const draft = frame.locator("form.composer textarea");
  await draft.focus();
  await page.keyboard.type("upnf");
  assert.equal(await draft.inputValue(), "upnf");
  await peerRecord.press("u");
  await record.getByText("Laptop follow-up").waitFor();
  await page.locator(`${laptop}[data-fresh=false]`).waitFor();
  await next.waitFor({ state: "hidden" });

  await send(remote.host, "Mira", "Check again");
  await page.locator(`${row}[data-fresh=true]`).waitFor();
  await record.press("u");
  await peerRecord.getByText("Follow-up received").waitFor();
  assert.equal(await draft.inputValue(), "upnf");
  await next.waitFor({ state: "hidden" });
});

test("unread agents snoozed or on leave on another machine are not next", async (t) => {
  const { page, row, next } = await onLaptop(t);
  const mira = page.locator(row);
  await next.waitFor();
  await mira.click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Snooze for an hour/ }).click();
  await page.locator(`${row}[data-snoozed=true][data-fresh=true]`).waitFor();
  await next.waitFor({ state: "hidden" });
  await mira.click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Resume attention/ }).click();
  await next.waitFor();
  await mira.press("d");
  await mira.waitFor({ state: "detached" });
  await next.waitFor({ state: "hidden" });
});

test("the outer rail and the embedded record share navigation, writing, pin and search shortcuts", async (t) => {
  const { local, remote, page, frame, row, id, record, peerRecord } = await onLaptop(t);
  await record.press("Alt+ArrowDown");
  await peerRecord.getByText("Devbox record").waitFor();
  await peerRecord.press("Alt+ArrowUp");
  await record.getByText("Laptop record").waitFor();
  const mira = page.locator(row);
  await mira.click();
  await peerRecord.getByText("Devbox record").waitFor();

  // The first slash comes from the parent document, the second from the child.
  const input = frame.locator("form.composer textarea:focus");
  await mira.press("/");
  await input.waitFor();
  await page.keyboard.type("remote ");
  await peerRecord.press("/");
  await input.waitFor();
  await page.keyboard.type("draft");
  assert.equal(await input.inputValue(), "remote draft");

  await peerRecord.press("p");
  await until(() => remote.host.store.agentPins([id]).get(id), "the devbox pin");
  assert.equal(local.host.state().trajectories.find((a) => a.name === "Mira")!.pinned, null);
  await peerRecord.press("f");
  const filter = page.locator('nav input[aria-label="Filter agents"]:focus');
  await filter.waitFor();
  await page.keyboard.type("devbox");
  await mira.waitFor();
  await filter.press("Escape");
  for (const key of ["Control+k", "Meta+k"]) {
    await peerRecord.press(key);
    const palette = page.locator("dialog.palette[open]");
    await palette.locator("input").fill("Mira");
    await palette.locator(`[data-line="remote:devbox/${id}"]`).waitFor();
    assert.equal(await frame.locator("dialog.palette[open]").count(), 0);
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "hidden" });
  }

  // Once an entry is chosen, f belongs to the record rather than the rail.
  await mira.press("j");
  await peerRecord.locator("article.entry.chosen").waitFor();
  await page.keyboard.press("f");
  await frame.locator("#fork-form:popover-open").waitFor();
});

test("n from a local record opens the waiting form on the right machine", async (t) => {
  const { local, remote, page, frame, record } = await onLaptop(t);
  await remote.host.call("Mira", "elicit", {
    title: "Choose a workspace",
    fields: [{ id: "folder", kind: "text", label: "Which folder?" }],
  });
  const need = page.locator("nav .need", { hasText: "Mira · devbox" });
  await need.waitFor();
  // Both hosts now have a pending form #1 from Mira. The older one is remote.
  await local.host.call("Mira", "elicit", {
    title: "Choose a branch",
    fields: [{ id: "branch", kind: "text", label: "Which branch?" }],
  });
  await page.locator("nav .need", { hasText: "Choose a branch" }).waitFor();
  await record.press("n");
  const sheet = frame.getByRole("dialog", { name: "Needs you" });
  await sheet.getByRole("heading", { name: "Choose a workspace" }).waitFor();
  assert.equal(await page.getByRole("dialog", { name: "Needs you" }).count(), 0, "no local modal covers the form");
  await sheet.getByRole("textbox", { name: "Which folder?" }).fill("build");
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await need.waitFor({ state: "detached" });
  assert.deepEqual(remote.host.store.elicitations.get(1).answer, { folder: "build" });
  assert.equal(local.host.store.elicitations.get(1).status, "pending");
});
