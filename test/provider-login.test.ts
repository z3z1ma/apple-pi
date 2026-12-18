import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { LoginState } from "../src/core/provider-login.ts";
import { humanToken, launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("Settings saves a literal key through Pi and makes its models selectable without restarting", async () => {
  const state = tempDir("apple-pi-login-");
  const before = process.env.FIREWORKS_API_KEY;
  delete process.env.FIREWORKS_API_KEY;
  try {
    const host = await startHost(state, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
    const server = await serve(host, 0, () => {});
    const page = await (await launchBrowser()).newPage();
    page.setDefaultTimeout(10000);
    const fireworks = () => host.models.find((row) => row.model.startsWith("fireworks/"));
    assert.equal(fireworks(), undefined);
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("combobox", { name: "Provider", exact: true }).selectOption("fireworks");
    await settings.getByRole("button", { name: "Use API key" }).click();
    const key = settings.getByLabel("Enter Fireworks API key");
    await key.fill("fixture-api-key");
    assert.equal(await key.getAttribute("type"), "password");
    await settings.getByRole("button", { name: "Continue" }).click();
    await settings.getByText("Credential saved for Fireworks.").waitFor();
    assert.equal(JSON.parse(readFileSync(join(state, "auth.json"), "utf8")).fireworks.key, "fixture-api-key");
    const model = fireworks()!.model;
    assert.ok(readFileSync(join(state, "models.tsv"), "utf8").includes(model));
    await host.setModel(host.state().trajectories[0]!.name, { model });
    assert.doesNotMatch(JSON.stringify(await host.login.list()), /fixture-api-key/);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /fixture-api-key/);
  } finally {
    if (before !== undefined) process.env.FIREWORKS_API_KEY = before;
  }
});

test("OAuth events and prompts stay with one owner session; callback supersedes manual input", async () => {
  const home = tempDir("apple-pi-login-");
  const { faux } = scriptedProvider({});
  const callback = Promise.withResolvers<void>();
  let aborted = false;
  faux.provider.auth.oauth = {
    name: "Example",
    async login(interaction, options) {
      assert.ok(options?.getDeviceId?.());
      interaction.notify({ type: "auth_url", url: "https://example.test/auth" });
      const manual = new AbortController();
      const pending = interaction
        .prompt({ type: "manual_code", message: "Paste callback", signal: manual.signal })
        .catch(() => {
          aborted = true;
        });
      await callback.promise;
      manual.abort();
      await pending;
      return { type: "oauth", access: "private-access", refresh: "private-refresh", expires: Date.now() + 3600000 };
    },
    async refresh(credential) {
      return credential;
    },
    async toAuth() {
      return { apiKey: "private-access" };
    },
  };
  const roster = join(home, "users.json");
  writeFileSync(
    roster,
    JSON.stringify({
      users: [
        { id: "alex", name: "Alex", role: "owner" },
        { id: "sam", name: "Sam" },
      ],
    }),
  );
  const previous = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(home, tempDir("apple-pi-work-"), faux).finally(() => {
    if (previous === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = previous;
  });
  const server = await serve(host, 0, () => {});
  const token = (id = "alex") => humanToken({ url: server.url, launch: () => server.launch(undefined, id, false) });
  const owner = await token();
  const post = (action: unknown, bearer = owner) =>
    fetch(`${server.url}api/provider-login`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}` },
      body: JSON.stringify(action),
    });
  const start = { action: "start", provider: "faux", method: "oauth" };
  assert.equal((await post(start, await token("sam"))).status, 403);
  const { id } = (await (await post(start)).json()) as LoginState;
  const poll = { action: "poll", id };
  assert.equal((await post(poll, await token())).status, 404);
  const read = async () => (await (await post(poll)).json()) as LoginState;
  const prompt = await until(async () => {
    const s = await read();
    return s.prompt && s;
  }, "manual prompt");
  assert.equal(prompt.events[0]?.type, "auth_url");
  assert.equal(prompt.prompt?.type, "manual_code");
  assert.equal(prompt.prompt?.signal, undefined);
  callback.resolve();
  const done = await until(async () => {
    const s = await read();
    return s.status !== "pending" && s;
  }, "callback");
  assert.equal(aborted, true);
  assert.equal(done.status, "complete");
  assert.doesNotMatch(JSON.stringify(done), /private-|example.test/);
  assert.equal((await post({ action: "answer", id, step: prompt.step, value: "too late" })).status, 409);
});

test("Pi's Codex method chooser cancels on Settings close without starting external auth", async () => {
  const host = await startHost(tempDir("apple-pi-login-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(10000);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("combobox", { name: "Provider", exact: true }).selectOption("openai-codex");
  await settings.getByRole("button", { name: /ChatGPT/ }).click();
  await settings.getByRole("combobox", { name: /Codex login method/ }).waitFor();
  const cancelled = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/provider-login") && response.request().postDataJSON().action === "cancel",
  );
  await settings.getByRole("button", { name: "Done" }).click();
  assert.equal((await cancelled).status(), 200);
  assert.equal((await host.login.list()).find((p) => p.id === "openai-codex")?.stored, undefined);
});
