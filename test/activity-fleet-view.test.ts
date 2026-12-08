import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, linkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Inbox } from '../examples/activity/inbox.ts';
import { ReviewQueue } from '../examples/activity/review-queue.ts';
import { fleetView, readFleetSnapshot, refreshFleetView } from '../examples/activity/fleet-view.ts';
import { validateInstrument } from '../src/instruments/validate.ts';

const secret = 'SYNTHETIC_PRIVATE_SENTINEL';
function fixture(path: string, mode: 'list' | 'direct') {
  const inbox = new Inbox(path);
  const config = { adapter: 'local-jsonl' as const, scopeFingerprint: secret, initialCutoff: '2026-01-01T00:00:00Z', mode, policyVersion: 'v1', sourceKey: secret };
  inbox.registerSource(config);
  inbox.registerSource({ ...config, sourceKey: 'disabled', mode: 'off' });
  inbox.registerSource({ ...config, sourceKey: 'waiting' });
  const observation = { revision: '1', conversationKey: secret, occurredAt: config.initialCutoff, kind: 'test', title: secret, excerpt: secret, actor: secret, url: 'https://example.invalid/' + secret, direct: true };
  inbox.commitPage(secret, 0, { nextCursor: secret, more: false, items: [
    { ...observation, eventId: 'one' }, { ...observation, eventId: 'two' }, { ...observation, eventId: 'three', direct: false },
  ] });
  return inbox;
}
const key = (event_id: string) => ({ source_key: secret, event_id, revision: '1' });

test('fleet totals keep review and active decisions independent; no content, IDs or paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-'));
  const a = join(dir, 'a.sqlite'), b = join(dir, 'b.sqlite');
  const active = fixture(a, 'direct'), passive = fixture(b, 'list');
  try {
    active.recordDecision(key('one'), { disposition: 'pass', note: secret });
    const review = new ReviewQueue(active);
    review.recordReview(key('two'), { disposition: 'consider', note: secret });
    review.recordReview(key('three'), { disposition: 'ask', note: secret });
    // Minimal synthetic ledger for read-only projection of an unresolved attempt.
    active.db.exec('CREATE TABLE triage_intents(source_key TEXT,event_id TEXT,revision TEXT,state TEXT,detail TEXT,PRIMARY KEY(source_key,event_id,revision))');
    active.db.prepare('INSERT INTO triage_intents VALUES(?,?,?,?,?)').run(secret, 'two', '1', 'uncertain', secret);
    active.recordHealth(secret, 1, secret, '2026-12-31T00:00:00Z');
    passive.recordHealth('waiting', 0, secret, null);
    const inputs = [{ label: 'Active', dbPath: a }, { label: 'Passive', dbPath: b }];
    const before = [active.status(), passive.status()];
    const snapshot = refreshFleetView(inputs, dir);
    assert.deepEqual(snapshot.totals, { inboxes: 2, sources: 6, disabled: 2, healthy: 1, waiting: 1, backoff: 1, errors: 1,
      observations: 6, handled: 1, pending: 1, passive: 4, needsReconciliation: 1, reviewed: 2, unreviewed: 4, pass: 0, consider: 1, ask: 1 });
    assert.equal(snapshot.inboxes[0].unreviewed, 1); // actively handled, still unreviewed
    assert.equal(snapshot.inboxes[1].unreviewed, 3); // no review table, all unreviewed
    assert.deepEqual(readFleetSnapshot(inputs, new Date(snapshot.at)), snapshot);
    assert.deepEqual([active.status(), passive.status()], before);
    assert.equal(active.db.prepare('SELECT count(*) n FROM review_dispositions').get()?.n, 2);
    assert.equal(passive.db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('review_dispositions','triage_intents')").get()?.n, 0);
    const projection = join(dir, 'instruments/data/activity-fleet.json');
    const json = readFileSync(projection, 'utf8');
    assert.ok(!json.includes(secret) && !json.includes(dir));
    assert.deepEqual(JSON.parse(json), snapshot);
    assert.equal(statSync(projection).mode & 0o077, 0);
    const view = JSON.parse(readFileSync(join(dir, 'instruments/activity-fleet.json'), 'utf8'));
    assert.deepEqual(view, fleetView());
    assert.equal(validateInstrument(JSON.stringify(view)).ok, true);
    assert.deepEqual(view.data, { snapshot: { file: 'instruments/data/activity-fleet.json' } });
    for (const element of Object.values(view.elements) as any[]) {
      assert.ok(!element.on);
      assert.ok(['Stack', 'Heading', 'Note', 'Grid', 'Stat', 'Table'].includes(element.type));
      assert.ok(element.props.columns?.every?.((c: any) => !c.edit) ?? true);
    }
    const missing = join(dir, 'missing.sqlite');
    assert.throws(() => refreshFleetView([...inputs, { label: 'Missing', dbPath: missing }], dir), /inbox_unavailable/);
    assert.equal(existsSync(missing), false);
    assert.equal(readFileSync(projection, 'utf8'), json);
    assert.throws(() => readFleetSnapshot([...inputs, inputs[0]]), /duplicate_label/);
    const alias = join(dir, 'alias.sqlite');
    linkSync(a, alias);
    assert.throws(() => readFleetSnapshot([...inputs, { label: 'Alias', dbPath: alias }]), /inbox_unavailable/);
    passive.db.exec('PRAGMA user_version=2');
    assert.throws(() => refreshFleetView(inputs, dir), /inbox_unavailable/);
    assert.equal(readFileSync(projection, 'utf8'), json);
  } finally { active.close(); passive.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('counts are not limited to display rows; empty inbox is distinct from missing inbox', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-count-'));
  const path = join(dir, 'many.sqlite'), blank = join(dir, 'blank.sqlite');
  const inbox = fixture(path, 'list'), empty = new Inbox(blank);
  try {
    const row = inbox.db.prepare('SELECT * FROM items LIMIT 1').get()!;
    const insert = inbox.db.prepare(`INSERT INTO items(source_key,event_id,revision,conversation_key,occurred_at,received_at,kind,title,excerpt,actor,url,direct,eligible,policy_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    inbox.transaction(() => {
      for (let i = 0; i < 550; i++) insert.run(row.source_key, `extra-${i}`, row.revision, row.conversation_key, row.occurred_at, row.received_at, row.kind, row.title, row.excerpt, row.actor, row.url, row.direct, row.eligible, row.policy_version);
    });
    const snapshot = readFleetSnapshot([{ label: 'Many', dbPath: path }, { label: 'Empty', dbPath: blank }]);
    assert.equal(snapshot.totals.observations, 553);
    assert.equal(snapshot.totals.unreviewed, 553);
    assert.equal(snapshot.inboxes[1].observations, 0);
    assert.equal(snapshot.inboxes[1].sources, 0);
  } finally { inbox.close(); empty.close(); rmSync(dir, { recursive: true, force: true }); }
});
