import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Page } from "playwright-core";
import type { TeamSnapshot } from "../src/core/team.ts";
import { humanToken, launchBrowser, tempDir, until } from "./harness.ts";

const laptop = { id: "laptop", name: "Laptop", token: "x".repeat(48), owner: "alex", allowStart: false };
const box = { id: "box", name: "Dev box", token: "y".repeat(48), owner: "alex", allowStart: true };
const users = [
  { id: "alex", name: "Alex", role: "owner" },
  { id: "sam", name: "Sam" },
];

function tool(name: string, args: object) {
  return {
    role: "assistant",
    tool_calls: [
      { index: 0, id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
    ],
  };
}

// Only real commands and mail enter the conversation. Hold the response to Sam until the laptop exits.
async function model(t: TestContext) {
  const resume = Promise.withResolvers<void>();
  const requests: string[] = [];
  async function reply(messages: string) {
    requests.push(messages);
    const question = /Team message (\S+) from person:sam/.exec(messages);
    if (!question || messages.includes("call_team_send")) return { role: "assistant", content: "Ready." };
    if (!messages.includes("call_bash")) {
      await resume.promise;
      return tool("bash", { command: "cat reading.txt" });
    }
    const reading = /reading: [a-f0-9-]+/.exec(messages)?.[0];
    return tool("team_send", { id: "report", answers: question[1], message: reading ?? "No reading" });
  }
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      const delta = await reply(JSON.stringify(JSON.parse(body).messages));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta: object, finish_reason: string | null) =>
        `data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "test", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      res.end(chunk(delta, null) + chunk({}, "tool_calls" in delta ? "tool_calls" : "stop") + "data: [DONE]\n\n");
    });
  });
  t.after(() => {
    resume.resolve();
    server.close();
    server.closeAllConnections();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, requests, resume: resume.resolve };
}

function profile(t: TestContext, baseUrl: string, peer?: typeof laptop, url?: string) {
  const home = realpathSync(tempDir("team-home-"));
  const cwd = realpathSync(tempDir("team-cwd-"));
  const pi = join(home, ".pi", "agent");
  mkdirSync(pi, { recursive: true });
  const provider = {
    baseUrl,
    api: "openai-completions",
    apiKey: "dummy",
    models: [{ id: "test", name: "Test", contextWindow: 128000, maxTokens: 4096 }],
  };
  writeFileSync(join(pi, "models.json"), JSON.stringify({ providers: { loopback: provider } }));
  const config = peer
    ? {
        kind: "peer",
        owner: peer.owner,
        url,
        id: peer.id,
        token: peer.token,
        allowStart: peer.allowStart,
        agents: ["Mira"],
      }
    : { kind: "hub", peers: [laptop, box] };
  const teamFile = join(home, "team.json");
  const peopleFile = join(home, "users.json");
  writeFileSync(teamFile, JSON.stringify(config));
  if (!peer) writeFileSync(peopleFile, JSON.stringify({ users }));
  // Allowlist the environment. Desktop links on solo peers avoid launching an external browser.
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    PORT: "0",
    APPLE_PI_MODEL: "loopback/test",
    APPLE_PI_TEAM_FILE: teamFile,
    ...(peer ? { APPLE_PI_DESKTOP: "1" } : { APPLE_PI_USERS_FILE: peopleFile }),
  };
  return async () => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "..", "src", "main.ts")], { cwd, env });
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    await until(
      () => {
        if (child.exitCode !== null) throw new Error(out);
        return out.includes(peer ? "APPLE_PI_DESKTOP_URL=" : "Sign in (sam):");
      },
      "CLI startup",
      60000,
    );
    assert.ok(existsSync(join(home, ".apple-pi", "workspace.db")));
    assert.ok(!existsSync(join(cwd, ".apple-pi")));
    const link = (person?: string) =>
      out.split(person ? `Sign in (${person}): ` : "APPLE_PI_DESKTOP_URL=")[1]!.split("\n")[0]!;
    return {
      link,
      stop: async () => {
        child.kill("SIGINT");
        assert.equal(await exited, 0, out);
      },
    };
  };
}

async function solo(link: string) {
  const url = new URL(link).origin + "/";
  const token = await humanToken({ url, launch: () => link });
  async function read<T>(path: string) {
    const res = await fetch(`${url}api/${path}`, { headers: { authorization: `Bearer ${token}` } });
    const text = await res.text();
    assert.equal(res.status, 200, text);
    return JSON.parse(text) as T;
  }
  return {
    team: () => read<TeamSnapshot>("team"),
    agents: async () =>
      (await read<{ trajectories: { id: string; name: string; cwd: string }[] }>("state")).trajectories,
  };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function follow(alex: Page, sam: Page) {
  await button(alex, "Live collaborators").click();
  await alex.getByLabel("Share this tab").check();
  await button(alex, "Live collaborators").click();
  await button(sam, "Live collaborators").click();
  await sam.locator(".live-person", { hasText: "Alex" }).getByRole("button", { name: "Follow" }).click();
  await sam.waitForURL(/\/agent\/Mira/);
  await alex.locator('nav:visible button[data-place="team"]').click();
  await button(alex, "New task").click();
  await alex.getByLabel("Shared task title").fill("Field notes");
  await button(alex, "Create shared task").click();
  await alex.waitForURL(/\/team\/.+/);
  await sam.waitForURL(alex.url());
  await sam.locator(".team-task").waitFor();
}

async function request(alex: Page, sam: Page, cwd: string) {
  await button(alex, "Start agent on box").click();
  // Wait for the new form to take focus before driving several inputs in the same frame.
  const directory = alex.getByLabel("Directory on box");
  const name = alex.getByLabel("Agent name (optional)");
  const prompt = alex.getByLabel("Team message");
  await directory.and(alex.locator(":focus")).waitFor();
  await directory.fill(cwd);
  await name.fill("Ada");
  const instruction = "Stand by for a field question.";
  await prompt.fill(instruction);
  assert.equal(await directory.inputValue(), cwd);
  assert.equal(await name.inputValue(), "Ada");
  assert.equal(await prompt.inputValue(), instruction);
  await button(alex, "Start agent").click();
  await alex.waitForURL("**/team");
  await alex
    .locator(".team-starts")
    .getByText(/Created box\//)
    .waitFor();
  await sam.locator(".team-host button.team-row", { hasText: "Ada" }).click();
  await sam.getByLabel("Request an answer").check();
  await sam.getByLabel("Team message").fill("Please read reading.txt");
  await button(sam, "Send request").click();
}

test("CLI homes: named hub followers see an attributed result while a standalone peer restarts", async (t) => {
  const fake = await model(t);
  const hub = await profile(t, fake.baseUrl)();
  const url = new URL(hub.link("alex")).origin;
  const restart = profile(t, fake.baseUrl, laptop, url);
  const [first, second] = await Promise.all([restart(), profile(t, fake.baseUrl, box, url)()]);
  const local = await solo(first.link());
  const remote = await solo(second.link());
  const [mira] = await local.agents();
  const browser = await launchBrowser();
  const alex = await browser.newPage(),
    sam = await browser.newPage();
  await Promise.all([alex.goto(hub.link("alex").replace("/#", "/agent/Mira#")), sam.goto(hub.link("sam"))]);
  await follow(alex, sam);
  const cwd = realpathSync(tempDir("team-measurements-"));
  const reading = `reading: ${randomUUID()}`;
  writeFileSync(join(cwd, "reading.txt"), reading);
  const before = (await local.team()).hosts.find((h) => h.id === "laptop")!;
  assert.equal(before.agents[0]?.id, mira!.id);
  await request(alex, sam, cwd);
  await until(
    () => fake.requests.some((r) => /Team message \S+ from person:sam/.test(r)),
    "Sam’s request reaching the remote model",
    30000,
  );
  await first.stop();
  const stopped = Date.now();
  fake.resume();
  for (const page of [alex, sam]) {
    await page.locator(".team-letter").getByText(reading, { exact: true }).waitFor();
    await page.getByText(/Answered by message/).waitFor();
  }
  const reconnected = await solo((await restart()).link());
  const snapshot = await until(async () => {
    const view = await reconnected.team();
    return view.hosts.some((h) => h.id === "laptop" && h.online && h.lastSeen > stopped) && view;
  }, "new laptop publication");
  const card = snapshot.hosts.find((h) => h.id === "laptop")!;
  assert.equal(card.installation, before.installation);
  assert.deepEqual(card.agents, before.agents);
  assert.deepEqual(
    (await reconnected.agents()).map((a) => a.id),
    [mira!.id],
  );
  const agents = await remote.agents();
  assert.ok(!agents.some((a) => a.id === mira!.id));
  const ada = agents.find((a) => a.name === "Ada")!;
  assert.equal(ada.cwd, cwd);
  assert.equal(snapshot.messages.length, 2);
  const answer = snapshot.messages.find((m) => m.message === reading)!;
  const question = snapshot.messages.find((m) => m.id === answer.answers)!;
  assert.equal(question.task, answer.task);
  assert.equal(question.from.address, "person:sam");
  assert.equal(question.request, `box/${ada.id}`);
  assert.equal(question.answeredBy, answer.id);
  assert.equal(answer.task, snapshot.tasks[0]!.id);
  assert.equal(answer.from.address, question.request);
  assert.equal(answer.from.owner, "alex");
  assert.equal(snapshot.deliveries.find((d) => d.start)?.from.address, "person:alex");
  assert.match(fake.requests.join("\n"), /Team start \S+ from person:alex/);
});
