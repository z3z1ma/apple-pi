import { SourceError } from '../adapter.ts';
import type { SlackActivityClient } from './slack-attention.ts';

const TYPES = 'at_user,at_user_group,at_channel,at_everyone,keyword,list_record_assigned,list_user_mentioned,list_todo_notification,list_approval_request,list_approval_reviewed,unjoined_channel_mention,code_review_requested,thread_v2,message_reaction,bot_dm_bundle,dm,internal_channel_invite,external_channel_invite,external_dm_invite,saved_reminder,list_record_edited';
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SourceError('invalid_record', true);
  return v as Record<string, unknown>;
};

/** Posts the signed-in Activity request. The fetch must already carry the browser session. */
export class SlackActivityFeedClient implements SlackActivityClient {
  readonly #token: string;
  readonly #fetch: typeof fetch;
  constructor(token: string, fetchImpl: typeof fetch) {
    if (!/^xoxc-[A-Za-z0-9-]{10,4096}$/.test(token) || typeof fetchImpl !== 'function') throw new SourceError('invalid_config', true);
    this.#token = token; this.#fetch = fetchImpl;
  }
  async readFeed(request: { cursor: string | null; limit: number }, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const fields: Record<string, string> = { token: this.#token, mode: 'chrono_v1', limit: String(request.limit), types: TYPES, archive_only: 'false', unread_only: 'false', priority_only: 'false', is_activity_inbox: 'true', exclude_automations: 'false', automations_only: 'false' };
    if (request.cursor) fields.cursor = request.cursor;
    const boundary = '----applepi';
    const body = Object.entries(fields).map(([k,v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') + `--${boundary}--\r\n`;
    const response = await this.#fetch('https://app.slack.com/api/activity.feed', {
      method: 'POST', redirect: 'error', credentials: 'include', cache: 'no-store', signal,
      headers: { Accept: 'application/json', 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body,
    });
    if (response.status !== 200) throw new SourceError(response.status === 401 ? 'unauthorized' : 'read_failed', response.status === 401);
    const raw = record(await response.json());
    if (raw.ok !== true) throw new SourceError(typeof raw.error === 'string' && ['invalid_auth','not_authed','token_revoked'].includes(raw.error) ? 'unauthorized' : 'read_failed', raw.error === 'invalid_auth');
    const meta = raw.response_metadata && typeof raw.response_metadata === 'object' ? raw.response_metadata as Record<string, unknown> : {};
    return { items: raw.items, nextCursor: typeof meta.next_cursor === 'string' && meta.next_cursor ? meta.next_cursor : null };
  }
}
