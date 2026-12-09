import assert from "node:assert/strict";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

test("agent budget picker stages and saves own subtree targets independently of inherited targets", async () => {
  const { faux, readings } = scriptedProvider({
    Mira: [call("start", { name: "Kid", message: "go" }), say("waiting")],
    Kid: [say("waiting")],
  });
  const host = await startHost(tempDir("budget-state-"), tempDir("budget-work-"), faux);
  await host.call(null, "set_budget", { name: "Mira", budget: { usd: 2.5, responses: 100 } });
  await send(host, "Mira", "go");
  await settled(host);
  const counts = [readings.Mira!.length, readings.Kid!.length];
  const agent = (name: string) => host.state().trajectories.find((t) => t.name === name)!;
  const childBudget = () => agent("Kid").budgets.find((b) => b.name === "Kid");
  const parentBudget = () => agent("Mira").budgets.find((b) => b.name === "Mira")!;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Kid"]').click();
    const picker = page.locator(".budget-picker:popover-open");
    const button = (name: string) => picker.getByRole("button", { name, exact: true });
    const usd = picker.getByRole("spinbutton", { name: "Own subtree USD target", exact: true });
    const responses = picker.getByRole("spinbutton", { name: "Own subtree response target", exact: true });
    const usdDial = picker.getByRole("slider", { name: "USD target dial", exact: true });
    const responsesDial = picker.getByRole("slider", { name: "Response target dial", exact: true });
    async function open() {
      await page.getByRole("button", { name: "Advisory budget", exact: true }).click();
      await picker.waitFor();
      assert.match(await picker.innerText(), /Mira/);
    }
    async function values(dollars: string, count: string) {
      assert.equal(await usd.inputValue(), dollars);
      assert.equal(await responses.inputValue(), count);
    }
    async function save(dollars: number | null, count: number | null) {
      await button("Set budget").click();
      await picker.waitFor({ state: "hidden" });
      await until(() => {
        const budget = childBudget();
        return dollars === null && count === null ? !budget : budget?.usd === dollars && budget.responses === count;
      }, `own child budget ${dollars}, ${count}`);
      assert.equal(parentBudget().usd, 2.5);
      assert.equal(parentBudget().responses, 100);
    }

    // The inherited targets are readings, not the child's editable targets.
    await open();
    await values("", "");
    await usdDial.press("End");
    await responsesDial.press("End");
    assert.ok(await usd.inputValue());
    assert.ok(await responses.inputValue());
    assert.equal(childBudget(), undefined, "dial changes are staged");
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    await open();
    await values("", "");

    // Exact numeric targets must survive the dial's presentation mapping and reopening.
    await usd.fill("0.12345");
    await responses.fill("17");
    assert.equal(childBudget(), undefined, "numeric changes are staged");
    await save(0.12345, 17);
    await open();
    await values("0.12345", "17");
    const initialMax = Number(await usdDial.getAttribute("max"));
    await button("Widen USD dial range").click();
    assert.ok(Number(await usdDial.getAttribute("max")) > initialMax);
    await values("0.12345", "17");
    await button("Narrow USD dial range").click();
    assert.equal(Number(await usdDial.getAttribute("max")), initialMax);
    await values("0.12345", "17");
    await button("Unlimited USD").click();
    await responses.fill("0");
    await values("", "0");
    assert.equal(childBudget()!.usd, 0.12345);
    await save(null, 0);
    await open();
    await values("", "0");
    await usd.fill("0");
    await button("Unlimited responses").click();
    await values("0", "");
    await save(0, null);
    await open();
    await values("0", "");
    await button("Unlimited USD").click();
    await save(null, null);
    await open();
    await values("", "");
    await page.keyboard.press("Escape");

    // Budget changes leave an informational fact; they do not wake these idle agents.
    assert.equal(agent("Mira").state, "idle");
    assert.equal(agent("Kid").state, "idle");
    assert.deepEqual([readings.Mira!.length, readings.Kid!.length], counts);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
