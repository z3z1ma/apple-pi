import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pick } from "../examples/roundtable/ask.ts";
import { serveHub } from "./relay.ts";
import {
  call,
  humanToken,
  launchBrowser,
  openTask,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
  type Step,
} from "./harness.ts";

function machine(id: string, owner = "Alex") {
  return { id, owner, host: id, user: owner, token: createHash("sha256").update(id).digest("hex") };
}
const laptop = machine("laptop");
const server = machine("server");
const station = machine("station");
const guest = machine("guest", "Sam");
const example = join(import.meta.dirname, "../examples/roundtable");

async function group(t: TestContext) {
  const hub = await serveHub({ kind: "hub", peers: [laptop, server, station, guest] }, 0);
  t.after(() => hub.close());
  return async function joinHost(peer: typeof laptop, steps: Step[], work: string, state = tempDir("round-state-")) {
    const { faux, requests } = scriptedProvider({ Mira: steps });
    const host = await startHost(state, work, faux, { ...peer, url: hub.url, kind: "peer" });
    const web = await serve(host, 0, () => {});
    const net = host.network!;
    await until(() => net.network().online(), `${peer.id} online`);
    const mira = host.store.requireTrajectory("Mira");
    return { host, web, net, mira, state, requests };
  };
}

test("roundtable selects exact qualified names or addresses only, never partial, ambiguous or local recipients", () => {
  const ada = { address: "desk/123", name: "Ada" };
  const desk = { id: "desk", local: false, online: true, agents: [ada] };
  assert.equal(pick([desk], "desk/123"), ada);
  assert.equal(pick([desk], "desk/Ada"), ada);
  for (const bad of ["Ada", "desk/Ad", "other/Ada"]) assert.throws(() => pick([desk], bad));
  assert.throws(() => pick([{ ...desk, local: true }], ada.address));
  assert.throws(() => pick([{ ...desk, online: false }], ada.address));
  assert.throws(() => pick([desk, desk], "desk/Ada"));
});

function reviewer(work: string, finding: string, gate: Promise<void>): Step[] {
  const file = join(work, "result.txt");
  writeFileSync(file, finding);
  const ref = `file:${file}@sha256:${createHash("sha256").update(finding).digest("hex")}`;
  return [
    async (messages) => {
      await gate;
      const answers = /network message ([\da-f-]{36})/.exec(JSON.stringify(messages))![1]!;
      return call("send", { answers, message: finding, refs: [ref], quiet: true })(messages);
    },
    say("Sent."),
  ];
}

function coordinator(): Step[] {
  return [
    call("bash", {
      command: `node "${example}/ask.ts" commas 'Trailing comma?' server/Mira station/Mira guest/Mira > round.json && cat round.json`,
    }),
    call("select", (messages) => {
      const output = textOf(messages.findLast((m) => m.role === "toolResult"));
      const ids = [...output.matchAll(/"id": "([\da-f-]{36})"/g)].map((m) => m[1]!);
      assert.equal(ids.length, 3, output);
      return { all: ids.map((answers) => ({ message: { answers } })) };
    }),
    call("transcript", (messages) => ({
      ref: /file:guest\/[^\s]+@sha256:[a-f0-9]{64}/.exec(messages.map(textOf).join("\n"))![0],
    })),
    (messages) => {
      assert.match(textOf(messages.findLast((m) => m.role === "toolResult")), /Verified sha256/);
      const answers = messages
        .filter((m) => m.role === "user")
        .map(textOf)
        .join("\n");
      assert.match(answers, /server accepts/);
      assert.match(answers, /station accepts/);
      assert.match(answers, /guest rejects/);
      return say("The guest disagrees with both other machines.")(messages);
    },
  ];
}

test("one agent recruits three machines; an unprivileged collaborator replies once; a disposable view compares live evidence", async (t) => {
  const connect = await group(t);
  const gate = Promise.withResolvers<void>();
  const work = tempDir("round-work-");
  const desk = await connect(laptop, coordinator(), work);
  const others = [];
  for (const peer of [server, station, guest]) {
    const cwd = tempDir("round-answer-");
    const answer = peer === guest ? "guest rejects <img src=x>" : `${peer.id} accepts`;
    others.push(await connect(peer, reviewer(cwd, answer, gate.promise), cwd));
  }
  const visitor = others[2]!;
  visitor.net.mail.share(visitor.mira.id, "write");
  await until(() => desk.net.network().peers().length === 3, "all three reviewers");
  await desk.host.call(null, "task_create", { title: "Parser roundtable", path: work });
  mkdirSync(join(work, "instruments"), { recursive: true });
  copyFileSync(join(example, "roundtable.html"), join(work, "instruments/roundtable.html"));
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(30000);
  try {
    await send(desk.host, "Mira", "Compare the parsers.");
    await until(
      () => {
        const result = desk.requests.Mira?.[1]?.findLast((m) => m.role === "toolResult");
        if (result) assert.match(textOf(result), /"requests":/);
        return desk.host.store.selectWait(desk.mira.id);
      },
      "coordinator waiting for three responses",
      45000,
    );
    await page.goto(desk.web.launch());
    await page.locator('nav [data-place="tasks"]').first().waitFor();
    await openTask(page, "Parser roundtable");
    await page.locator(".instruments button", { hasText: /^roundtable$/i }).click();
    const view = page.frameLocator(".instrument.whole iframe");
    await view.getByText("0 of 3 replies").waitFor();
    gate.resolve();
    await view.getByText("3 of 3 replies").waitFor();
    await settled(desk.host);
    assert.equal(await view.locator("article.answered").count(), 3);
    assert.equal(await view.locator("img").count(), 0);
    const cards = await view.locator("main").innerText();
    for (const { id } of [guest, station, server]) assert.ok(cards.includes(`file:${id}/`), cards);
    assert.match(cards, /guest rejects <img src=x>/);
    const own = await desk.host.call("Mira", "transcript", { agent: "Mira" });
    assert.match(own.text, /The guest disagrees/);
    const address = `laptop/${desk.mira.id}`;
    await assert.rejects(visitor.host.call("Mira", "transcript", { agent: address }));
    const answers = /network message ([\da-f-]{36})/.exec(JSON.stringify(visitor.requests.Mira![0]))![1]!;
    await assert.rejects(visitor.host.call("Mira", "send", { answers, message: "Another answer" }));
    await assert.rejects(visitor.host.call("Mira", "send", { to: [address], message: "Again" }));
    await assert.rejects(
      visitor.host.call("Mira", "spawn", { host: "laptop", cwd: work, message: "Run" }),
      /same owner/,
    );
  } finally {
    gate.resolve();
  }
});

test("laptop handoff: an always-on agent finishes while the requester sleeps and delivers after both restart", async (t) => {
  const connect = await group(t);
  const home = tempDir("round-laptop-");
  const office = tempDir("round-server-");
  const desk = await connect(laptop, [], home);
  const gate = Promise.withResolvers<void>();
  const worker = await connect(
    server,
    [
      async (messages) => {
        await gate.promise;
        const answers = /network message ([\da-f-]{36})/.exec(JSON.stringify(messages))![1]!;
        return call("send", { answers, message: "Result: forty-two" })(messages);
      },
      say("Calculation finished."),
    ],
    office,
  );
  await until(() => desk.net.network().peers().length === 1, "server visible");
  try {
    const request = await desk.host.call("Mira", "send", {
      request: "server/Mira",
      message: "Compute this",
    });
    assert.equal(request.status, "accepted");
    await desk.web.close();
    await desk.host.stop();
    await until(() => !worker.net.network().peers().length, "laptop asleep");
  } finally {
    gate.resolve();
  }
  await settled(worker.host);
  assert.match(JSON.stringify(worker.requests.Mira![1]), /Queued network message/);
  await worker.web.close();
  await worker.host.stop();
  await connect(server, [], office, worker.state);
  const awake = await connect(laptop, [say("Result received.")], home, desk.state);
  await until(() => awake.requests.Mira?.length, "automatic answer after reconnection");
  await settled(awake.host);
  assert.match(JSON.stringify(awake.requests.Mira![0]), /Result: forty-two/);
  assert.equal(awake.requests.Mira!.length, 1);
});

const lab = join(import.meta.dirname, "../examples/field-lab");
const probe = join(lab, "clock-probe.sh");
test("clock probe rejects extra fields and impossible dates", () => {
  for (const input of [
    { zone: "UTC", utc: "2025-02-30T00:00:00Z" },
    { zone: "UTC", utc: "2025-03-01T00:00:00Z", other: 1 },
  ]) {
    const result = spawnSync(probe, { input: JSON.stringify(input), encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected zone/);
  }
});

test("field lab: pinned computation, live notebook and confirmed handoff through loopback", async (t) => {
  if (spawnSync("jq", ["--version"]).error) return t.skip("Example needs jq");
  const connect = await group(t);
  const work = tempDir("lab-home-");
  const service = tempDir("lab-service-");
  const worker = await connect(guest, [say("Accepted the handoff.")], service);
  const handoff = `"${lab}/handoff.sh" trial guest/${worker.mira.id} 'Explain the offsets.'`;
  const desk = await connect(laptop, [call("bash", { command: `${handoff} && ${handoff}` }), say("Delivered.")], work);
  await until(() => worker.net.network().peers().length === 1, "laptop present");
  mkdirSync(join(service, "operations"));
  copyFileSync(probe, join(service, "operations/clock-probe.sh"));
  await worker.host.call(null, "task_create", { title: "Clock lab", path: service });
  const { revision } = await until(
    () => worker.host.store.extensionFiles().find((f) => f.name === "clock-probe"),
    "clock operation live",
  );
  await worker.host.call(null, "publish_operation", { name: "clock-probe", revision, peer: "laptop" });
  await desk.host.call(null, "task_create", { title: "Offset experiment", path: work });
  const env = {
    ...process.env,
    APPLE_PI_TOKEN: await humanToken(desk.web),
    APPLE_PI_URL: desk.web.url.replace(/\/$/, ""),
  };
  const { stdout } = await promisify(execFile)(
    join(lab, "compare.sh"),
    [work, "Asia/Kathmandu", "2025-07-01T12:00:00Z", "guest"],
    { env },
  );
  assert.deepEqual(JSON.parse(stdout), [{ offset: "GMT+05:45", peers: ["guest"] }]);
  assert.deepEqual(Object.keys(worker.requests), [], "computation alone invoked no agent");
  const page = await (await launchBrowser()).newPage();
  await page.goto(desk.web.launch());
  await page.locator('nav [data-place="tasks"]').first().waitFor();
  await openTask(page, "Offset experiment");
  await page.locator(".instruments button", { hasText: /^clocks$/i }).click();
  await page.getByText("GMT+05:45").first().waitFor();
  worker.net.mail.share(worker.mira.id, "contact");
  await send(desk.host, "Mira", "Send twice with the same key.");
  await settled(desk.host);
  const output = desk.requests.Mira!.at(-1)!.map(textOf).join("\n");
  assert.equal(output.match(/"status": "accepted"/g)?.length, 2, output);
  await settled(worker.host);
  assert.equal(worker.requests.Mira?.length, 1);
});
