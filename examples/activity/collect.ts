// Activity Factory collector: one process per source. Reads a provider feed, commits new
// observations atomically with the cursor, and prints one
// line per poll that stored something new. That line wakes the owning Triage agent.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { Inbox } from "./inbox.ts";
import { normalize, SourceError, type Page, type Observation, type SourceAdapter } from "./adapter.ts";
import { GitHubAttentionAdapter } from "./providers/github-attention.ts";
import { GitHubAttentionRestClient } from "./providers/github-attention-client.ts";
import { AtlassianAttentionAdapter } from "./providers/atlassian-attention.ts";
import { AtlassianNotificationFeedClient } from "./providers/atlassian-attention-client.ts";
import { boundedJson } from "./providers/bounded-json.ts";
import { readConfig, assertLocalBinding, sourceNames, type SourceName } from "./config.ts";

import { openSlackFeed, type SlackReference } from "./providers/slack.ts";
export interface SlackActivityClient {
  enrich?(ref: SlackReference, signal: AbortSignal): Promise<Snapshot>;
  readFeed(request: { cursor: string | null; limit: number }, signal: AbortSignal): Promise<unknown>;
}
type Opened = {
  adapter: SourceAdapter;
  scope: unknown;
  adapterName: string;
  close?: (() => Promise<void>) | undefined;
};
// Only explicitly transient identity-read failures are retried. Local credential,
// browser/profile and registration errors must not turn into an endless retry.
async function setupIdentity(url: string, init: RequestInit, signal: AbortSignal, timeoutMs: number, code: string) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const timeoutAt = Date.now() + timeoutMs;
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: deadline });
    deadline.throwIfAborted();
    if (!response.ok) throw identityResponseError(response, code);
    const body = await boundedJson(response, deadline);
    deadline.throwIfAborted();
    if (Date.now() >= timeoutAt) throw new SourceError("timeout");
    return body;
  } catch (e) {
    signal.throwIfAborted();
    if (deadline.aborted || (e instanceof Error && e.name === "TimeoutError")) throw new SourceError("timeout");
    if (e instanceof SourceError) throw e;
    // Fetch/stream failures are transient; malformed JSON is not a verified identity.
    if (e instanceof TypeError) throw new SourceError(code);
    throw new SourceError("invalid_record", true);
  }
}
function identityRetryHint(retry: string | null) {
  return retry !== null && /^\d{1,5}$/.test(retry) ? Number(retry) * 1000 : undefined;
}
function identityResponseError(response: Response, code: string) {
  void response.body?.cancel().catch(() => {});
  const status = response.status;
  const limited =
    status === 429 ||
    (status === 403 && (response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0"));
  const retry = response.headers.get("retry-after");
  const hint = identityRetryHint(retry);
  return new SourceError(
    limited ? "rate_limited" : code,
    !limited && status !== 408 && (status < 500 || status >= 600),
    hint,
  );
}
export function sources(
  src: any,
  guard: () => void,
  signal: AbortSignal,
  inbox: Pick<Inbox, "db">,
  slackFeed?: SlackActivityClient,
): Record<string, () => Promise<Opened>> {
  return {
    async github() {
      const gh = (...a: string[]) => {
        guard();
        return execFileSync(src.gh ?? "gh", a, {
          encoding: "utf8",
          timeout: 20000,
          maxBuffer: 1024 * 1024,
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
      };
      const authorization = `Bearer ${gh("auth", "token", "--hostname", "github.com", "--user", src.account)}`;
      guard();
      const user = (await setupIdentity(
        "https://api.github.com/user",
        { headers: { Authorization: authorization } },
        signal,
        src.timeoutMs,
        "identity_read_failed",
      )) as { login?: string };
      if (user?.login?.toLowerCase() !== src.account.toLowerCase()) throw new SourceError("account_mismatch", true);
      const scope = {
        accountKey: src.account,
        initialCutoff: src.initialCutoff,
        pageSize: src.pageSize,
        maxPages: src.maxPages,
      };
      const client = new GitHubAttentionRestClient({ authorization }, (u, i) => {
        guard();
        return fetch(u, i);
      });
      // The adapter keeps its own time watermark; a fresh clock per poll is required.
      const adapter: SourceAdapter = { readPage: (c, s) => new GitHubAttentionAdapter(client, scope).readPage(c, s) };
      return { adapter, scope, adapterName: "github-attention" };
    },
    async atlassian() {
      guard();
      const { JIRA_EMAIL: email, JIRA_API_TOKEN: token } = process.env;
      if (!/^https:\/\/[a-z0-9-]+\.atlassian\.net$/.test(src.site)) throw new SourceError("invalid_config", true);
      if (!email || !token) throw new SourceError("credentials_missing", true);
      guard();
      const tenant = (await setupIdentity(
        `${src.site}/_edge/tenant_info`,
        {},
        signal,
        src.timeoutMs,
        "read_failed",
      )) as { cloudId?: unknown };
      if (typeof tenant?.cloudId !== "string" || !/^[a-zA-Z0-9-]{1,128}$/.test(tenant.cloudId))
        throw new SourceError("invalid_record", true);
      guard();
      const scope = {
        site: src.site,
        routingAri: `ari:cloud:jira::site/${tenant.cloudId}`,
        initialCutoff: src.initialCutoff,
        pageSize: src.pageSize,
        maxPages: src.maxPages,
        product: null,
      };
      const client = new AtlassianNotificationFeedClient(
        {
          site: src.site,
          routingAri: scope.routingAri,
          authorization: "Basic " + Buffer.from(`${email}:${token}`).toString("base64"),
        },
        fetch,
      );
      // The bell is a mutable newest-first feed, not a log: always reread the head; revisions dedupe.
      const adapter: SourceAdapter = {
        async readPage(cursor, signal) {
          const window = new ReadWindow(src.initialCutoff, cursor, "atlassian");
          const checked = {
            async readFeed(request: Parameters<typeof client.readFeed>[0], signal: AbortSignal) {
              guard();
              signal.throwIfAborted();
              const raw: any = await client.readFeed(request, signal);
              guard();
              signal.throwIfAborted();
              const feed = raw?.data?.notifications?.notificationFeed;
              window.observe(feed?.nodes, (row: any) => Date.parse(row?.headNotification?.timestamp));
              window.pagination(feed?.pageInfo?.hasNextPage, feed?.pageInfo?.endCursor);
              return raw;
            },
          };
          const page = await new AtlassianAttentionAdapter(checked, {
            ...scope,
            initialCutoff: new Date(window.cutoff).toISOString(),
          }).readPage(null, signal);
          return window.finish(page.items);
        },
      };
      return { adapter, scope, adapterName: "atlassian-attention" };
    },
    async slack() {
      guard();
      const dmBase = inbox.db.prepare(
        "SELECT conversation_key,kind,occurred_at,direct FROM items WHERE source_key=? AND event_id=? AND revision=?",
      );
      const existingSnapshot = inbox.db.prepare(
        "SELECT title,excerpt,actor FROM items WHERE source_key=? AND event_id=? AND revision=?",
      );
      const live = slackFeed ? undefined : await openSlackFeed(src, guard);
      const feed = slackFeed ?? live!.feed;
      // Find the message an activity row points at, wherever Slack nests it.
      const pointer = (v: any): SlackPointer => {
        const out: any = {};
        const walk = (o: any) => {
          if (!o || typeof o !== "object") return;
          out.channel ??= o.channel_id ?? stringOrUndefined(o.channel);
          out.ts ??= o.latest_ts ?? stringOrUndefined(o.ts);
          out.thread ??= o.thread_ts;
          for (const x of Object.values(o)) walk(x);
        };
        walk(v);
        return out;
      };
      async function readRow(row: any, seen: Set<string>, window: ReadWindow, signal: AbortSignal) {
        validateSlackRow(row, seen);
        const at = slackTime(row);
        if (at < window.scanFloor) return undefined;
        const direct = slackDirect(row);
        const occurredAt = new Date(at).toISOString();
        // Slack's DM bundle can update latest_message without changing key, version or feed_ts.
        const dm = row.item.bundle_info?.payload?.dm_entry?.latest_message;
        const targetedDM = isTargetedDM(row, dm);
        // feed_ts timestamps the bundle, not its latest message. Within the
        // approved feed window, compare DM targets by identity, not wall time.
        if (at < window.cutoff && !targetedDM) return undefined;
        const p = targetedDM ? { channel: dm.channel, ts: dm.ts, thread: undefined } : pointer(row.item);
        const revision = targetedDM
          ? slackDMRevision(dmBase, src.sourceKey, row.key, row.version, dm.channel, dm.ts, occurredAt, direct)
          : row.version;
        // Only these three fields come from mutable lookups. Freeze them at first
        // observation; all feed-native fields still go through Inbox's conflict check.
        const snapshot = await slackSnapshot(existingSnapshot, src.sourceKey, row.key, revision, async () => {
          return enrichSlackRow(row, p, feed, signal);
        });
        return normalize({
          eventId: row.key,
          revision,
          conversationKey: slackConversationKey(p, row.key),
          occurredAt,
          kind: `slack.${row.item.type}`,
          ...snapshot,
          direct,
        });
      }
      const adapter: SourceAdapter = {
        async readPage(cursor, signal): Promise<Page> {
          const window = new ReadWindow(src.initialCutoff, cursor, "slack");
          let next: string | null = null;
          const items = [];
          const seen = new Set<string>();
          for (let page = 0; page < src.maxPages; page++) {
            guard();
            signal.throwIfAborted();
            const body: any = await feed.readFeed({ cursor: next, limit: src.pageSize }, signal);
            guard();
            signal.throwIfAborted();
            if (!body || !Array.isArray(body.items) || body.items.length > src.pageSize)
              throw new SourceError("invalid_record", true);
            window.observe(body.items, slackTime);
            window.pagination(body.nextCursor !== null, body.nextCursor);
            for (const row of body.items) {
              const item = await readRow(row, seen, window, signal);
              if (item) items.push(item);
            }
            next = body.nextCursor;
            // Stop at the approved feed boundary or a validated end, never at the overlap alone.
            if (window.complete) break;
          }
          return window.finish(items);
        },
      };
      return {
        adapter,
        close: live?.close,
        scope: {
          workspace: live?.workspace ?? src.workspace,
          initialCutoff: src.initialCutoff,
          policy: src.policyVersion,
        },
        adapterName: "slack-attention",
      };
    },
  };
}

function slackDirect(row: any) {
  return ["at_user", "dm", "at_user_group", "keyword", "thread_v2"].includes(row.item.type) && row.is_bot !== true;
}
function isTargetedDM(row: any, dm: any) {
  return row.item.type === "dm" && typeof dm?.channel === "string" && typeof dm?.ts === "string";
}
type SlackPointer = { channel?: string; ts?: string; thread?: string | undefined };
function slackConversationKey(p: SlackPointer, key: string) {
  return p.channel ? `${p.channel}:${p.thread ?? p.ts}` : key;
}
function validateSlackRow(row: any, seen: Set<string>) {
  if (
    typeof row.key !== "string" ||
    !row.key ||
    typeof row.version !== "string" ||
    !row.version ||
    typeof row.item?.type !== "string"
  )
    throw new SourceError("invalid_record", true);
  if (seen.has(row.key)) throw new SourceError("cursor_gap", true);
  seen.add(row.key);
}
async function enrichSlackRow(
  row: any,
  p: SlackPointer,
  feed: SlackActivityClient,
  signal: AbortSignal,
): Promise<Snapshot> {
  if (feed.enrich)
    return feed.enrich(
      { ...p, type: row.item.type, author: row.item.message?.author_user_id } as SlackReference,
      signal,
    );
  const title = typeof row.title === "string" ? row.title : String(row.item.type).replaceAll("_", " ");
  return {
    title: title.slice(0, 1024),
    excerpt: typeof row.excerpt === "string" ? row.excerpt.slice(0, 8000) : "",
    ...(typeof row.actor === "string" ? { actor: row.actor } : {}),
  };
}
// Backwards-compatible identity for DM bundles: the first target keeps the native version.
// A different valid latest-message ts in the same channel is a new observation, not a
// rewrite of a reviewed message. Other differences are not licensed by this rule.
function validDMTime(ts: string | undefined) {
  return /^\d{1,13}\.\d{1,6}$/.test(ts ?? "");
}
function validDMTarget(version: string, channel: string, ts: string) {
  return !version.startsWith("dm-target:") && /^[CDG][A-Z0-9]+$/.test(channel) && /^\d{1,13}\.\d{1,6}$/.test(ts);
}
export function slackDMRevision(
  lookup: import("node:sqlite").StatementSync,
  source: string,
  event: string,
  version: string,
  channel: string,
  ts: string,
  at: string,
  direct: boolean,
) {
  if (!validDMTarget(version, channel, ts)) throw new SourceError("invalid_record", true);
  const base = lookup.get(source, event, version);
  if (!base || base.conversation_key === `${channel}:${ts}`) return version;
  const [oldChannel, oldTs, ...rest] = String(base.conversation_key).split(":");
  if (
    rest.length ||
    oldChannel !== channel ||
    !validDMTime(oldTs) ||
    base.kind !== "slack.dm" ||
    base.occurred_at !== at ||
    base.direct !== Number(direct)
  )
    throw new SourceError("revision_conflict", true);
  return (
    "dm-target:" +
    createHash("sha256")
      .update(JSON.stringify([version, channel, ts]))
      .digest("hex")
  );
}

function stringOrUndefined(v: unknown) {
  return typeof v === "string" ? v : undefined;
}

type Snapshot = Pick<Observation, "title" | "excerpt" | "actor">;
export async function slackSnapshot(
  lookup: import("node:sqlite").StatementSync,
  source: string,
  event: string,
  revision: string,
  enrich: () => Promise<Snapshot>,
): Promise<Snapshot> {
  const r = lookup.get(source, event, revision);
  if (!r) return enrich();
  return {
    title: r.title as string,
    excerpt: r.excerpt as string,
    ...(r.actor === null ? {} : { actor: r.actor as string }),
  };
}

// The mutable feeds are reread from their heads. Persist a time checkpoint only
// after reaching the overlap boundary or a validated end. Legacy cursors were
// opaque/end markers, not proof of coverage; retain the approved initial bound.
const overlapMs = 5 * 60_000;
function validWatermark(prior: number, initial: number, now: number) {
  return Number.isFinite(prior) && prior >= initial && prior <= now;
}
function priorWatermark(cursor: string | null, provider: string, initial: number, now: number) {
  if (cursor === null) return initial;
  const decoded = decodeCursor(cursor);
  if (decoded?.v === 3) {
    const prior = Date.parse(decoded.watermark);
    if (decoded.provider !== provider || !validWatermark(prior, initial, now))
      throw new SourceError("cursor_gap", true);
    return prior;
  }
  if (provider === "slack" && (decoded?.v !== 2 || decoded.cursor !== null)) throw new SourceError("cursor_gap", true);
  return initial;
}
function decodeCursor(cursor: string) {
  try {
    return JSON.parse(cursor);
  } catch {
    return undefined; /* legacy Atlassian opaque cursor */
  }
}
export class ReadWindow {
  readonly cutoff: number;
  readonly scanFloor: number;
  readonly #watermark: number;
  readonly #provider: string;
  #oldest = Infinity;
  #count = 0;
  #end = false;
  #seen = new Set<string>();
  constructor(initialCutoff: string, cursor: string | null, provider: "slack" | "atlassian", now = Date.now()) {
    const initial = Date.parse(initialCutoff);
    if (!Number.isFinite(initial) || !Number.isFinite(now) || now < initial)
      throw new SourceError("invalid_clock", true);
    const prior = priorWatermark(cursor, provider, initial, now);
    this.cutoff = Math.max(initial, prior - overlapMs);
    // Only feed_ts is ordered. Slack's older pages can still carry a changed DM
    // target, so stopping at the moving overlap would silently skip a revision.
    this.scanFloor = provider === "slack" ? initial : this.cutoff;
    this.#watermark = now;
    this.#provider = provider;
  }
  observe(rows: unknown, time: (row: any) => number) {
    if (!Array.isArray(rows)) throw new SourceError("invalid_record", true);
    this.#count = rows.length;
    for (const row of rows) {
      const at = time(row);
      if (!Number.isFinite(at) || at < 0) throw new SourceError("invalid_record", true);
      if (at > this.#oldest) throw new SourceError("cursor_gap", true);
      this.#oldest = at;
    }
  }
  pagination(more: unknown, next: unknown) {
    if (typeof more !== "boolean") throw new SourceError("invalid_record", true);
    if (more) {
      if (!this.#count || typeof next !== "string" || !next || this.#seen.has(next))
        throw new SourceError("cursor_gap", true);
      this.#seen.add(next);
    }
    this.#end = !more;
  }
  get complete() {
    return this.#end || this.#oldest < this.scanFloor;
  }
  finish(items: Observation[]): Page {
    if (!this.complete) throw new SourceError("cursor_gap", true);
    // Do not jump beyond the poll start, even if the head changed during the read.
    return {
      items,
      nextCursor: JSON.stringify({
        v: 3,
        provider: this.#provider,
        watermark: new Date(this.#watermark).toISOString(),
      }),
      more: false,
    };
  }
}
function slackTime(row: any): number {
  if (typeof row?.feed_ts !== "string" || !/^\d+(\.\d+)?$/.test(row.feed_ts))
    throw new SourceError("invalid_record", true);
  return Math.round(Number(row.feed_ts) * 1000);
}

export function approvalGuard(approvedUntil: string, signal: AbortSignal, now = Date.now) {
  const until = Date.parse(approvedUntil);
  return () => {
    signal.throwIfAborted();
    if (!Number.isFinite(until) || now() >= until) throw new SourceError("approval_expired", true);
  };
}
export function durableHold(
  s: { error_code: string | null; retry_at: string | null } | undefined,
  now = Date.now(),
): number {
  if (!s) return 0;
  if (s.retry_at !== null) {
    const at = Date.parse(s.retry_at);
    return Number.isFinite(at) ? Math.max(0, at - now) : Infinity;
  }
  return s.error_code ? Infinity : 0;
}
function retryHint(hint: unknown) {
  return typeof hint === "number" && Number.isFinite(hint) && hint >= 0 ? hint : 0;
}
export function failure(e: unknown, consecutive: number, interval: number, now = Date.now()) {
  const error =
    e instanceof SourceError
      ? e
      : new SourceError(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "read_failed");
  const code = /^[a-z0-9_]{1,80}$/.test(error.code) ? error.code : "source_error";
  const hint = error.retryAfterMs;
  const wait = Math.max(interval, Math.min(15 * 60000, interval * 2 ** Math.min(4, consecutive + 1)), retryHint(hint));
  const next = now + wait;
  return {
    code,
    retryAt: error.permanent || !Number.isFinite(next) || next > 8.64e15 ? null : new Date(next).toISOString(),
  };
}
// Check again after an uncooperative adapter returns, even if its transport ignored abort.
export async function readAndCommit(
  inbox: Pick<Inbox, "commitPage">,
  adapter: SourceAdapter,
  key: string,
  version: number,
  cursor: string | null,
  deadline: AbortSignal,
  guard: () => void,
  timeoutAt = Infinity,
) {
  guard();
  deadline.throwIfAborted();
  const page = await adapter.readPage(cursor, deadline);
  deadline.throwIfAborted();
  guard();
  if (Date.now() >= timeoutAt) throw new SourceError("timeout");
  if (page.more) throw new SourceError("cursor_gap", true);
  return inbox.commitPage(key, version, page);
}

export function startupWake(inbox: Pick<Inbox, "db">, key: string, name: string, ring = console.log) {
  const waiting = inbox.db
    .prepare(`SELECT count(*) AS n FROM items i WHERE source_key=? AND NOT EXISTS
    (SELECT 1 FROM review_dispositions r WHERE r.source_key=i.source_key AND r.event_id=i.event_id AND r.revision=i.revision)`)
    .get(key)!.n;
  if (waiting) ring(`activity: ${waiting} unreviewed ${name} item(s)`);
}

export async function main(configPath: string, name: string, slackFeed?: SlackActivityClient) {
  const config = readConfig(configPath);
  if (!sourceNames.includes(name as SourceName) || !config.sources[name as SourceName])
    throw new SourceError("invalid_config", true);
  const src = config.sources[name as SourceName];
  const stop = new AbortController();
  const halt = () => stop.abort();
  process.on("SIGTERM", halt);
  process.on("SIGINT", halt);
  process.umask(0o077);
  const until = Date.parse(src.approvedUntil);
  const guard = approvalGuard(src.approvedUntil, stop.signal);
  const inbox = new Inbox(config.inbox);
  let opened: Opened | undefined;
  const recordExpiry = () => {
    const s = inbox.getSource(src.sourceKey);
    if (opened && s && !(s.error_code && s.retry_at === null)) {
      inbox.recordHealth(src.sourceKey, s.cursor_version, "approval_expired", null);
      console.log(`activity: ${name} approval expired`);
    }
  };
  let woke = false;
  let setupFailures = 0;
  let s: ReturnType<Inbox["getSource"]>;
  const wake = () => {
    if (!woke) {
      startupWake(inbox, src.sourceKey, name);
      woke = true;
    }
  };
  const wakeIfWaiting = (hold: number) => {
    if (!woke && (hold > 0 || Date.now() >= until)) wake();
  };
  const approvalSignal = () => AbortSignal.timeout(Math.min(2_147_483_647, Math.max(0, until - Date.now())));
  const pause = (ms: number) =>
    sleep(Math.min(ms, Math.max(0, until - Date.now())), undefined, { signal: stop.signal }).catch(() => {});
  const setupFailed = () => new SourceError(`setup_failed_${name}`, true);
  async function setup() {
    const setupSignal = AbortSignal.any([stop.signal, approvalSignal()]);
    const candidate = await sources(src, guard, setupSignal, inbox, slackFeed)[name]!();
    try {
      guard();
      s = inbox.registerSource({
        sourceKey: src.sourceKey,
        adapter: candidate.adapterName as any,
        mode: "list",
        policyVersion: src.policyVersion,
        initialCutoff: src.initialCutoff,
        scopeFingerprint: createHash("sha256").update(JSON.stringify(candidate.scope)).digest("hex"),
      });
      opened = candidate;
      wake();
    } catch {
      await candidate.close?.().catch(() => {});
      throw setupFailed();
    }
  }
  async function poll() {
    guard();
    if (!opened) {
      await setup();
      if (durableHold(s) > 0) return false;
    }
    s = inbox.getSource(src.sourceKey)!;
    const timeoutAt = Date.now() + src.timeoutMs;
    const deadline = AbortSignal.any([stop.signal, AbortSignal.timeout(src.timeoutMs), approvalSignal()]);
    const { inserted } = await readAndCommit(
      inbox,
      opened!.adapter,
      src.sourceKey,
      s.cursor_version,
      s.cursor,
      deadline,
      guard,
      timeoutAt,
    );
    if (inserted) console.log(`activity: ${inserted} new ${name} item(s)`);
    return true;
  }
  async function setupBackoff(e: unknown) {
    // The stored row might belong to a different provider scope. Keep setup
    // backoff in memory only; do not create/update a row or emit a wake.
    if (!(e instanceof SourceError) || e.permanent) throw setupFailed();
    const f = failure(e, setupFailures++, config.intervalMs);
    if (!f.retryAt) throw setupFailed();
    await pause(Math.min(Math.max(0, Date.parse(f.retryAt) - Date.now()), 2_147_483_647));
  }
  async function handleFailure(e: unknown) {
    if (stop.signal.aborted) return false;
    if (Date.now() >= until) {
      recordExpiry();
      return false;
    }
    const current = inbox.getSource(src.sourceKey);
    // If setup never registered this identity, no safe source row exists to update.
    if (!opened) {
      await setupBackoff(e);
      return true;
    }
    if (!current) throw setupFailed();
    const f = failure(
      e instanceof Error && e.message === "source_config_changed" ? new SourceError("source_config_changed", true) : e,
      current.consecutive_errors,
      config.intervalMs,
    );
    inbox.recordHealth(src.sourceKey, s?.cursor_version ?? current.cursor_version, f.code, f.retryAt);
    if (current.error_code !== f.code) console.log(`activity: ${name} collector failing (${f.code})`);
    return !!f.retryAt;
  }
  async function run() {
    assertLocalBinding(inbox.getSource(src.sourceKey), name as SourceName, src);
    while (!stop.signal.aborted) {
      s = inbox.getSource(src.sourceKey);
      assertLocalBinding(s, name as SourceName, src);
      const hold = durableHold(s);
      wakeIfWaiting(hold);
      if (!Number.isFinite(until) || Date.now() >= until) {
        recordExpiry();
        break;
      }
      if (hold === Infinity) break;
      if (hold > 0) {
        await pause(Math.min(hold, 2_147_483_647));
        continue;
      }
      try {
        if (!(await poll())) continue;
      } catch (e) {
        if (!(await handleFailure(e))) break;
        continue;
      }
      await pause(config.intervalMs);
    }
  }
  try {
    await run();
  } finally {
    try {
      await opened?.close?.();
    } finally {
      inbox.close();
      process.off("SIGTERM", halt);
      process.off("SIGINT", halt);
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv[2]!, process.argv[3]!);
  } catch (e) {
    console.error("activity:", e instanceof SourceError ? e.code : "collector_failed");
    process.exitCode = 1;
  }
}
