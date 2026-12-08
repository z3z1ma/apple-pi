import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { captureSlackSession, verifySlackSession, type SessionHost } from '../examples/activity/slack-session-login.ts';
import { readSlackSession, validSlackSession, writeSlackSession, type SlackSession } from '../examples/activity/slack-session.ts';
import { runSlackSessionShadow, type SlackSessionShadowConfig } from '../examples/activity/slack-session-shadow.ts';
import { tempDir } from './harness.ts';

const token = 'xoxc-synthetic-token-value';
const cookie = 'xoxd-synthetic-cookie-value';
const start = Date.parse('2026-01-01T00:00:01.000Z');
const session: SlackSession = { version: 1, workspaceId: 'TDEMO', token, cookie, capturedAt: '2026-01-01T00:00:00.000Z' };
const config: SlackSessionShadowConfig = {
  approval: 'slack-session-history-shadow', sourceKey: 'slack-session', policyVersion: 'v1', mode: 'list',
  initialCutoff: '2026-01-01T00:00:00.000Z', approvedUntil: '2026-01-01T00:10:00.000Z', timeoutMs: 1000,
  workspaceId: 'TDEMO', channelIds: ['CONE'], pageSize: 10,
};
const info = { id: 'CONE', is_channel: true, is_private: false, is_im: false, is_mpim: false, is_member: true, is_shared: false, is_ext_shared: false, is_org_shared: false, is_pending_ext_shared: false, context_team_id: 'TDEMO' };
const history = { ok: true, messages: [{ type: 'message', ts: '1767225600.000000', user: 'UAUTHOR', text: 'Synthetic session message' }], has_more: false, response_metadata: { next_cursor: '' } };

test('the session jar is private, atomic and refuses links, wrong owners and invalid content', () => {
  const dir = tempDir('slack-session-jar-');
  const path = join(dir, 'session.json');
  writeSlackSession(session, path);
  assert.deepEqual(readSlackSession(path), session);
  chmodSync(path, 0o644);
  assert.throws(() => readSlackSession(path), /session_file_not_private/);
  chmodSync(path, 0o600);
  assert.throws(() => readSlackSession(path, (process.getuid?.() ?? 0) + 1), /session_file_not_private/);
  const link = join(dir, 'linked.json');
  symlinkSync(path, link);
  assert.throws(() => readSlackSession(link), /session_file_not_private/);
  writeFileSync(path, JSON.stringify({ ...session, token: 'xoxb-not-a-browser-token' }));
  assert.throws(() => readSlackSession(path), /session_invalid/);
  assert.equal(validSlackSession({ ...session, capturedAt: '2026-01-01' }), false);
  const publicDir = join(dir, 'public');
  mkdirSync(publicDir);
  chmodSync(publicDir, 0o755);
  assert.throws(() => writeSlackSession(session, join(publicDir, 'session.json')), /session_dir_not_private/);
});

test('capture waits for a signed-in team token and its cookie, without reading anything else', async () => {
  const seen: string[] = [];
  let clock = 0;
  const host = (script: unknown[]): SessionHost => ({
    now: () => start + clock, sleep: async () => { clock += 1000; },
    async launch() {
      let step = 0;
      return {
        pages: async () => [{ evaluate: async (expression: string) => { seen.push(expression); return script[Math.min(step++, script.length - 1)]; } }],
        cookies: async (url: string) => { assert.equal(url, 'https://app.slack.com/'); return step < 2 ? [] : [{ name: 'd', value: cookie }, { name: 'other', value: 'ignored' }]; },
        close: async () => {},
      };
    },
  });
  assert.equal(await captureSlackSession(host([null, null])), undefined, 'a signed-out page returns no session');
  const captured = await captureSlackSession(host([null, { teamId: 'TDEMO', token }]));
  assert.deepEqual({ ...captured, capturedAt: undefined }, { ...session, capturedAt: undefined });
  assert.ok(Number.isFinite(Date.parse(captured!.capturedAt)));
  assert.ok(seen.every(expression => expression.includes('localStorage')), 'only the token expression is evaluated');
});

test('capture gives up at its deadline and refuses impossible options', async () => {
  let sleeps = 0;
  const host: SessionHost = { now: () => start + sleeps * 1000, sleep: async () => { sleeps++; }, async launch() {
    return { pages: async () => [{ evaluate: async () => null }], cookies: async () => [], close: async () => {} };
  } };
  assert.equal(await captureSlackSession(host, { timeoutMs: 3000, pollMs: 1000 }), undefined);
  assert.equal(sleeps, 3);
  await assert.rejects(captureSlackSession(host, { timeoutMs: 10 }), /capture_options_invalid/);
});

test('a session is verified with the browser cookie and never sent as a bearer token', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const ok: typeof fetch = async (input, init) => { calls.push({ url: String(input), init }); return Response.json({ ok: true, team_id: 'TDEMO' }); };
  assert.equal(await verifySlackSession(session, ok), 'TDEMO');
  assert.equal(calls[0]!.url, 'https://slack.com/api/auth.test');
  assert.equal(new Headers(calls[0]!.init?.headers).get('cookie'), `d=${cookie}`);
  assert.equal(new Headers(calls[0]!.init?.headers).has('authorization'), false);
  assert.equal(new URLSearchParams(String(calls[0]!.init?.body)).get('token'), token);
  const wrongTeam: typeof fetch = async () => Response.json({ ok: true, team_id: 'TOTHER' });
  await assert.rejects(verifySlackSession(session, wrongTeam), /session_workspace_mismatch/);
  const revoked: typeof fetch = async () => Response.json({ ok: false, error: 'invalid_auth' });
  await assert.rejects(verifySlackSession(session, revoked), /session_invalid_auth/);
});

test('session shadow commits public history passively and keeps the session out of storage', async () => {
  const inbox = new Inbox(':memory:');
  const calls: { path: string; search: string; cookie: string | null; authorization: string | null }[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ path: url.pathname, search: url.search, cookie: headers.get('cookie'), authorization: headers.get('authorization') });
    assert.equal(url.searchParams.get('token'), token);
    if (url.pathname === '/api/auth.test') return Response.json({ ok: true, team_id: 'TDEMO' });
    if (url.pathname === '/api/conversations.info') return Response.json({ ok: true, channel: info });
    assert.equal(url.pathname, '/api/conversations.history');
    return Response.json(history);
  };
  try {
    assert.deepEqual(await runSlackSessionShadow(inbox, config, session, f, new AbortController().signal, () => start), { status: 'committed', inserted: 1 });
    assert.ok(calls.every(c => c.cookie === `d=${cookie}` && c.authorization === null));
    assert.equal(inbox.getSource('slack-session')!.mode, 'list');
    assert.deepEqual(inbox.listPending(), [], 'passive items are never pending triage');
    const stored = JSON.stringify([inbox.getSource('slack-session'), inbox.getConversation('slack-session', 'TDEMO:CONE:1767225600.000000')]);
    assert.doesNotMatch(stored, /xoxc-|xoxd-/);
    await assert.rejects(runSlackSessionShadow(inbox, config, { ...session, workspaceId: 'TOTHER' }, f, new AbortController().signal, () => start), /invalid_slack_session/);
  } finally { inbox.close(); }
});
