import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inbox } from '../examples/activity/inbox.ts';
import { readJiraPassiveReview } from '../examples/activity/jira-passive-review.ts';

test('private projection is bounded, read-only, and omits provider text and identity', () => {
  const dir=mkdtempSync(join(tmpdir(),'jira-review-'));
  const path=join(dir,'test.sqlite');
  const inbox=new Inbox(path);
  try {
    const stamp='2025-01-01T00:00:00.000Z';
    inbox.registerSource({sourceKey:'fixture_private_source',adapter:'jira-shadow',scopeFingerprint:'fixture_private_scope',initialCutoff:stamp,mode:'list',policyVersion:'fixture_private_policy'});
    const item={eventId:'fixture_private_id',revision:'fixture_private_revision',conversationKey:'fixture_private_conv',occurredAt:stamp,kind:'jira.issue.updated',title:'fixture_private_title',excerpt:'fixture_private_excerpt',direct:false};
    const page={items:[item,{...item,revision:'fixture_private_r2'}],nextCursor:'fixture_private_cursor',more:false};
    inbox.commitPage('fixture_private_source',0,page);
    inbox.commitPage('fixture_private_source',1,page);
    inbox.recordHealth('fixture_private_source',2,'fixture_private_error',null);
    const before=inbox.status();
    const snapshot=readJiraPassiveReview(path,1);
    assert.deepEqual(snapshot.totals,{total:2,passive:2,pending:0,decided:0,unexpected:0,triageRows:0});
    assert.equal(snapshot.passiveOnly,true);
    assert.equal(snapshot.rows.length,1);
    assert.equal(snapshot.rows[0].seq,2);
    assert.equal(snapshot.rows[0].occurredAt,stamp);
    assert.equal(snapshot.omitted,1);
    assert.equal(snapshot.health.cursorVersion,2);
    assert.equal(snapshot.health.status,'held');
    assert.equal(snapshot.health.code,'unknown_error');
    assert.doesNotMatch(JSON.stringify(snapshot),/fixture_private/);
    assert.deepEqual(inbox.status(),before);
    assert.deepEqual(inbox.listPending(),[]);
    assert.throws(()=>readJiraPassiveReview(path,501),/jira_passive_review_unavailable/);
    // A corrupt or unintended active row cannot masquerade as a passive-only result.
    inbox.db.exec('UPDATE items SET eligible=1 WHERE seq=1');
    assert.equal(readJiraPassiveReview(path).passiveOnly,false);
    inbox.db.exec('UPDATE items SET eligible=0; CREATE TABLE triage_intents (dummy TEXT); INSERT INTO triage_intents VALUES (\'fixture_private_intent\')');
    assert.equal(readJiraPassiveReview(path).passiveOnly,false);
    assert.doesNotMatch(JSON.stringify(readJiraPassiveReview(path)),/fixture_private/);
    inbox.registerSource({sourceKey:'other',adapter:'local-jsonl',scopeFingerprint:'fixture',initialCutoff:stamp,mode:'list',policyVersion:'fixture'});
    assert.throws(()=>readJiraPassiveReview(path),/jira_passive_review_unavailable/);
  } finally {inbox.close();rmSync(dir,{recursive:true,force:true});}
});
test('missing database fails closed without creating a file',()=>{
  const dir=mkdtempSync(join(tmpdir(),'jira-review-'));
  try {
    const path=join(dir,'missing.sqlite');
    assert.throws(()=>readJiraPassiveReview(path),/jira_passive_review_unavailable/);
    assert.equal(existsSync(path),false);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
