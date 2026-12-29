import { execFileSync } from "node:child_process";
import { delimiter, isAbsolute } from "node:path";

// Only fixed diagnostics may leave the collector. In particular, child errors
// can contain stdout (the token), and HTTP errors can include private data.
class FeedError extends Error {}
const overflow = () => new FeedError("GitHub page limit reached. Cursor unchanged.");
const gap = () => new FeedError("Incomplete GitHub response. Cursor unchanged.");

export function validAccount(login) {
  return typeof login === "string" && /^[a-z\d][a-z\d_-]{0,38}$/i.test(login);
}

function instant(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(:\d\d)Z$/, "$1.000Z") ? time : NaN;
}

function credential(account) {
  // No global account switch, ambient auth override, update check, prompt or shell.
  const { HOME, PATH, XDG_CONFIG_HOME, GH_CONFIG_DIR, DBUS_SESSION_BUS_ADDRESS } = process.env;
  const path = PATH?.split(delimiter).filter(isAbsolute).join(delimiter);
  if (!path) throw new FeedError("GitHub CLI unavailable.");
  try {
    const token = execFileSync("gh", ["auth", "token", "--hostname", "github.com", "--user", account], {
      env: {
        HOME,
        PATH: path,
        XDG_CONFIG_HOME,
        GH_CONFIG_DIR,
        DBUS_SESSION_BUS_ADDRESS,
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
      },
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      maxBuffer: 8192,
      timeout: 10000,
      killSignal: "SIGKILL",
    }).trim();
    if (/^[A-Za-z0-9_.-]+$/.test(token)) return token;
  } catch {
    /* Never forward the subprocess error. */
  }
  throw new FeedError("Check GitHub CLI and sign-in for the selected account.");
}

function seconds(value) {
  const ms = Number(value) * 1000;
  return /^\d+$/.test(value) && Number.isSafeInteger(ms) ? ms : 0;
}

function backoff({ headers, status }) {
  const retry = headers.get("retry-after");
  const delay = /^\d+$/.test(retry) ? seconds(retry) : Date.parse(retry) - Date.now();
  const exhausted = headers.get("x-ratelimit-remaining") === "0";
  const reset = exhausted ? seconds(headers.get("x-ratelimit-reset")) - Date.now() : 0;
  return Math.max(0, delay || 0, reset) || (exhausted || status === 429 ? 60000 : 0);
}

async function read(url, token, signal, limits) {
  const response = await fetch(url, {
    signal,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  limits.poll = Math.max(limits.poll, seconds(response.headers.get("x-poll-interval")));
  limits.retry = backoff(response);
  if (response.status !== 200 || response.redirected || response.headers.has("x-github-sso")) {
    void response.body?.cancel().catch(() => {});
    if (response.headers.has("x-github-sso"))
      throw new FeedError("Check GitHub organization sign-in. Cursor unchanged.");
    if ([401, 403, 429].includes(response.status))
      throw new FeedError("GitHub denied access. Check permissions or rate limits.");
    throw new FeedError("GitHub unavailable.");
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 4 * 1024 * 1024) throw gap();
    chunks.push(chunk);
  }
  const data = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(Buffer.concat(chunks)));
  return { data, link: response.headers.get("link") };
}

function item(row, seen, since, before) {
  const { id, updated_at: at } = row;
  const time = instant(at);
  if (!Number.isFinite(time) || time > before || typeof id !== "string" || !/^\d{1,32}$/.test(id) || seen.has(id))
    throw gap();
  seen.add(id);
  if (time < since || time === before) return null;
  const revision = new Date(time).toISOString();
  return { id, revision, at: revision, ...preview(row) };
}

function preview(row) {
  const repo = row.repository?.full_name;
  const title = row.subject?.title;
  const kind = row.reason;
  if (typeof repo !== "string" || !/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo)) throw gap();
  if (typeof kind !== "string" || !/^[a-z_]{1,64}$/.test(kind) || typeof title !== "string") throw gap();
  const clean = title.replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, " ").trim();
  if (!clean) throw gap();
  return { kind, title: `${repo} · ${clean}`.slice(0, 300).toWellFormed() };
}

// Recognize continuation but never follow a provider-supplied URL.
function linkedPage(href) {
  const url = new URL(href);
  if (url.origin !== "https://api.github.com" || url.pathname !== "/notifications") throw gap();
  const value = url.searchParams.get("page");
  if (!/^[1-9]\d*$/.test(value)) throw gap();
  return Number(value);
}

function pagination(link, count, page) {
  if (!link) return { next: count === 100 };
  let last;
  let next = false;
  for (const part of link.split(",")) {
    const match = /^\s*<([^<>]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(part);
    if (!match) throw gap();
    if (match[2] === "last") last = linkedPage(match[1]);
    if (match[2] === "next") {
      if (next || linkedPage(match[1]) !== page + 1) throw gap();
      next = true;
    }
  }
  if (next ? !count : last > page) throw gap();
  return { next, last };
}

async function notifications(get, since, before) {
  // GitHub's since is exclusive and second-granular. Overlap at most
  // one second on the wire; never retain an item before the cutoff.
  const time = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
  const params = new URLSearchParams({
    all: "true",
    since: time(Math.ceil(since / 1000) * 1000 - 1000),
    before: time(before),
    per_page: "100",
  });
  const items = [];
  const seen = new Set();
  for (let page = 1; page <= 10; page++) {
    params.set("page", String(page));
    const { data, link } = await get(`/notifications?${params}`);
    if (!Array.isArray(data) || data.length > 100) throw gap();
    for (const row of data) {
      const entry = item(row, seen, since, before);
      if (entry) items.push(entry);
    }
    const { next, last } = pagination(link, data.length, page);
    if (!next) return { items, through: new Date(before).toISOString() };
    if (last > 10) return { overflow: true };
  }
  // Without a last-page hint we already spent half the request budget.
  // Limit the final retry to one hour even after several days away.
  return { overflow: true, maxSeconds: 3600 };
}

// Discard overflowing pages (newest first). Only commit complete prefixes,
// never a page boundary, even when several threads share the same second.
async function collect(get, start, now) {
  const end = Math.floor(now / 1000) * 1000;
  let before = end;
  if (before <= start) return { items: [], through: new Date(start).toISOString() };
  for (;;) {
    const result = await notifications(get, start, before);
    if (!result.overflow) return before < end ? { ...result, partial: true } : result;
    const first = Math.ceil(start / 1000) * 1000;
    if (before <= first + 1000) throw overflow();
    // Retry the oldest quarter, rounded up to a whole second.
    const quarter = Math.ceil((before - first) / 4000);
    before = first + Math.min(quarter, result.maxSeconds ?? Infinity) * 1000;
  }
}

export async function github({ account, since }) {
  const start = instant(since);
  const now = Date.now();
  if (!validAccount(account) || !(start <= now)) throw new FeedError("Check GitHub account and start time.");
  const signal = AbortSignal.timeout(45000);
  const limits = { poll: 0, retry: 0 };
  try {
    const token = credential(account);
    let requests = 0;
    const get = (path) => {
      signal.throwIfAborted();
      if (limits.retry) throw new FeedError("GitHub rate limit reached. Cursor unchanged.");
      if (++requests > 21) throw overflow(); // Identity plus at most two full ten-page scans.
      return read(`https://api.github.com${path}`, token, signal, limits);
    };
    const { data } = await get("/user");
    if (data.login?.toLowerCase() !== account.toLowerCase()) throw new FeedError("GitHub identity mismatch.");
    const result = await collect(get, start, now);
    signal.throwIfAborted();
    const delay = Math.max(limits.poll, limits.retry);
    if (delay) result.pollAfter = delay;
    return result;
  } catch (error) {
    const failure = error instanceof FeedError ? error : new FeedError("GitHub read failed. Cursor unchanged.");
    const delay = Math.max(limits.poll, limits.retry);
    if (delay) failure.retryAfter = delay;
    throw failure;
  }
}
