import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Host } from "../src/host.ts";
import { LISTED } from "../src/names.ts";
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
  until,
} from "./harness.ts";

const retire = (host: Host, ...names: string[]) => host.call(null, "retire", { names });
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => assert.fail("not refused"),
    (error: Error) => error.message,
  );
const noteBodies = (stateDir: string) =>
  rows(stateDir, "SELECT body FROM messages WHERE kind = 'note' ORDER BY id").flat();
// Agents started by others, added as the store records them.
function seed(host: Host, tree: [name: string, startedBy: string | null][]) {
  for (const [name, by] of tree)
    host.store.addTrajectory(
      { id: randomUUID(), name, started_by: by && host.store.trajectory(by)!.id, cwd: host.cwd },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
}

test("detached spawns and forks survive retirement without losing their starter or inherited history", async () => {
  const state = tempDir("apple-pi-state-");
  const cwd = tempDir("apple-pi-work-");
  const start = () => startHost(state, cwd, scriptedProvider({ Kit: [say("Ready.")] }).faux);
  let host = await start();
  try {
    await host.call("Mira", "spawn", { name: "Kit", message: "Prepare." });
    await settled(host);
    const kit = host.store.requireTrajectory("Kit");
    const entry = host.entries("Kit").at(-1)!.entry.id;
    await host.call("Kit", "spawn", { name: "Rex", message: "", detach: true });
    await host.call("Kit", "fork", { name: "Ada", from: "Kit", entry, message: "", detach: true });
    await host.call("Kit", "spawn", { name: "Sol", message: "", detach: false });
    await host.call("Rex", "spawn", { name: "Leo", message: "" });
    const info = (name: string) => host.state().trajectories.find((t) => t.name === name)!;
    assert.equal(info("Ada").parent, null);
    assert.equal(info("Rex").started_by, null);
    await host.stop();
    host = await start();
    await host.stopTrajectory("Kit");
    assert.ok(info("Sol").held);
    for (const name of ["Rex", "Ada"]) {
      assert.ok(info(name).detached && !info(name).held);
      assert.equal(host.store.requireTrajectory(name).started_by, kit.id);
    }
    await retire(host, "Kit");
    assert.equal(host.store.trajectory("Sol"), undefined);
    assert.equal(info("Leo").started_by, "Rex");
    assert.equal(host.store.requireTrajectory("Ada").parent_id, kit.id);
    assert.ok(host.entries("Ada").some((e) => e.entry.id === entry));
  } finally {
    await host.stop();
  }
});

test("a human detachment survives restart, cuts guarded retirement and Stop, and never follows a reused name", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const start = () => startHost(stateDir, work, scriptedProvider({}).faux);
  let host = await start();
  try {
    seed(host, [
      ["Kit", "Mira"],
      ["Rex", "Kit"],
      ["Ada", "Rex"],
    ]);
    const info = (name: string) => host.state().trajectories.find((t) => t.name === name)!;
    const [kit, rex, ada] = [info("Kit"), info("Rex"), info("Ada")];
    const mark = (actor: string | null, relation: string) =>
      host.call(actor, "link", { from: "human", relation, to: `trajectory:${rex.id}` });
    const guarded = (expected_ids: string[]) => host.call(null, "retire", { names: ["Kit"], expected_ids });
    await mark("Rex", "detached");
    assert.equal(info("Rex").detached, false);
    await mark(null, "lifted"); // Legacy human decision.
    await mark("Rex", "nested");
    assert.match(await refusal(guarded([kit.id, rex.id, ada.id])), /agents to retire changed/);
    assert.match(await refusal(mark(null, "nested")), /permanent/);
    await host.stop();
    host = await start();
    assert.equal(info("Rex").detached, true);
    assert.equal(info("Rex").started_by, null);
    await host.stopTrajectory("Kit");
    assert.ok(info("Kit").held);
    assert.ok(!info("Rex").held && !info("Ada").held);
    await host.call(null, "stop", { names: ["Kit", "Rex"] });
    assert.ok(info("Ada").held);
    assert.equal((await guarded([kit.id])).text, "Retired Kit.");
    seed(host, [["Kit", null]]);
    assert.equal(info("Rex").started_by, null);
    assert.equal(info("Rex").starterRetired, undefined);
    assert.equal(host.store.trajectory("Rex")!.started_by, kit.id);
    assert.equal(info("Ada").started_by, "Rex");
    assert.match(await refusal(host.call("Rex", "send", { to: ["Kit"], message: "Hi" })), /until the human writes/);
    assert.match(await refusal(host.call("Kit", "retire", { names: ["Rex"] })), /you did not start Rex/);
    const notes = noteBodies(stateDir);
    await retire(host, "Rex");
    assert.deepEqual(noteBodies(stateDir), notes, "no notice to the retired starter or its replacement");
    assert.equal(host.store.trajectory("Ada"), undefined);
    seed(host, [["Rex", "Kit"]]);
    assert.equal(info("Rex").detached, false);
  } finally {
    await host.stop();
  }
});

test("explicit retirement roots inside detached branches remain in reach even alongside an ancestor", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    seed(host, [
      ["Kit", "Mira"],
      ["Rex", "Kit"],
      ["Ada", "Rex"],
      ["Sol", "Kit"],
    ]);
    for (const name of ["Rex", "Sol"])
      await host.call(null, "link", { from: "human", relation: "detached", to: `trajectory:${name}` });
    await host.call("Mira", "stop", { names: ["Kit", "Ada"] });
    assert.ok(host.store.trajectory("Ada")!.held);
    assert.ok(!host.store.trajectory("Rex")!.held && !host.store.trajectory("Sol")!.held);
    await host.call("Mira", "retire", { names: ["Kit", "Ada", "Sol"] });
    assert.deepEqual(
      host.state().trajectories.map((t) => t.name),
      ["Mira", "Rex"],
    );
  } finally {
    await host.stop();
  }
});

test("retiring an agent reaches three levels below it, and is refused as a whole while one of them runs a command", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Ada: [call("monitor", { command: "sleep 30" }), say("Running.")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    seed(host, [
      ["Kit", "Mira"],
      ["Rex", "Kit"],
      ["Ada", "Rex"],
      ["Sol", null],
    ]);
    await send(host, "Ada", "Run it.");
    await settled(host);
    const [command] = rows(stateDir, "SELECT id FROM commands WHERE state = 'running'")[0]!;
    assert.equal(
      await refusal(retire(host, "Kit")),
      `1 agent in reach is not at rest: Ada (command ${command} running); nothing was retired.`,
    );
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM trajectories WHERE retired_at IS NOT NULL"), [[0]]);

    await host.stopTrajectory("Kit");
    assert.equal(
      (await retire(host, "Kit")).text,
      "Retired Kit and the agents it started directly or indirectly (Rex and Ada).",
    );
    assert.deepEqual(
      host.state().trajectories.map((t) => t.name),
      ["Mira", "Sol"],
    );
    assert.deepEqual(
      rows(stateDir, "SELECT name FROM trajectories WHERE retired_at IS NOT NULL ORDER BY created_at").flat(),
      ["Kit", "Rex", "Ada"],
    );
    assert.equal(
      noteBodies(stateDir).at(-1),
      "The human retired Kit and the agents it started directly or indirectly (Rex and Ada).",
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, d.wake FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE d.message_id = (SELECT max(id) FROM messages)",
      ),
      [["Mira", 0]],
      "Mira, who started Kit, is told without being woken",
    );
    assert.equal(requests.Mira, undefined);
  } finally {
    await host.stop();
  }
});

test("an agent stops and retires agents it started, and is refused for itself, an agent that started it and a stranger", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Rex: [say("Here.")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    seed(host, [
      ["Kit", "Mira"],
      ["Rex", "Kit"],
      ["Ada", "Rex"],
      ["Sol", null],
    ]);
    const help = await (
      await fetch(`${server.url}api/ops`, { headers: { authorization: `Bearer ${await humanToken(server)}` } })
    ).text();
    assert.match(help, /^stop \{names: string\[\]\}\n {2}Stop the named agents/m);
    assert.match(help, /^retire \{names: string\[\], expected_ids\?: string\[\]\}\n {2}Retire the named agents/m);

    for (const [name, fact] of [
      ["Kit", "Kit is you"],
      ["Mira", "Mira started you"],
      ["Sol", "you did not start Sol"],
    ])
      for (const act of ["stop", "retire"])
        assert.equal(
          await refusal(host.call("Kit", act, { names: [name] })),
          `An agent ${act}s only the agents it started directly or indirectly, and ${fact}; nothing was ${act === "stop" ? "stopped" : "retired"}.`,
        );

    assert.equal(
      (await host.call("Kit", "stop", { names: ["Rex"] })).text,
      "Stopped Rex and the agents it started directly or indirectly (Ada).",
    );
    assert.equal(
      noteBodies(stateDir).at(-1),
      "Kit stopped Rex and the agents it started directly or indirectly (Ada).",
    );
    assert.equal(
      await refusal(host.call("Rex", "send", { to: ["Kit"], message: "hi" })),
      "Kit stopped Rex, and Rex stays stopped until Kit or the human writes to it; nothing was done.",
    );
    await host.call("Sol", "send", { to: ["Rex"], wake: true, message: "Go." });
    assert.deepEqual(
      host
        .state()
        .trajectories.filter((t) => t.held)
        .map((t) => t.name)
        .sort(),
      ["Ada", "Rex"],
      "a stranger's message does not release Kit's hold",
    );
    await host.call("Kit", "send", { to: ["Rex"], wake: true, message: "Go on." });
    await settled(host);
    assert.deepEqual(
      host
        .state()
        .trajectories.filter((t) => t.held)
        .map((t) => t.name),
      ["Ada"],
      "the stopper's message releases the one it reaches",
    );
    assert.equal(requests.Rex!.length, 1);

    assert.equal((await host.call("Kit", "retire", { names: ["Ada"] })).text, "Retired Ada.");
    assert.equal((await host.call("Kit", "retire", { names: ["Rex"] })).text, "Retired Rex.");
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, m.body FROM deliveries d JOIN messages m ON m.id = d.message_id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.body LIKE '%retired%'",
      ),
      [["Rex", "Kit retired Ada."]],
      "the acting agent is not told what its own result says",
    );
    assert.deepEqual(rows(stateDir, "SELECT name FROM script_calls ORDER BY id").flat().slice(-2), [
      "retire",
      "retire",
    ]);
  } finally {
    await server.close();
    await host.stop();
  }
});

test("after a retire the name starts a new agent and send reaches it, while old links, message references and entry references resolve to the retired agent's id and open its record", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({ Kit: [say("Old Kit."), say("New Kit.")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "spawn", { name: "Kit", message: "Hello." });
    await settled(host);
    const old = host.store.trajectory("Kit")!;
    const {
      seq,
      entry: { id: entry },
    } = host.entries("Kit").at(-1)!;
    await host.call(null, "link", { from: "trajectory:Kit", relation: "wrote", to: `entry:Kit/${entry}` });
    await send(host, "Mira", `See entry:Kit/${entry} by trajectory:Kit.`);
    await settled(host);
    await retire(host, "Kit");

    assert.equal(await refusal(send(host, "Kit", "Anyone?")), "No trajectory named Kit; nearest of 1: Mira.");
    assert.equal(
      await refusal(host.call(null, "fork", { name: "Kat", from: "Kit", entry, message: "" })),
      "No trajectory named Kit; nearest of 1: Mira.",
    );

    await host.call(null, "spawn", { name: "kit", message: "Hello again." });
    await settled(host);
    const fresh = host.store.trajectory("Kit")!;
    assert.notEqual(fresh.id, old.id);
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT trajectory_id FROM deliveries WHERE message_id = (SELECT max(id) FROM messages WHERE kind = 'message')",
      ).flat(),
      [fresh.id],
    );
    assert.deepEqual(rows(stateDir, "SELECT from_agent, to_agent FROM links WHERE relation = 'wrote'"), [
      [old.id, old.id],
    ]);
    assert.deepEqual(rows(stateDir, "SELECT to_ref, to_agent FROM links WHERE relation = 'cites' ORDER BY to_ref"), [
      [`entry:Kit/${entry}`, old.id],
      ["trajectory:Kit", old.id],
    ]);
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT name, id, retired_at IS NOT NULL FROM trajectories WHERE name = 'Kit' ORDER BY created_at",
      ),
      [
        ["Kit", old.id, 1],
        ["kit", fresh.id, 0],
      ],
      "two holders of one name are told apart",
    );

    // A handoff written after the name was reused still points to the entry's original owner.
    await host.call(null, "send", {
      task: (await host.call(null, "task_create", { title: "Historical handoff" })).id,
      message: "Prior result.",
      refs: [`entry:Kit/${entry}`, `trajectory:${old.id}`],
    });
    assert.deepEqual(
      rows(stateDir, "SELECT to_ref, to_agent FROM links WHERE relation = 'cites' ORDER BY id DESC LIMIT 2"),
      [
        [`trajectory:${old.id}`, old.id],
        [`entry:Kit/${entry}`, old.id],
      ],
    );

    const token = await humanToken(server);
    const get = async (path: string) =>
      (await fetch(`${server.url}api/${path}`, { headers: { authorization: `Bearer ${token}` } })).json();
    assert.deepEqual(await get(`entries/${encodeURIComponent(`Kit/${entry}`)}`), {
      trajectory: "Kit",
      id: old.id,
      retired_at: host.store.trajectoryById(old.id)!.retired_at,
      seq,
    });
    assert.equal(
      (await get(`trajectories/${old.id}/entries`)).at(-1).entry.id,
      entry,
      "the retired record opens by id",
    );
    assert.equal((await get(`trajectories/${old.id}`)).retired_at !== null, true);
    assert.equal((await get("trajectories/Kit")).id, fresh.id, "the name opens its holder now");
    assert.deepEqual(
      (await get("trajectories/Kit/entries")).map((e: { entry: { id: string } }) => e.entry.id),
      host.entries(fresh.id).map((e) => e.entry.id),
    );
  } finally {
    await server.close();
    await host.stop();
  }
});

test("names come back oldest first: never-held listed names, then the listed name retired longest ago, then built names; a starter may give a retired name", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    for (let i = 0; i < LISTED.length - 1; i++) await host.call(null, "spawn", { message: "" });
    assert.equal(host.state().trajectories.length, LISTED.length);
    const built = (await host.call(null, "spawn", { message: "" })).name as string;
    assert.match(built, /^[BDFGKLMNPRSTVZ][aeiou]([bdfgklmnprstvz][aeiou])+[nlr]?$/);
    const word = built.toLowerCase();
    for (let i = 2; i + 1 < word.length; i += 2)
      assert.ok(word[i] !== word[i - 2] && word[i + 1] !== word[i - 1], built);

    for (const name of [LISTED[500]!, LISTED[3]!, LISTED[200]!]) {
      await retire(host, name);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal((await host.call(null, "spawn", { message: "" })).name, LISTED[500]);
    assert.equal(
      (await host.call(null, "spawn", { name: LISTED[200], message: "" })).text,
      `Created ${LISTED[200]}; it is idle until a message reaches it.`,
    );
    assert.equal((await host.call(null, "spawn", { message: "" })).name, LISTED[3]);
    assert.notEqual(
      (await host.call(null, "spawn", { message: "" })).name,
      built,
      "no listed name is free, so the next built name",
    );
  } finally {
    await host.stop();
  }
});

test("a retired agent's directory and owned views are gone, its record answers introspect, and a requester waiting on it gets one fact without being woken", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("send", { request: "Kit", message: "Review this?" }), say("Asked."), say("Kit did not answer.")],
    Kit: [say("Later.")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await host.call(null, "spawn", { name: "Kit", message: "" });
    const kit = host.store.trajectory("Kit")!;
    const dir = join(host.agentsRoot, kit.id);
    mkdirSync(join(dir, "instruments"), { recursive: true });
    writeFileSync(
      join(dir, "instruments", "board.json"),
      JSON.stringify({ root: "r", elements: { r: { type: "Text", props: { text: "hi" }, children: [] } } }),
    );
    await until(() => host.state().views.some((v) => v.trajectory === kit.id), "Kit's view to be listed");
    await send(host, "Mira", "Ask Kit.");
    await settled(host);
    const asked = requests.Mira!.length;
    const [request] = rows(stateDir, "SELECT id FROM messages WHERE is_request")[0]!;

    await retire(host, "Kit");
    assert.equal(existsSync(dir), false);
    await until(() => !host.state().views.length, "the view to leave the state");
    const { text } = await host.call(null, "introspect", {
      query:
        "SELECT name, retired_at IS NOT NULL, (SELECT count(*) FROM entries WHERE trajectory_id = t.id) FROM trajectories t WHERE id = ?",
      params: [kit.id],
    });
    assert.deepEqual(JSON.parse(text).rows, [["Kit", 1, host.store.entries(kit.id).length]]);
    assert.deepEqual(
      rows(
        stateDir,
        `SELECT m.body, d.wake FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE d.trajectory_id = '${host.store.trajectory("Mira")!.id}' AND m.kind = 'note' ORDER BY m.id`,
      ),
      [
        [
          `Kit ended its run and sent you nothing since you woke it. Its final reply, entry:Kit/${host.store.entries(kit.id).at(-1)!.entry.id}:\n\nLater.`,
          1,
        ],
        [`The human retired Kit. Request ${request} now has no responder.`, 0],
      ],
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(requests.Mira!.length, asked, "Mira was not woken");
  } finally {
    await host.stop();
  }
});

test("the human retires an agent from its record's Manage agent menu, confirms the descendant reach, and lands on the read-only record the palette also finds", async () => {
  const { faux } = scriptedProvider({ Kit: [say("Kit's last words.")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Kit", message: "Hello." });
    seed(host, [["Rex", "Kit"]]);
    await settled(host);
    const kit = host.store.trajectory("Kit")!;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav.score").waitFor();
    await page.goto(`${server.url}agent/Kit`);
    await page.getByRole("button", { name: "Manage agent" }).click();
    await page
      .locator(".manage-agent-menu")
      .getByRole("button", { name: /^Retire/ })
      .click();
    await page
      .locator("dialog.confirm", { hasText: "Kit and the 1 it started" })
      .getByRole("button", { name: "Retire" })
      .click();
    await page.waitForURL(`${server.url}agent/${kit.id}`);
    await page.locator(".record-head .head-facts", { hasText: "retired" }).waitFor();
    await page.getByText("Kit's last words.").waitFor();
    assert.equal(await page.locator(".record-head .btn.stop").count(), 0);
    assert.equal(await page.locator('.composer .recipient[data-name="Kit"]').count(), 0);
    assert.deepEqual(
      host.state().trajectories.map((t) => t.name),
      ["Mira"],
    );

    await page.keyboard.press("Meta+k");
    await page.keyboard.type("Kit");
    await page
      .locator(".palette li", { hasText: /retired \d{4}-\d\d-\d\d/ })
      .first()
      .waitFor();
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("single retirement confirms consequences, allows a held idle agent with a pending message, and preserves its record", async () => {
  const { faux } = scriptedProvider({ Kit: [say("Keep this transcript.")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Kit", message: "Hello." });
    await settled(host);
    await host.stopTrajectory("Kit");
    await host.call("Mira", "send", { to: ["Kit"], wake: true, message: "Pending while held." });
    const kit = host.state().trajectories.find((t) => t.name === "Kit")!;
    assert.equal(kit.state, "idle");
    assert.equal(kit.held, true);
    assert.equal(kit.pending, 1);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav.score").waitFor();
    await page.goto(`${server.url}agent/Kit`);
    const manage = page.getByRole("button", { name: "Manage agent" });
    const button = page.locator(".manage-agent-menu").getByRole("button", { name: /^Retire/ });
    for (const verb of ["Cancel", "Retire"]) {
      await manage.click();
      await button.click();
      const modal = page.locator("dialog.confirm", { hasText: "Retire Kit?" });
      await modal.getByText(/will never run again/).waitFor();
      await modal.getByText(/directory .* is deleted/).waitFor();
      await modal.getByText(/transcript remains searchable and readable/).waitFor();
      await modal.getByRole("button", { name: verb, exact: true }).click();
      if (verb === "Cancel") assert.equal(host.store.trajectory("Kit")?.id, kit.id);
    }
    await page.waitForURL(`${server.url}agent/${kit.id}`);
    await page.getByText("Keep this transcript.").waitFor();
    assert.equal(host.store.trajectory("Kit"), undefined);
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("retirement explains active descendant blockers and surfaces a host refusal if one starts while confirming", async () => {
  const { faux } = scriptedProvider({ Rex: [call("monitor", { command: "sleep 30" }), say("Running.")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    seed(host, [
      ["Kit", "Mira"],
      ["Rex", "Kit"],
    ]);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav.score").waitFor();
    await page.goto(`${server.url}agent/Kit`);
    const manage = page.getByRole("button", { name: "Manage agent" });
    const button = page.locator(".manage-agent-menu").getByRole("button", { name: /^Retire/ });
    await manage.click();
    await button.click();
    await send(host, "Rex", "Run a command.");
    await settled(host);
    await page.locator("dialog.confirm").getByRole("button", { name: "Retire", exact: true }).click();
    await page.locator(".refusal", { hasText: /Rex \(command .* running\); nothing was retired/ }).waitFor();
    await manage.click();
    await button.getByText(/Rex \(command .* running\)/).waitFor();
    assert.equal(await button.getAttribute("aria-disabled"), "true");
    assert.ok(host.store.trajectory("Kit"));
    assert.ok(host.store.trajectory("Rex"));
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("the record's Manage agent menu distinguishes reversible archive and restore from permanent retire", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Kit", message: "" });
    const kit = host.store.trajectory("Kit")!;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(server.launch());
    await page.locator("nav.score").waitFor();
    await page.goto(`${server.url}agent/Kit`);
    const manage = page.getByRole("button", { name: "Manage agent" });
    const menu = page.locator(".manage-agent-menu");
    await manage.click();
    await menu.getByRole("button", { name: "Leave", exact: true }).click();
    assert.equal(host.store.trajectory("Kit")?.id, kit.id, "archive does not retire the agent");
    await manage.click();
    await menu.getByRole("button", { name: "Restore", exact: true }).click();
    await manage.click();
    await menu.getByRole("button", { name: "Leave", exact: true }).waitFor();
    await menu.getByRole("button", { name: "Retire", exact: true }).waitFor();
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("guarded retirement refuses stale confirmation for a replacement name or a changed descendant set", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    seed(host, [["Kit", "Mira"]]);
    const initial = host.store.trajectory("Kit")!;
    const guarded = (expected_ids: string[]) => host.call(null, "retire", { names: ["Kit"], expected_ids });
    const changed = "The agents to retire changed; nothing was retired. Review and confirm again.";
    await retire(host, "Kit");
    seed(host, [["Kit", "Mira"]]);
    const replacement = host.store.trajectory("Kit")!;
    assert.notEqual(replacement.id, initial.id);
    assert.equal(await refusal(guarded([initial.id])), changed);
    assert.equal(host.store.trajectory("Kit")?.id, replacement.id);
    seed(host, [["Rex", "Kit"]]);
    const child = host.store.trajectory("Rex")!;
    assert.equal(await refusal(guarded([replacement.id])), changed);
    assert.ok(host.store.trajectory("Kit"));
    assert.ok(host.store.trajectory("Rex"));
    assert.match((await guarded([child.id, replacement.id])).text, /^Retired Kit/);
    assert.equal(host.store.trajectory("Kit"), undefined);
    assert.equal(host.store.trajectory("Rex"), undefined);
  } finally {
    await host.stop();
  }
});

test("a retirement confirmation cannot silently include a descendant created while the modal is open", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    seed(host, [["Kit", "Mira"]]);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav.score").waitFor();
    await page.goto(`${server.url}agent/Kit`);
    await page.getByRole("button", { name: "Manage agent" }).click();
    await page
      .locator(".manage-agent-menu")
      .getByRole("button", { name: /^Retire/ })
      .click();
    const modal = page.locator("dialog.confirm", { hasText: "Retire Kit?" });
    await modal.waitFor();
    seed(host, [["Rex", "Kit"]]);
    await modal.getByRole("button", { name: "Retire", exact: true }).click();
    await page.locator(".refusal", { hasText: "The agents to retire changed; nothing was retired." }).waitFor();
    assert.ok(host.store.trajectory("Kit"));
    assert.ok(host.store.trajectory("Rex"));
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("a lost retirement response tells the human to check the record before retrying", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    seed(host, [["Kit", "Mira"]]);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav.score").waitFor();
    await page.goto(`${server.url}agent/Kit`);
    await page.route("**/api/ops/retire", (route) => route.abort());
    await page.getByRole("button", { name: "Manage agent" }).click();
    await page
      .locator(".manage-agent-menu")
      .getByRole("button", { name: /^Retire/ })
      .click();
    await page.locator("dialog.confirm").getByRole("button", { name: "Retire", exact: true }).click();
    await page
      .locator(".refusal", { hasText: "Could not confirm retirement; check the current record before retrying." })
      .waitFor();
    assert.ok(host.store.trajectory("Kit"));
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});
