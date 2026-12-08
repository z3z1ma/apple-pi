// Capture a Slack browser session from a browser the human signed into: the opaque
// xoxc token from the team's local config and the `d` cookie. The browser is ordinary;
// the session is stored privately and used only for read-only Web API calls.
import { setTimeout as delay } from 'node:timers/promises';
import { defaultSessionPath, readSlackSession, validSlackSession, writeSlackSession, type SlackSession } from './slack-session.ts';
import { openSlackBrowserTransport } from './slack-browser-transport.ts';

const SIGN_IN_URL = 'https://app.slack.com/';
const SIGN_IN_MS = 15 * 60_000;
// The signed-in web client keeps each team's token in localStorage. This reads it; it
// changes nothing. A page outside a client workspace returns null.
const READ_TOKEN = `(() => {
  try {
    const config = JSON.parse(localStorage.getItem("localConfig_v2") || "null");
    if (!config || !config.teams) return null;
    const match = location.pathname.match(/^\\/client\\/([A-Z0-9]+)/);
    const id = (match && match[1]) || config.lastActiveTeamId || Object.keys(config.teams)[0];
    const team = id && config.teams[id];
    return team && typeof team.token === "string" && team.token.startsWith("xoxc-") ? { teamId: id, token: team.token } : null;
  } catch {
    return null;
  }
})()`;

export interface SessionPage { evaluate(expression: string): Promise<unknown> }
export interface SessionBrowser {
  pages(): Promise<SessionPage[]>;
  cookies(url: string): Promise<{ name: string; value: string }[]>;
  close(): Promise<void>;
}
export interface SessionHost {
  launch(): Promise<SessionBrowser>;
  now(): number;
  sleep(ms: number): Promise<void>;
}
export interface CaptureOptions { timeoutMs?: number; pollMs?: number }

/** Polls visible pages until a signed-in team token and its `d` cookie both exist. */
export async function captureSlackSession(host: SessionHost, options: CaptureOptions = {}): Promise<SlackSession | undefined> {
  const timeout = options.timeoutMs ?? SIGN_IN_MS;
  const poll = options.pollMs ?? 1000;
  if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > SIGN_IN_MS || !Number.isSafeInteger(poll) || poll < 250 || poll > 30_000) {
    throw new Error('capture_options_invalid');
  }
  const browser = await host.launch();
  const started = host.now();
  try {
    for (;;) {
      for (const page of await browser.pages()) {
        let found: unknown;
        try { found = await page.evaluate(READ_TOKEN); } catch { continue; }
        if (!found || typeof found !== 'object') continue;
        const { teamId, token } = found as { teamId?: unknown; token?: unknown };
        if (typeof teamId !== 'string' || typeof token !== 'string') continue;
        const cookies = await browser.cookies(SIGN_IN_URL).catch(() => []);
        const cookie = cookies.find(c => c.name === 'd')?.value;
        if (!cookie) continue;
        const session: SlackSession = { version: 1, workspaceId: teamId, token, cookie, capturedAt: new Date(host.now()).toISOString() };
        return validSlackSession(session) ? session : undefined;
      }
      if (host.now() - started >= timeout) return undefined;
      await host.sleep(poll);
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Verifies the session with Slack's own auth.test, using the browser's own cookie auth.
 * Returns the workspace id, or throws a fixed label without printing the session. */
export async function verifySlackSession(session: SlackSession, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<string> {
  if (!validSlackSession(session)) throw new Error('session_invalid');
  const response = await fetchImpl('https://slack.com/api/auth.test', {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: {
      Cookie: `d=${session.cookie}`,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
    },
    body: new URLSearchParams({ token: session.token }).toString(),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error('session_check_failed'); }
  const body = await response.json().catch(() => undefined) as { ok?: unknown; team_id?: unknown; error?: unknown } | undefined;
  if (body?.ok !== true) throw new Error(typeof body?.error === 'string' && /^[a-z_]{1,64}$/.test(body.error) ? `session_${body.error}` : 'session_check_failed');
  if (typeof body.team_id !== 'string' || body.team_id !== session.workspaceId) throw new Error('session_workspace_mismatch');
  return body.team_id;
}

/** Launches the installed Chromium through Playwright against a persistent profile. */
async function playwrightHost(profile: string, headless: boolean): Promise<SessionHost> {
  const { chromium } = await import('playwright-core');
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  return {
    now: Date.now,
    sleep: (ms) => delay(ms),
    async launch() {
      context = await chromium.launchPersistentContext(profile, { headless, channel: 'chrome', args: ['--no-first-run'] });
      const first = context.pages()[0] ?? await context.newPage();
      if (!/app\\.slack\\.com|slack\\.com/.test(first.url())) await first.goto(SIGN_IN_URL).catch(() => {});
      return {
        pages: async () => context!.pages(),
        cookies: (url) => context!.cookies(url),
        close: async () => { await context!.close(); },
      };
    },
  };
}

if (import.meta.main) {
  const [flag, ...extra] = process.argv.slice(2);
  const profile = process.env.SLACK_BROWSER_PROFILE;
  try {
    if (flag === '--check') {
      if (extra.length) throw new Error('usage');
      const path = defaultSessionPath();
      const session = readSlackSession(path);
      const transport = await openSlackBrowserTransport(path, true);
      try {
        const workspace = await verifySlackSession(session, transport);
        console.log(`Session for ${workspace} verified; captured ${session.capturedAt}.`);
      } finally { await transport.close(); }
    } else if (flag === undefined) {
      if (!profile) throw new Error('SLACK_BROWSER_PROFILE is required');
      const session = await captureSlackSession(await playwrightHost(profile, false));
      if (!session) throw new Error('sign_in_not_completed');
      const path = defaultSessionPath();
      writeSlackSession(session, path);
      try {
        const transport = await openSlackBrowserTransport(path, true);
        try {
          const workspace = await verifySlackSession(session, transport);
          console.log(`Signed in to ${workspace}; session stored privately at ${path}.`);
        } finally { await transport.close(); }
      } catch (error) {
        // Do not leave a session that failed verification looking usable.
        const { rmSync } = await import('node:fs');
        rmSync(path, { force: true });
        throw error;
      }
    } else {
      throw new Error('usage');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'session_capture_failed');
    process.exitCode = 1;
  }
}
