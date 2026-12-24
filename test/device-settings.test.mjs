// node --test test/device-settings.test.mjs (installed Chrome, no host or network)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const entry = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import {Settings,openSettings} from './src/ui/settings.tsx';
import {bindViewer} from './src/ui/identity.ts';
bindViewer({person:{id:'solo',role:location.pathname === '/guest' ? 'guest' : 'owner'},people:[]});
createRoot(document.body).render(<><button onClick={()=>openSettings('device-settings')}>Settings</button><Settings/></>);
`;

const origin = "https://10.0.0.7:8443";
const code = "A".repeat(43);
const uri = `applepi://pair?origin=${encodeURIComponent(origin)}&code=${code}`;

test("only a local owner can start, compare, approve and revoke a device", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    jsx: "automatic",
    outdir: "out",
    write: false,
    loader: { ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const writes = [];
  let reads = 0;
  let ttl = 300000;
  let refuseAccess = false;
  let refuseInvite = false;
  let list = { origin: null, port: 9876, devices: [], pending: null };
  await page.route("**/*", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.isNavigationRequest())
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    if (path.endsWith("/api/devices")) {
      reads++;
      return route.fulfill({ json: list });
    }
    if (path.startsWith("/api/devices/")) {
      const action = path.split("/").at(-1);
      writes.push([action, request.postDataJSON()]);
      if (action === "access") {
        if (refuseAccess) return route.fulfill({ status: 409, json: { error: "That port is in use." } });
        const { bind } = request.postDataJSON();
        list.origin = bind ? `https://${bind}` : null;
        list.mobile = { addresses: list.mobile.addresses, bind, active: !!bind };
      }
      if (action === "invite" && refuseInvite) return route.fulfill({ status: 409, json: { error: "unavailable" } });
      if (action === "invite") return route.fulfill({ json: { id: "one", uri, expiresAt: Date.now() + ttl } });
      if (action === "approve" || action === "cancel") list.pending = null;
      if (action === "revoke") list.devices = [];
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: [] });
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  async function open(url) {
    await page.goto(url);
    for (const file of outputFiles) {
      if (file.path.endsWith(".css")) await page.addStyleTag({ content: file.text });
      if (file.path.endsWith(".js")) await page.addScriptTag({ content: file.text });
    }
    await click("Settings");
    await page.locator("#settings[open]").waitFor();
  }
  const host = "http://127.0.0.1:9876";
  for (const url of [origin, host + "/guest", host + "/?network=remote"]) {
    await open(url);
    assert.equal(await page.locator('[aria-controls="device-settings"]').count(), 0);
    assert.equal(await page.locator("#device-settings").count(), 0);
  }
  assert.equal(reads, 0);
  await page.addInitScript(() => {
    if (location.protocol !== "https:") return;
    window.messages = [];
    window.ApplePiMobile = { postMessage: (text) => window.messages.push(text) };
  });
  await open(origin);
  await page.getByRole("heading", { name: "Desktop notifications" }).waitFor();
  await click("Saved hosts");
  assert.deepEqual(await page.evaluate(() => window.messages), ["hosts"]);
  assert.equal(await page.evaluate(() => window.applePiBack()), true);
  await page.locator("#settings[open]").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.applePiBack()), false);
  assert.equal(await page.evaluate(() => typeof window.applePiNeeds), "undefined");
  await page.addInitScript(() => {
    if (location.protocol !== "https:") return;
    window.ApplePiAlerts = { postMessage: (text) => window.messages.push(text) };
    window.addEventListener("needs", () => window.messages.push("needs"));
  });
  await open(origin);
  assert.equal(await page.getByText("Desktop notifications").count(), 0);
  await click("Background alerts");
  await click("Alerts");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Background alerts");
  await click("Manage alerts");
  assert.equal(await page.evaluate(() => window.applePiNeeds()), true);
  assert.deepEqual(await page.evaluate(() => window.messages), ["settings", "settings", "needs"]);
  await page.addInitScript(() => {
    window.clipboardWrites = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text) {
          window.clipboardWrites.push(text);
          if (window.clipboardWrites.length === 1) throw new Error("denied");
        },
      },
    });
  });
  await page.addInitScript((address) => {
    if (location.pathname !== "/mobile") return;
    window.applePiPrivateOrigin = address;
    window.ApplePiMobile = { postMessage() {} };
  }, origin);
  await open(host + "/mobile");
  assert.equal(await page.locator("#device-settings").count(), 0);
  assert.equal(await page.locator(".device-origin").textContent(), new URL(origin).host);
  assert.equal(reads, 0);
  await open(host);
  await page.getByText("Phone pairing is unavailable.").waitFor();
  list.mobile = { addresses: [], bind: null, active: false };
  await click("Refresh");
  await page.getByText(/Connect to a private network/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Enable & pair" }).count(), 0);
  list.mobile.addresses = [
    { host: "10.8.0.1", label: "VPN" },
    { host: "fd00::1", label: "Wi-Fi" },
  ];
  await click("Refresh");
  const network = page.getByRole("combobox", { name: "Network" });
  const port = page.getByRole("spinbutton", { name: "Port" });
  assert.equal(await network.inputValue(), "10.8.0.1");
  assert.equal(await port.inputValue(), "4740");
  await page.getByText(/stays on after restart/).waitFor();
  assert.equal(await page.locator(".settings-body").evaluate((el) => el.scrollWidth > el.clientWidth), false);
  assert.deepEqual(writes, []);
  await click("Enable & pair");
  const qr = page.locator(".device-pair svg");
  await qr.waitFor();
  assert.deepEqual(writes.splice(0), [
    ["access", { bind: "10.8.0.1:4740" }],
    ["invite", {}],
  ]);
  await click("Cancel pairing");
  await page.getByText("Private access on").waitFor();
  assert.deepEqual(writes.splice(0), [["cancel", { id: "one" }]]);
  await click("Turn off");
  await port.fill("1023");
  await click("Enable & pair");
  assert.deepEqual(writes.splice(0), [["access", { bind: null }]]);
  await network.selectOption("fd00::1");
  await port.fill("5555");
  refuseAccess = true;
  await port.press("Enter");
  await page.getByText("That port is in use.").waitFor();
  assert.deepEqual(writes.splice(0), [["access", { bind: "[fd00::1]:5555" }]]);
  assert.equal(await qr.count(), 0);
  refuseAccess = false;
  refuseInvite = true;
  await click("Enable & pair");
  await page.getByText(/Choose Pair phone/).waitFor();
  await page.getByText("[fd00::1]:5555").waitFor();
  assert.deepEqual(writes.splice(0), [
    ["access", { bind: "[fd00::1]:5555" }],
    ["invite", {}],
  ]);
  refuseInvite = false;
  list.origin = null;
  list.mobile.active = false;
  list.mobile.error = "Network not connected.";
  await click("Refresh");
  await page.getByText("Network not connected.").waitFor();
  await click("Retry");
  await page.getByText("Private access on").waitFor();
  assert.deepEqual(writes.splice(0), [["access", { bind: "[fd00::1]:5555" }]]);
  await click("Turn off");
  await port.waitFor();
  assert.deepEqual(writes.splice(0), [["access", { bind: null }]]);
  list.origin = origin;
  await click("Refresh");
  await page.getByText(origin).waitFor();
  assert.equal(await network.count(), 0);
  assert.equal(await page.getByRole("button", { name: "Turn off" }).count(), 0);
  await click("Pair phone");
  await qr.waitFor();
  assert.ok((await qr.boundingBox()).width >= 200);
  assert.equal(
    await page.evaluate(
      (secret) =>
        [document.body.innerHTML, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some((s) =>
          s.includes(secret),
        ),
      code,
    ),
    false,
  );
  assert.equal(await page.locator(".settings-body").evaluate((el) => el.scrollWidth > el.clientWidth), false);
  await page.getByText("Can’t scan?").click();
  assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
  await click("Copy pairing link");
  await page.getByText(/Could not copy/).waitFor();
  await click("Copy pairing link");
  await page.getByText(/Pairing link copied/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.clipboardWrites), [uri, uri]);
  list.pending = { id: "one", name: "Phone", match: "012345", expiresAt: Date.now() + 300000 };
  await page.getByText("012345").waitFor();
  assert.equal(await qr.count(), 0);
  assert.deepEqual(writes, [["invite", {}]]);
  await click("Codes match · Approve");
  await page.getByText(/Approved\. Keep/).waitFor();
  list.devices = [{ id: "one", name: "Phone", createdAt: Date.now(), lastUsedAt: Date.now() }];
  await page.getByText("Phone paired.").waitFor();
  await click("Revoke…");
  await click("Keep access");
  assert.deepEqual(writes.at(-1), ["approve", { id: "one" }]);
  await click("Revoke…");
  await click("Revoke access");
  await page.getByText("Access revoked.").waitFor();
  assert.deepEqual(writes.at(-1), ["revoke", { id: "one" }]);
  await click("Pair phone");
  await click("Cancel pairing");
  await qr.waitFor({ state: "detached" });
  assert.deepEqual(writes.at(-1), ["cancel", { id: "one" }]);
  ttl = 1000;
  await click("Pair phone");
  await qr.waitFor();
  await page.getByText(/Pairing timed out/).waitFor();
  assert.equal(await qr.count(), 0);
  ttl = 300000;
  await click("Pair phone");
  await qr.waitFor();
  const cancel = page.waitForResponse((r) => r.url().endsWith("/api/devices/cancel"));
  await click("Done");
  await cancel;
  assert.deepEqual(writes.at(-1), ["cancel", { id: "one" }]);
  assert.deepEqual(errors, []);
});
