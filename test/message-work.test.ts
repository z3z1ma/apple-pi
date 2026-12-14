import assert from "node:assert/strict";
import { test } from "node:test";
import { call, launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("follow work uses run boundaries, UUID receipts, and explicit links, not names in prose or later turns", async () => {
  const { faux } = scriptedProvider({
    Mira: [
      call("task_create", { title: "Profile startup" }),
      call("spawn", { name: "Kid", message: "Profile loading", task: 1 }),
      call("send", { to: ["Ada"], message: "Measure", wake: true }),
      say("Started Impostor."),
      say("New request"),
    ],
    Kid: [call("bash", { command: "true" }), say("Measured loading"), say("Not the first run")],
    Ada: [say("Measured time")],
  });
  const host = await startHost(tempDir("follow-state-"), tempDir("follow-work-"), faux);
  await host.call(null, "spawn", { name: "Ada", message: "" });
  const id = Number((await send(host, "Mira", "Profile this")).id);
  await settled(host);
  await host.call(null, "link", { from: `message:${id}`, relation: "informs", to: "task:1" });
  await send(host, "Kid", "New question");
  await send(host, "Mira", "Different work");
  await settled(host);
  const work = host.store.messageWork(id)!;
  assert.deepEqual(
    work.visits.map((v) => v.name),
    ["Mira", "Kid", "Ada"],
  );
  const [mira, kid, ada] = work.visits;
  assert.equal(mira!.run?.wake, 1);
  assert.equal(mira!.created[0]?.title, "Profile startup");
  assert.equal(kid!.via?.operation, "spawn");
  assert.equal(kid!.run?.task, 1);
  assert.equal(kid!.run?.commands, 1);
  assert.equal(kid!.run?.excerpt, "Measured loading");
  assert.equal(ada!.via?.operation, "send");
  assert.equal(host.store.messageWork(ada!.message!), undefined);
  assert.equal(work.links[0]?.relation, "informs");
  assert.equal(work.limited, false);
});

test("a delivered human ask opens a refreshable trail beside the record and links to the actual result", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Result from this run")] });
  const host = await startHost(tempDir("follow-ui-state-"), tempDir("follow-ui-work-"), faux);
  const id = Number((await send(host, "Mira", "Track this")).id);
  await settled(host);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  const url = new URL(server.launch());
  url.pathname = "/agent/Mira";
  await page.goto(url.href);
  await page.getByRole("button", { name: "Follow work", exact: true }).click();
  const panel = page.locator(".message-work");
  await panel.getByText("Wake message").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("panel"), `work:${id}`);
  await host.call(null, "link", { from: `message:${id}`, relation: "motivates", to: "concept:review" });
  await panel.getByRole("button", { name: "Refresh" }).click();
  await panel.getByText("motivates").waitFor();
  await panel.getByText("Result from this run").click();
  await page.waitForURL(/catch-up\?result=\d+/);
  await panel.waitFor();
});

test("queued deliveries are distinct from wake messages; link expansion is limited", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Both messages arrived")] });
  const host = await startHost(tempDir("follow-queue-"), tempDir("follow-queue-work-"), faux);
  const id = Number((await host.call(null, "send", { to: ["Mira"], message: "Later", quiet: true })).id);
  assert.equal(host.store.messageWork(id)?.visits[0]?.entry, null);
  const wake = Number((await send(host, "Mira", "Now")).id);
  await settled(host);
  for (let i = 0; i < 14; i++)
    await host.call(null, "link", { to: `message:${id}`, relation: "cites", from: `concept:claim-${i}` });
  const work = host.store.messageWork(id)!;
  assert.equal(work.links.length, 12);
  assert.equal(work.limited, true);
  const run = work.visits[0]!.run!;
  assert.equal(run.wake, 0);
  const trigger = host.store.messageWork(wake)!.visits[0]!.run!;
  assert.equal(trigger.wake, 1);
  assert.equal(run.id, trigger.id);
});
