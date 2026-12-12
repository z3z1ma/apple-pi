import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { validateTeamConfig } from "../src/team-wire.ts";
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
  type Step,
} from "./harness.ts";

const east = { id: "east", name: "Lab", owner: "alex", token: "a".repeat(48), allowStart: false };
const west = { ...east, id: "west", owner: "sam", token: "b".repeat(48) };
async function hubServer() {
  const path = join(tempDir("pairing-"), "users.json");
  writeFileSync(
    path,
    JSON.stringify({
      users: [
        { id: "alex", name: "Alex" },
        { id: "sam", name: "Sam" },
      ],
    }),
  );
  const previous = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = path;
  try {
    const hub = await startHost(tempDir("hub-"), tempDir("hub-work-"), scriptedProvider({}).faux, {
      kind: "hub",
      peers: [east, west],
    });
    return await serve(hub, 0, () => {});
  } finally {
    if (previous === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = previous;
  }
}
function machine(url: string, { id, token, owner }: typeof east, steps: Step[]) {
  const state = tempDir("machine-"),
    cwd = tempDir("base-");
  const model = scriptedProvider({ Mira: [say("Local"), ...steps] });
  async function boot() {
    const host = await startHost(state, cwd, model.faux, {
      kind: "peer",
      owner,
      url,
      id,
      token,
      agents: ["Mira"],
      allowStart: false,
    });
    const server = await serve(host, 0, () => {});
    return { host, client: host.team!.client, server, requests: model.requests };
  }
  return boot;
}
function disconnectBeforeAck(t: TestContext) {
  const original = fetch;
  let cut = false;
  t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
    const body = args[1]?.body;
    if (typeof body === "string" && body.includes('"acks":[{')) {
      cut = true;
      throw new TypeError("Lost acknowledgment");
    }
    return original(...args);
  });
  return () => cut;
}

test("one routed request and wake across an unacknowledged restart; independent histories survive disconnect", async (t) => {
  const hub = await hubServer();
  const left = await machine(hub.url, east, [say("Still here")])();
  const restart = machine(hub.url, west, [
    call("team_send", (messages) => ({
      id: "answer",
      answers: /Team message (\S+) from person:alex/.exec(messages.map(textOf).join("\n"))![1]!,
      message: "Checked west",
    })),
    say("Done"),
  ]);
  const right = await restart();
  for (const { host } of [left, right]) {
    await send(host, "Mira", host === left.host ? "East private" : "West private");
    await settled(host);
  }
  const directory = await until(async () => {
    const view = await left.client.snapshot();
    return view.hosts.every((h) => h.agents[0]?.name === "Mira") && view;
  }, "both Miras");
  const target = `west/${directory.hosts.find((h) => h.id === "west")!.agents[0]!.id}`;
  const { id: task } = await left.client.act({ kind: "task", id: "plan", title: "Verify" });
  await right.client.act({ kind: "join", task, id: "join", revision: 1 });
  await assert.rejects(
    left.client.act({ kind: "send", id: "ambiguous", request: "Mira", message: "Where?" }),
    /qualified/,
  );
  const cut = disconnectBeforeAck(t);
  const request = {
    kind: "send",
    task,
    id: "verify",
    request: target,
    message: "Check this",
    refs: ["east:message:1"],
    artifact: { name: "data.txt", text: "Shared excerpt" },
  } as const;
  const ask = () => left.client.act({ ...request, refs: [...request.refs] });
  const question = await ask();
  assert.deepEqual(await ask(), question);
  await until(cut, "lost ack");
  await settled(right.host);
  await right.host.stop();
  await right.server.close();
  t.mock.restoreAll();
  const recorded = await left.client.snapshot(undefined, { task });
  assert.equal(recorded.deliveries[0]?.status, "queued");
  const again = await restart();
  const view = await until(async () => {
    const v = await left.client.snapshot(undefined, { task });
    return v.deliveries[0]?.status === "delivered" && v;
  }, "redelivery receipt");
  await settled(again.host);
  assert.deepEqual(
    view.deliveries.map((d) => d.target),
    [target],
  );
  assert.deepEqual(view.tasks[0]!.members, ["person:alex", "person:sam"]);
  assert.equal(view.messages.length, 2);
  assert.equal(view.messages[0]!.answeredBy, view.messages[1]!.id);
  assert.equal(view.messages[1]!.answers, question.id);
  assert.equal(view.messages[1]!.from.address, target);
  assert.equal(right.requests.Mira?.length, 3);
  const input = right.requests.Mira![1]!.map(textOf).join("\n");
  assert.match(input, /east:message:1[\s\S]*Shared excerpt/);
  assert.doesNotMatch(input, /East private/);
  assert.equal(left.requests.Mira?.length, 1);
  await hub.close();
  await assert.rejects(left.client.snapshot(), /unavailable/);
  await send(left.host, "Mira", "Local during outage");
  await settled(left.host);
  assert.equal(left.requests.Mira?.length, 2);
});

test("pairing rejects insecure configuration and separates host credentials from human sessions", async () => {
  const peer = { kind: "peer", owner: east.owner, id: east.id, token: east.token, agents: [], allowStart: false };
  for (const url of ["http://hub.example", "https://user@hub.example", "https://hub.example/path"])
    assert.throws(() => validateTeamConfig({ ...peer, url }), /Invalid team/);
  assert.throws(() => validateTeamConfig({ kind: "hub", peers: [east, { ...west, token: east.token }] }), /Repeated/);
  const hub = await hubServer();
  const bearer = await humanToken({ url: hub.url, launch: () => hub.launch(undefined, "sam") });
  const rpc = (authorization: string, host: string) =>
    fetch(`${hub.url}api/team/v1`, {
      method: "POST",
      headers: { authorization },
      body: JSON.stringify({
        host,
        kind: "sync",
        owner: east.owner,
        publication: { agents: [], installation: crypto.randomUUID(), allowStart: false },
        acks: [],
      }),
    });
  assert.equal((await rpc(`Bearer ${bearer}`, "east")).status, 401);
  assert.equal((await rpc(`Team ${west.token}`, "east")).ok, false);
  const result = await rpc(`Team ${east.token}`, "east");
  assert.equal(result.status, 200);
  assert.ok(!(await result.text()).includes(east.token));
  assert.equal((await fetch(`${hub.url}api/team`, { headers: { authorization: `Team ${east.token}` } })).ok, false);
});

test("sharing by name does not publish a replacement after retirement and restart", async () => {
  const hub = await hubServer();
  const restart = machine(hub.url, east, []);
  const { host, client, server } = await restart();
  const id = host.state().trajectories.find((a) => a.name === "Mira")!.id;
  assert.equal((await client.snapshot(id)).hosts.find((h) => h.id === east.id)?.agents[0]?.id, id);
  await host.call(null, "retire", { names: ["Mira"] });
  await host.call(null, "spawn", { name: "Mira", message: "" });
  const replacement = host.state().trajectories.find((a) => a.name === "Mira")!.id;
  assert.notEqual(replacement, id);
  await host.stop();
  await server.close();
  const again = await restart();
  await assert.rejects(again.client.snapshot(replacement), /not shared/);
  assert.deepEqual((await again.client.snapshot()).hosts.find((h) => h.id === east.id)?.agents, []);
});
