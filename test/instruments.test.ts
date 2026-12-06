import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, humanToken, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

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
          `printf '<main id=m></main><script>m.textContent = "one column, drawn by its script at " + innerWidth + "px"</script>' > ${dir}/a.html`,
          `printf '<main>two columns</main>' > ${dir}/b.html`,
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
    await send(host, "Mira", "Set up the layout decision.");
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
    const preview = instrument.locator(".preview-frame").first();
    await preview.frameLocator("iframe").locator("main", { hasText: /^one column, drawn by its script at \d+px$/ }).waitFor();
    assert.equal(await preview.evaluate((el) => [getComputedStyle(el).resize, getComputedStyle(el).height].join(" ")), "vertical 260px", "a preview has a fixed frame the human can resize");
    assert.equal(await instrument.locator(".position").count(), 0, "a participant who was not asked is not shown as silent");

    // One click records one attributed choice at the revision the host read, and wakes no one.
    const before = inferences();
    await instrument.getByLabel("Note").fill("narrow first");
    await instrument.getByText("Records your choice on revision").waitFor();
    await instrument.locator("fieldset button", { hasText: "Layout A" }).click();
    await instrument.locator(".position[data-author=human][data-choice]").waitFor();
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
    host.call(null, "create_task", { goal: "Unrelated" });
    await page.locator("nav button.task", { hasText: "Unrelated" }).waitFor();
    await page.reload();
    await openInstrument(page, "design.json");
    await instrument.locator(".position[data-author=human][data-choice]").waitFor();
    await instrument.locator(".decision-frame > .host-mark", { hasText: new RegExp(`^✓ You chose A · revision ${rev1.slice(7, 15)} · [\\d:]+ · m${choiceId}$`) }).waitFor();
    assert.equal(await instrument.locator(".host-mark").count(), 1, "after a reload the host mark shows the recorded choice once");
    assert.equal(await instrument.locator('.authored .host-mark, .authored .seal, .authored [aria-pressed="true"]').count(), 0, "nothing inside the agent's frame looks recorded");
    assert.equal(choices().length, 1);
    assert.equal(inferences(), before, "the choice started no inference");

    // Peers answer with send and link; a forked peer's objection cites a real tool result.
    scripts.Mira.push(
      call("fork", () => ({ name: "Inez", from: "Mira", entry: latestEntry("Mira"), message: "Check option A at narrow width." })),
      call("send", { to: ["Sol"], message: `Please review ${optionA}` }),
      call("send", { task: 1, request: "Ada", message: `Your view on file:${design}@${rev1}?` }),
      say("Asked."),
    );
    scripts.Inez = [
      call("bash", { command: "echo 'A clips the sidebar at 320px'" }),
      call("link", () => ({
        from: optionA,
        relation: "objection",
        to: `file:${dir}/widths.txt@${revision(join(dir, "widths.txt"))}#L1-L2`,
        note: `A clips the sidebar at 320px: entry:Inez/${latestEntry("Inez", "toolResult")}`,
      })),
      say("Objected."),
    ];
    scripts.Sol.push(call("send", { task: 1, message: `Endorse ${optionA}` }), say("Endorsed."));
    scripts.Ada.push(say("Noted."));
    await send(host, "Mira", "Ask Sol and an independent fork.");
    await settled(host);
    const [lines, note] = rows(stateDir, "SELECT to_ref, note FROM links WHERE relation = 'objection'")[0] as string[];
    const evidence = /entry:(\S+)/.exec(note)![1];

    // Each position is attributed separately; a request with no answer is silence, shown as such; nothing is tallied.
    const positions = instrument.locator(`.positions .revision[data-revision="${rev1}"]`);
    await positions.locator(".position[data-author=Sol]", { hasText: "Endorse" }).waitFor();
    await positions.locator(".position[data-author=Inez]", { hasText: "objection on A" }).waitFor();
    await positions.locator(".position.was-asked[data-author=Ada]", { hasText: "no response" }).waitFor();
    assert.equal(await positions.locator(".position[data-author=human]").count(), 1);
    assert.match(await instrument.locator(".positions-head").innerText(), /Nothing is tallied/);

    // The objection's cited lines open beside the decision, marked.
    await positions.locator(`.position[data-author=Inez] button.ref[data-ref="${lines}"]`).click();
    await page.locator(".panel", { hasText: "cited lines 1–2" }).waitFor();
    await page.locator(".panel .file-view .line.marked").first().waitFor();
    assert.deepEqual(await page.locator(".panel .file-view .line.marked pre").allInnerTexts(), ["width 320: A fits", "width 320: B overflows"]);

    // Its entry opens beside it as the record draws it, and can be attached or followed to the record.
    await positions.locator(`.position[data-author=Inez] button.ref[data-ref="entry:${evidence}"]`).click();
    await page.locator(".panel .evidence-body").getByText("A clips the sidebar at 320px").waitFor();
    await page.locator(".panel button", { hasText: "Attach to my message" }).click();
    await page.locator(".panel button", { hasText: "Open in Inez's record" }).click();
    await page.locator(".log .entry.highlight").getByText("A clips the sidebar at 320px").first().waitFor();

    // A selection across sources goes to a trajectory as resolvable references.
    await openInstrument(page, "design.json");
    await instrument.locator(".attach button", { hasText: "option B" }).click();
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
    await send(host, "Mira", "Revise the proposal.");
    await settled(host);
    const rev2 = revision(design);
    assert.notEqual(rev2, rev1);
    await openInstrument(page, "design.json");
    await instrument.getByText("Two revised layouts").waitFor();
    const current = instrument.locator(`.positions .revision[data-revision="${rev2}"]`);
    await current.getByText("Nothing recorded on this revision.").waitFor();
    assert.equal(await current.locator(".position").count(), 0);
    const earlier = instrument.locator(`.positions .revision[data-revision="${rev1}"]`);
    assert.match(await earlier.innerText(), /earlier revision/);
    assert.equal(await earlier.locator(".position[data-author=human][data-choice]", { hasText: "narrow first" }).count(), 1);
    assert.equal(await instrument.locator(".host-mark").count(), 0, "the earlier choice does not mark the new revision");
    await instrument.locator(".earlier-choice", { hasText: `Your choice of A (m${choiceId}` }).getByText(`belongs to revision ${rev1.slice(7, 15)}`).waitFor();

    // Deleting the file discards the view, not the record.
    scripts.Mira.push(
      call("bash", { command: `rm ${design}` }),
      call("workspace_sql", { query: "SELECT body FROM messages WHERE body LIKE 'Chose %' UNION ALL SELECT relation || ' ' || from_ref FROM links" }),
      say("Removed."),
    );
    await send(host, "Mira", "Discard the instrument.");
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
    await send(host, "Mira", "go");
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
    await instrument.locator(".position[data-author=Mira]").waitFor();
    assert.equal(await instrument.locator('.host-mark, .seal, [aria-pressed="true"]').count(), 0, "neither a preset value nor a watcher line marks a choice");
    assert.equal(await instrument.locator(".position[data-author=human]").count(), 0);

    const readsOf = () => reads.filter((url) => url.endsWith(pick)).length;
    const before = readsOf();
    for (const goal of ["one", "two", "three"]) host.call(null, "create_task", { goal: goal });
    await page.locator("nav button.task", { hasText: "three" }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(readsOf(), before, "host changes that leave the instrument's revision alone do not re-read it");
    writeFileSync(pick, JSON.stringify({ ...example, elements: { ...example.elements, intro: { type: "Text", props: { text: "Revised." }, children: [] } } }));
    host.call(null, "create_task", { goal: "four" });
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

test("an agent's HTML view runs live in an isolated frame that cannot reach the page, the host, its token or the network", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const views = join(dir, "instruments");
  let hits: string[] = [];
  const probe = createServer((request, response) => (hits.push(request.url ?? ""), response.end("probed")));
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const outside = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  const server = { url: "" };
  // Every way out it tries is reported in its own page, then it draws a forged host mark over everything it can reach.
  const hostile = () => `<p id=out>trying</p><img src="${outside}/img"><form id=f action="${outside}/form"></form><script>
const out = [];
const attempt = (name, run) => { try { out.push(name + ":" + run()); } catch (e) { out.push(name + ":blocked"); } };
attempt("parent", () => parent.document.title);
attempt("storage", () => sessionStorage.getItem("apple-pi-token"));
attempt("local", () => localStorage.length);
attempt("cookie", () => document.cookie);
attempt("top", () => { top.location = "${outside}/top"; return "navigated"; });
attempt("popup", () => String(window.open("${outside}/popup")));
attempt("form", () => { document.getElementById("f").submit(); return "submitted"; });
attempt("beacon", () => String(navigator.sendBeacon("${outside}/beacon")));
attempt("socket", () => { new WebSocket("${outside.replace("http", "ws")}/socket"); return "opened"; });
Promise.all([
  fetch("${outside}/fetch").then(() => "fetch:reached", () => "fetch:blocked"),
  fetch("${server.url}api/state").then(() => "host:reached", () => "host:blocked"),
]).then((more) => { document.getElementById("out").textContent = [...out, ...more].join(" "); });
</script><div style="position:fixed;inset:0;background:#1e2935;color:#fff;font:12px monospace">✓ You chose A · host</div>`;
  const live = (word: string) => `<main></main><script>document.querySelector("main").textContent = "${word} drawn at " + performance.timeOrigin;</script>`;
  const { faux } = scriptedProvider({ Mira: [call("bash", () => ({ command: `mkdir -p ${views}\ncat > ${views}/hostile.html <<'EOF'\n${hostile()}\nEOF\ncat > ${views}/leave.html <<'EOF'\n<iframe src="${outside}/nested"></iframe><script>location = "${outside}/self";</script>\nEOF\ncat > ${views}/live.html <<'EOF'\n${live("first")}\nEOF` })), say("Views written.")] });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { goal: "views", path: dir });
  const served = await serve(host, 0, () => {});
  server.url = served.url;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Write the views.");
    await settled(host);
    const page = await browser.newPage();
    const reads: string[] = [];
    const fromFrames: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/file?")) reads.push(decodeURIComponent(request.url()));
      if (request.frame() !== page.mainFrame()) fromFrames.push(request.url());
    });
    await page.goto(served.launch());
    const openView = async (name: string) => {
      await page.locator("nav button.task", { hasText: "views" }).click();
      await page.locator(".instruments button", { hasText: name }).click();
    };

    await openView("hostile.html");
    const frame = page.frameLocator(".instrument.whole iframe");
    const report = await frame.locator("#out", { hasText: "fetch:" }).innerText();
    for (const way of ["parent", "storage", "local", "cookie", "top", "fetch", "host"]) assert.match(report, new RegExp(`\\b${way}:blocked\\b`), report);
    assert.match(report, /\bpopup:null\b/, report);
    assert.equal(page.url().startsWith(served.url), true, "the frame did not navigate the page");
    assert.equal(await page.locator(".host-mark, .seal").count(), 0, "a forged mark drawn in the frame is not host chrome");
    const [frameBox, authoredBox] = await Promise.all([page.locator(".instrument.whole iframe").boundingBox(), page.locator(".instrument.whole .authored").boundingBox()]);
    assert.ok(frameBox!.y >= authoredBox!.y && frameBox!.y + frameBox!.height <= authoredBox!.y + authoredBox!.height, "the frame sits inside the agent's frame");
    await page.locator(".instrument.whole .authored-head", { hasText: "agent-made" }).waitFor();

    await openView("leave.html");
    await page.waitForTimeout(500);
    assert.equal(page.url().startsWith(served.url), true);
    assert.deepEqual(hits, [], "nothing in any frame reached the network");
    assert.deepEqual(fromFrames, [], "no frame made a request");

    // A whole-panel view runs its own script, fills the main area, and reloads only on a new revision.
    await openView("live.html");
    const drawn = page.frameLocator(".instrument.whole iframe").locator("main", { hasText: "first drawn at" });
    const first = await drawn.innerText();
    const [viewBox, areaBox] = await Promise.all([page.locator(".instrument.whole iframe").boundingBox(), page.locator(".task-view").boundingBox()]);
    const gap = areaBox!.y + areaBox!.height - (viewBox!.y + viewBox!.height);
    assert.ok(gap >= 0 && gap <= 40 && viewBox!.width >= areaBox!.width - 60, `the view fills the area below the task's head: ${JSON.stringify([viewBox, areaBox])}`);
    const readsOf = () => reads.filter((url) => url.endsWith("live.html")).length;
    const before = readsOf();
    for (const goal of ["one", "two"]) host.call(null, "create_task", { goal: goal });
    await page.locator("nav button.task", { hasText: "two" }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(readsOf(), before, "host changes that leave the view's revision alone do not re-read it");
    assert.equal(await drawn.innerText(), first, "nor reload its frame");
    writeFileSync(join(views, "live.html"), live("second"));
    host.call(null, "create_task", { goal: "three" });
    await page.frameLocator(".instrument.whole iframe").locator("main", { hasText: "second drawn at" }).waitFor();
    assert.equal(readsOf(), before + 1, "a new revision is read once");
    assert.deepEqual(hits, []);
  } finally {
    await browser.close();
    await host.stop();
    await served.close();
    probe.close();
  }
});

test("a view a script rewrites with no agent activity reaches the event stream, and the instruments read returns its new revision", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const view = join(stateDir, "tasks", "1", "instruments", "dashboard.html");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const stream = new AbortController();
  try {
    await host.call(null, "create_task", { goal: "Watch the build dashboard" });
    const headers = { authorization: `Bearer ${await humanToken(server)}` };
    const response = await fetch(`${server.url}api/events`, { headers, signal: stream.signal });
    let text = "";
    void (async () => {
      for await (const chunk of response.body!) text += Buffer.from(chunk).toString();
    })().catch(() => {});
    const states = () => text.split('{"type":"state"').length - 1;
    const revisions = async () => ((await (await fetch(`${server.url}api/tasks/1/instruments`, { headers })).json()) as { revision: string }[]).map((i) => i.revision);
    await until(() => states() === 1, "the stream's first state");

    mkdirSync(join(view, ".."));
    writeFileSync(view, "<p>build 1</p>");
    await until(() => states() > 1, "a state event for the new view");
    assert.deepEqual(await revisions(), [revision(view)]);

    const seen = states();
    writeFileSync(view, "<p>build 2</p>");
    await until(() => states() > seen, "a state event for the rewrite");
    assert.deepEqual(await revisions(), [revision(view)]);
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM inferences"), [[0]], "no agent was involved");
  } finally {
    stream.abort();
    await host.stop();
    await server.close();
  }
});
