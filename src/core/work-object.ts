import { forgeWork } from "./forge-work.ts";
import { collaborationWork } from "./collaboration-work.ts";
import { packageWork } from "./package-work.ts";
import { developerAddress, developerWork } from "./developer-work.ts";
import { customReference, parseRules, type ReferenceRule } from "./reference-rules.ts";

// A projection of a written reference, never a replacement for it. id groups
// citations; url opens the cited location. Neither implies provider verification.
export interface WorkObject {
  kind:
    | "commit"
    | "pull"
    | "issue"
    | "jira"
    | "confluence"
    | "slack"
    | "custom"
    | "repository"
    | "build"
    | "discussion"
    | "release"
    | "code"
    | "security"
    | "project"
    | "package"
    | "document"
    | "design"
    | "incident";
  name?: string;
  id: string;
  label: string;
  url: string | null;
}

const fullHash = /^(?:[\da-f]{40}|[\da-f]{64})$/i;
const positive = /^[1-9]\d*$/;

export function validateReferenceRules(input: unknown, previous: readonly ReferenceRule[] = []): ReferenceRule[] {
  const rules = parseRules(input);
  for (const rule of rules) {
    const object = resolveWorkObject(rule.example, rules);
    if (object === "ambiguous") throw new Error(`“${rule.example}” or its address matches multiple definitions.`);
    if (object?.kind === "custom") continue;
    // A new built-in may shadow a saved example. Let the owner repair or
    // remove these one by one, without admitting any new conflicting rules.
    if (previous.some((old) => JSON.stringify(old) === JSON.stringify(rule))) continue;
    throw new Error(`“${rule.example}” or its address is already recognized by a built-in reference.`);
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
  return custom && custom !== "ambiguous" && (external(custom.id) || builtinObject(custom.label)) ? null : custom;
}

function builtinObject(value: string): WorkObject | null {
  const hash = /^git:([\da-f]+)(?:#[^\s]+)?$/i.exec(value)?.[1]?.toLowerCase();
  if (hash && fullHash.test(hash)) return { kind: "commit", id: `git:${hash}`, label: hash.slice(0, 8), url: null };

  return external(developerAddress(value) ?? value);
}

function external(value: string): WorkObject | null {
  // Don't let URL's forgiving parser repair userinfo, slashes, or hostnames.
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(value) || /[\\\s\p{Cc}]/u.test(value)) return null;
  if (/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(value.split(/[?#]/, 1)[0]!)) return null;
  const url = URL.parse(value);
  if (!url) return null;
  return forgeWork(url) ?? collaborationWork(url) ?? packageWork(url) ?? developerWork(url) ?? teamWork(url);
}

function teamWork(url: URL): WorkObject | null {
  const site = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(atlassian\.net|slack\.com)$/.exec(url.hostname);
  if (!site) return null;
  return site[2] === "slack.com" ? slack(url) : atlassian(url);
}

// Build destinations only from known parts. Never forward arbitrary queries or
// fragments (e.g. access tokens), even when the underlying object is clear.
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
