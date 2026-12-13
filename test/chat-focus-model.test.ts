import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommandRecord, StoredEntry } from "../src/ui/api.ts";
import {
  conversationItems,
  conversationGaps,
  conversationTurnWork,
  conversationSignal,
  conversationTurns,
  coordinationItem,
  humanFacing,
  backgroundContext,
  backgroundKind,
} from "../src/ui/chat-focus.ts";
import { entryLine, fromHuman, headText, turnsOf, type Item } from "../src/ui/record-facts.ts";

type Source = StoredEntry["source"];
const stored = (seq: number, source: Source, data: object): StoredEntry => ({
  seq,
  source,
  stack_version_id: 0,
  entry: {
    id: `entry-${seq}`,
    parentId: null,
    timestamp: new Date(seq * 1000).toISOString(),
    ...data,
  } as StoredEntry["entry"],
});
const inbound = (seq: number, source: Source): Item => ({
  entries: [stored(seq, source, { type: "custom_message", customType: source, content: `Message ${seq}` })],
});
const prose = (seq: number, stopReason = "stop"): Item => ({
  entries: [
    stored(seq, "self", {
      type: "message",
      message: { role: "assistant", stopReason, content: [{ type: "text", text: `Prose ${seq}` }] },
    }),
  ],
});
const call = (seq: number, name: string, args: object, receipt?: string, isError = false): Item => {
  const id = `call-${seq}`;
  const item: Item = {
    entries: [
      stored(seq, "self", {
        type: "message",
        message: {
          role: "assistant",
          stopReason: "toolUse",
          content: [{ type: "toolCall", id, name, arguments: args }],
        },
      }),
    ],
  };
  if (receipt !== undefined)
    item.entries.push(
      stored(seq + 1, "tool", {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: id,
          toolName: name,
          content: [{ type: "text", text: receipt }],
          isError,
        },
      }),
    );
  return item;
};

test("attachment delivery summaries separate the original words from model-only attachment blocks", () => {
  const entry = (body: string) =>
    stored(1, "human", {
      type: "custom_message",
      customType: "human",
      details: { attachments: ["id"] },
      content: [
        { type: "text", text: `From: human · message 1\n\n${body}` },
        { type: "text", text: "Attachment ID id\nLocal file: /private/attachment/file" },
        { type: "image", mimeType: "image/png", data: "base64" },
      ],
    });
  const withWords = entry("Please review.");
  assert.equal(headText({ entries: [withWords] }), "Please review.");
  assert.equal(entryLine(withWords), "Please review.");
  const withoutWords = entry("");
  assert.equal(headText({ entries: [withoutWords] }), "");
  assert.equal(entryLine(withoutWords), "1 attachment");
});

test("consecutive peer-only turns compress, preserving order and original objects", () => {
  const items = [
    inbound(0, "human"),
    prose(1),
    inbound(2, "peer"),
    prose(3),
    inbound(4, "peer"),
    prose(5),
    inbound(6, "human"),
    prose(7),
    inbound(8, "peer"),
    prose(9),
  ];
  const turns = turnsOf(items);
  const parts = conversationTurns(turns);
  assert.deepEqual(parts, [
    { kind: "turn", turn: turns[0] },
    { kind: "coordination", key: 2, turns: turns.slice(1, 3) },
    { kind: "turn", turn: turns[3] },
    { kind: "coordination", key: 8, turns: turns.slice(4) },
  ]);
  assert.deepEqual(
    parts.flatMap((part) => (part.kind === "turn" ? [part.turn] : part.turns)),
    turns,
  );
  assert.equal(parts[0]?.kind === "turn" && parts[0].turn, turns[0]);
});

test("human-origin turn keeps prose, mixed-call work and explicit human sends around coordination runs", () => {
  const items = [
    inbound(0, "human"),
    inbound(1, "peer"),
    call(2, "send", { to: ["Ada"] }, "Accepted message 2 for Ada (wakes)."),
    call(4, "send", { task: 1, broadcast: true }),
    call(5, "bash", { command: "pwd" }),
    call(6, "send", { to: ["Ada", " @HuMaN "] }),
    call(7, "send", { request: "human", task: 1 }),
    prose(8),
  ];
  const parts = conversationItems(items);
  assert.deepEqual(parts, [
    { kind: "item", item: items[0] },
    { kind: "coordination", key: 1, items: items.slice(1, 4) },
    ...items.slice(4).map((item) => ({ kind: "item", item })),
  ]);
  assert.deepEqual(
    parts.flatMap((part) => (part.kind === "item" ? [part.item] : part.items)),
    items,
  );
});

test("a conversation gap merges alternating tool work and coordination until the next visible message", () => {
  const human = inbound(0, "human");
  const mixed = [
    call(1, "bash", { command: "pwd" }),
    inbound(2, "peer"),
    call(3, "send", { to: ["Mira"] }),
    call(4, "bash", { command: "ls" }),
    inbound(5, "watcher"),
    call(6, "bash", { command: "true" }),
  ];
  const progress = call(7, "send", { to: ["human"], message: "Progress" });
  const failure = call(8, "bash", { command: "false" }, "failed", true);
  const final = prose(10);
  const turn = turnsOf([human, ...mixed, progress, failure, final])[0]!;
  const work = conversationTurnWork(turn);
  const parts = conversationGaps(work);
  assert.deepEqual(parts, [
    { kind: "activity", activity: "mixed", key: 1, items: mixed },
    { kind: "item", item: progress },
    { kind: "activity", activity: "tools", key: 8, items: [failure] },
  ]);
  assert.deepEqual(
    parts.flatMap((part) => (part.kind === "activity" ? part.items : [part.item])),
    work,
  );
  assert.equal(parts[0]?.kind === "activity" && parts[0].items[0], mixed[0]);
});

test("human steering and critical host notes delimit gaps without splitting them by work type", () => {
  const peer = inbound(0, "peer");
  const before = call(1, "bash", { command: "pwd" });
  const human = inbound(2, "human");
  const after = [call(3, "bash", { command: "ls" }), inbound(4, "peer")];
  const stop = note(5, "interruption", "Resumed after the host restarted.");
  const last = prose(6);
  const turn = turnsOf([peer, before, human, ...after, stop, last])[0]!;
  assert.deepEqual(conversationGaps(conversationTurnWork(turn)), [
    { kind: "activity", activity: "mixed", key: 0, items: [peer, before] },
    { kind: "item", item: human },
    { kind: "activity", activity: "mixed", key: 3, items: after },
    { kind: "item", item: stop },
  ]);
});

test("a peer-started turn containing human traffic is not hidden as a peer-only turn", () => {
  const peer = inbound(0, "peer");
  const send = call(1, "send", { request: "human" });
  const final = prose(2);
  const later = [inbound(3, "peer"), call(4, "send", { to: ["Mira"] }), inbound(5, "human"), prose(6)];
  const turns = turnsOf([peer, send, final, ...later]);
  assert.deepEqual(
    conversationTurns(turns),
    turns.map((turn) => ({ kind: "turn", turn })),
  );
  assert.deepEqual(conversationItems([peer, send, final], true), [
    { kind: "coordination", key: 0, items: [peer] },
    { kind: "item", item: send },
    { kind: "coordination", key: 2, items: [final] },
  ]);
  assert.equal(humanFacing(later[2]!), true);
  assert.equal(backgroundContext(turns[0]!), true);
  assert.equal(backgroundContext(turns[1]!), false);
});

test("unaddressed answer uses its own accepted receipt, conservatively preserving unknown or human delivery", () => {
  const answer = (receipt?: string, isError = false) => call(1, "send", { answers: 42 }, receipt, isError);
  assert.equal(humanFacing(answer("Accepted message 1 for the human.")), true);
  assert.equal(humanFacing(answer("Accepted message 1 for the human and Mira (wakes).")), true);
  assert.equal(humanFacing(answer("Accepted message 1 for Mira (wakes).")), false);
  assert.equal(humanFacing(answer("Accepted message 1 for Mira (at next turn), Ada (wakes), and 3 more.")), false);
  assert.equal(humanFacing(answer()), true);
  assert.equal(
    humanFacing(answer("Message 1 was already accepted with this send ID; nothing new was recorded.")),
    true,
  );
  assert.equal(humanFacing(answer("Accepted message 1 for Mira (wakes).", true)), true);
  assert.equal(humanFacing(call(1, "send", { answers: 42, to: ["Mira"] })), false);
  assert.equal(humanFacing(call(1, "send", { answers: 42, task: 1 })), false);
});

test("failure, stop and unknown head remain visible; plain peer traffic compresses", () => {
  const bad = call(2, "send", { to: ["Ada"] }, "failed", true);
  const stopped = prose(4, "aborted");
  const failedCommand = call(6, "bash", { command: "false" }, "exit 1");
  const commandRecords = new Map<string, CommandRecord>([
    ["call-6", { state: "exited", exit_code: 1 } as CommandRecord],
  ]);
  assert.equal(coordinationItem(bad), false);
  assert.deepEqual(
    conversationItems([bad, stopped, failedCommand], true, commandRecords),
    [bad, stopped, failedCommand].map((item) => ({ kind: "item", item })),
  );
  const turns = turnsOf([
    prose(0),
    inbound(1, "peer"),
    bad,
    stopped,
    inbound(5, "peer"),
    failedCommand,
    prose(8),
    inbound(9, "peer"),
    prose(10),
  ]);
  assert.deepEqual(conversationTurns(turns, commandRecords), [
    ...turns.slice(0, 3).map((turn) => ({ kind: "turn", turn })),
    { kind: "coordination", key: 9, turns: turns.slice(3) },
  ]);
});

test("hundreds of consecutive peer turns are one group, split only by human turns", () => {
  const items = Array.from({ length: 1000 }, (_, i) => [
    inbound(i * 2, i === 500 ? "human" : "peer"),
    prose(i * 2 + 1),
  ]).flat();
  const parts = conversationTurns(turnsOf(items));
  assert.equal(parts.length, 3);
  assert.deepEqual(
    parts.flatMap((part) => (part.kind === "turn" ? part.turn.items : part.turns.flatMap((turn) => turn.items))),
    items,
  );
});

const note = (seq: number, kind: string, content: string): Item => ({
  entries: [
    stored(seq, "note", { type: "custom_message", customType: "note", details: { kind }, content: `Host: ${content}` }),
  ],
});

test("informational notes do not fragment peer turns; interruptions and errors remain visible", () => {
  const routine = [
    note(1, "notice", "Notice from Ada: task opened"),
    note(2, "note", "Mira ended its run and sent you nothing since you woke it. Its final reply:\n\nFailed a test."),
    note(3, "note", "Adopted the context.json edit as stack version 2."),
    note(4, "note", "Process 10 exited with code 0."),
  ];
  const critical = [
    note(7, "interruption", "Resumed after the host restarted."),
    note(8, "note", "The human stopped this agent."),
    note(9, "note", "Ada's inference 3 failed with this provider error: timeout."),
    note(10, "note", "Process 11 exited with code 2."),
    note(11, "note", "Process 12 timed out after 1 seconds and was killed."),
    note(12, "note", "Rejected the context.json edit: invalid JSON."),
    note(13, "note", "Ada retired Mira. Request 7 now has no responder."),
    {
      entries: [stored(14, "note", { type: "custom", customType: "host_error", data: { message: "failure" } })],
    } satisfies Item,
  ];
  assert.ok(routine.every((item) => !conversationSignal(item)));
  assert.ok(critical.every((item) => conversationSignal(item)));
  const turns = turnsOf([inbound(0, "peer"), ...routine, prose(5), inbound(6, "peer"), ...critical, prose(15)]);
  assert.deepEqual(conversationTurns(turns), [
    { kind: "coordination", key: 0, turns: turns.slice(0, 1) },
    { kind: "turn", turn: turns[1] },
  ]);
  // In a human-started turn, informational notes remain ordinary visible items.
  assert.deepEqual(
    conversationItems(routine),
    routine.map((item) => ({ kind: "item", item })),
  );
});

test("monitor bursts and peer turns share one projection without changing order or identities", () => {
  const items = [
    inbound(0, "human"),
    prose(1),
    ...Array.from({ length: 200 }, (_, i) => [inbound(i * 2 + 2, "watcher"), prose(i * 2 + 3)]).flat(),
    inbound(402, "peer"),
    prose(403),
    inbound(404, "human"),
    prose(405),
  ];
  const turns = turnsOf(items);
  const parts = conversationTurns(turns);
  assert.deepEqual(parts, [
    { kind: "turn", turn: turns[0] },
    { kind: "coordination", key: 2, turns: turns.slice(1, -1) },
    { kind: "turn", turn: turns.at(-1) },
  ]);
  assert.equal(backgroundContext(turns[1]!), true);
  assert.equal(backgroundKind(turns[1]!.items), "monitor");
  assert.equal(backgroundKind(items.slice(2, -2)), "mixed");
});

test("monitor deliveries within human work compact with peer traffic, not the work itself", () => {
  const items = [
    inbound(0, "human"),
    call(1, "bash", { command: "pwd" }),
    inbound(2, "watcher"),
    inbound(3, "watcher"),
    call(4, "send", { to: ["Mira"] }),
    prose(5),
  ];
  const turns = turnsOf(items);
  assert.equal(turns.length, 1);
  assert.equal(backgroundContext(turns[0]!), false);
  assert.deepEqual(conversationItems(items), [
    { kind: "item", item: items[0] },
    { kind: "item", item: items[1] },
    { kind: "coordination", key: 2, items: items.slice(2, 5) },
    { kind: "item", item: items[5] },
  ]);
  assert.equal(backgroundKind(items.slice(2, 5)), "mixed");
  assert.equal(backgroundKind([items[4]!]), "peer");
  assert.equal(backgroundKind([items[5]!], "monitor"), "monitor");
});

test("monitor-driven human sends, failures and stops stay visible", () => {
  const items = [
    inbound(0, "watcher"),
    call(1, "send", { request: "human" }),
    inbound(2, "watcher"),
    note(3, "note", "Process 11 exited with code 2."),
    prose(4, "aborted"),
    inbound(5, "watcher"),
    call(6, "bash", { command: "false" }, "exit 1"),
    inbound(8, "human"),
    prose(9),
  ];
  const records = new Map<string, CommandRecord>([["call-6", { state: "exited", exit_code: 1 } as CommandRecord]]);
  const turns = turnsOf(items);
  assert.deepEqual(
    conversationTurns(turns, records),
    turns.map((turn) => ({ kind: "turn", turn })),
  );
  assert.equal(backgroundContext(turns[0]!), true);
  assert.equal(backgroundContext(turns[1]!), false);
  assert.deepEqual(conversationItems(turns[0]!.items, true, records), [
    { kind: "coordination", key: 0, items: [items[0]] },
    { kind: "item", item: items[1] },
    { kind: "coordination", key: 2, items: [items[2]] },
    { kind: "item", item: items[3] },
    { kind: "item", item: items[4] },
  ]);
});

test("terminal exit (including historical finish) is a visible result in a peer-woken turn", () => {
  for (const name of ["exit", "finish"]) {
    const items = [inbound(0, "peer"), call(1, name, { message: "Artifact ready." }, "Artifact ready.")];
    assert.equal(humanFacing(items[1]!), true);
    assert.equal(conversationTurns(turnsOf(items))[0]?.kind, "turn");
  }
});

test("network humans and replies stay visible without upgrading collaborator authority", () => {
  const peer = (sender: string, seq: number): Item => ({
    entries: [
      stored(seq, "peer", {
        type: "custom_message",
        customType: "peer",
        details: { sender },
        content: "From: desk/human\n\nPlease review.",
      }),
    ],
  });
  const agent = peer("desk/agent", 1);
  const collaborator = peer("desk/human", 3);
  const answer = prose(4);
  const turns = turnsOf([agent, prose(2), collaborator, answer]);
  assert.equal(humanFacing(agent), false);
  assert.equal(humanFacing(collaborator), true);
  assert.equal(fromHuman(collaborator), false);
  assert.equal(backgroundContext(turns[1]!), false);
  assert.deepEqual(
    conversationTurns(turns).map((p) => p.kind),
    ["coordination", "turn"],
  );
  assert.deepEqual(conversationTurnWork(turns[1]!), []);
  const mixed = turnsOf([agent, call(2, "bash", { command: "pwd" }), collaborator, answer])[0]!;
  assert.equal(backgroundContext(mixed), false);
  assert.deepEqual(
    conversationGaps(conversationTurnWork(mixed)).map((p) => p.kind),
    ["activity", "item"],
  );
});
