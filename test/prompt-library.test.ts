import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spellbook } from "../src/core/spellbook.ts";
import { getPrompt, listPrompts } from "../src/prompt-library.ts";
import { humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("each core spell has one unambiguous slash name per language, including across legacy names", () => {
  const owner = new Map(Object.keys(spellbook).map((name) => [name, name]));
  for (const [id, { shelf, names }] of Object.entries(spellbook)) {
    assert.ok(shelf.trim(), id);
    assert.deepEqual(Object.keys(names).sort(), ["concepts", "conversation", "magic", "verbs"]);
    assert.equal(new Set(Object.values(names)).size, 4, id);
    for (const name of Object.values(names)) {
      assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, id);
      assert.equal(owner.get(name) ?? id, id, `/${name} must identify just one spell`);
      owner.set(name, id);
    }
  }
});

test("prompt discovery uses direct Markdown children in all four scopes, retains scope and reads current literal bodies", () => {
  const home = tempDir("apple-pi-home-");
  const workspace = tempDir("apple-pi-workspace-");
  const stateDir = tempDir("apple-pi-state-");
  const core = listPrompts(workspace, stateDir, home);
  assert.deepEqual(core.map((entry) => entry.name).sort(), Object.keys(spellbook).sort());
  assert.ok(core.some((entry) => entry.name === "context-ablation"));
  assert.ok(core.some((entry) => entry.name === "architecture-convergence"));
  assert.ok(core.some((entry) => entry.name === "agent-proof"));
  for (const name of ["review-loop", "modernize", "watch-pr", "resume-work"]) {
    assert.ok(
      core.some((entry) => entry.name === name),
      name,
    );
  }
  assert.ok(core.every((entry) => entry.source === "core" && entry.description));
  for (const entry of core) {
    const prompt = getPrompt(workspace, entry.id, stateDir, home);
    assert.ok(prompt?.text.trim(), entry.id);
    assert.equal(prompt?.description, entry.description);
  }
  assert.equal(getPrompt(workspace, "core:../review.md", stateDir, home), undefined);
  const personal = join(home, ".pi", "agent", "prompts");
  const project = join(workspace, ".pi", "prompts");
  const state = join(stateDir, "prompts");
  mkdirSync(personal, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "review.md"), "State review");
  symlinkSync(join(personal, "review.md"), join(state, "link.md"));
  mkdirSync(join(project, "nested"), { recursive: true });
  writeFileSync(join(personal, "review.md"), '---\ndescription: "Personal review"\n---\nReview $1 and $ARGUMENTS.');
  writeFileSync(join(project, "review.md"), "\nProject review\n\nMore details.\n");
  writeFileSync(join(project, "nested", "other.md"), "not discovered");
  writeFileSync(join(project, "other.txt"), "not discovered");
  writeFileSync(join(project, "invalid.md"), Buffer.from([255]));
  writeFileSync(join(project, "malformed.md"), "---\ndescription: [\n---\nBad YAML");
  writeFileSync(join(project, "large.md"), "X".repeat(256 * 1024 + 1));
  symlinkSync(join(personal, "review.md"), join(project, "link.md"));
  const all = listPrompts(workspace, stateDir, home);
  assert.deepEqual(
    all.filter((entry) => entry.source === "core"),
    core,
  );
  const entries = all.filter((entry) => entry.source !== "core");
  assert.deepEqual(entries, [
    { id: "personal:review.md", name: "review", description: "Personal review", source: "personal" },
    { id: "workspace:review.md", name: "review", description: "Project review", source: "workspace" },
    { id: "state:review.md", name: "review", description: "State review", source: "state" },
  ]);
  assert.deepEqual(getPrompt(workspace, entries[0]!.id, stateDir, home), {
    ...entries[0],
    text: "Review $1 and $ARGUMENTS.",
  });
  assert.deepEqual(getPrompt(workspace, entries[1]!.id, stateDir, home), {
    ...entries[1],
    text: "\nProject review\n\nMore details.\n",
  });
  assert.deepEqual(getPrompt(workspace, entries[2]!.id, stateDir, home), { ...entries[2], text: "State review" });
  assert.equal(getPrompt(workspace, "state:../review.md", stateDir, home), undefined);
  assert.equal(getPrompt(workspace, "state:link.md", stateDir, home), undefined);
  assert.equal(getPrompt(workspace, "workspace:../review.md", stateDir, home), undefined);
  assert.equal(getPrompt(workspace, "workspace:link.md", stateDir, home), undefined);
  writeFileSync(join(project, "review.md"), "Updated");
  assert.equal(getPrompt(workspace, entries[1]!.id, stateDir, home)?.text, "Updated");
  rmSync(join(project, "review.md"));
  assert.equal(getPrompt(workspace, entries[1]!.id, stateDir, home), undefined);
});

test("prompt API is an explicit authenticated human read, with no ambient or automatic expansion", async () => {
  const workspace = tempDir("apple-pi-workspace-");
  const stateDir = tempDir("apple-pi-state-");
  const project = join(workspace, ".pi", "prompts");
  const state = join(stateDir, "prompts");
  mkdirSync(project, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "review #1.md"), "A unique state prompt body.");
  writeFileSync(join(project, "review #1.md"), "---\ndescription: Example\n---\nA unique reusable prompt body.");
  const { faux, requests } = scriptedProvider({ Mira: [say("done")] });
  const host = await startHost(stateDir, workspace, faux);
  const server = await serve(host, 0, () => {});
  try {
    const token = await humanToken(server);
    const get = (path: string) =>
      fetch(`${server.url}api/prompts${path}`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await fetch(`${server.url}api/prompts`)).status, 401);
    const list = await (await get("")).json();
    assert.deepEqual(
      (list as ReturnType<typeof listPrompts>).filter((entry) => entry.source === "core"),
      listPrompts(workspace, stateDir).filter((entry) => entry.source === "core"),
    );
    const coreEntry = await get(`/${encodeURIComponent("core:review.md")}`);
    assert.equal(coreEntry.status, 200);
    assert.deepEqual(await coreEntry.json(), getPrompt(workspace, "core:review.md", stateDir));
    assert.deepEqual(
      (list as ReturnType<typeof listPrompts>).filter((entry) => entry.source === "workspace"),
      [{ id: "workspace:review #1.md", name: "review #1", description: "Example", source: "workspace" }],
    );
    assert.deepEqual(
      (list as ReturnType<typeof listPrompts>).filter((entry) => entry.source === "state"),
      [{ id: "state:review #1.md", name: "review #1", description: "A unique state prompt body.", source: "state" }],
    );
    const stateEntry = await get(`/${encodeURIComponent("state:review #1.md")}`);
    assert.equal(stateEntry.status, 200);
    assert.equal(((await stateEntry.json()) as { text: string }).text, "A unique state prompt body.");
    const entry = await get(`/${encodeURIComponent("workspace:review #1.md")}`);
    assert.equal(entry.status, 200);
    assert.equal(((await entry.json()) as { text: string }).text, "A unique reusable prompt body.");
    assert.equal((await get(`/${encodeURIComponent("workspace:../secret.md")}`)).status, 404);
    const other = tempDir("apple-pi-other-");
    const alternate = join(other, ".pi", "prompts");
    mkdirSync(alternate, { recursive: true });
    writeFileSync(join(alternate, "review #1.md"), "Second project marker");
    const scope = `?root=${encodeURIComponent(other)}`;
    const otherList = (await (await get(scope)).json()) as ReturnType<typeof listPrompts>;
    assert.deepEqual(
      otherList.filter((item) => item.source === "workspace").map((item) => item.description),
      ["Second project marker"],
    );
    assert.ok(otherList.some((item) => item.source === "state" && item.name === "review #1"));
    const path = `/${encodeURIComponent("workspace:review #1.md")}`;
    assert.equal(((await (await get(path + scope)).json()) as { text: string }).text, "Second project marker");
    rmSync(other, { recursive: true });
    assert.equal((await get(path + scope)).status, 400, "missing project does not read the default project");
    assert.equal((await get("?root=relative")).status, 400);
    assert.equal(requests.Mira?.length ?? 0, 0);
    await send(host, "Mira", "/review #1");
    await settled(host);
    assert.doesNotMatch(JSON.stringify(requests.Mira), /A unique reusable prompt body/);
    assert.doesNotMatch(JSON.stringify(requests.Mira), /A unique state prompt body/);
    assert.match(JSON.stringify(requests.Mira), /\/review #1/);
  } finally {
    await server.close();
    await host.stop();
  }
});
