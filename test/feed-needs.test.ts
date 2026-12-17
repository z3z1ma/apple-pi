import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("Catch up shows a pending decision inline and only records a submitted choice", async () => {
  const host = await startHost(
    tempDir("feed-needs-state-"),
    tempDir("feed-needs-work-"),
    scriptedProvider({ Mira: [say("Thanks")] }).faux,
  );
  await host.call("Mira", "elicit", {
    title: "Schedule the rollout",
    fields: [
      {
        id: "when",
        label: "Release window",
        kind: "choice",
        options: [
          { value: "now", label: "Ship now" },
          { value: "later", label: "Wait until Monday" },
        ],
      },
    ],
  });
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(12000);
  const url = new URL(server.launch());
  url.pathname = "/catch-up";
  await page.goto(url.href);
  const needs = page.getByRole("region", { name: "Pending requests" });
  const option = needs.getByRole("radio", { name: "Wait until Monday" });
  await option.check();
  await needs.getByRole("button", { name: /Collapse/ }).click();
  await needs.getByRole("button", { name: /Schedule the rollout/ }).click();
  assert.ok(await option.isChecked());
  assert.equal(host.store.elicitations.get(1).status, "pending");
  await needs.getByRole("button", { name: "Submit answer" }).click();
  await needs.waitFor({ state: "detached" });
  assert.deepEqual(host.store.elicitations.get(1).answer, { when: "later" });
  assert.equal(await page.locator("dialog.sheet[open]").count(), 0);
  assert.equal(new URL(page.url()).pathname, "/catch-up");
});
