import { SourceError } from "../adapter.ts";
import { githubTime } from "./github-attention.ts";
import { boundedJson } from "./bounded-json.ts";
import type { GitHubAttentionClient } from "./github-attention.ts";

function validateRequest({
  since,
  before,
  page,
  limit,
}: Parameters<GitHubAttentionClient["readNotifications"]>[0]): void {
  if (
    !githubTime(since) ||
    !githubTime(before) ||
    since >= before ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new SourceError("forbidden", true);
}
function unexpectedUrl(response: Response, url: URL): boolean {
  return response.redirected || (!!response.url && response.url !== url.href);
}
function rateLimited(response: Response): boolean {
  return (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0"))
  );
}
function retryDelay(response: Response): number | undefined {
  const retry = response.headers.get("retry-after");
  return retry !== null && /^\d{1,5}$/.test(retry) && Number(retry) <= 86400 ? Number(retry) * 1000 : undefined;
}
function redirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}
function validateResponse(response: Response, url: URL, signal: AbortSignal): void {
  if (!signal.aborted && !unexpectedUrl(response, url) && response.status === 200) return;
  void response.body?.cancel().catch(() => {});
  signal.throwIfAborted();
  if (unexpectedUrl(response, url) || redirectStatus(response.status)) throw new SourceError("forbidden", true);
  if (rateLimited(response)) throw new SourceError("rate_limited", false, retryDelay(response));
  if (response.status === 401) throw new SourceError("unauthorized", true);
  if ([400, 403, 404, 405].includes(response.status)) throw new SourceError("forbidden", true);
  throw new SourceError("read_failed");
}

/** Inert injected official REST notifications transport. Never follows provider URLs. */
export class GitHubAttentionRestClient implements GitHubAttentionClient {
  readonly #authorization: string;
  readonly #fetch: typeof fetch;
  constructor(cfg: { authorization: string }, fetchImpl: typeof fetch) {
    if (
      typeof cfg?.authorization !== "string" ||
      !/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(cfg.authorization) ||
      typeof fetchImpl !== "function"
    )
      throw new SourceError("invalid_config", true);
    this.#authorization = cfg.authorization;
    this.#fetch = fetchImpl;
  }
  async readNotifications(
    request: Parameters<GitHubAttentionClient["readNotifications"]>[0],
    signal: AbortSignal,
  ): Promise<unknown> {
    try {
      signal.throwIfAborted();
      const { since, before, page, limit } = request;
      validateRequest(request);
      const url = new URL("https://api.github.com/notifications");
      url.search = new URLSearchParams({
        all: "false",
        participating: "false",
        since,
        before,
        page: String(page),
        per_page: String(limit),
      }).toString();
      const response = await this.#fetch(url.href, {
        method: "GET",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal,
        headers: {
          Authorization: this.#authorization,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      validateResponse(response, url, signal);
      const raw = await boundedJson(response, signal);
      signal.throwIfAborted();
      if (!Array.isArray(raw) || raw.length > limit) throw new SourceError("invalid_record", true);
      const more = hasNext(response.headers.get("link"), url, page);
      if (more && !raw.length) throw new SourceError("cursor_gap", true);
      return { notifications: raw, more };
    } catch (e) {
      signal.throwIfAborted();
      if (
        e instanceof SourceError &&
        ["forbidden", "unauthorized", "cursor_gap", "invalid_record", "rate_limited"].includes(e.code)
      )
        throw new SourceError(e.code, e.permanent, e.retryAfterMs);
      throw new SourceError("read_failed");
    }
  }
}

const gap = (): never => {
  throw new SourceError("cursor_gap", true);
};
function continuationUrl(value: string, current: URL): URL {
  let target: URL;
  try {
    target = new URL(value);
  } catch {
    return gap();
  }
  if (
    target.origin !== current.origin ||
    target.pathname !== current.pathname ||
    target.username ||
    target.password ||
    target.hash
  )
    return gap();
  return target;
}
function validatePageLink(value: string, rel: string, current: URL, page: number): void {
  const target = continuationUrl(value, current);
  const p = target.searchParams.get("page");
  if (!p || !/^[1-9]\d{0,8}$/.test(p)) return gap();
  const expect = new URLSearchParams(current.search);
  expect.set("page", p);
  expect.sort();
  target.searchParams.sort();
  if (expect.toString() !== target.searchParams.toString()) return gap();
  if (rel === "next" && (Number(p) !== page + 1 || page >= 10)) return gap();
}
// Only recognize page-number continuation; never follow a response URL.
function hasNext(header: string | null, current: URL, page: number): boolean {
  if (header === null) return false;
  if (header.length > 8192 || !header) return gap();
  const seen = new Set<string>();
  for (const part of header.split(",")) {
    const m = /^\s*<([^<>]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(part);
    if (!m || seen.has(m[2]!)) return gap();
    seen.add(m[2]!);
    validatePageLink(m[1]!, m[2]!, current, page);
  }
  return seen.has("next");
}
