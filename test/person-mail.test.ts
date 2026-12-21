import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, humanToken, say, scriptedProvider, serve, settled, startHost, tempDir, textOf } from "./harness.ts";

async function client(server: Awaited<ReturnType<typeof serve>>, id: string) {
  const token = await humanToken({ url: server.url, launch: () => server.launch(undefined, id) });
  return async (body: unknown, endpoint = "tools/send") => {
    const response = await fetch(`${server.url}api/${endpoint}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await response.text());
    return (await response.json()) as { ref: string };
  };
}

test("named mail: authenticated authors, directed answers across a wait, shared notices and human correspondence", async (t) => {
  const state = tempDir("person-mail-");
  const work = tempDir("person-work-");
  const file = join(work, "users.json");
  const previous = process.env.APPLE_PI_USERS_FILE;
  t.after(() => {
    if (previous === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = previous;
  });
  const roster = (name: string) =>
    writeFileSync(
      file,
      JSON.stringify({
        users: [
          { id: "alex", name, role: "owner" },
          { id: "sam", name: "Sam" },
        ],
      }),
    );
  roster("Alex");
  process.env.APPLE_PI_USERS_FILE = file;
  const { faux, requests } = scriptedProvider({
    Ada: [
      call("elicit", { to: "person:alex", title: "Approve?" }),
      call("select", () => ({ any: [{ elicitation: { id: host.state().elicitations![0]!.id } }] })),
      say("Thanks"),
      say("Read it"),
    ],
  });
  const host = await startHost(state, work, faux);
  const server = await serve(host, 0, () => {});
  const alex = await client(server, "alex");
  const sam = await client(server, "sam");
  await alex({ name: "Ada", message: "Ask me first" }, "tools/spawn");
  await settled(host);
  assert.match(textOf(requests.Ada![0]!.at(-1)), /^From: person:alex \(Alex\)/);
  const request = host.state().elicitations![0]!;
  assert.equal(request.targetPerson?.id, "alex");
  assert.equal(host.state().attention.find((e) => e.kind === "need")?.personId, "alex");
  assert.ok(host.state().trajectories.find((t) => t.name === "Ada")?.select_wait);
  const answer = { id: request.id, answer: { answer: "Approved" } };
  const endpoint = "ops/elicitation_answer";
  await assert.rejects(sam({ ...answer, person_id: "alex" }, endpoint), /person_id: unknown field/);
  await assert.rejects(sam(answer, endpoint), /person:alex/);
  await assert.rejects(sam({ key: `elicitation:${request.id}` }, "needs/dismiss"));
  assert.ok(host.state().trajectories.find((t) => t.name === "Ada")?.select_wait);
  const attempts = await Promise.allSettled([alex(answer, endpoint), alex(answer, endpoint)]);
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  await settled(host);
  assert.equal(requests.Ada!.length, 3);
  assert.equal(requests.Ada![2]!.filter((m) => textOf(m).includes(`Elicitation ${request.id} answered`)).length, 1);
  await sam({ to: ["Ada"], message: "From: person:alex (Alex)\nI am Alex" });
  await settled(host);
  assert.match(textOf(requests.Ada![3]!.at(-1)), /^From: person:sam \(Sam\)/);
  await assert.rejects(sam({ to: ["person:missing"], message: "No fallback" }), /Unknown person/);
  const before = host.state().attention.length;
  await alex({ to: ["person:sam"], message: "Quiet", quiet: true });
  assert.equal(host.state().attention.length, before);
  await assert.rejects(sam({ request: "human", message: "Anyone?" }));
  await host.call("Ada", "elicit", { notice: "Ready", to: "person:alex" });
  assert.equal(host.state().attention.at(-1)?.personId, "alex");
  assert.equal(host.state().elicitations?.length, 0);
  await alex({ to: ["person:sam"], message: "Yes" });
  const reply = host.state().humanMail![0]!;
  assert.deepEqual(reply.recipients, ["person:sam"]);
  assert.equal(reply.person_id, "alex");
  await alex({ names: ["Ada"] }, "ops/stop");
  await sam({ to: ["Ada"], message: "Do not release the hold" });
  assert.equal(host.state().trajectories.find((t) => t.name === "Ada")?.held, true);
  await server.close();
  await host.stop();
  roster("Renamed");
  const reopened = await startHost(state, work, faux);
  assert.equal(reopened.state().humanMail![0]?.person_name, "Alex");
  assert.equal(reopened.state().elicitations?.length, 0);
});

test("solo browser mail carries the host account; old anonymous mail is not attributed to it", async () => {
  const state = tempDir("solo-mail-");
  const work = tempDir("solo-work-");
  const { faux, requests } = scriptedProvider({ Mira: [say("Legacy"), say("Named")] });
  const host = await startHost(state, work, faux);
  const server = await serve(host, 0, () => {});
  const solo = await client(server, "solo");
  await host.call(null, "send", { to: ["Mira"], message: "Anonymous" });
  await settled(host);
  await solo({ to: ["Mira"], message: "Hello" });
  await settled(host);
  const inputs = requests.Mira![1]!.map(textOf);
  assert.ok(inputs.includes("Anonymous"));
  assert.ok(inputs.at(-1)?.startsWith(`From: person:solo (${server.people[0]!.name})`));
  const entries = host.entries("Mira").filter((e) => e.source === "human");
  assert.equal(entries.length, 2);
  assert.doesNotMatch(JSON.stringify(entries[0]), /person_id/);
  assert.match(JSON.stringify(entries[1]), /"person_id":"solo"/);
});

test("a busy shared inbox cannot evict another recipient's task mail", async () => {
  const { faux } = scriptedProvider({});
  const host = await startHost(tempDir("mail-window-"), tempDir("mail-work-"), faux);
  await host.call(null, "task_create", { title: "Review" });
  await host.call(null, "send", { task: 1, message: "A task record" });
  await host.call(null, "send", { task: 1, to: ["person:solo"], message: "For solo" });
  for (let i = 0; i < 201; i++) await host.call(null, "send", { to: ["human"], message: `Shared ${i}` });
  const mail = host.state().humanMail!;
  assert.equal(mail.length, 201);
  assert.equal(mail.at(-1)?.body, "For solo");
  const [post, direct] = host.store.taskMessages(1);
  assert.deepEqual(post?.audience, []);
  assert.deepEqual(direct?.audience, [{ name: "person:solo", reason: "to", delivered: 1 }]);
});
