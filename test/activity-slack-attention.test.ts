import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SlackAttentionAdapter } from '../examples/activity/providers/slack-attention.ts';
import type { SlackActivityClient } from '../examples/activity/providers/slack-attention.ts';

const item = (key: string, type: string, ts = '1796675280.403599') => ({ key, version: 'v1', feed_ts: ts, is_unread: true, item: { type } });

test('Slack activity feed normalizes the signed-in feed and stops at the cutoff', async () => {
  const calls: string[] = [];
  const client: SlackActivityClient = { async readFeed(request) { calls.push(request.cursor ?? 'start'); return { items: [item('at_user-C1-1','at_user'), item('dm-D1','dm'), item('old','thread_v2','1700000000.1')], nextCursor: 'NEXT' }; } };
  const page = await new SlackAttentionAdapter(client, { workspaceId: 'T4M1PFH5W', initialCutoff: '2026-01-01T00:00:00.000Z', pageSize: 20, maxPages: 2 }).readPage(null, AbortSignal.timeout(1000));
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0].direct, true);
  assert.equal(page.more, false);
  assert.deepEqual(calls, ['start']);
});
