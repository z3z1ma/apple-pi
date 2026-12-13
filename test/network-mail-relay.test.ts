import assert from "node:assert/strict";
import { test } from "node:test";
import { serveHub } from "../src/network-transport.ts";
import {
  call,
  omitReadings,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  until,
  type Step,
} from "./harness.ts";

const home = { id: "home", owner: "Alex", host: "laptop", user: "ab", token: "a".repeat(48) };
const work = { id: "work", owner: "Ria", host: "desktop", user: "rb", token: "r".repeat(48) };

test("two agents use send, select and transcript over the relay without publishing the requester", async (t) => {
  const hub = await serveHub({ kind: "hub", peers: [home, work] }, 0);
  t.after(() => hub.close());
  async function join(config: typeof home, steps: Step[]) {
    const { faux, requests } = scriptedProvider({ Mira: steps });
    const host = await startHost(tempDir("mail-relay-state-"), tempDir("mail-relay-work-"), faux, {
      kind: "peer",
      url: hub.url,
      ...config,
    });
    const connection = host.network!;
    connection.start(async function* () {
      yield "";
    });
    return { host, requests, connection, agent: host.store.requireTrajectory("Mira") };
  }
  const sender = await join(home, [
    call("peers", { search: "work/Mira", writable: true }),
    call("send", (messages) => {
      const result = omitReadings(messages).findLast((m) => m.role === "toolResult" && m.toolName === "peers");
      assert.ok(result?.role === "toolResult" && result.content[0]?.type === "text");
      const [remote] = JSON.parse(result.content[0].text);
      return {
        host: remote.id,
        request: remote.agents[0].id,
        id: "request-1",
        message: "Check the draft",
        quiet: true,
      };
    }),
    call("select", (messages) => {
      const answers = /Accepted network message ([\da-f-]{36})/.exec(JSON.stringify(messages))![1]!;
      return { any: [{ message: { answers } }] };
    }),
    say("Review received."),
  ]);
  const recipient = await join(work, [
    call("send", (messages) => {
      const answers = /network message ([\da-f-]{36})/.exec(JSON.stringify(messages))![1]!;
      return { host: "home", answers, message: "Reviewed the draft", id: "reply-1", quiet: true };
    }),
    say("Review sent."),
  ]);
  await until(() => [sender, recipient].every((p) => p.connection.network().peers().length === 1), "connected peers");
  recipient.connection.mail.share(recipient.agent.id, "write");
  const peers = await recipient.host.call("Mira", "peers", { host: "home" });
  assert.doesNotMatch(peers.text, /Mira/);
  await send(sender.host, "Mira", "Request review.");
  await until(() => sender.host.store.selectWait(sender.agent.id), "waiting for reply");
  assert.equal(recipient.requests.Mira, undefined);
  await send(recipient.host, "Mira", "Process the pending review.");
  await until(() => sender.requests.Mira?.length === 4, "quiet reply matches select");
  await Promise.all([settled(sender.host), settled(recipient.host)]);
  assert.match(JSON.stringify(sender.requests.Mira![3]), /Reviewed the draft/);
  const transcript = await sender.host.call("Mira", "transcript", { host: "work", agent: "Mira" });
  assert.match(transcript.text, /Review sent\./);
  assert.match(transcript.text, /not local human authority/);
  assert.match(transcript.text, /Check the draft/);
  const own = await sender.host.call("Mira", "transcript", { agent: "Mira" });
  assert.match(own.text, /Review received/);
  assert.doesNotMatch(own.text, /toolsAdded/);
  assert.equal(own.entries, undefined);
  await assert.rejects(
    recipient.host.call("Mira", "transcript", { host: "home", agent: sender.agent.id }),
    /unavailable/,
  );
  await assert.rejects(
    recipient.host.call("Mira", "send", { host: "home", to: [sender.agent.id], message: "again" }),
    /unavailable/,
  );
});
