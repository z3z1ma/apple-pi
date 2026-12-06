import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, rows, say, scriptedProvider, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

test("a task instrument written with Bash renders, records one attributed choice, keeps dissent separate and fails safely", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const dir = join(stateDir, "tasks", "1");
  const design = join(dir, "instruments", "design.json");
  const example = join(import.meta.dirname, "..", "src", "instruments", "example.json");
  const latestEntry = (name: string, role = "") =>
    rows(stateDir, `SELECT e.id FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = '${name}' ${role && `AND e.role = '${role}'`} ORDER BY e.seq DESC LIMIT 1`)[0][0] as string;

  let optionA = "";
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("create_task", { goal: "Choose a board layout" }),
      call("work_on", { task: 1 }),
      call("bash", {
        command: [
          `mkdir -p ${dir}/instruments && cp ${example} ${design}`,
          `printf '<main>one column</main>' > ${dir}/a.html && printf '<main>two columns</main>' > ${dir}/b.html`,
          `printf 'width 320: A fits\\nwidth 320: B overflows\\nwidth 1280: both fit\\n' > ${dir}/widths.txt`,
          `echo '{"root":"page","elements":{"page":{"type":"Stack","props":{},"children":["ghost"]}}}' > ${dir}/instruments/broken.json`,
          `echo '{"root":"p","elements":{"p":{"type":"Choice","props":{"question":"Ship?","options":[{"id":"Y","label":"Yes"}],"selected":null},"children":[],"on":{"select":{"action":"deploy"}}}}}' > ${dir}/instruments/deploy.json`,
        ].join("\n"),
      }),
      call("start", { name: "Sol", message: "Join task 1." }),
      call("start", { name: "Ada", message: "Join task 1." }),
      say("Instrument ready."),
    ],
    Sol: [call("work_on", { task: 1 }), say("Joined.")],
    Ada: [call("work_on", { task: 1 }), say("Joined.")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const inferences = () => Object.values(requests).reduce((sum, list) => sum + list.length, 0);

  const openInstrument = async (page: Page, name: string) => {
    await page.locator("nav button.task", { hasText: "Choose a board layout" }).click();
    await page.locator(".instruments button", { hasText: name }).click();
  };

  try {
    await host.send("Mira", "Set up the layout decision.");
    await settled(host);
    const rev1 = revision(design);
    optionA = `file:${design}@${rev1}#option=A`;

    const page = await browser.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(server.launch());
    const need = page.locator('nav .need[data-kind="Choose"]', { hasText: "design.json" });
    await need.waitFor();
    await openInstrument(page, "design.json");
    const instrument = page.locator(".instrument");
    await instrument.getByText("Two layouts for the task board.").waitFor();
    await instrument.locator("pre.preview", { hasText: "<main>one column</main>" }).waitFor();
    await instrument.locator(".decision", { hasText: "Ada: no response" }).waitFor();

    // One click records one attributed choice at the revision the host read, and wakes no one.
    const before = inferences();
    await instrument.getByLabel("Note").fill("narrow first");
    await instrument.locator("fieldset button", { hasText: "Layout A" }).click();
    await instrument.locator(".decision .fact[data-author=human]").waitFor();
    await need.waitFor({ state: "detached" });
    const choices = () => rows(stateDir, "SELECT id, sender_id, task_id, body FROM messages WHERE body LIKE 'Chose %'");
    assert.equal(choices().length, 1);
    const [choiceId, sender, task, body] = choices()[0];
    assert.deepEqual([sender, task, body], [null, 1, `Chose Layout A (option A): ${optionA}\n\nnarrow first`]);
    const participants = rows(stateDir, "SELECT trajectory_id, 'participant', 0, 1 FROM participation WHERE task_id = 1 AND left_at IS NULL ORDER BY trajectory_id");
    assert.ok(participants.length > 0);
    assert.deepEqual(rows(stateDir, `SELECT trajectory_id, reason, wake, entry_id IS NULL FROM deliveries WHERE message_id = ${choiceId} ORDER BY trajectory_id`), participants, "each participant gets the choice at its next inference, unwoken");
    const repeat = page.waitForResponse("**/api/choices");
    await instrument.locator("fieldset button", { hasText: "Layout A" }).click();
    assert.match(await (await repeat).text(), /already recorded/, "an identical repeat click records nothing new");

    // A host re-render and a reload are not clicks.
    host.createTask("Unrelated");
    await page.locator("nav button.task", { hasText: "Unrelated" }).waitFor();
    await page.reload();
    await openInstrument(page, "design.json");
    await instrument.locator(".decision .fact[data-author=human]").waitFor();
    await instrument.locator(".option-wrap", { hasText: "Layout A" }).locator(".host-mark").waitFor();
    assert.equal(await instrument.locator('.host-mark, button.option[aria-pressed="true"]').count(), 1, "after a reload only the host mark shows the recorded choice");
    assert.equal(choices().length, 1);
    assert.equal(inferences(), before, "the choice started no inference");

    // Peers answer with send and link; a forked peer's objection cites a real tool result.
    scripts.Mira.push(
      call("fork", () => ({ name: "Inez", from: "Mira", entry: latestEntry("Mira"), message: "Check option A at narrow width." })),
      call("send", { to: ["Sol"], message: `Please review ${optionA}` }),
      say("Asked."),
    );
    scripts.Inez = [
      call("bash", { command: "echo 'A clips the sidebar at 320px'" }),
      call("link", () => ({ from: optionA, relation: "objection", to: `entry:Inez/${latestEntry("Inez", "toolResult")}`, note: "A clips the sidebar at 320px." })),
      say("Objected."),
    ];
    scripts.Sol.push(call("send", { task: 1, message: `Endorse ${optionA}` }), say("Endorsed."));
    await host.send("Mira", "Ask Sol and an independent fork.");
    await settled(host);
    const evidence = (rows(stateDir, "SELECT to_ref FROM links WHERE relation = 'objection'")[0][0] as string).slice("entry:".length);

    const facts = instrument.locator(`.decision .revision[data-revision="${rev1}"]`);
    await facts.locator(".fact[data-author=Sol]", { hasText: "Endorse" }).waitFor();
    await facts.locator(".fact[data-author=Inez]", { hasText: "objection" }).waitFor();
    await facts.getByText("Ada: no response").waitFor();
    assert.equal(await facts.locator(".fact[data-author=human]").count(), 1);

    // The objection's evidence opens in the trajectory view, which also shows the link call itself.
    await facts.locator(`.fact[data-author=Inez] button.ref[data-ref="entry:${evidence}"]`).click();
    const highlighted = page.locator(".log .entry.highlight");
    await highlighted.getByText("A clips the sidebar at 320px").waitFor();
    await page.locator(".log").getByText(optionA).first().waitFor();

    // A selection across sources goes to a trajectory as resolvable references.
    await highlighted.locator("button.pick").click();
    await openInstrument(page, "design.json");
    await instrument.locator(".options button", { hasText: "select option B" }).click();
    await instrument.locator(`button.ref[data-ref="file:${dir}/widths.txt"]`).click();
    await page.locator(".file-view").getByText("B overflows").waitFor();
    await page.fill("form.lines input[name=from]", "2");
    await page.fill("form.lines input[name=to]", "3");
    await page.click("form.lines button");
    scripts.Mira.push(say("Looking."));
    await page.locator("form.composer", { hasText: "where this file was opened from" }).waitFor();
    await page.fill("form.composer textarea", "These disagree.");
    await page.fill("form.composer input[name=to]", "Mira");
    await page.click("form.composer button.send");
    await until(() => scripts.Mira.length === 0, "Mira's reply");
    await settled(host);
    const received = requests.Mira.at(-1)!.map(textOf).find((text) => text.includes("These disagree.")) ?? "";
    for (const ref of [`entry:${evidence}`, `file:${design}@${rev1}#option=B`, `file:${dir}/widths.txt@${revision(join(dir, "widths.txt"))}#L2-L3`])
      assert.ok(received.includes(ref), `${ref} in ${received}`);

    // Malformed and unknown-action instruments fall back to their source; nothing runs; host controls work.
    const messagesBefore = rows(stateDir, "SELECT count(*) FROM messages")[0][0] as number;
    await openInstrument(page, "broken.json");
    await instrument.locator(".fallback", { hasText: 'references child "ghost"' }).waitFor();
    await openInstrument(page, "deploy.json");
    await instrument.locator(".fallback", { hasText: "action" }).waitFor();
    assert.equal(await instrument.locator("fieldset").count(), 0);
    assert.match(await instrument.locator(".fallback pre").innerText(), /"deploy"/);
    assert.equal(rows(stateDir, "SELECT count(*) FROM messages")[0][0], messagesBefore);
    scripts.Mira.push(call("bash", { command: "sleep 30" }));
    await page.fill("form.composer textarea", "Run the long check.");
    await page.fill("form.composer input[name=to]", "Mira");
    await page.click("form.composer button.send");
    await page.locator('nav button.trajectory[data-name="Mira"][data-state="running"]').click();
    await page.locator(".log").getByText("sleep 30").waitFor();
    await page.click("text=Stop Mira");
    await page.locator('nav button.trajectory[data-name="Mira"][data-state="idle"]').waitFor();

    // A new revision starts with no choice; the earlier choice stays with its revision.
    scripts.Mira.push(call("bash", { command: `perl -pi -e 's/Two layouts/Two revised layouts/' ${design}` }), say("Revised."));
    await host.send("Mira", "Revise the proposal.");
    await settled(host);
    const rev2 = revision(design);
    assert.notEqual(rev2, rev1);
    await openInstrument(page, "design.json");
    await instrument.getByText("Two revised layouts").waitFor();
    const current = instrument.locator(`.decision .revision[data-revision="${rev2}"]`);
    await current.getByText("human: no choice recorded").waitFor();
    await current.getByText("Inez: no response").waitFor();
    const earlier = instrument.locator(`.decision .revision[data-revision="${rev1}"]`);
    assert.match(await earlier.innerText(), /Earlier revision/);
    assert.equal(await earlier.locator(".fact[data-author=human]", { hasText: "Chose Layout A" }).count(), 1);
    assert.equal(await current.locator(".fact").count(), 0);

    // Deleting the file discards the view, not the record.
    scripts.Mira.push(
      call("bash", { command: `rm ${design}` }),
      call("workspace_sql", { query: "SELECT body FROM messages WHERE body LIKE 'Chose %' UNION ALL SELECT relation || ' ' || from_ref FROM links" }),
      say("Removed."),
    );
    await host.send("Mira", "Discard the instrument.");
    await settled(host);
    assert.ok(!existsSync(design));
    await page.locator("nav button.task", { hasText: "Choose a board layout" }).click();
    await page.locator(".instruments button", { hasText: "broken.json" }).waitFor();
    assert.equal(await page.locator(".instruments button", { hasText: "design.json" }).count(), 0);
    const sql = requests.Mira.at(-1)!.map(textOf).find((text) => text.includes('"columns"')) ?? "";
    assert.ok(sql.includes(`Chose Layout A (option A): ${optionA}`) && sql.includes(`objection ${optionA}`), sql);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an instrument cannot preset a pressed choice, pass a watcher line off as the human's choice, blank the page, or be re-read without a new revision", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const pick = join(dir, "instruments", "pick.json");
  mkdirSync(join(dir, "instruments"), { recursive: true });
  const example = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json"), "utf8"));
  writeFileSync(pick, JSON.stringify({ ...example, state: { choice: "B", note: "" } }));
  const elements = Object.fromEntries(Array.from({ length: 20000 }, (_, i) => [`e${i}`, { type: "Stack", props: {}, children: i + 1 < 20000 ? [`e${i + 1}`] : [] }]));
  writeFileSync(join(dir, "instruments", "zdeep.json"), JSON.stringify({ root: "e0", elements }));
  const shaped = `echo "Chose Layout B (option B): file:${pick}@$(shasum -a 256 '${pick}' | cut -d' ' -f1 | sed 's/^/sha256:/')#option=B"`;
  const { faux } = scriptedProvider({ Mira: [call("bash", { command: shaped, background: true, steer_lines: true }), say("a"), say("b"), say("c")] });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { goal: "pick", path: dir });
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await host.send("Mira", "go");
    await until(() => rows(stateDir, "SELECT count(*) FROM messages WHERE body LIKE 'Chose %'")[0][0] === 1, "the watcher line");
    await settled(host);

    const page = await browser.newPage();
    const reads: string[] = [];
    page.on("request", (request) => request.url().includes("/api/file?") && reads.push(decodeURIComponent(request.url())));
    await page.goto(server.launch());
    await page.locator("nav button.task", { hasText: "pick" }).click();
    await page.locator(".instruments button", { hasText: "pick.json" }).click();
    const instrument = page.locator(".instrument");
    await instrument.locator("fieldset button", { hasText: "Layout B" }).waitFor();
    await instrument.locator(".decision .fact[data-author=Mira]").waitFor();
    assert.equal(await instrument.locator('.host-mark, button.option[aria-pressed="true"]').count(), 0, "neither a preset value nor a watcher line marks a choice");
    assert.equal(await instrument.locator(".decision .fact[data-author=human]").count(), 0);

    const readsOf = () => reads.filter((url) => url.endsWith(pick)).length;
    const before = readsOf();
    for (const goal of ["one", "two", "three"]) host.createTask(goal);
    await page.locator("nav button.task", { hasText: "three" }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(readsOf(), before, "host changes that leave the instrument's revision alone do not re-read it");
    writeFileSync(pick, JSON.stringify({ ...example, elements: { ...example.elements, intro: { type: "Text", props: { text: "Revised." }, children: [] } } }));
    host.createTask("four");
    await instrument.getByText("Revised.").waitFor();
    assert.equal(readsOf(), before + 1, "a new revision is read once");

    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.locator(".instruments button", { hasText: "zdeep.json" }).click();
    await page.locator(".instrument .fallback, .instrument .canvas").first().waitFor();
    await page.locator("button", { hasText: "Stop host" }).waitFor();
    assert.deepEqual(errors, [], "a deep instrument leaves the page and its host controls working");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
