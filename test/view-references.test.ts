import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  humanToken,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
  type Step,
} from "./harness.ts";

const fence = (spec: unknown) => "```view\n" + JSON.stringify(spec) + "\n```";
const opener = (ref: string) => ({
  root: "b",
  elements: {
    b: {
      type: "Button",
      props: { label: "Open the updated graphs" },
      on: { press: { action: "open", params: { ref } } },
    },
  },
});
const page = (title: string) =>
  JSON.stringify({ root: "t", elements: { t: { type: "Text", props: { text: title } } } });
const check = join(import.meta.dirname, "..", "src", "instruments", "check.ts");

// Mira, Kai and Sol each keep views of their own, the shared home one, and a task one.
async function workspace(scripts: Record<string, Step[]>) {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const write = (dir: string, name: string, text: string) => (
    mkdirSync(join(dir, "instruments"), { recursive: true }),
    writeFileSync(join(dir, "instruments", name), text),
    join(dir, "instruments", name)
  );
  const own = (agent: string) => join(stateDir, "trajectories", host.store.trajectory(agent)!.id);
  await send(host, "Mira", "Go.");
  for (const name of ["Kai", "Sol"]) await host.call(null, "spawn", { name, message: "" });
  await host.call(null, "task_create", { title: "Plan" });
  const task = host.store.tasks()[0]!;
  await settled(host);
  const views = {
    front: write(own("Mira"), "hn-front-page.json", page("Front page")),
    kaiDigest: write(own("Kai"), "digest.json", page("Kai's digest")),
    solDigest: write(own("Sol"), "digest.json", page("Sol's digest")),
    solOnly: write(own("Sol"), "latency.json", page("Latency")),
    board: write(host.sharedRoot, "board.json", page("Board")),
  };
  Object.assign(views, {
    plan: write(task.dir, "plan.json", page("Plan")),
    taskBoard: write(task.dir, "board.json", page("Task board")),
  });
  await until(() => host.state().views.length === 5, "the agents' and the shared views listed");
  const reply = host.entries("Mira").findLast(({ entry }) => (entry as any).message?.role === "assistant")!.entry.id;
  return {
    host,
    server,
    stateDir,
    views: views as typeof views & { plan: string; taskBoard: string },
    task,
    reply: `entry:Mira/${reply}`,
  };
}

test("a button in an agent's reply that opens view:/instruments/<file>.json opens the agent's own view; one that names no view is its author's to fix", async () => {
  const { server, stateDir } = await workspace({
    Mira: [
      say(
        `Updated.\n\n${fence(opener("view:/instruments/hn-front-page.json"))}\n\n${fence(opener("view:hn-frnt-page"))}`,
      ),
    ],
  });
  const browser = await launchBrowser();
  const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  // A disconnected read on the initial render must not be reported as an authoring error.
  const interrupted = tab.waitForEvent("requestfailed", (request) => request.url().includes("hn-front-page.json"));
  await tab.route("**/api/view?*hn-front-page.json*", (route) => route.abort(), { times: 1 });
  await tab.goto(server.launch());
  await tab.locator(".hostbar").waitFor();
  await tab.goto(new URL("/agent/Mira", server.url).href);
  await interrupted;
  await tab.locator(".log .inline-view button", { hasText: "Open the updated graphs" }).first().click();
  await tab.waitForURL(/\/view\/Mira\/hn-front-page$/);
  await tab.getByText("Front page", { exact: true }).waitFor();
  assert.equal(await tab.locator(".refusal").count(), 0);
  const fact = await until(
    () =>
      rows(
        stateDir,
        "SELECT body FROM messages WHERE kind = 'note' AND body LIKE 'The view entry:Mira/%#view=2 cannot be shown%'",
      )[0],
    "the author's fact",
  );
  assert.equal(
    rows(
      stateDir,
      "SELECT body FROM messages WHERE kind = 'note' AND body LIKE 'The view entry:Mira/%#view=1 cannot be shown%'",
    ).length,
    0,
  );
  assert.match(
    fact[0],
    /elements\/b\/on\/press\/params\/ref: No view named hn-frnt-page; nearest of \d+: hn-front-page/,
  );
});

test("a view reference is read from where it was written: by path, by name in any case and spacing, its own place first, then the shared home, then the one view of that name; several or none are refused with names", async () => {
  const { server, views, task, reply } = await workspace({ Mira: [say("ok")] });
  const token = await humanToken(server);
  const open = async (ref: string, from?: string) => {
    const response = await fetch(`${server.url}api/view?${new URLSearchParams({ ref, ...(from ? { from } : {}) })}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = (await response.json()) as {
      path?: string;
      agent?: string | null;
      task?: number | null;
      error?: string;
    };
    return body.error ?? `${body.agent ?? `task ${body.task}`} ${body.path}`;
  };
  const mira = `Mira ${views.front}`;
  for (const ref of [
    "view:/instruments/hn-front-page.json",
    "view:instruments/hn-front-page.json",
    "view:hn-front-page",
    "view:hn-front-page.json",
    "view:Hn Front Page",
    "view:HN_FRONT_PAGE.JSON",
  ])
    assert.equal(await open(ref, reply), mira, ref);
  assert.equal(await open(`view:${views.front}`), mira, "an absolute path, from anywhere");
  assert.equal(await open(`file:${views.front}@sha256:00#L1`), mira, "a file reference to a view file");
  assert.equal(await open("view:hn-front-page"), mira, "the one view of the name in the workspace");
  assert.equal(await open(`view:${views.plan}`), `task ${task.id} ${views.plan}`, "a task's view by its path");
  assert.equal(
    await open("view:board", views.plan),
    `task ${task.id} ${views.taskBoard}`,
    "a task view's own task first",
  );
  assert.equal(await open("view:board", reply), `workspace ${views.board}`, "then the shared home");
  assert.equal(
    await open("view:digest", reply),
    "View digest is ambiguous; it names each of Kai's digest.json and Sol's digest.json.",
  );
  assert.equal(await open("view:latency", reply), `Sol ${views.solOnly}`);
  assert.match(await open("view:hn-frnt-page", reply), /^No view named hn-frnt-page; nearest of \d+: hn-front-page, /);
});

test("the checker run by an agent refuses a written-out open of a view that does not exist, and passes one that names a view in any form", async () => {
  const block = (ref: string) => JSON.stringify(opener(ref)).replaceAll("'", "'\\''");
  const { host } = await workspace({
    Mira: [
      say("ok"),
      call("bash", { command: `echo '${block("view:hn-frnt-page")}' > bad.json && node ${check} --inline bad.json` }),
      call("bash", {
        command: `echo '${block("view:Hn Front Page")}' > good.json && node ${check} --inline good.json`,
      }),
      say("checked"),
    ],
  });
  await send(host, "Mira", "Check.");
  await settled(host);
  const results = host
    .entries("Mira")
    .filter(({ entry }) => (entry as any).message?.role === "toolResult")
    .map(({ entry }) => textOf((entry as any).message));
  assert.match(
    results.at(-2)!,
    /elements\/b\/on\/press\/params\/ref: No view named hn-frnt-page; nearest of \d+: hn-front-page[\s\S]*exited with code 1/,
  );
  assert.match(results.at(-1)!, /good\.json: can be shown[\s\S]*exited with code 0/);
});
