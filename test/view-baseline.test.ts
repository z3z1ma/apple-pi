import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  contextPath,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

test("What you saw compares saved definitions across visits without executing prior HTML", async () => {
  let path = "";
  const prior = `<script>document.body.append("first")</script>\n<button>Earlier action</button>`;
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", (messages) => {
        const views = join(contextPath(messages)!, "..", "instruments");
        path = join(views, "status.html");
        return { command: `mkdir -p ${views} && printf '%s' '${prior}' > ${path}` };
      }),
      say("Ready"),
    ],
  });
  const home = tempDir("state-");
  const roster = join(home, "people.json");
  writeFileSync(
    roster,
    JSON.stringify({
      users: [
        { id: "alex", name: "Alex", role: "owner" },
        { id: "sam", name: "Sam", role: "owner" },
      ],
    }),
  );
  const previous = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(home, tempDir("work-"), faux).finally(() => {
    if (previous === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = previous;
  });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Make the view");
    await settled(host);
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const visit = async (id: string, safe = false) => {
      const url = new URL(server.launch(undefined, id));
      url.pathname = "/view/Mira/status";
      if (safe) url.searchParams.set("safe", "1");
      await page.goto("about:blank");
      await page.goto(url.href);
    };
    await visit("alex");
    const detail = page.locator(".view-comparison:popover-open");
    await page.getByRole("button", { name: "What you saw" }).click();
    await detail.getByText(/same revision/).waitFor();
    await page.keyboard.press("Escape");
    writeFileSync(path, "<main>Second version</main>");
    const changed = page.getByRole("button", { name: "Source changed" });
    await changed.waitFor();
    await visit("sam");
    await page.getByRole("button", { name: "What you saw" }).click();
    await detail.getByText(/same revision/).waitFor();
    await visit("alex", true);
    await page.getByLabel("View safe mode").waitFor();
    await changed.click();
    await detail.getByText(/no live data/).waitFor();
    await detail.getByText("Earlier source").click();
    assert.equal(await detail.locator("details[open] pre").textContent(), prior);
    assert.equal(await detail.locator("script,iframe").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Earlier action" }).count(), 0);
    assert.match(await detail.locator("[data-edit='+']").innerText(), /Second version/);
    await detail.getByRole("button", { name: "Use current as baseline" }).click();
    await detail.getByText(/same revision/).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "What you saw" }).click();
    await detail.getByText(/same revision/).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
