// Resolve only the message referenced by an Activity item, never channel history.
import { isAbsolute } from "node:path";
import { SourceError, type Observation } from "../adapter.ts";
import { readSlackSession } from "../slack-session.ts";
import { openSlackBrowserTransport } from "../slack-browser-transport.ts";
import { SlackActivityFeedClient } from "./slack-attention-client.ts";
import type { SlackActivityClient } from "../collect.ts";

export interface SlackReference {
  channel?: string;
  ts?: string;
  thread?: string;
  author?: string;
  type: string;
}
type Details = Pick<Observation, "title" | "excerpt" | "actor">;
type Api = (
  method: "users.info" | "conversations.info" | "conversations.replies",
  params: Record<string, string>,
  signal: AbortSignal,
) => Promise<any>;
function conversationName(meta: any, channel: string): string {
  return meta.ok && meta.channel
    ? meta.channel.is_im
      ? "DM"
      : meta.channel.is_mpim
        ? "group DM"
        : `#${meta.channel.name}`
    : channel;
}
function displayName(user: any): string | undefined {
  return user?.profile?.display_name || user?.real_name || user?.name;
}
async function authorName(api: Api, author: string | undefined, signal: AbortSignal): Promise<string | undefined> {
  if (author && /^[UW][A-Z0-9]+$/.test(author)) {
    const r = await api("users.info", { user: author }, signal);
    if (r.ok) author = displayName(r.user) || author;
  }
  return author;
}
function findMessage(r: any, ts: string) {
  return r.ok && Array.isArray(r.messages) ? r.messages.find((m: any) => m.ts === ts) : undefined;
}
async function readMessage(
  api: Api,
  { channel, ts, thread, author }: Omit<SlackReference, "type">,
  signal: AbortSignal,
) {
  let where = "",
    text = "";
  if (channel && ts && /^[CDG][A-Z0-9]+$/.test(channel) && /^\d{1,13}\.\d{1,6}$/.test(ts)) {
    const meta = await api("conversations.info", { channel }, signal);
    where = conversationName(meta, channel);
    const r = await api(
      "conversations.replies",
      { channel, ts: thread ?? ts, latest: ts, inclusive: "true", limit: "1" },
      signal,
    );
    const message = findMessage(r, ts);
    text = typeof message?.text === "string" ? message.text : "";
    author = message?.user ?? author;
  }
  return { where, text, author };
}
export function messageDetails(api: Api) {
  return async (reference: SlackReference, signal: AbortSignal): Promise<Details> => {
    const { where, text, author: resolvedAuthor } = await readMessage(api, reference, signal);
    const author = await authorName(api, resolvedAuthor, signal);
    const { type } = reference;
    return {
      title: `${type.replaceAll("_", " ")}${where ? ` in ${where}` : ""}${author ? ` from ${author}` : ""}`.slice(
        0,
        1024,
      ),
      excerpt: text.slice(0, 8000),
      ...(author ? { actor: author } : {}),
    };
  };
}
export async function openSlackFeed(
  src: { sessionPath: string; browserProfilePath: string; workspace?: string },
  guard: () => void,
) {
  if (
    typeof src.sessionPath !== "string" ||
    typeof src.browserProfilePath !== "string" ||
    !isAbsolute(src.sessionPath) ||
    !isAbsolute(src.browserProfilePath)
  )
    throw new SourceError("invalid_config", true);
  guard();
  const session = readSlackSession(src.sessionPath);
  if (src.workspace && src.workspace !== session.workspaceId) throw new SourceError("workspace_mismatch", true);
  const browser = await openSlackBrowserTransport(session, src.browserProfilePath);
  try {
    guard();
    const client = new SlackActivityFeedClient(session.token, browser);
    const feed: SlackActivityClient = {
      readFeed: (request, signal) => client.readFeed(request, signal),
      enrich: messageDetails(async (method, params, signal) => {
        guard();
        signal.throwIfAborted();
        const r = await browser(`https://app.slack.com/api/${method}`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: session.token, ...params }).toString(),
          signal,
        });
        guard();
        signal.throwIfAborted();
        if (r.status === 429) throw new SourceError("rate_limited", false, 60000);
        if (!r.ok) throw new SourceError("read_failed");
        return r.json();
      }),
    };
    return { workspace: session.workspaceId, feed, close: () => browser.close() };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
