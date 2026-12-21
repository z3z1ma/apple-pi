import { execFileSync } from "node:child_process";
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
  await page.getByRole("button", { name: "Time", exact: true }).click();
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

test("the project picker links Codebase and Git in either pane without retargeting drafts", async () => {
  const home = realpathSync(tempDir("projects-"));
  const repo = join(home, "Orchard & Co");
  const nested = join(repo, "client");
  mkdirSync(nested, { recursive: true });
  for (const dir of ["Design", "Documents", "Notes", "Sandbox", ".hidden"]) mkdirSync(join(home, dir));
  execFileSync("git", ["init", "-q", "--initial-branch=main"], { cwd: repo });
  writeFileSync(join(home, "draft.txt"), "original");
  writeFileSync(join(nested, "index.ts"), "// client");
  writeFileSync(join(repo, "sibling.txt"), "outside the editor");
  const host = await startHost(tempDir("project-host-"), home, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1720, height: 950 } });
  page.setDefaultTimeout(7000);
  const address = new URL(server.launch(home));
  address.pathname = "/files";
  address.searchParams.set("file", "draft.txt");
  await page.goto(address.href);
  const editor = page.getByRole("textbox", { name: "draft.txt" });
  await editor.click();
  await page.keyboard.insertText("draft ");
  const trigger = page.getByRole("button", { name: /Change project folder:/ });
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "Open project folder" });
  const folders = picker.getByRole("group", { name: "Folders" });
  await folders.getByText("Design").waitFor();
  assert.equal(await folders.getByText(".hidden").count(), 0);
  await picker.getByLabel("Hidden").check();
  await folders.getByText(".hidden").click();
  await picker.getByRole("button", { name: "Up one folder" }).click();
  await folders.getByText("Design").waitFor();
  await picker.getByText("Cancel").click();
  assert.equal(await trigger.getAttribute("aria-label"), `Change project folder: ${home}`);
  await page.locator(".codebase-bar").getByText("Changes", { exact: true }).click();
  const split = page.frameLocator("iframe.workspace-pane");
  const other = split.getByRole("button", { name: /Change project folder:/ });
  await other.click();
  const right = split.getByRole("dialog", { name: "Open project folder" });
  await right.getByRole("searchbox").fill("orch");
  await right.getByText("Orchard & Co", { exact: true }).click();
  await right.getByText("client", { exact: true }).click();
  await right.getByRole("button", { name: "Open folder", exact: true }).click();
  await page.locator('[data-item-path="index.ts"]').waitFor();
  await split.getByText("Whole repo: Orchard & Co").waitFor();
  await split.getByRole("button", { name: "Stage sibling.txt", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("file"), null);
  assert.equal(await trigger.getAttribute("aria-label"), `Change project folder: ${nested}`);
  await trigger.click();
  await picker.getByText("Launch folder").click();
  await picker.getByRole("button", { name: "Open folder", exact: true }).click();
  await page.locator(".codebase-buffer-foot", { hasText: "Unsaved" }).waitFor();
  await split.getByRole("button", { name: `Change project folder: ${home}` }).waitFor();
  assert.equal(readFileSync(join(home, "draft.txt"), "utf8"), "original");
  await page.goBack();
  await page.locator('[data-item-path="index.ts"]').waitFor();
  await split.getByText("Whole repo: Orchard & Co").waitFor();
  await page.getByRole("button", { name: "Time", exact: true }).click();
  await page.getByRole("region", { name: "Go to" }).getByRole("button", { name: "Git changes", exact: true }).click();
  await page.getByText("Whole repo: Orchard & Co").waitFor();
  await page.getByRole("button", { name: "Close Git changes tab" }).click();
  await page.setViewportSize({ width: 390, height: 830 });
  await trigger.click();
  await picker.getByRole("navigation").getByText("Orchard & Co", { exact: true }).click();
  await folders.getByText("client").waitFor();
  assert.ok(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
});
