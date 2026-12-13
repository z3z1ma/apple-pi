// A seeded session on the real host with the scripted provider, for looking at the web view without a model:
// every trajectory state at once, with some of it live for several minutes. `npm run demo` prints the URL;
// each newline on stdin prints a fresh one, since a launch code works once. "ready" means everything is on screen.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall, type JsonObject, type Message } from "@earendil-works/pi-ai";
import { serve } from "../src/server.ts";
import { contextPath, say, scriptedProvider, send, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const stateDir = tempDir("apple-pi-demo-state-");
const work = tempDir("apple-pi-demo-work-");
const taskDir = join(stateDir, "tasks", "1");
const board = join(import.meta.dirname, "fixtures", "board");
const places = join(import.meta.dirname, "fixtures", "places");
// A view in the agent's own directory, beside its stack: a place of the whole workspace.
const ownView = (file: string) => (messages: Message[]) => ({
  command: `mkdir -p ${dirname(contextPath(messages))}/instruments && cp ${places}/${file} ${dirname(contextPath(messages))}/instruments/`,
});
const design = join(taskDir, "instruments", "design.json");
const designRef = () => `file:${design}@sha256:${createHash("sha256").update(readFileSync(design)).digest("hex")}`;
const widthsRef = () =>
  `file:${taskDir}/widths.txt@sha256:${createHash("sha256")
    .update(readFileSync(join(taskDir, "widths.txt")))
    .digest("hex")}`;

writeFileSync(
  join(work, "setup-task.sh"),
  [
    `mkdir -p ${taskDir}/instruments && cp ${board}/design.json ${design}`,
    `cp ${board}/a.html ${board}/b.html ${board}/widths.txt ${taskDir}/ && cp ${board}/status.json ${taskDir}/instruments/`,
    `mkdir -p ${taskDir}/instruments/data && cp ${board}/notes.md ${taskDir}/instruments/data/`,
    `cp task.md ${taskDir}/task.md`,
    `mkdir -p ${taskDir}/research && cp ${board}/notes.md ${taskDir}/research/interviews.md && cp ${board}/widths.txt ${taskDir}/research/widths-raw.txt`,
    `echo "task files written to ${taskDir}"`,
  ].join("\n"),
);
writeFileSync(
  join(work, "fixtures.sh"),
  [
    `echo "✓ 238 passed"`,
    `echo "✗ 117.txt  unexpected end of input at byte 4113"`,
    `echo "✗ 204.txt  unexpected end of input at byte 912"`,
    `echo "parser: tokenizer reached EOF inside string literal (scan.ts:88)" >&2`,
    `exit 2`,
  ].join("\n"),
);
writeFileSync(
  join(work, "trim.cjs"),
  `const fs = require("fs"); const f = process.argv[2]; const stack = JSON.parse(fs.readFileSync(f, "utf8"));
const out = stack.map((m) => m.role === "toolResult" && JSON.stringify(m.content).includes("238 passed")
  ? { ...m, content: [{ type: "text", text: "Summary: 238 passed; 117 and 204 fail at EOF inside a string literal (scan.ts:88)." }] } : m);
fs.writeFileSync(f, JSON.stringify(out)); console.log("trimmed the fixture output in " + f);`,
);
writeFileSync(
  join(work, "fixtures-204.sh"),
  `for i in $(seq 1 600); do echo "204.txt pass $i/600: scanned $((i * 37)) bytes, no error token"; sleep 1; done`,
);

// The board task's description, as an agent writes it into task.md: long, with an outline, a checklist, a table and code.
const boardTask = `# Choose a board layout

The task board is the first thing the deploy dashboard shows. Today it is a four-column kanban that collapses badly below 600 px: the filters scroll out of view, and cards in the last column are cut off. We need one layout that works from a 480 px dashboard pane up to a 2500 px monitor, without a second implementation for narrow widths.

## Constraints

- The board sits in a **480 px pane** in the deploy dashboard; that is the narrowest width that matters.
- Filters must stay reachable at every width. People filter by agent and by state more than they scroll.
- Cards keep their order across widths, so a screenshot at one width can be compared with another.
- No new configuration: the layout is chosen once, not per user.

## Options

| option | layout | narrow (480 px) | wide (2500 px) | cost |
| --- | --- | --- | --- | --- |
| A | one column, filters pinned on top | all cards readable, filters visible | long single list, lots of space | small |
| B | columns that wrap into rows | wraps into 2 rows of 2 | 4 columns, as now | medium |
| C | columns with horizontal scroll | 1.2 columns visible | 4 columns | small, but hides cards |

Option C is out: it hides cards by default, which is the problem we started with.

## Measurements

Inez measured both A and B in the preview at the widths in \`widths.txt\`. The narrow end is what decides:

\`\`\`text
width  A: cards visible  B: cards visible  B: filters visible
480    12                7                 no
600    12                9                 no
768    12                12                yes
\`\`\`

B loses the filters below 768 px because the wrapped rows push them out of the pane.

## Plan

- [x] Write both options into \`instruments/design.json\`
- [x] Measure A and B at 480, 600, 768, 1024 and 1440 px
- [ ] Ask Ada how the board sits in the deploy dashboard
- [ ] Settle the open question about files without a final newline
- [ ] Choose, and record the choice with the measurements it rests on

## How the board reads its data

The board reads tasks through workspace SQL and redraws when the host changes:

\`\`\`sql
SELECT t.id, t.title, t.status,
  (SELECT group_concat(a.name, ', ') FROM participation p JOIN trajectories a ON a.id = p.trajectory_id
   WHERE p.task_id = t.id AND p.left_at IS NULL) AS facts
FROM tasks t ORDER BY t.id
\`\`\`

## Open questions

1. Does the deploy dashboard ever give the board less than 480 px?
2. Should closed tasks fold to a count on the board, as they do on the Tasks page?
3. Who owns the board once it ships: Sol, or whoever deploys the dashboard?

## Notes

The research folder holds the raw measurements and the interview notes. Option A is the current favourite, but nothing is chosen until Ada answers.
`;
writeFileSync(join(work, "task.md"), boardTask);

const long = [
  [
    "The tokenizer treats a newline as the last way to end a string. When a file ends inside a quoted string and has no final newline, scanString keeps reading past the end of the buffer, which is why both fixtures fail at exactly their last byte.",
    "I changed `scanString` so that at the end of input it:\n\n- closes the string instead of reading on,\n- emits an **error token** at the last byte,\n- touches nothing else in the scanner.\n\n```ts\nif (pos >= src.length) {\n  return token(ERROR, start, src.length);\n}\n```",
    "Before I call it done I want the whole suite again, not only 117. Fixture 204 has the same shape but a different encoding, and the byte offsets in its error report were off by one in the last run, which makes me suspect the column counter as well.",
    "If the column counter is wrong too, the error token will point one byte past the quote, and every editor that jumps to our error position will land on the wrong character. That is worth a separate fix with its own fixture rather than folding it into this one.",
  ],
  [
    "Kit is running 204 against the patch now, so I will not touch the scanner until that finishes. Meanwhile I am reading how the error token travels to the reporter, because the reporter assumes every token has a terminating character.",
    "It does: the reporter slices the source from the token start to the token end plus one. At end of input that slice is one byte longer than the buffer:\n\n| port | slice past the end |\n| --- | --- |\n| JavaScript | harmless, returns a shorter string |\n| Rust | panics |",
    "So the change I propose has two parts. The scanner closes an unterminated string at end of input with an error token, and the reporter clamps its slice to the buffer. Neither part changes what a well-formed file produces.",
    "I still need your answer on the open question: should a file that ends without a final newline parse cleanly, or report an error token? The patch reports a token today, and that is the more conservative choice.",
  ],
].map((paragraphs) => paragraphs.join("\n\n"));

let lowered: () => void = () => {};
const budgetFull = new Promise<void>((resolve) => (lowered = resolve));
const lastResult = (messages: Message[]) => textOf(messages.filter((message) => message.role === "toolResult").at(-1));
const act =
  (text: string, tool: string, args: JsonObject | ((messages: Message[]) => JsonObject)): Step =>
  (messages) =>
    fauxAssistantMessage([fauxText(text), fauxToolCall(tool, typeof args === "function" ? args(messages) : args)]);
const spare = () => [say("Noted. I will take that into account at my next step."), say("Understood.")];
let terminal = "";

const scripts: Record<string, Step[]> = {
  Mira: [
    act(
      "I'll set up the board layout decision first, so Sol can work on it while I look at the parser.",
      "task_create",
      { title: "Choose a board layout" },
    ),
    act("Taking the task as my focus.", "task_join", { task: 1 }),
    act("Writing the two options and the width measurements into the task directory.", "bash", {
      command: "sh setup-task.sh",
    }),
    act("Inez can check A at narrow widths independently.", "spawn", {
      name: "Inez",
      message: "Join task 1 and check option A of design.json at narrow widths.",
    }),
    act("Ada deploys the dashboard that embeds the board; her view matters.", "send", () => ({
      task: 1,
      request: "Ada",
      message: `Which layout works in the deploy dashboard, where the board sits in a 480 px pane? ${designRef()}`,
    })),
    act(
      "A live status board of the task: it reads workspace SQL through the host and redraws when anything changes.",
      "bash",
      {
        command: `cp ${board}/board.html ${taskDir}/instruments/board.html`,
      },
    ),
    act("Now the fixture suite. It should pass.", "bash", { command: "sh fixtures.sh", expect: "success", load: 1 }),
    act(
      "Both fixtures end inside a quoted string with no final newline. Sol can build the board preview meanwhile.",
      "spawn",
      {
        name: "Sol",
        message: "Build the board preview for task 1 and wait for build/ready.marker before running the e2e check.",
      },
    ),
    act("One question only the human can settle.", "elicit", {
      title: "How should the scanner handle end of file?",
      description:
        "The parser fails on fixtures 117 and 204. Both lack a final newline. Choose the intended behavior before we change the scanner.",
      fields: [
        {
          id: "eof",
          kind: "choice",
          label: "A complete fixture without a final newline",
          options: [
            { value: "accept", label: "Parse normally", description: "Treat EOF as a valid end to the last token." },
            { value: "error", label: "Report an error token", description: "Require an explicit final newline." },
          ],
          recommended: "accept",
        },
        {
          id: "checks",
          kind: "multi_choice",
          label: "Include regression checks for",
          options: [
            { value: "empty", label: "Empty input" },
            { value: "quoted", label: "Unterminated quoted string" },
            { value: "encoding", label: "Multiple encodings" },
          ],
          min: 1,
          recommended: ["quoted", "encoding"],
        },
        { id: "notes", kind: "text", label: "Compatibility concerns", required: false },
      ],
    }),
    act(
      "The full fixture output is noise from here on; I'll keep a one-line summary in my stack.",
      "bash",
      (messages) => ({ command: `node trim.cjs ${contextPath(messages)}` }),
    ),
    say(long[0]!),
  ],
  Kit: [
    act("A Python prompt for poking at the scanner by hand.", "terminal", {
      input: "PYTHON_BASIC_REPL=1 python3 -q\n",
    }),
    act("The scanner fix is a task of its own, ready for review.", "task_create", {
      title: "Review the scanner fix against fixture 204",
    }),
    act("Ready for the human's review.", "task_status", (messages) => ({
      task: Number(/Created task (\d+)/.exec(lastResult(messages))![1]!),
      status: "ready",
    })),
    act("A review queue of every ready task, in my own directory.", "bash", ownView("review-queue.json")),
    act("Checking Mira's patch against 204 too. 117 alone proves little.", "bash", {
      command: "sh fixtures-204.sh",
      load: 2,
    }),
    say("**204 passes** with the patch; the column counter is still off by one (`scan.ts:88`)."),
    ...spare(),
  ],
  Sol: [
    act("Joining the layout task.", "task_join", { task: 1 }),
    act("I measured both while building the preview.", "send", () => ({
      task: 1,
      message: `One column keeps the filters reachable at every width, and the e2e run checks the cards the same way at each. I endorse A: ${designRef()}#option=A`,
    })),
    act("Building the board. I wake when the marker appears.", "monitor", {
      wake: "lines",
      command: "until [ -f build/ready.marker ]; do sleep 2; done; echo 'build/ready.marker appeared'",
      load: 0.5,
    }),
    async () => {
      await budgetFull;
      return fauxAssistantMessage([
        fauxText("Starting the e2e check of the board."),
        fauxToolCall("bash", { command: "sleep 600; echo e2e done", load: 4 }),
      ]);
    },
    say("The e2e check finished."),
    ...spare(),
  ] as Step[],
  Inez: [
    act("Joining the layout task.", "task_join", { task: 1 }),
    act("Reading the narrow end of the measurements.", "bash", { command: `sed -n '2p;8,9p' ${taskDir}/widths.txt` }),
    act("Recording my objection against option A with the lines it rests on.", "link", () => ({
      from: `${designRef()}#option=A`,
      relation: "objects",
      to: `${widthsRef()}#L8-L9`,
      note: "At 320 px the filter row wraps to three lines and pushes the first card below the fold, at 596 px. Not a veto: A needs a scroll there.",
    })),
    say("Objection recorded against A, with the measurement."),
    ...spare(),
  ],
  // Every other kind of record entry: a query result, a refused verify, a rejected stack edit, long output and a
  // call stopped while it ran.
  Rex: [
    act("Counting entries per agent.", "introspect", {
      query:
        "SELECT t.name, count(*) AS entries FROM entries e JOIN trajectories t ON t.id = e.trajectory_id GROUP BY t.name",
    }),
    act("Checking the scanner model.", "verify", { engine: { tlc: {} }, path: "scan.tla" }),
    act("Dropping the stale tail of my stack.", "bash", (messages) => ({
      command: `printf '[{"role":' > ${contextPath(messages)}`,
    })),
    act("The whole scan log.", "bash", { command: "seq 1 120 | sed 's/^/scan step /'" }),
    act("Waiting on the slow job.", "bash", { command: "sleep 600" }),
    ...spare(),
  ],
  Ada: [
    act("Opening a shared terminal for the deploy CLI.", "terminal", {
      input: "echo 'deploy-cli login --host staging'; read -r -s -p 'deploy token: ' token; echo; echo signed in\n",
    }),
    act("The CLI wants a token. That step is yours, not mine.", "send", (messages) => {
      terminal = /Terminal (\S+) on host/.exec(lastResult(messages))![1]!;
      return {
        request: "human",
        message: `Take terminal ${terminal} and enter the staging token at the 'deploy token:' prompt, then give it back.`,
      };
    }),
    say("I asked you to sign in to the deploy CLI in the terminal."),
    ...spare(),
  ],
};

const { faux } = scriptedProvider(scripts, {
  tokensPerSecond: process.argv.includes("--capture") ? 12 : 3,
  tokenSize: { min: 1, max: 1 },
});
const host = await startHost(stateDir, work, faux);
// Mira's setup also writes a board of every task into her own directory, beside her stack: a place of the workspace.
const miraViews = join(
  stateDir,
  "trajectories",
  host.state().trajectories.find((t) => t.name === "Mira")!.id,
  "instruments",
);
appendFileSync(join(work, "setup-task.sh"), `\nmkdir -p ${miraViews} && cp ${places}/board.json ${miraViews}/\n`);
const server = await serve(host, Number(process.env.PORT ?? 0), () => void shutdown());

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await host.stop();
  await server.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("data", (chunk) => {
  for (const _ of String(chunk).matchAll(/\n/g)) console.log(server.launch());
});

console.log(`Apple Pi demo host, state ${stateDir}, work ${work}`);
console.log(server.launch());

await send(host, "Mira", "The parser fails on fixtures 117 and 204. Find out why, and get a reviewer on it.");
await host.call(null, "spawn", { name: "Ada", message: "Open a terminal and sign in to the staging deploy CLI." });
await host.call(null, "spawn", { name: "Rex", message: "Survey the workspace records." });
void until(
  () => host.state().commands.some((c) => c.trajectory === "Rex" && c.command === "sleep 600" && c.state === "running"),
  "Rex's slow job",
  120_000,
).then(() => host.stopTrajectory("Rex"));

const state = () => host.state();
// Mira keeps writing: once her scripted work has started, she always has one more long reply queued, and each
// time her run settles she is asked to go on.
let next = 1;
let seeded = false;
setInterval(() => {
  if (stopping) return;
  if (scripts.Mira!.length === 0) {
    seeded = true;
    scripts.Mira!.push(say(long[next++ % long.length]!));
  }
  const mira = state().trajectories.find((t) => t.name === "Mira")!;
  if (seeded && mira.state === "idle" && mira.pending === 0) void send(host, "Mira", "Go on.");
}, 1000);

const failed = await until(
  () =>
    host
      .entries("Mira")
      .find(
        ({ entry }) =>
          entry.type === "message" && (entry.message as any).role === "toolResult" && (entry.message as any).isError,
      ),
  "Mira's failed fixture run",
  120_000,
);
await host.call(null, "fork", {
  name: "Kit",
  from: "Mira",
  entry: failed.entry.id,
  message: "Review Mira's scan fix and check it against fixture 204 as well.",
});
await host.checkpoint(join(tempDir("apple-pi-demo-checkpoint-"), "checkpoint"));

await until(
  () => {
    const { commands, terminals } = state();
    return (
      seeded &&
      commands.some((c) => c.trajectory === "Kit" && c.state === "running") &&
      commands.some((c) => c.trajectory === "Sol" && c.background) &&
      terminals.some((t) => t.opened_by === "Ada")
    );
  },
  "the running work",
  300_000,
);
// The human looks in on Ada's terminal and hands control back, so its control history holds a handoff.
const ada = state().terminals.find((t) => t.opened_by === "Ada")!.id;
await host.terminals.humanAction(ada, "demo", "take", {});
await host.terminals.humanAction(ada, "demo", "release", {});
host.setBashBudget(state().bash.reserved);
lowered();
await until(
  () => state().commands.some((c) => c.trajectory === "Sol" && c.state === "queued"),
  "Sol's queued command",
  120_000,
);
console.log("ready");
