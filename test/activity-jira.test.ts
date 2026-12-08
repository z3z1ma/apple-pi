import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JiraAdapter, JiraReadError } from '../examples/activity/providers/jira.ts';
import type { JiraScope, JiraIssueMetadata, JiraReadRequest, JiraReadClient } from '../examples/activity/providers/jira.ts';
import { SourceError } from '../examples/activity/adapter.ts';

const t=(seconds:number)=>new Date(Date.UTC(2025,0,1)+seconds*1000).toISOString();
const scope:JiraScope={tenantId:'synthetic',projectIds:['100'],initialCutoff:t(0),overlapMs:3000,maxLookbackMs:60000,pageSize:2,directAccountId:'self'};
const issue=(id:string,at:number,extra:Partial<JiraIssueMetadata>={}):JiraIssueMetadata=>({id,key:`DEMO-${id}`,projectId:'100',summary:'Ordinary synthetic issue',status:'Done',updatedAt:t(at),...extra});
const signal=new AbortController().signal;
const err=(code:string,permanent:boolean)=>(e:unknown)=>e instanceof SourceError && e.code===code && e.permanent===permanent;

function mock(rows:JiraIssueMetadata[]) {
  const requests:JiraReadRequest[]=[];
  const client:JiraReadClient={async readIssues(r,s) {
    s.throwIfAborted(); requests.push(r);
    assert.equal(r.tenantId,'synthetic');assert.deepEqual(r.projectIds,['100']);assert.equal(r.limit,2);
    const matches=rows.filter(i=>r.projectIds.includes(i.projectId)&&i.updatedAt>=r.fromInclusive&&i.updatedAt<r.untilExclusive&&(!r.after||i.updatedAt>r.after.updatedAt||(i.updatedAt===r.after.updatedAt&&i.id>r.after.issueId)))
      .sort((a,b)=>a.updatedAt<b.updatedAt?-1:a.updatedAt>b.updatedAt?1:a.id<b.id?-1:1);
    return {issues:matches.slice(0,r.limit),more:matches.length>r.limit};
  }};
  return {client,requests};
}

test('Jira fixed bounded pages preserve timestamp ties, overlap includes delayed arrivals, replay deduplicates retained revisions',async()=>{
  const rows=[issue('1',2),issue('2',8),issue('3',8),issue('4',8),issue('5',10),issue('outside',9,{projectId:'200'})];
  const {client,requests}=mock(rows); let now=Date.parse(t(10));
  const a=new JiraAdapter(client,scope,()=>now);
  const p=await a.readPage(null,signal);assert.equal(p.more,true);assert.deepEqual(p.items.map(i=>i.eventId),['synthetic:1','synthetic:2']);
  now=Date.parse(t(12));
  const restarted=new JiraAdapter(client,scope,()=>now);
  const q=await restarted.readPage(p.nextCursor,signal);assert.deepEqual(q.items.map(i=>i.eventId),['synthetic:3','synthetic:4']);assert.equal(q.more,false);
  assert.equal(requests[1].untilExclusive,t(10));assert.deepEqual(requests[1].after,{updatedAt:t(8),issueId:'2'});
  rows.push(issue('late',9));
  const r=await restarted.readPage(q.nextCursor,signal);assert.equal(requests[2].fromInclusive,t(7));assert.equal(requests[2].untilExclusive,t(12));assert.deepEqual(r.items,[p.items[1],q.items[0]]);
  const s=await restarted.readPage(r.nextCursor,signal);assert.deepEqual(s.items.map(i=>i.eventId),['synthetic:4','synthetic:late']);
  const u=await restarted.readPage(s.nextCursor,signal);assert.deepEqual(u.items.map(i=>i.eventId),['synthetic:5']);assert.equal(u.more,false);
  // This isn't audit completeness: a late row older than overlap is not guaranteed.
});

test('Jira retains ordinary bounded metadata only and stable identity after key rename',async()=>{
  const row={...issue('1',8,{summary:'x'.repeat(500),assigneeId:'self'}),description:'do not retain body',comments:['do not retain'],url:'do not retain arbitrary links'};
  const rows=[row];const {client}=mock(rows);const a=new JiraAdapter(client,scope,()=>Date.parse(t(10)));
  const p=await a.readPage(null,signal);const o=p.items[0];assert.equal(o.direct,true);assert.equal(o.title,`DEMO-1: ${'x'.repeat(256)}`);assert.equal(o.excerpt,'Status: Done');assert.equal(o.url,undefined);assert.equal(o.actor,undefined);assert.doesNotMatch(JSON.stringify(p),/do not retain|self/);
  rows[0]={...row,key:'RENAMED-1'};
  const q=await a.readPage(p.nextCursor,signal);assert.equal(q.items[0].eventId,o.eventId);assert.equal(q.items[0].conversationKey,o.conversationKey);assert.notEqual(q.items[0].revision,o.revision);
});

test('Jira fails closed on scope/cursor/retention and bad pages without silent advancement',async()=>{
  const {client,requests}=mock([issue('1',8)]);let now=Date.parse(t(10));const a=new JiraAdapter(client,scope,()=>now);
  assert.throws(()=>new JiraAdapter(client,{...scope,projectIds:[]}),/invalid_jira_scope/);
  const p=await a.readPage(null,signal);
  await assert.rejects(new JiraAdapter(client,{...scope,projectIds:['200']},()=>now).readPage(p.nextCursor,signal),err('jira_cursor_invalid',true));
  await assert.rejects(a.readPage('not json',signal),err('jira_cursor_invalid',true));
  now=Date.parse(t(100));await assert.rejects(a.readPage(p.nextCursor,signal),err('jira_lookback_exceeded',true));await assert.rejects(a.readPage(null,signal),err('jira_lookback_exceeded',true));assert.equal(requests.length,1);
  const invalid=async(issues:unknown[],more:boolean,code:string)=>assert.rejects(new JiraAdapter({readIssues:async()=>({issues,more})},scope,()=>Date.parse(t(10))).readPage(null,signal),err(code,true));
  await invalid([issue('1',8,{projectId:'200'})],false,'jira_invalid_record');
  await invalid([issue('1',10)],false,'jira_invalid_record');
  await invalid([issue('1',8),issue('1',8)],false,'jira_order_invalid');
  await invalid([issue('2',8),issue('1',8)],false,'jira_order_invalid');
  await invalid([],true,'jira_invalid_page');await invalid([issue('1',8),issue('2',8),issue('3',8)],true,'jira_invalid_page');
});

test('Jira sanitized retry and cancellation preserve caller cursor',async()=>{
  let calls=0;const requests:JiraReadRequest[]=[];
  const a=new JiraAdapter({async readIssues(r){requests.push(r);calls++;if(calls===1)throw new JiraReadError('rate_limited',5000);if(calls===2)throw new Error('private transport details');if(calls===3)throw new JiraReadError('denied');return {issues:[],more:false};}},scope,()=>Date.parse(t(10)));
  await assert.rejects(a.readPage(null,signal),e=>err('jira_rate_limited',false)(e)&&(e as SourceError).retryAfterMs===5000);
  await assert.rejects(a.readPage(null,signal),err('jira_read_failed',false));await assert.rejects(a.readPage(null,signal),err('jira_denied',true));
  await a.readPage(null,signal);assert.equal(calls,4);assert.ok(requests.every(r=>JSON.stringify(r)===JSON.stringify(requests[0])));
  const c=new AbortController();c.abort();await assert.rejects(a.readPage(null,c.signal));assert.equal(calls,4);
  const d=new AbortController();const b=new JiraAdapter({async readIssues(){d.abort();return {issues:[],more:false};}},scope,()=>Date.parse(t(10)));await assert.rejects(b.readPage(null,d.signal));
});

test('Jira resumed continuation retries the identical bounded request after transient failure',async()=>{
  const {client,requests}=mock([issue('1',8),issue('2',8),issue('3',8)]);
  let fail=false,now=Date.parse(t(10));
  const a=new JiraAdapter({async readIssues(r,s){const result=await client.readIssues(r,s);if(fail)throw new JiraReadError('rate_limited',1000);return result;}},scope,()=>now);
  const p=await a.readPage(null,signal);assert.equal(p.more,true);
  now=Date.parse(t(11));fail=true;await assert.rejects(a.readPage(p.nextCursor,signal),err('jira_rate_limited',false));
  now=Date.parse(t(12));fail=false;const q=await a.readPage(p.nextCursor,signal);assert.equal(q.more,false);assert.deepEqual(q.items.map(i=>i.eventId),['synthetic:3']);assert.deepEqual(requests[2],requests[1]);
});
