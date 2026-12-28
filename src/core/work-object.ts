import { customReference, parseRules, type ReferenceRule } from "./reference-rules.ts";

// A projection of a written reference, never a replacement for it. id groups
// citations; url opens the cited location. Neither implies provider verification.
export interface WorkObject {
  kind: "commit" | "pull" | "issue" | "jira" | "confluence" | "slack" | "custom";
  name?: string;
  id: string;
  label: string;
  url: string | null;
}

const fullHash = /^(?:[\da-f]{40}|[\da-f]{64})$/i;
const positive = /^[1-9]\d*$/;

export function validateReferenceRules(input: unknown): ReferenceRule[] {
  const rules = parseRules(input);
  for (const rule of rules) {
    const object = resolveWorkObject(rule.example, rules);
    if (object === "ambiguous") throw new Error(`“${rule.example}” or its address matches multiple definitions.`);
    if (!object) throw new Error(`The address for “${rule.example}” is already recognized by a built-in reference.`);
  }
  return rules;
}

export function workObject(ref: string, rules?: readonly ReferenceRule[]): WorkObject | null {
  const object = resolveWorkObject(ref, rules);
  return object === "ambiguous" ? null : object;
}

export function resolveWorkObject(ref: string, rules: readonly ReferenceRule[] = []): WorkObject | null | "ambiguous" {
  const value = ref.trim();
  const builtin = builtinObject(value);
  if (builtin || !rules.length) return builtin;
  const custom = customReference(value, rules);
  return custom && custom !== "ambiguous" && external(custom.id) ? null : custom;
}

function builtinObject(value: string): WorkObject | null {
  const hash = /^git:([\da-f]+)(?:#[^\s]+)?$/i.exec(value)?.[1]?.toLowerCase();
  if (hash && fullHash.test(hash)) return { kind: "commit", id: `git:${hash}`, label: hash.slice(0, 8), url: null };

  return external(value);
}

function external(value: string): WorkObject | null {
  // Don't let URL's forgiving parser repair userinfo, slashes, or hostnames.
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(value) || /[\\\s\p{Cc}]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url) return null;
  if (url.hostname === "github.com") return github(url);
  const site = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(atlassian\.net|slack\.com)$/.exec(url.hostname);
  if (!site) return null;
  return site[2] === "slack.com" ? slack(url) : atlassian(url);
}

// Build destinations only from known parts. Never forward arbitrary queries or
// fragments (e.g. access tokens), even when the underlying object is clear.
function pullLocation(suffix: string) {
  return /^\/?$/.test(suffix) || /^\/(?:checks|(?:files|commits)(?:\/[a-fA-F\d]{40})?)\/?$/.test(suffix);
}

const githubAnchor =
  /^#(?:discussion_r\d+|pullrequestreview-\d+|issuecomment-\d+|commitcomment-\d+|diff-[\da-f]+(?:[LR]\d+(?:-[LR]?\d+)?)?)$/;

function github(url: URL): WorkObject | null {
  const path = /^\/([\w-]+\/[\w.-]+)\/(pull|issues|commit)\/([\da-fA-F]+)(\/.*)?$/.exec(url.pathname);
  if (!path) return null;
  const repo = path[1]!.toLowerCase();
  const route = path[2] as "pull" | "issues" | "commit";
  const key = path[3]!.toLowerCase();
  const suffix = path[4] ?? "";
  const kind = route === "issues" ? "issue" : route;
  if (!(kind === "commit" ? fullHash : positive).test(key)) return null;
  if (kind === "pull" ? !pullLocation(suffix) : !/^\/?$/.test(suffix)) return null;
  const id = `${url.origin}/${repo}/${route}/${key}`;
  const label = kind === "commit" ? `${repo} ${key.slice(0, 8)}` : `${repo} #${key}`;
  const anchor = githubAnchor.test(url.hash) ? url.hash : "";
  return { kind, id, label, url: id + suffix + anchor };
}

function atlassian(url: URL): WorkObject | null {
  const issue = /^\/browse\/([a-z][a-z\d_]*-[1-9]\d*)\/?$/i.exec(url.pathname)?.[1]?.toUpperCase();
  const location = new URLSearchParams();
  const anchor = /^#comment-\d+$/.test(url.hash) ? url.hash : "";
  const comment = url.searchParams.get("focusedCommentId");
  if (comment && positive.test(comment)) location.set("focusedCommentId", comment);
  if (issue) {
    const id = `${url.origin}/browse/${issue}`;
    return { kind: "jira", id, label: issue, url: id + (location.size ? `?${location}` : "") + anchor };
  }
  return confluence(url, location, anchor);
}

function confluence(url: URL, location: URLSearchParams, anchor: string): WorkObject | null {
  const route = "/wiki/pages/viewpage.action";
  if (url.searchParams.getAll("pageId").length > 1) return null;
  const page =
    url.pathname === route
      ? url.searchParams.get("pageId")
      : /^\/wiki\/spaces\/[^/]+\/pages\/(\d+)(?:\/[^/]*)?\/?$/.exec(url.pathname)?.[1];
  if (!page || !positive.test(page)) return null;
  const id = `${url.origin}${route}?pageId=${page}`;
  const revision = url.searchParams.get("pageVersion");
  if (revision && positive.test(revision)) location.set("pageVersion", revision);
  return { kind: "confluence", id, label: `Page ${page}`, url: id + (location.size ? `&${location}` : "") + anchor };
}

function slack(url: URL): WorkObject | null {
  const message = /^\/archives\/([CDG][A-Z0-9]+)\/p(\d{10})(\d{6})\/?$/.exec(url.pathname);
  if (!message) return null;
  const [, channel, seconds, fraction] = message;
  const id = `${url.origin}/archives/${channel}/p${seconds}${fraction}`;
  const thread = url.searchParams.get("thread_ts");
  const target = thread && /^\d{10}\.\d{6}$/.test(thread) ? `${id}?thread_ts=${thread}&cid=${channel}` : id;
  return {
    kind: "slack",
    id,
    label: `${channel} · ${new Date(Number(seconds) * 1000).toISOString().slice(0, 19).replace("T", " ")} UTC`,
    url: target,
  };
}
