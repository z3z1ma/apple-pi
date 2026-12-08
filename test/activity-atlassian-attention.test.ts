import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AtlassianAttentionAdapter } from '../examples/activity/providers/atlassian-attention.ts';

test('Atlassian notification groups become observations and stop at the cutoff', async () => {
  const node = (id: string, at: string, product = 'jira') => ({
    groupId: 'group-'+id, headNotification: {
      notificationId: id, timestamp: at, readState: 'unread', category: 'direct',
      analyticsAttributes: [{ key: 'registrationProduct', value: product }],
      content: { type: 'mentioned', message: 'mentioned you', url: 'https://floqast.atlassian.net/browse/DATA-1', entity: { title: 'A title' } },
    },
  });
  const client = { async readFeed() { return { data: { notifications: { notificationFeed: { nodes: [node('new','2026-12-07T20:28:58.978Z'), node('old','2020-01-01T00:00:00.000Z','confluence')], pageInfo: { hasNextPage: false, endCursor: null } } } } }; } };
  const page = await new AtlassianAttentionAdapter(client, { site: 'https://floqast.atlassian.net', routingAri: 'ari:cloud:jira:site:workspace/1', initialCutoff: '2026-01-01T00:00:00.000Z', pageSize: 8, maxPages: 2 }).readPage(null, AbortSignal.timeout(1000));
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].kind, 'jira.notification.mentioned');
  assert.equal(page.items[0].direct, true);
});
