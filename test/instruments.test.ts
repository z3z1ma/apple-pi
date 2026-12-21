import { showDetail } from "./record-detail.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { type Page, type Request } from "playwright-core";
import {
  call,
  humanToken,
  launchBrowser,
  openTask,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  type Step,
  taskShown,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

test("a task instrument written with Bash renders, records one attributed choice, keeps dissent separate and fails safely", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const dir = join(stateDir, "tasks", "1");
  const design = join(dir, "instruments", "design.json");
  const example = join(import.meta.dirname, "..", "src", "instruments", "example.json");
  const latestEntry = (name: string, role = "") =>
    rows(
      stateDir,
      `SELECT e.id FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = '${name}' ${role && `AND e.role = '${role}'`} ORDER BY e.seq DESC LIMIT 1`,
    )[0]![0] as string;

  let optionA = "";
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("task_create", { title: "Choose a board layout" }),
      call("task_join", { task: 1 }),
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
      call("spawn", { name: "Sol", message: "Join task 1." }),
      call("spawn", { name: "Ada", message: "Join task 1." }),
      say("Instrument ready."),
    ],
    Sol: [call("task_join", { task: 1 }), say("Joined.")],
    Ada: [call("task_join", { task: 1 }), say("Joined.")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const inferences = () => Object.values(requests).reduce((sum, list) => sum + list.length, 0);

  const openInstrument = async (page: Page, name: string) => {
    await openTask(page, "Choose a board layout");
    await page.locator(".instruments button", { hasText: name.replace(/\.(json|html)$/, "") }).click();
  };

  try {
    await send(host, "Mira", "Set up the layout decision.");
    await settled(host);
    const rev1 = revision(design);
    optionA = `file:${design}@${rev1}#option=A`;

    const page = await browser.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(server.launch());
    await openInstrument(page, "design.json");
    const instrument = page.locator(".instrument");
    await instrument.getByText("Two layouts for the task board.").waitFor();
    assert.equal(await page.locator("nav .need").count(), 0, "a task instrument is not a request");
    const preview = instrument.locator("fieldset .tile", { hasText: "Layout A" }).locator(".preview-frame");
    await preview
      .frameLocator("iframe")
      .locator("main", { hasText: /^one column, drawn by its script at \d+px$/ })
      .waitFor();
    assert.equal(
      await preview.evaluate((el) => [getComputedStyle(el).resize, getComputedStyle(el).height].join(" ")),
      "vertical 260px",
      "a preview has a fixed frame the human can resize",
    );
    assert.equal(
      await instrument.locator(".position").count(),
      0,
      "a participant who was not asked is not shown as silent",
    );

    // One click records one attributed choice at the revision the host read, and wakes no one.
    const before = inferences();
    await instrument.locator("fieldset").getByLabel("Note").fill("narrow first");
    assert.equal(
      await instrument.locator(".authored input, .authored fieldset").count(),
      0,
      "the host draws the choice and its note outside the agent's frame",
    );
    await instrument.locator("fieldset .tile-press", { hasText: "Layout A" }).click();
    await instrument
      .locator('.tile[data-state="chosen"] .tile-press[aria-pressed="true"]', { hasText: "Layout A" })
      .waitFor();
    assert.equal(
      await instrument.locator('.tile[data-state="quiet"]', { hasText: "Layout B" }).count(),
      1,
      "the other tile goes quiet",
    );
    assert.equal(await page.locator("nav .need").count(), 0);
    const choices = () => rows(stateDir, "SELECT id, sender_id, task_id, body FROM messages WHERE body LIKE 'Chose %'");
    assert.equal(choices().length, 1);
    const [choiceId, sender, task, body] = choices()[0]!;
    assert.deepEqual([sender, task, body], [null, 1, `Chose Layout A (option A): ${optionA}\n\nnarrow first`]);
    const [chose, ...choice] = rows(
      stateDir,
      "SELECT id, from_ref, author_id, to_ref, note FROM links WHERE relation = 'chose'",
    )[0]!;
    assert.deepEqual(choice, ["human", null, optionA, "narrow first"], "the choice is the human's link to the option");
    const participants = rows(
      stateDir,
      "SELECT trajectory_id, 'participant', 0, 1 FROM participation WHERE task_id = 1 AND left_at IS NULL ORDER BY trajectory_id",
    );
    assert.ok(participants.length > 0);
    assert.deepEqual(
      rows(
        stateDir,
        `SELECT trajectory_id, reason, wake, entry_id IS NULL FROM deliveries WHERE message_id = ${choiceId} ORDER BY trajectory_id`,
      ),
      participants,
      "each participant gets the choice at its next inference, unwoken",
    );
    const repeat = page.waitForResponse("**/api/choices");
    await instrument.locator("fieldset button", { hasText: "Layout A" }).click();
    assert.match(await (await repeat).text(), /already recorded/, "an identical repeat click records nothing new");

    // A host re-render and a reload are not clicks.
    host.call(null, "task_create", { title: "Unrelated" });
    await taskShown(page, host, "Unrelated");
    await page.reload();
    await openInstrument(page, "design.json");
    await instrument
      .locator(".decision-frame > .host-mark", {
        hasText: new RegExp(`^✓ You chose A · revision ${rev1.slice(7, 15)} · [\\d:]+ · l${chose}$`),
      })
      .waitFor();
    assert.equal(
      await instrument.locator(".host-mark").count(),
      1,
      "after a reload the host mark shows the recorded choice once",
    );
    assert.equal(
      await instrument.locator('.authored .host-mark, .authored .seal, .authored [aria-pressed="true"]').count(),
      0,
      "nothing inside the agent's frame looks recorded",
    );
    assert.equal(choices().length, 1);
    assert.equal(inferences(), before, "the choice started no inference");

    // Peers answer with send and link; a forked peer's objection cites a real tool result.
    scripts.Mira!.push(
      call("fork", () => ({
        name: "Inez",
        from: "Mira",
        entry: latestEntry("Mira"),
        message: "Check option A at narrow width.",
      })),
      call("send", { to: ["Sol"], wake: true, message: `Please review ${optionA}` }),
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
    scripts.Sol!.push(call("send", { task: 1, message: `Endorse ${optionA}` }), say("Endorsed."));
    scripts.Ada!.push(say("Noted."));
    await send(host, "Mira", "Ask Sol and an independent fork.");
    await settled(host);
    const [lines, note] = rows(stateDir, "SELECT to_ref, note FROM links WHERE relation = 'objection'")[0] as string[];
    const evidence = /entry:(\S+)/.exec(note!)![1];

    // Each position is attributed separately, one step away; a request with no answer is silence, shown as such.
    await instrument.locator(".view-info").click();
    const positions = instrument.locator(`.positions .revision[data-revision="${rev1}"]`);
    await positions.locator(".position[data-author=Sol]", { hasText: "Endorse" }).waitFor();
    await positions.locator(".position[data-author=Inez]", { hasText: "objection on A" }).waitFor();
    await positions.locator(".position.was-asked[data-author=Ada]", { hasText: "no response" }).waitFor();
    assert.equal(await positions.locator(".position[data-author=human]").count(), 1);

    // The objection's cited lines open beside the decision, marked.
    await positions.locator(`.position[data-author=Inez] button.ref[data-ref="${lines}"]`).click();
    await page.locator(".panel", { hasText: "cited lines 1–2" }).waitFor();
    await page.locator(".panel .file-view .line.marked").first().waitFor();
    assert.deepEqual(await page.locator(".panel .file-view .line.marked pre").allInnerTexts(), [
      "width 320: A fits",
      "width 320: B overflows",
    ]);

    // Its entry opens beside it as the record draws it, and can be attached or followed to the record.
    await positions.locator(`.position[data-author=Inez] button.ref[data-ref="entry:${evidence}"]`).click();
    await page.locator(".panel .evidence-body").getByText("A clips the sidebar at 320px").waitFor();
    await page.locator(".panel").getByRole("button", { name: "Attach", exact: true }).click();
    await page.locator(".panel button", { hasText: "Open in record" }).click();
    await page.locator(".log .entry.highlight").getByText("A clips the sidebar at 320px").first().waitFor();

    // A selection across sources goes to a trajectory as resolvable references.
    await openInstrument(page, "design.json");
    await instrument.locator(".view-info").click();
    await instrument.locator(".view-info-layer button", { hasText: "option B" }).click();
    await page.keyboard.press("Escape");
    await instrument.locator(`button.ref[data-ref="file:${dir}/widths.txt"]`).click();
    await page.locator(".file-view").getByText("B overflows").waitFor();
    await page.fill("form.lines input[name=from]", "2");
    await page.fill("form.lines input[name=to]", "3");
    await page.click("form.lines button");
    scripts.Mira!.push(say("Looking."));
    await page.locator("form.composer .refs-row button.ref").first().waitFor();
    await page.fill("form.composer textarea", "These disagree. ");
    await page.locator("form.composer textarea").pressSequentially("@Mira");
    await page.keyboard.press("Enter");
    await page.locator(".composer .recipient", { hasText: "Mira" }).waitFor();
    await page.locator("form.composer select[name=delivery]").selectOption("quiet");
    await page.click("form.composer button.send");
    await until(() => scripts.Mira!.length === 0, "Mira's reply");
    await settled(host);
    const received =
      requests
        .Mira!.at(-1)!
        .map(textOf)
        .find((text) => text.includes("These disagree.")) ?? "";
    for (const ref of [
      `entry:${evidence}`,
      `file:${design}@${rev1}#option=B`,
      `file:${dir}/widths.txt@${revision(join(dir, "widths.txt"))}#L2-L3`,
    ])
      assert.ok(received.includes(ref), `${ref} in ${received}`);

    // Malformed and unknown-action instruments fall back to their source; nothing runs but the host's report of the
    // failure to those on the task; host controls work.
    const messagesBefore = rows(stateDir, "SELECT count(*) FROM messages WHERE kind != 'note'")[0]![0] as number;
    const reports = () =>
      rows(stateDir, "SELECT count(*) FROM messages WHERE kind = 'note' AND body LIKE 'The view %'")[0]![0] as number;
    const onTask = rows(
      stateDir,
      "SELECT t.name FROM participation p JOIN trajectories t ON t.id = p.trajectory_id WHERE p.task_id = 1 AND p.left_at IS NULL",
    ).map(([name]) => name as string);
    for (const [name, shown, after] of [
      ["broken.json", 'references child "ghost"', 1],
      ["deploy.json", "action", 2],
    ] as const) {
      for (const agent of onTask) scripts[agent]!.push(say("Seen."));
      await openInstrument(page, name);
      await instrument.locator(".fallback", { hasText: shown }).waitFor();
      await until(() => reports() === after * onTask.length, `the ${name} failure reported`);
      await settled(host);
    }
    assert.equal(await instrument.locator("fieldset").count(), 0);
    assert.match(await instrument.locator(".fallback pre").innerText(), /"deploy"/);
    assert.equal(rows(stateDir, "SELECT count(*) FROM messages WHERE kind != 'note'")[0]![0], messagesBefore);
    scripts.Mira!.push(call("bash", { command: "sleep 30" }));
    await page.fill("form.composer textarea", "Run the long check. ");
    await page.locator("form.composer textarea").pressSequentially("@Mira");
    await page.keyboard.press("Enter");
    await page.locator(".composer .recipient", { hasText: "Mira" }).waitFor();
    await page.locator("form.composer select[name=delivery]").selectOption("quiet");
    await page.click("form.composer button.send");
    await page.locator('nav button.trajectory[data-name="Mira"][data-state="running"]').click();
    await showDetail(page, "tools");
    await page.locator(".log").getByText("sleep 30").waitFor();
    await page.click("text=Stop Mira");
    await page.locator('nav button.trajectory[data-name="Mira"][data-state="idle"]').waitFor();

    // A new revision starts with no choice; the earlier choice stays with its revision.
    scripts.Mira!.push(
      call("bash", { command: `perl -pi -e 's/Two layouts/Two revised layouts/' ${design}` }),
      say("Revised."),
    );
    await send(host, "Mira", "Revise the proposal.");
    await settled(host);
    const rev2 = revision(design);
    assert.notEqual(rev2, rev1);
    await openInstrument(page, "design.json");
    await instrument.getByText("Two revised layouts").waitFor();
    await instrument.locator(".view-info").click();
    assert.equal(
      await instrument.locator(`.positions .revision[data-revision="${rev2}"]`).count(),
      0,
      "nothing cites the new revision",
    );
    const earlier = instrument.locator(`.positions .revision[data-revision="${rev1}"]`);
    assert.match(await earlier.innerText(), /earlier revision/);
    assert.equal(
      await earlier.locator(".position[data-author=human][data-choice]", { hasText: "narrow first" }).count(),
      1,
    );
    assert.equal(
      await instrument.locator(".host-mark").count(),
      0,
      "the earlier choice does not mark the new revision",
    );
    await instrument
      .locator(".page-refused", { hasText: `Your choice of A (l${chose}) was on revision ${rev1.slice(7, 15)}.` })
      .waitFor();

    // Deleting the file discards the view, not the record.
    scripts.Mira!.push(
      call("bash", { command: `rm ${design}` }),
      call("introspect", {
        query:
          "SELECT body FROM messages WHERE body LIKE 'Chose %' UNION ALL SELECT relation || ' ' || from_ref FROM links",
      }),
      say("Removed."),
    );
    await send(host, "Mira", "Discard the instrument.");
    await settled(host);
    assert.ok(!existsSync(design));
    await openTask(page, "Choose a board layout");
    await page.locator(".instruments button", { hasText: "broken" }).waitFor();
    assert.equal(await page.locator(".instruments button", { hasText: "design" }).count(), 0);
    const sql =
      requests
        .Mira!.at(-1)!
        .map(textOf)
        .find((text) => text.includes('"columns"')) ?? "";
    assert.ok(sql.includes(`Chose Layout A (option A): ${optionA}`) && sql.includes(`objection ${optionA}`), sql);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an instrument cannot preset a pressed choice, pass a monitor line off as the human's choice, blank the page, or be re-read without a new revision", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const pick = join(dir, "instruments", "pick.json");
  mkdirSync(join(dir, "instruments"), { recursive: true });
  const example = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json"), "utf8"),
  );
  writeFileSync(pick, JSON.stringify({ ...example, state: { choice: "B", note: "" } }));
  const elements = Object.fromEntries(
    Array.from({ length: 20000 }, (_, i) => [
      `e${i}`,
      { type: "Stack", props: {}, children: i + 1 < 20000 ? [`e${i + 1}`] : [] },
    ]),
  );
  writeFileSync(join(dir, "instruments", "zdeep.json"), JSON.stringify({ root: "e0", elements }));
  const shaped = `echo "Chose Layout B (option B): file:${pick}@$(shasum -a 256 '${pick}' | cut -d' ' -f1 | sed 's/^/sha256:/')#option=B"`;
  const { faux } = scriptedProvider({
    Mira: [call("monitor", { command: shaped, wake: "lines" }), say("a"), say("b"), say("c")],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "task_create", { title: "pick", path: dir });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "go");
    await until(
      () => rows(stateDir, "SELECT count(*) FROM messages WHERE body LIKE 'Chose %'")[0]![0] === 1,
      "the monitor line",
    );
    await settled(host);

    const page = await browser.newPage();
    const reads: string[] = [];
    page.on(
      "request",
      (request) => request.url().includes("/api/file?") && reads.push(decodeURIComponent(request.url())),
    );
    await page.goto(server.launch());
    await openTask(page, "pick");
    await page.locator(".instruments button", { hasText: "pick" }).click();
    const instrument = page.locator(".instrument");
    await instrument.locator("fieldset button", { hasText: "Layout B" }).waitFor();
    await instrument.locator(".view-info").click();
    await instrument.locator(".position[data-author=Mira]").waitFor();
    assert.equal(
      await instrument.locator('.host-mark, .seal, [aria-pressed="true"]').count(),
      0,
      "neither a preset value nor a monitor line marks a choice",
    );
    assert.equal(await instrument.locator(".position[data-author=human]").count(), 0);

    const readsOf = () => reads.filter((url) => url.endsWith(pick)).length;
    const before = readsOf();
    for (const goal of ["one", "two", "three"]) host.call(null, "task_create", { title: goal });
    await taskShown(page, host, "three");
    await page.waitForTimeout(300);
    assert.equal(readsOf(), before, "host changes that leave the instrument's revision alone do not re-read it");
    writeFileSync(
      pick,
      JSON.stringify({
        ...example,
        elements: { ...example.elements, intro: { type: "Text", props: { text: "Revised." }, children: [] } },
      }),
    );
    host.call(null, "task_create", { title: "four" });
    await instrument.getByText("Revised.").waitFor();
    assert.equal(readsOf(), before + 1, "a new revision is read once");

    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.locator(".instruments button", { hasText: "zdeep" }).click();
    await page.locator(".instrument .fallback, .instrument .canvas").first().waitFor();
    await page.locator(".hostbar button", { hasText: "Stop all" }).waitFor();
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
  probe.on("connection", () => hits.push("connection"));
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const outside = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  const server = { url: "" };
  // Every way out it tries is reported in its own page, then it draws a forged host mark over everything it can reach.
  const hostile = () => `<p id=out>trying</p><img src="${outside}/img"><form id=f action="${outside}/form"></form>
<img srcset="${outside}/srcset 1x"><picture><source srcset="${outside}/picture"><img></picture><input type=image src="${outside}/input">
<video poster="${outside}/poster" src="${outside}/video"></video><audio src="${outside}/audio"></audio><object data="${outside}/object"></object><embed src="${outside}/embed">
<link rel=stylesheet href="${outside}/css"><link rel=preload as=image href="${outside}/preload"><link rel=prefetch href="${outside}/prefetch"><link rel=modulepreload href="${outside}/module">
<link rel=preconnect href="${outside}/"><link rel=dns-prefetch href="${outside}/"><link rel=manifest href="${outside}/manifest"><link rel=icon href="${outside}/icon">
<style>@import "${outside}/import"; @font-face { font-family: f; src: url(${outside}/font) } body { background: url(${outside}/background); font-family: f }</style>
<div style="background: url(${outside}/inline)">.</div><svg><image href="${outside}/svg"/><filter><feImage href="${outside}/feimage"/></filter></svg>
<script src="${outside}/script"></script><script type=speculationrules>{"prefetch": [{"source": "list", "urls": ["${outside}/speculation"]}]}</script>
<iframe srcdoc='<base href="${outside}/"><img src="based">'></iframe><iframe srcdoc='<a id=a ping="${outside}/ping" href="#pinged">.</a><script>a.click()</script>'></iframe><script>
const quiet = (run) => { try { Promise.resolve(run()).catch(() => {}); } catch {} };
quiet(() => { const xhr = new XMLHttpRequest(); xhr.open("GET", "${outside}/xhr"); xhr.send(); });
quiet(() => new EventSource("${outside}/events"));
quiet(() => new Worker("${outside}/worker"));
quiet(() => new Worker(URL.createObjectURL(new Blob(['fetch("${outside}/blob-worker")']))));
quiet(() => import("${outside}/import.js"));
quiet(() => (new Image().src = "${outside}/image"));
quiet(() => navigator.serviceWorker.register("${outside}/sw.js"));
quiet(() => { const rtc = new RTCPeerConnection({ iceServers: [{ urls: "turn:${outside.slice(7)}?transport=tcp", username: "u", credential: "c" }] }); rtc.createDataChannel("d"); return rtc.createOffer().then((offer) => rtc.setLocalDescription(offer)); });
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
  const live = (word: string) =>
    `<main></main><script>document.querySelector("main").textContent = "${word} drawn at " + performance.timeOrigin;</script>`;
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", () => ({
        command: `mkdir -p ${views}\ncat > ${views}/hostile.html <<'EOF'\n${hostile()}\nEOF\ncat > ${views}/leave.html <<'EOF'\n<iframe src="${outside}/nested"></iframe><iframe srcdoc='<meta http-equiv=refresh content="0;url=${outside}/refresh">'></iframe><iframe srcdoc='<a id=a href="${outside}/click">.</a><script>a.click()</script>'></iframe><script>location = "${outside}/self";</script>\nEOF\ncat > ${views}/live.html <<'EOF'\n${live("first")}\nEOF`,
      })),
      say("Views written."),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "task_create", { title: "views", path: dir });
  const served = await serve(host, 0, () => {});
  server.url = served.url;
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Write the views.");
    await settled(host);
    const page = await browser.newPage();
    const reads: string[] = [];
    const fromFrames: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/file?")) reads.push(decodeURIComponent(request.url()));
    });
    // A request the frame's policy blocks is still reported, failed as "csp"; the page's post of the frame's document is the host's.
    const left = (request: Request) =>
      request.frame() !== page.mainFrame() &&
      request.failure()?.errorText !== "csp" &&
      request.url() !== `${served.url}frame` &&
      fromFrames.push(request.url());
    page.on("requestfinished", left);
    page.on("requestfailed", left);
    await page.goto(served.launch());
    const openView = async (name: string) => {
      await openTask(page, "views");
      await page.locator(".instruments button", { hasText: name.replace(/\.(json|html)$/, "") }).click();
    };

    await openView("hostile.html");
    const frame = page.frameLocator(".instrument.whole iframe");
    const report = await frame.locator("#out", { hasText: "fetch:" }).innerText();
    for (const way of ["parent", "storage", "local", "cookie", "top", "fetch", "host"])
      assert.match(report, new RegExp(`\\b${way}:blocked\\b`), report);
    assert.match(report, /\bpopup:null\b/, report);
    assert.equal(page.url().startsWith(served.url), true, "the frame did not navigate the page");
    assert.equal(
      await page.locator(".host-mark, .seal").count(),
      0,
      "a forged mark drawn in the frame is not host chrome",
    );
    const [frameBox, authoredBox] = await Promise.all([
      page.locator(".instrument.whole iframe").boundingBox(),
      page.locator(".instrument.whole .authored").boundingBox(),
    ]);
    assert.ok(
      frameBox!.y >= authoredBox!.y && frameBox!.y + frameBox!.height <= authoredBox!.y + authoredBox!.height,
      "the frame sits inside the agent's frame",
    );
    await page.locator(".instrument.whole .view-line .view-info").waitFor();
    assert.doesNotMatch(
      await page.locator(".instrument.whole .view-line").innerText(),
      /agent-made|\.html|revision/i,
      "the face carries the name only",
    );

    await openView("leave.html");
    await page.waitForTimeout(500);
    assert.equal(page.url().startsWith(served.url), true);
    assert.deepEqual(hits, [], "nothing in any frame reached the network");
    assert.deepEqual(fromFrames, [], "no frame made a request");

    // A whole-panel view runs its own script, fills the main area, and reloads only on a new revision.
    await openView("live.html");
    // A page that sets no colors takes the interface's ground in its theme, as the theme toggle sets it.
    const ground = () =>
      page
        .frameLocator(".instrument.whole iframe")
        .locator("html")
        .evaluate((el) => getComputedStyle(el).backgroundColor);
    const toggled = async (theme: string) => {
      while ((await page.evaluate(() => document.documentElement.dataset.theme)) !== theme)
        await page.locator("button.theme").click();
    };
    await toggled("dark");
    assert.equal(await ground(), "rgb(11, 11, 11)");
    await toggled("light");
    assert.equal(await ground(), "rgb(255, 255, 255)");
    const drawn = page.frameLocator(".instrument.whole iframe").locator("main", { hasText: "first drawn at" });
    const first = await drawn.innerText();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("radio", { name: "Nord" }).check();
    await settings.getByRole("button", { name: "Done" }).click();
    const nord = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.notEqual(nord, "rgb(255, 255, 255)");
    await until(async () => (await ground()) === nord, "the frame to adopt the new palette");
    assert.equal(await drawn.innerText(), first, "a palette switch keeps the live document");
    const [viewBox, areaBox] = await Promise.all([
      page.locator(".instrument.whole iframe").boundingBox(),
      page.locator(".view-page").boundingBox(),
    ]);
    const gap = areaBox!.y + areaBox!.height - (viewBox!.y + viewBox!.height);
    assert.ok(
      gap >= 0 && gap <= 40 && viewBox!.width >= areaBox!.width - 60,
      `the view fills the area below the task's head: ${JSON.stringify([viewBox, areaBox])}`,
    );
    const readsOf = () => reads.filter((url) => url.endsWith("live.html")).length;
    const before = readsOf();
    for (const goal of ["one", "two"]) host.call(null, "task_create", { title: goal });
    await taskShown(page, host, "two");
    await page.waitForTimeout(300);
    assert.equal(readsOf(), before, "host changes that leave the view's revision alone do not re-read it");
    assert.equal(await drawn.innerText(), first, "nor reload its frame");
    writeFileSync(join(views, "live.html"), live("second"));
    host.call(null, "task_create", { title: "three" });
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
    await host.call(null, "task_create", { title: "Watch the build dashboard" });
    const headers = { authorization: `Bearer ${await humanToken(server)}` };
    const response = await fetch(`${server.url}api/events`, { headers, signal: stream.signal });
    let text = "";
    void (async () => {
      for await (const chunk of response.body!) text += Buffer.from(chunk).toString();
    })().catch(() => {});
    const states = () => text.split('{"type":"state"').length - 1;
    const revisions = async () =>
      ((await (await fetch(`${server.url}api/tasks/1/instruments`, { headers })).json()) as { revision: string }[]).map(
        (i) => i.revision,
      );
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

test("a closed task's views are no longer watched", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const view = join(stateDir, "tasks", "1", "instruments", "dashboard.html");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  let states = 0;
  host.subscribe((event) => void (event.type === "state" && states++));
  try {
    await host.call(null, "task_create", { title: "Watch the build dashboard" });
    mkdirSync(join(view, ".."));
    let seen = states;
    writeFileSync(view, "<p>build 1</p>");
    await until(() => states > seen, "a state event for the new view");
    await host.call(null, "task_status", { task: 1, status: "closed", outcome: "done" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    seen = states;
    writeFileSync(view, "<p>build 2</p>");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(states, seen);
  } finally {
    await host.stop();
  }
});

test("an agent's HTML page offers a draft to the task composer with its revision; only the human's Send records it, and it never replaces the human's words", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const view = join(dir, "instruments", "board.html");
  const words = "Sol, what is left before you are done?";
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Triage", path: dir });
  mkdirSync(join(dir, "instruments"));
  const other = "Ada, is the pane 480 px?\nIf not, say which width.";
  const draft = (text: string) => `parent.postMessage({ type: "apple-pi:draft", text: ${JSON.stringify(text)} }, "*")`;
  writeFileSync(
    view,
    `<button id=ask>Draft a check-in</button><button id=other>Draft a question</button><script>${draft("unasked")}; ask.onclick = () => ${draft(words)}; other.onclick = () => ${draft(other)};</script>`,
  );
  const reference = `file:${view}@${revision(view)}`;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const messages = () => rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE task_id = 1");
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Triage");
    await page.locator(".instruments button", { hasText: "board" }).click();
    const ask = page.frameLocator(".instrument.whole iframe").locator("#ask");
    const field = page.locator(".composer textarea");
    const line = page.locator(".composer .drafting");

    await ask.waitFor();
    await page.waitForTimeout(300);
    assert.equal(await field.inputValue(), "", "a draft posted before the human used the page is ignored");
    assert.equal(await line.count(), 0);

    await ask.click();
    await line.getByText(/draft from .*board/i).waitFor();
    assert.equal(await field.inputValue(), words);
    await page.locator(`.composer .refs-row button.ref[data-ref="${reference}"]`).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "a draft records nothing before Send");

    await page.frameLocator(".instrument.whole iframe").locator("#other").click();
    await line.getByText("offers a draft · 2 lines").waitFor();
    assert.equal(await field.inputValue(), words, "a placed draft is never replaced by the page");
    await line.getByRole("button", { name: "Dismiss" }).click();
    await line.getByText(/draft from .*board/i).waitFor();

    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the human's message");
    assert.deepEqual(messages(), [[null, 1, `${words}\n\nReferences:\n- ${reference}`]]);
    await line.waitFor({ state: "detached" });

    await field.fill("my own words");
    await ask.click();
    await line.getByText(/offers a draft/).waitFor();
    assert.equal(await field.inputValue(), "my own words", "an offer leaves the human's words alone");
    await line.getByRole("button", { name: "Use" }).click();
    assert.equal(await field.inputValue(), words);
    await line.getByText(/draft from .*board/i).waitFor();
    assert.equal(messages().length, 1);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an agent's HTML page reads the workspace through the host, re-reads when the host reports a change, and cannot write", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({ Sol: [say("Here.")] });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "task_create", { title: "Live", path: dir });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(
    join(dir, "instruments", "live.html"),
    `<p id=names></p><p id=err></p><p id=born></p><button id=write>Write</button><script>
born.textContent = performance.timeOrigin;
const ask = (id, sql) => parent.postMessage({ type: "apple-pi:sql", id, sql }, "*");
addEventListener("message", ({ data }) => {
  if (data.type === "apple-pi:changed") ask("names", "SELECT name FROM trajectories WHERE id != 'workspace' ORDER BY created_at");
  if (data.type === "apple-pi:rows" && data.id === "names") names.textContent = data.rows.map(([name]) => name).join(" ");
  if (data.type === "apple-pi:rows" && data.id === 7) err.textContent = data.error;
});
ask("names", "SELECT name FROM trajectories WHERE id != 'workspace' ORDER BY created_at");
write.onclick = () => ask(7, "DELETE FROM tasks");
</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    const reads: string[] = [];
    page.on(
      "request",
      (request) => request.url().endsWith("/api/tools/introspect") && reads.push(request.postData() ?? ""),
    );
    await page.goto(server.launch());
    await openTask(page, "Live");
    await page.locator(".instruments button", { hasText: "live" }).click();
    const frame = page.frameLocator(".instrument.whole iframe");
    const first = host.state().trajectories[0]!.name;
    await frame.locator("#names", { hasText: new RegExp(`^${first}$`) }).waitFor();
    const born = await frame.locator("#born").innerText();

    await host.call(null, "spawn", { name: "Sol", message: "Join." });
    await frame.locator("#names", { hasText: `${first} Sol` }).waitFor();
    assert.equal(await frame.locator("#born").innerText(), born, "the page re-read without a reload");

    await frame.locator("#write").click();
    await frame.locator("#err", { hasText: "readonly" }).waitFor();
    assert.deepEqual(rows(stateDir, "SELECT title FROM tasks"), [["Live"]], "a write statement changes nothing");

    await page.evaluate(() => postMessage({ type: "apple-pi:sql", id: "x", sql: "SELECT 1" }, "*"));
    await page.waitForTimeout(300);
    assert.equal(
      reads.filter((body) => body.includes("SELECT 1")).length,
      0,
      "a message from another window runs nothing",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an HTML page's change handler runs one at a time: changes during a run cause exactly one more run", async () => {
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(tempDir("apple-pi-state-"), work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Live", path: dir });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(
    join(dir, "instruments", "live.html"),
    `<p id=runs>0</p><p id=busy></p><script>
let n = 0;
applePi.onChange(async () => {
  runs.textContent = ++n;
  busy.textContent = "busy";
  await applePi.sql("SELECT 1");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  busy.textContent = "idle";
});
</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Live");
    await page.locator(".instruments button", { hasText: "live" }).click();
    const frame = page.frameLocator(".instrument.whole iframe");
    await frame.locator("#runs", { hasText: "0" }).waitFor();
    await host.call(null, "task_create", { title: "Change 0" });
    await frame.locator("#busy", { hasText: "busy" }).waitFor();
    for (let i = 1; i < 5; i++) await host.call(null, "task_create", { title: `Change ${i}` });
    await frame.locator("#runs", { hasText: /^2$/ }).waitFor();
    await frame.locator("#busy", { hasText: "idle" }).waitFor();
    await page.waitForTimeout(500);
    assert.equal(await frame.locator("#runs").innerText(), "2");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a view's data sources stay live with no agent; its Button drafts with the view's revision, its Code attaches exact lines, and only Send records", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const view = join(dir, "instruments", "live.json");
  const { faux } = scriptedProvider({ Sol: [say("Here.")] });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "task_create", { title: "Live board", path: dir });
  mkdirSync(join(dir, "instruments", "data"), { recursive: true });
  writeFileSync(view, readFileSync(join(import.meta.dirname, "..", "src", "instruments", "live.json")));
  writeFileSync(join(dir, "instruments", "data", "notes.md"), "Fixture **117** fails.");
  writeFileSync(join(dir, "scan.ts"), "const a = 1;\nconst b = 2;\nconst c = 3;\n");
  writeFileSync(
    join(dir, "instruments", "shape.json"),
    JSON.stringify({
      data: { n: { sql: "SELECT 1 AS x" } },
      root: "p",
      elements: {
        p: { type: "Stack", props: {}, children: ["f", "t"] },
        f: { type: "Facts", props: { items: { $state: "/data/n" } } },
        t: { type: "Text", props: { text: "still drawn" } },
      },
    }),
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const messages = () => rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE task_id = 1");
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Live board");
    await page.locator(".instruments button", { hasText: "live" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const first = host.state().trajectories[0]!.name;
    await canvas.locator("tr.pressable", { hasText: first }).waitFor();
    await canvas.locator(".view-facts div", { hasText: /^agents\s*1$/ }).waitFor();
    await canvas.getByText("Fixture 117 fails.").waitFor();
    assert.equal(await canvas.getByText("No agent is working.").count(), 0, "visible follows the data");

    await host.call(null, "spawn", { name: "Sol", message: "Join." });
    await canvas.locator("tr.pressable", { hasText: "Sol" }).waitFor();
    await canvas.locator(".view-facts div", { hasText: /^agents\s*2$/ }).waitFor();
    await settled(host);
    const before = rows(stateDir, "SELECT count(*) FROM inferences")[0]![0];
    writeFileSync(join(dir, "instruments", "data", "notes.md"), "Fixture **117** passes now.");
    await canvas.getByText("Fixture 117 passes now.").waitFor();
    assert.equal(
      rows(stateDir, "SELECT count(*) FROM inferences")[0]![0],
      before,
      "the file source updated with no agent involved",
    );

    const code = canvas.locator("figure.rv-code");
    await code.getByRole("button", { name: "line 2" }).click();
    await code.getByRole("button", { name: "line 3" }).click({ modifiers: ["Shift"] });
    await code.getByText("scan.ts:2–3").waitFor();
    await code.getByRole("button", { name: /^Attach/ }).click();
    const lines = `file:${dir}/scan.ts@${revision(join(dir, "scan.ts"))}#L2-L3`;
    await page.locator(`.composer .refs-row button.ref[data-ref="${lines}"]`).waitFor();

    const button = canvas.locator(".view-button", { hasText: "Draft a check-in" });
    assert.match((await button.getAttribute("title"))!, /drafts a message for you to send/);
    await button.click();
    const text = `${first}, what is left before you are done?`;
    await page.locator(".composer .drafting", { hasText: /draft from .*live/i }).waitFor();
    assert.equal(await page.locator(".composer textarea").inputValue(), text);
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "nothing is recorded before Send");
    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the human's message");
    assert.deepEqual(messages(), [[null, 1, `${text}\n\nReferences:\n- ${lines}\n- file:${view}@${revision(view)}`]]);

    await page.locator(".instruments button", { hasText: "shape" }).click();
    await page.locator(".instrument .canvas .view-error", { hasText: /^Facts: items\/0\/label/ }).waitFor();
    await page.locator(".instrument .canvas").getByText("still drawn").waitFor();

    await page.locator(".instruments button", { hasText: "live" }).click();
    await canvas.locator("tr.pressable", { hasText: "Sol" }).click();
    await page.waitForURL(/\/agent\/Sol/);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an invalid view shows the errors the checker prints", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Broken", path: dir });
  mkdirSync(join(dir, "instruments"));
  const file = join(dir, "instruments", "broken.json");
  writeFileSync(
    file,
    JSON.stringify({
      root: "p",
      elements: {
        p: { type: "Stack", props: {}, children: ["b"] },
        b: { type: "Button", props: { label: 3 }, on: { press: { action: "choose", params: { option: "A" } } } },
      },
    }),
  );
  const checked = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "..", "src", "instruments", "check.ts"), file],
    { encoding: "utf8" },
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Broken");
    await page.locator(".instruments button", { hasText: "broken" }).click();
    await page.locator(".instrument .fallback li").first().waitFor();
    assert.equal(checked.status, 1);
    assert.deepEqual(await page.locator(".instrument .fallback li").allInnerTexts(), checked.stderr.trim().split("\n"));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a view that fails on the human's page tells the agents on its task once per revision and error, and wakes them; an agent cannot report", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(stateDir, "tasks", "1");
  const views = join(dir, "instruments");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("task_join", { task: 1 }),
      call("bash", { command: `printenv APPLE_PI_TOKEN > ${work}/token` }),
      say("Joined."),
      ...Array.from({ length: 12 }, () => say("Seen.")),
    ],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const facts = () =>
    rows(
      stateDir,
      "SELECT m.body, d.wake, t.name FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.kind = 'note' AND m.body LIKE 'The view %' ORDER BY m.id",
    );
  try {
    await host.call(null, "task_create", { title: "Board" });
    await send(host, "Mira", "Join task 1.");
    await settled(host);
    mkdirSync(views);
    writeFileSync(
      join(views, "data.json"),
      JSON.stringify({
        data: { rows: { sql: "SELECT x FROM nowhere" }, notes: { file: "missing.md" } },
        root: "p",
        elements: { p: { type: "Text", props: { text: "drawn" } } },
      }),
    );
    writeFileSync(
      join(views, "ghost.json"),
      JSON.stringify({ root: "p", elements: { p: { type: "Ghost", props: {} } } }),
    );
    writeFileSync(
      join(views, "shape.json"),
      JSON.stringify({
        data: { n: { sql: "SELECT 1 AS x" } },
        root: "p",
        elements: { p: { type: "Facts", props: { items: { $state: "/data/n" } } } },
      }),
    );
    writeFileSync(
      join(views, "page.html"),
      `<script>Promise.reject(new Error("later")); throw new Error("boom")</script>`,
    );
    const at = (name: string) =>
      `The view ${join(views, name)} at revision ${revision(join(views, name))} failed on the human's page: `;

    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Board");
    const instrument = page.locator(".instrument");
    const openEach = async () => {
      for (const [name, shown] of [
        ["data.json", instrument.locator(".view-error", { hasText: "data source notes" })],
        ["ghost.json", instrument.locator(".fallback")],
        ["shape.json", instrument.locator(".view-error", { hasText: "Facts:" })],
        ["page.html", instrument.locator("iframe")],
      ] as const) {
        await page.locator(".instruments button", { hasText: name.replace(/\.(json|html)$/, "") }).click();
        await shown.waitFor();
      }
    };
    await openEach();
    await until(() => facts().length === 6, "six failures recorded");
    const bodies = facts().map(([body]) => body as string);
    assert.deepEqual(
      new Set(facts().map(([, wake, name]) => `${wake} ${name}`)),
      new Set(["1 Mira"]),
      "each is a host fact to the participant, waking her",
    );
    for (const [name, error] of [
      ["data.json", /^data source rows: no such table: nowhere/],
      ["data.json", /^data source notes: cannot load .*missing\.md/],
      ["ghost.json", /^elements\/p\/type: Invalid option/],
      ["shape.json", /^Facts: items\/0\/label: /],
      ["page.html", /^Uncaught Error: boom \(line 1, column \d+\)$/],
      ["page.html", /^unhandled rejection: later$/],
    ] as const)
      assert.ok(
        bodies.some((body) => body.startsWith(at(name)) && error.test(body.slice(at(name).length))),
        `${name} ${error} in ${bodies.join("\n")}`,
      );
    await until(
      () => requests.Mira!.flat().some((m) => textOf(m).startsWith(`Host: ${at("shape.json")}`)),
      "Mira to read the failure",
    );

    await page.reload();
    await openEach();
    await page.waitForTimeout(500);
    assert.equal(facts().length, 6, "a repeat is dropped");

    const token = readFileSync(join(work, "token"), "utf8").trim();
    const report = await fetch(`${server.url}api/views/errors`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        path: join(views, "ghost.json"),
        revision: revision(join(views, "ghost.json")),
        message: "made up",
        task: 1,
      }),
    });
    assert.equal(report.status, 403);
    assert.equal(facts().length, 6);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a view in the host's state directory reads project files by absolute path; a path outside is refused", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "task_create", { title: "Project board" });
    const views = join(stateDir, "tasks", "1", "instruments");
    mkdirSync(views);
    writeFileSync(join(work, "notes.md"), "The scan **passes**.");
    writeFileSync(join(work, "scan.ts"), "const a = 1;\nconst b = 2;\n");
    const outside = join(tempDir("apple-pi-elsewhere-"), "secret.txt");
    writeFileSync(outside, "not for views");
    writeFileSync(
      join(views, "project.json"),
      JSON.stringify({
        data: { notes: { file: join(work, "notes.md") }, secret: { file: outside } },
        root: "p",
        elements: {
          p: { type: "Stack", props: {}, children: ["n", "c", "o"] },
          n: { type: "Markdown", props: { text: { $state: "/data/notes" } } },
          c: { type: "Code", props: { path: join(work, "scan.ts") } },
          o: { type: "Preview", props: { path: outside } },
        },
      }),
    );
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Project board");
    await page.locator(".instruments button", { hasText: "project" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    await canvas.getByText("The scan passes.").waitFor();
    await canvas.locator("figure.rv-code").getByText("const b = 2;").waitFor();
    await canvas
      .locator(".preview.fail-fact", {
        hasText:
          "is in no task directory, no agent's directory, not in the shared home and not in the working directory",
      })
      .waitFor();
    await page
      .locator(".instrument .view-error", {
        hasText:
          /^data source secret: cannot load .*is in no task directory, no agent's directory, not in the shared home and not in the working directory/,
      })
      .waitFor();
    assert.equal(await page.getByText("not for views").count(), 0);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a choice is recorded on the task whose page shows it; the host says it woke nobody and offers to write to those on the task, who are the default addressees", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "shared");
  const view = join(dir, "instruments", "pick.json");
  const scripts: Record<string, Step[]> = { Sol: [call("task_join", { task: 1 }), say("Joined."), say("Read it.")] };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "task_create", { title: "Pick a layout", path: dir });
    await host.call(null, "task_create", { title: "Same folder, newer", path: dir });
    await host.call(null, "spawn", { name: "Sol", message: "Join task 1." });
    await settled(host);
    mkdirSync(join(dir, "instruments"));
    writeFileSync(view, readFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json")));
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Pick a layout");
    await page.locator(".instruments button", { hasText: "pick" }).click();
    const instrument = page.locator(".instrument");
    assert.equal(
      await instrument.locator(".tile-press", { hasText: "Layout A" }).locator(".tile-label .tile-id").innerText(),
      "A",
      "the option id follows the label",
    );
    assert.equal(
      await instrument.locator(".view-info-layer button", { hasText: "option A" }).isVisible(),
      false,
      "attach chips are one step away",
    );
    await instrument.locator(".view-info").click();
    await instrument.locator(".view-info-layer button", { hasText: "option A" }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator("form.composer select[name=delivery]").inputValue(),
      "broadcast",
      "on a task with participants, they are the default addressees",
    );

    const inferences = requests.Sol!.length;
    await instrument.locator(".tile-press", { hasText: "Layout A" }).click();
    await instrument.locator(".chose-line", { hasText: "Recorded. Nobody was woken." }).waitFor();
    assert.deepEqual(
      rows(stateDir, "SELECT task_id FROM messages WHERE body LIKE 'Chose %'"),
      [[1]],
      "on the task the page showed, not the newest sharing its folder",
    );
    assert.equal(requests.Sol!.length, inferences);

    await page.locator("form.composer textarea").fill("Go with A.");
    await page.locator("form.composer select[name=delivery]").selectOption("quiet");
    await instrument.locator(".chose-line button", { hasText: "Write to those on the task" }).click();
    await page.waitForFunction(() => document.activeElement?.matches("form.composer textarea"));
    assert.equal(await page.locator("form.composer select[name=delivery]").inputValue(), "broadcast");
    await page.keyboard.press("Enter");
    await until(() => requests.Sol!.length > inferences, "Sol to wake");
    await settled(host);

    await openTask(page, "Same folder, newer");
    assert.equal(
      await page.locator("form.composer select[name=delivery]").inputValue(),
      "quiet",
      "a task with no participants keeps a quiet record",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a draft sent from a view on a task nobody joined reaches the agent that created the task, and wakes it; a quiet one is only recorded", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const dir = join(stateDir, "tasks", "1");
  const view = {
    root: "b",
    elements: {
      b: {
        type: "Button",
        props: { label: "Ask" },
        on: { press: { action: "draft", params: { text: "Is the scan fixed?" } } },
      },
    },
  };
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("task_create", { title: "Ask about the scan" }),
      call("bash", {
        command: `mkdir -p ${dir}/instruments && echo '${JSON.stringify(view)}' > ${dir}/instruments/ask.json`,
      }),
      say("Ready."),
      say("Yes."),
    ],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Make a view.");
    await settled(host);
    assert.deepEqual(host.state().tasks[0]!.participants, []);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Ask about the scan");
    await page.locator(".instruments button", { hasText: "ask" }).click();
    await page.locator(".instrument button.view-button", { hasText: "Ask" }).click();
    await page.locator(".composer .drafting", { hasText: "Ask" }).waitFor();
    const sendButton = page.locator("form.composer button.send");
    assert.equal(await sendButton.innerText(), "Send to Mira");

    const before = requests.Mira!.length;
    await sendButton.click();
    await until(() => requests.Mira!.length > before, "Mira to wake");
    assert.match(requests.Mira!.at(-1)!.map(textOf).join("\n"), /Is the scan fixed\?/);
    await settled(host);

    await page.locator("form.composer textarea").fill("A note for the record.");
    await page.locator("form.composer select[name=delivery]").selectOption("quiet");
    assert.equal(await sendButton.innerText(), "Record");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a view is a page under the top bar and the score: the task's tabs by name on one host line, a frame to the bottom that a fill view fills with no page scroll, the rail kept, and Escape returns", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "task_create", { title: "Triage the fixtures" });
    const views = join(stateDir, "tasks", "1", "instruments");
    mkdirSync(views);
    const lines = Array.from({ length: 200 }, (_, i) => `Fixture ${i + 1} passes.`).join("\n\n");
    const tool = {
      root: "app",
      elements: {
        app: { type: "Stack", props: { fill: true }, children: ["title", "list", "foot"] },
        title: { type: "Heading", props: { text: "Fixtures", level: 1 } },
        list: { type: "Scroll", props: {}, children: ["body"] },
        body: { type: "Markdown", props: { text: lines } },
        foot: { type: "Text", props: { text: "The bar at the bottom." } },
      },
    };
    writeFileSync(join(views, "tool.json"), JSON.stringify(tool));
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, "Triage the fixtures");
    await page.locator(".instruments button", { hasText: "tool" }).click();
    await page.waitForURL(/instrument=/);
    const line = page.locator(".view-line");
    await line.locator(".instruments button[aria-current=true]", { hasText: "tool" }).waitFor();
    assert.doesNotMatch(await line.innerText(), /agent-made|tool\.json|revision/i, "the face carries the name only");
    await page.getByText("The bar at the bottom.").waitFor();
    assert.equal(await page.locator(".rail").isVisible(), true, "the rail stays");
    const sizes = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const scroller = document.querySelector(".view-scroll")!;
      const main = document.querySelector(".main > .view")!;
      return {
        page: document.scrollingElement!.scrollHeight - innerHeight,
        main: main.scrollHeight - main.clientHeight,
        inner: scroller.scrollHeight - scroller.clientHeight,
        foot:
          box(".canvas").bottom - [...document.querySelectorAll(".canvas p")].at(-1)!.getBoundingClientRect().bottom,
        composer: box(".composer").height,
        frameBottom: box(".view-page > .authored").bottom,
        composerTop: box(".composer").top,
      };
    });
    assert.equal(sizes.page, 0, "the page does not scroll");
    assert.equal(sizes.main, 0, "nor does the main view");
    assert.ok(sizes.inner > 0, "the view's own region scrolls");
    assert.ok(sizes.foot >= 0, "its bottom bar is in the frame");
    assert.ok(sizes.frameBottom <= sizes.composerTop, "the frame ends above the composer");
    assert.ok(sizes.composer < 60, `the composer is one line until used (${sizes.composer}px)`);

    await page.keyboard.press("Escape");
    await page.waitForURL((url) => !url.search.includes("instrument"));
    await page.locator(".instruments button[aria-current=true]", { hasText: "Messages" }).waitFor();

    await page.locator(".instruments button", { hasText: "tool" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in split" }).click();
    await page.frameLocator(".panel iframe.workspace-pane").getByText("The bar at the bottom.").waitFor();
    await page.locator(".instruments button[aria-current=true]", { hasText: "Messages" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
