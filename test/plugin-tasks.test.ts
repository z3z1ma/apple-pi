import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemMessage,
  type Context,
  type Message,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { installForeground, installPeerTools, setInstaller, type Group } from "../extensions/peers.ts";
import {
  installTaskExecution,
  taskExecution,
  budgetReached,
  matchesTaskExecution,
} from "../extensions/task-execution.ts";
import { taskRuns } from "../extensions/completions.ts";
import { installTasks, listTasks, readTask, readTaskState, tasksRoot } from "../extensions/tasks.ts";

const who = (c: Context) =>
  /Your name is (\w+)\./.exec(JSON.stringify(getCurrentSystemMessage(c.messages as Message[])?.sections ?? ""))?.[1] ??
  "?";
const lastText = (messages: Message[]) => JSON.stringify(messages.at(-1)?.content ?? "");
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
const say = (text: string) => fauxAssistantMessage(text);
const until = async (check: () => boolean, what: string, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function setup(route: (agent: string, count: number, c: Context) => ReturnType<typeof fauxAssistantMessage>) {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-tasks-"));
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, cacheWarming: "off" });
  const faux = fauxProvider();
  const requests: { agent: string; messages: Message[] }[] = [];
  const counts = new Map<string, number>();
  faux.setResponses(
    Array.from({ length: 200 }, () => (c: Context) => {
      const agent = who(c);
      const count = (counts.get(agent) ?? 0) + 1;
      counts.set(agent, count);
      requests.push({ agent, messages: structuredClone(c.messages as Message[]) });
      return route(agent, count, c);
    }),
  );
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const sessionManager = SessionManager.create(dir, dir);
  const extension: ExtensionFactory = (pi) => {
    const current = installForeground(pi, { modelRuntime, agentDir: dir });
    installPeerTools(pi, current);
    installTasks(pi, current);
    installTaskExecution(pi, current);
  };
  // Peer sessions get the identical task tools and the same Group through their own current closure.
  setInstaller((pi, current) => {
    installPeerTools(pi, current);
    installTasks(pi, current);
    installTaskExecution(pi, current);
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [extension],
  });
  await resourceLoader.reload();
  const tools = [
    "bash",
    "spawn",
    "fork",
    "send",
    "peers",
    "task_create",
    "task_rename",
    "task_join",
    "task_leave",
    "task_status",
    "tasks",
    "read_task",
    "state",
    "lock",
    "select",
    "task_control",
    "task_budget",
  ];
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model: faux.getModel(),
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager,
    tools,
  });
  const errors: unknown[] = [];
  const notices: string[] = [];
  let confirmAnswer = true;
  const confirmations: string[] = [];
  await session.bindExtensions({
    mode: "rpc",
    onError: (e) => errors.push(e),
    uiContext: {
      notify: (m: string) => notices.push(m),
      setStatus() {},
      confirm: async (title: string, message: string) => {
        confirmations.push(`${title}\n${message}`);
        return confirmAnswer;
      },
    } as never,
  });
  const done = async () => {
    await session.extensionRunner?.emit({ type: "session_shutdown", reason: "quit" } as never);
    session.dispose();
    rmSync(dir, { recursive: true, force: true });
  };
  const command = async (name: string, args = "") => {
    const runner = session.extensionRunner!;
    const command = runner.getCommand(name);
    assert.ok(command, `command ${name} is registered`);
    await command.handler(args, runner.createCommandContext());
  };
  return {
    session,
    requests,
    errors,
    notices,
    done,
    dir,
    command,
    setConfirm: (value: boolean) => {
      confirmAnswer = value;
    },
    confirmations,
  };
}

function result(
  requests: { agent: string; messages: Message[] }[],
  agent: string,
  back = 1,
): Message & { isError?: boolean } {
  return requests
    .filter((r) => r.agent === agent)
    .at(-back)!
    .messages.at(-1) as Message & { isError?: boolean };
}

test("direct task tools persist metadata, descriptions, focus, provenance and status without a host", async () => {
  let adopted = "";
  const t = await setup((agent, count) => {
    assert.equal(agent, "main");
    switch (count) {
      case 1:
        return call("task_create", { title: "  Parse markers  ", body: "# Plan\n\n- scan the input\n" });
      case 2:
        return call("task_join", { task: 1 });
      case 3:
        return call("task_rename", { task: 1, title: "Parse input markers" });
      case 4:
        return call("task_create", { title: "Adopt notes", path: adopted, parent: 1 });
      case 5:
        return call("tasks", {});
      case 6:
        return call("read_task", { task: 1 });
      case 7:
        return call("task_status", { task: 1, status: "ready" });
      case 8:
        return call("task_status", { task: 1, status: "closed", outcome: "Documented in task.md" });
      case 9:
        return call("read_task", { task: 1 });
      default:
        return say("done");
    }
  });
  adopted = join(t.dir, "adopted");
  // The route's first invocation happens after setup, so create the adopted directory lazily through bash-free setup here.
  mkdirSync(adopted);
  writeFileSync(join(adopted, "task.md"), "Written before.\n");
  try {
    await t.session.prompt("Begin.");
    const root = join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId(), "tasks");
    const first = JSON.parse(readFileSync(join(root, "1", "task.json"), "utf8"));
    const second = JSON.parse(readFileSync(join(root, "2", "task.json"), "utf8"));
    assert.equal(first.title, "Parse input markers");
    assert.equal(first.status, "closed");
    assert.equal(first.outcome, "Documented in task.md");
    assert.equal(first.created_by, "main");
    assert.ok(first.source_entry_id, "creation names its native source entry");
    assert.equal(first.source_task_id, null);
    assert.equal(first.participants.length, 1);
    assert.equal(first.participants[0].name, "main");
    assert.ok(first.participants[0].left_at, "closure durably ends participation");
    assert.deepEqual(
      first.status_history.map((s: any) => [s.status, s.changed_by]),
      [
        ["ready", "main"],
        ["closed", "main"],
      ],
    );
    assert.equal(second.parent_id, 1);
    assert.equal(second.source_task_id, 1, "creation records the creator's focus");
    assert.equal(second.dir, adopted);
    assert.equal(
      readFileSync(join(adopted, "task.md"), "utf8"),
      "Written before.\n",
      "an existing description is adopted, not overwritten",
    );
    assert.deepEqual(JSON.parse(readFileSync(join(root, "focus.json"), "utf8")), { version: 1, focus: [] });
    assert.equal(first.created_session_id, t.session.sessionManager.getSessionId());
    assert.ok(first.participants[0].session_id);
    assert.ok(first.status_history.every((s: any) => s.changed_session_id === t.session.sessionManager.getSessionId()));
    const allResults = t.requests
      .filter((r) => r.agent === "main")
      .slice(1)
      .map((r) => lastText(r.messages));
    const created = allResults[3];
    assert.ok(created);
    assert.match(created, /Created task 2/);
    assert.ok(
      allResults.some((text) => text.includes("1\\tdraft\\tParse input markers") && text.includes("participants main")),
      "listing reads current state",
    );
    assert.ok(
      allResults.some((text) => text.includes("# Plan") && text.includes("On it: main (focused)")),
      "read_task includes the live description and focus",
    );
    assert.ok(allResults.some((text) => text.includes("Tasks in it not closed: 2 (draft)")));
    assert.equal(t.requests.filter((r) => r.agent !== "main").length, 0, "task operations start no agent");
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("foreground and a peer share the same files and explicit participation identities", async () => {
  const t = await setup((agent, count) => {
    if (agent === "main") {
      switch (count) {
        case 1:
          return call("task_create", { title: "Shared investigation", body: "Find the cause.\n" });
        case 2:
          return call("task_join", { task: 1 });
        case 3:
          return call("spawn", { name: "Ada", message: "Join task 1." });
        case 4:
          return say("Ada started.");
        case 5:
          return call("tasks", {});
        case 6:
          return call("read_task", { task: 1 });
        case 7:
          return call("task_join", { task: 1, pickup: true });
        default:
          return say("inspected");
      }
    }
    if (count === 1) return call("task_join", { task: 1 });
    return say("Joined.");
  });
  try {
    await t.session.prompt("Begin.");
    await until(() => t.requests.filter((r) => r.agent === "Ada").length >= 2, "Ada to join and settle");
    assert.match(lastText([result(t.requests, "Ada")]), /Joined task 1; it is your focus/);
    await t.session.prompt("Inspect the shared task.");
    const read = t.requests
      .filter((r) => r.agent === "main")
      .map((r) => lastText(r.messages))
      .find((text) => text.includes("On it:") && text.includes("Ada") && text.includes("Find the cause"))!;
    assert.ok(read, "read_task result");
    assert.match(read, /On it: main \(focused\), Ada \(focused\)/);
    assert.match(read, /Find the cause/);
    const pickup = t.requests
      .filter((r) => r.agent === "main")
      .map((r) => r.messages.at(-1) as Message & { isError?: boolean })
      .find((m) => lastText([m]).includes("not ready and unoccupied"))!;
    assert.ok(pickup, "pickup refusal");
    assert.equal(pickup.isError, true);
    assert.match(lastText([pickup]), /not ready and unoccupied; nothing changed/);
    const group = {
      dir: join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId()),
      members: new Map(),
    } as any;
    const [task] = listTasks(group);
    assert.ok(task);
    assert.deepEqual(
      task.participants.filter((p) => !p.left_at).map((p) => p.name),
      ["main", "Ada"],
    );
    assert.equal(readTask(group, 1).description, "Find the cause.\n");
    assert.equal(tasksRoot(group), join(group.dir, "tasks"));
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("native human commands create, inspect, retitle and confirm closure without inference", async () => {
  const t = await setup(() => say("unexpected inference"));
  try {
    await t.command("ap-tasks");
    assert.match(t.notices.at(-1)!, /No tasks/);
    await t.command("ap-task-new", "  Human plan  ");
    assert.match(t.notices.at(-1)!, /Created task 1: Human plan/);
    await t.command("ap-task-title", "1 A better human plan");
    await t.command("ap-task", "1");
    assert.match(t.notices.at(-1)!, /Task 1 “A better human plan” · draft/);
    await t.command("ap-task-status", "1 closed");
    assert.match(t.notices.at(-1)!, /Closing a task needs an outcome/);
    t.setConfirm(false);
    await t.command("ap-task-status", "1 closed Not yet");
    assert.match(t.notices.at(-1)!, /was not closed; nothing changed/);
    t.setConfirm(true);
    await t.command("ap-task-status", "1 closed Reviewed by the human");
    assert.match(t.notices.at(-1)!, /Task 1 is closed\. Outcome: Reviewed by the human/);
    await t.command("ap-task-status", "1 ready");
    await t.command("ap-tasks");
    assert.match(t.notices.at(-1)!, /1\tready\tA better human plan/);
    assert.equal(t.confirmations.length, 2, "only closure asks for confirmation");
    const file = join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId(), "tasks", "1", "task.json");
    const task = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(task.created_by, "human");
    assert.equal(task.status, "ready");
    assert.equal(task.outcome, null);
    assert.deepEqual(
      task.status_history.map((s: any) => [s.status, s.changed_by, s.outcome]),
      [
        ["closed", "human", "Reviewed by the human"],
        ["ready", "human", null],
      ],
    );
    assert.equal(t.requests.length, 0, "human task commands do not wake the foreground");
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("invalid direct mutations are explicit and leave existing descriptions and state unchanged", async () => {
  let adopted = "";
  const t = await setup((_agent, count) => {
    switch (count) {
      case 1:
        return call("task_create", { title: "Keep me", body: "original\n" });
      case 2:
        return call("task_create", { title: "Two\nlines" });
      case 3:
        return call("task_create", { title: "Clobber", path: adopted, body: "replacement" });
      case 4:
        return call("task_rename", { task: 1, title: "Keep me" });
      case 5:
        return call("task_status", { task: 1, status: "closed", outcome: " " });
      case 6:
        return call("task_leave", { task: 1 });
      case 7:
        return call("read_task", { task: 99 });
      default:
        return say("done");
    }
  });
  adopted = join(t.dir, "existing");
  mkdirSync(adopted);
  writeFileSync(join(adopted, "task.md"), "keep this\n");
  try {
    await t.session.prompt("Begin.");
    const results = t.requests.map((r) => r.messages.at(-1) as Message & { isError?: boolean }).slice(1);
    assert.equal(results.length, 7);
    assert.ok(
      results.slice(1).every((r) => r.isError),
      "every invalid operation is a tool error",
    );
    const patterns = [
      /title is one line/,
      /already exists; nothing was done/,
      /already has this title/,
      /Closing a task needs an outcome/,
      /not a participant/,
      /No task 99/,
    ];
    for (const [index, pattern] of patterns.entries()) {
      const response = results[index + 1];
      assert.ok(response);
      assert.match(lastText([response]), pattern);
    }
    assert.equal(readFileSync(join(adopted, "task.md"), "utf8"), "keep this\n");
    const root = join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId(), "tasks");
    assert.equal(existsSync(join(root, "2")), false, "refused creation allocates no task");
    const task = JSON.parse(readFileSync(join(root, "1", "task.json"), "utf8"));
    assert.equal(task.status, "draft");
    assert.equal(task.title, "Keep me");
    assert.equal(readFileSync(join(root, "1", "task.md"), "utf8"), "original\n");
  } finally {
    await t.done();
  }
});

test("a resumed group does not reassign old participation or focus when a peer name is reused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-task-identity-"));
  const groupDir = join(dir, "group");
  const tools = new Map<string, any>();
  let settings: any = { compaction: { enabled: false }, cacheWarming: "off" };
  const pi = {
    registerTool: (tool: any) => tools.set(tool.name, tool),
    registerCommand() {},
    getSettings: () => settings,
  } as unknown as ExtensionAPI;
  const ctx = {
    mode: "rpc",
    sessionManager: { getSessionFile: () => join(dir, "main.jsonl"), getLeafId: () => "native-entry" },
  } as unknown as ExtensionContext;
  const makeGroup = (adaSession: string) => {
    const members = new Map<string, any>();
    members.set("main", {
      name: "main",
      origin: null,
      sessionFile: join(dir, "main.jsonl"),
      stopped: false,
      stopping: false,
    });
    members.set("ada", {
      name: "Ada",
      origin: "main",
      sessionFile: join(dir, `${adaSession}.jsonl`),
      stopped: false,
      stopping: false,
      session: { sessionManager: { getSessionId: () => adaSession } },
    });
    return { closed: false, sessionId: "main-session", dir: groupDir, cwd: dir, members } as unknown as Group;
  };
  const oldGroup = makeGroup("old-ada-session");
  let current = { group: oldGroup, name: "main" };
  installTasks(pi, () => current);
  const execute = (name: string, args: Record<string, unknown>) =>
    tools.get(name)!.execute("call", args, undefined, undefined, ctx);
  try {
    await execute("task_create", { title: "Persistent task" });
    await execute("task_status", { task: 1, status: "ready" });
    current = { group: oldGroup, name: "Ada" };
    await execute("task_join", { task: 1 });
    const old = readTask(oldGroup, 1);
    assert.deepEqual(old.focused, ["Ada"]);
    assert.equal(old.participants[0]?.session_id, "old-ada-session");

    // Native resume retains the foreground session ID and task directory, but a newly
    // admitted Ada has a fresh native session ID and must not inherit the old Ada's focus.
    const resumed = makeGroup("new-ada-session");
    current = { group: resumed, name: "main" };
    assert.deepEqual(readTask(resumed, 1).focused, []);
    current = { group: resumed, name: "Ada" };
    const joined = await execute("task_join", { task: 1, pickup: true });
    assert.match(joined.content[0].text, /Joined task 1; it is your focus/);
    const task = readTask(resumed, 1);
    assert.deepEqual(
      task.participants.map((p) => [p.name, p.session_id, p.left_at]),
      [
        ["Ada", "old-ada-session", null],
        ["Ada", "new-ada-session", null],
      ],
    );
    assert.deepEqual(
      task.current_participants.map((p) => p.session_id),
      ["new-ada-session"],
    );
    assert.equal(task.focus.length, 2, "old focus remains durable history");
    assert.deepEqual(task.focused, ["Ada"], "only the current native session is presented as focused");
    assert.equal(task.focus.find((f) => f.session_id === "new-ada-session")?.task, 1);

    resumed.members.get("ada")!.stopped = true;
    await assert.rejects(execute("tasks", {}), /Ada is stopped and cannot manage tasks/);
    resumed.members.get("ada")!.stopped = false;
    settings = { compaction: { enabled: true }, cacheWarming: "off" };
    await assert.rejects(execute("tasks", {}), /compaction.enabled=false/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("native task state CAS and resource claims serialize competing peers, and human release is explicit", async () => {
  const main = [
    call("task_create", { title: "Shared state" }),
    call("spawn", { name: "Ada", message: "Try to claim." }),
    call("spawn", { name: "Bo", message: "Try to claim." }),
    say("started"),
    call("state", { task: 1, key: "winner", expected: null, value: "not a winner" }),
    call("state", { task: 1, key: "winner", remove: true }),
    call("state", { task: 1, key: "winner", expected: null, value: null }),
    call("state", { task: 1, key: "winner", expected: 1, remove: true }),
    call("lock", { resource: "build", release: true }),
  ];
  const t = await setup((agent, count) => {
    if (agent === "main") return main[count - 1] ?? say("done");
    if (count === 1) return call("state", { task: 1, key: "winner", expected: null, value: { agent } });
    if (count === 2) return call("lock", { resource: "build", task: 1 });
    if (count === 3) return call("lock", { resource: `owned-${agent}` });
    return say("done");
  });
  const group = {
    dir: join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId()),
    members: new Map(),
  } as unknown as Group;
  try {
    await t.session.prompt("Begin.");
    await until(
      () => ["Ada", "Bo"].every((n) => t.requests.filter((r) => r.agent === n).length >= 4),
      "both peers to attempt claims",
    );
    const state = readTaskState(group, 1, "winner");
    assert.ok(state);
    assert.equal(state.revision, 1);
    assert.ok(["Ada", "Bo"].includes(state.updated_by));
    const states = ["Ada", "Bo"].map((n) => JSON.stringify(result(t.requests, n, 3)));
    assert.equal(states.filter((r) => r.includes('"applied":true')).length, 1);
    assert.equal(states.filter((r) => r.includes('"applied":false')).length, 1);
    const claims = ["Ada", "Bo"].map((n) => JSON.stringify(result(t.requests, n, 2)));
    assert.equal(claims.filter((r) => r.includes('"acquired":true')).length, 1);
    assert.equal(claims.filter((r) => r.includes('"acquired":false')).length, 1);
    const file = join(tasksRoot(group), "claims.json");
    const before = readFileSync(file, "utf8");
    assert.equal(JSON.parse(before).claims.length, 3);
    await t.session.prompt("Try stale updates.");
    const after = readTaskState(group, 1, "winner");
    assert.equal(after?.value, null, "null is a stored value, not deletion");
    assert.ok(after && after.revision > state.revision, "recreated key cannot repeat old revision");
    assert.equal(readFileSync(file, "utf8"), before, "nonowner cannot release");
    t.setConfirm(false);
    await t.command("ap-claim-release", "build");
    assert.equal(readFileSync(file, "utf8"), before);
    t.setConfirm(true);
    await t.command("ap-claim-release", "build");
    const resources = () =>
      JSON.parse(readFileSync(file, "utf8"))
        .claims.map((c: { resource: string }) => c.resource)
        .sort();
    assert.deepEqual(resources(), ["owned-Ada", "owned-Bo"]);
    await t.command("ap-stop", "Ada");
    assert.deepEqual(resources(), ["owned-Bo"], "stopping a peer releases its claims");
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("native claim sets, shared holders, lease wake and transfer preserve advisory semantics", async () => {
  const main = [
    call("lock", { resources: ["alpha", "beta"], mode: "shared" }),
    call("spawn", { name: "Ada", message: "Check claims." }),
    say("started"),
    call("lock", { resource: "alpha", release: true }),
    say("released"),
  ];
  const ada = [
    call("lock", { resource: "alpha", mode: "shared" }),
    call("lock", { resources: ["gamma", "beta"] }),
    call("lock", { resource: "gamma", lease_ms: 200 }),
    call("select", { any: [{ claim_available: { resource: "gamma", mode: "shared" } }], timeout_ms: 3000 }),
    call("lock", { resource: "gamma", mode: "shared" }),
    call("lock", { resource: "gamma", transfer_to: "main" }),
    call("select", { any: [{ lock_release: "gamma" }], timeout_ms: 0 }),
    call("lock", { resource: "alpha", transfer_to: "main" }),
    call("lock", { resource: "delta", mode: "shared", lease_ms: 15000 }),
    call("lock", { resource: "delta", mode: "shared", lease_ms: 30000 }),
    call("lock", { resource: "delta", transfer_to: "human" }),
    say("done"),
  ];
  const t = await setup((agent, count) => (agent === "main" ? main : ada)[count - 1] ?? say("done"));
  const file = join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId(), "tasks", "claims.json");
  const claims = () =>
    JSON.parse(readFileSync(file, "utf8")).claims as { resource: string; owner: string; mode: string }[];
  const adaResult = (step: number) =>
    JSON.stringify(t.requests.filter((r) => r.agent === "Ada")[step]?.messages.at(-1));
  try {
    await t.session.prompt("Begin.");
    await until(() => t.requests.filter((r) => r.agent === "Ada").length >= 12, "claim lease wake");
    assert.match(adaResult(1), /"acquired":true/);
    assert.match(adaResult(2), /"acquired":false/);
    assert.match(adaResult(3), /"acquired":true/); // Blocked atomic set did not reserve gamma.
    assert.match(adaResult(4), /"reason":"events"/);
    assert.match(adaResult(5), /"acquired":true/);
    assert.match(adaResult(6), /"transferred":true/);
    assert.match(adaResult(7), /"reason":"timeout"/);
    assert.match(adaResult(8), /"transferred":false/); // Target already owns alpha.
    assert.match(adaResult(9), /"acquired":true/);
    assert.match(adaResult(10), /"acquired":true/);
    assert.match(adaResult(11), /"transferred":true/);
    const deadline = (step: number) => /"expires_at":"([^"]+)"/.exec(adaResult(step))?.[1];
    assert.ok(deadline(9));
    assert.equal(deadline(10), deadline(9), "idempotent acquisition does not renew");
    assert.equal(deadline(11), deadline(9), "transfer retains deadline");
    assert.equal(claims().find((c) => c.resource === "delta")?.owner, "human");
    assert.equal(claims().find((c) => c.resource === "delta")?.mode, "shared");
    assert.deepEqual(
      claims()
        .filter((c) => c.resource === "alpha")
        .map((c) => c.owner)
        .sort(),
      ["Ada", "main"],
    );
    assert.equal(claims().find((c) => c.resource === "gamma")?.owner, "main");
    await t.session.prompt("Release your holding.");
    assert.deepEqual(
      claims()
        .filter((c) => c.resource === "alpha")
        .map((c) => c.owner),
      ["Ada"],
    );
    t.setConfirm(true);
    await t.command("ap-claim-release", "alpha");
    assert.equal(
      claims().some((c) => c.resource === "alpha"),
      false,
    );
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

function persistedGroup(t: Awaited<ReturnType<typeof setup>>): Group {
  return { dir: join(t.dir, ".apple-pi-peers", t.session.sessionManager.getSessionId()), members: new Map() } as Group;
}

test("native task ownership is fixed per run, namespace sets cwd, and paused admissions await resume", async () => {
  const t = await setup((agent, count) => {
    if (agent === "main") {
      const steps = [
        call("task_create", { title: "Owned work" }),
        call("task_create", { title: "Follow-on", parent: 1 }),
        call("spawn", { name: "Ada", task: 1, namespace: true }),
        call("fork", { name: "Bo", task: 1, namespace: true }),
        call("task_control", { task: 1, action: "pause" }),
        call("send", { to: ["Ada", "Bo"], message: "Now work", wake: true }),
      ];
      return steps[count - 1] ?? say("admissions deferred");
    }
    if (count === 1) return call("bash", { command: "pwd" });
    if (agent === "Ada" && count === 2) return call("task_join", { task: 2 });
    return say("Done");
  });
  try {
    await t.session.prompt("Create and pause work.");
    assert.deepEqual(
      t.requests.filter((r) => r.agent !== "main"),
      [],
    );
    assert.equal(taskExecution(persistedGroup(t), 1).mode, "paused");
    await t.command("ap-task-budget", '1 {"responses": 1}');
    assert.equal(budgetReached(persistedGroup(t), 1, "responses"), false);
    await t.command("ap-task-execution", "1 resume");
    await until(
      () => taskRuns(persistedGroup(t), 1).filter((r) => r.completion).length === 2,
      "both owned runs settle",
    );
    const first = taskRuns(persistedGroup(t), 1);
    assert.deepEqual(first.map((r) => r.run.agent).sort(), ["Ada", "Bo"]);
    assert.deepEqual(
      first.map((r) => r.usage?.responses ?? -1).sort((a, b) => a - b),
      [2, 3],
    );
    const workspace = join(persistedGroup(t).dir, "tasks", "1", "workspace");
    for (const name of ["Ada", "Bo"]) {
      const pwd = t.requests.filter((r) => r.agent === name)[1]!;
      assert.match(lastText(pwd.messages), new RegExp(workspace));
    }
    await t.command("ap-send", "Ada More work");
    await until(() => taskRuns(persistedGroup(t), 2).some((r) => r.completion), "new focus owns next run");
    const reading = taskExecution(persistedGroup(t), 1);
    assert.equal(reading.directUsage.responses, 5);
    assert.equal(reading.usage.responses, 6);
    assert.equal(reading.remaining.responses, -5);
    assert.equal(budgetReached(persistedGroup(t), 1, "responses"), true);
    assert.equal(matchesTaskExecution(persistedGroup(t), 1, "idle"), true);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("native closure clears exact assignments, quietly notifies former participants and does not restore them on reopen", async () => {
  const t = await setup((agent, count) => {
    if (agent === "main") {
      const steps = [
        call("task_create", { title: "Closing work" }),
        call("task_create", { title: "Other work", parent: 1 }),
        call("task_join", { task: 1 }),
        call("task_join", { task: 2 }),
        call("spawn", { name: "Ada", task: 1, message: "Join the work" }),
        call("spawn", { name: "Bo", task: 1, message: "Do the work" }),
        say("Started"),
        call("task_join", { task: 1 }),
        call("spawn", { name: "Cy", task: 1 }),
        say("Refused closed assignments"),
        say("Reopened"),
      ];
      return steps[count - 1] ?? say("Done");
    }
    if (agent === "Ada" && count === 1) return call("task_join", { task: 1 });
    if (agent === "Ada" && count === 2) return call("task_join", { task: 2 });
    return say("Done");
  });
  try {
    await t.session.prompt("Set up the work");
    await until(() => taskRuns(persistedGroup(t), 1).filter((r) => r.completion).length === 2, "owned runs settle");
    const before = t.requests.length;
    await t.command("ap-task-status", "1 closed --success Complete");
    const closed = readTask(persistedGroup(t), 1);
    assert.equal(closed.status, "closed");
    assert.deepEqual(
      closed.participants.map((p) => p.left_at),
      [closed.status_history[0]?.changed_at, closed.status_history[0]?.changed_at],
    );
    assert.deepEqual(
      closed.focus.toSorted((a, b) => a.name.localeCompare(b.name)).map((f) => [f.name, f.task]),
      [
        ["Ada", 2],
        ["main", 2],
      ],
    );
    assert.equal(readTask(persistedGroup(t), 2).status, "draft");
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(t.requests.length, before, "closure notices do not wake idle recipients");
    await t.session.prompt("Try closed assignments");
    const attempts = t.requests.filter((r) => r.agent === "main").slice(-2);
    assert.match(lastText(attempts[0]!.messages), /closed; reopen it before joining/);
    assert.match(lastText(attempts[1]!.messages), /closed; reopen it before assigning work/);
    await t.command("ap-task-status", "1 ready");
    assert.ok(readTask(persistedGroup(t), 1).participants.every((p) => p.left_at));
    await t.command("ap-send", "Ada Follow up");
    await t.command("ap-send", "Bo Follow up");
    await until(
      () => t.requests.some((r) => r.agent === "Bo" && lastText(r.messages).includes("Follow up")),
      "Bo wakes for later mail",
    );
    await until(
      () => taskRuns(persistedGroup(t), 2).some((r) => r.run.agent === "Ada" && r.completion),
      "Ada retains other task ownership",
    );
    for (const agent of ["main", "Ada", "Bo"]) {
      const latest = t.requests.filter((r) => r.agent === agent).at(-1)!;
      const notices = latest.messages.filter((m) => JSON.stringify(m.content).includes("closed by human"));
      assert.equal(notices.length, 1, `${agent} receives exactly one closure notice`);
      assert.match(JSON.stringify(notices[0]), /From: host/);
    }
    const mainNotice = t.session.sessionManager
      .getBranch()
      .find((e) => e.type === "custom_message" && String(e.content).includes("closed by human"));
    assert.match(JSON.stringify(mainNotice), /"quiet":true/);
    assert.match(JSON.stringify(mainNotice), /"notice":true/);
    assert.equal(taskRuns(persistedGroup(t), 1).length, 2, "reopening does not restore Bo's implicit ownership");
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("native closure notices do not satisfy generic message waits or cancel active task runs", async () => {
  const t = await setup((agent, count) => {
    if (agent === "main") {
      if (count === 1) return call("task_create", { title: "Wait for mail" });
      if (count === 2) return call("spawn", { name: "Ada", task: 1, message: "Wait for mail" });
      return say("Started");
    }
    if (count === 1) return call("task_join", { task: 1 });
    if (count === 2) return call("select", { any: [{ message: {} }], timeout_ms: 300 });
    if (count === 3) return call("select", { any: [{ task_status: { task: 1, status: "closed" } }], timeout_ms: 300 });
    return say("Done");
  });
  try {
    await t.session.prompt("Begin");
    await until(() => t.requests.filter((r) => r.agent === "Ada").length >= 2, "Ada waits for a message");
    await t.command("ap-task-status", "1 closed --success Done");
    await until(() => taskRuns(persistedGroup(t), 1).some((r) => r.completion), "Ada's active run completes");
    const requests = t.requests.filter((r) => r.agent === "Ada");
    assert.equal(requests.length, 4);
    assert.match(lastText(requests[2]!.messages), /reason.*timeout/);
    assert.match(lastText(requests[3]!.messages), /task_status/);
    assert.equal(taskRuns(persistedGroup(t), 1)[0]?.completion?.outcome, "suspended");
    await t.command("ap-send", "Ada Next run");
    await until(() => t.requests.filter((r) => r.agent === "Ada").length === 5, "next ordinary wake");
    const latest = t.requests.filter((r) => r.agent === "Ada").at(-1)!;
    assert.equal(latest.messages.filter((m) => JSON.stringify(m.content).includes("closed by human")).length, 1);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});

test("native cancellation aborts exact owned runs, leaves paused/cancelled admission controlled separately from task status", async () => {
  const t = await setup((agent, count) => {
    if (agent === "main") {
      if (count === 1) return call("task_create", { title: "Cancel me" });
      if (count === 2) return call("spawn", { name: "Ada", task: 1, message: "Wait" });
      return say("ready");
    }
    if (count === 1) return call("select", { timeout_ms: 60000 });
    return say("resumed");
  });
  try {
    await t.session.prompt("Prepare cancellation.");
    await until(() => taskExecution(persistedGroup(t), 1).active.length === 1, "task run admitted");
    await t.command("ap-task-execution", "1 pause");
    assert.equal(matchesTaskExecution(persistedGroup(t), 1, "running"), true);
    assert.equal(matchesTaskExecution(persistedGroup(t), 1, "paused"), true);
    await t.command("ap-task-execution", "1 cancel");
    await until(
      () => taskRuns(persistedGroup(t), 1).some((r) => r.completion?.outcome === "cancelled"),
      "exact run cancelled",
    );
    assert.equal(readTask(persistedGroup(t), 1).status, "draft");
    assert.equal(matchesTaskExecution(persistedGroup(t), 1, "cancelled"), true);
    assert.equal(matchesTaskExecution(persistedGroup(t), 1, "idle"), true);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.done();
  }
});
