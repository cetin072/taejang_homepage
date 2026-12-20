import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

export async function checkTeamPush({db,login,call,buyCall,edit,task,director,field,office,shipping}) {
 const sql=name=>readFileSync('supabase/migrations/'+name+'.sql','utf8');
 const base=sql('20260918133000_notification_push_foundation');
 const attendance=sql('20261101142911_employee_attendance_reminder_outbox_v1');
 const run=async(query,args=[])=>(await db.query(query,args)).rows;
 const one=async(query,args=[])=>(await run('select '+query+' as result',args))[0].result;
 const admin=()=>db.exec('reset role');
 const claim=async()=>{
  await admin();
  const token=randomUUID();
  const ids=await one('public.private_claim_team_push($1)',[token]);
  return {token,ids};
 };
 const validate=async({token,ids})=>{
  await admin();
  return one('public.private_validate_team_push($1,$2)',[ids[0].delivery_id,token]);
 };
 const tap=id=>one('public.my_team_alert($1)',[id]);
 const single=async(kind,recipient)=>{
  const batch=await claim();
  assert.equal(batch.ids.length,1,kind);
  assert.deepEqual((await claim()).ids,[]);
  const data=await validate(batch);
  assert.equal(data.kind,kind);
  assert.equal(data.expo_push_token,'ExpoPushToken['+recipient+']');
  assert.deepEqual(Object.keys(data).sort(),['event_id','expo_push_token','kind']);
  return data.event_id;
 };
 await db.exec(`reset role;
 create role service_role;
 create schema vault;
 create schema net;
 create table vault.decrypted_secrets(name text,decrypted_secret text);
 insert into vault.decrypted_secrets values('team_push_project_ref',repeat('a',20)),('team_push_dispatch_key','synthetic');
 create table public.wakes(body jsonb);
 create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int) returns int
 language plpgsql as $$
 begin
  if url<>'https://'||repeat('a',20)||'.supabase.co/functions/v1/attendance-reminders'
   or headers->>'x-taejang-notification-key'<>'synthetic' then raise exception 'INVALID_WAKE'; end if;
  insert into public.wakes values(body);return 1;
 end $$;
 create table public.notices(id uuid primary key);
 create table public.roles(id uuid primary key,code text,active boolean default true);
 create table public.profile_roles(profile_id uuid,role_id uuid,revoked_at timestamptz);
 insert into public.roles(id,code) select id,role_code from profiles;
 insert into public.profile_roles select id,id,null from profiles;
 alter table public.employees add column id uuid default gen_random_uuid() unique;
 ${base.slice(base.indexOf('create table if not exists public.notification_devices'),base.indexOf('create or replace function public.register_my_notification_device'))}
 ${attendance.slice(attendance.indexOf('alter table'),attendance.indexOf('create function public.private_attendance_reminder_due'))}
 insert into public.notification_devices(profile_id,installation_id,provider,platform,push_token)
 select id,id,'expo','android','ExpoPushToken['||id||']' from public.profiles;`);
 await db.exec(sql('20261216043500_team_notification_push'));
 const activation=readFileSync('scripts/team-push-schedule.sql','utf8');
 await db.exec(activation.slice(activation.indexOf('create or replace function team_desk.wake_push'),activation.indexOf('select cron.schedule(')));
 await db.exec('begin');
 await login(director);
 const create=()=>call('create',{...task,id:randomUUID()});
 await create();
 await assert.rejects(one('private_claim_team_push($1)',[randomUUID()]),{code:'42501'});
 await db.exec('rollback');
 await admin();
 assert.deepEqual((await claim()).ids,[]);
 await login(director);
 await create();
 await admin();
 assert.equal(await one('(select count(*)::int from team_desk.alerts)'),0);
 await db.exec("update team_desk.push_policy set enabled_from=now()");
 const id=randomUUID();
 await login(director);
 await call('create',{...task,id});
 const first=await single('assigned',field);
 assert.deepEqual(await run('select body from public.wakes'),[{body:{mode:'team-dispatch'}}]);
 await login(office);
 assert.equal(await tap(first),null);
 await login(field);
 assert.deepEqual(await tap(first),{type:'tasks',id,revision:1});
 await login(director);
 await edit({id,revision:1,title:'수정',goal:'수정 지시'});
 const pending=await claim();
 assert.equal(pending.ids.length,1);
 await login(director);
 await call('handoff',{id,revision:2,seat:'shipping',note:'담당 변경'});
 assert.equal(await validate(pending),null);
 await single('assigned',shipping);
 await login(field);
 assert.equal(await tap(first),null);
 await login(shipping);
 const move=(revision,stage)=>call('move',{id,revision,stage,note:stage==='closed'?'':'처리'});
 await move(3,'doing');
 assert.deepEqual((await claim()).ids,[]);
 await login(shipping);await move(4,'review');
 await single('review',director);
 await login(director);await move(5,'doing');
 await single('returned',shipping);
 await login(shipping);await move(6,'review');
 await single('review',director);
 await login(director);await move(7,'closed');
 assert.deepEqual((await claim()).ids,[]);
 await login(director);await call('move',{id,revision:8,stage:'review',note:''});
 await db.exec("reset role;update notification_events set available_at=now() where event_type='team.update'");
 assert.equal(await validate(await claim()),null,'ten-second undo suppresses stale confirmation');
 const order={id:randomUUID(),item:'상자',vendor:'가상 공급처',qty:'2개',amount:5000,due:'2026-12-22'};
 for(const op of ['approve','decline']){
  const oid=randomUUID();
  await login(office);
  await buyCall('request',{...order,id:oid});
  const request=await single('requested',director);
  await login(director);
  assert.deepEqual(await tap(request),{type:'purchases',id:oid,revision:1});
  await buyCall(op,{id:oid,revision:1,note:'내부 사유'});
  assert.equal(await tap(request),null);
  const kind=op==='approve'?'approved':'declined';
  const result=await single(kind,office);
  await login(office);
  assert.deepEqual(await tap(result),{type:kind,item:'상자',note:'내부 사유'});
  await login(shipping);assert.equal(await tap(result),null);
 }
 for(const [change,restore] of [
  ["update employees set employment_status='departed'","update employees set employment_status='active'"],
  ["update profile_roles set revoked_at=now()","update profile_roles set revoked_at=null"],
  ["update notification_devices set active=false","update notification_devices set active=true"],
  ["insert into role_simulation_modes values ('"+field+"',now()+interval '1 hour')","delete from role_simulation_modes"],
  ["update team_desk.push_policy set enabled_from=null","update team_desk.push_policy set enabled_from=now()"],
 ]){
   await login(director);await create();
   const batch=await claim();
   assert.equal(batch.ids.length,1);
   await db.exec(change);
   assert.equal(await validate(batch),null);
   await db.exec(restore);
 }
 await login(director);await create();
 await db.exec("reset role;update public.notification_events set available_at=now()-interval '31 minutes' where event_type='team.update'");
 assert.deepEqual((await claim()).ids,[]);
 await db.exec("update team_desk.push_policy set only_device=(select id from notification_devices where profile_id='"+office+"')");
 await login(director);await create();
 assert.deepEqual((await claim()).ids,[]);
 await db.exec("update team_desk.push_policy set enabled_from=null,only_device=null");
 await db.exec('delete from team_desk.instruction_edits;delete from team_desk.tasks;delete from team_desk.purchases;delete from team_desk.access_log');
 console.log('PASS team push role, device, ownership, handoff, approval, rejection, undo, expiry and opt-in');
}
