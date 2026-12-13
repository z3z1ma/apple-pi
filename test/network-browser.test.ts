import assert from "node:assert/strict";
import { test } from "node:test";
import { send } from "./harness.ts";
import { network, other } from "./network-fixture.ts";

test("owned agents open native records without pairing and keep same-name drafts on the right machine", async (t) => {
  const { local, remote, page, frame, row } = await network(t);
  await send(local.host, "Mira", "Local question");
  const localRow = page.locator('nav button.trajectory[data-name="Mira"]');
  await localRow.click();
  await page.locator(".log").getByText("Laptop record").waitFor();
  const draft = page.locator("form.composer textarea");
  await draft.fill("Laptop draft");
  await page.locator(row).click();
  const log = frame.locator(".log");
  await log.getByText("Devbox record").waitFor();
  assert.doesNotMatch(await log.innerText(), /Laptop record/);
  const remoteDraft = frame.locator("form.composer textarea");
  assert.equal(await remoteDraft.inputValue(), "");
  await remoteDraft.fill("Remote follow-up");
  await page.goBack();
  await page.locator(".log").getByText("Laptop record").waitFor();
  assert.equal(await draft.inputValue(), "Laptop draft");
  await page.goForward();
  await log.getByText("Devbox record").waitFor();
  assert.equal(await remoteDraft.inputValue(), "Remote follow-up");
  await frame.locator("form.composer button.send").click();
  await log.getByText("Follow-up received").waitFor();
  // Intercept Copy link without touching the system clipboard. Identical names on
  // these two machines must not turn a remote entry link into a local one.
  const entry = log.locator("article.entry", { hasText: "Follow-up received" });
  await entry.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string) => {
        document.body.dataset.copied = text;
      },
    });
  });
  await entry.hover();
  await entry.getByRole("button", { name: "More actions" }).click();
  await frame.getByRole("menuitem", { name: "Copy link" }).click();
  const copied = new URL((await frame.locator("body[data-copied]").getAttribute("data-copied"))!);
  assert.equal(copied.searchParams.get("network"), "devbox");
  assert.equal(copied.searchParams.get("entry"), await entry.getAttribute("data-entry"));
  assert.equal(local.requests.Mira?.length, 1);
  assert.equal(remote.requests.Mira?.length, 2);
});

test("the machine picker starts on the selected host and restores the resulting agent on reload", async (t) => {
  const { local, remote, page, frame } = await network(t);
  await page.locator('.sec-h .add[aria-label="Start an agent"]').first().click();
  await page
    .locator(".machine-dialog .machine-list")
    .getByRole("button", { name: /devbox/ })
    .click();
  await frame.getByRole("heading", { name: "New agent on devbox" }).waitFor();
  const composer = frame.locator("form.composer");
  await composer.locator(".starts .addr").click();
  await frame.locator("#new-agent input[name=name]").fill("Lyra");
  await composer.locator("textarea").fill("Check the folder");
  await composer.locator("button.send").click();
  const response = frame.locator(".log").getByText("Started on devbox");
  await response.waitFor();
  const created = remote.host.state().trajectories.find((a) => a.name === "Lyra")!;
  assert.equal(created.cwd, remote.host.cwd);
  assert.ok(!local.host.state().trajectories.some((a) => a.name === "Lyra"));
  await page.locator(`[data-address="devbox/${created.id}"][aria-current=true]`).waitFor();
  await page.reload();
  await response.waitFor();
});

test("collaborators see only shared records, retry uncertain writes once and lose access on revocation", async (t) => {
  const { remote, page, frame, row, join } = await network(t);
  const guest = await (await join(other, {})).open();
  await guest.locator('[data-remote-host="devbox"]').waitFor();
  assert.equal(await guest.locator(row).count(), 0);
  await page.locator(row).click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  const sharing = frame.getByLabel("Network sharing");
  async function share(value: "read" | "write" | "private") {
    await sharing.selectOption(value);
    if (value !== "private") await frame.locator('.confirm button[value="yes"]').click();
  }
  await remote.host.call("Mira", "elicit", {
    title: "Choose a workspace",
    fields: [{ id: "folder", kind: "text", label: "Which folder?" }],
  });
  await share("read");
  await guest.locator(row).click();
  const thread = guest.locator(".remote-thread");
  await thread.locator(".log").getByText("Devbox record").waitFor();
  const pending = thread.locator(".remote-decisions");
  await pending.locator("summary").click();
  await pending.getByText("Which folder?").waitFor();
  assert.equal(await pending.getByRole("button").count(), 0);
  assert.equal(await thread.locator("textarea").count(), 0);
  assert.equal(await guest.getByRole("button", { name: "Open devbox" }).count(), 0);
  await share("write");
  const input = thread.getByLabel("Message Mira", { exact: true });
  await pending.getByRole("button", { name: "Comment in conversation" }).click();
  assert.equal(await input.inputValue(), "Regarding elicitation #1: ");
  const question = "Regarding elicitation #1: Please check [task:1](/task/1) again";
  await input.fill(question);
  const keys: string[] = [];
  await guest.route("**/api/network/send", async (route) => {
    keys.push(route.request().postDataJSON().key);
    if (keys.length > 1) return route.continue();
    assert.ok((await route.fetch()).ok());
    return route.abort();
  });
  const submit = thread.locator("button.send");
  await submit.click();
  await thread.locator(".composer [role=alert]").waitFor();
  await guest.reload();
  assert.equal(await input.inputValue(), question);
  await submit.click();
  await thread.locator(".composer [role=status]").waitFor();
  await thread.locator(".log").getByText("Follow-up received").waitFor();
  // A collaborator's words should be visible as plain text, not local workspace links.
  const delivery = frame.locator(".log .network-delivery", { hasText: question });
  await delivery.waitFor();
  assert.equal(await delivery.locator("a, button").count(), 0);
  await frame.locator(".log").getByText("Follow-up received").waitFor();
  assert.equal(remote.host.state().elicitations?.[0]?.status, "pending");
  assert.equal(keys.length, 2);
  assert.ok(keys[0] && keys[0] === keys[1]);
  assert.equal(remote.requests.Mira?.length, 2);
  await share("private");
  await guest.locator(".remote-unavailable").waitFor();
  await guest.locator(row).waitFor({ state: "detached" });
  assert.doesNotMatch(await guest.locator("body").innerText(), /Devbox record|Follow-up received/);
});
