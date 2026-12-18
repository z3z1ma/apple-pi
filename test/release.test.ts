import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, "dist/release");
  mkdirSync(output, { recursive: true });
  for (const dir of ["hub", "src-tauri"]) {
    mkdirSync(join(root, dir));
    for (const file of ["Cargo.toml", "Cargo.lock"]) copyFileSync(join(dir, file), join(root, dir, file));
  }
  for (const file of ["package.json", "package-lock.json", "src-tauri/tauri.conf.json"])
    copyFileSync(file, join(root, file));
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "../scripts/release.mjs"), ...args], {
      cwd: root,
      encoding: "utf8",
    });
  return { root, output, version, run };
}

test("release tags must match the npm, Tauri and locked Rust versions", (t) => {
  const { root, version, run } = fixture(t);
  const tag = `v${version}`;
  assert.equal(run("check", tag).status, 0);
  assert.notEqual(run("check", `${tag}-rc.1`).status, 0);
  assert.notEqual(run("check", `v1${version}`).status, 0);
  writeFileSync(join(root, "hub/Cargo.lock"), "");
  assert.notEqual(run("check", tag).status, 0);
});

test("assembly requires nine nonempty artifacts and pins all six Homebrew downloads", (t) => {
  const { output, version, run } = fixture(t);
  const assemble = () => run("assemble", "owner/project");
  const zip = "apple-pi-desktop-macos-arm64.zip";
  const intel = "apple-pi-desktop-macos-x64.zip";
  const names = [
    zip,
    intel,
    "apple-pi-macos-x64.tar.gz",
    "apple-pi-macos-arm64.tar.gz",
    "apple-pi-linux-x64.tar.gz",
    "apple-pi-linux-arm64.tar.gz",
    "apple-pi-desktop-linux-amd64.deb",
    "apple-pi-windows-x64.exe",
    "apple-pi-desktop-windows-x64-setup.exe",
  ];
  const digest = (name: string) =>
    createHash("sha256")
      .update(readFileSync(join(output, name)))
      .digest("hex");
  for (const name of names.slice(1)) writeFileSync(join(output, name), name);
  assert.notEqual(assemble().status, 0);
  writeFileSync(join(output, zip), "");
  assert.notEqual(assemble().status, 0);
  writeFileSync(join(output, zip), zip);
  const result = assemble();
  assert.equal(result.status, 0, result.stderr);
  const cask = readFileSync(join(output, "apple-pi.rb"), "utf8");
  assert.ok(cask.includes(`version "${version}"`));
  assert.ok(cask.includes('arch arm: "arm64", intel: "x64"'));
  assert.ok(cask.includes(`sha256 arm:   "${digest(zip)}",`));
  assert.ok(cask.includes(`intel: "${digest(intel)}"`));
  assert.ok(!cask.includes("depends_on arch:"));
  assert.ok(
    cask.includes(`https://github.com/owner/project/releases/download/v#{version}/apple-pi-desktop-macos-#{arch}.zip`),
  );
  assert.ok(cask.includes('binary "#{appdir}/Apple Pi.app/Contents/MacOS/apple-pi"'));
  const formula = readFileSync(join(output, "apple-pi-cli.rb"), "utf8");
  assert.ok(formula.startsWith("class ApplePi < Formula\n"));
  assert.ok(formula.includes(`version "${version}"`));
  for (const os of ["macos", "linux"]) {
    for (const arch of ["arm64", "x64"]) {
      const name = `apple-pi-${os}-${arch}.tar.gz`;
      assert.ok(
        formula.includes(`on_${os} do
    on_${arch === "arm64" ? "arm" : "intel"} do
      url "https://github.com/owner/project/releases/download/v#{version}/${name}"
      sha256 "${digest(name)}"`),
      );
    }
  }
  const sums = readFileSync(join(output, "SHA256SUMS"), "utf8").trim().split("\n");
  assert.deepEqual(
    sums.sort(),
    [...names, "apple-pi.rb", "apple-pi-cli.rb"].map((name) => `${digest(name)}  ${name}`).sort(),
  );
});
