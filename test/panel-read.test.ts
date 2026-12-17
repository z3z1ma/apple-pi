import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

test("members can open an exchange without a workspace timeline, per-message requests, SQL, or stack access", async () => {
  const home = tempDir("panel-state-");
  const { faux } = scriptedProvider({
    Mira: [
      call("task_create", { title: "Review" }),
      call("send", { to: ["Sol", "Ada"], task: 1, message: "Check this.\nSecond line.", wake: true }),
      say("Sent."),
    ],
    Sol: [call("send", { to: ["Mira"], message: "Checked.", quiet: true }), say("Done.")],
    Ada: [say("Also seen.")],
  });
  const roster = join(home, "people.json");
  writeFileSync(roster, JSON.stringify({ users: [{ id: "sam", name: "Sam" }] }));
  const before = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(home, tempDir("panel-work-"), faux).finally(() => {
    if (before === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = before;
  });
  for (const name of ["Sol", "Ada"]) await host.call(null, "spawn", { name, message: "" });
  await send(host, "Mira", "Unrelated human message");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const paths: string[] = [];
  page.on("request", (request) => paths.push(new URL(request.url()).pathname));
  const url = new URL(server.launch(undefined, "sam"));
  url.pathname = "/agent/Mira";
  url.searchParams.set("panel", "exchange:Mira:Sol");
  await page.goto(url.href);
  const thread = page.locator(".panel .thread");
  await thread.getByText("Checked.", { exact: true }).waitFor();
  assert.equal(await thread.locator(".thread-m").count(), 2);
  assert.match(await thread.innerText(), /Second line\./);
  assert.equal(await thread.locator(".thread-m").first().locator(".thread-links button").count(), 2);
  url.hash = "";
  url.searchParams.set("panel", "exchange:task:1");
  await page.goto(url.href);
  await thread.getByText(/Second line/).waitFor();
  assert.equal(await thread.locator(".thread-m").count(), 1);
  assert.ok(paths.includes("/api/timeline/exchange"));
  assert.deepEqual(
    paths.filter(
      (path) => path === "/api/timeline" || /^\/api\/messages\/\d+$/.test(path) || path === "/api/tools/introspect",
    ),
    [],
  );
  const ids = rows(
    home,
    "SELECT id FROM inferences WHERE trajectory_id = (SELECT id FROM trajectories WHERE name='Mira') ORDER BY id",
  ).flat();
  const token = await page.evaluate(() => sessionStorage.getItem("apple-pi-token"));
  const headers = { authorization: `Bearer ${token}` };
  const compare = await fetch(`${server.url}api/timeline/compare/${ids[1]}/${ids[2]}`, { headers });
  assert.equal(compare.status, 200);
  const data = await compare.json();
  assert.equal(data.version.name, "Mira");
  assert.equal(data.calls.length, 1);
  assert.doesNotMatch(JSON.stringify(data), /Unrelated human message|Second line/);
  assert.equal((await fetch(`${server.url}api/inferences/${ids[1]}/stack`, { headers })).status, 403);
});
