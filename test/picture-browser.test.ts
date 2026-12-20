import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("reply pictures share frame size across tabs; expansion has independent zoom and returns to the comparison", async () => {
  const view = {
    root: "comparison",
    elements: {
      comparison: { type: "Tabs", props: { tabs: ["Day", "Night"] }, children: ["day", "night"] },
      day: { type: "Image", props: { path: "/day.png" } },
      night: { type: "Image", props: { path: "/night.png" } },
    },
  };
  const { faux } = scriptedProvider({ Mira: [say("```view\n" + JSON.stringify(view) + "\n```")] });
  const host = await startHost(tempDir("picture-"), tempDir("work-"), faux);
  await send(host, "Mira", "Compare these images.");
  await settled(host);
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.route("**/api/file?*.png", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      headers: { "x-revision": "example" },
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${route.request().url().includes("day.png") ? 300 : 1200}"><rect width="100%" height="100%" fill="navy"/></svg>`,
    }),
  );
  await page.goto(app.launchAt("/nucleus/Mira"));
  await page.getByRole("button", { name: "Inspect Mira", exact: true }).click();
  const body = page.locator(".nu-article .deck-body");
  const image = body.locator(".rv-layer img:visible");
  await until(async () => {
    const width = (await image.boundingBox())?.width ?? 0;
    return width > 250 && width <= 561;
  }, "day image fits compact frame");
  const box = (await image.boundingBox())!;
  assert.ok(box.width <= 561 && box.width > 250);
  assert.ok(Math.abs(box.width / box.height - 3) < 0.01);
  await body.getByRole("button", { name: "Larger image" }).click();
  await until(async () => (await image.boundingBox())!.width > box.width + 30, "large preview");
  await body.getByRole("tab", { name: "Night" }).click();
  await until(async () => ((await image.boundingBox())?.height ?? 0) > 370, "second image shares the large frame");
  await body.getByRole("button", { name: "Compact image" }).click();
  await until(async () => (await image.boundingBox())!.height <= 290, "compact again");
  const night = (await image.boundingBox())!;
  assert.ok(Math.abs(night.width / night.height - 0.75) < 0.01);
  const expand = body.getByRole("button", { name: "Expand image" });
  await expand.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "/night.png" });
  await dialog.waitFor();
  assert.ok((await dialog.boundingBox())!.width > 1300);
  await page.keyboard.press("2");
  await dialog.getByRole("radio", { name: "200%", checked: true }).waitFor();
  assert.equal((await dialog.locator("img").boundingBox())!.width, 1800);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await expand.evaluate((e) => e === document.activeElement));
  assert.equal((await image.boundingBox())!.height, night.height);
  await image.click();
  await dialog.getByRole("radio", { name: "Fit", checked: true }).waitFor();
  await dialog.getByRole("button", { name: "Close image" }).click();
  await dialog.waitFor({ state: "hidden" });
});
