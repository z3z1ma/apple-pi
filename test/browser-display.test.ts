import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { prepareBrowserDisplay } from "../src/browser-display.ts";

function fakeDisplay(t: TestContext, script?: string) {
  const dir = mkdtempSync(join(tmpdir(), "pi-test-xvfb-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (script) {
    writeFileSync(join(dir, "Xvfb"), `#!/bin/sh\nprintf '%s\\n' "$@" > "$PATH/args"\n${script}\n`, { mode: 0o700 });
  }
  return { PATH: dir };
}

test("existing X11 and Wayland desktops do not require Xvfb", async () => {
  for (const env of [{ DISPLAY: ":1", XAUTHORITY: "/tmp/existing" }, { WAYLAND_DISPLAY: "wayland-0" }]) {
    const display = await prepareBrowserDisplay(env);
    assert.deepEqual(display.env, env);
    display.close();
  }
});

const unix = { skip: process.platform === "win32" };
test("Xvfb chooses the display, disables TCP and uses a private cookie", unix, async (t) => {
  const env = fakeDisplay(t, `printf '2'; /bin/sleep 0.02; echo 3; exec /bin/sleep 10`);
  const display = await prepareBrowserDisplay(env);
  t.after(display.close);
  const auth = display.env.XAUTHORITY!;
  assert.deepEqual(display.env, { ...env, DISPLAY: ":23", XAUTHORITY: auth });
  const args = readFileSync(join(env.PATH, "args"), "utf8").trim().split("\n");
  assert.deepEqual(args.slice(0, 6), ["-displayfd", "1", "-nolisten", "tcp", "-auth", auth]);
  assert.equal(statSync(dirname(auth)).mode & 0o077, 0);
  assert.equal(statSync(auth).mode & 0o077, 0);
  const record = readFileSync(auth);
  assert.equal(record.subarray(8, 26).toString(), "MIT-MAGIC-COOKIE-1");
  assert.equal(record.readUInt16BE(26), 16);
  assert.equal(record.length, 44);
  display.close();
  display.close();
  assert.ok(!existsSync(dirname(auth)));
});

test("missing or failed Xvfb rejects startup and removes authority", unix, async (t) => {
  await assert.rejects(prepareBrowserDisplay(fakeDisplay(t)), /Install Xvfb/);
  const env = fakeDisplay(t, "exit 1");
  await assert.rejects(prepareBrowserDisplay(env), /Xvfb exited/);
  const auth = readFileSync(join(env.PATH, "args"), "utf8").split("\n")[5]!;
  assert.ok(!existsSync(dirname(auth)));
});

test("unexpected Xvfb exit cleans up even before Chrome stops", unix, async (t) => {
  const display = await prepareBrowserDisplay(fakeDisplay(t, "echo 0; exec /bin/sleep 0.05"));
  t.after(display.close);
  const dir = dirname(display.env.XAUTHORITY!);
  for (let i = 0; i < 100 && existsSync(dir); i++) await delay(20);
  assert.ok(!existsSync(dir));
});

test("host exit removes the display's authority without an explicit close", unix, (t) => {
  const env = fakeDisplay(t, "echo 1; exec /bin/sleep 10");
  const moduleURL = new URL("../src/browser-display.ts", import.meta.url).href;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { prepareBrowserDisplay } from ${JSON.stringify(moduleURL)};
    await prepareBrowserDisplay({ PATH: process.env.PATH });
  `,
    ],
    { env, timeout: 5000, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const auth = readFileSync(join(env.PATH, "args"), "utf8").split("\n")[5]!;
  assert.ok(!existsSync(dirname(auth)));
});

test("real Xvfb accepts only clients holding the private cookie", { skip: process.platform !== "linux" }, async (t) => {
  const PATH = process.env.PATH ?? "";
  for (const name of ["Xvfb", "xdpyinfo"]) {
    if (!PATH.split(":").some((dir) => existsSync(join(dir, name)))) return t.skip(`${name} not installed`);
  }
  const { env, close } = await prepareBrowserDisplay({ PATH });
  t.after(close);
  const probe = (env: NodeJS.ProcessEnv) => spawnSync("xdpyinfo", [], { env, timeout: 5000, encoding: "utf8" });
  const allowed = probe(env);
  assert.equal(allowed.status, 0, allowed.stderr);
  const denied = probe({ ...env, XAUTHORITY: "/dev/null" });
  assert.equal(denied.status, 1, denied.stderr);
});
