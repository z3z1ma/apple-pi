import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("the watermark cycles through seven moving rim scenes only during inference, respecting reduced motion", async () => {
  const gates = Array.from({ length: 7 }, () => Promise.withResolvers<void>());
  const { faux } = scriptedProvider({
    Mira: gates.map(({ promise }) => async () => {
      await promise;
      return say("Done.")([]);
    }),
  });
  const host = await startHost(tempDir("rim-state-"), tempDir("rim-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(new URL("/agent/Mira", server.url).href);
    const mark = page.locator(".chat-watermark");
    const rim = mark.locator(".chat-rim");
    await mark.waitFor();
    const resting = await mark.innerHTML();
    const scenes = new Set<string>();
    for (const gate of gates) {
      assert.equal(await rim.count(), 0);
      await send(host, "Mira", "Think for a moment.");
      await rim.waitFor();
      scenes.add((await rim.getAttribute("data-scene"))!);
      assert.equal(await mark.evaluate((el) => getComputedStyle(el).opacity), "0.045");
      const orbit = rim.locator(".rim-orbit");
      assert.equal(await orbit.evaluate((el) => getComputedStyle(el).animationName), "rim-orbit");
      assert.ok(
        await rim.evaluate((el) => el.getAnimations({ subtree: true }).length > 1),
        "the scene has motion beyond orbiting",
      );
      const before = await orbit.evaluate((el) => getComputedStyle(el).transform);
      await page.waitForFunction((before) => {
        const el = document.querySelector(".rim-orbit");
        return el && getComputedStyle(el).transform !== before;
      }, before);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await rim.waitFor({ state: "hidden" });
      assert.equal(await mark.isVisible(), true);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await rim.waitFor();
      gate.resolve();
      await settled(host);
      await rim.waitFor({ state: "detached" });
      assert.equal(await mark.innerHTML(), resting);
    }
    assert.deepEqual(scenes, new Set(["chase", "sail", "satellite", "train", "pong", "plane", "snake"]));
  } finally {
    for (const gate of gates) gate.resolve();
  }
});
