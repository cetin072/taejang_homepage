// Isolated local Supabase only. Never contacts taejang's shared production DB.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const monthly=createRequire(import.meta.url)('../app/assets/attendance-monthly.js');
import { execFileSync } from 'node:child_process';
const url = process.env.SUPABASE_URL || process.env.API_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.ANON_KEY;
const project = process.env.SUPABASE_PROJECT_ID || 'taejang-homepage-phase1a';
assert.ok(url&&key,'local Supabase environment is required');
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'hosted audit test forbidden');
assert.equal(project,'taejang-homepage-phase1a');
let assertions=0;
function check(x,msg){assert.ok(x,msg);assertions++;}
function equal(a,b,msg){assert.equal(a,b,msg);assertions++;}
function db(s){
 const container=execFileSync('docker',['ps','--filter','name=supabase_db_'+project,'--format','{{.ID}}'],{encoding:'utf8'}).trim();
 assert.ok(container,'local database container required');
 return execFileSync('docker',['exec','-i',container,'psql','-U','postgres','-d','postgres','-tA','-v','ON_ERROR_STOP=1','-c',s],{encoding:'utf8'}).trim();
}
async function fetchApi(path,{method='GET',body,token,contentType}={}){
 const r=await fetch(url+path,{
   method,headers:{apikey:key,Authorization:'Bearer '+(token||key),
     ...(contentType?{'Content-Type':contentType}:body===undefined?{}:{'Content-Type':'application/json'})},
   body:body===undefined?undefined:contentType?body:JSON.stringify(body)
 });
 const text=await r.text();let data;
 try{data=JSON.parse(text)}catch{data=text}
 return {ok:r.ok,status:r.status,data};
}
const rpc=(name,user,body={})=>fetchApi('/rest/v1/rpc/'+name,{method:'POST',body,token:user?.token});
async function user(tag){
 const email='leave572-'+tag+'-'+crypto.randomUUID()+'@example.test';
 const signup=await fetchApi('/auth/v1/signup',{method:'POST',
   body:{email,password:'Test-Only-Staff-456!Aa1',data:{display_name:'Synthetic '+tag}}});
 check(signup.ok&&signup.data.user?.id&&signup.data.access_token,'synthetic auth signup '+tag);
 return {id:signup.data.user.id,token:signup.data.access_token};
}
const ops=await user('ops'),lead=await user('lead'),worker=await user('worker'),outsider=await user('outsider');
const dept=db("select id from public.departments where code='production' limit 1"),pos=db("select id from public.positions where code='general_worker' limit 1");
for(const [u,role] of [[ops,'operations_manager'],[lead,'promotion_lead'],[worker,'general_worker'],[outsider,'general_worker']])db(`update public.profiles set account_status='active',department_id='${dept}',position_id='${pos}',approved_at=now(),status_changed_at=now() where id='${u.id}';insert into public.profile_roles(profile_id,role_id,scope_type,granted_by) select '${u.id}',id,'company','${ops.id}' from public.roles where code='${role}';`);
const leadPosition=db("select id from public.positions where code='department_lead' limit 1"),opsPosition=db("select id from public.positions where code='operations_manager' limit 1");
db(`update public.profiles set position_id='${leadPosition}' where id='${lead.id}';update public.profiles set position_id='${opsPosition}' where id='${ops.id}';`);
const person=crypto.randomUUID(),employee=crypto.randomUUID();
db(`insert into public.people(id,full_name) values('${person}','Synthetic Leave572');insert into public.employees(id,employee_id,person_id,department_id,position_id,hired_on,attendance_required,updated_at) values('${employee}','TJ-${crypto.randomInt(890001,990000)}','${person}','${dept}','${pos}','2020-01-01',true,'2020-01-01');insert into public.account_person_links(profile_id,person_id,linked_by,reason) values('${worker.id}','${person}','${ops.id}','Synthetic test link');`);
const wallDate=db("select (now() at time zone 'Asia/Seoul')::date");
// In late December the positive multi-week flow cannot fit before the reset.
// Move only its business date to Dec 1 inside this disposable Docker DB.
// The year guard, quotas, grant eligibility, auth and real scheduler stay live.
const today=wallDate.slice(5)>='12-10'?wallDate.slice(0,4)+'-12-01':wallDate;
const add=n=>db(`select '${today}'::date+${n}`);
function useDecemberFixture(enable){
 if(today===wallDate)return;
 const real="(now() at time zone 'Asia/Seoul')::date",fixed="date '"+today+"' /* leave-auth-date */";
 db(`do $fixture$
 declare f record;
 begin
  for f in select pg_get_functiondef(oid) as ddl from pg_proc
   where pronamespace='public'::regnamespace and proname in (
    'save_employee_work_terms','save_employee_work_override','revoke_employee_work_override',
    'initialize_employee_leave','private_get_my_leave_context_pre573',
    'private_get_employee_leave_admin_context_pre_overrides572','submit_my_leave_request',
    'edit_my_pending_leave','review_employee_leave','request_my_leave_change',
    'private_review_employee_leave_change','admin_change_employee_leave','admin_register_urgent_employee_leave'
   ) loop
   execute replace(f.ddl,$src$${enable?real:fixed}$src$,$dst$${enable?fixed:real}$dst$);
  end loop;
 end $fixture$`);
}
useDecemberFixture(true);
try {
const retiredPerson=crypto.randomUUID(),retiredEmployee=crypto.randomUUID();
db(`insert into public.people(id,full_name) values('${retiredPerson}','Synthetic retired roster');insert into public.employees(id,employee_id,person_id,department_id,position_id,hired_on,employment_status,departed_on) values('${retiredEmployee}','TJ-${crypto.randomInt(790001,890000)}','${retiredPerson}','${dept}','${pos}','2020-01-01','departed','${today}');`);
const metadata=await rpc('get_employee_leave_admin_context',lead);check(metadata.ok,'lead receives narrow leave roster metadata');equal(metadata.data.roster_version,1,'versioned employee roster contract');
const activeMeta=metadata.data.employees.find(e=>e.id===employee);equal(activeMeta.employment_status,'active','existing active status reused');equal(activeMeta.position_id,pos,'immutable employee position shared with staff management');check(Boolean(activeMeta.position_name),'position group name supplied');
equal(metadata.data.employees.find(e=>e.id===retiredEmployee).employment_status,'departed','retired history retained with explicit status');check(metadata.data.positions.some(p=>p.id===pos&&Number.isFinite(p.sort_order)),'existing position order supplied');check(!(await rpc('get_employee_leave_admin_context',worker)).ok,'worker cannot read roster metadata');
const location=db('select id from public.attendance_locations where active limit 1');
const terms={effective_from:today,weekdays:[1,2,3,4,5,6,7],starts_at:'09:00',ends_at:'13:00',break_starts_at:'10:30',break_ends_at:'11:00',location_id:location,reason:'Synthetic schedule'};
check((await rpc('save_employee_work_terms',ops,{p_employee_uuid:employee,p_values:terms})).ok,'web administrator saves schedule via real RPC');
check(!(await rpc('save_employee_work_terms',worker,{p_employee_uuid:employee,p_values:terms})).ok,'worker cannot change schedule');
check((await rpc('initialize_employee_leave',ops,{p_employee_uuid:employee,p_baseline_on:today,p_accrued:10,p_remaining:7,p_monthly_enabled:true,p_reason:'Synthetic baseline'})).ok,'web administrator initializes both accrued and remaining');
check(!(await rpc('initialize_employee_leave',ops,{p_employee_uuid:employee,p_baseline_on:today,p_accrued:10,p_remaining:7,p_monthly_enabled:true,p_reason:'Duplicate baseline'})).ok,'baseline cannot be silently overwritten');
let mine=await rpc('get_my_leave_context',worker);check(mine.ok,'app reads shared server data');equal(mine.data.remaining,7,'app displays baseline balance');check(!('accrued' in mine.data),'app response does not expose administrator ledger');
equal(mine.data.server_today,today,'leave RPC uses the fixture business day');
check(!(await rpc('get_my_leave_context',outsider)).ok,'unlinked account cannot impersonate employee');
check(!(await rpc('get_employee_leave_admin_context',worker)).ok,'worker cannot read all staff leave');
check(!(await rpc('get_my_leave_context',null)).ok,'anonymous blocked');
const firstEligible=(await rpc('get_my_leave_context',worker)).data.earliest_date;
const firstEligibleOffset=Math.round((Date.parse(firstEligible)-Date.parse(today))/86400000);
const nextYearDay=db(`select d::date from generate_series(make_date(${Number(today.slice(0,4))+1},1,1),make_date(${Number(today.slice(0,4))+1},1,31),interval '1 day') d where (public.private_employee_schedule('${employee}',d::date)->>'is_workday')::boolean order by d limit 1`);
const nextYear=await rpc('submit_my_leave_request',worker,{p_id:crypto.randomUUID(),p_days:[{date:nextYearDay,portion:'full'}]});
check(!nextYear.ok&&nextYear.data.message==='INSUFFICIENT_LEAVE','the current balance cannot fund next year');
equal((await rpc('get_my_leave_context',worker)).data.remaining,7,'failed next-year request reserves nothing');
const early=await rpc('submit_my_leave_request',worker,{p_id:crypto.randomUUID(),p_days:[{date:add(2),portion:'full'}]});check(!early.ok&&String(early.data.message).includes('LEAVE_THREE_DAYS_REQUIRED'),'server rejects +2 days');
const [d,d2,d3,d4,d5]=Array.from({length:5},(_,i)=>add(firstEligibleOffset+i));const calendarDays=[d,d2,d3,d4,d5].map(x=>`'${x}'`).join(',');const oldOverrides=db(`select coalesce(json_agg(c),'[]') from public.attendance_calendar_overrides c where work_date in (${calendarDays})`);
db(`insert into public.attendance_calendar_overrides(work_date,is_workday,reason) values ${[d,d2,d3,d4,d5].map(x=>`('${x}',true,'Synthetic leave test')`).join(',')} on conflict(work_date) do update set is_workday=true;`);
// Operations may review their own leave; a lead keeps the self-review guard.
for (const [actor,tag] of [[ops,'ops'],[lead,'lead']]) {
 // Operations are excluded from canonical attendance; keep the fixture consistent.
 const attendanceRequired=tag!=='ops';
 const ownPerson=crypto.randomUUID(),ownEmployee=crypto.randomUUID();
 db(`insert into public.people(id,full_name) values('${ownPerson}','Synthetic self leave ${tag}');insert into public.employees(id,employee_id,person_id,department_id,position_id,hired_on,attendance_required,updated_at) values('${ownEmployee}','TJ-${crypto.randomInt(690001,790000)}','${ownPerson}','${dept}','${pos}','2020-01-01',${attendanceRequired},'2020-01-01');insert into public.account_person_links(profile_id,person_id,linked_by,reason) values('${actor.id}','${ownPerson}','${ops.id}','Synthetic self-review test');`);
 check((await rpc('save_employee_work_terms',ops,{p_employee_uuid:ownEmployee,p_values:terms})).ok,tag+' own schedule configured');
 check((await rpc('initialize_employee_leave',ops,{p_employee_uuid:ownEmployee,p_baseline_on:today,p_accrued:10,p_remaining:7,p_monthly_enabled:true,p_reason:'Synthetic self baseline'})).ok,tag+' own balance initialized');
 const ownRequest=crypto.randomUUID();
 const ownSubmitted=await rpc('submit_my_leave_request',actor,{p_id:ownRequest,p_days:[{date:d,portion:'full'}]});
 check(ownSubmitted.ok,tag+' submits own leave: '+JSON.stringify(ownSubmitted.data));
 if(tag==='ops') {
  db(`update public.profiles set account_status='suspended' where id='${ops.id}'`);
  const inactive=await rpc('review_employee_leave',ops,{p_request_id:ownRequest,p_decision:'approved',p_note:'Inactive self review'});
  check(!inactive.ok&&inactive.data.message==='FORBIDDEN','inactive operations cannot self review');
  db(`update public.profiles set account_status='active' where id='${ops.id}'`);
  check((await rpc('review_employee_leave',ops,{p_request_id:ownRequest,p_decision:'approved',p_note:'Own approval'})).ok,'operations approves own leave');
  check((await rpc('review_employee_leave',ops,{p_request_id:ownRequest,p_decision:'approved',p_note:'Own retry'})).ok,'operations own approval retry is idempotent');
  equal(db(`select count(*) from public.employee_leave_ledger where request_id='${ownRequest}' and kind='use'`),'1','own retry only charges once');
 } else {
  const denied=await rpc('review_employee_leave',lead,{p_request_id:ownRequest,p_decision:'approved',p_note:'Lead own approval'});
  check(!denied.ok&&denied.data.message==='SELF_APPROVAL_FORBIDDEN','lead cannot approve own leave even with capability');
  check((await rpc('review_employee_leave',ops,{p_request_id:ownRequest,p_decision:'approved',p_note:'Operations review'})).ok,'operations can review lead leave');
  const selfDirect=await rpc('admin_change_employee_leave',lead,{p_id:crypto.randomUUID(),p_request_id:ownRequest,p_action:'cancel',p_new_work_date:null,p_note:'Forbidden own override'});check(!selfDirect.ok&&selfDirect.data.message==='SELF_APPROVAL_FORBIDDEN','direct action preserves lead own approval prohibition');
 }
 const amendment=crypto.randomUUID();
 check((await rpc('request_my_leave_change',actor,{p_id:amendment,p_request_id:ownRequest,p_action:'amend',p_new_work_date:d2,p_new_portion:'first_half',p_reason:'Synthetic own amendment'})).ok,tag+' submits own amendment');
 const amended=await rpc('review_employee_leave_change',actor,{p_change_id:amendment,p_decision:'approved',p_note:'Own amendment approval'});
 if(tag==='ops') {
  check(amended.ok,'operations self amendment reuses nested approval');
  equal(db(`select status from public.employee_leave_requests where id='${ownRequest}'`),'cancelled','old self leave replaced');
  equal(db(`select status from public.employee_leave_requests where id='${amendment}'`),'approved','replacement self leave approved atomically');
  const cancellation=crypto.randomUUID();
  check((await rpc('request_my_leave_change',ops,{p_id:cancellation,p_request_id:amendment,p_action:'cancel',p_new_work_date:null,p_new_portion:null,p_reason:'Synthetic own cancellation'})).ok,'operations submits own cancellation');
  check((await rpc('review_employee_leave_change',ops,{p_change_id:cancellation,p_decision:'approved',p_note:'Own cancellation approval'})).ok,'operations approves own cancellation');
  equal((await rpc('get_my_leave_context',ops)).data.remaining,7,'own amend/cancel restores original balance');
 } else check(!amended.ok&&amended.data.message==='SELF_APPROVAL_FORBIDDEN','lead cannot review own change');
}
const boundaryRequest=crypto.randomUUID();
check((await rpc('submit_my_leave_request',worker,{p_id:boundaryRequest,p_days:[{date:d2,portion:'full'}]})).ok,'subordinate boundary fixture submits');
for(const blockedPosition of [leadPosition,opsPosition]) {
 db(`update public.employees set position_id='${blockedPosition}' where id='${employee}'`);
 const denied=await rpc('review_employee_leave',lead,{p_request_id:boundaryRequest,p_decision:'approved',p_note:'Peer or senior review'});
 check(!denied.ok&&denied.data.message==='PROTECTED_EMPLOYEE_REVIEW_REQUIRED','lead cannot review same or higher position');
}
db(`update public.employees set position_id='${pos}' where id='${employee}'`);
check((await rpc('cancel_my_leave_request',worker,{p_request_id:boundaryRequest})).ok,'boundary fixture preserves pending request for cancellation');
const id=crypto.randomUUID(),payload=[{date:d,portion:'first_half'}];
check((await rpc('submit_my_leave_request',worker,{p_id:id,p_days:payload})).ok,'first eligible business date accepted');
equal((await rpc('get_my_leave_context',worker)).data.remaining,6.5,'pending request reserves 0.5');
check((await rpc('submit_my_leave_request',worker,{p_id:id,p_days:payload})).ok,'identical retry idempotent');
check(!(await rpc('submit_my_leave_request',worker,{p_id:id,p_days:[{date:d2,portion:'full'}]})).ok,'same ID cannot submit changed payload');
let admin=await rpc('get_employee_leave_admin_context',lead,{p_employee_uuid:employee});check(admin.ok,'operations lead sees same request queue');equal(admin.data.earliest_date,firstEligible,'admin and employee share the same cutoff');equal(admin.data.requests.find(r=>r.id===id).units,.5,'same request and units on web');
check(!(await rpc('review_employee_leave',worker,{p_request_id:id,p_decision:'approved',p_note:'Unauthorized'})).ok,'worker cannot approve');
check((await rpc('review_employee_leave',lead,{p_request_id:id,p_decision:'approved',p_note:'Synthetic approved'})).ok,'operations lead approves through narrow server permission');
check((await rpc('review_employee_leave',lead,{p_request_id:id,p_decision:'approved',p_note:'Repeated approval'})).ok,'repeated approval does not double charge');
equal((await rpc('get_my_leave_context',worker)).data.remaining,6.5,'app approved balance remains consistent');
const schedule=JSON.parse(db(`select public.private_employee_schedule('${employee}','${d}')`));equal(schedule.working_minutes,105,'3.5h day half work is 1.75h');equal(schedule.leave_minutes,105,'paid half preserves remaining working minutes');equal(new Date(schedule.starts_at).toISOString(),d+'T02:15:00.000Z','break excluded when splitting first half');
const id2=crypto.randomUUID();check((await rpc('submit_my_leave_request',worker,{p_id:id2,p_days:[{date:d2,portion:'full'}]})).ok,'second request submitted');
check((await rpc('cancel_my_leave_request',worker,{p_request_id:id2})).ok,'pending cancellation restores reserved quantity');equal((await rpc('get_my_leave_context',worker)).data.remaining,6.5,'reservation restored once');
check((await rpc('cancel_my_leave_request',worker,{p_request_id:id2})).ok,'repeated cancellation idempotent');
check(!(await rpc('cancel_my_leave_request',worker,{p_request_id:id})).ok,'approved cancellation stays gated pending policy');
const fullId=crypto.randomUUID();check((await rpc('submit_my_leave_request',worker,{p_id:fullId,p_days:[{date:d3,portion:'full'}]})).ok,'full-day request accepted');
check((await rpc('review_employee_leave',ops,{p_request_id:fullId,p_decision:'approved',p_note:'Synthetic full-day approval'})).ok,'operations manager approves full-day leave');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${d3}')`)).status,'paid_leave','full-day approval updates canonical attendance atomically');
equal(JSON.parse(db(`select public.private_employee_schedule('${employee}','${d3}')`)).is_workday,false,'approved full day removed from scheduled attendance');
equal((await rpc('get_my_leave_context',worker)).data.remaining,5.5,'full-day approval charges exactly one');
const adjust=await rpc('adjust_employee_leave',ops,{p_employee_uuid:employee,p_id:crypto.randomUUID(),p_delta:-4.5,p_reason:'Synthetic concurrency fixture'});check(adjust.ok,'administrator adjusts synthetic remaining to one');
const attempts=[{id:crypto.randomUUID(),date:d4},{id:crypto.randomUUID(),date:d5}];
const parallel=await Promise.all(attempts.map(a=>rpc('submit_my_leave_request',worker,{p_id:a.id,p_days:[{date:a.date,portion:'full'}]})));
equal(parallel.filter(r=>r.ok).length,1,'concurrent requests cannot over-reserve one remaining day');
equal((await rpc('get_my_leave_context',worker)).data.remaining,0,'only one concurrent reservation persisted');
const winner=attempts[parallel.findIndex(r=>r.ok)];await rpc('cancel_my_leave_request',worker,{p_request_id:winner.id});
equal((await rpc('get_my_leave_context',worker)).data.remaining,1,'concurrent reservation cancellation restores exactly once');
const repeatedId=crypto.randomUUID(),repeatPayload={p_id:repeatedId,p_days:[{date:winner.date,portion:'full'}]};
const repeated=await Promise.all([rpc('submit_my_leave_request',worker,repeatPayload),rpc('submit_my_leave_request',worker,repeatPayload)]);
check(repeated.every(r=>r.ok),'simultaneous identical retry returns one accepted request');
equal((await rpc('get_my_leave_context',worker)).data.remaining,0,'identical retry does not reserve twice');await rpc('cancel_my_leave_request',worker,{p_request_id:repeatedId});
const overrideDay=d4; // Its calendar override is active and all fixture requests above were cancelled.
const override=await rpc('save_employee_work_override',ops,{p_employee_uuid:employee,p_values:{effective_from:overrideDay,starts_at:'10:00',ends_at:'13:00',location_id:location,reason:'Synthetic date override'}});check(override.ok,'date-specific work time RPC saves');
equal(JSON.parse(db(`select public.private_employee_schedule('${employee}','${overrideDay}')`)).scheduled_minutes,180,'date exception shared projection uses 3 hours');
check((await rpc('revoke_employee_work_override',ops,{p_id:override.data.id,p_reason:'Synthetic override revoke'})).ok,'date exception revoke keeps history');
for(const table of ['employee_leave_accounts','employee_work_terms','employee_leave_requests','employee_leave_ledger']){
 const r=await fetchApi('/rest/v1/'+table+'?select=*',{token:worker.token});check(!r.ok||r.data.length===0,'raw '+table+' inaccessible');
}
check(!(await rpc('private_reconcile_leave_monthly',worker)).ok,'worker cannot control monthly batch');
// Real SQL evaluation of the employee reminders, inside a rollback-only fixture.
{
const today=wallDate;
db(`begin;
update public.employee_work_terms set effective_from='${today}' where employee_uuid='${employee}' and effective_from='${terms.effective_from}';
update public.employee_reminder_policy set enabled=true where singleton;
insert into public.attendance_calendar_overrides(work_date,is_workday,reason) values('${today}',true,'Synthetic reminder day') on conflict(work_date) do update set is_workday=true;
create function pg_temp.expect_reminder(p_expected boolean,p_kind text,p_time text,p_message text) returns void language plpgsql as $reminder$
begin
 if public.private_attendance_reminder_due('${employee}','${today}',p_kind,('${today} '||p_time||'+09')::timestamptz) is distinct from p_expected then raise exception '%',p_message; end if;
end $reminder$;
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','09:01:59','no early clock-in prompt');
select pg_temp.expect_reminder(true,'attendance.clock_in_missing','09:02:00','clock-in due at two minutes');
insert into public.attendance_events(profile_id,work_date,event_type,status,event_at) values('${worker.id}','${today}','clock_in','recorded',('${today} 09:02+09')::timestamptz);
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','09:02:00','recorded clock-in suppresses prompt at the exact boundary');
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:02:00','clock-out suppressed by default even after a recorded clock-in');
savepoint recorded_clock_in;
delete from public.attendance_events where profile_id='${worker.id}' and work_date='${today}' and event_type='clock_in';
update public.employee_reminder_policy set clock_out_enabled=true where singleton;
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:02:00','opt-in still requires a recorded clock-in');
rollback to savepoint recorded_clock_in;
update public.employee_reminder_policy set clock_out_enabled=true where singleton;
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:01:59','no early clock-out prompt');
select pg_temp.expect_reminder(true,'attendance.clock_out_missing','13:02:00','clock-out due at two minutes');
select pg_temp.expect_reminder(true,'attendance.clock_out_missing','13:10:00','late scheduler can still claim');
insert into public.attendance_events(profile_id,work_date,event_type,status,event_at) values('${worker.id}','${today}','clock_out','exception_pending',null);
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:05:00','pending exception suppresses prompt');
update public.attendance_events set status='recorded',event_at=('${today} 13:02+09')::timestamptz where profile_id='${worker.id}' and work_date='${today}' and event_type='clock_out';
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:02:00','recorded clock-out suppresses prompt at the exact boundary');
delete from public.attendance_events where profile_id='${worker.id}' and work_date='${today}' and event_type='clock_out';
update public.employees set attendance_required=false where id='${employee}';
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:05:00','exempt employee suppressed');
update public.employees set attendance_required=true,position_id='${opsPosition}' where id='${employee}';
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:05:00','canonical attendance-exempt position suppressed');
update public.employees set position_id='${pos}' where id='${employee}';
insert into public.employee_days_off(employee_uuid,work_date,reason,created_by) values('${employee}','${today}','Synthetic holiday','${ops.id}');
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:05:00','holiday suppressed');
delete from public.employee_days_off where employee_uuid='${employee}' and work_date='${today}' and reason='Synthetic holiday';
insert into private.attendance_field_assignments(employee_uuid,work_date,site,starts_at,ends_at,field_clock_in)
values('${employee}','${today}','Synthetic remote field office','10:00','16:00',true);
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','13:05:00','base end does not trigger when field end is later');
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','16:01:59','field ends at its scheduled time plus grace');
select pg_temp.expect_reminder(true,'attendance.clock_out_missing','16:02:00','field clock-out uses assignment end');
select pg_temp.expect_reminder(false,'attendance.clock_out_missing','17:01:00','no prompt after field clock-out window');
delete from public.attendance_events where profile_id='${worker.id}' and work_date='${today}' and event_type='clock_in';
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','09:02:00','base start does not trigger field clock-in');
select pg_temp.expect_reminder(true,'attendance.clock_in_missing','10:02:00','field clock-in uses assignment start');
update private.attendance_field_assignments set field_clock_in=false where employee_uuid='${employee}' and work_date='${today}';
select pg_temp.expect_reminder(true,'attendance.clock_in_missing','09:02:00','checkout-only field assignment preserves base clock-in');
savepoint earlier_office_shift;
update private.attendance_field_assignments set starts_at='07:00',ends_at='08:30' where employee_uuid='${employee}' and work_date='${today}';
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','07:01:59','no early reminder before temporary office shift');
select pg_temp.expect_reminder(true,'attendance.clock_in_missing','07:02:00','earlier office start uses assigned time');
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','09:02:00','no duplicate reminder after early shift ends');
rollback to savepoint earlier_office_shift;
update public.employee_reminder_policy set enabled=false where singleton;
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','09:02:00','disabled policy never sends');
update public.employee_reminder_policy set enabled=true where singleton;
delete from private.attendance_field_assignments where employee_uuid='${employee}' and work_date='${today}';
insert into public.employee_leave_requests(id,employee_uuid,work_date,portion,units,term_id,leave_minutes,status,submitted_by)
select gen_random_uuid(),'${employee}','${today}','full',1,id,180,'approved','${worker.id}' from public.employee_work_terms
where employee_uuid='${employee}' and effective_from='${today}';
select pg_temp.expect_reminder(false,'attendance.clock_in_missing','09:02:00','approved full leave suppresses reminders');
delete from public.employee_leave_requests where employee_uuid='${employee}' and work_date='${today}' and status='approved';
do $claim$
declare picked jsonb; claimed_id uuid; claim uuid:=gen_random_uuid(); take_two uuid:=gen_random_uuid();
begin
 -- Actual scheduler claims use the DB wall clock. Only the two-minute midnight guard cannot be widened.
 if (now() at time zone 'Asia/Seoul')::time not between '00:02:00' and '23:58:59' then return; end if;
 update public.employee_work_terms set starts_at='00:00',ends_at='23:59:59'
 where employee_uuid='${employee}' and effective_from='${today}';
 perform public.private_claim_attendance_reminders(claim,100);
 if exists(select 1 from public.notification_deliveries where profile_id='${worker.id}') then raise exception 'no registered device must mean no delivery'; end if;
 insert into public.notification_devices(profile_id,installation_id,provider,platform,push_token,last_seen_at)
 values ('${worker.id}',gen_random_uuid(),'expo','android','ExpoPushToken[synthetic_old_worker_0001]',now()-interval '1 minute'),
 ('${worker.id}',gen_random_uuid(),'expo','android','ExpoPushToken[synthetic_new_worker_0001]',now()),
 ('${outsider.id}',gen_random_uuid(),'expo','android','ExpoPushToken[synthetic_other_0001]',now());
 picked:=public.private_claim_attendance_reminders(claim,100);
 if jsonb_array_length(picked)<>1 or picked->0->>'expo_push_token'<>'ExpoPushToken[synthetic_new_worker_0001]'
  or picked->0->>'body'<>'출근을 눌러주세요.' then raise exception 'one own most recent device and short message required'; end if;
 claimed_id:=(picked->0->>'delivery_id')::uuid;
 update public.notification_devices set last_seen_at=now()+interval '1 minute'
 where push_token='ExpoPushToken[synthetic_old_worker_0001]';
 picked:=public.private_claim_attendance_reminders(take_two,100);
 if jsonb_array_length(picked)<>0 then raise exception 'a retry must not send to a second device'; end if;
 if exists(select 1 from public.attendance_events where profile_id='${worker.id}' and work_date='${today}') then
  raise exception 'reminders must not record attendance';
 end if;
 insert into public.attendance_events(profile_id,work_date,event_type,status,event_at) values('${worker.id}','${today}','clock_in','recorded',now());
 if public.private_validate_attendance_reminder(claimed_id,claim) then raise exception 'clock after claim must cancel push'; end if;
end $claim$;
rollback;`);
check(true,'real reminder boundary, exclusion, device and outbox checks pass');
}
check(!(await rpc('private_claim_attendance_reminders',worker,{p_claim:crypto.randomUUID(),p_limit:1})).ok,'employee cannot invoke reminder dispatcher');

// Approved future leave appears immediately and changes remain manager-reviewed.
check(!(await rpc('get_management_attention_cards',worker)).ok,'worker cannot read manager attention list');
const futureDays=[7,8,9,10].map(offset=>add(firstEligibleOffset+offset));for(const date of futureDays)db(`insert into public.attendance_calendar_overrides(work_date,is_workday,reason) values('${date}',true,'Leave change fixture') on conflict(work_date) do update set is_workday=true;`);
db(`update public.employee_leave_accounts set initial_remaining=20 where employee_uuid='${employee}';`);
const [f1,f2,f3,f4]=futureDays;const baseId=crypto.randomUUID();
check((await rpc('submit_my_leave_request',worker,{p_id:baseId,p_days:[{date:f1,portion:'full'}]})).ok,'app submits future full leave');
let pendingId=baseId;
const pendingTooSoon=await rpc('edit_my_pending_leave',worker,{p_request_id:pendingId,p_id:crypto.randomUUID(),p_work_date:add(2),p_portion:'full'});check(!pendingTooSoon.ok&&String(pendingTooSoon.data.message).includes('LEAVE_THREE_DAYS_REQUIRED'),'pending edit cannot bypass three-day rule');equal(db(`select status from public.employee_leave_requests where id='${pendingId}'`),'pending','failed pending edit preserves reservation');
for(const date of [f2,f3,f1]){const next=crypto.randomUUID();check((await rpc('edit_my_pending_leave',worker,{p_request_id:pendingId,p_id:next,p_work_date:date,p_portion:'full'})).ok,'pending edits repeat without approved quota');pendingId=next;}
equal(db(`select modification_count from public.employee_leave_requests where id='${pendingId}'`),'0','pending edits do not spend approved quota');
check((await rpc('get_management_attention_cards',lead)).data.pending_leaves.some(r=>r.id===pendingId),'lead dashboard contains pending leave application');
check((await rpc('review_employee_leave',lead,{p_request_id:pendingId,p_decision:'approved',p_note:'Future leave approved'})).ok,'future full leave approved');
const missingAt=value=>JSON.parse(db(`select public.private_management_clock_in_attention('${value}')`)).missing.some(r=>r.employee_uuid===employee);
check(!missingAt(f1+'T09:05:00+09:00'),'approved full leave excluded from missing clock-in list');
check(!missingAt(f4+'T09:04:59+09:00'),'morning worker not due before five minutes');check(missingAt(f4+'T09:05:00+09:00'),'morning worker due exactly at five minutes');
check((await rpc('save_employee_work_override',ops,{p_employee_uuid:employee,p_values:{effective_from:f4,starts_at:'13:00',ends_at:'17:00',location_id:location,reason:'Synthetic afternoon shift'}})).ok,'afternoon shift uses existing override contract');
check(!missingAt(f4+'T13:04:59+09:00'),'afternoon worker not due before five minutes');check(missingAt(f4+'T13:05:00+09:00'),'afternoon worker due exactly at five minutes');

const roster=await rpc('get_attendance_admin_today',ops,{p_work_date:f1});equal(roster.data.rows.find(r=>r.employee_uuid===employee).attendance_status.leave_portion,'full','future attendance already shows approved leave');
equal(roster.data.rows.find(r=>r.employee_uuid===employee).attendance_status.status,'paid_leave','future attendance uses paid leave before the date');
const projected=monthly.buildMonth({month:f1.slice(0,7),daily:{[f1]:roster.data},ledger:{rows:[]},employees:roster.data.rows,queriedAt:today+'T00:00:00+09:00'});equal(projected.rows.find(r=>r.employee_uuid===employee).cells[Number(f1.slice(8))-1].label,'연차(승인)','actual monthly attendance renderer shows server approval before use date');
// Use the isolated DB's real month-end projection without saving a payroll draft.
function payrollDay(date) {
  return JSON.parse(db(`select d from public.employees e
    cross join jsonb_array_elements(public.private_month_end_attendance('${date.slice(0,7)}-01','${today}')) r
    cross join lateral jsonb_array_elements(r->'days') d
    where e.id='${employee}' and r->>'employee_id'=e.employee_id and d->>'date'='${date}'`));
}
equal(payrollDay(f1).label,'예정 연차','approved full leave reaches the draft');
const remainingBefore=(await rpc('get_my_leave_context',worker)).data.remaining;const change=crypto.randomUUID();const changeArgs={p_id:change,p_request_id:pendingId,p_action:'amend',p_new_work_date:f2,p_new_portion:'first_half',p_reason:''};
const changeTooSoon=await rpc('request_my_leave_change',worker,{...changeArgs,p_id:crypto.randomUUID(),p_new_work_date:add(2)});check(!changeTooSoon.ok&&String(changeTooSoon.data.message).includes('LEAVE_THREE_DAYS_REQUIRED'),'approved amendment validates three-day cutoff on server');equal(db(`select modification_count from public.employee_leave_requests where id='${pendingId}'`),'0','invalid request does not consume modification quota');
check(!(await rpc('request_my_leave_change',outsider,changeArgs)).ok,'other employee cannot change leave');
check(!(await rpc('request_my_leave_change',worker,{...changeArgs,p_id:crypto.randomUUID(),p_reason:'x'.repeat(301)})).ok,'oversize legacy reason remains rejected');
const changes=await Promise.all([rpc('request_my_leave_change',worker,changeArgs),rpc('request_my_leave_change',worker,changeArgs)]);check(changes.every(x=>x.ok),'same change retry succeeds without consuming extra count');
equal(db(`select reason from public.employee_leave_change_requests where id='${change}'`),'','reason-free amendment stored without personal explanation');
equal((await rpc('get_my_leave_context',worker)).data.remaining,remainingBefore,'pending change preserves original balance');
check(!(await rpc('request_my_leave_change',worker,{...changeArgs,p_id:crypto.randomUUID(),p_new_work_date:f3})).ok,'another pending change blocked');
equal((await rpc('get_employee_leave_admin_context',lead)).data.change_requests.find(c=>c.id===change).status,'pending','web receives app change queue');
check(!(await rpc('review_employee_leave_change',worker,{p_change_id:change,p_decision:'approved',p_note:'Self approve'})).ok,'worker cannot approve change');
// An occupied replacement date fails atomically, preserving the original full leave.
const conflicting=crypto.randomUUID();await rpc('submit_my_leave_request',worker,{p_id:conflicting,p_days:[{date:f2,portion:'full'}]});
check(!(await rpc('review_employee_leave_change',lead,{p_change_id:change,p_decision:'approved',p_note:'Try conflict'})).ok,'occupied destination prevents partial change');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f1}')`)).status,'paid_leave','failed change preserves original attendance');
equal(db(`select count(*) from public.employee_leave_ledger where entry_key='restore:${pendingId}'`),'0','failed change rolls back refund');
await rpc('cancel_my_leave_request',worker,{p_request_id:conflicting});
const reviews=await Promise.all([rpc('review_employee_leave_change',lead,{p_change_id:change,p_decision:'approved',p_note:'Approve modification'}),rpc('review_employee_leave_change',lead,{p_change_id:change,p_decision:'approved',p_note:'Retry modification'})]);check(reviews.every(x=>x.ok),'duplicate change approval idempotent');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f1}')`)).status,'work','old date restored immediately');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f2}')`)).leave_portion,'first_half','new date carries half leave');
equal(payrollDay(f1).label,'예정 근무','amending restores the original work day in payroll');
assert.deepEqual(payrollDay(f2),{date:f2,label:'확인 필요'},'a half day has no invented payroll duration');
equal((await rpc('get_my_leave_context',worker)).data.remaining,remainingBefore+.5,'full-to-half change refunds exactly half');
equal(db(`select modification_count from public.employee_leave_requests where id='${change}'`),'1','replacement inherits used quota');
const quotaRaceBase=crypto.randomUUID();await rpc('submit_my_leave_request',worker,{p_id:quotaRaceBase,p_days:[{date:f4,portion:'full'}]});await rpc('review_employee_leave',ops,{p_request_id:quotaRaceBase,p_decision:'approved',p_note:'Quota concurrency fixture'});
const secondIds=[crypto.randomUUID(),crypto.randomUUID()];const quotaRace=await Promise.all([change,quotaRaceBase].map((requestId,i)=>rpc('request_my_leave_change',worker,{...changeArgs,p_id:secondIds[i],p_request_id:requestId,p_new_work_date:f3})));
equal(quotaRace.filter(r=>r.ok).length,1,'concurrent amendments on different applications share the last monthly slot');
check(quotaRace.some(r=>!r.ok&&String(r.data.message).includes('LEAVE_MONTHLY_AMEND_LIMIT')),'concurrent losing amendment is blocked by monthly quota');
const secondId=secondIds[quotaRace.findIndex(r=>r.ok)];check((await rpc('review_employee_leave_change',lead,{p_change_id:secondId,p_decision:'rejected',p_note:'Keep current date'})).ok,'second amendment can be rejected');
check((await rpc('admin_change_employee_leave',lead,{p_id:crypto.randomUUID(),p_request_id:quotaRaceBase,p_action:'cancel',p_new_work_date:null,p_note:'Release concurrency fixture'})).ok,'manager clears extra approved fixture without using employee allowance');

const third=await rpc('request_my_leave_change',worker,{...changeArgs,p_id:crypto.randomUUID(),p_request_id:change,p_new_work_date:f3});check(!third.ok&&String(third.data.message).includes('LEAVE_MONTHLY_AMEND_LIMIT'),'third approved amendment blocked across replacement chain');

const cancelId=crypto.randomUUID();check((await rpc('request_my_leave_change',worker,{p_id:cancelId,p_request_id:change,p_action:'cancel',p_new_work_date:null,p_new_portion:null,p_reason:null})).ok,'approved cancellation requested in app');
check(!(await rpc('review_employee_leave_change',lead,{p_change_id:cancelId,p_decision:'rejected',p_note:''})).ok,'manager rejection still requires reason');
check(!(await rpc('adjust_employee_leave',ops,{p_employee_uuid:employee,p_id:crypto.randomUUID(),p_delta:1,p_reason:''})).ok,'administrator balance adjustment still requires reason');
const rejected=await rpc('review_employee_leave_change',lead,{p_change_id:cancelId,p_decision:'rejected',p_note:'Keep scheduled leave'});check(rejected.ok,'manager can reject change');equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f2}')`)).leave_portion,'first_half','rejection retains original half leave');
const cancelAgain=crypto.randomUUID();check((await rpc('request_my_leave_change',worker,{p_id:cancelAgain,p_request_id:change,p_action:'cancel',p_new_work_date:null,p_new_portion:null})).ok,'cancellation accepts omitted reason via RPC default');
check((await rpc('request_my_leave_change',worker,{p_id:cancelAgain,p_request_id:change,p_action:'cancel',p_new_work_date:null,p_new_portion:null,p_reason:null})).ok,'null reason retry is idempotent with omitted reason');
check((await rpc('review_employee_leave_change',ops,{p_change_id:cancelAgain,p_decision:'approved',p_note:'Approved cancellation'})).ok,'operations manager approves cancellation');
check((await rpc('review_employee_leave_change',ops,{p_change_id:cancelAgain,p_decision:'approved',p_note:'Repeated cancellation'})).ok,'cancellation review retry idempotent');
equal((await rpc('get_my_leave_context',worker)).data.remaining,remainingBefore+1,'approved cancellation restores final half exactly once');
check(!JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f2}')`)).leave_request_id,'cancelled leave no longer appears on attendance');
equal(payrollDay(f2).label,'예정 근무','cancellation restores the work day in payroll');
const cancelledRoster=await rpc('get_attendance_admin_today',ops,{p_work_date:f2});const cancelledMonth=monthly.buildMonth({month:f2.slice(0,7),daily:{[f2]:cancelledRoster.data},ledger:{rows:[]},employees:cancelledRoster.data.rows,queriedAt:today+'T00:00:00+09:00'});equal(cancelledMonth.rows.find(r=>r.employee_uuid===employee).cells[Number(f2.slice(8))-1].label,'근무 예정','manager approved cancellation removes leave in actual monthly renderer');
// A fresh application never resets the employee's monthly usage.
const rejectionBase=crypto.randomUUID();await rpc('submit_my_leave_request',worker,{p_id:rejectionBase,p_days:[{date:f3,portion:'full'}]});await rpc('review_employee_leave',ops,{p_request_id:rejectionBase,p_decision:'approved',p_note:'Quota fixture approved'});
const limited=await rpc('request_my_leave_change',worker,{...changeArgs,p_id:crypto.randomUUID(),p_request_id:rejectionBase,p_new_work_date:f4});check(!limited.ok&&String(limited.data.message).includes('LEAVE_MONTHLY_AMEND_LIMIT'),'new application preserves monthly amendment usage');
const cancelLimited=await rpc('request_my_leave_change',worker,{p_id:crypto.randomUUID(),p_request_id:rejectionBase,p_action:'cancel',p_new_work_date:null,p_new_portion:null});check(!cancelLimited.ok&&String(cancelLimited.data.message).includes('LEAVE_MONTHLY_CANCEL_LIMIT'),'third cancellation blocked even after cancelling and reapplying');
const limits=(await rpc('get_my_leave_context',worker)).data.self_service_limits;equal(limits.amend_used,2,'two accepted amendments counted including rejection');equal(limits.cancel_used,2,'two cancellation requests counted separately');
const nextMonth=JSON.parse(db(`select public.private_employee_leave_change_usage('${employee}',((date_trunc('month',now() at time zone 'Asia/Seoul')+interval '1 month') at time zone 'Asia/Seoul'))`));equal(nextMonth.amend_remaining,2,'KST next month resets amendment allowance');equal(nextMonth.cancel_remaining,2,'KST next month resets cancellation allowance');
check(!(await rpc('admin_change_employee_leave',worker,{p_id:crypto.randomUUID(),p_request_id:rejectionBase,p_action:'amend',p_new_work_date:f4,p_note:'Forbidden employee override'})).ok,'employee cannot invoke manager override');
db(`update public.employees set position_id='${leadPosition}' where id='${employee}'`);
const protectedDirect=await rpc('admin_change_employee_leave',lead,{p_id:crypto.randomUUID(),p_request_id:rejectionBase,p_action:'amend',p_new_work_date:f4,p_note:'Forbidden peer override'});check(!protectedDirect.ok&&String(protectedDirect.data.message).includes('PROTECTED_EMPLOYEE_REVIEW_REQUIRED'),'direct manager action preserves protected position boundary');
equal(db(`select status from public.employee_leave_requests where id='${rejectionBase}'`),'approved','failed protected override preserves original approval');
db(`update public.employees set position_id='${pos}' where id='${employee}'`);
check(!(await rpc('admin_change_employee_leave',lead,{p_id:crypto.randomUUID(),p_request_id:rejectionBase,p_action:'amend',p_new_work_date:add(2),p_note:'Invalid early date'})).ok,'manager date change retains three day cutoff');
const managerChange=crypto.randomUUID(),managerArgs={p_id:managerChange,p_request_id:rejectionBase,p_action:'amend',p_new_work_date:f4,p_note:'Verified manager exception'};
check((await rpc('admin_change_employee_leave',lead,managerArgs)).ok,'lead directly changes subordinate date after monthly quota exhausted');
check((await rpc('admin_change_employee_leave',lead,managerArgs)).ok,'manager date change retry is idempotent');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f3}')`)).status,'work','manager change restores old attendance');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${f4}')`)).leave_portion,'full','manager change marks new attendance');
check((await rpc('admin_change_employee_leave',ops,{p_id:crypto.randomUUID(),p_request_id:managerChange,p_action:'cancel',p_new_work_date:null,p_note:'Manager cancellation'})).ok,'manager directly cancels after employee cancellation allowance exhausted');
equal((await rpc('get_my_leave_context',worker)).data.self_service_limits.cancel_used,2,'manager cancellation does not consume employee allowance');equal((await rpc('get_my_leave_context',worker)).data.self_service_limits.amend_used,2,'manager amendment does not consume employee allowance');
// Pending edits and cancellations remain unlimited even after both approved limits are exhausted.
let freelyPending=crypto.randomUUID();await rpc('submit_my_leave_request',worker,{p_id:freelyPending,p_days:[{date:f3,portion:'full'}]});
for(const date of [f4,f3,f4]){const id=crypto.randomUUID();check((await rpc('edit_my_pending_leave',worker,{p_request_id:freelyPending,p_id:id,p_work_date:date,p_portion:'full'})).ok,'pending edit bypasses approved monthly quota');freelyPending=id;}
check((await rpc('cancel_my_leave_request',worker,{p_request_id:freelyPending})).ok,'pending cancellation bypasses approved monthly quota');
for(let i=0;i<3;i++){const id=crypto.randomUUID();check((await rpc('submit_my_leave_request',worker,{p_id:id,p_days:[{date:f3,portion:'full'}]})).ok,'fresh pending application allowed');check((await rpc('cancel_my_leave_request',worker,{p_request_id:id})).ok,'pending cancellation remains unlimited');}
check(!(await rpc('edit_my_pending_leave',worker,{p_request_id:rejectionBase,p_id:crypto.randomUUID(),p_work_date:f4,p_portion:'full'})).ok,'pending-edit endpoint cannot bypass approved limit');
check(!(await rpc('request_my_leave_change',worker,{...changeArgs,p_id:crypto.randomUUID(),p_request_id:pendingId,p_new_work_date:add(2)})).ok,'inactive original cannot bypass replacement validation');
const rawChanges=await fetchApi('/rest/v1/employee_leave_change_requests?select=*',{token:worker.token});check(!rawChanges.ok||rawChanges.data.length===0,'raw changes not enumerable');
// Restore shared calendar fixture dates so later suites remain independent.
db(`delete from public.attendance_calendar_overrides where work_date in (${calendarDays});`);
for(const row of JSON.parse(oldOverrides))db(`insert into public.attendance_calendar_overrides(work_date,is_workday,reason,updated_by,updated_at) values('${row.work_date}',${row.is_workday},'Restored fixture',${row.updated_by?"'"+row.updated_by+"'":'null'},'${row.updated_at}');`);
// Approved work-hours capability must not expand leave baseline/adjustment permissions.
const leadHours=await rpc('save_employee_work_terms',lead,{p_employee_uuid:employee,p_values:{...terms,effective_from:add(90),reason:'Synthetic lead work-hours registration'}});
check(leadHours.ok,'promotion lead registers employee work hours');
const leadContext=await rpc('get_employee_leave_admin_context',lead,{p_employee_uuid:employee});
equal(leadContext.data.can_manage_work_terms,true,'lead receives work-hour authoring flag');
equal(leadContext.data.can_initialize,false,'lead cannot reinitialize an existing employee');
equal(leadContext.data.can_adjust,false,'lead cannot adjust an existing balance');
const leadInitial=await rpc('initialize_employee_leave',lead,{p_employee_uuid:employee,p_baseline_on:today,p_accrued:10,p_remaining:7,p_monthly_enabled:true,p_reason:'Synthetic forbidden baseline'});
check(!leadInitial.ok&&String(leadInitial.data.message).includes('LEAVE_ALREADY_INITIALIZED'),'lead cannot overwrite an initialized balance');
const leadAdjust=await rpc('adjust_employee_leave',lead,{p_employee_uuid:employee,p_id:crypto.randomUUID(),p_delta:1,p_reason:'Synthetic forbidden adjustment'});
check(!leadAdjust.ok&&String(leadAdjust.data.message).includes('FORBIDDEN'),'lead cannot directly adjust remaining leave');
const opsContext=await rpc('get_employee_leave_admin_context',ops,{p_employee_uuid:employee});
equal(opsContext.data.can_manage_work_terms,true,'operations manager keeps work-hour authoring');
equal(opsContext.data.can_initialize,true,'operations manager keeps leave-balance authoring');
const makeBaselineEmployee=()=>{const p=crypto.randomUUID(),e=crypto.randomUUID();db(`insert into public.people(id,full_name) values('${p}','Synthetic baseline test');insert into public.employees(id,employee_id,person_id,department_id,position_id,hired_on,attendance_required,updated_at) values('${e}','TJ-${crypto.randomInt(890001,990000)}','${p}','${dept}','${pos}','2020-01-01',false,'2020-01-01');`);return e;};
const zeroEmployee=makeBaselineEmployee();
const zeroArgs={p_employee_uuid:zeroEmployee,p_baseline_on:today,p_accrued:0,p_remaining:0,p_monthly_enabled:true,p_reason:'Synthetic initial zero'};
check((await rpc('initialize_employee_leave',lead,zeroArgs)).ok,'lead registers real zero as first baseline');
check(!(await rpc('initialize_employee_leave',lead,{...zeroArgs,p_accrued:20,p_remaining:20})).ok,'lead cannot reinitialize registered zero');
equal((await rpc('get_employee_leave_admin_context',lead,{p_employee_uuid:zeroEmployee})).data.employees.find(e=>e.id===zeroEmployee).balance.remaining,0,'blocked overwrite preserves zero');
const workerInitial=await rpc('initialize_employee_leave',worker,zeroArgs);check(!workerInitial.ok&&String(workerInitial.data.message).includes('FORBIDDEN'),'ordinary employee cannot initialize');
const raceEmployee=makeBaselineEmployee();const raceArgs={...zeroArgs,p_employee_uuid:raceEmployee,p_accrued:8,p_remaining:5};
const races=await Promise.all([rpc('initialize_employee_leave',lead,raceArgs),rpc('initialize_employee_leave',ops,{...raceArgs,p_accrued:9,p_remaining:6})]);
equal(races.filter(r=>r.ok).length,1,'concurrent first registrations have one winner');
const saved=JSON.parse(db(`select public.private_employee_leave_balance('${raceEmployee}')`));equal(saved.remaining,races[0].ok?5:6,'losing registration never overwrites winning baseline');
// Admin-only short-notice registration uses the same approval and attendance rules.
const urgentDay=add(2), urgentAmendDay=add(firstEligibleOffset+12);
const urgentDays=[today,urgentDay,urgentAmendDay].map(day=>`'${day}'`).join(',');
const priorUrgentOverrides=JSON.parse(db(`select coalesce(json_agg(c),'[]') from public.attendance_calendar_overrides c where work_date in (${urgentDays})`));
db(`insert into public.attendance_calendar_overrides(work_date,is_workday,reason)
 select d,true,'Synthetic urgent leave' from unnest(array[${urgentDays}]::date[]) d
 on conflict(work_date) do update set is_workday=true`);
const urgentId=crypto.randomUUID();
const urgentArgs={p_id:urgentId,p_employee_uuid:employee,p_work_date:urgentDay,p_note:'Synthetic short notice'};
const register=(actor,args=urgentArgs)=>rpc('admin_register_urgent_employee_leave',actor,args);
for(const actor of [worker,null])check(!(await register(actor)).ok,'only leave managers may register on behalf');
const firstSelfServiceDay=(await rpc('get_my_leave_context',worker)).data.earliest_date;
for(const day of [add(-1),firstSelfServiceDay]){
 const denied=await register(ops,{...urgentArgs,p_work_date:day});
 check(!denied.ok&&denied.data.message==='URGENT_LEAVE_DATE_REQUIRED','admin cannot register a past day or a day open to employee self-service');
}
const retiredUrgent=await register(ops,{...urgentArgs,p_employee_uuid:retiredEmployee});
check(!retiredUrgent.ok&&retiredUrgent.data.message==='EMPLOYEE_NOT_ACTIVE','departed employee denied');
const zeroUrgent=await register(ops,{...urgentArgs,p_employee_uuid:zeroEmployee});
check(!zeroUrgent.ok&&zeroUrgent.data.message==='NOT_SCHEDULED_WORKDAY','unscheduled employee denied');
check((await rpc('save_employee_work_terms',ops,{p_employee_uuid:zeroEmployee,p_values:terms})).ok,'zero balance employee schedule configured');
const noBalance=await register(ops,{...urgentArgs,p_employee_uuid:zeroEmployee});
check(!noBalance.ok&&noBalance.data.message==='INSUFFICIENT_LEAVE','zero balance prevents urgent leave');
db(`update public.employees set position_id='${leadPosition}' where id='${employee}'`);
const peer=await register(lead);
check(!peer.ok&&peer.data.message==='PROTECTED_EMPLOYEE_REVIEW_REQUIRED','lead cannot register leave for a peer');
db(`update public.employees set position_id='${pos}' where id='${employee}'`);
const beforeUrgent=(await rpc('get_my_leave_context',worker)).data.remaining;
check(beforeUrgent>=1,'urgent fixture has enough leave');
db(`insert into public.attendance_events(profile_id,work_date,event_type,status,event_at)
 values('${worker.id}','${today}','clock_in','recorded',('${today} 09:02+09')::timestamptz)`);
const clockConflict=await register(ops,{...urgentArgs,p_work_date:today});
check(!clockConflict.ok&&clockConflict.data.message==='ATTENDANCE_CONFLICT','same-day registration cannot replace an existing punch');
db(`delete from public.attendance_events where profile_id='${worker.id}' and work_date='${today}' and event_type='clock_in'`);
equal(db(`select count(*) from public.employee_leave_requests where id='${urgentId}'`),'0','failed approval leaves no partial request');
const urgentRetries=await Promise.all([register(lead),register(lead)]);
check(urgentRetries.every(r=>r.ok&&r.data.status==='approved'),'lead registers subordinate and identical concurrent retry succeeds');
equal((await rpc('get_my_leave_context',worker)).data.remaining,beforeUrgent-1,'urgent registration charges exactly once');
equal(JSON.parse(db(`select public.private_attendance_effective_status('${employee}','${urgentDay}')`)).status,'paid_leave','urgent registration updates paid attendance');
const duplicate=await register(ops,{...urgentArgs,p_id:crypto.randomUUID()});
check(!duplicate.ok&&duplicate.data.message==='LEAVE_SCHEDULE_CONFLICT','another ID cannot duplicate approved leave');
check(!(await register(lead,{...urgentArgs,p_note:'Changed request'})).ok,'same ID cannot change registration details');
const urgentMove=crypto.randomUUID();
check((await rpc('admin_change_employee_leave',lead,{p_id:urgentMove,p_request_id:urgentId,p_action:'amend',p_new_work_date:urgentAmendDay,p_note:'Move registered leave'})).ok,'registering lead can later amend subordinate leave');
equal(db(`select admin_registration_note from public.employee_leave_requests where id='${urgentMove}'`),urgentArgs.p_note,'replacement preserves original registration reason');
equal((await rpc('get_my_leave_context',worker)).data.remaining,beforeUrgent-1,'amendment retains one day charged');
const sameDay=await register(ops,{...urgentArgs,p_id:crypto.randomUUID(),p_work_date:today});
check(sameDay.ok,'operations manager can register today after punch conflict is resolved');
db(`delete from public.attendance_calendar_overrides where work_date in (${urgentDays})`);
for(const row of priorUrgentOverrides)db(`insert into public.attendance_calendar_overrides(work_date,is_workday,reason,updated_by,updated_at) values('${row.work_date}',${row.is_workday},'Restored fixture',${row.updated_by?"'"+row.updated_by+"'":'null'},'${row.updated_at}')`);
// Use a separate zero baseline so a January reset cannot erase the worker's
// concurrency fixture. No prior-month schedule or attendance was confirmed.
db(`update public.employee_leave_accounts set baseline_on=(date_trunc('month','${today}'::date)-interval '1 month')::date where employee_uuid='${zeroEmployee}'`);
for(let i=0;i<2;i++){
 const result=await rpc('get_employee_leave_admin_context',ops,{p_employee_uuid:zeroEmployee});
 check(result.ok,'authorized read reconciles due month');
 const balance=result.data.employees.find(e=>e.id===zeroEmployee).balance;
 const legacy=today<'2027-01-01';
 equal(balance.remaining,legacy?1:0,'unverified month cannot grant leave after cutover');
 equal(balance.monthly_hold_count,legacy?0:1,'unverified month remains visible');
}
equal(db(`select count(*) from public.employee_leave_ledger where employee_uuid='${zeroEmployee}'`),'1','retry cannot duplicate monthly decision');
} finally {
 useDecemberFixture(false);
}
console.log(`LEAVE_AUTH_INTEGRATION_PASS ${assertions} assertions`);
