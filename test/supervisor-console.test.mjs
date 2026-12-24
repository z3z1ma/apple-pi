import { test } from "node:test";
import assert from "node:assert/strict";
import { workspace } from "./ui-fixture.mjs";
const entry = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import './src/ui/component-styles.ts';
import {Supervisor} from './src/ui/supervisor.tsx';
import {bindViewer} from './src/ui/identity.ts';
bindViewer({person:{role:'owner',id:'solo'},people:[]});
const state={trajectories:[],commands:[], model:'test',supervisorRevision:'1',supervisorSettings:{warningMinutes:4,limitMinutes:5,enabled:true,intervalMinutes:10,outputTokens:16000,settled:true,model:'',effort:''}};
createRoot(document.getElementById('root')).render(<Supervisor state={state} id="review-1"/>);
`;
test("compact queue, selectable activity metric, dismissal and bounded settings", async (t) => {
  const rows = Array.from({ length: 70 }, (_, i) => ({
    id: "review-" + (i + 1),
    agent: "agent",
    agentName: "Fabia",
    task: 356,
    trigger: "manual",
    requested: new Date().toISOString(),
    status: "queued",
    sent: 0,
    usd: 0,
    inferences: 0,
    steering: [],
  }));
  const activity = [
    { ...rows[0], id: "review-90", status: "reported", inferences: 12, usd: 0.1, hasReport: true, excerpt: "A report" },
  ];
  const { page, launch } = await workspace(t, entry, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/supervisor/dismiss") {
      assert.deepEqual(route.request().postDataJSON(), { id: "review-1" });
      rows[0].status = "dismissed";
      return route.fulfill({ json: {} });
    }
    if (url.pathname !== "/api/supervisor") return route.fulfill({ json: [] });
    const queued = rows.filter((r) => r.status === "queued");
    return route.fulfill({
      json:
        url.searchParams.get("view") === "review"
          ? rows[0]
          : {
              reviews: url.searchParams.get("scope") === "queued" ? queued : [...rows, ...activity],
              queued: queued.length,
              activity,
              hasMore: false,
            },
    });
  });
  page.on("pageerror", (e) => console.error(e));
  await launch();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("70 queued").click();
  assert.equal(await page.getByLabel("Filter reviews").inputValue(), "queued");
  assert.equal((await page.locator(".sv-row").first().boundingBox()).height, 32);
  await page.locator(".sv-metric button").last().click();
  assert.match(await page.locator(".sv-scale").innerText(), /Cost/);
  await button("Dismiss review").click();
  await button("69 queued").waitFor();
  await page.locator(".sv-document").getByText("Dismissed").waitFor();
  await button("Settings").click();
  const limit = page.locator('[name="limitMinutes"]');
  for (const n of ["0", "4", "5", "31"]) {
    await limit.fill(n);
    assert.equal(await page.locator(".sv-settings form").evaluate((f) => f.checkValidity()), n === "5");
  }
  await button("Cancel").click();
  for (const width of [1000, 751, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    if (width === 390) await button("History").click();
    assert.deepEqual(
      await page
        .locator(".sv-history,.sv-filters>div,.sv-desk,.sv-strip,.sv-row,.sv-head")
        .evaluateAll((nodes) => nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className)),
      [],
      `${width}px`,
    );
  }
});
