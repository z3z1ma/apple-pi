import assert from "node:assert/strict";
import { test } from "node:test";
import { AtlassianAttentionAdapter } from "../examples/activity/providers/atlassian-attention.ts";

test("Atlassian notification groups become observations and stop at the cutoff", async () => {
  const node = (id: string, at: string, product = "jira") => ({
    groupId: "group-" + id,
    headNotification: {
      notificationId: id,
      timestamp: at,
      readState: "unread",
      category: "direct",
      analyticsAttributes: [{ key: "registrationProduct", value: product }],
      content: {
        type: "mentioned",
        message: "mentioned you",
        url: "https://example.atlassian.net/browse/EXAMPLE-1",
        entity: { title: "A title" },
      },
    },
  });
  const client = {
    async readFeed() {
      return {
        data: {
          notifications: {
            notificationFeed: {
              nodes: [node("new", "2026-12-07T20:28:58.978Z"), node("old", "2020-01-01T00:00:00.000Z", "confluence")],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      };
    },
  };
  const page = await new AtlassianAttentionAdapter(client, {
    site: "https://example.atlassian.net",
    routingAri: "ari:cloud:jira:site:workspace/1",
    initialCutoff: "2026-01-01T00:00:00.000Z",
    pageSize: 8,
    maxPages: 2,
  }).readPage(null, AbortSignal.timeout(1000));
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]!.kind, "jira.notification.mentioned");
  assert.equal(page.items[0]!.direct, true);
});

test("gateway request is JSON even on a GET; a 415 is a hard hold, not a retry", async () => {
  const { AtlassianNotificationFeedClient } =
    await import("../examples/activity/providers/atlassian-attention-client.ts");
  const client = new AtlassianNotificationFeedClient(
    {
      site: "https://example.atlassian.net",
      routingAri: "ari:cloud:jira::site/fixture",
      authorization: "Basic fixture",
    },
    async (url, init) => {
      assert.equal(new URL(String(url)).origin, "https://example.atlassian.net");
      assert.equal(new Headers(init?.headers).get("content-type"), "application/json");
      assert.equal(init?.redirect, "error");
      return new Response(null, { status: 415 });
    },
  );
  await assert.rejects(client.readFeed({ after: null, first: 1, product: null }, new AbortController().signal), {
    code: "unsupported_media_type",
    permanent: true,
  });
});
