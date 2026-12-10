import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type JsonObject, type Message } from "@earendil-works/pi-ai";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import {
  alive,
  call,
  descendants,
  rows,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
  type Step,
} from "./harness.ts";

const pty = (args: (messages: Message[]) => JsonObject) => call("terminal", args);
const results = (messages: Message[]) => messages.filter((message) => message.role === "toolResult");
const last = (messages: Message[]) => textOf(results(messages).at(-1));
const idOf = (text: string) => /Terminal (\S+) on host/.exec(text)![1]!;
const pidOf = (text: string) => Number(/, process (\d+),/.exec(text)![1]!);
const fileOf = (text: string) => /its output is appended to (\S+)\. Control/.exec(text)![1]!;
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

// Every file under dir that holds needle.
const filesContaining = (dir: string, needle: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile() && readFileSync(path).includes(needle));

// Everything a view with this ID receives on its terminal stream.
function watch(host: Awaited<ReturnType<typeof startHost>>, id: string, view: string) {
  const seen = { text: "" };
  const detach = host.terminals.attach(id, view, (event) => {
    if (event.type === "data") seen.text += event.data;
  });
  return { seen, detach };
}

test("an agent opens a host-owned PTY, types into it and reads its screen; its output is appended to a file in the agent's directory; kill <pid> ends it and its child; stop, fork and restore never revive it", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let id = "";
  let opened = "";
  let second = "";
  const scripts: Record<string, Step[]> = {
    Mira: [
      pty(() => ({ input: "mkdir -p sub && cd sub && PYTHON_BASIC_REPL=1 python3 -q\n" })),
      say("opened"),
      pty(() => ({ id, input: "print(6 * 7, __import__('os').getcwd()[-4:])\n" })),
      say("typed"),
      pty(() => ({ id })),
      say("read"),
      call("bash", () => ({ command: `kill ${pidOf(opened)}` })),
      say("killed"),
      pty(() => ({ id })),
      pty(() => ({ input: "sleep 3117 & cat\n" })),
      say("second open"),
    ],
    Sol: [pty(() => ({ id, input: "print('sol')\n" })), say("refused")],
    Ada: [pty(() => ({ id: second, input: "echo ada\n" })), say("fork refused")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  let host = await startHost(stateDir, work, faux);
  const mira = (n: number) => requests.Mira?.[n] ?? [];

  try {
    await send(host, "Mira", "Open a terminal.");
    await until(() => requests.Mira?.length === 2, "Mira's terminal");
    opened = last(mira(1))!;
    id = idOf(opened);
    const miraId = host.state().trajectories.find((t) => t.name === "Mira")!.id;
    assert.equal(fileOf(opened), join(stateDir, "trajectories", miraId, "terminals", id));
    assert.match(opened, new RegExp(`in ${work}; .*Control: Mira\\.`));
    await until(() => read(fileOf(opened)).includes(">>> "), "python's prompt in the output file");

    await send(host, "Mira", "Type.");
    await until(() => requests.Mira?.length === 4, "Mira's typing");
    await until(() => /^42 \/sub\r?$/m.test(read(fileOf(opened))), "python's answer in the output file");
    await send(host, "Mira", "Read the screen.");
    await until(() => requests.Mira?.length === 6, "Mira's read");
    assert.match(last(mira(5)), /^42 \/sub$/m, "the screen shows the answer; the shell kept its cwd");

    await host.call(null, "start", { name: "Sol", message: "Use the terminal." });
    await until(() => requests.Sol?.length === 2, "Sol's attempt");
    assert.match(last(requests.Sol![1]!), /controlled by Mira; nothing was sent/);
    await settled(host);
    assert.ok(!read(fileOf(opened)).includes("sol"), "the refused input never reached python");

    const [python] = descendants(/[Pp]ython\S* -q/);
    assert.ok(python);
    await send(host, "Mira", "Kill it.");
    await until(() => host.state().terminals.length === 0, "the killed terminal to leave the live list");
    await until(() => !alive(python), "the terminal's child to end");
    assert.deepEqual(
      rows(stateDir, `SELECT note FROM terminal_events WHERE terminal_id = '${id}' AND event = 'ended'`),
      [["killed by signal 15"]],
    );
    await settled(host);

    await send(host, "Mira", "Open another.");
    await until(() => requests.Mira?.length === 11, "Mira's second terminal");
    assert.match(last(mira(9)), new RegExp(`Terminal ${id} is not live \\(killed by signal 15`));
    second = idOf(last(mira(10))!);
    const jobs = await until(
      () => descendants(/sleep 3117|bash --noprofile/).length === 3 && descendants(/sleep 3117|bash --noprofile/),
      "the second terminal's shells and job",
    );

    const entry = host.entries("Mira").at(-1)!.entry.id;
    await host.call(null, "fork", { name: "Ada", from: "Mira", entry: entry, message: "Type into the terminal." });
    await until(() => requests.Ada?.length === 2, "Ada's attempt");
    assert.match(last(requests.Ada![1]!), /controlled by Mira; nothing was sent/, "a fork inherits no control");
    assert.deepEqual(
      host.state().terminals.map((t) => t.id),
      [second],
      "a fork opens no terminal",
    );
    await settled(host);
    const checkpointDir = tempDir("apple-pi-checkpoint-");
    await host.checkpoint(checkpointDir);
    assert.deepEqual(
      host.state().terminals.map((t) => t.id),
      [second],
    );

    await host.stop();
    assert.ok(
      jobs.every((pid) => !alive(pid)),
      "quitting the host killed the terminal's shells and jobs",
    );

    const restarted = scriptedProvider({ Mira: [pty(() => ({ id: second, input: "echo again\n" })), say("stale")] });
    host = await startHost(stateDir, work, restarted.faux);
    assert.deepEqual(host.state().terminals, []);
    await send(host, "Mira", "Use the terminal again.");
    await until(() => restarted.requests.Mira?.length === 2, "Mira's stale attempt");
    assert.match(
      last(restarted.requests.Mira![1]!),
      new RegExp(`Terminal ${second} belonged to host .* not this host .* no other terminal answers to its ID`),
    );
    await settled(host);
    await host.stop();

    const destState = tempDir("apple-pi-dest-");
    restoreCheckpoint(checkpointDir, destState, tempDir("apple-pi-dest-work-"));
    const restored = scriptedProvider({ Mira: [pty(() => ({ id: second })), say("gone")] });
    host = await startHost(destState, work, restored.faux);
    assert.deepEqual(host.state().terminals, [], "a restore revives no terminal");
    await send(host, "Mira", "Is the terminal there?");
    await until(() => restored.requests.Mira?.length === 2, "Mira's attempt after restore");
    assert.match(last(restored.requests.Mira![1]!), new RegExp(`Terminal ${second} belonged to host`));
    await settled(host);
  } finally {
    await host.stop();
  }
});

test("a live PTY holds its Bash load until it exits, so a Bash launch waits behind it", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [call("bash", () => ({ command: "echo admitted" })), say("ran")],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  host.setBashBudget(1);
  try {
    const terminal = await host.terminals.openForHuman("view");
    assert.deepEqual(host.state().bash, { reserved: 1, total: 1, queued: 0 });
    assert.equal(host.state().terminals[0]!.load, 1, "the terminal states the load it holds");
    assert.equal(host.state().terminals[0]!.foreground, "bash");
    await send(host, "Mira", "Run it.");
    await until(() => host.state().bash.queued === 1, "the launch to wait behind the terminal");
    assert.equal(requests.Mira!.length, 1);
    await host.terminals.humanAction(terminal, "view", "hangup", {});
    await settled(host);
    assert.match(last(requests.Mira![1]!), /^stdout:\nadmitted\n/);
    assert.deepEqual(host.state().bash, { reserved: 0, total: 1, queued: 0 });
  } finally {
    await host.stop();
  }
});

test("no trajectory can take the name human, so none can type into a terminal the human holds", async () => {
  let id = "";
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("start", { name: "human", message: "" }),
      call("start", { name: " Human ", message: "" }),
      pty(() => ({ id, input: "echo injected\n" })),
      say("refused"),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    id = await host.terminals.openForHuman("view");
    await send(host, "Mira", "Go.");
    await settled(host);
    assert.match(last(requests.Mira![1]!), /The name human is reserved/);
    assert.match(last(requests.Mira![2]!), /The name human is reserved/);
    assert.match(last(requests.Mira![3]!), new RegExp(`The human holds terminal ${id}; nothing was sent`));
    await assert.rejects(
      host.call(null, "fork", {
        name: "HUMAN",
        from: "Mira",
        entry: host.entries("Mira").at(-1)!.entry.id,
        message: "",
      }),
      /The name human is reserved/,
    );
    assert.deepEqual(
      host.state().trajectories.map((t) => t.name),
      ["Mira"],
    );
  } finally {
    await host.stop();
  }
});

test("while the human holds a terminal, nothing typed or shown reaches the agent, its output file, the record or a checkpoint; after hand-back the agent sees only what follows, and a monitor on the output file wakes it", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const secret = `SECRET-${randomBytes(12).toString("hex")}`;
  const shown = `PUBLIC-${randomBytes(12).toString("hex")}`;
  let id = "";
  let file = "";
  const { faux, requests } = scriptedProvider({
    Mira: [
      pty(() => ({ input: `read -r -p 'token: ' line; echo "you typed: $line"\n` })),
      say("asked"),
      pty(() => ({ id })),
      say("held"),
      pty(() => ({ id, input: `echo ${shown}-$((1 + 1))\n` })),
      call("monitor", () => ({
        wake: "lines",
        command: `until [ -f ${work}/watch ]; do sleep 0.05; done; tail -n +1 -f ${file} | grep --line-buffered -o ${shown}-2`,
      })),
      say("watching"),
      pty(() => ({ id })),
      say("woke"),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  const mira = (n: number) => requests.Mira?.[n] ?? [];
  const human = { detach: () => {} };
  try {
    await send(host, "Mira", "Open a terminal for the token.");
    await until(() => requests.Mira?.length === 2, "Mira's terminal");
    id = idOf(last(mira(1))!);
    file = fileOf(last(mira(1))!);
    await until(() => read(file).includes("token: "), "the prompt in the output file");

    const view = watch(host, id, "view");
    human.detach = view.detach;
    await host.terminals.humanAction(id, "view", "take", {});
    assert.deepEqual([host.state().terminals[0]!.controller, host.state().terminals[0]!.private], ["human", true]);
    await send(host, "Mira", "Look at the terminal.");
    await until(() => requests.Mira?.length === 4, "Mira's refused read");
    assert.match(
      last(mira(3)),
      new RegExp(
        `^The human holds terminal ${id}; nothing was sent, and you see nothing of it until they give it back\\.$`,
      ),
    );
    assert.equal(results(mira(3)).at(-1)!.isError, true);

    await host.terminals.humanAction(id, "view", "input", { data: `${secret}\r` });
    await until(
      () => view.seen.text.includes(`you typed: ${secret}`),
      "the program's echo of the secret in the holding view",
    );
    await host.terminals.humanAction(id, "view", "release", {});
    assert.equal(host.state().terminals[0]!.controller, "Mira", "control goes back to the agent it was taken from");

    await send(host, "Mira", "Go on.");
    await until(() => requests.Mira?.length === 7, "Mira to type and start the monitor");
    await settled(host);
    writeFileSync(join(work, "watch"), "");
    await until(() => requests.Mira?.length === 9, "the monitor's line to wake Mira, who reads the screen");
    assert.match(textOf(mira(7).at(-1)), new RegExp(`^Host: Process \\d+ stdout: ${shown}-2$`));
    const screen = last(mira(8));
    assert.match(screen, new RegExp(`^${shown}-2$`, "m"));
    assert.ok(
      !screen.includes("token:") && !screen.includes("you typed"),
      "the screen after hand-back starts from the hand-back",
    );
    await settled(host);
    const checkpointDir = tempDir("apple-pi-checkpoint-");
    await host.checkpoint(checkpointDir);
    human.detach();
    await host.stop();

    const found = (needle: string) => ({
      "provider requests": JSON.stringify(requests).includes(needle),
      "output file": read(file).includes(needle),
      "state directory (SQLite and WAL, transcripts, contexts)": filesContaining(stateDir, needle).length > 0,
      checkpoint: filesContaining(checkpointDir, needle).length > 0,
    });
    assert.deepEqual(
      found(`${shown}-2`),
      {
        "provider requests": true,
        "output file": true,
        "state directory (SQLite and WAL, transcripts, contexts)": true,
        checkpoint: true,
      },
      "the search finds public output",
    );
    assert.deepEqual(
      found(secret),
      {
        "provider requests": false,
        "output file": false,
        "state directory (SQLite and WAL, transcripts, contexts)": false,
        checkpoint: false,
      },
      "the secret is nowhere",
    );
  } finally {
    human.detach();
    await host.stop();
  }
});

test("only the view in control sizes the PTY; a human takes control from an agent and gives it back", async () => {
  const { faux } = scriptedProvider({ Mira: [pty(() => ({})), say("opened")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const size = () => [host.state().terminals[0]!.cols, host.state().terminals[0]!.rows];
  try {
    await send(host, "Mira", "Open a terminal.");
    await settled(host);
    const id = host.state().terminals[0]!.id;
    await assert.rejects(
      host.terminals.humanAction(id, "watcher", "resize", { cols: 134, rows: 31 }),
      /does not control/,
    );
    assert.deepEqual(size(), [80, 24], "a view without control leaves the PTY's size alone");

    await host.terminals.humanAction(id, "view", "take", {});
    assert.equal(host.state().terminals[0]!.returns_to?.name, "Mira");
    await assert.rejects(
      host.terminals.humanAction(id, "watcher", "resize", { cols: 134, rows: 31 }),
      /does not control/,
    );
    await host.terminals.humanAction(id, "view", "resize", { cols: 100, rows: 30 });
    assert.deepEqual(size(), [100, 30], "the view in control sets the size");
    await host.terminals.humanAction(id, "view", "release", {});
    assert.deepEqual([host.state().terminals[0]!.controller, host.state().terminals[0]!.returns_to], ["Mira", null]);
  } finally {
    await host.stop();
  }
});

test("a live terminal shows its opener, since when and its foreground command line once the human gives it back; a shell that exits by itself leaves the live list at once and its record stays queryable", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    const id = await host.terminals.openForHuman("view");
    const view = watch(host, id, "view");
    const type = (data: string) => host.terminals.humanAction(id, "view", "input", { data });
    await type("perl -e '$|=1; print qq(ready); sleep 30'\r");
    await until(() => view.seen.text.includes("\rready"), "perl's output");
    assert.equal(
      host.state().terminals[0]!.command_line,
      "bash",
      "the command line does not change while the human holds the terminal",
    );
    await host.terminals.humanAction(id, "view", "release", {});
    const live = host.state().terminals[0]!;
    assert.equal(live.command_line, "perl -e $|=1; print qq(ready); sleep 30");
    assert.equal(live.opened_by, "human");
    assert.ok(Date.parse(live.opened_at) <= Date.now());

    await host.terminals.humanAction(id, "view", "take", {});
    await type("\u0003");
    await type("exit 3\r");
    await until(() => host.state().terminals.length === 0, "the exited shell to leave the live list");
    view.detach();
    const { text } = await host.call(null, "introspect", {
      query: `SELECT coalesce(o.name, 'human'), t.created_at < t.ended_at, t.exit_code, e.note FROM terminals t LEFT JOIN trajectories o ON o.id = t.opened_by
              JOIN terminal_events e ON e.terminal_id = t.id AND e.event = 'ended'`,
    });
    assert.deepEqual(JSON.parse(text).rows, [["human", 1, 3, "exited"]]);
    assert.deepEqual(
      host.terminals.record(id).events.map((e) => e.event),
      ["opened", "released control", "took control", "ended"],
      "an ended terminal's control events stay readable",
    );
  } finally {
    await host.stop();
  }
});
