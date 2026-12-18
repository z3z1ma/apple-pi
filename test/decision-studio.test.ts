import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
import { readProposal } from "../src/ui/decision-bridge.ts";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const spec: ElicitationSpec = {
  title: "Compare schedules",
  fields: [
    { id: "hours", label: "Hours", kind: "number", min: 0, max: 48 },
    { id: "enabled", label: "Automatic review", kind: "boolean" },
  ],
};

test("studio accepts bounded partial answer JSON only, not operation envelopes, unknown or invalid values", () => {
  assert.deepEqual(readProposal(spec, '{"hours":0}'), { hours: 0 });
  assert.deepEqual(readProposal(spec, '{"enabled":false}'), { enabled: false });
  for (const data of [
    { hours: 1 },
    true,
    "{",
    "{}",
    "[]",
    "null",
    '{"hours":"1"}',
    '{"hours":49}',
    '{"hours":-1}',
    '{"hours":1e400}',
    '{"enabled":false,"__proto__":{}}',
    '{"hours":1,"feedback":"note"}',
    '{"operation":"elicitation_answer","params":{}}',
    " ".repeat(128000) + '{"hours":1}',
  ])
    assert.throws(() => readProposal(spec, data));
});

const html = `<output>Not shared</output>
<button onclick="decision.propose({hours:99})">Invalid</button>
<button onclick="decision.propose({hours:99});decision.propose({hours:24})">Suggest 24</button>
<script>
  decision.onDraft(draft=>document.querySelector('output').textContent=JSON.stringify(draft));
  parent.postMessage({type:'apple-pi:propose',id:1,operation:'elicitation_answer',params:{id:1,answer:{hours:24,enabled:true}}},'*');
</script>`;

test("only the selected presentation receives a human-sent answer snapshot and it cannot apply its own proposal", async () => {
  const cwd = tempDir("studio-work-");
  writeFileSync(join(cwd, "decision.json"), JSON.stringify({ ...spec, presentations: [{ title: "Scheduler", html }] }));
  writeFileSync(join(cwd, "timeline.html"), `<title>Timeline</title>${html}`);
  const host = await startHost(tempDir("studio-state-"), cwd, scriptedProvider({ Mira: [], Kit: [] }).faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "elicit", { path: "decision.json" });
  await host.call("Kit", "send", { to: ["decision:1"], revision: 1, message: "A second model", path: "timeline.html" });
  const server = await serve(host, 0, () => {});
  const page = await (
    await launchBrowser()
  ).newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  await page.goto(server.launch());
  await page.locator("nav .need", { hasText: spec.title }).waitFor({ state: "attached" });
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  const studio = sheet.getByRole("region", { name: "Interactive presentations" });
  const timeline = studio.getByRole("button", { name: /Timeline.*Kit/ });
  await timeline.waitFor();
  const frame = studio.locator("iframe");
  const view = frame.contentFrame();
  const output = view.locator("output");
  await output.waitFor();
  assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(await output.evaluate(() => window.origin), "null");
  assert.equal(await output.evaluate(() => "applePi" in window), false);
  assert.ok(await studio.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const hours = sheet.getByRole("spinbutton", { name: "Hours" });
  await hours.fill("4");
  await sheet.locator(".elicit-rationale summary").click();
  await sheet.locator(".elicit-rationale textarea").fill("Not part of the model");
  assert.equal(await output.textContent(), "Not shared");
  await studio.getByRole("button", { name: "Send draft to view" }).click();
  await view.getByText('{"hours":4}', { exact: true }).waitFor();
  await hours.fill("8");
  // Editing Hours scrolls the sandbox offscreen. Activate its buttons by keyboard so
  // proposal delivery doesn't depend on pointer targeting across the scrolling iframe.
  await view.getByRole("button", { name: "Invalid" }).press("Enter");
  await studio.getByText(/Invalid proposal/).waitFor();
  assert.equal(await output.textContent(), '{"hours":4}');
  const compare = studio.getByRole("button", { name: "Compare proposal" });
  assert.equal(await compare.count(), 0);
  await view.getByRole("button", { name: "Suggest 24" }).press("Enter");
  await compare.waitFor();
  assert.equal(await hours.inputValue(), "8");
  await studio.getByRole("button", { name: "Hide & reset view" }).click();
  assert.equal(await frame.count(), 0);
  await studio.getByRole("button", { name: "Show" }).click();
  await view.getByText("Not shared").waitFor();
  assert.equal(await compare.count(), 0);
  assert.equal(await hours.inputValue(), "8");
  await studio.getByRole("button", { name: "Send draft to view" }).click();
  await view.getByText('{"hours":8}', { exact: true }).waitFor();
  await view.getByRole("button", { name: "Suggest 24" }).press("Enter");
  await compare.waitFor();
  await timeline.click();
  await studio.locator('iframe[title="Timeline"]').contentFrame().getByText("Not shared").waitFor();
  assert.equal(await frame.count(), 1);
  assert.equal(await compare.count(), 0);
  assert.equal(await hours.inputValue(), "8");
  assert.equal(host.store.elicitations.get(1).status, "pending");
});
