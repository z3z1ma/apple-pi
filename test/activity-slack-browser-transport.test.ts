import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSlackBrowserFetch,
  type BrowserContext,
  type BrowserPage,
} from "../examples/activity/slack-browser-transport.ts";
import type { SlackSession } from "../examples/activity/slack-session.ts";

const session: SlackSession = {
  version: 1,
  workspaceId: "TDEMO",
  token: "xoxc-synthetic-token-value",
  cookie: "xoxd-synthetic-cookie-value",
  capturedAt: "2026-01-01T00:00:00.000Z",
};

test("browser transport installs the private cookie and uses same-origin Slack API fetches", async () => {
  const added: unknown[] = [];
  const calls: unknown[] = [];
  let closed = 0;
  const page: BrowserPage = {
    goto: async (url) => {
      assert.equal(url, "https://app.slack.com/client/TDEMO");
    },
    waitForTimeout: async (ms) => {
      assert.equal(ms, 4000);
    },
    evaluate: async (_fn, arg) => {
      calls.push(arg);
      return {
        status: 200,
        text: JSON.stringify({ ok: true, team_id: "TDEMO" }),
        headers: { "content-type": "application/json" },
      } as any;
    },
  };
  const context: BrowserContext = {
    cookies: async () => [],
    addCookies: async (cookies) => {
      added.push(...cookies);
    },
    newPage: async () => page,
    pages: () => [page],
    close: async () => {
      closed++;
    },
  };
  const transport = await createSlackBrowserFetch(session, { launch: async () => context });
  const response = await transport("https://app.slack.com/api/activity.feed", {
    method: "POST",
    headers: { Cookie: "do-not-forward", Accept: "application/json" },
    body: "token=synthetic",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, team_id: "TDEMO" });
  assert.deepEqual(added, [{ name: "d", value: session.cookie, domain: ".slack.com", path: "/" }]);
  assert.deepEqual(calls[0], {
    href: "/api/activity.feed",
    method: "POST",
    headers: { accept: "application/json" },
    body: "token=synthetic",
  });
  await assert.rejects(transport("https://example.invalid/api/auth.test"), /browser_transport_url_refused/);
  await assert.rejects(transport("https://app.slack.com/api/chat.postMessage", { method: "POST" }), /refused/);
  await transport.close();
  assert.equal(closed, 1);
});

test("browser transport reuses an existing profile cookie and closes on setup failure", async () => {
  let closed = 0;
  const page: BrowserPage = {
    goto: async () => {
      throw new Error("synthetic navigation failure");
    },
    waitForTimeout: async () => {},
    evaluate: async () => {
      throw new Error("unused");
    },
  };
  const context: BrowserContext = {
    cookies: async () => [{ name: "d", value: session.cookie }],
    addCookies: async () => {
      throw new Error("must not overwrite");
    },
    newPage: async () => page,
    pages: () => [page],
    close: async () => {
      closed++;
    },
  };
  await assert.rejects(
    createSlackBrowserFetch(session, { launch: async () => context }),
    /synthetic navigation failure/,
  );
  assert.equal(closed, 1);
});

test("a mismatched profile stops before navigation or credential use", async () => {
  let closed = false;
  const context: BrowserContext = {
    cookies: async () => [{ name: "d", value: "different" }],
    addCookies: async () => assert.fail(),
    pages: () => [],
    newPage: async () => assert.fail(),
    close: async () => {
      closed = true;
    },
  };
  await assert.rejects(createSlackBrowserFetch(session, { launch: async () => context }), {
    code: "profile_session_mismatch",
  });
  assert.ok(closed);
});
