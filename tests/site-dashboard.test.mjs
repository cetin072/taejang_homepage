import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {handler} from '../supabase/functions/site-dashboard/handler.mjs';
import {overdue,warnings} from '../app/assets/site-dashboard.mjs';

test('KST grace period and distinct incidents',()=>{
 const at='2026-12-17T22:10Z';
 assert.equal(overdue(at,Date.parse('2026-12-18T02:14Z')),false);
 assert.equal(overdue(at,Date.parse('2026-12-18T02:15Z')),true);
 const site={alerts:['발행 지연','발행 지연'],health:{},sitemap:{},run:{},publication:{},ads:{},latest:{}};
 assert.deepEqual(warnings({reviews:[]},site),['발행 지연']);
});
test('Missing and stale publisher reports are visible even if a fresh health check succeeded',()=>{
 const site={alerts:['접속 실패'],health:{status:'정상'},sitemap:{},run:{},publication:{},ads:{},latest:{},repo:'barogyesan'};
 const issues=()=>warnings({reviews:[]},site);
 assert.deepEqual(issues(),['발행 정보 미수신']);
 site.sourceAt=new Date(Date.now()-14*3600000).toISOString();
 assert.deepEqual(issues(),['발행 정보 갱신 지연']);
 site.sourceAt=new Date().toISOString();
 site.health.status='실패';
 assert.deepEqual(issues(),['접속 실패']);
});
test('Edge preserves caller scope, gates refresh, bounds public checks and isolates errors',async()=>{
 let scope=null,allow=false,saved;
 const requests=[];
 const api=handler(k=>k,async (url,options)=>{
  assert.equal(options.redirect,'error');
  assert.ok(options.signal instanceof AbortSignal);
  if(url.startsWith('SUPABASE_URL/rest/v1/rpc/')){
   const args=JSON.parse(options.body);
   if(url.endsWith('/site_dashboard_health')){
    assert.equal(options.headers.authorization,'Bearer SUPABASE_SERVICE_ROLE_KEY');
    saved=args.p_health;
    return new Response(null,{status:204});
   }
   assert.equal(options.headers.authorization,'Bearer mock');
   assert.equal(options.headers.apikey,'SUPABASE_ANON_KEY');
   if(url.endsWith('/site_dashboard_snapshot'))return Response.json(!scope?null:
    args.p_history?{history:[{sites:[{id:'b'}]}]}:{checkedAt:'2026-12-18T01:00Z',sites:[{id:'b'}]});
   assert.ok(url.endsWith('/site_dashboard_access'));
   return Response.json(args.p_action==='refresh'?allow:scope);
  }
  assert.equal(options.headers,undefined);
  requests.push(url);
  if(url.includes('barodaebi'))throw Error('offline');
  if(url.includes('boothfig'))return new Response('missing',{status:404});
  if(url.includes('tistory'))return new Response('no title');
  return new Response('<title>ok</title>');
 });
 const call=(action,token='Bearer mock')=>api(new Request('https://example.test',{method:'POST',headers:{Origin:'https://taejang.co.kr',Authorization:token},body:JSON.stringify({action,url:'https://example.test/'})}));
 assert.equal((await call('read','')).status,401);
 assert.equal((await call('read')).status,403);
 assert.equal((await call('history')).status,403);
 scope={owner:false,sites:['b'],reviews:[]};
 assert.equal((await call('refresh')).status,403);
 assert.deepEqual((await (await call('read')).json()).sites,[{id:'b'}]);
 assert.deepEqual((await (await call('history')).json()).history[0].sites,[{id:'b'}]);
 scope.owner=true;
 assert.equal((await call('refresh')).status,429);
 assert.equal(requests.length,0);
 allow=true;
 assert.equal((await call('refresh')).status,200);
 assert.equal(requests.length,5);
 assert.ok(!requests.includes('https://example.test/'));
 assert.equal(saved.barogyesan.status,'정상');
 assert.equal(saved.baromulryu.status,'정상');
 assert.equal(saved.barodaebi.status,'실패');
 assert.equal(saved.tistory.status,'실패');
 assert.equal(saved.boothfig.detail,'HTTP 404');
});
test('DB denies unassigned, suspended and viewer writes; persists manual history and throttles', async()=>{
 const db=new PGlite();
 try{
 const uid='00000000-0000-4000-8000-000000000001';
 await db.exec(`create schema auth;create role service_role;create role anon; create role authenticated;
 create table auth.users(id uuid primary key);insert into auth.users values('${uid}');
 create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
 create function public.get_my_access_context() returns jsonb language sql as $$
 select jsonb_build_object('account_status',current_setting('test.status'),'roles','[{"code":"operations_manager"}]'::jsonb)$$;
 set test.status='active';`);
 await db.exec(await readFile(new URL('../supabase/migrations/20261218165000_site_dashboard.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/migrations/20261218214500_site_dashboard_reports.sql',import.meta.url),'utf8'));
 const snapshot=async(history=false)=>(await db.query('select public.site_dashboard_snapshot('+history+') as data')).rows[0].data;
 assert.equal(await snapshot(),null);
 const push=async(source,key,payload)=>(await db.query('select public.site_dashboard_receive($1,$2,$3) as data',[source,key,JSON.stringify(payload)])).rows[0].data;
 const frame={checkedAt:'2026-12-18T10:00:00Z',sites:[{id:'a'},{id:'b'}]};
 await db.exec("set role service_role");
 await push('a','one',{stock:1,publication:{status:'예약'}});
 await push('ops','one',frame);
 assert.equal((await push('ops','one',frame)).duplicate,true);
 await push('ops','two',frame);
 await db.exec("reset role");
 const rpc=async(args='')=>(await db.query('select public.site_dashboard_access('+args+') as result')).rows[0].result;
 assert.equal(await rpc(),null);
 await db.exec(`insert into site_dashboard.access(user_id,is_owner) values('${uid}',true);set role authenticated`);
 assert.equal(await rpc(),true);
 assert.equal((await snapshot()).sites.length,2);
 assert.deepEqual((await snapshot()).sites[0].alerts,['원고 1편 남음']);
 await assert.rejects(push('a','two',{}));
 await assert.rejects(db.query("select public.site_dashboard_health('{}')"));
 await assert.rejects(db.query('select * from site_dashboard.access'));
 assert.equal(await rpc("'refresh'"),true);
 assert.equal(await rpc("'refresh'"),false);
 await rpc("'ads','a','검토 중'");
 await rpc("'ads','b','승인'");
 await rpc("'schedule','b','예약 없음'");
 await rpc("'schedule','b','2099-01-02T10:00+09:00'");
 assert.equal((await rpc("'read'")).reviews.length,4);
 await db.exec("reset role; update site_dashboard.access set is_owner=false,sites='{a}'; set role authenticated");
 assert.deepEqual((await snapshot()).sites.map(s=>s.id),['a']);
 assert.deepEqual((await snapshot(true)).history.map(h=>h.sites.map(s=>s.id)),[['a']]);
 assert.equal((await rpc("'read'")).reviews.length,1);
 await assert.rejects(rpc("'refresh'"));
 await assert.rejects(rpc("'ads','a','승인'"));
 await db.exec("set test.status='blocked'");
 assert.equal(await rpc(),null);
 }finally{await db.close()}
});

import {buildStaffConfig} from '../netlify/functions/staff-config.mjs';
test('menu opt-in is separate from credentials and disabled before provisioning',async()=>{
  const env={SUPABASE_URL:'https://example.test',SUPABASE_PUBLISHABLE_KEY:'public',SITE_OPS_READ_TOKEN:'never-leave-server'};
  const config=async()=> (await buildStaffConfig({env,fetchImpl:async()=>Response.json([])})).json();
  assert.equal((await config()).siteDashboardEnabled,undefined);
  env.SITE_DASHBOARD_ENABLED='true';
  const enabled=await config();
  assert.equal(enabled.siteDashboardEnabled,true);
  assert.ok(!JSON.stringify(enabled).includes('never-leave-server'));
});

import {identify,validate} from '../supabase/functions/site-report/report.mjs';
test('OIDC scope binds owner, workflow and branch, payload cannot override site',()=>{
 const c={repository:'cetin072/barogyesan',repository_id:'1480831285',repository_owner_id:'306200768',
 ref:'refs/heads/main',event_name:'push',workflow_ref:'cetin072/barogyesan/.github/workflows/erp-report.yml@refs/heads/main',run_id:'7',run_attempt:'1'};
 assert.equal(identify(c).source,'barogyesan');
 for(const k of ['repository','repository_id','repository_owner_id','ref','event_name','workflow_ref','job_workflow_ref'])assert.throws(()=>identify({...c,[k]:'invalid'}));
 const data={id:'ops',health:{},publication:{status:'예약 없음'},run:{status:'완료'}};
 assert.equal(validate('barogyesan',data).id,undefined);
 assert.throws(()=>validate('barogyesan',{...data,latest:{url:'https://example.com/',title:'wrong',at:'2026-12-18'}}));
});

test('A successful run cannot hide zero stock, delayed publication or missing source',async()=>{
 const {followUp}=await import('../app/assets/site-dashboard.mjs');
 const site={alerts:['원고 소진'],health:{status:'정상'},sitemap:{},run:{status:'완료'},publication:{status:'예약 없음'},ads:{},latest:{},stock:0,repo:'x',sourceAt:new Date().toISOString()};
 const list=()=>warnings({reviews:[]},site);
 assert.deepEqual(list(),['원고 소진']);
 assert.match(followUp(site,list()),/보충/);
 site.publication.status='발행 지연';
 assert.match(followUp(site,list()),/누락/);
 site.sourceAt=null;
 assert.match(followUp(site,list()),/수신/);
});

test('물품 검수 대기는 발행 예약과 구분하고 실패 경고를 유지한다',()=>{
 const s={id:'barodaebi',repo:'survival-interactive-series',alerts:['원고 소진'],stock:0,sourceAt:new Date().toISOString(),
   health:{},sitemap:{},run:{status:'실패'},publication:{status:'확인 필요',detail:'물품 원고 1편 승인 대기 · 자동 발행 예약 없음'},ads:{},latest:{}};
 assert.deepEqual(warnings({reviews:[]},s),['승인 대기','자동화 실패']);
 s.publication.detail='물품 원고 0편 승인 대기';
 assert.ok(warnings({reviews:[]},s).includes('원고 소진'));
 s.id='barogyesan';s.publication.detail='물품 원고 1편 승인 대기';
 assert.ok(warnings({reviews:[]},s).includes('원고 소진'));
});
