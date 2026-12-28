import { chromium, type Page, type Request, type Route } from "playwright-core";
import { decodedAsset, staticFile } from "../server-assets.ts";
export type { Browser, Page, Request } from "playwright-core";

export function offlineBrowser() {
  return chromium
    .launch({
      channel: "chrome",
      timeout: 15000,
      chromiumSandbox: true,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("APPLE_PI_"))),
    })
    .catch((reason: unknown) => {
      console.error(
        "Offline preview needs Google Chrome installed in its standard location. Could not start Chrome:",
        reason instanceof Error ? reason.message : reason,
      );
      process.exit(1);
    });
}

const origin = "https://preview.invalid";
type Reply = Parameters<Route["fulfill"]>[0];
export type Diagnostic = (message: string) => void;

// No server or host session. Serve only the in-memory shell, explicit fixtures
// and packaged UI assets. Other origins and unknown resources never leave Chrome.
export async function openPreview(
  page: Page,
  shell: string,
  error: Diagnostic,
  respond: (path: string, request: Request) => Reply | undefined | Promise<Reply | undefined>,
) {
  page.on("pageerror", (reason) => error(reason.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") error(msg.text());
  });
  await page.context().route("**/*", async (route) => {
    try {
      const request = route.request();
      const { origin: from, pathname } = new URL(request.url());
      if (from !== origin) return await route.abort();
      if (pathname === "/") return await route.fulfill({ contentType: "text/html", body: shell });
      const reply = await respond(pathname, request);
      if (reply) return await route.fulfill(reply);
      const file = staticFile(pathname);
      if (file) await route.fulfill({ contentType: file[1], body: await decodedAsset(file) });
      else await route.abort();
    } catch (reason) {
      error(reason instanceof Error ? reason.message : String(reason));
      await route.abort().catch(() => {});
    }
  });
  await page.goto(origin);
}
