import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type JsonObject, type Message } from "@earendil-works/pi-ai";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import { alive, call, descendants, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const pty = (args: (messages: Message[]) => JsonObject) => call("bash", args);
const results = (messages: Message[]) => messages.filter((message) => message.role === "toolResult");
const last = (messages: Message[]) => textOf(results(messages).at(-1));
const idOf = (text: string) => /Terminal (\S+) on host/.exec(text)![1];
const foregroundOf = (text: string) => Number(/Pass foreground: (\d+)/.exec(text)![1]);

test("an agent drives a host-owned PTY through bash; control, staleness, quit, fork and restore never revive it", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let id = "";
  let second = "";
  let shell = 0;
  let python = 0;
  const scripts: Record<string, Step[]> = {
    Mira: [
      pty(() => ({ terminal: "new", command: "mkdir -p sub && cd sub\n", wait: 0.5 })),
      pty((m) => ((id = idOf(last(m))), (shell = foregroundOf(last(m))), { terminal: id, foreground: shell, command: "pwd; PYTHON_BASIC_REPL=1 python3 -q\n", wait: 2 })),
      pty((m) => ((python = foregroundOf(last(m))), { terminal: id, foreground: python, command: "print(6 * 7)\n", wait: 1 })),
      pty(() => ({ terminal: id, foreground: shell, command: "print('injected')\n" })),
      pty(() => ({ terminal: id, foreground: python, command: "import time; time.sleep(60)\n", wait: 0.5 })),
      pty(() => ({ terminal: id, foreground: python, command: "\u0003", wait: 1 })),
      call("workspace_sql", () => ({ query: "SELECT id, cwd, opened_by, controller, state FROM terminals" })),
      say("holding"),
      pty(() => ({ terminal: id, hangup: true, command: "" })),
      pty(() => ({ terminal: id, command: "" })),
      pty(() => ({ terminal: "new", command: "sleep 3117 & cat\n" })),
      say("second open"),
    ],
    Sol: [pty(() => ({ terminal: id, foreground: python, command: "print('sol')\n" })), say("refused")],
    Ada: [pty(() => ({ terminal: second, foreground: 0, command: "echo ada\n" })), say("fork refused")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  let host = await startHost(stateDir, work, faux);
  const mira = (n: number) => requests.Mira?.[n] ?? [];

  try {
    await send(host, "Mira", "Open a terminal.");
    await until(() => requests.Mira?.length === 8, "Mira's PTY session");
    const opened = textOf(results(mira(1))[0]);
    assert.match(opened, /Opened a new bash PTY/);
    assert.match(opened, new RegExp(`opened in ${work}`));
    const [pwd, answer, injected, , interrupt] = [2, 3, 4, 5, 6].map((n) => last(mira(n)));
    assert.match(pwd, /apple-pi-work-\w+\/sub\r?\n/, "the shell keeps its cwd between calls");
    assert.notEqual(python, shell, "python is now the foreground program");
    assert.match(answer, /^42$/m, "output arrives while the program keeps running");
    assert.equal(foregroundOf(answer), python);
    assert.doesNotMatch(answer, /exited/);
    assert.match(injected, /Nothing was sent: .*foreground is process group \d+/);
    assert.equal(results(mira(4)).at(-1)!.isError, true);
    assert.match(interrupt, /KeyboardInterrupt/);
    assert.equal(foregroundOf(interrupt), python, "the interrupt reached python, which keeps running");
    assert.doesNotMatch(interrupt, /injected/, "the refused input never reached python");
    const sql = JSON.parse(last(mira(7)));
    const miraId = host.state().trajectories.find((t) => t.name === "Mira")!.id;
    assert.deepEqual(sql.rows, [[id, work, miraId, miraId, "live"]]);
    assert.equal(host.state().terminals.length, 1, "a query starts nothing");

    await host.call(null, "start", { name: "Sol", message: "Use the terminal." });
    await until(() => requests.Sol?.length === 2, "Sol's attempt");
    assert.match(last(requests.Sol[1]), /controlled by Mira; nothing was sent/);
    await settled(host);

    await send(host, "Mira", "Hang up and open another.");
    await until(() => requests.Mira?.length === 12, "Mira's hangup");
    assert.match(last(mira(9)), /Hung up terminal/);
    assert.match(last(mira(10)), new RegExp(`Terminal ${id} is not live \\(hung up by Mira`));
    second = idOf(last(mira(11)));
    const jobs = await until(() => descendants(/sleep 3117|bash --noprofile/).length === 2 && descendants(/sleep 3117|bash --noprofile/), "the second terminal's shell and job");

    const entry = host.entries("Mira").at(-1)!.entry.id;
    await host.call(null, "fork", { name: "Ada", from: "Mira", entry: entry, message: "Type into the terminal." });
    await until(() => requests.Ada?.length === 2, "Ada's attempt");
    assert.match(last(requests.Ada[1]), /controlled by Mira; nothing was sent/, "a fork inherits no control");
    assert.deepEqual(host.state().terminals.map((t) => t.id), [second], "a fork opens no terminal");
    await settled(host);
    const checkpointDir = tempDir("apple-pi-checkpoint-");
    await host.checkpoint(checkpointDir);
    assert.deepEqual(host.state().terminals.map((t) => t.id), [second]);

    await host.stop();
    assert.ok(jobs.every((pid) => !alive(pid)), "quitting the host killed the terminal's shell and jobs");

    const restarted = scriptedProvider({ Mira: [pty(() => ({ terminal: second, foreground: 0, command: "echo again\n" })), say("stale")] });
    host = await startHost(stateDir, work, restarted.faux);
    assert.deepEqual(host.state().terminals, []);
    await send(host, "Mira", "Use the terminal again.");
    await until(() => restarted.requests.Mira?.length === 2, "Mira's stale attempt");
    assert.match(last(restarted.requests.Mira[1]), new RegExp(`Terminal ${second} belonged to host .* not this host .* no other terminal answers to its ID`));
    await settled(host);
    await host.stop();

    const destState = tempDir("apple-pi-dest-");
    restoreCheckpoint(checkpointDir, destState, tempDir("apple-pi-dest-work-"));
    const restored = scriptedProvider({ Mira: [pty(() => ({ terminal: second, command: "" })), say("gone")] });
    host = await startHost(destState, work, restored.faux);
    assert.deepEqual(host.state().terminals, [], "a restore revives no terminal");
    await send(host, "Mira", "Is the terminal there?");
    await until(() => restored.requests.Mira?.length === 2, "Mira's attempt after restore");
    assert.match(last(restored.requests.Mira[1]), new RegExp(`Terminal ${second} belonged to host`));
    await settled(host);
  } finally {
    await host.stop();
  }
});

test("a live PTY holds its Bash load until it exits, so a Bash launch waits behind it", async () => {
  const { faux, requests } = scriptedProvider({ Mira: [call("bash", () => ({ command: "echo admitted" })), say("ran")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  host.setBashBudget(1);
  try {
    const terminal = await host.terminals.openForHuman("view");
    assert.deepEqual(host.state().bash, { reserved: 1, total: 1, queued: 0 });
    assert.equal(host.state().terminals[0].load, 1, "the terminal states the load it holds");
    assert.equal(host.state().terminals[0].foreground, "bash");
    await send(host, "Mira", "Run it.");
    await until(() => host.state().bash.queued === 1, "the launch to wait behind the terminal");
    assert.equal(requests.Mira.length, 1);
    await host.terminals.humanAction(terminal, "view", "hangup", {});
    await settled(host);
    assert.match(last(requests.Mira[1]), /^stdout:\nadmitted\n/);
    assert.deepEqual(host.state().bash, { reserved: 0, total: 1, queued: 0 });
  } finally {
    await host.stop();
  }
});

test("no trajectory can take the name human, so none can type into a terminal the human controls", async () => {
  let id = "";
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("start", { name: "human", message: "" }),
      call("start", { name: " Human ", message: "" }),
      pty(() => ({ terminal: id, command: "", wait: 0.3 })),
      pty((m) => ({ terminal: id, foreground: foregroundOf(last(m)), command: "echo injected\n" })),
      say("refused"),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    id = await host.terminals.openForHuman("view");
    await send(host, "Mira", "Go.");
    await settled(host);
    assert.match(last(requests.Mira[1]), /The name human is reserved/);
    assert.match(last(requests.Mira[2]), /The name human is reserved/);
    assert.match(last(requests.Mira[4]), /controlled by human; nothing was sent/);
    await assert.rejects(host.call(null, "fork", { name: "HUMAN", from: "Mira", entry: host.entries("Mira").at(-1)!.entry.id, message: "" }), /The name human is reserved/);
    assert.deepEqual(host.state().trajectories.map((t) => t.name), ["Mira"]);
  } finally {
    await host.stop();
  }
});

test("an agent releases a terminal for another to take; a hangup ends every process the terminal started and reports the shell's exit code; a private step ends by resuming capture or by hanging up", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let id = "";
  const { faux, requests } = scriptedProvider({
    Mira: [pty(() => ({ terminal: "new", command: "", wait: 0.3 })), pty((m) => ((id = idOf(last(m))), { terminal: id, release: true, command: "" })), say("released")],
    Sol: [
      pty(() => ({ terminal: id, command: "", wait: 0.3 })),
      pty((m) => ({ terminal: id, foreground: foregroundOf(last(m)), command: `echo sol-typed; (sleep 4243 & echo $! > ${work}/double.pid)\n`, wait: 1 })),
      pty(() => ({ terminal: id, hangup: true, command: "" })),
      say("done"),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  try {
    await send(host, "Mira", "Open and release.");
    await settled(host);
    assert.match(last(requests.Mira[2]), /^Released control of terminal/);
    assert.equal(host.state().terminals[0].controller, null);

    await host.call(null, "start", { name: "Sol", message: "Use it." });
    await settled(host);
    assert.match(last(requests.Sol[2]), /Control: Sol\.[\s\S]*sol-typed/);
    assert.match(last(requests.Sol[3]), /its processes were killed and its shell exited with code \d+\.$/);
    assert.equal(alive(Number(readFileSync(`${work}/double.pid`, "utf8"))), false, "the hangup ended the job that left the shell's process tree");

    const terminal = await host.terminals.openForHuman("view");
    for (const action of ["private", "public", "private", "hangup"]) await host.terminals.humanAction(terminal, "view", action, {});
    assert.deepEqual(host.state().terminals, []);
    const events = ["opened", "private step started", "private step ended", "private step started", "hangup", "ended"];
    assert.deepEqual(rows(stateDir, `SELECT event FROM terminal_events WHERE terminal_id = '${terminal}' ORDER BY id`).flat(), events);
    const record = host.terminals.record(terminal);
    assert.deepEqual(record.events.map((e) => e.event), events, "an ended terminal's control events stay readable");
    assert.equal(record.terminal.state, "hung up by the human");
    assert.equal(typeof record.terminal.exit_code, "number");
  } finally {
    await host.stop();
  }
});

test("only the view in control sizes the PTY; an empty Share is refused; Share gives control back to the agent that asked", async () => {
  const { faux } = scriptedProvider({ Mira: [pty(() => ({ terminal: "new", command: "", private_step: "Sign in." })), say("asked")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const size = () => [host.state().terminals[0].cols, host.state().terminals[0].rows];
  try {
    await send(host, "Mira", "Open a terminal and ask for a private step.");
    await settled(host);
    const id = host.state().terminals[0].id;
    await assert.rejects(host.terminals.humanAction(id, "watcher", "resize", { cols: 134, rows: 31 }), /does not control/);
    assert.deepEqual(size(), [80, 24], "a view without control leaves the PTY's size alone");

    await host.terminals.humanAction(id, "view", "take", {});
    assert.equal(host.state().terminals[0].returns_to?.name, "Mira");
    await assert.rejects(host.terminals.humanAction(id, "watcher", "resize", { cols: 134, rows: 31 }), /does not control/);
    await host.terminals.humanAction(id, "view", "resize", { cols: 100, rows: 30 });
    assert.deepEqual(size(), [100, 30], "the view in control sets the size");

    await assert.rejects(host.terminals.humanAction(id, "view", "share", { text: "  " }), /nothing was sent/);
    assert.equal(host.state().terminals[0].private_requested?.by, "Mira", "the request stays open");
    await host.terminals.humanAction(id, "view", "share", { text: "signed in" });
    assert.deepEqual([host.state().terminals[0].controller, host.state().terminals[0].returns_to], ["Mira", null], "sharing gives control back to the agent that asked");
    assert.deepEqual(host.terminals.record(id).events.slice(-2).map((e) => [e.event, e.note]), [["shared completion evidence", "to Mira"], ["released control", "to Mira"]]);

    await host.terminals.humanAction(id, "view", "take", {});
    await host.terminals.humanAction(id, "view", "release", {});
    assert.equal(host.state().terminals[0].controller, "Mira", "a plain take of control is given back by the human");
  } finally {
    await host.stop();
  }
});

test("a live terminal shows its opener, since when and its foreground command line; a shell that exits by itself leaves the live list at once and its record stays queryable", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    const id = await host.terminals.openForHuman("view");
    const type = (data: string) => host.terminals.humanAction(id, "view", "input", { data });
    await type("perl -e '$|=1; print qq(ready); sleep 30'\r");
    const live = await until(() => host.state().terminals.find((t) => t.command_line === "perl -e $|=1; print qq(ready); sleep 30"), "the foreground command line");
    assert.equal(live.opened_by, "human");
    assert.ok(Date.parse(live.opened_at) <= Date.now());
    assert.equal(host.state().ended.terminals, 0);

    await type("\u0003");
    await type("exit 3\r");
    await until(() => host.state().terminals.length === 0, "the exited shell to leave the live list");
    assert.equal(host.state().ended.terminals, 1);
    const { text } = await host.call(null, "workspace_sql", {
      query: `SELECT coalesce(o.name, 'human'), t.created_at < t.ended_at, t.exit_code, e.note FROM terminals t LEFT JOIN trajectories o ON o.id = t.opened_by
              JOIN terminal_events e ON e.terminal_id = t.id AND e.event = 'ended'`,
    });
    assert.deepEqual(JSON.parse(text).rows, [["human", 1, 3, "exited"]]);
  } finally {
    await host.stop();
  }
});

test("a private step whose terminal the human hangs up without Share wakes the agent that asked with a fact that holds nothing from the private interval", async () => {
  const { faux, requests } = scriptedProvider({ Mira: [pty(() => ({ terminal: "new", command: "", private_step: "Sign in." })), say("asked"), say("noted")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Open a terminal and ask for a private step.");
    await settled(host);
    const id = host.state().terminals[0].id;
    await host.terminals.humanAction(id, "view", "take", {});
    await host.terminals.humanAction(id, "view", "private", {});
    await host.terminals.humanAction(id, "view", "input", { data: "echo PRIVATE-CANARY-77\r" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await host.terminals.humanAction(id, "view", "public", {});
    await host.terminals.humanAction(id, "view", "hangup", {});
    await until(() => requests.Mira.length === 3, "the fact to wake Mira");
    await settled(host);
    assert.equal(textOf(requests.Mira[2].at(-1)), `Host: The private step you asked for in terminal ${id} on host ${host.state().host.hostname} ended with the terminal; nothing was shared.`);
    assert.ok(!JSON.stringify(requests.Mira).includes("PRIVATE-CANARY-77"));
  } finally {
    await host.stop();
  }
});
