import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { managedAddress } from "../src/host-listeners.ts";
import { privateTLS } from "../src/private-tls.ts";
import { hostArguments } from "../src/startup-config.ts";

test("--bind works standalone and headless in either order; no duplicate, implicit or conflicting options", () => {
  const bind = "192.168.1.23:8443";
  assert.deepEqual(hostArguments(["--bind", bind], false), { headless: false, bind });
  for (const args of [
    ["--bind", bind, "--headless"],
    ["--headless", "--bind", bind],
  ]) {
    assert.deepEqual(hostArguments(args, false), { headless: true, bind });
    assert.throws(() => hostArguments(args, true));
  }
  for (const args of [["--bind"], [bind], ["--bind", bind, "--bind", bind], ["--headless", "--headless"]])
    assert.throws(() => hostArguments(args, false));
  assert.throws(() => managedAddress(bind, { APPLE_PI_PUBLIC_ORIGIN: "https://example.org" }));
  assert.throws(() =>
    managedAddress(bind, { APPLE_PI_TLS_BIND: bind, APPLE_PI_TLS_CERT: "/cert", APPLE_PI_TLS_KEY: "/key" }),
  );
});

test("managed HTTPS requires one canonical, private IP literal and a nonzero port", () => {
  for (const host of [
    "10.0.0.1",
    "192.168.0.1",
    "172.16.1.1",
    "172.31.0.1",
    "100.64.0.1",
    "100.127.0.1",
    "[fc00::1]",
    "[fdff::1]",
  ])
    assert.equal(managedAddress(`${host}:443`, {}).origin, `https://${host}`);
  for (const host of [
    "localhost",
    "0.0.0.0",
    "127.0.0.1",
    "169.254.1.1",
    "172.15.0.1",
    "172.32.0.1",
    "100.63.0.1",
    "100.128.0.1",
    "192.169.0.1",
    "8.8.8.8",
    "10.1",
    "[::]",
    "[::1]",
    "[fc::1]",
    "[fd0::1]",
    "[::ffff:a00:1]",
    "[fe80::1]",
    "[2001:db8::1]",
  ])
    assert.throws(() => managedAddress(`${host}:8443`, {}), /--bind/);
  for (const suffix of ["", ":0", ":65536", ":443/", ":443#x", ":443@10.0.0.2:443"])
    assert.throws(() => managedAddress(`10.0.0.1${suffix}`, {}), /--bind/);
});

test("per-address private identity persists, matches its leaf DER pin and IP SAN, and never silently rotates", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-tls-"));
  try {
    const host = "100.64.0.7";
    const [first, second] = await Promise.all([privateTLS(dir, host), privateTLS(dir, host)]);
    assert.equal(first.pin, second.pin);
    const leaf = new X509Certificate(first.cert);
    assert.equal(leaf.ca, false);
    assert.ok(leaf.checkIP(host));
    assert.equal(leaf.checkIP("100.64.0.8"), undefined);
    assert.equal(first.pin, createHash("sha256").update(leaf.raw).digest("base64url"));
    assert.equal(readdirSync(dir).length, 1);
    const path = join(dir, readdirSync(dir)[0]!);
    const v6 = await privateTLS(dir, "fd42::1");
    assert.ok(new X509Certificate(v6.cert).checkIP("fd42::1"));
    assert.notEqual(v6.pin, first.pin);
    assert.equal((await privateTLS(dir, host)).pin, first.pin);
    if (process.getuid) {
      assert.equal(statSync(path).mode & 0o777, 0o600);
      chmodSync(path, 0o644);
      await assert.rejects(privateTLS(dir, host), /chmod 600/);
      chmodSync(path, 0o600);
      unlinkSync(path);
      symlinkSync(join(dir, "missing"), path);
      await assert.rejects(privateTLS(dir, host));
      unlinkSync(path);
    }
    writeFileSync(path, "not a key", { mode: 0o600 });
    await assert.rejects(privateTLS(dir, host));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
