import type { FrameLocator, Page } from "playwright-core";

export const detailButton = (page: Page | FrameLocator) => page.getByRole("button", { name: /^Record detail:/ });

export async function showDetail(page: Page | FrameLocator, level: "conversation" | "tools" | "full") {
  const button = detailButton(page);
  for (let n = 0; n < 2 && (await button.getAttribute("value")) !== level; n++) await button.click();
  await page.locator(`.record-view[data-detail="${level}"]`).waitFor();
}
