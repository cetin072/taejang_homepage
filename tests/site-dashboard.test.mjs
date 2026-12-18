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
test('Edge denies missing credentials and filters current + historic sites',async()=>{
 let scope=null,actions=0;
 const api=handler(k=>k,async (url,options)=>{
  if(url.includes('/rpc/'))return Response.json(scope);
  assert.ok(url.startsWith('https://api.github.com/repos/cetin072/site-ops/'));
  actions++;
  if(url.includes('/commits?'))return Response.json([{}, {sha:'c'.repeat(40)}]);
  return Response.json({checkedAt:'2026-12-18T01:00Z',sites:[{id:'a'},{id:'b'}]});
 });
 const call=(action,token='Bearer mock')=>api(new Request('https://example.test',{method:'POST',headers:{Origin:'https://taejang.co.kr',Authorization:token},body:JSON.stringify({action})}));
 assert.equal((await call('read','')).status,401);
 assert.equal((await call('read')).status,403);
 scope={owner:false,sites:['b'],reviews:[]};
 assert.equal((await call('refresh')).status,403);
 assert.equal(actions,0);
 assert.deepEqual((await (await call('read')).json()).sites,[{id:'b'}]);
 assert.deepEqual((await (await call('history')).json()).history[0].sites,[{id:'b'}]);
});
test('DB denies unassigned, suspended and viewer writes; persists manual history and throttles', async()=>{
 const db=new PGlite();
 try{
 const uid='00000000-0000-4000-8000-000000000001';
 await db.exec(`create schema auth;create role anon; create role authenticated;
 create table auth.users(id uuid primary key);insert into auth.users values('${uid}');
 create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
 create function public.get_my_access_context() returns jsonb language sql as $$
 select jsonb_build_object('account_status',current_setting('test.status'),'roles','[{"code":"operations_manager"}]'::jsonb)$$;
 set test.status='active';`);
 await db.exec(await readFile(new URL('../supabase/migrations/20261218165000_site_dashboard.sql',import.meta.url),'utf8'));
 const rpc=async(args='')=>(await db.query('select public.site_dashboard_access('+args+') as result')).rows[0].result;
 assert.equal(await rpc(),null);
 await db.exec(`insert into site_dashboard.access(user_id,is_owner) values('${uid}',true);set role authenticated`);
 assert.equal(await rpc(),true);
 await assert.rejects(db.query('select * from site_dashboard.access'));
 assert.equal(await rpc("'refresh'"),true);
 assert.equal(await rpc("'refresh'"),false);
 await rpc("'ads','a','검토 중'");
 await rpc("'ads','b','승인'");
 await rpc("'schedule','b','예약 없음'");
 await rpc("'schedule','b','2099-01-02T10:00+09:00'");
 assert.equal((await rpc("'read'")).reviews.length,4);
 await db.exec("reset role; update site_dashboard.access set is_owner=false,sites='{a}'; set role authenticated");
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
