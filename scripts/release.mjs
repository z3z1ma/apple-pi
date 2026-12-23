// No npm install needed to validate a tag or assemble downloaded artifacts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (file) => readFileSync(file, "utf8");
const version = JSON.parse(read("package.json")).version;
const tag = `v${version}`;
const output = "dist/release";
const assets = {
  "darwin-arm64": ["apple-pi-macos-arm64.tar.gz", "apple-pi-desktop-macos-arm64.zip"],
  "darwin-x64": ["apple-pi-macos-x64.tar.gz", "apple-pi-desktop-macos-x64.zip"],
  "linux-arm64": ["apple-pi-linux-arm64.tar.gz"],
  "linux-x64": ["apple-pi-linux-x64.tar.gz", "apple-pi-desktop-linux-amd64.deb"],
  "win32-x64": ["apple-pi-windows-x64.exe", "apple-pi-desktop-windows-x64-setup.exe"],
};

function check(requested) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  if (requested !== undefined) assert.equal(requested, tag, "Tag must match package.json");
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, version);
  assert.equal(read("ios/App.xcconfig").match(/^MARKETING_VERSION = (.+)$/m)?.[1], version, "iOS version");
  for (const dir of ["hub", "src-tauri"]) {
    const manifest = read(`${dir}/Cargo.toml`);
    assert.equal(manifest.match(/^version = "(.+)"/m)?.[1], version, `${dir}/Cargo.toml version`);
    const name = manifest.match(/^name = "(.+)"/m)[1];
    assert.ok(
      read(`${dir}/Cargo.lock`).replaceAll("\r", "").includes(`name = "${name}"\nversion = "${version}"`),
      `${dir}/Cargo.lock version`,
    );
  }
  console.log(`Apple Pi ${tag}`);
}

function installer(bundle, dir, suffix, dest) {
  const path = join(bundle, dir);
  const matches = readdirSync(path).filter((name) => name.endsWith(suffix));
  assert.equal(matches.length, 1, `Expected one ${suffix} installer in ${path}`);
  copyFileSync(join(path, matches[0]), dest);
}

function packageBuild() {
  const [cli, desktop] = assets[`${process.platform}-${process.arch}`].map((name) => join(output, name));
  const triple = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: ([\w.-]+)$/m)[1];
  const bundle = join("src-tauri/target", triple, "release/bundle");
  const windows = process.platform === "win32";
  const binary = windows ? "apple-pi.exe" : "apple-pi";
  const native = join("dist/native", binary);
  assert.equal(execFileSync(native, ["--version"], { encoding: "utf8" }).trim(), version);
  mkdirSync(output, { recursive: true });
  if (windows) {
    copyFileSync(native, cli);
    installer(bundle, "nsis", "-setup.exe", desktop);
    return;
  }
  execFileSync("tar", ["-czf", cli, "-C", "dist/native", binary]);
  if (!desktop) return;
  if (process.platform === "linux") installer(bundle, "deb", ".deb", desktop);
  else {
    const app = join(bundle, "macos/Apple Pi.app");
    const mac = join(app, "Contents/MacOS");
    assert.ok(statSync(join(mac, "apple-pi-desktop")).size);
    assert.equal(execFileSync(join(mac, binary), ["--version"], { encoding: "utf8" }).trim(), version);
    execFileSync("ditto", ["-c", "-k", "--keepParent", app, desktop]);
  }
}

async function sha256(name) {
  const hash = createHash("sha256");
  const file = join(output, name);
  assert.ok(statSync(file).size, `Empty asset: ${name}`);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

const armZip = assets["darwin-arm64"][1];
const intelZip = assets["darwin-x64"][1];

function writeCask(repository, armDigest, intelDigest) {
  assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
  const home = `https://github.com/${repository}`;
  writeFileSync(
    join(output, "apple-pi.rb"),
    `cask "apple-pi" do
  arch arm: "arm64", intel: "x64"

  version "${version}"
  sha256 arm:   "${armDigest}",
         intel: "${intelDigest}"

  url "${home}/releases/download/v#{version}/apple-pi-desktop-macos-#{arch}.zip"
  name "Apple Pi"
  desc "Local workspace for coding agents"
  homepage "${home}"

  app "Apple Pi.app"
  binary "#{appdir}/Apple Pi.app/Contents/MacOS/apple-pi"

  caveats <<~EOS
    Check the release notes for signing status. Gatekeeper may block unnotarized builds.
  EOS
end
`,
  );
}

const cliTargets = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"];

async function writeFormula(repository) {
  assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
  const home = `https://github.com/${repository}`;
  const blocks = [];
  for (const target of cliTargets) {
    const [file] = assets[target];
    const os = target.startsWith("darwin") ? "macos" : "linux";
    const arch = target.endsWith("arm64") ? "arm" : "intel";
    blocks.push(`  on_${os} do
    on_${arch} do
      url "${home}/releases/download/v#{version}/${file}"
      sha256 "${await sha256(file)}"
    end
  end`);
  }
  writeFileSync(
    join(output, "apple-pi-cli.rb"),
    `class ApplePi < Formula
  desc "Local browser workspace for coding agents"
  homepage "${home}"
  version "${version}"

${blocks.join("\n\n")}

  def install
    bin.install "apple-pi"
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/apple-pi --version").strip
  end
end
`,
  );
}

async function assemble(repository) {
  const names = Object.values(assets).flat();
  if (process.env.APPLE_PI_INCLUDE_APK === "true") names.push("apple-pi-android.apk");
  names.sort();
  assert.deepEqual(readdirSync(output).sort(), names, "Unexpected or missing release assets");
  const sums = new Map();
  for (const name of names) sums.set(name, await sha256(name));
  writeCask(repository, sums.get(armZip), sums.get(intelZip));
  await writeFormula(repository);
  sums.set("apple-pi-cli.rb", await sha256("apple-pi-cli.rb"));
  sums.set("apple-pi.rb", await sha256("apple-pi.rb"));
  writeFileSync(join(output, "SHA256SUMS"), Array.from(sums, ([name, digest]) => `${digest}  ${name}\n`).join(""));
}

const [, , command, arg] = process.argv;
check(command === "check" ? arg : undefined);
if (command === "package") packageBuild();
else if (command === "formula") await writeFormula(arg);
else if (command === "cask") writeCask(arg, await sha256(armZip), await sha256(intelZip));
else if (command === "assemble") await assemble(arg);
else if (command !== "check")
  throw new Error(
    "Usage: node scripts/release.mjs check [vX.Y.Z] | package | formula owner/repo | cask owner/repo | assemble owner/repo",
  );
