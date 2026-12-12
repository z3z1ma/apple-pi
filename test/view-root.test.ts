import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { humanToken, launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

async function fixture() {
  const a = tempDir("project-a-");
  const b = tempDir("project-b-");
  const state = tempDir("project-host-");
  for (const root of [a, b]) writeFileSync(join(root, "notes.txt"), "identical");
  const host = await startHost(state, a, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const token = await humanToken(server);
  function request(route: string, root: string, body?: unknown) {
    const url = new URL(`api/${route}`, server.url);
    url.searchParams.set("root", root);
    return fetch(url, {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  }
  return { server, a, b, state, request };
}

test("Codebase search and directory pages distinguish concurrent roots", async () => {
  const { a, b, request } = await fixture();
  await Promise.all(
    [a, b].map(async (root, i) => {
      const marker = `project-marker-${i}.txt`;
      writeFileSync(join(root, marker), marker);
      const [listing, results] = await Promise.all([
        request("codebase/entries", root),
        request("codebase/search?q=marker", root),
      ]);
      assert.deepEqual((await results.json()).paths, [marker]);
      assert.deepEqual(
        (await listing.json()).entries.map((entry: { path: string }) => entry.path),
        ["notes.txt", marker],
      );
    }),
  );
});

test("identical bytes do not authorize saving to another or replaced root", async () => {
  const { a, b, state, request } = await fixture();
  const file = "codebase/file?path=notes.txt";
  const opened = await (await request(file, b)).json();
  const edit = { ...opened, text: "human draft" };
  for (const invalid of [state, "", ".", join(b, "missing")]) {
    assert.equal((await request("codebase/entries", invalid)).status, 400);
  }
  assert.equal((await request("codebase/file?path=../notes.txt", b)).status, 400);
  assert.equal((await request(file, a, edit)).status, 409);
  assert.equal(readFileSync(join(a, "notes.txt"), "utf8"), "identical");
  renameSync(b, join(a, "moved"));
  assert.equal((await request(file, b, edit)).ok, false);
  mkdirSync(b);
  writeFileSync(join(b, "notes.txt"), "identical");
  assert.equal((await request(file, b, edit)).status, 409);
  assert.equal(readFileSync(join(b, "notes.txt"), "utf8"), "identical");
});

test("split Codebase panes keep watches and pending saves on their original directories", async () => {
  const { a, b, server } = await fixture();
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1720, height: 950 } });
  page.setDefaultTimeout(15000);
  const address = new URL(server.launch(b));
  address.pathname = "/files";
  address.searchParams.set("file", "notes.txt");
  address.searchParams.set("panel", `route:/files?${new URLSearchParams({ root: a, file: "notes.txt" })}`);
  await page.goto(address.href);
  const right = page.frameLocator("iframe.workspace-pane");
  const editor = page.getByRole("textbox", { name: "notes.txt" });
  await right.getByRole("textbox", { name: "notes.txt" }).waitFor();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("only in b");
  await page.locator(".codebase-buffer-foot", { hasText: "Unsaved" }).waitFor();
  const paused = Promise.withResolvers<void>();
  const saving = Promise.withResolvers<string>();
  await page.route("**/api/codebase/file?*", async (route) => {
    if (route.request().method() === "POST") {
      saving.resolve(route.request().url());
      await paused.promise;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  assert.equal(new URL(await saving.promise).searchParams.get("root"), b);
  await page.getByRole("button", { name: "Floor", exact: true }).click();
  paused.resolve();
  await until(() => readFileSync(join(b, "notes.txt"), "utf8") === "only in b", "the original save");
  assert.equal(readFileSync(join(a, "notes.txt"), "utf8"), "identical");
  writeFileSync(join(a, "notes.txt"), "live change in a");
  await right.locator('.codebase-editor [data-line="1"]', { hasText: "live change in a" }).waitFor();
  await page.getByRole("button", { name: "Codebase", exact: true }).click();
  await page.locator('.codebase-editor [data-line="1"]', { hasText: "only in b" }).waitFor();
});

test("human terminals use an explicit path and shell cd never rebinds another view", async () => {
  const { a, b, request } = await fixture();
  const view = "private-terminal";
  assert.equal((await request("terminals", join(a, "missing"), { view })).ok, false);
  for (const root of [b, a]) {
    const opened = await request("terminals", root, { view });
    assert.equal(opened.status, 200);
    const { id } = await opened.json();
    const typed = await request(`terminals/${id}/input`, root, { view, data: "pwd -P > location.txt; cd /\n" });
    assert.equal(typed.ok, true);
    const file = join(root, "location.txt");
    await until(
      () => existsSync(file) && readFileSync(file, "utf8").trim() === realpathSync(root),
      "the terminal's pwd",
    );
  }
});
