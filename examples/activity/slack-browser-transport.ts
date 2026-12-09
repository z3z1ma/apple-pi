// Browser-backed Slack Web API transport. The private session jar supplies the cookie;
// requests execute in the signed-in browser context, which also preserves Slack's web
// client TLS/cookie behavior. No cookie value is logged or returned to the caller.
import { lstatSync } from "node:fs";
import { SourceError } from "./adapter.ts";
import { validSlackSession, type SlackSession } from "./slack-session.ts";

export interface BrowserPage {
  goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  evaluate<T>(fn: (arg: any) => Promise<T>, arg: unknown): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
}
export interface BrowserContext {
  cookies?(url: string): Promise<{ name: string; value: string }[]>;
  addCookies(cookies: { name: string; value: string; domain?: string; path?: string; url?: string }[]): Promise<void>;
  newPage(): Promise<BrowserPage>;
  pages(): BrowserPage[];
  close(): Promise<void>;
}
export interface BrowserTransportHost {
  launch(): Promise<BrowserContext>;
}
export interface BrowserFetch {
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  close(): Promise<void>;
}

/** Creates a fetch-compatible function backed by one persistent browser page.
 * Only Slack's fixed API origin is accepted; arbitrary URLs are never navigated.
 */
export async function createSlackBrowserFetch(
  session: SlackSession,
  host: BrowserTransportHost,
): Promise<BrowserFetch> {
  if (!validSlackSession(session)) throw new Error("session_invalid");
  const context = await host.launch();
  try {
    const existing = context.cookies ? await context.cookies("https://app.slack.com/") : [];
    if (existing.some((c) => c.name === "d" && c.value !== session.cookie))
      throw new SourceError("profile_session_mismatch", true);
    if (!existing.some((c) => c.name === "d"))
      await context.addCookies([{ name: "d", value: session.cookie, domain: ".slack.com", path: "/" }]);
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`https://app.slack.com/client/${session.workspaceId}`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    // Let the workspace client finish restoring its local session before API calls.
    await page.waitForTimeout(4000);
    const call = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = input instanceof Request ? new URL(input.url) : new URL(String(input));
      assertRequestAllowed(url, init);
      const headers = requestHeaders(init.headers);
      const sameOrigin = `${url.pathname}${url.search}`;
      const result = await page.evaluate(
        async ({ href, method, headers, body }) => {
          if (location.origin !== "https://app.slack.com") throw Error("signed-in Slack page required");
          const response = await fetch(href, {
            method,
            headers,
            body,
            credentials: "include",
            redirect: "error",
            cache: "no-store",
          });
          const reader = response.body?.getReader();
          if (!reader) throw Error("empty Slack response");
          const decoder = new TextDecoder();
          let bytes = 0,
            text = "";
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              bytes += value.byteLength;
              if (bytes > 1048576) throw Error("oversize Slack response");
              text += decoder.decode(value, { stream: true });
            }
            text += decoder.decode();
          } finally {
            await reader.cancel();
            reader.releaseLock();
          }
          return { status: response.status, text, headers: Object.fromEntries(response.headers.entries()) };
        },
        {
          href: sameOrigin,
          method: init.method ?? "GET",
          headers,
          body: typeof init.body === "string" ? init.body : undefined,
        },
      );
      const typed = result as { status: number; text: string; headers: Record<string, string> };
      return new Response(typed.text, { status: typed.status, headers: typed.headers });
    };
    return Object.assign(call, { close: () => context.close() });
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

/** Uses the installed Chrome through Playwright; import remains inert until called. */
export async function openSlackBrowserTransport(session: SlackSession, profile: string): Promise<BrowserFetch> {
  const st = lstatSync(profile);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || (st.mode & 0o777) !== 0o700)
    throw new SourceError("profile_not_private", true);
  const { chromium } = await import("playwright-core");
  return createSlackBrowserFetch(session, {
    launch: () =>
      chromium.launchPersistentContext(profile, {
        headless: true,
        channel: "chrome",
        args: ["--no-first-run"],
      }) as unknown as Promise<BrowserContext>,
  });
}

function assertRequestAllowed(url: URL, init: RequestInit): void {
  if (
    url.origin !== "https://app.slack.com" ||
    url.search ||
    !["/api/activity.feed", "/api/conversations.replies", "/api/conversations.info", "/api/users.info"].includes(
      url.pathname,
    ) ||
    init.method !== "POST"
  )
    throw new Error("browser_transport_url_refused");
}

function requestHeaders(input: HeadersInit | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of new Headers(input))
    if (key.toLowerCase() !== "cookie" && key.toLowerCase() !== "authorization") headers[key] = value;
  return headers;
}
