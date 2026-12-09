import { test } from "node:test";
import assert from "node:assert/strict";
import { GitHubAttentionAdapter } from "../examples/activity/providers/github-attention.ts";
import { GitHubAttentionRestClient } from "../examples/activity/providers/github-attention-client.ts";
const signal = new AbortController().signal;
const cutoff = "2026-01-01T00:00:00.000Z";
const cfg = {
  approval: "github-personal-notifications",
  accountKey: "synthetic-person",
  sourceKey: "attention",
  policyVersion: "v1",
  mode: "list",
  initialCutoff: cutoff,
  approvedUntil: "2026-01-02T00:00:00.000Z",
  timeoutMs: 1000,
  pageSize: 3,
  maxPages: 2,
};
const start = Date.parse("2026-01-01T00:02:00Z");
const fixture = (id: string, type = "Issue", reason = "mention", unread = true) => ({
  id,
  updated_at: "2026-01-01T00:01:00Z",
  repository: { full_name: "fictional/agenda" },
  subject: { type, title: "Meeting agenda", url: "https://example.invalid/not-followed" },
  unread,
  reason,
});
const json = (v: unknown, headers?: HeadersInit) =>
  new Response(JSON.stringify(v), headers === undefined ? {} : { headers });
test("personal endpoint only; subscribed and direct relevance; exclude read and nonordinary alerts; atomic page drain", async () => {
  const seen: URL[] = [];
  const client = new GitHubAttentionRestClient({ authorization: "Bearer synthetic" }, async (input, init) => {
    const url = new URL(String(input));
    seen.push(url);
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(url.pathname, "/notifications");
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.signal, signal);
    assert.equal(url.searchParams.get("all"), "false");
    assert.equal(url.searchParams.get("participating"), "false");
    assert.equal(url.searchParams.get("since"), "2025-12-31T23:59:59Z");
    assert.equal(url.searchParams.get("before"), "2026-01-01T00:02:00Z");
    if (seen.length === 1) {
      const next = new URL(url);
      next.searchParams.set("page", "2");
      return json(
        [
          fixture("1", "Issue", "subscribed"),
          fixture("2", "RepositoryVulnerabilityAlert", "security_alert"),
          fixture("3", "Issue", "mention", false),
        ],
        { link: `<${next.href}>; rel="next"` },
      );
    }
    return json([{ ...fixture("4", "PullRequest", "review_requested"), repository: { full_name: "different/team" } }]);
  });
  const adapter = new GitHubAttentionAdapter(client, cfg, () => start);
  const page = await adapter.readPage(null, signal);
  assert.equal(page.more, false);
  assert.equal(seen.length, 2);
  assert.deepEqual(
    page.items.map((i) => [i.eventId, i.direct]),
    [
      ["notification:1", false],
      ["notification:4", true],
    ],
  );
  assert.ok(page.items.every((i) => i.url === undefined));
  assert.deepEqual((await adapter.readPage(page.nextCursor, signal)).items, []);
  assert.equal(seen.length, 2);
  await assert.rejects(
    new GitHubAttentionAdapter(client, { ...cfg, accountKey: "other" }, () => start).readPage(page.nextCursor, signal),
    { code: "cursor_gap" },
  );
});
test("incomplete or suspicious pagination never returns a partial page", async () => {
  for (const invalid of ["cap", "foreign", "duplicate"] as const) {
    const client = new GitHubAttentionRestClient({ authorization: "Bearer synthetic" }, async (input) => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("page"));
      const next = new URL(url);
      next.searchParams.set("page", String(page + 1));
      if (invalid === "foreign") next.hostname = "example.invalid";
      return json([fixture(invalid === "duplicate" ? "1" : String(page))], { link: `<${next.href}>; rel="next"` });
    });
    await assert.rejects(new GitHubAttentionAdapter(client, cfg, () => start).readPage(null, signal), {
      code: "cursor_gap",
    });
  }
});

test("late threads inside the approved lookback survive a newer since watermark", async () => {
  let now = start;
  const late = fixture("1"); // updated before the next poll's since, but after initialCutoff
  const adapter = new GitHubAttentionAdapter(
    {
      async readNotifications({ since }) {
        if (now === start) return { notifications: [], more: false };
        assert.ok(late.updated_at < since);
        return { notifications: [late, { ...fixture("2"), updated_at: "2025-12-31T23:59:59Z" }], more: false };
      },
    },
    cfg,
    () => now,
  );
  const first = await adapter.readPage(null, signal);
  now += 60_000;
  const second = await adapter.readPage(first.nextCursor, signal);
  assert.deepEqual(
    second.items.map((i) => i.eventId),
    ["notification:1"],
  );
  now += 60_000;
  assert.deepEqual((await adapter.readPage(second.nextCursor, signal)).items, second.items);
});
