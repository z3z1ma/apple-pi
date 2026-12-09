import test from "node:test";
import assert from "node:assert/strict";
import { ReadWindow, approvalGuard, durableHold, failure, readAndCommit } from "../examples/activity/collect.ts";
import { SourceError } from "../examples/activity/adapter.ts";
const initial = "2026-12-08T10:00:00Z";
const base = Date.parse(initial);
const t = (v: number) => v;
const gap = { code: "cursor_gap", permanent: true };
test("legacy cursor starts at approved bound; cap cannot advance", () => {
  for (const provider of ["slack", "atlassian"] as const) {
    const cursor = provider === "slack" ? '{"v":2,"cursor":null}' : "opaque";
    const w = new ReadWindow(initial, cursor, provider, base + 1000);
    assert.equal(w.cutoff, base);
    w.observe([base + 500, base], t);
    w.pagination(true, "next");
    assert.throws(() => w.finish([]), gap);
    w.observe([base - 1], t);
    w.pagination(true, "next2");
    const page = w.finish([]);
    assert.equal(JSON.parse(page.nextCursor).watermark, new Date(base + 1000).toISOString());
  }
});
test("overlap and inclusive cutoff; detect disorder, malformed pagination, cursor loops", () => {
  const cursor = JSON.stringify({ v: 3, provider: "slack", watermark: new Date(base + 600000).toISOString() });
  const make = () => new ReadWindow(initial, cursor, "slack", base + 700000);
  let w = make();
  assert.equal(w.cutoff, base + 300000);
  w.observe([base + 400000, w.cutoff], t);
  w.pagination(true, "a");
  assert.equal(w.complete, false);
  w.observe([], t);
  assert.throws(() => w.pagination(true, "b"), gap);
  w = make();
  w.observe([base + 400000], t);
  w.pagination(true, "a");
  assert.throws(() => w.observe([base + 500000], t), gap);
  w.observe([base + 300000], t);
  assert.throws(() => w.pagination(true, "a"), gap);
  w = make();
  w.observe([], t);
  w.pagination(false, null);
  assert.equal(w.finish([]).more, false);
});
test("durable holds and provider retry hints", () => {
  assert.equal(durableHold({ error_code: "unauthorized", retry_at: null }, base), Infinity);
  assert.equal(
    durableHold({ error_code: "rate_limited", retry_at: new Date(base + 10000).toISOString() }, base),
    10000,
  );
  assert.equal(durableHold({ error_code: "rate_limited", retry_at: "garbage" }, base), Infinity);
  assert.equal(failure(new SourceError("unauthorized", true), 0, 60000, base).retryAt, null);
  assert.equal(
    failure(new SourceError("rate_limited", false, 3600000), 0, 60000, base).retryAt,
    new Date(base + 3600000).toISOString(),
  );
});
test("late results after cancellation, expiry or deadline never commit", async () => {
  for (const mode of ["stop", "expiry", "timeout"] as const) {
    let now = base,
      commits = 0;
    const stop = new AbortController();
    const guard = approvalGuard(new Date(base + 1000).toISOString(), stop.signal, () => now);
    await assert.rejects(
      readAndCommit(
        {
          commitPage() {
            commits++;
            return { inserted: 0, advanced: true, eligible: 0 };
          },
        },
        {
          async readPage() {
            if (mode === "stop") stop.abort();
            if (mode === "expiry") now = base + 1000;
            return { items: [], nextCursor: "new", more: false };
          },
        },
        "fixture",
        1,
        null,
        stop.signal,
        guard,
        mode === "timeout" ? 0 : Infinity,
      ),
    );
    assert.equal(commits, 0);
  }
});
test("startup wakes once for durable unreviewed exact revisions, even without polling", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { startupWake } = await import("../examples/activity/collect.ts");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE items(source_key,event_id,revision); CREATE TABLE review_dispositions(source_key,event_id,revision);
      INSERT INTO items VALUES ('a','1','x'),('a','1','y'),('a','2','x'),('b','3','x');
      INSERT INTO review_dispositions VALUES ('a','1','x');`);
    const lines: string[] = [];
    startupWake({ db }, "a", "fixture", (x) => lines.push(x));
    assert.deepEqual(lines, ["activity: 2 unreviewed fixture item(s)"]);
    startupWake({ db }, "absent", "fixture", (x) => lines.push(x));
    assert.equal(lines.length, 1);
  } finally {
    db.close();
  }
});
test("Slack replay freezes only enrichment; native conflicts still roll back, real revisions insert", async () => {
  const { Inbox } = await import("../examples/activity/inbox.ts");
  const { slackSnapshot } = await import("../examples/activity/collect.ts");
  const i = new Inbox(":memory:");
  try {
    i.registerSource({
      sourceKey: "s",
      scopeFingerprint: "fixture",
      adapter: "slack-attention",
      mode: "list",
      policyVersion: "test",
      initialCutoff: initial,
    });
    const stmt = i.db.prepare("SELECT title,excerpt,actor FROM items WHERE source_key=? AND event_id=? AND revision=?");
    let calls = 0;
    const page = async (revision: string) => ({
      items: [
        {
          eventId: "e",
          revision,
          conversationKey: "c",
          occurredAt: initial,
          kind: "slack.fixture",
          direct: true,
          ...(await slackSnapshot(stmt, "s", "e", revision, async () => ({
            title: "title" + ++calls,
            excerpt: "excerpt" + calls,
            actor: "actor" + calls,
          }))),
        },
      ],
      nextCursor: "v" + revision,
      more: false,
    });
    assert.equal(i.commitPage("s", 0, await page("1")).inserted, 1);
    assert.equal(i.commitPage("s", 1, await page("1")).inserted, 0);
    assert.equal(calls, 1);
    const conflict = await page("1");
    conflict.items[0]!.direct = false;
    assert.throws(() => i.commitPage("s", 2, conflict), { code: "revision_conflict" });
    assert.equal(i.getSource("s")?.cursor_version, 2);
    assert.equal(i.commitPage("s", 2, await page("2")).inserted, 1);
    assert.equal(calls, 2);
  } finally {
    i.close();
  }
});
test("DM bundle advances to a new message without changing upstream version; replays do not re-review", async () => {
  const { Inbox } = await import("../examples/activity/inbox.ts");
  const { slackDMRevision } = await import("../examples/activity/collect.ts");
  const i = new Inbox(":memory:");
  try {
    i.registerSource({
      sourceKey: "s",
      scopeFingerprint: "fixture",
      adapter: "slack-attention",
      mode: "list",
      policyVersion: "test",
      initialCutoff: initial,
    });
    const stmt = i.db.prepare(
      "SELECT conversation_key,kind,occurred_at,direct FROM items WHERE source_key=? AND event_id=? AND revision=?",
    );
    const revision = (ts: string, ch = "D123", at = initial, d = true) =>
      slackDMRevision(stmt, "s", "bundle", "1", ch, ts, at, d);
    const poll = (v: number, ts: string) =>
      i.commitPage("s", v, {
        items: [
          {
            eventId: "bundle",
            revision: revision(ts),
            conversationKey: "D123:" + ts,
            occurredAt: initial,
            kind: "slack.dm",
            direct: true,
            title: "dm",
            excerpt: "snapshot " + ts,
          },
        ],
        nextCursor: "v" + v,
        more: false,
      }).inserted;
    assert.equal(poll(0, "101.001"), 1);
    assert.equal(poll(1, "102.001"), 1);
    assert.equal(poll(2, "102.001"), 0);
    assert.equal(poll(3, "101.001"), 0);
    assert.equal(revision("101.001"), "1");
    for (const f of [
      () => revision("103.001", "D456"),
      () => revision("103.001", "D123", initial, false),
      () => revision("103.001", "D123", "2026-12-09T00:00:00Z"),
    ])
      assert.throws(f, { code: "revision_conflict" });
    assert.equal(i.db.prepare("select count(*) n from items").get()!.n, 2);
  } finally {
    i.close();
  }
});

test("injected Slack feed reads the head, freezes enrichment and dedupes revisions", async () => {
  const { Inbox } = await import("../examples/activity/inbox.ts");
  const { sources } = await import("../examples/activity/collect.ts");
  const inbox = new Inbox(":memory:");
  try {
    const cutoff = new Date(Date.now() - 60000).toISOString();
    const src = {
      sourceKey: "s",
      workspace: "fixture",
      initialCutoff: cutoff,
      policyVersion: "test",
      maxPages: 2,
      pageSize: 2,
    };
    const signal = new AbortController().signal;
    const row = {
      key: "bundle",
      version: "1",
      feed_ts: String(Date.now() / 1000),
      item: {
        type: "dm",
        bundle_info: { payload: { dm_entry: { latest_message: { channel: "D123", ts: "101.001" } } } },
      },
      title: "original",
    };
    const requests: unknown[] = [];
    const feed = {
      async readFeed(request: unknown) {
        requests.push(request);
        return { items: [row], nextCursor: null };
      },
    };
    await assert.rejects(sources(src, () => {}, signal, inbox).slack!(), { code: "invalid_config" });
    const { adapter } = await sources(src, () => {}, signal, inbox, feed).slack!();
    inbox.registerSource({
      sourceKey: "s",
      scopeFingerprint: "fixture",
      adapter: "slack-attention",
      mode: "list",
      policyVersion: "test",
      initialCutoff: cutoff,
    });
    const poll = async () => {
      const s = inbox.getSource("s")!;
      return readAndCommit(inbox, adapter, "s", s.cursor_version, s.cursor, signal, () => {});
    };
    assert.equal((await poll()).inserted, 1);
    row.title = "changed";
    assert.equal((await poll()).inserted, 0);
    row.item.bundle_info.payload.dm_entry.latest_message.ts = "102.001";
    assert.equal((await poll()).inserted, 1);
    assert.deepEqual(requests, Array(3).fill({ cursor: null, limit: 2 }));
    assert.deepEqual(
      inbox.db
        .prepare("SELECT title FROM items ORDER BY conversation_key")
        .all()
        .map((r) => r.title),
      ["original", "changed"],
    );
  } finally {
    inbox.close();
  }
});

test("Slack enrichment never substitutes a neighboring message for the referenced one", async () => {
  const { messageDetails } = await import("../examples/activity/providers/slack.ts");
  const ref = { channel: "D123", ts: "100.001", type: "dm" };
  const enrich = messageDetails(async (method, params) => {
    if (method === "conversations.info") return { ok: true, channel: { is_im: true } };
    assert.equal(method, "conversations.replies");
    assert.equal(params.limit, "1");
    assert.equal(params.latest, ref.ts);
    return { ok: true, messages: [{ ts: "99.999", text: "wrong message" }] };
  });
  assert.deepEqual(await enrich(ref, new AbortController().signal), { title: "dm in DM", excerpt: "" });
});

test("a changed DM target on a later, older Slack page survives the feed-time overlap", async () => {
  const { Inbox } = await import("../examples/activity/inbox.ts");
  const { sources } = await import("../examples/activity/collect.ts");
  const inbox = new Inbox(":memory:");
  try {
    const now = Date.now(),
      stamp = (minutes: number) => ((now - minutes * 60000) / 1000).toFixed(6);
    const src = {
      sourceKey: "s",
      workspace: "fixture",
      initialCutoff: new Date(now - 20 * 60000).toISOString(),
      policyVersion: "1",
      maxPages: 2,
      pageSize: 2,
    };
    const dm = {
      key: "bundle",
      version: "one",
      feed_ts: stamp(12),
      item: {
        type: "dm",
        bundle_info: { payload: { dm_entry: { latest_message: { channel: "D123", ts: stamp(12) } } } },
      },
    };
    const older = { key: "ordinary", version: "one", feed_ts: stamp(10), item: { type: "mention" } };
    const requests: (string | null)[] = [];
    const feed = {
      async readFeed({ cursor }: { cursor: string | null }) {
        requests.push(cursor);
        return cursor === null ? { items: [older], nextCursor: "second" } : { items: [dm], nextCursor: null };
      },
    };
    const signal = new AbortController().signal;
    const { adapter } = await sources(src, () => {}, signal, inbox, feed).slack!();
    inbox.registerSource({
      sourceKey: "s",
      scopeFingerprint: "test",
      adapter: "slack-attention",
      mode: "list",
      policyVersion: "1",
      initialCutoff: src.initialCutoff,
    });
    const poll = async () => {
      const s = inbox.getSource("s")!;
      return readAndCommit(inbox, adapter, "s", s.cursor_version, s.cursor, signal, () => {});
    };
    assert.equal((await poll()).inserted, 2);
    // Only the target changes. Even the new target is outside the overlap.
    dm.item.bundle_info.payload.dm_entry.latest_message.ts = stamp(7);
    assert.equal((await poll()).inserted, 1);
    assert.equal((await poll()).inserted, 0);
    assert.deepEqual(requests, [null, "second", null, "second", null, "second"]);
    const before = inbox.getSource("s");
    src.maxPages = 1;
    await assert.rejects(poll(), { code: "cursor_gap" });
    assert.deepEqual(inbox.getSource("s"), before);
  } finally {
    inbox.close();
  }
});
