import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

const path = "review notes.txt";
const live = "current working copy\nsecond line\n";
const cited = createHash("sha256").update("cited version\nsecond line\n").digest("hex");
const label = "Open live in Codebase";

async function fixture() {
  const cwd = tempDir("codebase-evidence-work-");
  const ref = `file:${join(cwd, path)}@sha256:${cited}#L2-L2`;
  writeFileSync(join(cwd, path), live);
  writeFileSync(join(cwd, "binary.dat"), Buffer.from([0, 65]));
  symlinkSync(path, join(cwd, "alias.txt"));
  mkdirSync(join(cwd, "node_modules"));
  writeFileSync(join(cwd, "node_modules", "dependency.txt"), "outside editable paths\n");
  const { faux } = scriptedProvider({ Mira: [say("Ready to review.")] });
  const host = await startHost(tempDir("codebase-evidence-state-"), cwd, faux);
  await host.call(null, "send", { to: ["Mira"], message: "Review this evidence with me.", refs: [ref] });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1740, height: 1000 } });
  page.setDefaultTimeout(8000);
  return { cwd, page, ref, server };
}

test("File evidence opens the current copy in Codebase without dropping the exact citation or side tabs", async () => {
  const { page, ref, server } = await fixture();
  const address = new URL(server.launch());
  address.pathname = "/agent/Mira";
  address.searchParams.set("panel", ref);
  for (const tab of ["agent:Mira", ref]) address.searchParams.append("tab", tab);
  await page.goto(address.href);
  const evidence = page.locator(".file-place");
  await evidence.getByText(`changed since revision ${cited.slice(0, 8)}`).waitFor();
  await evidence.getByRole("button", { name: label, exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/files" && url.searchParams.get("file") === path);
  const editor = page.getByRole("tabpanel", { name: path }).locator('.codebase-editor [data-line="1"]');
  await editor.waitFor();
  assert.equal(await editor.textContent(), "current working copy");
  assert.equal(new URL(page.url()).searchParams.get("panel"), ref);
  assert.deepEqual(new URL(page.url()).searchParams.getAll("tab"), ["agent:Mira", ref]);
  await evidence.getByText("cited lines 2–2").waitFor();
});

test("Readable evidence is not an editor link for excluded files, symlinks, or binary content", async () => {
  const { cwd, page, server } = await fixture();
  const open = page.getByRole("button", { name: label, exact: true });
  for (const file of ["node_modules/dependency.txt", "alias.txt", "binary.dat"]) {
    const address = new URL(server.launch());
    address.searchParams.set("panel", `file:${join(cwd, file)}`);
    await page.goto(address.href);
    await page.locator(".file-place .file-view [data-line='1']").waitFor();
    assert.equal(await open.count(), 0, `${file} should not open in Codebase`);
  }
});
