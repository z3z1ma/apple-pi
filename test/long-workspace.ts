// A long-used workspace on the real host with the scripted provider, its history grown by daily use:
// about 2,500 agents in trees up to five deep, 400 tasks, 300 terminals, 20,000 commands, 30,000 messages, checkpoints,
// Needs You of every kind, and about thirty agents at work or waiting now. `npm run long [state dir]` seeds, starts the
// host and prints a sign-in URL; Enter prints a fresh one. Without a state directory it uses a temporary one.
//
// The history is written as the host writes it: entries through Pi's session manager into store.addEntry, deliveries as
// host.append makes them, messages, tasks, commands and terminals through the store's own methods. Only checkpoints are
// inserted with SQL, because store.checkpoint copies the whole database each time. Times are backdated in one place:
// while the history is written, Date is replaced by a clock the simulation sets to each event's time (SeedDate below),
// so every timestamp the store, Pi and the host write is the simulated one. The present (the last minutes) runs on the
// real clock through a second host with the scripted provider.
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { requestSha256, withReadings } from "../src/context.ts";
import { nameAt } from "../src/names.ts";
import { reference } from "../src/references.ts";
import { serve } from "../src/server.ts";
import { entryMessages } from "../src/stack.ts";
import type { Audience, Store } from "../src/store.ts";
import { deliveryContent, deliveryDetails, deliverySource } from "../src/tasks.ts";
import { call, say, scriptedProvider, send, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// The simulated clock. While installed, `new Date()` and `Date.now()` read the time of the event being written.
const RealDate = Date;
let offset = 0;
class SeedDate extends RealDate {
  constructor(...args: unknown[]) {
    super(...((args.length ? args : [RealDate.now() + offset]) as [number]));
  }
  static override now() {
    return RealDate.now() + offset;
  }
}
const setClock = (ms: number) => void (offset = ms - RealDate.now());
const clock = () => RealDate.now() + offset;
const iso = (ms: number) => new RealDate(ms).toISOString();

// A fixed seed, so two workspaces seeded from the same build look the same.
let seed = 0x5eed2026;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
const pickMaybe = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];
function pick<T>(items: readonly T[]): T {
  const item = pickMaybe(items);
  if (item === undefined) throw new Error("Cannot pick from an empty collection");
  return item;
}
const chance = (p: number) => random() < p;
const hex = (bytes: number) => randomBytes(bytes).toString("hex");

const isWorkday = (ms: number) => ![0, 6].includes(new RealDate(ms).getDay());
const hourOf = (ms: number) => new RealDate(ms).getHours() + new RealDate(ms).getMinutes() / 60;
// The next moment the human is at the desk: a weekday between 9:00 and 19:00, local time.
function atDesk(ms: number) {
  for (let d = new RealDate(ms); ;) {
    if (isWorkday(+d) && hourOf(+d) >= 9 && hourOf(+d) < 19) return +d;
    if (hourOf(+d) >= 9) d.setDate(d.getDate() + 1);
    d.setHours(9, int(0, 50), int(0, 59), 0);
  }
}

// Models with long names and their prices in USD per million input, output, cache-read and cache-write tokens.
const MODELS = [
  {
    provider: "fireworks",
    id: "accounts/fireworks/models/kimi-k3p1-pro",
    api: "openai-completions",
    price: [0.6, 2.5, 0.15, 0.75],
    window: 262144,
  },
  {
    provider: "anthropic",
    id: "claude-opus-4-5-20251101",
    api: "anthropic-messages",
    price: [5, 25, 0.5, 6.25],
    window: 200000,
  },
  {
    provider: "openai",
    id: "gpt-5.2-codex-max-xhigh-2026-01-preview",
    api: "openai-responses",
    price: [1.25, 10, 0.125, 0],
    window: 400000,
  },
  {
    provider: "openrouter",
    id: "qwen/qwen3-coder-480b-a35b-instruct-turbo:nitro",
    api: "openai-completions",
    price: [0.4, 1.6, 0.1, 0],
    window: 262144,
  },
  {
    provider: "google",
    id: "gemini-3-pro-preview-11-2025-thinking-extended",
    api: "google-generative-ai",
    price: [2, 12, 0.2, 2.5],
    window: 1048576,
  },
] as const;
type Model = (typeof MODELS)[number];

const AREAS = [
  { noun: "the scanner", file: "src/parser/scan.ts", test: "npm test -- --grep scanner", fixture: "fixtures/117.txt" },
  {
    noun: "the billing migration",
    file: "services/billing/migrate_invoices.py",
    test: "pytest -x tests/billing",
    fixture: "fixtures/invoices-2026-11.csv",
  },
  {
    noun: "the board",
    file: "src/ui/board.tsx",
    test: "npx playwright test board.spec.ts",
    fixture: "fixtures/board-320.png",
  },
  {
    noun: "the deploy pipeline",
    file: ".github/workflows/deploy.yml",
    test: "make deploy-check ENV=staging",
    fixture: "deploy/staging.env",
  },
  {
    noun: "the search index",
    file: "crates/index/src/segment.rs",
    test: "cargo test -p index",
    fixture: "fixtures/segments/0042.seg",
  },
  {
    noun: "the auth service",
    file: "services/auth/token.go",
    test: "go test ./services/auth/...",
    fixture: "fixtures/jwks.json",
  },
  {
    noun: "the docs site",
    file: "docs/site/astro.config.mjs",
    test: "npm run docs:build",
    fixture: "docs/site/src/content/guide.md",
  },
  {
    noun: "the ingest workers",
    file: "workers/ingest/queue.ts",
    test: "npm run test:workers",
    fixture: "fixtures/ingest-burst.ndjson",
  },
];
type Area = (typeof AREAS)[number];

const PURPOSES = [
  (a: Area) => `Find out why ${a.noun} fails on ${a.fixture} and split the work.`,
  (a: Area) => `Review ${a.file} before Friday's release; flag anything that changes behaviour.`,
  (a: Area) =>
    `${a.noun.charAt(4).toUpperCase()}${a.noun.slice(5)} is slow again. Measure it against last week's numbers and tell me where the time goes.`,
  (a: Area) => `Make ${a.test} pass on main without skipping anything.`,
  (a: Area) =>
    `Draft the migration plan for ${a.noun}. Keep the old path working until the switch.\n\nConstraints: no downtime, and the rollback must be one command.`,
  (a: Area) => `Write the release note for ${a.noun} and check every claim in it against ${a.file}.`,
  () => "Go.",
  () => "Look.",
  () =>
    "Audit every place in the workspace that reads tokens from the environment, list which ones leak into child processes, propose the smallest change that closes each leak, and do not change any behaviour.",
  () => "スキャナーの終端処理を直して、フィクスチャ117と204が通るようにしてください。",
  () => "Проверь миграцию счетов на staging и сравни суммы за ноябрь с продом.",
  () => "راجع سجلات النشر الأخيرة وابحث عن سبب التأخير",
  () => "/Users/alex/code/apple-pi-v2/src/ui/views/review-diff.tsx:386-391",
  () => "https://github.com/acme/billing/pull/4821#discussion_r1983373020",
  () => "🔥 p99 on /api/search doubled since Tuesday",
  () => "TODO(alex):fix-the-thing-from-standup-before-it-bites-us-again",
];

const HELPER_JOBS = [
  (a: Area) => `Find every caller of the function at the top of ${a.file}.`,
  (a: Area) => `Run ${a.test} and report failures only.`,
  (a: Area) => `Read the last three incidents about ${a.noun} and summarise what they share.`,
  (a: Area) => `Measure ${a.noun} on ${a.fixture}; compare with main.`,
  (a: Area) => `Check ${a.file} at narrow widths and odd inputs.`,
  (a: Area) => `Bisect the regression in ${a.noun} between v4.12.0 and HEAD.`,
  (a: Area) => `Write a failing test for ${a.fixture}.`,
  (a: Area) => `Draft the section of the plan about ${a.noun}'s rollback.`,
  () => "Count the entries per agent for the last 24 hours.",
  () => "Collect the deploy timings of the last ten runs.",
];

const SAID = [
  "Done.",
  "On it.",
  "The run is clean.",
  "Two failures left, both in the same function. Looking at the second one now.",
  "I found it: the loop reads one byte past the end when the input stops inside a quoted string.\n\nThe fix is two lines; the test is the fixture itself.",
  "**Root cause:** the cache key ignores the locale, so the first request's language wins for an hour.\n\n- `cache.ts:41` builds the key\n- `render.ts:88` reads it\n- the purge on deploy hides it in staging",
  "Summary of the shard results:\n\n| shard | passed | failed |\n| --- | --- | --- |\n| 1–10 | 1,204 | 0 |\n| 11–20 | 1,198 | 6 |\n| 21–40 | 2,410 | 0 |",
  "The numbers: median 38 ms, p99 412 ms, up from 190 ms last week. The p99 comes from the cold segment loads after each merge.",
  "I need the human's call before I change the rollback path; I've asked.",
  "Merged the helpers' results. Nothing contradicts; one finding needs a second look tomorrow.",
  "```diff\n- if (pos > src.length) return;\n+ if (pos >= src.length) return token(ERROR, start, src.length);\n```\nThat is the whole change.",
  "Reading the logs from last night: three restarts, all at 03:12, all after the backup job. Not our code.",
  "I'm splitting this four ways so the slow suite does not block the rest.",
  "これで完了です。フィクスチャ117と204は両方とも通りました。",
  "Готово: суммы совпадают до цента, кроме двух счетов с ручной корректировкой.",
];

const REQUESTS = [
  "May I rotate the staging deploy token? The old one has the wrong scope.",
  "Must a fixture that ends without a final newline parse cleanly, or report an error token?",
  "The migration needs a 40 minute write freeze on invoices. Which window do you want?",
  "Two of the forty shards fail only on this machine. Rerun them on CI, or accept the flake?",
  "Is it fine to delete the 1.2 GB of old segment files under /var/data/index/old?",
  "The release note claims a 2× speedup; I measured 1.4×. Change the claim or ship as is?",
  "May I push the fix branch to origin? It touches the auth middleware.",
  "Should the board keep the old filters for one more release?",
  "I need read access to the billing replica. Can you grant it, or should I work from the dump?",
  "The flaky test has failed 9 times in 200 runs. Quarantine it?",
  "Which of the three rollback plans in the task directory do you prefer?",
  "May I restart the ingest workers now? Lag is 41 minutes and rising.",
];

const HUMAN_SAYS = [
  "Go on.",
  "What is the status?",
  "Also check fixture 204.",
  "Good. Ship it.",
  "No, keep the old behaviour behind the flag until Monday.",
  "Can you summarise what changed since this morning in five lines?",
  "Stop splitting further; finish what is open.",
  "Look at this first.",
  "That number looks wrong to me. Measure again on a quiet machine.",
  "Please write this up for the team in the task.",
  "Thanks — park it for now.",
  "Same as yesterday, but for the EU cluster.",
];

const ANSWERS = [
  "Yes, go ahead.",
  "No. Wait until after the release.",
  "Use the Tuesday window, 06:00–06:40 UTC.",
  "Rerun on CI.",
  "Yes, delete them.",
  "Change the claim to 1.4×.",
  "Push it, but do not merge.",
  "Keep them one more release.",
  "Work from the dump.",
  "Quarantine it and open a task.",
];

const OUTCOMES = [
  "Merged in a1b2c3d; fixtures 117 and 204 pass.",
  "Done; the numbers are in the task directory.",
  "Abandoned: superseded by a smaller change.",
  "Shipped behind the flag `board_v2`; the flag is on for staff.",
  "Closed without a change: the slowdown was the backup job, not our code. Moved the backup to 04:00.",
  "Rolled back after the canary: error rate 2.1% on EU. The follow-up task has the trace.",
];

const ACTIONS = [
  "Checking the tests first.",
  "Measuring before changing anything.",
  "Reading the code around it.",
  "Asking a helper to take the slow part.",
  "Writing the result down.",
  "Trying the smaller fix first.",
];

// A command with output from one line to thousands of lines.
function commandOf(area: Area) {
  const size = random();
  const lines = size < 0.55 ? 1 : size < 0.85 ? int(2, 40) : size < 0.985 ? int(41, 900) : int(1500, 6000);
  const kinds = [
    () => ({
      command: area.test,
      line: (i: number) => `✓ ${area.noun.replace("the ", "")} case ${i} (${int(1, 90)} ms)`,
      last: `${lines} passing`,
    }),
    () => ({
      command: `rg -n "scanString|tokenize" ${area.file.split("/")[0]}`,
      line: (i: number) => `${area.file}:${i * 7}:  const token = scanString(src, pos${i % 3 ? "" : ", opts"});`,
      last: "",
    }),
    () => ({
      command: "git log --oneline -n 40",
      line: () =>
        `${hex(4).slice(0, 7)} ${pick(["fix", "feat", "chore", "refactor"])}(${pick(["scan", "billing", "board", "deploy"])}): ${pick(ACTIONS).toLowerCase()}`,
      last: "",
    }),
    () => ({
      command: `sed -n '1,${lines}p' ${area.file}`,
      line: (i: number) =>
        `${" ".repeat(i % 6)}${pick(["const", "return", "if (", "}", "export function", "// "])} ${hex(3)}`,
      last: "",
    }),
    () => ({
      command: `node bench/run.js ${area.fixture} --runs ${lines}`,
      line: (i: number) => `run ${i}: ${(30 + random() * 20).toFixed(1)} ms`,
      last: `median ${(38 + random() * 4).toFixed(1)} ms`,
    }),
    () => ({
      command: "docker compose logs api --tail 500",
      line: (i: number) =>
        `api-1  | ${iso(clock() - (lines - i) * 900)} INFO request id=${hex(6)} path=/api/search status=200 ms=${int(3, 400)}`,
      last: "",
    }),
    () => ({
      command: `ls -la ${area.file.split("/").slice(0, -1).join("/") || "."}`,
      line: (i: number) =>
        `-rw-r--r--  1 alex  staff  ${int(100, 90000)} Nov ${int(1, 30)} 1${i % 10}:0${i % 6} file_${i}.${pick(["ts", "py", "rs", "go"])}`,
      last: "",
    }),
    () => ({
      command: `psql "$REPLICA_URL" -c "select status, count(*) from invoices group by 1"`,
      line: () => ` ${pick(["paid", "open", "void", "draft"])} | ${int(1, 99999)}`,
      last: `(${lines} rows)`,
    }),
  ];
  const shape = pick(kinds)();
  const out = Array.from({ length: lines }, (_, i) => (i === lines - 1 && shape.last ? shape.last : shape.line(i + 1)));
  const roll = random();
  const exit = roll < 0.86 ? 0 : roll < 0.95 ? 1 : roll < 0.98 ? 2 : 137;
  const err =
    exit === 0
      ? chance(0.1)
        ? "warning: deprecated option --runs\n"
        : ""
      : `error: ${pick(["unexpected end of input at byte 4113", "connection refused (127.0.0.1:5432)", "assertion failed: left == right", "Killed"])}\n`;
  return {
    command: shape.command,
    stdout: out.join("\n") + "\n",
    stderr: err,
    exit,
    seconds: lines > 500 ? int(30, 900) : int(1, 40),
  };
}

// The text a bash result carries, as src/bash.ts builds it: each stream's tail, then the exit line.
function bashText(id: number, stdout: string, stderr: string, exit: number, dir: string) {
  const section = (name: string, text: string) => {
    if (!text) return [];
    const lines = text.split("\n");
    const shown =
      lines.length > 2000 || text.length > 50 * 1024
        ? lines
            .slice(-2000)
            .join("\n")
            .slice(-50 * 1024)
        : text;
    const note =
      shown !== text
        ? `\n[showing the last ${shown.split("\n").length} of ${lines.length} lines; the full ${name} is in ${join(dir, String(id), name)}]`
        : "";
    return [`${name}:\n${shown}${note}`];
  };
  return {
    text: [...section("stdout", stdout), ...section("stderr", stderr), `Command ${id} exited with code ${exit}.`].join(
      "\n\n",
    ),
    stdout: stdout.slice(-2000),
    stderr: stderr.slice(-2000),
  };
}

type Kind = "long" | "project" | "helper";
type Fate = "fail" | "cut" | "ask" | null;

interface Agent {
  id: string;
  name: string;
  kind: Kind;
  depth: number;
  starter: Agent | null;
  area: Area;
  model: Model;
  manager: SessionManager;
  synced: number;
  stack: Message[];
  stackBytes: number;
  safe: { seq: number; id: string; stack: Message[] } | null;
  context: number;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };
  createdAt: number;
  running: boolean;
  queued: boolean;
  held: boolean;
  setup: boolean;
  runs: number;
  fate: Fate;
  failed: boolean;
  task: number | null;
  children: Agent[];
}

export async function longWorkspace(stateDir: string) {
  const timings: Record<string, number> = {};
  const began = performance.now();
  const work = join(stateDir, "work");
  mkdirSync(work, { recursive: true });
  const END = RealDate.now() - 2 * MIN;
  const START = END - 28 * DAY;
  const CUTOFF = (() => {
    // The human last looked on the last Friday at 18:00 before the end.
    const d = new RealDate(END);
    d.setHours(18, 0, 0, 0);
    while (d.getDay() !== 5 || +d > END) d.setDate(d.getDate() - 1);
    return +d;
  })();

  globalThis.Date = SeedDate as DateConstructor;
  setClock(atDesk(START));
  // The first host: its first agent's first run is a real one, which gives every later agent its system entry.
  const first = scriptedProvider({ Mira: [say("I'll start by reading the scanner and the two failing fixtures.")] });
  const history = await startHost(stateDir, work, first.faux);
  const store: Store = history.store;
  const hostId = history.state().host.id;
  const hostname = history.state().host.hostname;
  await send(history, "Mira", PURPOSES[0]!(AREAS[0]!));
  await until(
    () => history.state().trajectories[0]!.state === "idle" && history.state().trajectories[0]!.last_text,
    "Mira's first reply",
  );
  await until(() => history.sessions().length === 0, "Mira's session to be given back");
  const systemEntry = history
    .entries("Mira")
    .find(({ entry }) => entry.type === "message" && (entry.message as { role: string }).role === "system")!
    .entry as unknown as { message: Record<string, any> };
  const template = systemEntry.message;
  const miraRow = store.trajectory("Mira")!;
  timings.firstHost = performance.now() - began;

  const commandsDir = (a: { id: string }) => join(stateDir, "trajectories", a.id, "commands");
  const tasksRoot = join(stateDir, "tasks");
  const agents: Agent[] = [];
  const byId = new Map<string, Agent>();
  const TARGET = 2500;

  // The events of the history, earliest first.
  const queue: { at: number; n: number; act: () => void }[] = [];
  let order = 0;
  type Event = { at: number; n: number; act: () => void };
  const before = (a: Event, b: Event) => a.at < b.at || (a.at === b.at && a.n < b.n);
  function schedule(at: number, act: () => void) {
    const item = { at, n: order++, act };
    let i = queue.push(item) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (before(queue[parent]!, item)) break;
      [queue[i], queue[parent]] = [queue[parent]!, queue[i]!];
      i = parent;
    }
  }
  function next() {
    const top = queue[0]!;
    const last = queue.pop()!;
    if (queue.length) {
      queue[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < queue.length && before(queue[l]!, queue[m]!)) m = l;
        if (r < queue.length && before(queue[r]!, queue[m]!)) m = r;
        if (m === i) break;
        [queue[i], queue[m]] = [queue[m]!, queue[i]!];
        i = m;
      }
    }
    return top;
  }
  // Delays shrink as the end nears, so the work in flight settles before the present begins.
  const later = (ms: number) => clock() + Math.min(ms, Math.max(SEC, (END - clock()) / 8));
  function drive(gen: Generator<number, void>) {
    const step = () => {
      const { value, done } = gen.next();
      if (!done) schedule(later(value), step);
    };
    step();
  }

  // Entries are appended through the agent's session manager and recorded as the host's sync does.
  function record(a: Agent, id: string) {
    const entry = a.manager.getEntry(id)!;
    const stored = store.addEntry(a.id, a.synced++, entry);
    for (const message of entryMessages(stored.entry)) {
      a.stack.push(message);
      a.stackBytes += JSON.stringify(message).length;
    }
    return entry;
  }
  const markSafe = (a: Agent) => (a.safe = { seq: a.synced - 1, id: a.manager.getLeafId()!, stack: a.stack.slice() });

  function takeDeliveries(a: Agent) {
    for (const d of store.pendingDeliveries(a.id))
      record(a, a.manager.appendCustomMessageEntry(deliverySource(d), deliveryContent(d), true, deliveryDetails(d)));
    markSafe(a);
  }

  function wake(a: Agent, delay = int(1, 6) * SEC) {
    if (a.held || a.running || a.queued || clock() > END) return;
    a.queued = true;
    schedule(clock() + delay, () => {
      a.queued = false;
      if (!a.held && !a.running && store.pendingDeliveries(a.id).some((d) => d.wake)) drive(run(a));
    });
  }

  // A message, with the audience tasks.send gives it.
  function taskAudience(task: number | undefined, actor: Agent | null, broadcast: boolean, quiet: boolean): Audience[] {
    if (task === undefined || !broadcast) return [];
    return store
      .participants(task)
      .filter((p) => p.id !== actor?.id)
      .map((p) => ({ trajectory_id: p.id, reason: "participant", wake: !quiet }));
  }
  function messageAudience(
    actor: Agent | null,
    to: Agent[],
    task: number | undefined,
    broadcast: boolean,
    quiet: boolean,
    request: Agent | "human" | undefined,
    sender: string | null | undefined,
  ) {
    const audience: Audience[] = [];
    if (request && request !== "human") audience.push({ trajectory_id: request.id, reason: "responder", wake: !quiet });
    if (sender) audience.push({ trajectory_id: sender, reason: "to", wake: !quiet });
    for (const t of to) audience.push({ trajectory_id: t.id, reason: "to", wake: !quiet });
    audience.push(...taskAudience(task, actor, broadcast, quiet));
    return audience.filter((a, i) => audience.findIndex((b) => b.trajectory_id === a.trajectory_id) === i);
  }
  function wakeRecipients(actor: Agent | null, recipients: Audience[]) {
    for (const r of recipients) {
      const target = byId.get(r.trajectory_id)!;
      if (actor === null && r.reason !== "participant") target.held = false;
      if (r.wake) wake(target);
    }
  }
  function messageRow(
    actor: Agent | null,
    body: string,
    task: number | undefined,
    request: Agent | "human" | undefined,
    answers: number | undefined,
  ) {
    return {
      send_id: null,
      sender_id: actor?.id ?? null,
      task_id: task ?? null,
      kind: "message" as const,
      body,
      is_request: request !== undefined,
      responder_id: request && request !== "human" ? request.id : null,
      answers: answers ?? null,
    };
  }
  function replyTarget(answers: number | undefined, to: Agent[], task: number | undefined) {
    const answered = answers === undefined ? undefined : store.message(answers);
    return answered && !to.length && task === undefined ? answered : undefined;
  }
  function message(
    actor: Agent | null,
    body: string,
    {
      to = [],
      task,
      broadcast = false,
      quiet = false,
      request,
      answers,
    }: {
      to?: Agent[];
      task?: number;
      broadcast?: boolean;
      quiet?: boolean;
      request?: Agent | "human";
      answers?: number;
    } = {},
  ) {
    const reply = replyTarget(answers, to, task);
    if (reply?.task_id != null) task = reply.task_id;
    const recipients = messageAudience(actor, to, task, broadcast, quiet, request, reply?.sender_id);
    const { id } = store.acceptMessage(messageRow(actor, body, task, request, answers), recipients);
    wakeRecipients(actor, recipients);
    return { id, recipients };
  }

  function notice(task: number, actor: Agent | null, body: string) {
    const audience = store
      .participants(task)
      .filter((p) => p.id !== actor?.id)
      .map((p): Audience => ({ trajectory_id: p.id, reason: "participant", wake: false }));
    store.acceptMessage(
      {
        send_id: null,
        sender_id: actor?.id ?? null,
        task_id: task,
        kind: "notice",
        body,
        is_request: false,
        responder_id: null,
        answers: null,
      },
      audience,
    );
  }

  function fact(a: Agent, body: string, options: { wake?: boolean; command?: number } = {}) {
    store.addFact(a.id, body, options);
    if (options.wake) wake(a);
  }

  // The next name of the host's sequence that is fit and unused, as the host's freeName gives it.
  function freeName() {
    for (let position = store.nextNameIndex(); ; position++) {
      const name = nameAt(position);
      if (name && !store.trajectory(name)) return { name, position };
    }
  }

  // A name an agent picks, made distinct the way an agent retries after the host refuses a taken one.
  const distinct = (name: string) => {
    let candidate = name;
    for (let n = 2; store.trajectory(candidate); n++) candidate = `${name}${n}`;
    return candidate;
  };
  const header = (id: string) => ({ type: "session" as const, version: 3, id, timestamp: iso(clock()), cwd: work });
  function make(
    row: { id: string; name: string },
    kind: Kind,
    starter: Agent | null,
    depth: number,
    area: Area,
    manager: SessionManager,
    synced: number,
    stack: Message[],
  ): Agent {
    const model =
      kind === "long"
        ? pick([MODELS[1]!, MODELS[1]!, MODELS[1]!, MODELS[4]!])
        : chance(0.3)
          ? MODELS[0]!
          : pick([MODELS[1]!, MODELS[1]!, MODELS[2]!, MODELS[3]!, MODELS[4]!]);
    const a: Agent = {
      ...row,
      kind,
      depth,
      starter,
      area,
      model,
      manager,
      synced,
      stack,
      stackBytes: JSON.stringify(stack).length,
      safe: null,
      context: kind === "long" ? int(80_000, 140_000) : int(12_000, 30_000),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      createdAt: clock(),
      running: false,
      queued: false,
      held: !!starter?.held,
      setup: synced > 0,
      runs: 0,
      fate: null,
      failed: false,
      task: null,
      children: [],
    };
    agents.push(a);
    byId.set(a.id, a);
    starter?.children.push(a);
    return a;
  }

  function start(by: Agent | null, body: string, kind: Kind, name?: string) {
    const given = name === undefined ? freeName() : { name, position: null };
    const id = randomUUID();
    store.addTrajectory(
      {
        id,
        name: given.name,
        name_index: given.position,
        started_by: by?.id ?? null,
        cwd: work,
        held: by?.held ? 1 : 0,
      },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
    const a = make(
      { id, name: given.name },
      kind,
      by,
      by ? by.depth + 1 : 0,
      by && chance(0.8) ? by.area : pick(AREAS),
      SessionManager.inMemory(work, { id }, [header(id)]),
      0,
      [],
    );
    message(by, body, { to: [a] });
    return a;
  }

  function fork(by: Agent | null, from: Agent, wanted: string, body: string) {
    const name = distinct(wanted);
    const cut = from.safe!;
    const id = randomUUID();
    store.addTrajectory(
      {
        id,
        name,
        started_by: by?.id ?? null,
        cwd: work,
        held: by?.held ? 1 : 0,
        parent_id: from.id,
        parent_seq: cut.seq,
      },
      { base_seq: cut.seq, messages: cut.stack, origin: "fork", note: `forked from ${from.name} at entry ${cut.id}` },
    );
    const inherited = store.entries(id).map(({ entry }) => entry);
    const a = make(
      { id, name },
      by === null ? "project" : "helper",
      by ?? from,
      (by ?? from).depth + 1,
      from.area,
      SessionManager.inMemory(work, { id }, [header(id), ...inherited]),
      inherited.length,
      cut.stack.slice(),
    );
    store.addFact(
      a.id,
      `You are ${name}, forked from ${from.name} at entry ${cut.id}. The history before this note is ${from.name}'s through that entry; ${from.name} continues independently. Your working directory and its files are shared with ${from.name}, as they are now, not as of that entry.`,
    );
    message(by, body, { to: [a] });
    return a;
  }

  // The first entries of a session: model, effort and the system prompt with the tools, as Pi records them.
  function setup(a: Agent) {
    a.setup = true;
    record(a, a.manager.appendModelChange(a.model.provider, a.model.id));
    record(a, a.manager.appendThinkingLevelChange("medium"));
    const preamble = (template.sections.preamble as string).replaceAll("Mira", a.name).replaceAll(miraRow.id, a.id);
    record(
      a,
      a.manager.appendMessage({
        ...template,
        sections: { ...template.sections, preamble },
        timestamp: clock(),
      } as unknown as Message),
    );
  }

  function usage(a: Agent, output: number) {
    a.context = Math.min(a.model.window * 0.85, a.context + int(200, a.kind === "long" ? 6000 : 2500));
    const cacheRead = Math.round(a.context * (0.8 + random() * 0.15));
    const input = Math.max(0, a.context - cacheRead) + int(100, 2500);
    const cacheWrite = int(300, 5000);
    const [pi, po, pr, pw] = a.model.price;
    const cost = {
      input: (input * pi) / 1e6,
      output: (output * po) / 1e6,
      cacheRead: (cacheRead * pr) / 1e6,
      cacheWrite: (cacheWrite * pw) / 1e6,
      total: 0,
    };
    cost.total = cost.input + cost.output + cost.cacheRead + cost.cacheWrite;
    a.usage = {
      input: a.usage.input + input,
      output: a.usage.output + output,
      cacheRead: a.usage.cacheRead + cacheRead,
      cacheWrite: a.usage.cacheWrite + cacheWrite,
      cost: a.usage.cost + cost.total,
    };
    return { input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite, cost };
  }

  // The inference row the host records before each request, with its readings line.
  function inference(a: Agent) {
    const elapsed = Math.round((clock() - a.createdAt) / 60000);
    const text = [
      `[host] inference ${store.usage(a.id).responses + 1}`,
      `${a.model.provider}/${a.model.id}`,
      `context ${a.context} of ${a.model.window} tokens`,
      `total in ${a.usage.input} (cached ${a.usage.cacheRead}, written ${a.usage.cacheWrite}) out ${a.usage.output}`,
      `$${a.usage.cost.toFixed(4)}`,
      `UTC now ${iso(clock())}`,
      `${elapsed} min elapsed since ${iso(a.createdAt)}`,
      `bash ${int(0, 40)}/500, 0 queued`,
    ].join(" | ");
    return store.addInference({
      trajectory_id: a.id,
      host_id: hostId,
      leaf_entry_id: a.manager.getLeafId(),
      model: `${a.model.provider}/${a.model.id}`,
      effort: "medium",
      stack_version_id: store.latestStackVersion(a.id).id,
      through_seq: a.synced - 1,
      readings: text,
      request_sha256: requestSha256(withReadings(a.stack, text)),
      context_tokens: a.context,
    });
  }

  // An agent keeps its stack in bounds by editing context.json; the host adopts the edit as a new stack version.
  function trim(a: Agent) {
    let from = a.stack.length - 16;
    while (from > 0 && a.stack[from]!.role !== "user") from--;
    if (from <= 1) return;
    const kept = [
      ...a.stack.filter((m) => (m.role as string) === "system").slice(-1),
      {
        role: "user",
        content: [{ type: "text", text: `Summary of my earlier work on ${a.area.noun}: ${pick(SAID)}` }],
        timestamp: clock(),
      } as Message,
      ...a.stack.slice(from),
    ];
    const version = store.addStackVersion({
      trajectory_id: a.id,
      base_seq: a.synced - 1,
      messages: kept,
      origin: "edit",
      note: "found before an inference",
    });
    store.addFact(
      a.id,
      `Adopted the context.json edit found before an inference as stack version ${version}. Events after it stay in the stack; context.json shows the result.`,
    );
    a.stack = kept;
    a.stackBytes = JSON.stringify(kept).length;
    a.context = Math.round(a.context * (a.kind === "long" ? 0.7 : 0.4));
  }

  type Call = { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> };
  const toolCall = (name: string, args: Record<string, unknown>): Call => ({
    type: "toolCall",
    id: `toolu_${randomBytes(12).toString("base64url")}`,
    name,
    arguments: args,
  });
  function assistant(a: Agent, content: unknown[], stopReason: string, extra: Record<string, unknown> = {}) {
    const output = int(40, a.kind === "long" ? 2500 : 900);
    const timestamp = clock();
    return {
      role: "assistant",
      content,
      api: a.model.api,
      provider: a.model.provider,
      model: a.model.id,
      usage: usage(a, output),
      stopReason,
      timestamp,
      durationMs: int(800, 40_000),
      thinkingLevel: "medium",
      ...extra,
    } as unknown as Message;
  }
  const result = (c: Call, text: string, details: unknown, isError = false) =>
    ({
      role: "toolResult",
      toolCallId: c.id,
      toolName: c.name,
      content: [{ type: "text", text }],
      details,
      isError,
      durationMs: int(5, 2000),
      timestamp: clock(),
    }) as unknown as Message;

  // One tool call: the assistant entry that makes it, then what the host records while it runs, then its result.
  function* act(
    a: Agent,
    text: string | null,
    c: Call,
    exec: () => Generator<number, { text: string; details: unknown; isError?: boolean } | null>,
  ): Generator<number, boolean> {
    const thinking =
      a.model === MODELS[1]! && chance(0.3) ? [{ type: "thinking", thinking: `${pick(ACTIONS)} ${pick(SAID)}` }] : [];
    const id = inference(a);
    yield int(2, a.kind === "long" ? 60 : 25) * SEC;
    record(
      a,
      a.manager.appendMessage(assistant(a, [...thinking, ...(text ? [{ type: "text", text }] : []), c], "toolUse")),
    );
    store.setInferenceOutcome(id, "toolUse", null);
    const done = yield* exec();
    if (!done) return false;
    record(a, a.manager.appendMessage(result(c, done.text, done.details, done.isError)));
    markSafe(a);
    return true;
  }

  function* bash(a: Agent, cut = false) {
    const shape = commandOf(a.area);
    const monitor = !cut && chance(0.06);
    const command = monitor ? `${shape.command} > run.log` : shape.command;
    const c = toolCall(monitor ? "monitor" : "bash", {
      command,
      ...(monitor ? { wake: "lines" } : {}),
      ...(chance(0.1) ? { load: int(2, 6) } : {}),
    });
    return yield* act(a, chance(0.5) ? pick(ACTIONS) : null, c, function* () {
      const { id, stdout, stderr } = store.addCommand({
        trajectory_id: a.id,
        host_id: hostId,
        call_id: c.id,
        command,
        background: monitor,
        steer_lines: monitor,
        load: 1,
        expect: chance(0.05) ? "success" : null,
        dir: commandsDir(a),
      });
      mkdirSync(join(commandsDir(a), String(id)), { recursive: true });
      yield int(0, 3) * SEC;
      store.startCommand(id);
      if (cut) return null;
      const shownOut = monitor ? "" : shape.stdout;
      const finish = () => {
        writeFileSync(stdout, shownOut);
        writeFileSync(stderr, shape.stderr);
        store.endCommand(id, shape.exit === 137 ? "cancelled" : "exited", shape.exit === 137 ? null : shape.exit, null);
        return bashText(id, shownOut, shape.stderr, shape.exit, commandsDir(a));
      };
      if (monitor) {
        const pid = int(2000, 90000);
        store.setCommandPgid(id, pid);
        schedule(clock() + shape.seconds * SEC * 4, () => {
          const shown = finish();
          fact(
            a,
            [
              `Process ${pid} exited with code ${shape.exit}.`,
              shown.text.replace(/\n*Command \d+ exited with code \d+\.$/, ""),
            ]
              .filter(Boolean)
              .join("\n\n"),
            { command: id, wake: true },
          );
        });
        return {
          text: `Process ${pid} runs. Its stdout goes to ${stdout} and its stderr to ${stderr}.`,
          details: { command: id, state: "background", exitCode: null, stdout: "", stderr: "" },
        };
      }
      yield shape.seconds * SEC;
      const shown = finish();
      return {
        text: shown.text,
        details: { command: id, state: "exited", exitCode: shape.exit, stdout: shown.stdout, stderr: shown.stderr },
        isError: shape.exit !== 0,
      };
    });
  }

  function* sendTo(
    a: Agent,
    to: Agent[],
    body: string,
    options: { request?: Agent | "human"; quiet?: boolean; task?: number; broadcast?: boolean } = {},
  ) {
    const c = toolCall("send", {
      message: body,
      ...(to.length ? { to: to.map((t) => t.name) } : {}),
      ...(options.request ? { request: options.request === "human" ? "human" : options.request.name } : {}),
      ...(options.quiet ? { quiet: true } : {}),
      ...(options.task ? { task: options.task, broadcast: options.broadcast } : {}),
    });
    return yield* act(a, null, c, function* () {
      const { id, recipients } = message(a, body, { to, ...options });
      if (options.request === "human" && a.fate !== "ask")
        schedule(atDesk(clock() + int(2, 180) * MIN), () => message(null, pick(ANSWERS), { answers: id }));
      const names = recipients.map((r) => `${byId.get(r.trajectory_id)!.name} (${r.wake ? "wakes" : "at next turn"})`);
      const text = `Accepted message ${id} for ${[...names, ...(options.request === "human" ? ["the human"] : [])].join(", ") || "nobody"}.`;
      yield 0;
      return { text, details: { text } };
    });
  }

  // Agents are started at the pace of the history, so the last week has as many new ones as the first.
  const room = () => agents.length < (TARGET * (clock() - START)) / (END - START) + 60;

  function* startHelpers(a: Agent, count: number) {
    for (let i = 0; i < count && room(); i++) {
      const named = chance(0.15)
        ? `${a.name.toLowerCase()}-${pick(["b", "c", "2", "3", "review", "probe", "retry"])}${int(1, 99)}`
        : undefined;
      const body = pick(HELPER_JOBS)(a.area);
      const c = toolCall("start", { message: body, ...(named ? { name: named } : {}) });
      yield* act(a, i === 0 ? "Splitting the work." : null, c, function* () {
        const started = start(a, body, "helper", named ? distinct(named) : undefined);
        if (chance(0.01)) started.fate = "fail";
        yield 0;
        return { text: `Started ${started.name}.`, details: { text: `Started ${started.name}.`, name: started.name } };
      });
    }
  }

  // A script the agent runs that starts a wide fan-out through the HTTP API, recorded as script calls.
  function* fanOut(a: Agent, prefix: string, count: number) {
    const command = `for i in $(seq 1 ${count}); do curl -sS -H "Authorization: Bearer $APPLE_PI_TOKEN" $APPLE_PI_URL/api/ops/start -d "{\\"name\\":\\"${prefix}-$i\\",\\"message\\":\\"Run shard $i of ${count} against the patch; report failures only.\\"}"; done`;
    const c = toolCall("bash", { command });
    return yield* act(a, `Fanning out ${count} shards.`, c, function* () {
      const { id, stdout, stderr } = store.addCommand({
        trajectory_id: a.id,
        host_id: hostId,
        call_id: c.id,
        command,
        background: false,
        steer_lines: false,
        load: 1,
        expect: null,
        dir: commandsDir(a),
      });
      store.startCommand(id);
      const lines: string[] = [];
      for (let i = 1; i <= count; i++) {
        const name = distinct(`${prefix}-${i}`);
        const body = `Run shard ${i} of ${count} against the patch; report failures only.`;
        const call = store.addScriptCall(a.id, "start", { name, message: body }, a.synced - 1);
        const helper = start(a, body, "helper", name);
        store.endScriptCall(call, `Started ${helper.name}.`, false);
        lines.push(`Started ${helper.name}.`);
        yield int(200, 900);
      }
      mkdirSync(join(commandsDir(a), String(id)), { recursive: true });
      writeFileSync(stdout, lines.join("\n") + "\n");
      writeFileSync(stderr, "");
      store.endCommand(id, "exited", 0, null);
      const shown = bashText(id, lines.join("\n") + "\n", "", 0, commandsDir(a));
      return {
        text: shown.text,
        details: { command: id, state: "exited", exitCode: 0, stdout: shown.stdout, stderr: "" },
      };
    });
  }

  let views = 0;
  const VIEW_FIXTURES = [
    "control-room.json",
    "dashboard.json",
    "kanban.json",
    "review-queue.json",
    "workbench.json",
    "intake.json",
  ];
  function writeView(task: { id: number; dir: string }, choice: boolean) {
    const dir = join(task.dir, "instruments");
    mkdirSync(dir, { recursive: true });
    let name: string;
    if (choice) {
      name =
        pick(["design", "rollback-plan", "release-window", "flake-policy", "layout", "naming"]) + `-${task.id}.json`;
      const question = pick(REQUESTS).replace(/\?.*$/, "?");
      const spec = {
        state: { choice: null, note: "" },
        root: "page",
        elements: {
          page: { type: "Stack", props: {}, children: ["intro", "note", "pick"] },
          intro: {
            type: "Text",
            props: { text: `${pick(SAID).split("\n")[0]} The options are measured in the task directory.` },
            children: [],
          },
          note: {
            type: "TextInput",
            props: { label: "A note with your choice", value: { $bindState: "/note" } },
            children: [],
          },
          pick: {
            type: "Choice",
            props: {
              question,
              options: [
                { id: "A", label: pick(["Keep the old path", "Option A", "Ship now"]) },
                { id: "B", label: pick(["Switch now", "Option B", "Wait a week"]) },
                { id: "C", label: "Neither; talk first" },
              ],
              selected: { $bindState: "/choice" },
            },
            children: [],
            on: { select: { action: "choose", params: { option: { $state: "/choice" }, note: { $state: "/note" } } } },
          },
        },
      };
      writeFileSync(join(dir, name), JSON.stringify(spec, null, 2));
    } else {
      name = VIEW_FIXTURES[views % VIEW_FIXTURES.length]!;
      cpSync(join(import.meta.dirname, "fixtures", "views", name), join(dir, name));
      if (name === "workbench.json")
        cpSync(join(import.meta.dirname, "fixtures", "views", "data"), join(dir, "data"), { recursive: true });
    }
    views++;
    const when = new RealDate(clock());
    utimesSync(join(dir, name), when, when);
  }

  // Tasks whose view waits for the human's choice stay open.
  const asking = new Set<number>();
  function* createTask(a: Agent, parent: number | null) {
    const title = chance(0.1)
      ? pick(PURPOSES)(a.area)
      : `${pick(["Fix", "Measure", "Review", "Migrate", "Document", "Decide on"])} ${a.area.noun}${chance(0.4) ? ` for ${pick(["the release", "EU", "staging", "Friday", "the 4.13 branch"])}` : ""}`;
    const body = chance(0.15) ? pick(SAID) : undefined;
    const c = toolCall("create_task", { title, ...(body ? { body } : {}), ...(parent ? { parent } : {}) });
    const created = { id: 0 };
    yield* act(a, null, c, function* () {
      const task = store.addTask({ title, dir: null, parent_id: parent, created_by: a.id }, tasksRoot);
      created.id = task.id;
      mkdirSync(task.dir, { recursive: true });
      writeFileSync(join(task.dir, "task.md"), body ?? "");
      if (views < 25 && chance(0.08)) {
        const choice = asking.size < 12 && chance(0.55);
        if (choice) asking.add(task.id);
        writeView(task, choice);
      }
      yield 0;
      const text = `Created task ${task.id} with directory ${task.dir}.`;
      return { text, details: { text, ...task } };
    });
    if (!created.id) return;
    const task = created.id;
    yield* act(a, null, toolCall("work_on", { task }), function* () {
      const joined = store.joinTask(task, a.id, a.synced - 1, false);
      if (joined?.joined) notice(task, a, `${a.name} joined.`);
      a.task = task;
      yield 0;
      return {
        text: `Joined task ${task}; it is your focus.`,
        details: { text: `Joined task ${task}; it is your focus.` },
      };
    });
  }

  function* setStatus(a: Agent, task: number, wanted: "ready" | "closed") {
    const status = asking.has(task) ? "ready" : wanted;
    if (store.task(task).status === status) return;
    if (status === "closed") a.task = null;
    const outcome = status === "closed" ? pick(OUTCOMES) : undefined;
    yield* act(a, null, toolCall("set_task_status", { task, status, ...(outcome ? { outcome } : {}) }), function* () {
      const transition = store.setTaskStatus(task, status, outcome ?? null, a.id);
      if (transition.notice === undefined) notice(task, a, `Status ${status}.`);
      yield 0;
      const text = `Task ${task} is ${status}.${status === "closed" ? " Requests without disposition: none." : ""}`;
      return { text, details: { text } };
    });
  }

  function* terminal(a: Agent) {
    const id = randomUUID();
    const command = pick([
      "python3 -q\n",
      'psql "$REPLICA_URL"\n',
      "ssh staging-1\n",
      "htop\n",
      "npm run dev\n",
      "redis-cli -h cache-1\n",
    ]);
    yield* act(a, "Opening a terminal for this.", toolCall("terminal", { input: command }), function* () {
      store.addTerminal({ id, host_id: hostId, cwd: work, opened_by: a.name });
      store.addTerminalEvent({ terminal_id: id, actor: a.name, event: "opened", note: `bash in ${work}` });
      yield SEC;
      const text = `Terminal ${id} on host ${hostname}, process ${int(20000, 90000)}, in ${work}; its output is appended to ${join(stateDir, "trajectories", a.id, "terminals", id)}. Control: ${a.name}. Typed ${command.length} bytes.\nCursor: row 2, column 1 of 24x80.\nScreen:\nbash-5.2$ ${command.trim()}`;
      return { text, details: {} };
    });
    const end = clock() + int(2, 300) * MIN;
    if (chance(0.3))
      schedule(clock() + int(1, 20) * MIN, () =>
        store.addTerminalEvent({ terminal_id: id, actor: "human", event: "took control", note: null }),
      );
    if (chance(0.25))
      schedule(clock() + int(21, 40) * MIN, () =>
        store.addTerminalEvent({ terminal_id: id, actor: "human", event: "released control", note: `to ${a.name}` }),
      );
    schedule(Math.min(end, END - MIN), () => {
      const hung = chance(0.6);
      if (hung) store.addTerminalEvent({ terminal_id: id, actor: a.name, event: "hangup", note: null });
      store.endTerminal(id, hung ? `hung up by ${a.name}` : "exited", hung ? 129 : 0);
    });
  }

  function* sql(a: Agent) {
    const query = pick([
      "SELECT name, cost FROM usage ORDER BY cost DESC LIMIT 5",
      "SELECT state, count(*) FROM commands GROUP BY state",
      "SELECT count(*) FROM entries WHERE trajectory_id = ?",
    ]);
    yield* act(a, null, toolCall("introspect", { query }), function* () {
      yield 0;
      const text = `{"columns":["a","b"],"rows":[\n${Array.from({ length: int(1, 5) }, () => JSON.stringify([pick(["Mira", "exited", "Kit"]), int(1, 9999)])).join(",\n")}\n]}`;
      return { text, details: { text } };
    });
  }

  function* link(a: Agent) {
    const target = a.starter ?? a;
    const from = `entry:${a.name}/${a.safe?.id ?? "0"}`;
    const to = chance(0.5)
      ? `file:${join(work, a.area.file)}@sha256:${hex(32)}#L${int(1, 80)}-L${int(81, 160)}`
      : `trajectory:${target.name}`;
    const relation = pick(["supports", "objects", "depends-on", "supersedes"]);
    yield* act(a, null, toolCall("link", { from, relation, to, note: pick(SAID).split("\n")[0] }), function* () {
      const id = store.addLink({
        from: reference(from, (name) => store.requireTrajectory(name)),
        relation,
        to: reference(to, (name) => store.requireTrajectory(name)),
        note: pick(SAID).split("\n")[0]!,
        author_id: a.id,
        source_entry_id: a.safe?.id ?? null,
        script_call_id: null,
      });
      yield 0;
      return { text: `Recorded link:${id}.`, details: { text: `Recorded link:${id}.` } };
    });
  }

  // How many inferences a run takes: a run the human started is long, one a peer's report started is short.
  const stepsOf = (a: Agent, byHuman: boolean) =>
    !byHuman
      ? int(1, 3)
      : a.kind === "long"
        ? a.name === "Mira"
          ? int(20, 32)
          : int(6, 18)
        : a.kind === "project"
          ? int(5, 14)
          : int(4, 10);

  function helperStep(a: Agent, i: number, deep: boolean) {
    if (i !== 0 || a.runs !== 1 || !deep) return undefined;
    if (a.kind !== "helper") return startHelpers(a, a.kind === "long" ? int(3, 8) : int(2, 6));
    if (chance([0, 0.45, 0.3, 0.15, 0.08][a.depth] ?? 0)) return startHelpers(a, int(1, 5));
    return undefined;
  }

  function taskStep(a: Agent) {
    if (a.task === null && chance(a.kind === "helper" ? 0.004 : 0.1)) return createTask(a, a.starter?.task ?? null);
    if (a.task !== null && chance(0.12)) return setStatus(a, a.task, chance(0.2) ? "ready" : "closed");
    return undefined;
  }

  function interactionStep(a: Agent) {
    if (chance(a.kind === "long" ? 0.02 : 0.008)) return terminal(a);
    if (a.kind !== "helper" && chance(0.006)) return sendTo(a, [], pick(REQUESTS), { request: "human" });
    return undefined;
  }

  function forkStep(a: Agent) {
    if (a.depth < 4 && room() && chance(0.008)) {
      const name = `${a.name}-${pick(["b", "fork", "retry", "alt", "2"])}${hex(1)}`;
      const at = a.safe!.id;
      return act(
        a,
        "Forking myself to try the other approach.",
        toolCall("fork", {
          name,
          from: a.name,
          entry: at,
          message: "Try the other approach from here and report back.",
        }),
        function* () {
          const forked = fork(a, a, name, "Try the other approach from here and report back.");
          yield 0;
          const text = `Forked ${forked.name} from ${a.name} at entry ${at}.`;
          return { text, details: { text } };
        },
      );
    }
    return undefined;
  }

  function ordinaryStep(a: Agent, roll: number) {
    if (roll < 0.4) return bash(a);
    if (roll < 0.64 && a.starter) return sendTo(a, [a.starter], pick(SAID), { quiet: chance(0.7) });
    if (roll < 0.78 && a.children.length)
      return sendTo(a, [pick(a.children)], pick(HELPER_JOBS)(a.area), { quiet: chance(0.5) });
    if (roll < 0.84 && a.task !== null)
      return sendTo(a, [], pick(SAID), { task: a.task, broadcast: true, quiet: true });
    if (roll < 0.85) return link(a);
    if (roll < 0.87) return sql(a);
    return bash(a);
  }

  function* step(a: Agent, i: number) {
    const roll = random();
    const deep = a.depth < 5 && room();
    const selected =
      helperStep(a, i, deep) ?? taskStep(a) ?? interactionStep(a) ?? forkStep(a) ?? ordinaryStep(a, roll);
    return yield* selected;
  }

  function* runSteps(a: Agent, steps: number) {
    for (let i = 0; ; i++) {
      takeDeliveries(a);
      if (a.held) break;
      if (a.stackBytes > 20_000) trim(a);
      if (a.fate === "cut" && END - clock() < 25 * MIN) {
        yield* bash(a, true);
        a.running = false;
        return false;
      }
      if (i >= steps || (a.name === "Mira" && a.synced > 4990)) break;
      yield* step(a, i);
    }
    return true;
  }

  function failRun(a: Agent, id: number) {
    const error = pick([
      "529 overloaded_error: Overloaded",
      "400 invalid_request_error: prompt is too long: 213412 tokens > 200000 maximum",
      "fetch failed: ECONNRESET",
    ]);
    record(a, a.manager.appendMessage(assistant(a, [], "error", { errorMessage: error })));
    store.setInferenceOutcome(id, "error", error);
    if (a.starter)
      fact(a.starter, `${a.name}'s inference ${id} failed with this provider error: ${error}`, { wake: true });
    a.failed = true;
    a.fate = null;
    a.running = false;
  }

  function* reportCompletion(a: Agent) {
    if (a.kind === "helper" && a.starter && a.runs === 1) {
      if (a.task !== null && chance(0.95)) {
        a.running = true;
        yield* setStatus(a, a.task, "closed");
        a.running = false;
      }
      for (let i = int(3, 9); i > 1; i--) message(a, pick(SAID), { to: [a.starter], quiet: true });
      message(a, pick(SAID), { to: [a.starter] });
    }
  }

  function* run(a: Agent): Generator<number, void> {
    a.running = true;
    a.runs++;
    if (!a.setup) setup(a);
    const byHuman =
      a.runs === 1 || store.pendingDeliveries(a.id).some((d) => d.kind === "message" && d.sender === null);
    const steps = stepsOf(a, byHuman);
    if (!(yield* runSteps(a, steps))) return;
    if (a.held) {
      a.running = false;
      return;
    }
    // The run ends with words, after a request the human has not answered yet, or with a provider error.
    if (a.fate === "ask") yield* sendTo(a, [], pick(REQUESTS), { request: "human" });
    const id = inference(a);
    yield int(2, 30) * SEC;
    if (a.fate === "fail") {
      failRun(a, id);
      return;
    }
    record(
      a,
      a.manager.appendMessage(
        assistant(a, [{ type: "text", text: a.fate === "ask" ? "Asked the human." : pick(SAID) }], "stop"),
      ),
    );
    store.setInferenceOutcome(id, "stop", null);
    markSafe(a);
    if (a.fate === "ask") a.fate = null;
    a.running = false;
    yield* reportCompletion(a);
    if (store.pendingDeliveries(a.id).some((d) => d.wake)) wake(a);
  }

  // The human's history: agents started at the desk, follow-ups, forks from the interface, answers, Stops and checkpoints.
  setClock(clock() + 3 * MIN);
  const mira = make(
    { id: miraRow.id, name: "Mira" },
    "long",
    null,
    0,
    AREAS[0]!,
    SessionManager.inMemory(work, { id: miraRow.id }, [
      header(miraRow.id),
      ...history.entries("Mira").map(({ entry }) => entry),
    ]),
    history.entries("Mira").length,
    history.entries("Mira").flatMap(({ entry }) => entryMessages(entry)),
  );
  mira.createdAt = Date.parse(miraRow.created_at);
  const human: { at: number; act: () => void }[] = [];
  const longs = [mira];
  function scheduleStarts() {
    for (let i = 0; i < 9; i++)
      human.push({
        at: atDesk(START + int(0, 3 * DAY)),
        act: () => longs.push(start(null, PURPOSES[int(0, 5)]!(AREAS[i % AREAS.length]!), "long")),
      });
    const asks = [27, 20, 13, 9, 6, 3, 2, 1, 5 / 24, 2 / 24, 40 / 1440, 10 / 1440].map(
      (days) => END - days * DAY - 30 * MIN,
    );
    for (let day = 0; day < 28; day++) {
      const base = START + day * DAY;
      const count = isWorkday(base) ? int(3, 7) : chance(0.3) ? 1 : 0;
      for (let i = 0; i < count; i++)
        human.push({
          at: atDesk(base + int(0, DAY)),
          act: () => void start(null, pick(PURPOSES)(pick(AREAS)), "project"),
        });
    }
    for (let i = 0; i < 8; i++)
      human.push({ at: END - int(5, 58) * MIN, act: () => void start(null, pick(PURPOSES)(pick(AREAS)), "project") });
    for (const when of asks)
      human.push({
        at: when,
        act: () => {
          const a = start(null, pick(PURPOSES)(pick(AREAS)), "project");
          a.fate = "ask";
        },
      });
    for (let i = 0; i < 5; i++)
      human.push({
        at: END - int(30, 50) * MIN,
        act: () => {
          const a = start(null, `${pick(PURPOSES)(pick(AREAS))}`, "project");
          a.fate = "cut";
        },
      });
  }
  scheduleStarts();

  // Follow-ups: the long-lived agents every working day (Mira most), recent projects through the day, and a busy last hour.
  const refsOf = (a: Agent) =>
    chance(0.2) && a.safe
      ? `\n\nReferences:\n- entry:${a.name}/${a.safe.id}${chance(0.5) ? `\n- file:${join(work, a.area.file)}@sha256:${hex(32)}#L${int(1, 40)}-L${int(41, 90)}` : ""}`
      : "";
  const writeTo = (a: Agent | undefined) =>
    a && !a.failed && message(null, `${pick(HUMAN_SAYS)}${refsOf(a)}`, { to: [a] });
  function scheduleFollowUps() {
    for (let day = 0; day < 28; day++) {
      const base = START + day * DAY;
      if (!isWorkday(base)) continue;
      for (let k = 0; k < 10; k++)
        for (let i = 0; i < (k === 0 ? 6 : int(2, 5)); i++)
          human.push({ at: atDesk(base + int(0, DAY)), act: () => writeTo(longs[k]) });
    }
    for (let t = atDesk(START + 3 * HOUR); t < END; t = atDesk(t + int(20, 120) * MIN))
      human.push({
        at: t,
        act: () =>
          writeTo(pickMaybe(agents.filter((x) => x.kind === "project" && clock() - x.createdAt < 2 * DAY && !x.held))),
      });
    for (let i = 0; i < 40; i++)
      human.push({
        at: END - int(1, 59) * MIN,
        act: () =>
          writeTo(pickMaybe(agents.filter((x) => x.kind !== "helper" && !x.held && x.fate !== "cut").slice(-30))),
      });
  }
  scheduleFollowUps();

  function scheduleHumanActions() {
    // Forks the human makes from an entry in the interface.
    for (let i = 0; i < 15; i++)
      human.push({
        at: atDesk(START + int(1, 27) * DAY),
        act: () => {
          const from = pickMaybe(agents.filter((x) => x.safe && !x.running && x.kind !== "helper"));
          if (from)
            fork(
              null,
              from,
              `${from.name}-${pick(["take2", "alt", "b", "retry"])}${hex(1)}`,
              "Take it from here, but try the smaller fix.",
            );
        },
      });
    // Fan-outs as wide as forty, from long-lived agents.
    for (const [day, prefix, count] of [
      [3, "shard", 40],
      [8, "fx", 24],
      [12, "scan", 32],
      [16, "w", 18],
      [20, "bench", 40],
      [24, "eu", 12],
      [27.97, "probe", 30],
    ] as const)
      human.push({
        at: day > 27 ? END - 40 * MIN : atDesk(START + day * DAY),
        act: () => {
          const a = pickMaybe(longs.filter((x) => !x.held && !x.running)) ?? longs[0]!;
          if (a.running) return;
          a.running = true;
          drive(
            (function* () {
              if (!a.setup) setup(a);
              takeDeliveries(a);
              yield* fanOut(a, prefix, count);
              const id = inference(a);
              yield 5 * SEC;
              record(
                a,
                a.manager.appendMessage(
                  assistant(
                    a,
                    [{ type: "text", text: `${count} shards are running; I'll merge their reports.` }],
                    "stop",
                  ),
                ),
              );
              store.setInferenceOutcome(id, "stop", null);
              markSafe(a);
              a.running = false;
            })(),
          );
        },
      });
    // Three Stops by the human, each of an agent with what it started.
    for (const day of [8, 17, 26])
      human.push({
        at: atDesk(START + day * DAY),
        act: () => {
          const a = pickMaybe(agents.filter((x) => x.kind === "project" && !x.running && x.children.length > 2));
          if (!a) return;
          const lineage = [a];
          for (const x of lineage) lineage.push(...x.children.filter((c) => !c.running));
          store.hold(lineage.map((x) => x.id));
          for (const x of lineage) x.held = true;
          const started = lineage.slice(1).map((x) => x.name);
          const list =
            started.length > 1 ? `${started.slice(0, -1).join(", ")} and ${started.at(-1)}` : (started[0] ?? "");
          store.addFact(
            lineage.map((x) => x.id),
            `The human stopped ${started.length ? `${a.name} and the agents it started directly or indirectly (${list})` : a.name}.`,
          );
        },
      });
  }
  scheduleHumanActions();

  for (const h of human) schedule(h.at, h.act);
  // Checkpoints: written from the top bar about twice a working day.
  const checkpoints: number[] = [];
  for (let day = 0; day < 28; day++)
    if (isWorkday(START + day * DAY))
      for (let i = 0; i < int(2, 5); i++) checkpoints.push(atDesk(START + day * DAY + int(0, DAY)));
  wake(mira, 2 * SEC);

  const simulated = performance.now();
  let events = 0;
  const BATCH = 5000;
  function simulate() {
    while (queue.length) {
      store.transaction(() => {
        for (let i = 0; i < BATCH && queue.length; i++) {
          const event = next();
          if (event.at > END + 10 * MIN) continue;
          setClock(event.at);
          event.act();
          events++;
        }
      });
    }
  }
  simulate();
  timings.simulate = performance.now() - simulated;

  const db = new DatabaseSync(join(stateDir, "workspace.db"));
  function writeCheckpoints() {
    for (const at of checkpoints.filter((t) => t < END)) {
      const d = new RealDate(at);
      const two = (n: number) => String(n).padStart(2, "0");
      const dir = `${stateDir.replace(/\/+[^/]*\/*$/, "")}/checkpoints/${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
      db.prepare(
        "INSERT INTO checkpoints (id, host_id, dir, cwd, revision, dirty, dependencies, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(randomUUID(), hostId, dir, work, hex(20), chance(0.4) ? 1 : 0, "[]", iso(at));
    }
  }
  writeCheckpoints();
  db.close();

  // What the human had read when they left on Friday evening, and what they read in the last hour.
  const seen: Record<string, number> = {};
  const read: Record<string, number> = {};
  function markRead() {
    for (const a of agents) {
      const entries = a.manager.getEntries();
      let last = -1;
      entries.forEach((entry, seq) => Date.parse(entry.timestamp) <= CUTOFF && (last = seq));
      if (last < 0) continue;
      seen[a.id] = last;
      // As the host counts a trajectory's written entries.
      read[a.id] = entries
        .slice(0, last + 1)
        .filter(
          (e) =>
            !(e.type === "custom_message" && e.customType === "human") &&
            e.type !== "model_change" &&
            e.type !== "thinking_level_change" &&
            !(e.type === "message" && (e.message.role as string) === "system"),
        ).length;
    }
  }
  markRead();

  const asked = new Set(store.humanRequests().map((r) => r.sender));
  const fit = agents
    .filter(
      (a) =>
        !a.held &&
        !a.failed &&
        a.fate !== "cut" &&
        a.kind !== "helper" &&
        !asked.has(a.name) &&
        store.pendingDeliveries(a.id).length === 0,
    )
    .reverse();
  setClock(END);
  await history.stop();
  globalThis.Date = RealDate;
  offset = 0;
  const longNames = longs.map((a) => a.name);

  // The present: a second host on the real clock, with agents at work, queued, streaming, asking for private steps,
  // holding terminals, and a pulse of activity at the history's busiest rate.
  const used = new Set<string>(["Mira"]);
  const take = (count: number, from: Agent[]) => {
    const chosen = from.filter((a) => !used.has(a.name)).slice(0, count);
    chosen.forEach((a) => used.add(a.name));
    return chosen.map((a) => a.name);
  };
  const workers = [
    "Mira",
    ...take(
      3,
      fit.filter((a) => a.kind === "long"),
    ),
    ...take(3, fit),
  ];
  const queued = take(3, fit);
  const streamers = take(2, fit);
  const signIns = take(10, fit);
  const consoles = take(2, fit);
  const pulse = take(4, fit);
  const long = (n: number) => Array.from({ length: n }, () => pick(SAID)).join("\n\n");
  const scripts: Record<string, Step[]> = {};
  const loop = (i: number) =>
    `for i in $(seq 1 100000); do echo "fixture $i: ok (${i} worker)"; sleep ${1 + (i % 3)}; done`;
  workers.forEach(
    (name, i) =>
      (scripts[name] = [call("bash", { command: loop(i), load: 1 + (i % 3) }), say("Finished the long run.")]),
  );
  queued.forEach((name) => (scripts[name] = [call("bash", { command: "sleep 3600", load: 2 }), say("Done waiting.")]));
  streamers.forEach((name) => (scripts[name] = [say(long(8))]));
  signIns.forEach(
    (name, i) =>
      (scripts[name] = [
        call("terminal", {
          input: `echo '${pick(["vault login", "deploy-cli login --host staging", "gh auth login", "aws sso login --profile prod"])}'; read -r -s -p 'token: ' t; echo; echo signed in\n`,
        }),
        (messages) => {
          const terminal = /Terminal (\S+) on host/.exec(
            textOf(messages.filter((m) => m.role === "toolResult").at(-1)),
          )![1];
          return fauxAssistantMessage(
            fauxToolCall("send", {
              request: "human",
              message: `${pick(["Sign in", "Enter the token", "Approve the login"])} at the prompt in terminal ${terminal}${i % 3 === 0 ? `; the ${pick(["staging", "prod-eu", "billing"])} account, not the personal one` : ""}.`,
            }),
            { stopReason: "toolUse" },
          );
        },
        say("I asked you to sign in in the terminal."),
      ]),
  );
  consoles.forEach(
    (name, i) =>
      (scripts[name] = [
        call("terminal", { input: i ? "python3 -q\n" : "while true; do date; sleep 5; done\n" }),
        say("The terminal is open."),
      ]),
  );
  pulse.forEach((name) => (scripts[name] = []));

  const provider = scriptedProvider(scripts, { tokensPerSecond: 60, tokenSize: { min: 2, max: 4 } });
  const presentStart = performance.now();
  const host = await startHost(stateDir, work, provider.faux);
  timings.secondHost = performance.now() - presentStart;
  const live = performance.now();
  const ask = (name: string, text: string) => send(host, name, text);
  for (const name of [...signIns, ...consoles]) await ask(name, "Open a terminal for the login.");
  await until(
    () =>
      host.state().requests.filter((r) => r.sender !== null && signIns.includes(r.sender)).length === signIns.length,
    "the sign-in requests",
    120_000,
  );
  for (const name of workers) await ask(name, "Go on with the long run.");
  await until(
    () => workers.every((name) => host.state().commands.some((c) => c.trajectory === name && c.state === "running")),
    "the workers' commands",
    120_000,
  );
  host.setBashBudget(host.state().bash.reserved);
  for (const name of queued) await ask(name, "Run it when there is room.");
  await until(
    () => queued.every((name) => host.state().commands.some((c) => c.trajectory === name && c.state === "queued")),
    "the queued commands",
    60_000,
  );
  for (const name of streamers) await ask(name, "Write it all down.");
  // Streamers keep writing: each time one settles it is asked to go on.
  const keepStreaming = setInterval(() => {
    for (const name of streamers) {
      const t = host.state().trajectories.find((x) => x.name === name)!;
      if (t.state === "idle" && t.pending === 0) {
        scripts[name]!.push(say(long(8)));
        void ask(name, "Go on.").catch(() => {});
      }
    }
  }, 2000);
  // One event every few seconds: a peer writes to an agent that answers, and now and then an agent starts a helper.
  let beat = 0;
  const pulseTimer = setInterval(() => {
    if (!pulse.length) return;
    const from = pulse[beat % pulse.length]!;
    const to = pulse[(beat + 1) % pulse.length]!;
    beat++;
    if (beat % 40 === 0) {
      const { name } = (() => {
        for (let position = host.store.nextNameIndex(); ; position++) {
          const name = nameAt(position);
          if (name && !host.store.trajectory(name)) return { name };
        }
      })();
      scripts[name] = [say(pick(SAID))];
      void host.call(from, "start", { message: pick(HELPER_JOBS)(pick(AREAS)) }).catch(() => {});
      return;
    }
    scripts[to]!.push(say(pick(SAID)));
    void host.call(from, "send", { to: [to], message: pick(SAID) }).catch(() => {});
  }, 3000);
  timings.present = performance.now() - live;
  timings.total = performance.now() - began;

  const storage = {
    "apple-pi-seen": JSON.stringify(seen),
    "apple-pi-read": JSON.stringify(read),
    "apple-pi-visit": iso(CUTOFF),
    "apple-pi-pins": JSON.stringify(["Mira", longNames[1]]),
  };
  const stopLive = () => {
    clearInterval(pulseTimer);
    clearInterval(keepStreaming);
  };
  return {
    host,
    stateDir,
    work,
    seen,
    storage,
    timings,
    events,
    stopLive,
    names: { workers, queued, streamers, signIns, consoles, pulse, longs: longNames },
  };
}

if (import.meta.main) {
  const given = process.argv[2];
  const stateDir = given ?? tempDir("apple-pi-long-state-");
  if (given) {
    mkdirSync(given, { recursive: true });
    if (readdirSync(given).length)
      throw new Error(`${given} is not empty; the long workspace needs an empty state directory.`);
  }
  const m = await longWorkspace(stateDir);
  const server = await serve(m.host, Number(process.env.PORT ?? 0), () => void shutdown());
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    m.stopLive();
    await m.host.stop();
    await server.close();
    process.exit(0);
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stdin.on("data", (chunk) => {
    for (const _ of String(chunk).matchAll(/\n/g)) console.log(server.launch());
  });
  const seconds = Object.entries(m.timings).map(([phase, ms]) => `${phase} ${(ms / 1000).toFixed(0)} s`);
  console.log(`Apple Pi long workspace host, state ${stateDir}, seeded: ${seconds.join(", ")}`);
  console.log(server.launch());
}
