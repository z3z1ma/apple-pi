import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchSlackBrowser, type BrowserLoginHost } from '../examples/activity/slack-browser-login.ts';

async function fixture(t: import('node:test').TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'slack-browser-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const calls: { executable: string; args: readonly string[] }[] = [];
  const host: BrowserLoginHost = { home, platform: 'darwin', uid: (await lstat(home)).uid,
    launch: async (executable, args) => { calls.push({ executable, args }); } };
  return { host, calls, profile: join(home, '.apple-pi-slack-browser') };
}

test('normal browser launch requests reuse one private dedicated profile and fixed sign-in URL', async t => {
  const { host, calls, profile } = await fixture(t);
  await launchSlackBrowser(host);
  const first = await lstat(profile);
  await launchSlackBrowser(host);
  assert.equal((await lstat(profile)).ino, first.ino);
  assert.equal(first.mode & 0o777, 0o700);
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({
    executable: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: [`--user-data-dir=${profile}`, '--new-window', 'https://slack.com/signin'],
  })));
});

test('unsupported platform, wrong owner, loose permissions and symlink are rejected before launch', async t => {
  const { host, calls, profile } = await fixture(t);
  await assert.rejects(launchSlackBrowser({ ...host, platform: 'linux' }), /requires_macos/);
  await assert.rejects(lstat(profile), { code: 'ENOENT' });
  await mkdir(profile, { mode: 0o700 });
  await assert.rejects(launchSlackBrowser({ ...host, uid: host.uid + 1 }), /not_private/);
  await chmod(profile, 0o755);
  await assert.rejects(launchSlackBrowser(host), /not_private/);
  await rm(profile, { recursive: true });
  await symlink(host.home, profile);
  await assert.rejects(launchSlackBrowser(host), /not_private/);
  assert.equal(calls.length, 0);
});

test('launcher failure exposes no child details and is not retried', async t => {
  const { host } = await fixture(t);
  let calls = 0;
  await assert.rejects(launchSlackBrowser({ ...host, launch: async () => {
    calls++;
    throw new Error('synthetic private detail');
  } }), { message: 'browser_login_launch_failed' });
  assert.equal(calls, 1);
});
