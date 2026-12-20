import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

function study(dark: string, picture = false) {
  const spec = {
    root: "themes",
    elements: {
      themes: {
        type: "Tabs",
        props: { tabs: ["Light", "Dark", "Before", "Quiet", "Evening"] },
        children: ["light", "dark", "before", "quiet", "evening"],
      },
      before: { type: "Text", props: { text: "Before" } },
      quiet: { type: "Text", props: { text: "Quiet" } },
      evening: { type: "Text", props: { text: "Evening" } },
      light: { type: "Text", props: { text: "Light sample" } },
      dark: { type: "Stack", props: {}, children: picture ? ["photo", "note"] : ["note"] },
      ...(picture && { photo: { type: "Image", props: { path: "/contrast.png" } } }),
      note: { type: "Text", props: { text: dark } },
    },
  };
  return "```view\n" + JSON.stringify(spec) + "\n```";
}

for (const inspect of [false, true]) {
  test(`Nucleus keeps the ${inspect ? "inspected" : "centered"} worker's open reply through replacement and Back`, async () => {
    // Repeated element IDs in two separate view blocks must not share a selection.
    const reply = `Theme comparison.\n\n${study("First sample")}\n\n${study("Check contrast against the night sky. ".repeat(240), inspect)}`;
    const { faux } = scriptedProvider({ Mira: [say(reply), say("Contrast checked.")] });
    const host = await startHost(tempDir("reading-"), tempDir("work-"), faux);
    await send(host, "Mira", "Compare themes.");
    await settled(host);
    const mira = host.state().trajectories.find((t) => t.name === "Mira")!;
    if (inspect) await host.call(null, "spawn", { name: "Sol", message: "" });
    const app = await serve(host, 0, () => {});
    const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
    let delay: Promise<void> | undefined;
    if (inspect)
      await page.route("**/api/file?*contrast.png", async (route) => {
        await delay;
        await route.fulfill({
          contentType: "image/svg+xml",
          headers: { "x-revision": "example" },
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="1800"><rect width="100%" height="100%" fill="navy"/></svg>',
        });
      });
    await page.goto(app.launchAt(`/nucleus/${inspect ? "Sol" : mira.id}`));
    const button = (name: string) => page.locator(".nucleus").getByRole("button", { name, exact: true });
    if (inspect) {
      await button("Find agent").click();
      await page.getByLabel("Find agent by name or task").fill("Mira");
      await button("Inspect Mira").click();
    } else await button("Inspect Mira").click();
    const body = page.locator(".nu-article .deck-body");
    await body.getByRole("tab", { name: "Dark" }).last().click();
    if (inspect) await body.locator(".rv-image img").waitFor();
    const top = await body.evaluate((node) => {
      node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
      return node.scrollTop;
    });
    assert.ok(top > 100);
    async function assertPlace() {
      await button("Newer reply").waitFor();
      assert.deepEqual(await body.getByRole("tab", { selected: true }).allTextContents(), ["Light", "Dark"]);
      await until(async () => (await body.evaluate((node) => node.scrollTop)) === top, "scroll offset restored");
    }
    await send(host, "Mira", "Check the contrast.");
    await assertPlace();
    await button("Details").click();
    await button("Results").click();
    await assertPlace();
    await button("Open conversation").click();
    await page.waitForURL(
      (url) => url.pathname === `/agent/${mira.id}` && url.searchParams.get("entry") === mira.last_text_id,
    );
    await page.locator(".log").waitFor();
    const gate = Promise.withResolvers<void>();
    delay = gate.promise;
    await page.goBack();
    if (inspect) {
      await body.locator(".rv-image").waitFor();
      gate.resolve();
      await body.locator(".rv-image img").waitFor();
    }
    await assertPlace();
    await page.locator('.composer .recipient[data-name="Mira"]').waitFor({ state: "attached" });
    await button("Newer reply").click();
    await body.getByText("Contrast checked.").waitFor();
    assert.equal(await body.evaluate((node) => node.scrollTop), 0);
    await button("Older reply").click();
    await assertPlace();
    await page.keyboard.press("ArrowLeft");
    await body.getByText("Contrast checked.").waitFor();
    await page.keyboard.press("ArrowRight");
    await assertPlace();
  });
}
