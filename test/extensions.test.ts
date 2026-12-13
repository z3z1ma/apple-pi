import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { readViewSource } from "../src/instruments/files.ts";
import { validateInstrument } from "../src/instruments/validate.ts";
import {
  call,
  contextPath,
  opCall,
  toolCall,
  launchBrowser,
  openTask,
  rows,
  say,
  scriptedProvider,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

const script = (body: string) => `#!/bin/sh\n# Asks for a review of a file\n${body}\n`;

test("the documented first view and local extensions work in a disposable workspace", async () => {
  const tutorial = readFileSync(new URL("../docs/view-workflows.md", import.meta.url), "utf8");
  const view = tutorial.match(/```json\n([\s\S]*?)\n```/)![1]!;
  assert.equal(validateInstrument(view).ok, true);
  const [service, operation] = [...tutorial.matchAll(/```sh runnable\n([\s\S]*?)\n```/g)].map((m) => m[1]!);
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Mira: [say("Noted.")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    const dir = join(stateDir, "trajectories", host.state().trajectories[0]!.id);
    mkdirSync(join(dir, "instruments"));
    writeFileSync(join(dir, "instruments", "first-decision.json"), view);
    const installed = spawnSync("sh", [], {
      input: `${service}\n${operation}`,
      encoding: "utf8",
      env: { ...process.env, HOME_DIR: dir },
    });
    assert.equal(installed.status, 0, installed.stderr);
    await until(
      () => host.state().extensions.some((e) => e.name === "local-hello" && e.state === "exited"),
      "the documented service to exit",
    );
    await until(
      () => (requests.Mira ?? []).some((messages) => /stdout: Local service finished\./.test(textOf(messages.at(-1)))),
      "the service line to wake its owner",
    );
    await until(
      () => host.state().extensions.some((e) => e.name === "local-check" && e.state === "live"),
      "the local operation to be discovered",
    );
    assert.equal((await host.call(null, "local-check", {})).text, "Local check OK.");
    await assert.rejects(host.call(null, "local-check", { unexpected: true }), /Expected an empty JSON object/);
    assert.ok(host.state().extensions.some((e) => e.name === "first-decision.json" && e.state === "live"));
    await settled(host);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("an executable in operations/ is an operation: an agent and the human call it as its owner, each call is recorded with caller, owner and revision, help finds it, and refusals reach its author", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const write = (path: string, body: string) =>
    `mkdir -p "$(dirname ${path})" && printf '%s' '${body.replaceAll("'", "'\\''")}' > ${path} && chmod +x ${path}`;
  const { faux, requests } = scriptedProvider({
    Ada: [call("bash", { command: `${opCall("request-review")} '{"file": "a.ts"}'` }), say("Asked.")],
    Mira: [
      call("bash", (messages) => ({
        command: write(
          join(dirname(contextPath(messages)), "operations", "request-review.sh"),
          script(
            `read -r input; echo "caller=$APPLE_PI_CALLER input=$input"; ${toolCall("link")} '{"from": "human", "relation": "asks", "to": "concept:review"}'`,
          ),
        ),
      })),
      say("Made."),
    ],
  });
  const adaRequests = () => requests.Ada!.map((messages) => textOf(messages.at(-1)));
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "send", { to: ["Mira"], message: "Make it." });
    await host.call(null, "spawn", { name: "Ada", message: "" });
    await settled(host);
    await settled(host);
    const mira = host.state().trajectories.find((t) => t.name === "Mira")!;
    const dir = join(stateDir, "trajectories", mira.id);
    const path = join(dir, "operations", "request-review.sh");
    await until(
      () => rows(stateDir, "SELECT state FROM extension_files")[0]?.[0] === "live",
      "the operation to be found",
    );

    // Ada's program calls it through the HTTP API and gets its stdout.
    await host.call(null, "send", { to: ["Ada"], message: "Ask for a review." });
    await settled(host);
    const result = adaRequests().at(-1)!;
    assert.match(result, /^stdout:\ncaller=Ada input=\{"file":"a.ts"\}\nRecorded link:\d+\./);
    const revision = rows(stateDir, "SELECT revision FROM extension_files")[0]![0];
    const record = () =>
      rows(
        stateDir,
        "SELECT coalesce(t.name, 'human'), o.name, k.call_id, s.arguments, s.is_error, k.exit_code FROM script_calls s JOIN commands k ON k.id = s.command_id JOIN trajectories o ON o.id = k.trajectory_id LEFT JOIN trajectories t ON t.id = s.trajectory_id ORDER BY s.id",
      );
    assert.deepEqual(record(), [["Ada", "Mira", `file:${path}@${revision}`, '{"file":"a.ts"}', 0, 0]]);
    assert.match(rows(stateDir, "SELECT result FROM script_calls WHERE command_id IS NOT NULL")[0]![0], /^caller=Ada/);
    assert.deepEqual(
      rows(stateDir, "SELECT a.name FROM links l JOIN trajectories a ON a.id = l.author_id").flat(),
      ["Mira"],
      "its own calls act as its owner",
    );

    // The human calls it through the ops route.
    const human = await host.call(null, "request-review", {});
    assert.match(human.text, /^caller=human/);
    assert.equal(record()[1]![0], "human");

    // A rewritten file is a new revision in the next call's record; a non-zero exit is the caller's error.
    writeFileSync(path, script("echo broken >&2; exit 3"));
    await until(() => rows(stateDir, "SELECT revision FROM extension_files")[0]![0] !== revision, "the new revision");
    await assert.rejects(host.call("Ada", "request-review", {}), {
      message: "request-review exited with code 3: broken",
    });
    assert.notEqual(record()[2]![2], record()[0]![2]);
    assert.equal(record()[2]![4], 1);

    // The operations list counts them and finds them by a word.
    assert.match(host.madeHelp(""), /^\n1 operation was made by agents/);
    assert.equal(host.madeHelp("a review"), "request-review (by Mira)\n  Asks for a review of a file");
    assert.match(host.madeHelp("deploy"), /^No operation made by agents has deploy/);

    // A clash, a host operation's name and a bad name are refused with a fact to the author.
    for (const name of ["request-review.py", "send", "Bad_Name", "introspect"]) {
      writeFileSync(join(dir, "operations", name), script("echo x"));
      chmodSync(join(dir, "operations", name), 0o755);
    }
    const facts = () =>
      rows(
        stateDir,
        "SELECT m.body FROM messages m JOIN deliveries d ON d.message_id = m.id WHERE m.kind = 'note' AND d.trajectory_id = ? AND m.body LIKE 'The operation %' ORDER BY m.id".replace(
          "?",
          `'${mira.id}'`,
        ),
      ).flat();
    await until(() => facts().length === 4, "four refusals");
    assert.deepEqual(
      facts()
        .map((body) => (body as string).replace(/ at revision sha256:\w+/, ""))
        .sort(),
      [
        `The operation ${join(dir, "operations", "Bad_Name")} is refused: its name Bad_Name is not lower-case letters, digits and hyphens.`,
        `The operation ${join(dir, "operations", "introspect")} is refused: introspect is a host operation.`,
        `The operation ${join(dir, "operations", "request-review.py")} is refused: ${path} has the name request-review.`,
        `The operation ${join(dir, "operations", "send")} is refused: send is a host operation.`,
      ],
    );

    // A held owner's operation is refused.
    await host.stopTrajectory("Mira");
    await assert.rejects(host.call("Ada", "request-review", {}), {
      message: "Mira is stopped, so its operation request-review is refused; nothing ran.",
    });

    // The workspace owns an operation of a task the human created.
    const task = join(work, "task");
    await host.call(null, "task_create", { title: "Unowned", path: task });
    await host.call("Ada", "task_join", { task: 1 });
    mkdirSync(join(task, "operations"));
    writeFileSync(join(task, "operations", "tidy"), script("echo tidy"));
    chmodSync(join(task, "operations", "tidy"), 0o755);
    await until(
      () => rows(stateDir, "SELECT owner, state FROM extensions WHERE name = 'tidy'")[0]?.join() === "workspace,live",
      "the workspace's operation",
    );
    assert.equal((await host.call(null, "tidy", {})).text, "tidy");
  } finally {
    await host.stop();
    await server.close();
  }
});

test("an executable in services/ runs as its owner while the host runs: its lines wake the owner, it survives a deliberate restart, waits for the human after a crash, ends with its file and its owner, and the extensions view lists what agents made", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux, requests } = scriptedProvider({ Mira: Array.from({ length: 6 }, () => say("Noted.")) });
  const woken = () =>
    (requests.Mira ?? []).filter((messages) => /stdout: changed/.test(textOf(messages.at(-1)))).length;
  let host = await startHost(stateDir, work, faux);
  let server = await serve(host, 0, () => {});
  const mira = host.state().trajectories[0]!;
  const dir = join(stateDir, "trajectories", mira.id);
  const path = join(dir, "services", "approvals");
  const running = () => host.state().commands.some((c) => c.command === path && c.state === "running");
  const restart = async () => {
    await host.stop();
    await server.close();
    host = await startHost(stateDir, work, faux);
    server = await serve(host, 0, () => {});
  };
  const approve = () =>
    host.call(null, "link", { from: "human", relation: "approves", to: `concept:${Math.random()}` });
  const watching = join(work, "watching");
  const watches = () => (existsSync(watching) ? readFileSync(watching, "utf8").length : 0);
  try {
    mkdirSync(join(dir, "services"), { recursive: true });
    mkdirSync(join(dir, "operations"));
    mkdirSync(join(dir, "instruments"));
    writeFileSync(
      join(dir, "instruments", "board.json"),
      JSON.stringify({ root: "t", elements: { t: { type: "Text", props: { text: "x" } } } }),
    );
    writeFileSync(join(dir, "operations", "approve"), script("echo ok"));
    chmodSync(join(dir, "operations", "approve"), 0o755);
    const count = JSON.stringify({ query: "SELECT count(*) FROM links WHERE relation = ?", params: ["approves"] });
    const watcher = script(
      `while :; do n=$(${toolCall("introspect")} '${count}' | grep '^\\['); if [ -z "$last" ]; then echo >> ${watching}; elif [ "$n" != "$last" ]; then echo "changed $n"; fi; last=$n; sleep 0.05; done`,
    );
    writeFileSync(path, watcher);
    chmodSync(path, 0o755);
    await until(running, "the service to run");
    assert.deepEqual(rows(stateDir, "SELECT kind, name, owner, state FROM extensions ORDER BY kind"), [
      ["operation", "approve", mira.name, "live"],
      ["service", "approvals", mira.name, "running"],
      ["view", "board.json", mira.name, "live"],
    ]);
    await until(() => watches() === 1, "the service to watch");
    await approve();
    await until(() => woken() === 1, "the idle owner woken by its line");
    await settled(host);

    await restart();
    await until(running, "the service after a deliberate restart");
    await until(() => watches() === 2, "the service to watch after the restart");
    await approve();
    await until(() => woken() === 2, "the owner woken after the restart");
    await settled(host);

    // A crash: the host's stop is never recorded.
    await host.stop();
    await server.close();
    const db = new DatabaseSync(join(stateDir, "workspace.db"));
    db.prepare(
      "UPDATE hosts SET stopped_at = NULL, stop = NULL WHERE id = (SELECT id FROM hosts ORDER BY started_at DESC LIMIT 1)",
    ).run();
    db.close();
    host = await startHost(stateDir, work, faux);
    server = await serve(host, 0, () => {});
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(running(), false, "after a crash it waits");
    assert.deepEqual(
      host
        .state()
        .extensions.filter((e) => e.state === "waiting")
        .map((e) => e.name),
      ["approvals"],
    );
    assert.equal(host.answerServices(true).text, "Started 1 service.");
    await until(running, "the service the human started");

    await host.stopTrajectory(mira.name);
    await until(() => !running(), "Stop ends it");
    assert.equal(rows(stateDir, "SELECT state FROM extensions WHERE kind = 'service'")[0]![0], "stopped");
    await host.call(null, "send", { to: [mira.name], message: "Go on." });
    await until(running, "it runs again once its owner may act");
    await settled(host);
    rmSync(path);
    await until(
      () => !running() && !rows(stateDir, "SELECT 1 FROM extension_files WHERE kind = 'service'").length,
      "removing its file ends it",
    );

    writeFileSync(join(dir, "services", "broken"), script("echo gone >&2; exit 4"));
    chmodSync(join(dir, "services", "broken"), 0o755);
    const failures = () =>
      rows(stateDir, "SELECT body FROM messages WHERE kind = 'note' AND body LIKE 'The service %'").flat();
    await until(() => failures().length === 1, "the failure fact");
    assert.match(
      failures()[0],
      /^The service \S+\/services\/broken at revision sha256:\w+ failed: exited with code 4: gone\. It starts again when the file changes or the host starts\.$/,
    );
    await settled(host);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("a service removed during startup does not report a stale failure", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({ Mira: [say("Noted.")] });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    const owner = host.state().trajectories[0]!;
    const services = join(stateDir, "trajectories", owner.id, "services");
    mkdirSync(services, { recursive: true });
    const path = join(services, "removed");
    // Simulate removal before the exit callback and filesystem reconciliation race.
    writeFileSync(path, script('rm -- "$0"; exit 127'));
    chmodSync(path, 0o755);
    await until(
      () =>
        rows(stateDir, "SELECT command,state FROM commands").some(
          ([command, state]) => command === path && state !== "running" && state !== "queued",
        ),
      "removed service to end",
    );
    await until(() => !host.state().extensions.some((e) => e.name === "removed"), "removed service to disappear");
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT body FROM messages WHERE kind = 'note' AND body LIKE 'The service %/services/removed%failed:%'",
      ),
      [],
    );
  } finally {
    await host.stop();
    await server.close();
  }
});

test("a small composition made only of files: an operation records a request, a view lists open requests and proposes the operation, the composer prints its owner and name, and a service wakes its owner on a verdict", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "factory");
  const { faux, requests } = scriptedProvider({ Mira: [say("Noted.")] });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const owner = host.state().trajectories[0]!.name;
    await host.call(owner, "task_create", { title: "Factory", path: dir });
    await host.call(owner, "task_join", { task: 1 });
    cpSync(join(import.meta.dirname, "fixtures", "factory"), dir, { recursive: true });
    assert.equal(validateInstrument(readFileSync(join(dir, "instruments", "requests.json"), "utf8")).ok, true);
    await until(
      () => host.state().commands.some((c) => c.command.endsWith("services/verdicts") && c.state === "running"),
      "the service",
    );

    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Factory");
    await page.locator(".instruments button", { hasText: "requests" }).click();
    await page.locator(".instrument .canvas button", { hasText: "Request a review of the task" }).click();
    const line = page.locator(".acts .act-line").first();
    await line.waitFor();
    assert.match(await line.innerText(), new RegExp(`^${owner}\\s*request-review`));
    await page.locator("form.composer button.send").click();
    await until(
      () => rows(stateDir, "SELECT count(*) FROM links WHERE relation = 'proposed-by'")[0]![0] === 1,
      "the proposed-by link",
    );
    assert.deepEqual(rows(stateDir, "SELECT from_ref, note FROM links WHERE relation = 'needs-review'"), [
      ["task:1", "asked by human"],
    ]);
    await page.locator(".instrument .canvas", { hasText: "task:1" }).waitFor();

    await host.call(null, "link", { from: "human", relation: "approves", to: "task:1" });
    await until(
      () => (requests[owner] ?? []).some((messages) => /stdout: verdict/.test(textOf(messages.at(-1)))),
      "the owner woken by the verdict",
    );
    await settled(host);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the shared home outlives its author: an agent moves an operation, a service and a view there and is retired; the workspace owns them with an agent's authority and is no agent", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const shared = join(stateDir, "shared");
  const keep = (from: string) =>
    `mkdir -p ${shared} && for f in operations services instruments; do mkdir -p ${shared}/$f && mv ${from}/$f/* ${shared}/$f/; done`;
  let dir = "";
  const { faux, requests } = scriptedProvider({
    Mira: [say("Noted."), call("bash", () => ({ command: keep(dir) })), say("Kept.")],
    Ada: Array.from({ length: 4 }, () => say("Fine.")),
  });
  let host = await startHost(stateDir, work, faux);
  let server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const ticker = join(shared, "services", "ticker");
  const late = join(shared, "services", "late");
  const running = (path: string) => host.state().commands.some((c) => c.command === path && c.state === "running");
  try {
    const mira = host.state().trajectories[0]!;
    dir = join(stateDir, "trajectories", mira.id);
    await host.call(null, "spawn", { name: "Ada", message: "" });
    for (const folder of ["operations", "services", "instruments"]) mkdirSync(join(dir, folder));
    writeFileSync(
      join(dir, "operations", "notify"),
      script(`${toolCall("send")} '{"to": ["Ada"], "wake": true, "message": "hello"}'`),
    );
    writeFileSync(join(dir, "operations", "cull"), script(`${opCall("retire")} '{"names": ["Ada"]}' >&2`));
    writeFileSync(join(dir, "services", "ticker"), script("echo tick; exec sleep 1000"));
    writeFileSync(
      join(dir, "instruments", "board.json"),
      JSON.stringify({ root: "t", elements: { t: { type: "Text", props: { text: "kept board" } } } }),
    );
    for (const name of ["operations/notify", "operations/cull", "services/ticker"]) chmodSync(join(dir, name), 0o755);
    await until(() => (requests[mira.name] ?? []).length === 1, "the agent's own service waking it");
    await settled(host);

    await host.call(null, "send", { to: [mira.name], message: "Keep them." });
    await until(() => running(ticker), "the shared service");
    await settled(host);
    await until(() => !host.state().commands.some((c) => c.trajectory === mira.name), "the agent's service to end");
    await host.call(null, "retire", { names: [mira.name] });
    const listed = () =>
      JSON.stringify(rows(stateDir, "SELECT kind, name, owner, state FROM extensions ORDER BY name"));
    const expected = JSON.stringify([
      ["view", "board.json", "workspace", "live"],
      ["operation", "cull", "workspace", "live"],
      ["operation", "notify", "workspace", "live"],
      ["service", "ticker", "workspace", "running"],
    ]);
    await until(() => listed() === expected, "the workspace's files");

    // Its calls act as the workspace, with an agent's authority; its service's lines wake nobody.
    await host.call(null, "notify", {});
    assert.deepEqual(
      rows(stateDir, "SELECT t.name, s.name FROM script_calls s JOIN trajectories t ON t.id = s.trajectory_id"),
      [["workspace", "send"]],
    );
    assert.deepEqual(
      rows(stateDir, "SELECT s.name FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE m.body = 'hello'"),
      [["workspace"]],
    );
    await assert.rejects(host.call(null, "cull", {}), /you did not start Ada; nothing was retired/);
    assert.equal(
      rows(stateDir, "SELECT count(*) FROM messages WHERE kind = 'watcher' AND sender_id = 'workspace'")[0]![0],
      0,
    );
    const board = join(shared, "instruments", "board.json");
    assert.deepEqual(
      await readViewSource(host, { path: board, source: { run: "echo '[1]'" } }, new AbortController().signal),
      { value: [1] },
    );
    assert.equal(
      rows(stateDir, `SELECT trajectory_id FROM commands WHERE call_id LIKE 'view:${board}#%'`)[0]![0],
      "workspace",
    );

    // A view of a task the human created runs its command as the workspace.
    const task = join(work, "task");
    await host.call(null, "task_create", { title: "Human's", path: task });
    mkdirSync(join(task, "instruments"));
    writeFileSync(
      join(task, "instruments", "v.json"),
      JSON.stringify({ root: "t", elements: { t: { type: "Text", props: { text: "x" } } } }),
    );
    assert.deepEqual(
      await readViewSource(
        host,
        { path: join(task, "instruments", "v.json"), task: 1, source: { run: "echo '[2]'" } },
        new AbortController().signal,
      ),
      { value: [2] },
    );

    // The workspace is no agent: it is in no list and cannot be written to, forked, retired or named.
    assert.equal(
      host.state().trajectories.some((t) => t.id === "workspace"),
      false,
    );
    await assert.rejects(
      host.call(null, "send", { to: ["workspace"], message: "hi" }),
      /No trajectory named workspace/,
    );
    await assert.rejects(
      host.call(null, "fork", { name: "Copy", from: "workspace", entry: "x", message: "" }),
      /No trajectory named workspace/,
    );
    await assert.rejects(host.call(null, "retire", { names: ["workspace"] }), /No trajectory named workspace/);
    await assert.rejects(host.call(null, "spawn", { name: "Workspace", message: "" }), /reserved for the workspace/);

    // The ignore file keeps only the shared home and is written once.
    assert.equal(readFileSync(join(stateDir, ".gitignore"), "utf8"), "/*\n!/.gitignore\n!/shared/\n");
    writeFileSync(join(stateDir, ".gitignore"), "mine\n");

    // After a deliberate restart a revision that ran here starts by itself; one that never ran waits for the human.
    await host.stop();
    await server.close();
    writeFileSync(late, script("exec sleep 1000"));
    chmodSync(late, 0o755);
    host = await startHost(stateDir, work, faux);
    server = await serve(host, 0, () => {});
    assert.equal(readFileSync(join(stateDir, ".gitignore"), "utf8"), "mine\n");
    await until(() => running(ticker), "the service that ran before");
    assert.equal(running(late), false);
    assert.deepEqual(
      host
        .state()
        .extensions.filter((e) => e.state === "waiting")
        .map((e) => e.name),
      ["late"],
    );
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator(".needs button.need[data-kind='Start']").click();
    await page.locator("button.send", { hasText: "Start" }).click();
    await until(() => running(late), "the service the human started");

    // The shared view is a place with no owner mark; the machine lists the shared services as the workspace's, and the
    // human's cancel leaves one waiting for the human.
    await page.keyboard.press("Escape");
    await page.locator("dialog.sheet").waitFor({ state: "hidden" });
    await page.locator("nav.places a.place", { hasText: "board" }).click();
    await page.waitForURL(`${server.url}view/workspace/board`);
    await page.locator(".instrument", { hasText: "kept board" }).waitFor();
    assert.equal(await page.locator(".place-owner").count(), 0);
    const group = page.locator(".machine .owner", { hasText: "workspace" });
    await group.locator(".proc.command", { hasText: late }).waitFor();
    await group
      .locator(".proc.command", { hasText: late })
      .getByRole("button", { name: /Cancel/ })
      .click();
    await until(
      () => !running(late) && host.state().extensions.some((e) => e.name === "late" && e.state === "waiting"),
      "the cancelled service to wait",
    );
    assert.equal(
      await page.locator(".rail", { hasText: /\bworkspace\b/i }).count(),
      0,
      "the rail lists no workspace agent",
    );

    // Stop all ends the workspace's services; they wait for the human.
    await host.stopAll();
    assert.equal(running(ticker) || running(late), false);
    assert.deepEqual(
      host
        .state()
        .extensions.filter((e) => e.state === "waiting")
        .map((e) => e.name)
        .sort(),
      ["late", "ticker"],
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});
