// One long-lived agent on the real host with the faux provider: thousands of inferences whose stack grows to about
// 100k tokens, is edited back down several times, forks on the way, changes model, survives a provider refusal
// (rolled back) and a host restart. Every request the provider received is kept only as the sha256 of its JSON.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type AssistantMessage,
  type Message,
} from "@earendil-works/pi-ai";
import type { Host } from "../src/host.ts";
import type { Store } from "../src/store.ts";
import { contextPath, send, settled, startHost, until } from "./harness.ts";

// Only the preamble identifies which branch is making a provider request.
function requestingAgent(messages: Message[]): string {
  const preamble = (messages as { sections?: Record<string, string> }[]).findLast(
    (message) => message.sections?.preamble,
  )?.sections?.preamble;
  return /^You are (\S+),/.exec(preamble ?? "")?.[1] ?? "unknown";
}

const WORDS =
  "parser scanner token buffer offset marker fixture expected received assert line column error warning build test suite case pass fail module import export function return value index range cache flush retry timeout".split(
    " ",
  );

// Deterministic text that reads like tool output.
function outputText(seed: number, bytes: number) {
  let s = seed;
  const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s);
  const lines: string[] = [];
  for (let size = 0, n = 1; size < bytes; n++) {
    const line = `${String(n).padStart(4)}  ${Array.from({ length: 4 + (next() % 9) }, () => WORDS[next() % WORDS.length]).join(" ")} ${next() % 1000}`;
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n");
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
// The host's own estimate of the stack, from the readings it puts first in the last message.
const estimate = (messages: Message[]) => Number(/context (\d+) of/.exec(JSON.stringify(messages.at(-1)))?.[1] ?? 0);

export interface LongAgent {
  host: Host;
  stateDir: string;
  // The sha256 of the JSON of each request the provider received, per agent, in order.
  received: Record<string, string[]>;
  // What happened on the way, by inference index of the long agent.
  events: { edits: number[]; forks: number[]; rollback: number; modelChange: number; restart: number };
  // The transcript file's size and inode, the -wal file's size and the database's size, sampled at each of the long agent's requests.
  samples: { transcript: number; inode: number; wal: number; db: number }[];
}

// Seeds the agent named Long in a fresh host on stateDir with `count` inferences, and returns the host still running.
export async function longAgent(
  stateDir: string,
  work: string,
  count = 2000,
  transcriptFile = "transcript.jsonl",
): Promise<LongAgent> {
  const out = join(work, "out");
  mkdirSync(out, { recursive: true });
  const sizes = Array.from({ length: 32 }, (_, k) => 200 + ((k * 7919) % 32) * 90);
  sizes.forEach((size, k) => writeFileSync(join(out, `${k}.txt`), outputText(k + 1, size)));
  writeFileSync(
    join(work, "trim.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));
let from = Math.floor(s.length * 3 / 4); while (from < s.length && s[from].role !== "assistant") from++;
fs.writeFileSync(f, JSON.stringify([s[0], { role: "user", content: [{ type: "text", text: "Summary of earlier work: " + "the scanner and parser were read and tested; ".repeat(20) }], timestamp: 1 }, ...s.slice(from)]));`,
  );
  writeFileSync(
    join(work, "poison.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify([...s, { role: "user", content: "POISON-" + "MARK", timestamp: 1 }]));`,
  );

  const faux = fauxProvider({
    models: [
      { id: "faux-1", contextWindow: 200000 },
      { id: "faux-2", contextWindow: 200000 },
    ],
  });
  const received: Record<string, string[]> = {};
  const events: LongAgent["events"] = {
    edits: [],
    forks: [],
    rollback: -1,
    modelChange: Math.floor(count * 0.35),
    restart: Math.floor(count / 2),
  };
  const forkAt = [Math.floor(count * 0.2), Math.floor(count * 0.55)];
  const poisonAt = Math.floor(count * 0.75);
  const samples: LongAgent["samples"] = [];
  let host: Host;
  let id = "";
  const size = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  const transcript = () => statSync(join(stateDir, "trajectories", id, transcriptFile), { throwIfNoEntry: false });
  const toolUse = (text: string, name: string, args: Record<string, string>) =>
    fauxAssistantMessage([fauxText(text), fauxToolCall(name, args)], { stopReason: "toolUse" });

  function step(i: number, messages: Message[]): AssistantMessage {
    const context = contextPath(messages)!;
    if (i === count - 1) return fauxAssistantMessage("Done: the long run is complete.");
    if (i === events.restart) return fauxAssistantMessage("Pausing here until the host is back.");
    if (JSON.stringify(messages).includes("POISON-MARK")) {
      events.rollback = i;
      return fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: "invalid_request_error: unsupported message",
      });
    }
    if (i === poisonAt)
      return toolUse("Trying a note in the stack.", "bash", { command: `node ${join(work, "poison.cjs")} ${context}` });
    if (i === events.modelChange)
      return toolUse("Switching model.", "bash", {
        command: `printf '{"model":"faux/faux-2","effort":"high"}' > ${join(context, "..", "model.json")}`,
      });
    if (forkAt.includes(i)) {
      events.forks.push(i);
      const entry = host.entries("Long").at(-1)!.entry.id;
      return toolUse("Branching to compare.", "fork", {
        name: `Branch${events.forks.length}`,
        from: "Long",
        entry,
        message: "Compare this branch.",
      });
    }
    if (estimate(messages) > 100000) {
      events.edits.push(i);
      return toolUse("The stack is large; trimming it.", "bash", {
        command: `node ${join(work, "trim.cjs")} ${context}`,
      });
    }
    return toolUse(`Reading output ${i % 32} to check the ${WORDS[i % WORDS.length]}.`, "bash", {
      command: `cat out/${i % 32}.txt`,
    });
  }

  const route = (context: { messages: Message[] }) => {
    faux.appendResponses([route]);
    const name = requestingAgent(context.messages);
    (received[name] ??= []).push(sha256(JSON.stringify(context.messages)));
    if (name !== "Long") return fauxAssistantMessage("Branch noted.");
    samples.push({
      transcript: transcript()?.size ?? 0,
      inode: transcript()?.ino ?? 0,
      wal: size(join(stateDir, "workspace.db-wal")),
      db: size(join(stateDir, "workspace.db")),
    });
    return step(received.Long!.length - 1, context.messages);
  };
  faux.setResponses([route, route, route, route]);

  host = await startHost(stateDir, work, faux);
  await host.call(null, "start", { name: "Long", message: "" });
  id = host.store.trajectory("Long")!.id;
  await send(host, "Long", "Work through the outputs until done.");
  const long = 600000;
  await until(() => received.Long?.length === events.restart + 1, "the long agent's first half", long);
  await settled(host);
  await host.stop();
  host = await startHost(stateDir, work, faux);
  await send(host, "Long", "Continue.");
  await until(() => received.Long!.length === count, "the long agent's second half", long);
  await settled(host);
  return { host, stateDir, received, events, samples };
}

// Writes `agents` idle agents with `entries` realistic entries each (a user message, then assistant calls and tool
// results of about 2.6 KB), straight through the store, for measuring what a host start costs. Names count from `first`.
export function manyAgents(store: Store, cwd: string, agents: number, entries: number, first = 0) {
  const result = outputText(7, 2200);
  store.transaction(() => {
    for (let a = first; a < first + agents; a++) {
      const id = randomUUID();
      store.addTrajectory(
        { id, name: `Seed${a}`, started_by: null, cwd },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
      let parent: string | null = null;
      for (let seq = 0; seq < entries; seq++) {
        const entryId = seq.toString(16).padStart(8, "0");
        const timestamp = new Date(Date.now() - (entries - seq) * 1000).toISOString();
        const call = `call_${a}_${seq - 1}`;
        const message =
          seq === 0
            ? { role: "user", content: [{ type: "text", text: `Work on area ${a}.` }], timestamp: Date.now() }
            : seq % 2 === 1
              ? {
                  role: "assistant",
                  content: [
                    { type: "text", text: `Checking part ${seq}.` },
                    {
                      type: "toolCall",
                      id: `call_${a}_${seq}`,
                      name: "bash",
                      arguments: { command: `cat out/${seq % 32}.txt` },
                    },
                  ],
                  api: "faux",
                  provider: "faux",
                  model: "faux-1",
                  usage: {
                    input: 1000,
                    output: 50,
                    cacheRead: 0,
                    cacheWrite: 0,
                    totalTokens: 1050,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
                  },
                  stopReason: "toolUse",
                  timestamp: Date.now(),
                }
              : {
                  role: "toolResult",
                  toolCallId: call,
                  toolName: "bash",
                  content: [{ type: "text", text: result }],
                  isError: false,
                  timestamp: Date.now(),
                };
        store.addEntry(id, seq, { type: "message", id: entryId, parentId: parent, timestamp, message } as never);
        parent = entryId;
      }
    }
  });
}
