// Browser-backed Slack Web API transport. The private session jar supplies the cookie;
// requests execute in the signed-in browser context, which also preserves Slack's web
// client TLS/cookie behavior. No cookie value is logged or returned to the caller.
import { readSlackSession, validSlackSession, type SlackSession } from './slack-session.ts';

export interface BrowserPage {
  goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  evaluate<T>(fn: (arg: any) => Promise<T>, arg: unknown): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
}
export interface BrowserContext {
  cookies?(url: string): Promise<{name:string;value:string}[]>;
  addCookies(cookies: { name: string; value: string; domain?: string; path?: string; url?: string }[]): Promise<void>;
  newPage(): Promise<BrowserPage>;
  pages(): BrowserPage[];
  close(): Promise<void>;
}
export interface BrowserTransportHost { launch(): Promise<BrowserContext> }
export interface BrowserFetch { (input: RequestInfo | URL, init?: RequestInit): Promise<Response>; close(): Promise<void> }

/** Creates a fetch-compatible function backed by one persistent browser page.
 * Only Slack's fixed API origin is accepted; arbitrary URLs are never navigated.
 */
export async function createSlackBrowserFetch(session: SlackSession, host: BrowserTransportHost): Promise<BrowserFetch> {
  if (!validSlackSession(session)) throw new Error('session_invalid');
  const context = await host.launch();
  try {
    const existing = context.cookies ? await context.cookies('https://app.slack.com/').catch(() => []) : [];
    if (!existing.some(c => c.name === 'd')) await context.addCookies([{ name: 'd', value: session.cookie, domain: '.slack.com', path: '/' }]);
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(`https://app.slack.com/client/${session.workspaceId}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // Let the workspace client finish restoring its local session before API calls.
    await page.waitForTimeout(4000);
    const call = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = input instanceof Request ? new URL(input.url) : new URL(String(input));
      if (!['https://slack.com', 'https://app.slack.com'].includes(url.origin) || !url.pathname.startsWith('/api/')) throw new Error('browser_transport_url_refused');
      const headers: Record<string, string> = {};
      for (const [key, value] of new Headers(init.headers)) if (key.toLowerCase() !== 'cookie' && key.toLowerCase() !== 'authorization') headers[key] = value;
      const sameOrigin = `${url.pathname}${url.search}`;
      const result = await page.evaluate(async ({ href, method, headers, body }) => {
        const response = await fetch(href, { method, headers, body, credentials: 'include', redirect: 'error', cache: 'no-store' });
        const text = await response.text();
        return { status: response.status, text, headers: Object.fromEntries(response.headers.entries()) };
      }, { href: sameOrigin, method: init.method ?? 'GET', headers, body: typeof init.body === 'string' ? init.body : undefined });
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
export async function openSlackBrowserTransport(sessionPath: string, headless = true): Promise<BrowserFetch> {
  const session = readSlackSession(sessionPath);
  const { chromium } = await import('playwright-core');
  return createSlackBrowserFetch(session, { launch: () => chromium.launchPersistentContext(process.env.SLACK_BROWSER_PROFILE ?? `${process.env.HOME}/.apple-pi-slack-browser`, { headless, channel: 'chrome', args: ['--no-first-run'] }) as unknown as Promise<BrowserContext> });
}
