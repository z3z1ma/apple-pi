import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JiraCloudReadClient } from '../examples/activity/providers/jira-read-client.ts';
import type { JiraReadClientConfig } from '../examples/activity/providers/jira-read-client.ts';
import { JiraAdapter, JiraReadError } from '../examples/activity/providers/jira.ts';
import type { JiraReadRequest } from '../examples/activity/providers/jira.ts';
const config:JiraReadClientConfig={origin:'https://jira.example.invalid',tenantId:'demo',projectIds:['100'],authorization:'Bearer synthetic',jqlTimezone:'UTC'};
const request:JiraReadRequest={tenantId:'demo',projectIds:['100'],fromInclusive:'2025-01-01T12:30:01.123Z',untilExclusive:'2025-01-01T12:31:09.000Z',after:null,limit:4};
const signal=new AbortController().signal;
const row=(id:string,updated='2025-01-01T14:30:05.000+0200',project='100')=>({id,key:`TEST-${id}`,fields:{project:{id:project},updated,summary:'synthetic',status:{name:'Done'},assignee:{accountId:'user',displayName:'private'},description:'private'}});
const response=(body:unknown)=>new Response(JSON.stringify(body));
const err=(reason:JiraReadError['reason'])=>(e:unknown)=>e instanceof JiraReadError && e.reason===reason && e.message==='jira_read_failed' && !('cause' in e);

test('Jira Cloud bounded search projects scoped metadata, clamps minute query and sorts lexical ties',async()=>{
  const c=new JiraCloudReadClient(config,async(url,init)=>{
    assert.equal(url,config.origin+'/rest/api/3/search/jql');assert.equal(init?.method,'POST');assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'omit');assert.equal(init?.signal,signal);
    assert.equal(new Headers(init?.headers).get('authorization'),config.authorization);
    assert.deepEqual(JSON.parse(String(init?.body)),{jql:'project in (100) AND updated >= "2025-01-01 12:30" AND updated < "2025-01-01 12:32" ORDER BY updated ASC',maxResults:100,fields:['project','updated','summary','status','assignee']});
    return response({isLast:true,issues:[row('2'),row('1','2025-01-01T12:30:00.000Z'),row('10'),row('3',request.untilExclusive)]});
  });
  const result=await c.readIssues(request,signal);assert.equal(result.more,false);assert.deepEqual(result.issues.map(i=>i.id),['10','2']);
  assert.deepEqual(result.issues[0],{id:'10',key:'TEST-10',projectId:'100',updatedAt:'2025-01-01T12:30:05.000Z',summary:'synthetic',status:'Done',assigneeId:'user'});
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test('Jira Cloud validates configured destination, credentials syntax and request scope before fetch',async()=>{
  let calls=0;const fetchImpl:typeof fetch=async()=>{calls++;return response({isLast:true,issues:[]});};
  for(const invalid of [{origin:'http://jira.example.invalid'},{origin:config.origin+'/path'},{origin:'https://user:password@jira.example.invalid'},{origin:config.origin+'?x=1'},{projectIds:['100)']},{authorization:'Bearer x\nInjected: y'},{authorization:'Bearer x\n'}]) assert.throws(()=>new JiraCloudReadClient({...config,...invalid},fetchImpl),/invalid_jira_read_config/);
  const c=new JiraCloudReadClient(config,fetchImpl);
  for(const invalid of [{tenantId:'other'},{projectIds:['200']},{projectIds:['100','100']},{projectIds:[]},{fromInclusive:'2025-01-01 12:30'},{after:{updatedAt:request.fromInclusive,issueId:'1'}},{limit:0},{untilExclusive:'2025-03-01T00:00:00.000Z'}]) await assert.rejects(c.readIssues({...request,...invalid},signal),err('denied'));
  const aborted=new AbortController();aborted.abort(new Error('secret'));await assert.rejects(c.readIssues(request,aborted.signal),err('unavailable'));assert.equal(calls,0);
});

test('Jira Cloud incomplete window or unsupported continuation never advances adapter cursor',async()=>{
  let body:unknown={isLast:false,nextPageToken:'opaque',issues:[]};let calls=0;
  const client=new JiraCloudReadClient(config,async()=>{calls++;return response(body);});
  const a=new JiraAdapter(client,{tenantId:'demo',projectIds:['100'],initialCutoff:request.fromInclusive,overlapMs:1000,maxLookbackMs:120000,pageSize:1},()=>Date.parse(request.untilExclusive));
  for(const bad of [body,{issues:[]},{isLast:true,nextPageToken:'opaque',issues:[]},{isLast:true,issues:[row('1'),row('2')]}]) {
    body=bad;await assert.rejects(a.readPage(null,signal),{code:'jira_denied',permanent:true});
  }
  body={isLast:true,issues:[row('1')]};const page=await a.readPage(null,signal);assert.equal(page.more,false);assert.equal(page.items[0].eventId,'demo:1');assert.equal(calls,6);
});

test('Jira Cloud rejects malformed, out-of-scope, duplicate or oversized response without leaking data',async()=>{
  for(const body of [{isLast:true,issues:[row('1',undefined,'200')]},{isLast:true,issues:[row('1'),row('1')]},{isLast:true,issues:[row('1','2025-01-01T12:32:00.000Z')]},{isLast:true,issues:[row('1','garbage')]},{isLast:true,issues:[] ,padding:'x'.repeat(1024*1024)}]) {
    const c=new JiraCloudReadClient(config,async()=>response(body));await assert.rejects(c.readIssues(request,signal),err('unavailable'));
  }
  const c=new JiraCloudReadClient(config,async()=>new Response('secret malformed'));await assert.rejects(c.readIssues(request,signal),err('unavailable'));
  const oversized=new JiraCloudReadClient(config,async()=>new Response('{}',{headers:{'content-length':'999999999'}}));await assert.rejects(oversized.readIssues(request,signal),err('unavailable'));
});

test('Jira Cloud sanitized network failures, rate limit and access denial',async()=>{
  const c=new JiraCloudReadClient(config,async()=>{throw new Error('private URL and authorization');});await assert.rejects(c.readIssues(request,signal),err('unavailable'));
  for(const status of [301,400,401,403,404,429,500]) {
    const c=new JiraCloudReadClient(config,async()=>new Response('private',{status,headers:{'retry-after':'12'}}));
    await assert.rejects(c.readIssues(request,signal),status===429?(e:unknown)=>err('rate_limited')(e)&&(e as JiraReadError).retryAfterMs===12000:err(status===500?'unavailable':'denied'));
  }
});

test('Jira Cloud renders verified local timezone minute bounds while retaining exact UTC filtering',async()=>{
  for(const [jqlTimezone,day,localFrom,localUntil] of [
    ['America/Los_Angeles','2025-01-01','2024-12-31 23:59','2025-01-01 00:01'],
    ['America/Los_Angeles','2025-07-01','2025-07-01 00:59','2025-07-01 01:01'],
    ['Asia/Kathmandu','2025-01-01','2025-01-01 13:44','2025-01-01 13:46'],
  ]) {
    const fromInclusive=`${day}T07:59:01.123Z`,untilExclusive=`${day}T08:00:09.000Z`;
    const c=new JiraCloudReadClient({...config,jqlTimezone},async(_url,init)=>{
      assert.equal(JSON.parse(String(init?.body)).jql,`project in (100) AND updated >= "${localFrom}" AND updated < "${localUntil}" ORDER BY updated ASC`);
      return response({isLast:true,issues:[row('1',`${day}T07:59:00.000Z`),row('2',fromInclusive),row('3',untilExclusive)]});
    });
    assert.deepEqual((await c.readIssues({...request,fromInclusive,untilExclusive},signal)).issues.map(i=>i.id),['2']);
  }
});

test('Jira Cloud rejects invalid timezone and refuses windows crossing or near offset transitions before fetch',async()=>{
  let calls=0;const f:typeof fetch=async()=>{calls++;return response({isLast:true,issues:[]});};
  for(const jqlTimezone of ['Mars/Olympus','+01:00','',undefined,'America/Los_Angeles\n',null]) {
    assert.throws(()=>new JiraCloudReadClient({...config,jqlTimezone:jqlTimezone as string},f),/invalid_jira_read_config/);
  }
  const c=new JiraCloudReadClient({...config,jqlTimezone:'America/Los_Angeles'},f);
  for(const [fromInclusive,untilExclusive] of [
    ['2025-03-09T09:59:59.999Z','2025-03-09T10:00:00.001Z'],
    ['2025-11-02T08:10:00.000Z','2025-11-02T08:30:00.000Z'], // first repeated hour
    ['2025-11-02T09:10:00.000Z','2025-11-02T09:30:00.000Z'], // second repeated hour
    ['2025-11-03T18:00:00.000Z','2025-11-03T18:01:00.000Z'], // conservative guard
  ]) await assert.rejects(c.readIssues({...request,fromInclusive,untilExclusive},signal),err('denied'));
  assert.equal(calls,0);
});

test('Jira Cloud drains opaque pages with fixed scope and globally sorts exact interval rows',async()=>{
  const pages=[{isLast:false,nextPageToken:'opaque/+ =1',issues:[row('2'),row('3',request.untilExclusive)]},
    {isLast:false,nextPageToken:'opaque/+ =2',issues:[]},
    {isLast:true,issues:[row('10'),row('1','2025-01-01T12:30:00.000Z')]}];
  let calls=0;let initial:unknown;
  const c=new JiraCloudReadClient(config,async(url,init)=>{
    assert.equal(url,config.origin+'/rest/api/3/search/jql');assert.equal(init?.signal,signal);
    assert.equal(new Headers(init?.headers).get('authorization'),config.authorization);
    const {nextPageToken,...body}=JSON.parse(String(init?.body));
    if(calls===0) initial=body;
    assert.deepEqual(body,initial);assert.equal(nextPageToken,calls===0?undefined:pages[calls-1].nextPageToken);
    return response(pages[calls++]);
  });
  const result=await c.readIssues(request,signal);
  assert.deepEqual(result.issues.map(i=>i.id),['10','2']);assert.equal(result.more,false);assert.equal(calls,3);
});

test('Jira Cloud rejects malformed continuation and cross-page invalid rows without partial success',async()=>{
  for(const [body,reason] of [
    [{isLast:false,issues:[]},'denied'],
    [{isLast:false,nextPageToken:'',issues:[]},'denied'],
    [{isLast:false,nextPageToken:42,issues:[]},'denied'],
    [{isLast:false,nextPageToken:'x'.repeat(8193),issues:[]},'denied'],
    [{isLast:true,nextPageToken:null,issues:[]},'denied'],
    [{nextPageToken:'another',issues:[]},'denied'],
    [{isLast:false,nextPageToken:'previous',issues:[]},'denied'],
    [{isLast:true,issues:[row('1')]},'unavailable'],
    [{isLast:true,issues:[row('2',undefined,'200')]},'unavailable'],
    [{isLast:true,issues:[row('2'),row('3'),row('4'),row('5')]},'denied'],
  ] as const) {
    let calls=0;
    const c=new JiraCloudReadClient(config,async()=>response(calls++===0?{isLast:false,nextPageToken:'previous',issues:[row('1')]}:body));
    await assert.rejects(c.readIssues(request,signal),err(reason));assert.equal(calls,2);
  }
});

test('Jira Cloud bounds aggregate page, byte and raw row counts',async()=>{
  let calls=0;
  const endless=new JiraCloudReadClient(config,async()=>response({isLast:false,nextPageToken:`token-${++calls}`,issues:[]}));
  await assert.rejects(endless.readIssues(request,signal),err('denied'));assert.equal(calls,20);
  calls=0;
  const big=new JiraCloudReadClient(config,async()=>response({isLast:++calls===2,...(calls===1?{nextPageToken:'next'}:{}),issues:[],padding:'x'.repeat(600000)}));
  await assert.rejects(big.readIssues(request,signal),err('unavailable'));assert.equal(calls,2);
  calls=0;
  const many=new JiraCloudReadClient(config,async()=>{
    const page=calls++;
    return response({isLast:false,nextPageToken:`token-${page}`,issues:Array.from({length:100},(_,i)=>row(String(page*100+i+1),'2025-01-01T12:30:00.000Z'))});
  });
  await assert.rejects(many.readIssues(request,signal),err('denied'));assert.equal(calls,11);
});

test('Jira Cloud second-page failure or abort discards buffered rows',async()=>{
  for(const status of [429,503]) {
    let calls=0;
    const c=new JiraCloudReadClient(config,async()=>calls++===0?response({isLast:false,nextPageToken:'next',issues:[row('1')]}):new Response('private',{status,headers:{'retry-after':'12'}}));
    await assert.rejects(c.readIssues(request,signal),err(status===429?'rate_limited':'unavailable'));assert.equal(calls,2);
  }
  let calls=0;const controller=new AbortController();
  const c=new JiraCloudReadClient(config,async()=>{
    if(calls++===0)return response({isLast:false,nextPageToken:'next',issues:[row('1')]});
    controller.abort(new Error('private'));return response({isLast:true,issues:[]});
  });
  await assert.rejects(c.readIssues(request,controller.signal),err('unavailable'));assert.equal(calls,2);
});

test('Jira Cloud adapter advances only after final page and never persists a provider token',async()=>{
  let calls=0;
  const client=new JiraCloudReadClient(config,async()=>response(calls++===0?
    {isLast:false,nextPageToken:'opaque-secret-token',issues:[row('2')]}:
    {isLast:true,issues:[row('10')]}));
  const a=new JiraAdapter(client,{tenantId:'demo',projectIds:['100'],initialCutoff:request.fromInclusive,overlapMs:1000,maxLookbackMs:120000,pageSize:4},()=>Date.parse(request.untilExclusive));
  const page=await a.readPage(null,signal);
  assert.equal(calls,2);assert.equal(page.more,false);
  assert.deepEqual(page.items.map(i=>i.eventId),['demo:10','demo:2']);
  assert.equal(JSON.parse(page.nextCursor!).after,null);assert.doesNotMatch(page.nextCursor!,/opaque-secret-token/);
  assert.equal(JSON.parse(page.nextCursor!).until,request.untilExclusive);
});

test('Jira Cloud rejects a nonadjacent token cycle',async()=>{
  let calls=0;
  const client=new JiraCloudReadClient(config,async()=>response({isLast:false,nextPageToken:['a','b','a'][calls++],issues:[]}));
  await assert.rejects(client.readIssues(request,signal),err('denied'));assert.equal(calls,3);
});
