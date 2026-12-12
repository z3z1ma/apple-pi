import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { TeamRequest, TeamResult, TeamSnapshot } from "../src/core/team.ts";
import {
  call,
  humanToken,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

async function browser(server: Awaited<ReturnType<typeof serve>>, person: string) {
  const token = await humanToken({ url: server.url, launch: () => server.launch(undefined, person) });
  async function team<T>(body?: TeamRequest) {
    const response = await fetch(`${server.url}api/team`, {
      headers: { authorization: `Bearer ${token}` },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Team HTTP ${response.status}: ${text}`);
    return JSON.parse(text) as T;
  }
  return { read: () => team<TeamSnapshot>(), act: (request: TeamRequest) => team<TeamResult>(request) };
}

// Let the real command reach the hub and commit, but lose its response before the laptop sees it.
function interruptStart(t: TestContext) {
  const original = fetch;
  let lost = false;
  t.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
    const response = await original(...args);
    const body = args[1]?.body;
    if (!lost && response.ok && typeof body === "string" && body.includes('"overnight-start"')) {
      await response.text();
      lost = true;
      throw new TypeError("Lost start response");
    }
    return response;
  });
  return () => lost;
}

const laptop = { id: "laptop", name: "Laptop", owner: "alex", allowStart: false, token: "x".repeat(48) };
const devbox = { id: "devbox", name: "Dev Box", owner: "alex", allowStart: true, token: "y".repeat(48) };

async function hubServer() {
  const state = tempDir("team-hub-");
  const users = [
    { id: "alex", name: "Alex", role: "owner" },
    { id: "sam", name: "Sam" },
  ];
  process.env.APPLE_PI_USERS_FILE = join(state, "people.json");
  writeFileSync(process.env.APPLE_PI_USERS_FILE, JSON.stringify({ users }));
  const hub = await startHost(state, tempDir("team-office-"), scriptedProvider({}).faux, {
    kind: "hub",
    peers: [laptop, devbox],
  });
  delete process.env.APPLE_PI_USERS_FILE;
  return serve(hub, 0, () => {});
}

function researcher(task: string, afterShutdown: Promise<void>) {
  return scriptedProvider({
    NightOwl: [
      call("team_task", { id: "join", action: "join", task, revision: 1 }),
      call("team_send", { id: "ready", task, message: "I have the source and question." }),
      async (messages) => {
        await afterShutdown;
        return call("bash", { command: "cat observations.txt" })(messages);
      },
      call("team_send", (messages) => ({
        id: "report",
        task,
        message: `Overnight result: ${textOf(messages.at(-1))}`,
      })),
      say("Posted result."),
      call("bash", {
        command: 'id -un; printf "%s\\n" "$RESEARCH_ACCOUNT"; test -x ./catalog || echo "No local catalog"',
      }),
      call("team_send", (messages) => ({
        id: "partial",
        answers: /Team message (\S+) from person:sam/.exec(messages.map(textOf).join("\n"))![1]!,
        message: `Partial: two samples per the abstract. ${textOf(messages.at(-1))}`,
      })),
      say("Answered Sam."),
    ],
  });
}

test("overnight work survives a lost start response and laptop shutdown; Sam can ask the dev box for research", async (t) => {
  const hub = await hubServer();
  const alex = await browser(hub, "alex");
  const { id: task } = await alex.act({ kind: "task", id: "study", title: "Compare observations" });
  const work = tempDir("team-research-");
  writeFileSync(join(work, "observations.txt"), "Median period: 7 days.");
  const gate = Promise.withResolvers<void>();
  const owl = researcher(task, gate.promise);
  process.env.RESEARCH_ACCOUNT = "devbox-fixture";
  const box = await startHost(tempDir("team-box-"), tempDir("team-elsewhere-"), owl.faux, {
    kind: "peer",
    owner: "alex",
    url: hub.url,
    id: devbox.id,
    token: devbox.token,
    allowStart: true,
    agents: [],
  });
  delete process.env.RESEARCH_ACCOUNT;
  await serve(box, 0, () => {});

  const start = {
    id: "overnight-start",
    name: "NightOwl",
    host: "devbox",
    cwd: work,
    message: `For shared task ${task}, report the median period from observations.txt.`,
  };
  const mira = scriptedProvider({
    Mira: [
      say("Local only."),
      call("team_directory", {}),
      call("team_spawn", start),
      call("team_spawn", start),
      say("Start recorded."),
    ],
  });
  const state = tempDir("team-laptop-");
  const cwd = tempDir("team-notes-");
  async function connect() {
    const host = await startHost(state, cwd, mira.faux, {
      kind: "peer",
      owner: "alex",
      url: hub.url,
      id: laptop.id,
      token: laptop.token,
      allowStart: false,
      agents: ["Mira"],
    });
    const server = await serve(host, 0, () => {});
    return { host, server };
  }
  const first = await connect();
  await send(first.host, "Mira", "Private laptop note.");
  await settled(first.host);
  const card = await until(async () => {
    const { hosts } = await alex.read();
    return (
      hosts.every((h) => h.online) && hosts.find((h) => h.id === "laptop" && h.agents.some((a) => a.name === "Mira"))
    );
  }, "both peers and published Mira");
  const miraId = card.agents[0]!.id;
  const address = `laptop/${miraId}`;
  assert.deepEqual(
    box.state().trajectories.map((a) => a.name),
    ["Mira"],
    "a local exchange alone creates no remote work",
  );
  const lost = interruptStart(t);
  await alex.act({
    kind: "send",
    id: "go",
    to: [address],
    task,
    message: "Continue this study on the dev box overnight.",
  });
  async function waitForHandoff() {
    const confirmed = await until(
      async () => {
        for (const message of owl.requests.NightOwl?.at(-1) ?? []) {
          if (message.role === "toolResult") assert.ok(!message.isError, textOf(message));
        }
        const view = await alex.read();
        return view.messages.some((m) => m.message === "I have the source and question.") && view;
      },
      "researcher confirmation",
      45000,
    );
    await settled(first.host);
    assert.ok(lost());
    assert.match(textOf(mira.requests.Mira!.at(-2)!.at(-1)), /retry with the same ID/i);
    const starts = confirmed.deliveries.filter((d) => d.start);
    assert.equal(starts.length, 1);
    const receipt = starts[0]!;
    assert.equal(receipt.status, "delivered");
    assert.equal(receipt.from.address, address);
    assert.match(textOf(mira.requests.Mira!.at(-1)!.at(-1)), new RegExp(receipt.id));
    const target = receipt.created!;
    assert.ok(target.startsWith("devbox/"));
    assert.ok(confirmed.tasks[0]!.members.includes(target));
    assert.doesNotMatch(owl.requests.NightOwl![0]!.map(textOf).join("\n"), /Private laptop note/);
    const history = first.host.entries(miraId);
    await first.host.stop();
    await first.server.close();
    return { target, history };
  }
  const { target, history } = await waitForHandoff().finally(() => gate.resolve());
  await settled(box);

  const sam = await browser(hub, "sam");
  await assert.rejects(sam.act({ kind: "start", ...start }), /not permitted/i);
  const result = (await sam.read()).messages.find((m) => m.message.startsWith("Overnight result:"));
  assert.equal(result?.from.address, target);
  assert.equal(result?.task, task);
  assert.match(result!.message, /Median period: 7 days/);
  const question = await sam.act({
    kind: "send",
    id: "follow-up",
    request: target,
    message: "The abstract lists two samples. Can you confirm from the catalog?",
    task,
  });
  const answer = await until(
    async () => (await sam.read()).messages.find((m) => m.answers === question.id),
    "research answer",
    45000,
  );
  assert.equal(answer.from.address, target);
  assert.equal(answer.from.owner, "alex");
  assert.match(answer.message, /Partial: two samples/);
  assert.ok(answer.message.includes(userInfo().username));
  assert.match(answer.message, /devbox-fixture[\s\S]*No local catalog/);
  await settled(box);
  const lastSeen = (await alex.read()).hosts.find((h) => h.id === "laptop")!.lastSeen;
  const reconnected = await connect();
  const fresh = await until(
    async () => (await alex.read()).hosts.find((h) => h.id === "laptop" && h.online && h.lastSeen > lastSeen),
    "fresh laptop publication",
  );
  assert.equal(fresh.installation, card.installation);
  assert.deepEqual(
    fresh.agents.map((a) => a.id),
    [miraId],
  );
  assert.deepEqual(reconnected.host.entries(miraId), history);
  const owlId = target.slice("devbox/".length);
  assert.notEqual(miraId, owlId);
  assert.match(JSON.stringify(box.entries(owlId)), /The abstract lists two samples/);
  assert.deepEqual(
    box
      .state()
      .trajectories.filter((a) => a.name === "NightOwl")
      .map((a) => a.id),
    [owlId],
  );
  assert.equal((await alex.read()).deliveries.filter((d) => d.start).length, 1);
});
