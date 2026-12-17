// What the page asks the host for stays the size of the screen, however long the history: 2,500 agents and one with
// 5,000 entries and 1,000 failed inferences spread over weeks. The budgets come from the numbers measured on this seed
// and on the long workspace (npm run long), with headroom; each message states the number it measured.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { connect } from "node:net";
import { test } from "node:test";
import { humanToken, launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";
import { manyAgents } from "./long-agent.ts";

const DAY = 86_400_000;
const SPAN = 28 * DAY;

// Runs work with the clock at a past time, so every time the store writes is that time.
function at<T>(ms: number, work: () => T): T {
  const Real = Date;
  const offset = ms - Real.now();
  globalThis.Date = class extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [Real.now() + offset]) as [number]));
    }
    static override now = () => Real.now() + offset;
  } as DateConstructor;
  try {
    return work();
  } finally {
    globalThis.Date = Real;
  }
}

async function seed() {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const { store } = host;
  const start = Date.now() - SPAN;
  const hostId = host.state().host.id;
  manyAgents(store, host.cwd, 2498, 2);
  const id = randomUUID();
  store.addTrajectory(
    { id, name: "Long", started_by: null, cwd: host.cwd },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  store.transaction(() => {
    for (let seq = 0; seq < 5000; seq++) {
      const timestamp = new Date(start + (seq / 5000) * SPAN).toISOString();
      const message =
        seq % 2
          ? {
              role: "assistant",
              content: [{ type: "text", text: `Step ${seq} of the long run.` }],
              usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { total: 0.001 } },
              stopReason: "stop",
              timestamp: 0,
            }
          : { role: "user", content: [{ type: "text", text: `Go on ${seq}.` }], timestamp: 0 };
      store.addEntry(id, seq, {
        type: "message",
        id: `e${seq}`,
        parentId: seq ? `e${seq - 1}` : null,
        timestamp,
        message,
      } as never);
    }
    for (let i = 0; i < 1000; i++)
      at(start + (i / 1000) * SPAN, () => {
        const inference = store.addInference({
          trajectory_id: id,
          host_id: hostId,
          leaf_entry_id: null,
          model: "faux/faux-1",
          effort: "medium",
          stack_version_id: store.latestStackVersion(id).id,
          through_seq: 0,
          readings: "",
          request_sha256: "",
          context_tokens: 0,
        });
        store.setInferenceOutcome(inference, "error", "overloaded");
      });
  });
  return host;
}

test("a long history: the state, the score, the record and the event stream stay the size of the screen", async () => {
  const host = await seed();
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const token = await humanToken(server);
    const get = async (path: string) => {
      const started = performance.now();
      const body = await (await fetch(server.url + path, { headers: { authorization: `Bearer ${token}` } })).text();
      return { ms: performance.now() - started, bytes: body.length, value: JSON.parse(body) };
    };

    const state = await get("api/state");
    assert.equal(state.value.trajectories.length, 2500);
    assert.ok(state.ms < 1000, `the state took ${state.ms.toFixed(0)} ms at 2,500 agents`);

    // The whole history at 1,440 columns: the failures merge to at most one mark per 8 columns.
    const score = await get("api/score?buckets=1440&pitch=8");
    const marks = score.value.marks.filter((m: { lane: string }) => m.lane === "Long");
    assert.ok(marks.length <= 1440 / 8, `${marks.length} marks for 1,000 failures`);
    assert.equal(
      marks.reduce((sum: number, m: { count: number }) => sum + m.count, 0),
      1000,
      "every failure is counted in a mark",
    );
    assert.ok(
      score.value.entries.filter((e: { lane: string }) => e.lane === "Long").length <= 1440,
      "one entry per column at most",
    );
    assert.ok(
      score.bytes < 2_000_000 && score.ms < 3000,
      `the score of the whole history is ${score.bytes} bytes in ${score.ms.toFixed(0)} ms`,
    );

    const end = await get("api/trajectories/Long/entries?count=50");
    assert.deepEqual([end.value[0].seq, end.value.at(-1).seq], [4950, 4999], "the end of the record is one page");
    const around = await get("api/trajectories/Long/entries?count=50&around=e1000");
    assert.ok(
      around.value.some((e: { entry: { id: string } }) => e.entry.id === "e1000") && around.value.length === 50,
      "a page around the entry a link names",
    );
    const before = await get("api/trajectories/Long/entries?count=50&before=4950");
    assert.deepEqual([before.value[0].seq, before.value.at(-1).seq], [4900, 4949], "a page before the window");

    // A page that stops reading holds no queue on the host: 50 changes of every agent, each about a megabyte of state
    // changes, fill its socket and then wait as one.
    const socket = connect(Number(new URL(server.url).port), "127.0.0.1");
    let received = "";
    socket.on("data", (chunk) => (received += chunk));
    socket.write(
      `GET /api/events HTTP/1.1\r\nHost: ${new URL(server.url).host}\r\nAuthorization: Bearer ${token}\r\n\r\n`,
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    socket.pause();
    const ids = host.state().trajectories.map((t) => t.id);
    for (let i = 0; i < 50; i++) {
      host.store.transaction(() => ids.forEach((id) => host.store.setTrajectoryModel(id, `faux/model-${i}`, null)));
      host.setBashBudget(100 + i);
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    }
    socket.resume();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    socket.destroy();
    const states = received.split("\n").filter((line) => line.startsWith('{"type":"state"'));
    assert.ok(states.length < 10, `${states.length} state events reached a stalled page for 50 changes`);
    assert.ok(
      states.at(-1)!.includes("faux/model-49") && states.at(-1)!.includes('"total":149'),
      "the last state it gets is the latest",
    );

    // The floor paints at once and draws only the rows on screen; the record of the longest agent reads one page.
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const fetched: Record<string, number> = {};
    page.on("response", async (response) => {
      const path = new URL(response.url()).pathname;
      const size = (await response.body().catch(() => Buffer.alloc(0))).length;
      fetched[path] = (fetched[path] ?? 0) + size;
    });
    const started = performance.now();
    await page.goto(server.launchAt("/floor"));
    await page.locator(".lanes .lane").first().waitFor({ timeout: 30_000 });
    const paint = performance.now() - started;
    const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
    assert.ok(paint < 10_000, `the floor painted in ${paint.toFixed(0)} ms`);
    assert.ok(nodes < 15_000, `the floor has ${nodes} elements for 2,500 agents`);
    for (const path of Object.keys(fetched)) delete fetched[path];
    await page.goto(`${server.url}agent/Long`);
    await page.locator(".log-in article.entry").first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    const record = Object.entries(fetched).filter(([path]) => path.startsWith("/api/trajectories/"));
    const read = record.reduce((sum, [, size]) => sum + size, 0);
    assert.ok(read < 1_000_000, `the record of 5,000 entries read ${read} bytes: ${JSON.stringify(record)}`);
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});
