import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Triage } from '../examples/activity/triage.ts';
import { Inbox } from '../examples/activity/inbox.ts';
import { activityView, readActivitySnapshot, refreshActivityView } from '../examples/activity/view.ts';
import { validateInstrument } from '../src/instruments/validate.ts';
import { launchBrowser, openTask, rows, scriptedProvider, serve, startHost, tempDir } from './harness.ts';

const secret = 'SYNTHETIC_RAW_CONTENT_SENTINEL';
function fixture(dir: string) {
  const dbPath = join(dir, 'inbox.sqlite');
  const inbox = new Inbox(dbPath);
  const config = { adapter: 'local-jsonl' as const, scopeFingerprint: secret, initialCutoff: '2026-01-01T00:00:00Z', mode: 'direct' as const, policyVersion: 'v1', sourceKey: 'synthetic' };
  inbox.registerSource(config);
  const observation = { revision: '1', conversationKey: secret, occurredAt: config.initialCutoff, kind: 'test', title: secret, excerpt: secret, actor: secret, url: 'https://example.invalid/' + secret, direct: true };
  inbox.commitPage('synthetic', 0, { nextCursor: secret, more: false, items: [
    { ...observation, eventId: 'one' }, { ...observation, eventId: 'two' }, { ...observation, eventId: 'three', direct: false },
  ] });
  inbox.recordDecision({ source_key: 'synthetic', event_id: 'one', revision: '1' }, { disposition: 'pass', note: secret });
  inbox.recordHealth('synthetic', 1, 'rate_limit', '2026-12-31T00:00:00Z');
  return { inbox, dbPath };
}

test('activity view is metadata-only, file-backed and has no executable or mutating component', () => {
  const dir = tempDir('activity-view-');
  const { inbox, dbPath } = fixture(dir);
  try {
    // Legacy pass rows may contain a target; do not expose it as clickable evidence.
    inbox.db.prepare("UPDATE decisions SET target_ref='file:/untrusted-reference' WHERE event_id='one'").run();
    const before = inbox.status();
    const snap = refreshActivityView(dbPath, dir);
    const viewFile = join(dir, 'instruments', 'activity.json');
    const view = JSON.parse(readFileSync(viewFile, 'utf8'));
    assert.deepEqual(view, activityView());
    assert.equal(validateInstrument(JSON.stringify(view)).ok, true);
    assert.deepEqual(view.data, { snapshot: { file: 'instruments/data/activity.json' } });
    for (const element of Object.values(view.elements) as any[]) {
      assert.ok(!element.on);
      assert.ok(['Stack', 'Heading', 'Note', 'Grid', 'Stat', 'Table'].includes(element.type));
      assert.ok(element.props.columns?.every?.((c: any) => !c.edit) ?? true);
    }
    assert.deepEqual(inbox.status(), before);
    const { oldestSeconds, ...totals } = snap.totals;
    assert.equal(typeof oldestSeconds, 'number');
    assert.deepEqual(totals, { total: 3, pending: 1, passive: 1, handled: 1, review: 0 });
    assert.deepEqual(snap.items.map(r => r.state), ['pending', 'passive', 'handled']);
    assert.equal(snap.items.find(r => r.state === 'handled')?.target_ref, null);
    assert.equal(snap.sources[0].error_code, 'rate_limit');
    assert.equal(snap.sources[0].health, 'backoff');
    assert.equal(snap.sources[0].poll_count, 2);
    assert.ok(!readFileSync(join(dir, 'instruments', 'data', 'activity.json'), 'utf8').includes(secret));
  } finally { inbox.close(); }
});

test('view opens, renders recorded decision, navigates evidence, and reopens without scheduling work', async () => {
  const stateDir = tempDir('activity-view-host-');
  const work = tempDir('activity-view-work-');
  const dir = join(work, 'activity');
  const { faux, requests } = scriptedProvider({});
  const host = await startHost(stateDir, work, faux);
  await host.call(null, 'create_task', { title: 'Evidence target' });
  await host.call(null, 'create_task', { title: 'Activity task', path: dir });
  const { inbox, dbPath } = fixture(dir);
  try {
    // Seed a terminal task decision for the navigation-only projection test.
    // Live ledger projection is exercised separately below; a pass cannot carry evidence.
    inbox.db.prepare("UPDATE decisions SET disposition='task', target_ref='task:1' WHERE event_id='one'").run();
    refreshActivityView(dbPath, dir);
    const snapshot = readActivitySnapshot(dbPath);
    const track = () => [rows(stateDir, 'SELECT count(*) FROM tasks'), rows(stateDir, 'SELECT count(*) FROM links'), rows(stateDir, 'SELECT count(*) FROM commands'), rows(stateDir, 'SELECT count(*) FROM inferences')];
    const before = track();
    const server = await serve(host, 0, () => {});
    const browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto(server.launch());
    const open = async () => {
      await openTask(page, 'Activity task');
      await page.locator('.instruments button', { hasText: 'activity' }).click();
      const canvas = page.locator('.instrument .authored .canvas');
      await canvas.getByText('rate_limit', { exact: true }).waitFor();
      await canvas.getByText('handled', { exact: true }).waitFor();
      return canvas;
    };
    const canvas = await open();
    assert.ok(!(await canvas.innerText()).includes(secret));
    await canvas.locator('button.ref[title="task:1"]').click();
    await page.getByText('Evidence target', { exact: true }).first().waitFor();
    await open();
    assert.deepEqual(track(), before);
    assert.deepEqual(requests, {});
    assert.deepEqual(readActivitySnapshot(dbPath, new Date(snapshot.at)), snapshot);
  } finally { inbox.close(); }
});


test('read-only projection includes actual intent and effect ledger without conflating attempts and decisions', async () => {
  const dir = tempDir('activity-view-triage-');
  const { inbox, dbPath } = fixture(dir);
  const triage = new Triage(dbPath, { ownerId: 'owner', policyVersion: 'v1', root: dir, sources: [{sourceKey:'synthetic',scopeFingerprint:secret,adapter:'local-jsonl'}], maxTasks: 1 }, {
    query: async () => [['owner']], call: async () => { throw Error('Must not dispatch'); },
  });
  try {
    const id = triage.propose({ source_key: 'synthetic', event_id: 'two', revision: '1', disposition: 'draft', reason: secret, goal: secret });
    const prepared = readActivitySnapshot(dbPath);
    assert.equal(prepared.items.find(r => r.intent_id === id)?.state, 'prepared');
    assert.equal(prepared.items.find(r => r.intent_id === id)?.disposition, null);
    assert.equal(prepared.totals.handled, 1);
    // Model a lost effect response: an attempted effect is not observed or resolved.
    triage.db.prepare("INSERT INTO triage_effects VALUES(?, 'artifact', 'attempted', ?, NULL)").run(id, secret);
    triage.db.prepare("UPDATE triage_intents SET state='uncertain', detail=? WHERE id=?").run(secret, id);
    const uncertain = readActivitySnapshot(dbPath);
    assert.equal(uncertain.totals.review, 1);
    assert.equal(uncertain.totals.pending, 1);
    assert.equal(uncertain.totals.handled, 1);
    assert.equal(uncertain.items.find(r => r.intent_id === id)?.intent_state, 'uncertain');
    assert.deepEqual(uncertain.effects.map(r => ({ ...r })), [{ intent_id: id, kind: 'artifact', state: 'attempted', ref: null }]);
    assert.ok(!JSON.stringify(uncertain).includes(secret));
    assert.deepEqual(readActivitySnapshot(dbPath, new Date(uncertain.at)), uncertain);
  } finally { triage.close(); inbox.close(); }
});


test('finalized local draft is projected with observed artifact evidence', async () => {
  const dir = tempDir('activity-view-final-');
  const { inbox, dbPath } = fixture(dir);
  const triage = new Triage(dbPath, { ownerId: 'owner', policyVersion: 'v1', root: dir, sources: [{sourceKey:'synthetic',scopeFingerprint:secret,adapter:'local-jsonl'}], maxTasks: 0 }, {
    query: async () => [['owner']], call: async () => { throw Error('Unexpected host mutation'); },
  });
  try {
    const id = triage.propose({ source_key: 'synthetic', event_id: 'two', revision: '1', disposition: 'draft', reason: secret, goal: secret });
    const final = await triage.reconcile(id);
    assert.equal(final.state, 'final');
    const snap = readActivitySnapshot(dbPath);
    assert.equal(snap.totals.handled, 2);
    assert.equal(snap.totals.pending, 0);
    assert.equal(snap.items.find(r => r.intent_id === id)?.target_ref, final.target_ref);
    assert.equal(snap.items.find(r => r.intent_id === id)?.disposition, 'draft');
    assert.equal(snap.effects[0].state, 'observed');
    assert.equal(snap.effects[0].ref, final.target_ref);
    assert.ok(!JSON.stringify(snap).includes(secret));
  } finally { triage.close(); inbox.close(); }
});
