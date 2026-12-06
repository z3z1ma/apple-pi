// A seeded session on the real host with the scripted provider, for looking at the web view without a model:
// every trajectory state at once, with some of it live for several minutes. `npm run demo` prints the URL;
// each newline on stdin prints a fresh one, since a launch code works once. "ready" means everything is on screen.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxToolCall, type JsonObject, type Message } from "@earendil-works/pi-ai";
import { serve } from "../src/server.ts";
import { contextPath, say, scriptedProvider, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const stateDir = tempDir("apple-pi-demo-state-");
const work = tempDir("apple-pi-demo-work-");
const taskDir = join(stateDir, "tasks", "1");
const example = join(import.meta.dirname, "..", "src", "instruments", "example.json");

writeFileSync(
  join(work, "setup-task.sh"),
  [
    `mkdir -p ${taskDir}/instruments && cp ${example} ${taskDir}/instruments/design.json`,
    `printf '<main>one column</main>' > ${taskDir}/a.html`,
    `printf '<main>two columns</main>' > ${taskDir}/b.html`,
    `printf 'width 320: A fits\\nwidth 320: B overflows\\nwidth 1280: both fit\\n' > ${taskDir}/widths.txt`,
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
writeFileSync(join(work, "fixtures-204.sh"), `for i in $(seq 1 600); do echo "204.txt pass $i/600: scanned $((i * 37)) bytes, no error token"; sleep 1; done`);

const long = [
  [
    "The tokenizer treats a newline as the last way to end a string. When a file ends inside a quoted string and has no final newline, scanString keeps reading past the end of the buffer, which is why both fixtures fail at exactly their last byte.",
    "I changed scanString to close the string at the end of input and to emit an error token there instead of reading on. The fix is four lines and touches nothing else in the scanner.",
    "Before I call it done I want the whole suite again, not only 117. Fixture 204 has the same shape but a different encoding, and the byte offsets in its error report were off by one in the last run, which makes me suspect the column counter as well.",
    "If the column counter is wrong too, the error token will point one byte past the quote, and every editor that jumps to our error position will land on the wrong character. That is worth a separate fix with its own fixture rather than folding it into this one.",
  ],
  [
    "Kit is running 204 against the patch now, so I will not touch the scanner until that finishes. Meanwhile I am reading how the error token travels to the reporter, because the reporter assumes every token has a terminating character.",
    "It does: the reporter slices the source from the token start to the token end plus one. At end of input that slice is one byte longer than the buffer, which is harmless in JavaScript but would be a crash in the Rust port.",
    "So the change I propose has two parts. The scanner closes an unterminated string at end of input with an error token, and the reporter clamps its slice to the buffer. Neither part changes what a well-formed file produces.",
    "I still need your answer on the open question: should a file that ends without a final newline parse cleanly, or report an error token? The patch reports a token today, and that is the more conservative choice.",
  ],
].map((paragraphs) => paragraphs.join("\n\n"));

let lowered: () => void = () => {};
const budgetFull = new Promise<void>((resolve) => (lowered = resolve));
const lastResult = (messages: Message[]) => textOf(messages.filter((message) => message.role === "toolResult").at(-1));
const act = (text: string, tool: string, args: JsonObject | ((messages: Message[]) => JsonObject)): Step => (messages) =>
  fauxAssistantMessage([fauxText(text), fauxToolCall(tool, typeof args === "function" ? args(messages) : args)]);
const spare = () => [say("Noted. I will take that into account at my next step."), say("Understood.")];
let terminal = "";

const scripts: Record<string, Step[]> = {
  Mira: [
    act("I'll set up the board layout decision first, so Sol can work on it while I look at the parser.", "create_task", { goal: "Choose a board layout" }),
    act("Taking the task as my focus.", "work_on", { task: 1 }),
    act("Writing the two options and the width measurements into the task directory.", "bash", { command: "sh setup-task.sh" }),
    act("Now the fixture suite. It should pass.", "bash", { command: "sh fixtures.sh", expect: "success", load: 1 }),
    act("Both fixtures end inside a quoted string with no final newline. Sol can build the board preview meanwhile.", "start", {
      name: "Sol",
      message: "Build the board preview for task 1 and wait for build/ready.marker before running the e2e check.",
    }),
    act("One question only the human can settle.", "send", {
      request: "human",
      message: "Must a fixture that ends without a final newline parse cleanly, or report an error token?",
    }),
    act("The full fixture output is noise from here on; I'll keep a one-line summary in my stack.", "bash", (messages) => ({ command: `node trim.cjs ${contextPath(messages)}` })),
    say(long[0]),
  ],
  Kit: [act("Checking Mira's patch against 204 too. 117 alone proves little.", "bash", { command: "sh fixtures-204.sh", load: 2 }), say("204 passes with the patch."), ...spare()],
  Sol: [
    act("Building the board. I wake when the marker appears.", "bash", {
      command: "until [ -f build/ready.marker ]; do sleep 2; done; echo 'build/ready.marker appeared'",
      background: true,
      steer_lines: true,
      load: 0.5,
    }),
    async () => {
      await budgetFull;
      return fauxAssistantMessage([fauxText("Starting the e2e check of the board."), fauxToolCall("bash", { command: "sleep 600; echo e2e done", load: 4 })]);
    },
    say("The e2e check finished."),
    ...spare(),
  ] as Step[],
  Ada: [
    act("Opening a shared terminal for the deploy CLI.", "bash", {
      terminal: "new",
      command: "echo 'deploy-cli login --host staging'; read -r -s -p 'deploy token: ' token; echo; echo signed in\n",
      wait: 0.5,
    }),
    act("The CLI wants a token. That step is yours, not mine.", "bash", (messages) => {
      terminal = /Terminal (\S+) on host/.exec(lastResult(messages))![1];
      return { terminal, command: "", private_step: "Sign in to the deploy CLI: enter the staging token at the 'deploy token:' prompt." };
    }),
    say("I asked you for a private step in the terminal. I will continue once you share that it worked."),
    ...spare(),
  ],
};

const { faux } = scriptedProvider(scripts, { tokensPerSecond: 3, tokenSize: { min: 1, max: 1 } });
const host = await startHost(stateDir, work, faux);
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

await host.send("Mira", "The parser fails on fixtures 117 and 204. Find out why, and get a reviewer on it.");
await host.startTrajectory("Ada", "Open a terminal and sign in to the staging deploy CLI.");

const state = () => host.state();
// Mira keeps writing: once her scripted work has started, she always has one more long reply queued, and each
// time her run settles she is asked to go on.
let next = 1;
let seeded = false;
setInterval(() => {
  if (stopping) return;
  if (scripts.Mira.length === 0) {
    seeded = true;
    scripts.Mira.push(say(long[next++ % long.length]));
  }
  const mira = state().trajectories.find((t) => t.name === "Mira")!;
  if (seeded && mira.state === "idle" && mira.pending === 0) void host.send("Mira", "Go on.");
}, 1000);

const failed = await until(
  () => host.entries("Mira").find(({ entry }) => entry.type === "message" && (entry.message as any).role === "toolResult" && (entry.message as any).isError),
  "Mira's failed fixture run",
  120_000,
);
await host.fork("Kit", "Mira", failed.entry.id, "Review Mira's scan fix and check it against fixture 204 as well.");

await until(() => {
  const { commands, terminals } = state();
  return (
    seeded &&
    commands.some((c) => c.trajectory === "Kit" && c.state === "running") &&
    commands.some((c) => c.trajectory === "Sol" && c.background) &&
    terminals.some((t) => t.private_requested)
  );
}, "the running work", 300_000);
host.setBashBudget(state().bash.reserved);
lowered();
await until(() => state().commands.some((c) => c.trajectory === "Sol" && c.state === "queued"), "Sol's queued command", 120_000);
console.log("ready");
