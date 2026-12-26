import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {directorReviewTasks,priorityTasks} from '../app/assets/team-desk.mjs';
{
 const today='2027-01-01',late='2026-12-31';
 const issue=(id,at,due=today)=>({id,stage:'issue',due,last_event:{at}});
 const tasks=[
  issue('morning','2027-01-01T02:59:59.999Z'),
  issue('noon','2027-01-01T03:00:00Z'),
  issue('late issue','2027-01-01T14:59:59Z',late),
  issue('tomorrow','2027-01-01T15:00:00Z'),
  issue('yesterday','2026-12-31T08:00:00Z',late),
  {id:'pending',stage:'decision',due:null},
  {id:'late decision',stage:'decision',due:late},
  {id:'due today',stage:'doing',due:today},
  {id:'no deadline',stage:'doing',due:null},
  ...['doing','new','review','closed','idea','declined'].map(stage=>({id:stage,stage,due:late}))
 ];
 const ids=seat=>directorReviewTasks({seat,tasks,today}).map(t=>t.id);
 assert.deepEqual(ids('director'),['noon','late issue','yesterday','pending','late decision','doing','new','review']);
 for(const seat of ['shipping','office','field'])assert.deepEqual(ids(seat),[]);
}
{
 const tasks=['new','doing','decision','issue','review','idea','closed','declined']
  .map(stage=>({id:stage,stage,due:'2027-01-11'}));
 tasks.push({id:'none',stage:'doing',due:null},{id:'late',stage:'doing',due:'2027-01-08'});
 const ids=(today,seat='director',pin='')=>priorityTasks({today,seat,tasks},id=>id===pin).map(t=>t.id);
 const urgent=['decision','issue','review','none','late'];
 assert.deepEqual(ids('2027-01-09'),urgent);
 assert.deepEqual(ids('2027-01-09','director','doing'),['doing',...urgent]);
 assert.deepEqual(ids('2027-01-09','director','closed'),urgent);
 assert.deepEqual(ids('2027-01-09','shipping'),['new','doing',...urgent]);
 for(const day of ['10','11','12'])assert.deepEqual(ids('2027-01-'+day),['new','doing',...urgent]);
 assert.equal(tasks.length,10);
}
const db=new PGlite();
const [director,field,office,successor,staff,person,shipping]=Array.from({length:7},()=>randomUUID());
await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
 create table profiles(id uuid primary key,display_name text,role_code text,active boolean default true,account_status text default 'active');
 create table people(id uuid primary key,full_name text);
 create table positions(id uuid,code text);
 create table employees(person_id uuid,position_id uuid,archived_at timestamp,employment_status text,hired_on date);
 create table account_person_links(profile_id uuid,person_id uuid,revoked_at timestamp);
 create table role_simulation_modes(profile_id uuid,expires_at timestamptz);
 create table payroll_holidays(holiday_date date primary key);
 create function current_profile_is_active() returns boolean language sql as $$select active from public.profiles where id=auth.uid()$$;
 create function private_actual_role_codes() returns text[] language sql as $$select array[role_code] from public.profiles where id=auth.uid()$$;
 create function private_effective_role_codes() returns text[] language sql as $$select public.private_actual_role_codes()$$;
 insert into profiles(id,display_name,role_code) values
 ('${director}','D','operations_manager'),('${field}','F','department_lead'),('${office}','O','promotion_lead'),
 ('${shipping}','L','logistics_lead'),('${successor}','S','department_lead'),('${staff}','X','operations_manager');
 insert into account_person_links select id,id,null from profiles;
 insert into employees select id,null,null,'active','2020-01-01' from profiles;
 insert into people values ('${person}','가상 직원');
 insert into employees values ('${person}',null,null,'active',current_date);
`);
await db.exec(readFileSync('supabase/migrations/20261215040000_team_desk.sql','utf8'));
// A malformed legacy reminder date must not strand an existing open interview.
await db.exec(`insert into team_desk.interviews(person,author,held,original) values
 ('${person}','${field}','2025-01-01','{"action":"있음","follow":"2026-02-31"}'),
 ('${person}','${field}','2025-01-02','{"action":"없음"}')`);
await db.exec(readFileSync('supabase/migrations/20261215115705_team_field_followups.sql','utf8'));
assert.deepEqual((await db.query(`select due=(now() at time zone 'Asia/Seoul')::date as today,owner from team_desk.followups`)).rows,
 [{today:true,owner:'director'}]);
await db.exec('delete from team_desk.followups;delete from team_desk.interviews');
await db.exec(`update team_desk.seats set account=(case seat when 'director' then '${director}' when 'office' then '${office}' when 'shipping' then '${shipping}' when 'field' then '${field}' end)::uuid`);
async function login(id){await db.exec(`reset role;set test.actor='${id}';set role authenticated`)}
await db.exec(readFileSync('supabase/migrations/20261215130000_team_purchase_desk.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261215134500_team_task_updates.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261216114000_team_photo_report.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261216161627_team_photo_retention.sql','utf8'));
const updatesCall=async(op,data={})=>(await db.query('select public.task_updates_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const buyCall=async(op,data={})=>(await db.query('select public.purchase_desk_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const officeCall=async(op,data={})=>(await db.query('select public.office_check_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const call=async(op,data={})=>(await db.query('select public.team_desk_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const fieldCall=async(op,data={})=>(await db.query('select public.field_desk_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const task={id:randomUUID(),title:'작업',goal:'교부 확인',due:'2026-12-15',seat:'field',requires_review:true};
const original={id:randomUUID(),person,held:'2025-01-01T14:00',kind:'정기',place:'회의실',shift:'오전반',body:'sample',work:'sample',wish:'sample',bodyState:'좋음',wishState:'보통',workState:'보통',action:'없음'};
await db.exec(readFileSync('supabase/migrations/20261215155000_team_grievance_summary.sql','utf8'));
await db.exec(readFileSync('supabase/migrations/20261216030000_team_instruction_edit.sql','utf8'));
const edit=async data=>(await db.query('select public.edit_team_instruction_v1($1) as val',[JSON.stringify(data)])).rows[0].val;
await (await import('./helpers/team-push.mjs')).checkTeamPush({db,login,call,buyCall,edit,task,director,field,office,shipping});
async function grievanceSummary(){
 return (await db.query('select public.team_grievance_summary_v1() as val')).rows[0].val;
}
{
 await db.exec('set role anon');
 await assert.rejects(grievanceSummary(),{code:'42501'});
 for(const user of [staff,field,office,shipping]){
  await login(user);
  await assert.rejects(grievanceSummary(),{code:'42501'});
 }
 await db.exec(`reset role;insert into role_simulation_modes values ('${director}',now()+interval '1 hour')`);
 await login(director);
 await assert.rejects(grievanceSummary(),{code:'42501'});
 await db.exec(`reset role;delete from role_simulation_modes;update employees set employment_status='departed' where person_id='${director}'`);
 await login(director);
 await assert.rejects(grievanceSummary(),{code:'42501'});
 await db.exec(`reset role;update employees set employment_status='active' where person_id='${director}'`);
 await db.exec('begin');
 await login(director);
 assert.deepEqual(await grievanceSummary(),{total:0,resolved:0});
 const issue={...original,kind:'고충',action:'있음',result:'private sample'};
 await login(field);
 await call('submit',{...issue,id:randomUUID(),action:'없음'});
 await call('submit',{...issue,id:randomUUID(),kind:'정기'});
 await call('submit',{...issue,id:randomUUID(),resolved:'yes'});
 await call('submit',{...issue,id:randomUUID()});
 const id=randomUUID();
 await call('submit',{...issue,id,resolved:'no'});
 await login(director);
 assert.deepEqual(await grievanceSummary(),{total:3,resolved:1});
 await fieldCall('resolve',{id,revision:1,result:'private follow-up'});
 assert.deepEqual(await grievanceSummary(),{total:3,resolved:2});
 await db.exec('rollback');
}
await login(director);
const workday=(await call('board')).today;
const bulletin={...task,id:randomUUID(),due:workday,title:'비공개 업무명',bulletin:'오늘 1층 작업 공간 정리'};
await call('create',bulletin);
await login(office);
assert.deepEqual(await call('briefing',{date:workday}),[bulletin.bulletin]);
await assert.rejects(call('briefing',{date:'2020-01-01'}));
await login(field);
await assert.rejects(call('briefing',{date:workday}));
await assert.rejects(call('create',{...bulletin,id:randomUUID()}));
await db.exec("reset role;update employees set employment_status='departed' where person_id='"+field+"'");
await login(field);assert.equal(await call('board'),null);
await login(director);assert.deepEqual((await call('board')).unstaffed,['field']);
await assert.rejects(call('create',task),/UNSTAFFED/);
await db.exec("reset role;update team_desk.seats set account=null,pending_label='future' where seat='field'");
await login(field);assert.equal(await call('board'),null);
await db.exec("reset role;update team_desk.seats set account='"+field+"',pending_label=null where seat='field'");
await db.exec("reset role;update employees set employment_status='active';delete from team_desk.tasks");
{
 const id=randomUUID(),change={id,revision:1,title:'결과 확인',goal:'선정 여부와 발표일 보고'};
 await login(director);
 await call('create',{...task,id});
 await login(field);
 await assert.rejects(edit(change),{code:'42501'});
 await login(director);
 await assert.rejects(edit({...change,goal:'  '}),/INVALID/);
 await assert.rejects(edit({...change,seat:'office'}),/INVALID/);
 await assert.rejects(edit({...change,title:'[공단] 변경'}),/CHECKLIST_TYPE/);
 assert.equal(await edit(change),true);
 await assert.rejects(edit(change),/STALE/);
 await login(field);
 const updated=(await call('board')).tasks.find(t=>t.id===id);
 assert.equal(updated.goal,change.goal);
 assert.equal(updated.title,change.title);
 await call('move',{id,revision:2,stage:'doing',note:'인수'});
 await login(director);
 const before=(await call('board')).tasks.find(t=>t.id===id);
 await edit({...change,revision:3,goal:'발표일 보고'});
 assert.deepEqual((await call('board')).tasks.find(t=>t.id===id),{...before,revision:4,goal:'발표일 보고'});
 await login(field);
 await call('move',{id,revision:4,stage:'review',note:'보고'});
 await login(director);
 await assert.rejects(edit({...change,revision:5}),/STALE/);
 await assert.rejects(db.query('select * from team_desk.instruction_edits'));
 await db.exec('reset role');
 assert.equal((await db.query('select previous_goal from team_desk.instruction_edits order by revision')).rows[0].previous_goal,task.goal);
 await db.exec('delete from team_desk.instruction_edits;delete from team_desk.tasks');
}
await login(director);
await call('create',task);
assert.equal((await call('board')).tasks[0].requires_review,true);
await assert.rejects(call('create',{...task,id:randomUUID(),requires_review:'false'}),/INVALID/);
await assert.rejects(call('create',task));
await login(field);
await call('submit',original);
await assert.rejects(call('submit',original));
await assert.rejects(call('read',original));
await assert.rejects(db.query('select * from team_desk.interviews'));
const move=(revision,stage)=>call('move',{id:task.id,revision,stage,note:'done'});
await move(1,'doing');
await assert.rejects(move(1,'review'));
await login(office);
assert.deepEqual((await call('board')).tasks,[]);
await assert.rejects(move(2,'review'));
await assert.rejects(call('index'));
await assert.rejects(call('read',original));
await login(staff);
await assert.rejects(call('read',original));
await db.exec(`reset role;update team_desk.seats set account='${successor}' where seat='field'`);
await login(field);
assert.equal(await call('board'),null);
await assert.rejects(call('submit',{...original,id:randomUUID()}));
await login(successor);
await move(2,'decision');
await login(director);
await move(3,'doing');
await login(successor);
await assert.rejects(call('move',{id:task.id,revision:4,stage:'closed',requires_review:false,note:'skip review'}),/INVALID_MOVE/);
await move(4,'review');
await assert.rejects(move(5,'closed'));
assert.deepEqual(await call('journal',{date:(await call('board')).today}),['작업']);
await login(director);
await move(5,'doing');
await login(successor);
await call('move',{id:task.id,revision:6,stage:'review',note:'수정본 제출'});
assert.deepEqual(await call('draft',{date:workday}),[{title:'작업',stage:'review',note:'수정본 제출'}]);
await login(director);
const readTask=async id=>(await call('board')).tasks.find(row=>row.id===id);
const journal=async()=>call('journal',{date:(await call('board')).today});
const confirm=revision=>call('move',{id:task.id,revision,stage:'closed'});
const undo=revision=>call('move',{id:task.id,revision,stage:'review'});
assert.equal((await readTask(task.id)).result_note,'수정본 제출');
await confirm(7);
assert.deepEqual(await call('draft',{date:workday}),[]);
assert.equal((await readTask(task.id)).result_note,'수정본 제출');
await assert.rejects(confirm(7),/STALE/);
await login(successor);
await assert.rejects(undo(8),/INVALID_MOVE/);
// Reassign the director seat without carrying over the previous director's undo.
async function replaceDirector(account){
 await db.exec(`reset role;update team_desk.seats set account='${account}' where seat='director'`);
 await login(account);
}
await replaceDirector(staff);
await assert.rejects(undo(8),/INVALID_MOVE/);
await replaceDirector(director);
await undo(8);
assert.equal((await readTask(task.id)).stage,'review');
assert.equal((await readTask(task.id)).result_note,'수정본 제출');
assert.deepEqual(await journal(),[]);
await assert.rejects(undo(8),/STALE/);
await confirm(9);
await db.exec(`reset role;update team_desk.tasks set history=jsonb_set(history,'{-1,at}',to_jsonb(now()-interval '11 seconds')) where id='${task.id}'`);
await login(director);
await assert.rejects(undo(10),/INVALID_MOVE/);
assert.equal((await readTask(task.id)).stage,'closed');

// A purchase decision releases the assignee to complete once. An exception requires another decision.
const purchase={id:randomUUID(),title:'포장재 구매',goal:'입고 확인',seat:'shipping',due:(await call('board')).today};
const advance=(revision,stage,note)=>call('move',{id:purchase.id,revision,stage,note});
await call('create',purchase);
await login(shipping);
assert.equal((await readTask(purchase.id)).requires_review,false);
await advance(1,'doing','재고 확인');
await advance(2,'decision','구매 승인 요청');
await assert.rejects(advance(3,'doing','자가 승인'),/INVALID_MOVE/);
await login(director);
await advance(3,'doing','구매 진행');
await login(shipping);
await assert.rejects(advance(4,'issue','  '),/INVALID_MOVE/);
await advance(4,'issue','한도 초과');
await assert.rejects(advance(5,'closed','승인 없이 완료'),/INVALID_MOVE/);
await login(director);
assert.equal((await readTask(purchase.id)).stage,'issue');
await assert.rejects(advance(5,'doing',''),/INVALID_MOVE/);
await advance(5,'doing','수량 축소');
await login(shipping);
await assert.rejects(advance(6,'closed',' \n '),/INVALID_MOVE/);
await assert.rejects(advance(6,'review','잘못된 종결 방식'),/INVALID_MOVE/);
await advance(6,'closed','입고 완료');
await assert.rejects(advance(6,'closed','입고 완료'),/STALE/);
assert.ok((await journal()).includes(purchase.title));
await login(director);
const done=await readTask(purchase.id);
assert.equal(done.stage,'closed');
assert.equal(done.result_note,'입고 완료');
assert.ok(!done.events.some(e=>e.stage==='review'));
assert.ok(!(await journal()).includes(purchase.title));
await assert.rejects(advance(7,'review'),/INVALID_MOVE/);
assert.deepEqual((await call('read',original)).original,original);
assert.ok((await call('confirm',original)).checked);
await db.exec(`reset role;insert into role_simulation_modes values ('${director}',now()+interval '1 hour')`);
await login(director);
await assert.rejects(call('read',original));
await db.exec(`reset role;update profiles set active=false where id='${successor}'`);
await login(successor);
assert.equal(await call('board'),null);
await db.exec("reset role;delete from role_simulation_modes;update profiles set active=true");
if(process.env.TEAM_DESK_BROWSER==="1")await browserPass();
await testIdeas();
const realNow=Date.now;
try{await testSchedules()}finally{Date.now=realNow}
await testFieldSupport();
await testPurchases();

async function testPurchases(){
 await login(shipping);
 const today=(await call('board')).today,id=randomUUID();
 const order={id,item:'시험 상자',vendor:'시험 공급처',stock:'35개',qty:'100개',amount:50000,due:today,note:'stock-order'};
 const list=()=>buyCall('list');
 async function checkSummary(){
  const rows=await list();
  assert.deepEqual(await buyCall('summary'),{
   pending:rows.filter(r=>r.stage==='pending').length,
   approved:rows.filter(r=>r.stage==='approved').length,
   held:rows.filter(r=>r.card==='held').length
  });
 }
 const get=async(key=id)=>(await list()).find(p=>p.id===key);
 const change=(op,revision,values={})=>buyCall(op,{id,revision,...values});
 const payment={actual:49000,paid_on:today,receipt:'paper-test-A',received:true,stocked:true,note:'입고 완료'};
 await assert.rejects(db.query('select * from team_desk.purchases'),{code:'42501'});
 for(const override of [{seat:'office'},{stage:'approved'},{approved:50000},{qty:' '},{vendor:' '},
  {note:'0'.repeat(16)},{amount:0},{amount:1.5},{amount:1000000000},{amount:'10e3'},{amount:null}])
  await assert.rejects(buyCall('request',{...order,...override}));
 await buyCall('request',order);
 await assert.rejects(updatesCall('approvals'),{code:'42501'});
 assert.equal((await updatesCall('inbox')).purchases,0);
 await login(director);
 const home=await updatesCall('inbox');
 assert.equal(home.purchases,1);
 assert.ok(Number.isInteger(home.action));
 assert.doesNotMatch(JSON.stringify(home),/stock-order|시험 상자/);
 const pending=await updatesCall('approvals');
 assert.equal(pending[0].id,id);
 assert.ok(!('events' in pending[0])&&!('receipt' in pending[0]));
 await login(staff);assert.equal(await updatesCall('inbox'),null);
 await login(shipping);
 await assert.rejects(buyCall('request',order));
 assert.equal((await get()).seat,'shipping');
 assert.equal((await get()).stage,'pending');
 await checkSummary();
 await assert.rejects(change('approve',1));
 await assert.rejects(change('finish',1,payment));
 await assert.rejects(change('card',1,{card:'held'}));
 // Even a change of director cannot turn a request into a self-approval.
 await db.exec(`reset role;update team_desk.seats set account=null where seat='shipping';update profiles set role_code='operations_manager' where id='${shipping}'`);
 await replaceDirector(shipping);
 await assert.rejects(change('approve',1),{code:'42501'});
 await replaceDirector(director);
 await db.exec(`reset role;update profiles set role_code='logistics_lead' where id='${shipping}';update team_desk.seats set account='${shipping}' where seat='shipping'`);
 await login(office);
 assert.equal(await get(),undefined);
 await checkSummary();
 await assert.rejects(change('cancel',1,{note:'잘못된 팀'}));
 await login(director);
 await assert.rejects(buyCall('request',{...order,id:randomUUID()}));
 await assert.rejects(change('decline',1,{note:' '}));
 await change('approve',1,{note:'승인'});
 const afterApproval=await updatesCall('inbox');
 assert.equal(afterApproval.purchases,0);
 assert.equal(afterApproval.action,home.action-1,'Approval must remove one action from the director home total');
 await assert.rejects(change('approve',1),/STALE/);
 assert.equal((await get()).approved,order.amount);
 assert.equal((await get()).approved_on,today);
 await assert.rejects(change('finish',2,payment));
 await login(office);
 await assert.rejects(change('finish',2,payment));
 await assert.rejects(change('card',2,{card:'held'}));
 await login(shipping);
 for(const override of [{actual:0},{actual:'1.5'},{stocked:false},{received:'true'},{receipt:' '},
  {paid_on:'2001-01-01'},{paid_on:'2099-01-01'},{receipt:'https://example.invalid/test'},{receipt:'0'.repeat(16)}])
  await assert.rejects(change('finish',2,{...payment,...override}));
 // Crossing the approved limit must not change the order or count any payment.
 await assert.rejects(change('finish',2,{...payment,actual:50001}),/OVER_LIMIT/);
 assert.equal((await get()).actual,null);
 assert.equal((await get()).revision,2);
 const revised={...order,amount:55000,vendor:'대체 공급처',note:'납기 변경'};
 await assert.rejects(change('revise',2,{...revised,note:''}));
 await change('revise',2,revised);
 assert.equal((await get()).stage,'pending');
 await assert.rejects(change('finish',3,payment));
 await login(director);
 await assert.rejects(change('approve',2),/STALE/);
 await change('approve',3);
 await change('card',4,{card:'held'});
 await checkSummary();
 await login(shipping);
 const paid={...payment,actual:revised.amount};
 await change('finish',5,paid);
 await checkSummary();
 await assert.rejects(change('finish',5,paid),/STALE/);
 await change('card',6,{card:'returned'});
 await checkSummary();
 await login(director);
 const closed=await get();
 assert.equal(closed.stage,'closed');
 assert.equal(closed.actual,revised.amount);
 assert.equal(closed.receipt,paid.receipt);
 assert.equal(closed.paid_on,today);
 assert.equal(closed.card,'returned');
 assert.deepEqual(closed.events.filter(e=>e.op==='approve').map(e=>[e.amount,e.vendor]),
  [[order.amount,order.vendor],[revised.amount,revised.vendor]]);
 assert.doesNotMatch(JSON.stringify(closed),new RegExp(director+'|'+shipping));
 await assert.rejects(change('approve',closed.revision));
 await db.exec('reset role');
 const audit=await db.query('select action,actor from team_desk.access_log where item=$1 and action=$2',[id,'purchase_finish']);
 assert.deepEqual(audit.rows,[{action:'purchase_finish',actor:shipping}]);
 // A repeat starts without previous payment or approval. A cancelled request can still return a card.
 await login(office);
 const repeat={...order,id:randomUUID()};
 await buyCall('request',repeat);
 assert.equal((await get(repeat.id)).stage,'pending');
 assert.equal((await get(repeat.id)).actual,null);
 await login(director);
 await buyCall('decline',{id:repeat.id,revision:1,note:'보류'});
 assert.equal((await get(repeat.id)).stage,'declined');
 // A normal purchase needs only one decision and no confirmation from the director.
 const normal=randomUUID();
 await login(shipping);
 await buyCall('request',{...order,id:normal});
 await login(director);
 await buyCall('approve',{id:normal,revision:1});
 await login(shipping);
 await buyCall('finish',{id:normal,revision:2,...payment});
 const result=await get(normal);
 assert.equal(result.stage,'closed');
 assert.deepEqual(result.events.map(e=>e.op),['request','approve','finish']);
 await login(field);
 const other=randomUUID();
 await buyCall('request',{...order,id:other});
 await login(director);
 await buyCall('approve',{id:other,revision:1});
 await login(field);
 await buyCall('card',{id:other,revision:2,card:'held'});
 await buyCall('cancel',{id:other,revision:3,note:'재고 확보'});
 await buyCall('card',{id:other,revision:4,card:'returned'});
 assert.equal((await get(other)).stage,'declined');
 for(const actor of [shipping,office,director]){
  await login(actor);
  const publicData=[await call('board'),await call('draft',{date:today}),await call('journal',{date:today})];
  if(actor!==shipping)publicData.push(await call('briefing',{date:today}));
  assert.doesNotMatch(JSON.stringify(publicData),/paper-test-A|stock-order/);
 }
 await login(staff);await assert.rejects(list());
 await db.exec('reset role;set role anon');await assert.rejects(list(),{code:'42501'});
 await db.exec(`reset role;insert into role_simulation_modes values ('${director}',now()+interval '1 hour')`);
 await login(director);await assert.rejects(list());
 await db.exec(`reset role;delete from role_simulation_modes;update employees set employment_status='departed' where person_id='${shipping}'`);
 await login(shipping);await assert.rejects(list());
 await db.exec(`reset role;update employees set employment_status='active' where person_id='${shipping}'`);
}

await testOffice();
await testTaskUpdates();
async function testTaskUpdates(){
 const invoke=async(op,data)=>(await db.query('select public.task_updates_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
 const taskId=randomUUID(),otherId=randomUUID(),entry=randomUUID();
 // Synthetic 3 x 3 JPEG, no personal metadata.
 const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCjgA04/9k=';
 await testPhotoReports(jpeg);
 await testRetention(jpeg);
 const data={id:taskId,post:entry,revision:1,note:'  synthetic update  ',jpeg};
 const photo=()=>invoke('photo',{id:taskId,post:entry});
 const list=()=>invoke('list',{id:taskId});
 await login(director);
 const date=(await call('board')).today;
 for(const id of [taskId,otherId])await call('create',{id,seat:'office',title:'물품 정리',goal:'품목 확인',due:date,requires_review:true});
 await login(office);
 await assert.rejects(db.query('select * from team_desk.task_updates'),{code:'42501'});
 await assert.rejects(db.query('select team_desk.result_photo($1)',[jpeg]),{code:'42501'});
 for(const patch of [{actor:director},{seat:'director'},{note:'  \n '},{note:'가'.repeat(601)},{jpeg:null},{note:12},{post:null}])
  await assert.rejects(invoke('post',{...data,...patch}),/INVALID/);
 const oversized=Buffer.from(jpeg,'base64');
 const frame=oversized.indexOf(Buffer.from('ffc0','hex'));assert.ok(frame>0);
 oversized.writeUInt16BE(4097,frame+5);
 const metadata=Buffer.from(jpeg,'base64');metadata[3]=0xe1;
 for(const bad of ['https://example.invalid','data:image/jpeg;base64,'+jpeg,jpeg.slice(0,-4),'ABCD',metadata.toString('base64'),
   oversized.toString('base64'),Buffer.alloc(650001).toString('base64')])
  await assert.rejects(invoke('post',{...data,jpeg:bad}),/INVALID_PHOTO/);
 assert.deepEqual(await list(),[]);
 await invoke('post',data);
 assert.equal(await invoke('post',data),true);
 await assert.rejects(invoke('post',{...data,note:'edited'}),/STALE/);
 const stored=await list();
 assert.equal(stored.length,1);
 assert.deepEqual(stored[0],{id:entry,seat:'office',at:stored[0].at,note:'synthetic update',photo:true});
 await login(director);
 assert.equal(await photo(),jpeg);
 await assert.rejects(invoke('photo',{id:otherId,post:entry}),/NOT_FOUND/);
 await assert.rejects(invoke('post',data),/STALE/);
 const job=(await call('board')).tasks.find(t=>t.id===taskId);
 assert.equal(job.revision,1);
 assert.doesNotMatch(JSON.stringify([job,await call('draft',{date}),await call('briefing',{date})]),/synthetic update|SkZJRg/);
 await login(shipping);
 for(const action of [list,photo,()=>invoke('post',data)])await assert.rejects(action(),{code:'42501'});
 await login(director);
 await call('handoff',{id:taskId,revision:1,seat:'shipping',note:'담당 변경'});
 await login(office);await assert.rejects(list(),{code:'42501'});await assert.rejects(photo(),{code:'42501'});
 await login(shipping);assert.deepEqual(await list(),stored);assert.equal(await photo(),jpeg);
 await assert.rejects(invoke('post',{...data,post:randomUUID()}),/STALE/);
 for(const [revision,stage] of [[2,'doing'],[3,'review']])await call('move',{id:taskId,revision,stage,note:'완료'});
 await invoke('post',{id:taskId,post:randomUUID(),revision:4,note:'추가 설명'});
 const updates=await list();
 assert.deepEqual(updates.map(r=>[r.seat,r.photo]),[['office',true],['shipping',false]]);
 await login(director);
 await call('move',{id:taskId,revision:4,stage:'closed',note:''});
 await assert.rejects(invoke('post',{...data,revision:5,post:randomUUID()}),/STALE/);
 assert.equal(await photo(),jpeg);
 await login(staff);await assert.rejects(photo(),{code:'42501'});
 await db.exec('reset role;set role anon');await assert.rejects(list(),{code:'42501'});
 await db.exec(`reset role;insert into role_simulation_modes values ('${director}',now()+interval '1 hour')`);
 await login(director);await assert.rejects(list(),{code:'42501'});
 await db.exec(`reset role;delete from role_simulation_modes;update employees set employment_status='departed' where person_id='${shipping}'`);
 await login(shipping);await assert.rejects(photo(),{code:'42501'});
 await db.exec(`reset role;update employees set employment_status='active' where person_id='${shipping}'`);
 const audit=await db.query('select action,count(*)::int as n from team_desk.access_log where item=$1 group by action order by action',[entry]);
 assert.deepEqual(audit.rows,[{action:'task_photo',n:3},{action:'task_post',n:1}]);
}

async function testPhotoReports(jpeg){
 const submit=async(data,op='move')=>(await db.query('select public.report_team_photo_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
 await db.exec('reset role;set role anon');
 await assert.rejects(submit({}),{code:'42501'});
 for(const stage of ['review','issue','decision','closed']){
  const id=randomUUID(), post=randomUUID(), checklist=stage==='closed';
  await login(director);
  await call('create',{id,seat:'office',title:checklist?'[환경정화] 현장 사진 확인':'현장 작업',
   goal:'작업 확인',due:(await call('board')).today,requires_review:!checklist});
  await login(office);
  await call('move',{id,revision:1,stage:'doing',note:'인수'});
  const data={id,revision:2,stage,note:'가'.repeat(1200),jpeg,post};
  const list=()=>updatesCall('list',{id});
  await login(shipping);
  await assert.rejects(submit(data),{code:'42501'});
  await login(office);
  await assert.rejects(submit({...data,revision:1}),/STALE/);
  await assert.rejects(submit({...data,jpeg:'invalid'}),/INVALID_PHOTO/);
  await assert.rejects(submit({...data,stage:checklist?'review':'closed'}),/INVALID_MOVE/);
  if(checklist){
   await assert.rejects(submit(data),/CHECKS_REQUIRED/);
   await assert.rejects(submit({...data,checks:[0,1]},'complete'),/CHECKS_REQUIRED/);
  }
  assert.deepEqual(await list(),[],'failed movement must roll back the photo');
  const send=()=>checklist?submit({...data,checks:[0,1,2,3]},'complete'):submit(data);
  assert.equal(await send(),true);
  await assert.rejects(send(),/STALE/);
  await login(director);
  const record=(await call('board')).tasks.find(t=>t.id===id);
  assert.equal(record.stage,stage);
  assert.equal(record.last_event.note,data.note);
  assert.doesNotMatch(JSON.stringify(record),/SkZJRg/);
  assert.deepEqual((await list()).map(p=>[p.id,p.photo]),[[post,true]]);
  assert.equal(await updatesCall('photo',{id,post}),jpeg);
 }
 await db.exec('reset role');
}

async function testOffice(){
 await login(office);
 const id=randomUUID();
 const data={id,title:'[공단] 공단 서류 제출 · 2026-12-15 · 1번',seat:'office',goal:'접수증 보관',due:'2026-12-14',requires_review:false};
 await call('create',data);
 await assert.rejects(call('create',{...data,id:randomUUID()}),{code:'23505'});
 await call('move',{id,revision:1,stage:'doing',note:'대상 확인'});
 const update={id,revision:2,checks:[1,0]};
 await login(shipping);await assert.rejects(officeCall('progress',update));
 await login(office);
 await assert.rejects(officeCall('progress',{...update,checks:[1,1]}));
 await assert.rejects(officeCall('progress',{...update,checks:[4]}));
 await officeCall('progress',update);
 await assert.rejects(officeCall('progress',update),/STALE/);
 const end={id,revision:3,stage:'closed',note:'접수 완료'};
 await assert.rejects(call('move',end),/CHECKS_REQUIRED/);
 await assert.rejects(officeCall('complete',{...end,checks:[0,1]}),/CHECKS_REQUIRED/);
 await login(director);
 await call('handoff',{...end,seat:'shipping',note:'남은 항목 인계'});
 await login(shipping);
 await call('move',{id,revision:4,stage:'doing',note:'인수'});
 const record=async()=>(await call('board')).tasks.find(t=>t.id===id);
 assert.deepEqual((await record()).events.find(e=>e.checks).checks,[0,1]);
 const close={...end,revision:5,checks:[0,1,2,3]};
 await assert.rejects(officeCall('complete',{...close,note:''}));
 assert.equal((await record()).revision,5);
 await officeCall('complete',close);
 assert.equal((await record()).stage,'closed');
 await assert.rejects(officeCall('complete',close));
 await login(staff);await assert.rejects(officeCall('progress',update),{code:'42501'});
}

await db.close();
console.log('Team desk permissions, handover, proposals, recurrence and field support passed');

async function testFieldSupport(){
 // testSchedules has returned the field seat to the first account. Use the real KST day again.
 await login(field);
 const today=(await call('board')).today;
 const roster=await call('roster');
 const fieldSummary=await fieldCall('summary');
 assert.equal(fieldSummary.total,roster.length);
 assert.equal(fieldSummary.pending,roster.filter(p=>!p.done).length);
 await login(director);
 const baseline=await fieldCall('summary');
 await login(field);
 const id=randomUUID(),ref={id};
 const interview={...original,id,kind:'고충',body:'private-original',action:'있음',result:'private-result'};
 const settled={...interview,id:randomUUID(),resolved:'yes'};
 const scheduled={...interview,id:randomUUID(),follow:'2099-02-09'};
 for(const entry of [interview,settled,scheduled])await call('submit',entry);
 const followups=()=>fieldCall('followups');
 const find=async key=>(await followups()).find(r=>r.id===key);
 const correction={id,note:'private-correction'};
 const request={id:randomUUID(),kind:'instructor',title:'준비물',goal:'수량 확인',due:today};
 const assign={id,revision:1,owner:'field',due:today,instruction:'approved-question'};
 const resolve={id,revision:2,result:'private-outcome'};
 assert.equal(await find(id),undefined);
 await assert.rejects(db.query('select * from team_desk.followups'));
 await assert.rejects(db.query('select * from team_desk.corrections'));
 for(const actor of [office,shipping,staff,successor]){
  await login(actor);
  for(const [op,payload] of Object.entries({summary:{},followups:{},assign,resolve,print:ref,correct:correction,corrections:ref,request}))
   await assert.rejects(fieldCall(op,payload));
 }
 await db.exec("reset role;set role anon");
 await assert.rejects(followups());
 await db.exec(`reset role;insert into role_simulation_modes values ('${director}',now()+interval '1 hour')`);
 await login(director);
 await assert.rejects(fieldCall('print',ref));
 await db.exec(`reset role;delete from role_simulation_modes;update employees set employment_status='departed' where person_id='${field}'`);
 await login(field);await assert.rejects(followups());
 await login(director);await assert.rejects(fieldCall('assign',assign),/UNSTAFFED/);
 for(const kind of ['facility','vehicle','urgent']){
  const input={...request,kind,id:randomUUID()};
  assert.equal((await fieldCall('request',input)).seat,'director');
  assert.equal((await readTask(input.id)).seat,'director');
 }
 await db.exec(`reset role;update employees set employment_status='active' where person_id='${field}'`);
 await login(director);
 const pending=await find(id);
 const summary=await fieldCall('summary');
 assert.equal(summary.open,baseline.open+2);
 assert.equal(summary.due,baseline.due+1);
 assert.equal(pending.owner,'director');
 assert.equal(pending.due,today);
 assert.equal((await find(scheduled.id)).due,scheduled.follow);
 assert.equal(await find(settled.id),undefined);
 assert.equal(await find(original.id),undefined);
 await fieldCall('resolve',{id:scheduled.id,revision:1,result:'private-done'});
 await assert.rejects(fieldCall('assign',{...assign,instruction:'  '}));
 await assert.rejects(fieldCall('assign',{...assign,owner:'office'}));
 await fieldCall('assign',assign);
 await assert.rejects(fieldCall('assign',assign),/STALE/);
 await assert.rejects(fieldCall('correct',{id,note:'  '}));
 await fieldCall('correct',correction);
 await fieldCall('correct',{id,note:'private-addendum'});
 const notes=await fieldCall('corrections',ref);
 assert.deepEqual(notes.map(n=>n.note).sort(),['private-addendum',correction.note]);
 const print=await fieldCall('print',ref);
 assert.deepEqual(print.original,interview);
 assert.deepEqual(print.corrections,notes);
 assert.equal(print.writer,'F');
 assert.equal(print.name,'가상 직원');
 await db.exec('reset role');
 const audit=await db.query('select actor,action from team_desk.access_log where item=$1 and action=$2',[id,'print']);
 assert.deepEqual(audit.rows,[{actor:director,action:'print'}]);
 // The handler can see the approved request only, never the original or the corrections.
 await login(field);
 const assigned=await find(id);
 assert.equal((await fieldCall('summary')).due,fieldSummary.due+1);
 assert.equal(assigned.instruction,assign.instruction);
 assert.equal(await find(scheduled.id),undefined);
 assert.doesNotMatch(JSON.stringify(assigned),/private-/);
 for(const [op,payload] of Object.entries({print:ref,correct:correction,corrections:ref,assign:{...assign,revision:2}}))
  await assert.rejects(fieldCall(op,payload));
 await assert.rejects(fieldCall('resolve',{...resolve,result:' '}));
 await fieldCall('resolve',resolve);
 assert.equal((await fieldCall('summary')).open,fieldSummary.open);
 await assert.rejects(fieldCall('resolve',resolve));
 assert.equal(await find(id),undefined);
 await login(director);
 const closed=await find(id);
 assert.ok(closed.closed);
 assert.equal(closed.result,resolve.result);
 await assert.rejects(fieldCall('assign',{...assign,revision:closed.revision}),/STALE/);
 assert.deepEqual((await call('read',ref)).original,interview);
 // General field requests use existing tasks. Neither route nor review policy comes from the caller.
 await login(field);
 await assert.rejects(fieldCall('request',{...request,kind:'private'}));
 for(const kind of ['instructor','facility','vehicle','urgent']){
  const input={...request,id:randomUUID(),kind,seat:'shipping',requires_review:true,bulletin:'private-forged'};
  if(kind==='urgent')input.due='2030-01-01';
  await login(field);
  const destination=kind==='instructor'?'office':'field';
  assert.equal((await fieldCall('request',input)).seat,destination);
  await assert.rejects(fieldCall('request',input));
  await login(director);
  const task=await readTask(input.id);
  assert.equal(task.seat,destination);
  assert.equal(task.stage,kind==='urgent'?'issue':'new');
  assert.equal(task.due,today);
  assert.equal(task.requires_review,false);
  await login(office);
  assert.equal(Boolean(await readTask(input.id)),kind==='instructor');
 }
 for(const actor of [director,office,shipping,field]){
  await login(actor);
  const reports=[await call('board'),await call('journal',{date:today}),await call('draft',{date:today})];
  if(actor===director||actor===office)reports.push(await call('briefing',{date:today}));
  assert.doesNotMatch(JSON.stringify(reports),/private-|approved-question/);
 }
}

async function testIdeas(){
 const idea={...purchase,id:randomUUID(),title:'재고 위치 표시'};
 const adopt={id:idea.id,revision:1,stage:'new',note:'선반 한 곳에 시험 적용'};
 await login(shipping);
 await assert.rejects(call('idea',{...idea,seat:'office'}));
 await call('idea',idea);
 assert.equal((await readTask(idea.id)).stage,'idea');
 await assert.rejects(call('move',adopt));
 await login(office);
 assert.equal(await readTask(idea.id),undefined);
 await login(director);
 await assert.rejects(call('move',{...adopt,note:'   '}));
 await call('move',adopt);
 await assert.rejects(call('move',adopt),/STALE/);
 await login(shipping);
 const adopted=await readTask(idea.id);
 assert.deepEqual(adopted.events.map(e=>e.stage),['idea','new']);
 assert.equal(adopted.last_event.note,adopt.note);
 const other={...idea,id:randomUUID(),title:'출고표 재인쇄'};
 await call('idea',other);
 await login(director);
 await call('move',{id:other.id,revision:1,stage:'declined',note:'기존 양식 사용'});
 assert.ok(!(await journal()).includes(other.title));
 await login(shipping);
 assert.equal((await readTask(other.id)).stage,'declined');
 assert.ok(!(await journal()).includes(other.title));
}

async function testSchedules(){
 // PGlite reads the host clock. Exercise the unmodified SQL at 00:05 KST, still the prior UTC day.
 const day=date=>{Date.now=()=>Date.parse(date+'T00:05:00+09:00')};
 day('2026-02-26');
 await db.exec("reset role;insert into payroll_holidays values ('2026-02-27'),('2026-03-02')");
 const daily={id:randomUUID(),title:'재고 확인',goal:'수량 대조',seat:'shipping',requires_review:false,
  frequency:'daily',slot:1,starts:'2026-02-26'};
 const weekly={...daily,id:randomUUID(),title:'주간 현장 점검',seat:'field',frequency:'weekly',slot:5};
 const monthly={...daily,id:randomUUID(),title:'정비 계획',seat:'office',frequency:'monthly',slot:31,requires_review:true};
 const lookup=async rule=>(await call('board')).rules.find(r=>r.id===rule.id);
 const occurrences=async rule=>(await call('board')).tasks.filter(t=>t.rule_id===rule.id);
 await login(shipping);
 await assert.rejects(call('rule',daily));
 await login(director);
 assert.equal((await call('board')).today,daily.starts);
 await assert.rejects(call('rule',{...weekly,slot:6}));
 await assert.rejects(call('rule',{...monthly,slot:32}));
 await assert.rejects(call('rule',{...daily,starts:'2026-02-25'}));
 for(const rule of [daily,weekly,monthly])await call('rule',rule);
 await assert.rejects(call('rule',daily));
 // Friday holiday, Saturday month-end and Monday holiday roll weekly/monthly tasks to Tuesday.
 for(const rule of [daily,weekly,monthly])assert.equal((await lookup(rule)).next_due,'2026-03-03');
 await login(shipping);
 await assert.rejects(db.query('select * from team_desk.rules'));
 assert.equal(await lookup(weekly),undefined);
 const [first]=await occurrences(daily);
 assert.equal(first.due,daily.starts);
 await call('move',{id:first.id,revision:1,stage:'doing',note:'실사 시작'});
 const transfer={id:first.id,revision:2,seat:'office',note:'휴가 대행'};
 await assert.rejects(call('handoff',transfer));
 await login(director);
 await assert.rejects(call('handoff',{...transfer,note:''}));
 await call('handoff',transfer);
 await assert.rejects(call('handoff',transfer),/STALE/);
 await login(shipping);
 assert.equal(await readTask(first.id),undefined);
 await login(office);
 const delegated=await readTask(first.id);
 assert.deepEqual(delegated.events.map(e=>e.stage),['new','doing','new']);
 assert.equal(delegated.last_event.from_seat,'shipping');
 await assert.rejects(call('read',original));
 await login(director);
 day('2026-03-02');
 assert.equal((await occurrences(weekly)).length,0);
 assert.equal((await occurrences(monthly)).length,0);
 day('2026-03-03');
 assert.deepEqual((await occurrences(weekly)).map(t=>t.due),['2026-03-03']);
 const [inspection]=await occurrences(weekly);
 assert.equal((await occurrences(monthly))[0].requires_review,true);
 assert.equal((await lookup(monthly)).next_due,'2026-03-31');
 assert.equal((await occurrences(daily)).length,1);
 // Closing the delegated task after the next cycle started must not trigger a duplicate.
 await login(office);
 await call('move',{id:first.id,revision:3,stage:'doing',note:'대행 인수'});
 await call('move',{id:first.id,revision:4,stage:'closed',note:'대조 완료'});
 await login(shipping);
 assert.equal((await occurrences(daily)).length,0);
 day('2026-03-06');
 assert.deepEqual((await occurrences(daily)).map(t=>t.due),['2026-03-06']);
 const pause={id:daily.id,revision:(await lookup(daily)).revision,active:false};
 await assert.rejects(call('toggle',pause));
 await login(director);
 await call('toggle',pause);
 await assert.rejects(call('toggle',pause),/STALE/);
 const paused=await lookup(daily);
 assert.equal(paused.next_due,null);
 const pending=(await occurrences(daily)).find(t=>t.stage==='new');
 assert.equal(pending.seat,'shipping');
 await login(shipping);
 await call('move',{id:pending.id,revision:1,stage:'doing',note:'점검'});
 await call('move',{id:pending.id,revision:2,stage:'closed',note:'완료'});
 day('2026-03-12');
 assert.equal((await occurrences(daily)).filter(t=>t.stage!=='closed').length,0);
 await login(director);
 await call('toggle',{id:daily.id,revision:paused.revision,active:true});
 assert.deepEqual((await occurrences(daily)).filter(t=>t.stage==='new').map(t=>t.due),['2026-03-12']);
 // Replacing the field lead retains the outstanding inspection, without granting interview access.
 await db.exec(`reset role;update team_desk.seats set account='${field}' where seat='field'`);
 await login(successor);
 assert.equal(await call('board'),null);
 await login(field);
 assert.deepEqual((await occurrences(weekly)).map(t=>t.id),[inspection.id]);
 await assert.rejects(call('read',original));
}

// Optional local browser pass using the same RPC and isolated database.
async function browserPass(){
 const {chromium}=await import('playwright');
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
 try{
  for(const width of [360,1366]){
   // Reuse the same cases on both viewports without yesterday's synthetic tasks.
   await db.exec('reset role;delete from team_desk.tasks');
   const page=await browser.newPage({viewport:{width,height:800}});
   page.setDefaultTimeout(3000);
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main><header>오늘 처리할 업무</header></main>'});
    if(!/^\/app\/assets\/(team-desk|team-flow|team-query|team-instruction|daily-work-log|erp-pdf)\.(mjs|css)$/.test(path))return route.abort();
    return route.fulfill({path:'.'+path,contentType:path.endsWith('css')?'text/css':'application/javascript'});
   });
   let privateReads=0;
   await page.exposeFunction('rpc',(name,args)=>name==='edit_team_instruction_v1'?edit(args.data):name==='team_grievance_summary_v1'?(privateReads++,grievanceSummary()):(name==='task_updates_v1'?updatesCall:name==='purchase_desk_v1'?buyCall:name==='office_check_v1'?officeCall:name==='field_desk_v1'?fieldCall:call)(args.op,args.data));
   async function mount(id){
    await login(id);
    await page.goto('http://localhost/');
    await page.evaluate(async id=>{
     window.TaejangApp={getAccessContext:()=>({id,account_status:'active'}),rpc:window.rpc,
       getActualRoles:()=>['department_lead'],getEffectiveRoles:()=>['department_lead']};
     await (await import('/app/assets/team-desk.mjs')).mountDesk(document.querySelector('header'));
    },id);
   }
   const click=async name=>{
    const active=page.locator('dialog[open]');
    if(!await active.count()&&await page.locator('.td-utilities').getByRole('button',{name,exact:true,includeHidden:true}).count()
      &&!await page.locator('.td-utilities').isVisible()){
     await page.getByRole('button',{name:'업무 도구'}).click();
    }
    // The director's create button includes a decorative CSS plus in its accessible name.
    const label=name==='업무 등록'?/^＋?\s*업무 등록$/:name;
    await (await active.count()?active:page).getByRole('button',{name:label,exact:true}).first().click();
   };
   const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
     [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)));
   const filter=kind=>page.locator('[data-kind='+kind+']').click();
   const submitNote=async(label,note)=>{
    await click(label);await page.fill('[name=note]',note);await click(label);
    await page.getByText('저장했습니다.').waitFor();await click('닫기');
   };
   await mount(director);
   const tools=page.getByRole('button',{name:'업무 도구'});
   {
    assert.equal(await tools.getAttribute('aria-expanded'),'false');
    await tools.click();await fits();
    assert.equal(await page.getByRole('button',{name:'경영분석'}).isVisible(),true);
    await tools.click();
    assert.equal(await page.getByRole('button',{name:'경영분석'}).isVisible(),false);
   }
   const dateAfter=days=>new Date(Date.parse(baseDay)+days*86400000).toISOString().slice(0,10);
   const baseDay=(await call('board')).today;
   const count=()=>page.locator('[data-kind=all] strong').innerText();
   await click('업무 등록');await page.selectOption('[name=seat]','shipping');
   await page.fill('[name=title]','장기 지시');await page.fill('[name=goal]','확인');
   await page.fill('[name=due]',dateAfter(10));
   await page.getByLabel(/대시보드에 항상 표시/).check();
   await click('등록');await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await mount(director);assert.equal(await count(),'1');
   await click('전체 이력');await click('항상 표시 해제');await fits();await click('닫기');
   assert.equal(await count(),'0');
   await click('전체 이력');await click('항상 표시');await click('닫기');
   assert.equal(await count(),'1');
   for(let i=0;i<5;i++)await call('create',{...task,seat:'shipping',id:randomUUID(),title:'예정 '+i,due:dateAfter(3)});
   const soon=randomUUID();
   await call('create',{...task,seat:'shipping',id:soon,title:'임박 업무',due:dateAfter(1)});
   await mount(shipping);await submitNote('인수','준비');
   assert.equal(await count(),'7');
   assert.match(await page.locator('.td-row').first().innerText(),/임박 업무[\s\S]*내일 마감/);
   await click('전체 이력');assert.equal(await page.getByText('항상 표시',{exact:true}).count(),0);
   await mount(director);assert.equal(await count(),'2');
   await db.exec('reset role;delete from team_desk.tasks');
   await mount(shipping);
   assert.equal(await page.getByRole('button',{name:'경영분석'}).count(),0);
   assert.equal(await page.getByRole('button',{name:'전무 비서'}).count(),0);
   assert.equal(await page.locator('[data-kind=attention]').count(),0);
   await fits();await click('업무 등록');
   assert.equal(await page.inputValue('[name=requires_review]'),'false');
   await page.fill('[name=title]','포장재 준비');
   await page.fill('[name=goal]','결과물 확인');
   await click('등록');await page.getByText('저장했습니다.').waitFor();
   await click('닫기');await fits();
   await page.locator('[data-kind=mine]').click();
   await click('인수');
   await page.fill('[name=note]','재고 확인');await click('인수');
   await page.getByText('저장했습니다.').waitFor();
   await click('닫기');await page.locator('[data-kind=all]').click();await click('결정 요청');
   await page.fill('[name=note]','포장재 구매 승인 요청');await click('결정 요청');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await mount(director);
   await filter('attention');await fits();
   const guide=await page.locator('.td-review-guide').innerText();
   assert.match(guide,/낮 12시.*문제·지연/);
   assert.match(guide,/문제 보고 → 결정 요청 → 결과 검토 → 기타.*기한순/);
   assert.equal(await page.locator('.td-row .td-detail strong').first().evaluate(e=>getComputedStyle(e).textDecorationLine),'underline');
   await filter('issue');
   assert.equal(await page.locator('.td-review-guide').count(),0);
   await filter('attention');
   const teamFilter=page.getByLabel('담당 팀',{exact:true});
   await teamFilter.selectOption('office');
   assert.equal(await page.locator('.td-row').count(),0);
   await teamFilter.selectOption('shipping');
   assert.equal(await page.locator('.td-row').count(),1);
   await click('포장재 준비 상세 보기');
   await page.locator('dialog').getByRole('heading',{name:'포장재 준비',exact:true}).waitFor();
   await click('닫기');await teamFilter.selectOption('all');
   await click('경영분석');await fits();
   await page.locator('.td-flow-link').filter({hasText:'전무 결정 대기'}).click();
   await page.locator('.td-report-row').filter({hasText:'포장재 준비'}).click();
   await click('분석 목록으로');await click('경영분석으로');await click('최근 7일');await fits();
   assert.equal(privateReads,0);
   assert.equal(await page.locator('.td-flow-rate').filter({hasText:'대상 없음'}).count(),3);
   await click('면담·고충');await page.getByText(/고충 해결률/).waitFor();
   assert.equal(privateReads,1);
   assert.doesNotMatch(await page.locator('dialog').innerText(),/sample|가상 직원|면담 당시|private initial/);
   await click('닫기');await filter('mine');await click('결정 전달');
   await click('결정 전달');await page.getByText('내용을 입력해 주세요.').waitFor();
   await page.fill('[name=note]','수정 전');await click('닫기');await click('계속 작성');
   assert.equal(await page.inputValue('[name=note]'),'수정 전');
   await click('닫기');await click('저장하지 않고 닫기');
   await click('결정 전달');assert.equal(await page.inputValue('[name=note]'),'');
   await page.fill('[name=note]','구매 진행');await click('결정 전달');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await filter('attention');
   assert.equal(await page.locator('.td-row').count(),0);
   await mount(shipping);await page.getByText('구매 진행',{exact:true}).waitFor();
   await submitNote('문제 보고','주문 수량 변경');
   await mount(director);await filter('issue');
   await page.getByText('주문 수량 변경',{exact:true}).waitFor();
   await submitNote('결정 전달','변경 승인');
   await mount(shipping);await submitNote('업무 완료','구매 완료');
   await mount(director);
   for(const kind of ['mine','review']){
    await filter(kind);
    assert.equal(await page.getByText('포장재 준비',{exact:true}).count(),0);
   }
   await click('경영분석');await click('최근 7일');
   await page.locator('.td-flow-rate').filter({hasText:'기한 준수율'}).filter({hasText:'100%'}).click();
   await page.locator('.td-report-row').filter({hasText:'포장재 준비'}).click();
   await page.getByText(/구매 완료/).first().waitFor();await click('닫기');
   await filter('done');await page.getByText('포장재 준비',{exact:true}).first().waitFor();
   await click('업무 보고');await click('아침');await fits();await click('퇴근 전');
   await page.locator('dialog').getByText('구매 완료',{exact:true}).waitFor();
   await click('주간보고');await fits();
   await page.locator('dialog').getByText('구매 완료',{exact:true}).waitFor();
   await click('대표 보고용');await fits();
   const copy=await page.getByLabel('대표 보고용 초안').inputValue();
   assert.ok(copy.includes('이번 주 완료 1건')&&!/구매|포장재|sample/.test(copy));
   await click('닫기');
   await mount(shipping);
   await click('업무 보고');await click('주간보고');
   assert.equal(await page.getByText('대표 보고용').count(),0);await click('닫기');
   await page.evaluate(async()=>{const {mountDailyWork}=await import('/app/assets/daily-work-log.mjs');mountDailyWork(document.querySelector('main'))});
   await page.locator('textarea').first().fill('직접 작성');
   await click('팀 업무로 초안 채우기');await click('팀 업무로 초안 채우기');
   await page.getByText('추가할 팀 업무가 없습니다.').waitFor();
   assert.equal(await page.locator('textarea').first().inputValue(),'직접 작성\n• [완료] 포장재 준비 — 구매 완료');
   await mount(successor);await click('면담 작성');await fits();
   assert.equal(await page.getByText('면담 원문').count(),0);
   for(const key of ['person','shift','kind','bodyState','workState','wishState','action'])
    await page.selectOption('[name='+key+']',{index:1});
   for(const key of ['place','body','wish','work'])await page.fill('[name='+key+']','synthetic');
   await page.selectOption('[name=action]','있음');
   await page.fill('[name=result]','private initial response');
   await click('확인 후 제출');await page.getByText('저장했습니다.').waitFor();
   await mount(director);await click('업무 등록');
   await page.selectOption('[name=seat]','office');
   await page.fill('[name=title]','홍보 준비');
   await page.fill('[name=goal]','결과물 확인');
   await page.selectOption('[name=requires_review]','true');
   await click('등록');await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await mount(office);await submitNote('인수','시안 제작');
   await click('전체 이력');await submitNote('결과 제출','결과물 제출');
   await mount(director);
   await page.selectOption('select[aria-label="담당 팀"]','office');
   await filter('review');await page.getByText('결과물 제출',{exact:true}).first().waitFor();await fits();
   await click('완료 확인');
   await page.getByRole('button',{name:'실행 취소'}).waitFor();
   assert.equal(await page.locator('dialog[open]').count(),0);
   await click('실행 취소');
   await page.getByText('결과물 제출',{exact:true}).first().waitFor();
   await click('완료 확인');await page.getByRole('button',{name:'실행 취소'}).waitFor();
   await click('면담 원문');
   await click('최근 두 면담 비교');await fits();await page.getByText(/최근 면담에서 후속 확인/).waitFor();await click('목록');
   await page.getByText(/미확인/).first().click();await fits();await click('원문 확인 기록');
   await page.getByText('원문 확인 기록').waitFor({state:'detached'});
   await click('정정 기록 추가');await submitNote('정정 저장','추가 설명');
   await page.getByRole('button',{name:/^주간 면담/}).click();await fits();
   await page.getByText('면담 완료 1명',{exact:false}).first().waitFor();await click('닫기');
   const follow=()=>page.getByRole('button',{name:/^후속 조치 ·/}).click();
   await follow();await click('관련 원문');
   await page.evaluate(()=>{window.print=()=>{window.printed=document.querySelector('.td-interview-sheet').textContent}});
   await click('면담일지 인쇄');
   await page.waitForFunction(()=>window.printed?.includes('private initial response'));
   assert.ok((await page.evaluate(()=>window.printed)).includes('가상 직원'));
   assert.equal(await page.locator('.td-interview-sheet').count(),0);
   await click('후속 조치 목록');await click('담당·기한 변경');
   await page.selectOption('[name=owner]','field');await page.fill('[name=instruction]','자재 위치 확인');
   await click('변경 저장');await page.getByText('저장했습니다.').waitFor();
   await mount(successor);await follow();await fits();
   await page.getByText('자재 위치 확인').waitFor();
   assert.doesNotMatch(await page.locator('dialog').innerText(),/private initial|synthetic|관련 원문|정정 기록/);
   await click('조치 완료');await page.fill('[name=result]','정리 완료');await click('결과 저장');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await mount(director);await click('반복 업무');await click('새 반복 업무');
   await page.selectOption('[name=example]',{label:'주간 면담 점검'});await fits();
   assert.equal(await page.inputValue('[name=slot]'),'5');
   assert.equal(await page.inputValue('[name=seat]'),'field');
   await click('반복 등록');await click('반복 일정 확인');await fits();
   await click('일시 중지');await click('다시 시작');
   await page.getByRole('button',{name:'일시 중지'}).waitFor();
   await mount(shipping);await filter('ideas');await click('새 개선 제안');
   await page.fill('[name=title]','선반 표시');await page.fill('[name=goal]','표본 한 곳부터');
   await click('제안 보내기');await page.getByText('저장했습니다.').waitFor();
   await mount(director);await filter('ideas');await fits();
   await submitNote('업무로 채택','이번 주에 시범 적용');
   await filter('all');await page.getByText('선반 표시',{exact:true}).click();
   await click('지시 수정');await fits();
   assert.equal(await page.inputValue('dialog [name=title]'),'선반 표시');
   await page.fill('dialog [name=title]','새 선반 표시');
   await page.fill('dialog [name=goal]','완료 사진 제출');
   await click('수정 저장');await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await page.getByText('새 선반 표시',{exact:true}).click();
   await page.getByText('완료 기준 · 완료 사진 제출').waitFor();
   await click('담당 변경');await page.selectOption('dialog [name=seat]','office');
   await page.fill('[name=note]','휴가 중 대행');await click('담당 변경');
   await page.getByText('저장했습니다.').waitFor();
   await mount(office);await filter('mine');await page.getByText('휴가 중 대행',{exact:true}).waitFor();
   await submitNote('인수','시범 적용 예정');
   await mount(successor);
   for(const urgent of [false,true]){
    await click(urgent?'긴급 보고':'현장 요청');await fits();
    await page.fill('[name=title]',urgent?'현장 확인':'수업 자재');
    await page.fill('[name=goal]','확인 요청');
    await click(urgent?'긴급 보고 등록':'요청 등록');
    await page.getByText('저장했습니다.').waitFor();await click('닫기');
   }
   await mount(office);await page.getByText('[강사 요청] 수업 자재',{exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:/^후속 조치/}).count(),0);
   await mount(director);await filter('issue');await page.getByText('[긴급 현장보고] 현장 확인',{exact:true}).waitFor();
   await follow();await page.locator('dialog summary').click();
   await page.getByText('정리 완료',{exact:true}).first().waitFor();await fits();
   await db.exec('reset role;delete from team_desk.instruction_edits;delete from team_desk.tasks;delete from team_desk.rules');
   // Opening the private discussion from a report must retain the unfinished report.
   {
    await login(shipping);
    const fixture={id:randomUUID(),title:'검수 사진',seat:'shipping',goal:'포장 사진',due:(await call('board')).today};
    await call('create',fixture);
    await call('move',{id:fixture.id,revision:1,stage:'doing',note:'준비'});
    await mount(shipping);await click('업무 완료');
    await page.fill('[name=note]','작성 중인 보고');await click('댓글·결과 사진');
    await page.fill('[name=note]','확인용 <사진>');
    const picker=page.locator('dialog [name=photo]');
    await picker.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('broken')});
    await page.getByText(/20MB 이하/).waitFor();
    assert.equal(await page.inputValue('[name=note]'),'확인용 <사진>');
    const png=await page.evaluate(()=>{
     const canvas=document.createElement('canvas');canvas.width=1800;canvas.height=900;
     return canvas.toDataURL().split(',')[1];
    });
    await picker.setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.getByAltText('등록할 사진').waitFor();await fits();
    await click('댓글 등록');await click('댓글 확인');
    await page.getByText('확인용 <사진>',{exact:true}).waitFor();
    assert.equal(await page.locator('dialog img').count(),0);
    await click('사진 보기');
    const image=page.getByAltText('업무 결과 사진');
    assert.equal(await image.evaluate(async img=>{await img.decode();return img.naturalWidth}),1440);
    await fits();await click('사진 접기');await click('업무로 돌아가기');
    assert.equal(await page.inputValue('[name=note]'),'작성 중인 보고');
    await click('업무 완료');await page.getByText('저장했습니다.').waitFor();
    await mount(director);await filter('done');await page.getByText(fixture.title,{exact:true}).click();
    await click('댓글·결과 사진');await page.getByText('확인용 <사진>',{exact:true}).waitFor();
    assert.equal(await page.locator('dialog [name=photo]').count(),0);
    await click('중요 증빙으로 보존');await page.getByText('중요 증빙 보존 중 · 해제').waitFor();await fits();
    await click('사진 보기');await image.waitFor();await fits();await click('사진 접기');
    await page.evaluate(()=>{
     const app=window.TaejangApp,prior=app.rpc,actor=app.getAccessContext();
     app.rpc=async(name,args)=>{
      const result=await prior(name,args);
      if(name==='task_updates_v1'&&args.op==='photo')
       app.getAccessContext=()=>({...actor,actual_roles:[{code:'general_worker'}]});
      return result;
     };
    });
    await click('사진 보기');await page.locator('.tdesk').waitFor({state:'detached'});
    await db.exec('reset role;delete from team_desk.task_updates;delete from team_desk.tasks');
   }

   await db.exec('delete from team_desk.purchases');
   const saved6=async()=>{await page.getByText('저장했습니다.',{exact:true}).waitFor();await click('닫기')};
   await mount(shipping);await click('구매 요청');await fits();
   for(const [k,v] of Object.entries({item:'인쇄용지',vendor:'문구점',qty:'2묶음',amount:'20000'}))await page.fill('[name='+k+']',v);
   await click('구매 요청');await saved6();
   await mount(director);await click('구매 관리');await fits();
   await click('구매 승인');await click('구매 승인');await saved6();
   await mount(shipping);await click('구매 내역');await click('카드 인계');await click('카드 인계');await saved6();
   await click('구매 내역');await click('구매 완료');await fits();
   await page.fill('[name=actual]','22000');await click('구매 완료');
   await page.getByText(/승인 한도를 초과/).waitFor();
   await click('금액·조건 재상신');assert.equal(await page.inputValue('[name=amount]'),'22000');
   await click('조건 변경·재상신');await saved6();
   await mount(director);await click('구매 관리');await click('구매 승인');await click('구매 승인');await saved6();
   await mount(shipping);await click('구매 내역');await click('구매 완료');
   await page.fill('[name=actual]','21000');await page.fill('[name=receipt]','증빙철 1장');
   for(const name of ['received','stocked'])await page.check('[name='+name+']');
   await click('구매 완료');await saved6();
   await click('구매 내역');await click('카드 미반납 1');await click('카드 반납');await click('카드 반납');await saved6();
   await mount(director);await click('구매 관리');
   assert.equal(await page.locator('.td-buy-totals strong').textContent(),'21,000원');
   await click('완료 1');await fits();assert.equal(await page.getByRole('button',{name:'구매 승인'}).count(),0);
   await click('닫기');await filter('done');await click('오늘 종결한 구매 보기');
   await page.getByText('오늘 종결한 구매 1건').waitFor();
   await mount(office);
   await page.evaluate(()=>{
    const app=window.TaejangApp,original=app.rpc;
    app.getRoute=()=>'promotion_lead';app.can=()=>true;
    app.rpc=async(name,args)=>name==='get_management_attention_cards'?{
     work_date:(await original('team_desk_v1',{op:'board',data:{}})).today,
     attendance_allowed:true,leave_allowed:true,missing_clock_ins:[{}],
     pending_leaves:[1,2].map(()=>({employee_uuid:'fixture',work_date:'2026-12-01',name:'protected-name'}))
    }:original(name,args);
   });
   await click('인사·행정');await page.getByText(/요청이 겹칩니다/).waitFor();
   assert.doesNotMatch(await page.locator('dialog').innerText(),/protected-name/);
   await click('출근 미기록 1명 확인');await click('닫기');await click('인사·행정');await click('퇴사 인계');await fits();
   await page.selectOption('[name=days]','3');await click('행정 업무 등록');await click('등록한 업무 보기');
   await submitNote('인수','확인 중');
   await click('인사·행정');await page.locator('dialog .td-report-row').first().click();await click('진행 기록');
   await page.check('[name=office0]');await click('진행 저장');await click('업무로 돌아가기');
   await click('업무 완료');await fits();
   await page.fill('[name=note]','처리 확인');await click('업무 완료');
   assert.ok(await page.isChecked('[name=office0]'));
   for(const key of [1,2,3])await page.check('[name=office'+key+']');
   await click('업무 완료');await saved6();
   await db.exec('reset role;delete from team_desk.tasks;delete from team_desk.purchases');

   // Director-only assistant. No worklog requests until explicit selection, no automatic registration.
   await mount(director);
   let requests=0;
   await page.route('**/api/personal-worklog?view=titles',route=>{
    requests++;
    return route.fulfill({json:{connected:true,titles:['물류팀장에게 내일까지 포장재 재고 확인하고 부족 수량을 표로 보고해 줘.','개인 메모 <b>예시</b>']}});
   });
   await page.evaluate(()=>{window.TaejangApp.getSession=()=>({access_token:'fixture'})});
   await click('전무 비서');await fits();await click('보고 초안');
   assert.doesNotMatch(await page.inputValue('[name=summary]'),/synthetic|private initial|개인 메모/);
   await click('지시 초안');assert.equal(requests,0);
   await click('내 업무수첩에서 선택');
   await page.locator('.td-private-titles button').first().click();
   assert.equal(requests,1);assert.equal(await page.locator('.td-private-titles').count(),0);
   await click('초안 만들기');await fits();
   assert.equal(await page.inputValue('[name=seat]'),'shipping');
   assert.equal(await page.inputValue('[name=title]'),'포장재 재고 확인');
   assert.equal(await page.inputValue('[name=requires_review]'),'false');
   assert.equal((await call('board')).tasks.length,0);
   await click('닫기');await click('계속 작성');
   await page.fill('[name=goal]','현재 수량과 부족 수량을 표로 보고');
   await click('확인 후 지시');await saved6();
   const assigned=(await call('board')).tasks;
   assert.equal(assigned.length,1);assert.equal(assigned[0].goal,'현재 수량과 부족 수량을 표로 보고');
   assert.doesNotMatch(JSON.stringify(assigned),/개인 메모|물류팀장에게|보고해 줘/);
   await click('전무 비서');await click('업무 찾기');await click('아직 인수 안 한 업무');await fits();
   await page.locator('.td-assist .td-report-row').filter({hasText:'포장재 재고 확인'}).click();
   await page.getByText(/완료 기준 · 현재 수량/).waitFor();await click('닫기');
   await click('전무 비서');await page.fill('[name=instruction]','포장재 재고 확인');await click('초안 만들기');
   for(const field of ['seat','due'])assert.equal(await page.inputValue('[name='+field+']'),'');
   await click('확인 후 지시');assert.equal((await call('board')).tasks.length,1);
   await click('닫기');await click('저장하지 않고 닫기');
   await db.exec('reset role;delete from team_desk.tasks');
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close()}
}

async function testRetention(jpeg){
 const id=randomUUID(),post=randomUUID();
 await db.exec('reset role');
 await login(director);
 await call('create',{...task,id,due:(await call('board')).today});
 await login(field);
 const data={id,post,revision:1,note:'kept',jpeg};
 await updatesCall('post',data);
 const hold=retain=>updatesCall('retain_photo',{id,post,retain});
 await assert.rejects(updatesCall('photo_usage'),{code:'42501'});
 await assert.rejects(hold(true),{code:'42501'});
 await login(director);
 await hold(true);
 await db.exec('reset role');
 await db.query("update team_desk.task_updates set at=now()-interval '61 days' where id=$1",[post]);
 await db.exec(`create temporary table photos(k uuid primary key,b bytea);
 create or replace function team_desk.photo_io(mode text,k uuid,bytes bytea) returns bytea language plpgsql set search_path='' as $$
 begin
 if mode='store' then insert into pg_temp.photos values($2,$3);return $3;
 elsif mode='read' then return (select b from pg_temp.photos p where p.k=$2);
 else delete from pg_temp.photos p where p.k=$2;return null;end if;
 end $$;`);
 await db.exec('select team_desk.process_photo()');
 await login(director);
 assert.equal(await updatesCall('photo',{id,post}),jpeg);
 await hold(false);
 const expired=await updatesCall('list',{id});
 assert.equal(expired[0].photo,false);
 assert.equal(expired[0].expired,true);
 await db.exec('reset role;select team_desk.process_photo()');
 assert.equal((await db.query('select count(*)::int as n from pg_temp.photos')).rows[0].n,0);
 await login(director);
 assert.equal((await updatesCall('list',{id}))[0].note,'kept');
 await db.exec('reset role');
 await db.query(`insert into team_desk.task_updates(id,task,actor,seat,note,photo_bytes)
  select gen_random_uuid(),$1,$2,'field','size fixture',500000 from generate_series(1,900)`,[id,field]);
 await login(director);
 const usage=await updatesCall('photo_usage');
 assert.ok(usage.warning && usage.blocked);
 await login(field);
 await assert.rejects(updatesCall('post',{...data,post:randomUUID()}),/PHOTO_CAPACITY/);
 await updatesCall('post',{id,post:randomUUID(),revision:1,note:'text still works'});
 await db.exec('reset role');
 await db.query('delete from team_desk.task_updates where task=$1',[id]);
 await db.query('delete from team_desk.tasks where id=$1',[id]);
 await db.exec(`drop table pg_temp.photos;create or replace function team_desk.photo_io(mode text,k uuid,bytes bytea) returns bytea language plpgsql set search_path='' as $$begin raise exception 'PHOTO_OFFLINE';end $$;`);
}
