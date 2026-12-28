import { execFileSync } from "node:child_process";
import { delimiter, isAbsolute } from "node:path";

// Only fixed diagnostics may leave the collector. In particular, child errors
// can contain stdout (the token), and HTTP errors can include private data.
class FeedError extends Error {}
const gap = () => new FeedError("Incomplete GitHub response. Cursor unchanged.");

export function validAccount(login) {
  return typeof login === "string" && /^[a-z\d][a-z\d_-]{0,38}$/i.test(login);
}

function instant(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(:\d\d)Z$/, "$1.000Z") ? time : NaN;
}

function credential(account, remaining) {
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
      timeout: Math.min(10000, remaining),
      killSignal: "SIGKILL",
    }).trim();
    if (/^[A-Za-z0-9_.-]+$/.test(token)) return token;
  } catch {
    /* Never forward the subprocess error. */
  }
  throw new FeedError("Check GitHub CLI and sign-in for the selected account.");
}

async function read(url, token, signal) {
  const response = await fetch(url, {
    signal,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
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
function more(link, count, page) {
  if (!link) return count === 100;
  let next = false;
  for (const part of link.split(",")) {
    const match = /^\s*<([^<>]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(part);
    if (!match) throw gap();
    if (match[2] !== "next") continue;
    const url = new URL(match[1]);
    if (url.origin !== "https://api.github.com" || url.pathname !== "/notifications") throw gap();
    if (!count || next || url.searchParams.get("page") !== String(page + 1)) throw gap();
    next = true;
  }
  return next;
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
    if (!more(link, data.length, page)) return items;
  }
  throw new FeedError("GitHub page limit reached. Cursor unchanged.");
}

export async function github({ account, since, until }) {
  const start = instant(since);
  const expiry = instant(until);
  const now = Date.now();
  if (!validAccount(account) || !(start <= now && now < expiry))
    throw new FeedError("Check GitHub account and approval window.");
  const signal = AbortSignal.timeout(Math.min(45000, expiry - now));
  try {
    const token = credential(account, expiry - now);
    const guard = () => {
      signal.throwIfAborted();
      if (Date.now() >= expiry) throw new FeedError("GitHub approval expired.");
    };
    const get = (path) => {
      guard();
      return read(`https://api.github.com${path}`, token, signal);
    };
    const { data } = await get("/user");
    if (data.login?.toLowerCase() !== account.toLowerCase()) throw new FeedError("GitHub identity mismatch.");
    const items = await notifications(get, start, Math.floor(now / 1000) * 1000);
    guard();
    return items;
  } catch (error) {
    if (error instanceof FeedError) throw error;
    throw new FeedError("GitHub read failed. Cursor unchanged.");
  }
}
