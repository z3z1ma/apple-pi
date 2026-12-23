// node --test test/tailscale.test.ts — synthetic snapshots only, never run a real CLI.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPublicOrigin } from "../src/tailscale.ts";

const host = "mac.example-tailnet.ts.net";
const node = { BackendState: "Running", Self: { DNSName: `${host}.`, Online: true }, CertDomains: [host] };
const port = 58241;
const target = `http://127.0.0.1:${port}`;
const route = (proxy = target, key = "443") => ({
  TCP: { [key]: { HTTPS: true } },
  Web: { [`${host}:${key}`]: { Handlers: { "/": { Proxy: proxy } } } },
});
const resolve = (serve: unknown, status: unknown = node) =>
  createPublicOrigin(undefined, port, async () => ({ serve, node: status })).refresh();

test("explicit public origin bypasses discovery entirely", async () => {
  let reads = 0;
  const explicit = "https://trusted.example:8443";
  const origin = createPublicOrigin(explicit, port, async () => {
    reads++;
    return { node, serve: route() };
  });
  assert.equal(await origin.refresh(), explicit);
  assert.equal(reads, 0);
});

test("a single dedicated root on this online node resolves to its canonical HTTPS origin", async () => {
  assert.equal(await resolve(route()), `https://${host}`);
  assert.equal(await resolve({ Foreground: { session: route(`${target}/`, "8443") } }), `https://${host}:8443`);
});

test("offline, expired, uncertified or mismatched nodes never enable a public origin", async () => {
  for (const status of [
    null,
    {},
    { ...node, BackendState: "Stopped" },
    { ...node, Self: { ...node.Self, Online: false } },
    { ...node, Self: { ...node.Self, Expired: true } },
    { ...node, CertDomains: [] },
    { ...node, Self: { ...node.Self, DNSName: "other.example-tailnet.ts.net." } },
  ])
    assert.equal(await resolve(route(), status), undefined);
});

test("never infer a mapping from a machine name, a different port or a non-exact upstream", async () => {
  for (const proxy of [
    "http://127.0.0.1:4740",
    "http://localhost:58241",
    "http://127.0.0.1@evil:58241",
    "http://[::1]:58241",
    "https://127.0.0.1:58241",
    `${target}/ui`,
    `${target}?foo`,
  ])
    assert.equal(await resolve(route(proxy)), undefined, proxy);
  for (const serve of [
    null,
    {},
    { Web: route().Web },
    { ...route(), TCP: { 443: { HTTP: true } } },
    route(target, "65536"),
    { Services: { demo: route() } },
  ])
    assert.equal(await resolve(serve), undefined);
});

test("reject Funnel, shared origins, ambiguous destinations and overlapping foreground config", async () => {
  const funnel = { AllowFunnel: { [`${host}:443`]: true } };
  for (const serve of [
    { ...route(), ...funnel },
    { ...route(), Foreground: { other: funnel } },
    { ...route(), Foreground: { other: route(target, "8443") } },
    { ...route(), Foreground: { other: route("http://127.0.0.1:3000") } },
    {
      ...route(),
      Web: { [`${host}:443`]: { Handlers: { "/": { Proxy: target }, "/api": { Proxy: "http://127.0.0.1:3000" } } } },
    },
  ])
    assert.equal(await resolve(serve), undefined);
});

test("refresh deduplicates reads, notices new Serve and fails closed on a later CLI error", async () => {
  let reads = 0;
  let clock = 0;
  const origin = createPublicOrigin(
    undefined,
    port,
    async () => {
      reads++;
      if (reads === 1) return;
      if (reads === 2) return { node, serve: route() };
      throw new Error("CLI unavailable");
    },
    () => clock,
  );
  assert.equal(await origin.refresh(), undefined);
  assert.equal(await origin.refresh(), undefined);
  clock += 5000;
  const first = origin.refresh();
  assert.equal(first, origin.refresh());
  assert.equal(await first, `https://${host}`);
  clock += 5000;
  assert.equal(await origin.refresh(), undefined);
  assert.equal(reads, 3);
});
