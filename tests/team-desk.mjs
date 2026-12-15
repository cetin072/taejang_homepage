import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const db=new PGlite();
const [director,field,office,successor,staff,person,shipping]=Array.from({length:7},()=>randomUUID());
await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
 create table profiles(id uuid primary key,display_name text,role_code text,active boolean default true);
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
 insert into people values ('${person}','가상 직원');
 insert into employees values ('${person}',null,null,'active',current_date);
`);
await db.exec(readFileSync('supabase/migrations/20261215040000_team_desk.sql','utf8'));
await db.exec(`update team_desk.seats set account=(case seat when 'director' then '${director}' when 'office' then '${office}' when 'shipping' then '${shipping}' when 'field' then '${field}' end)::uuid`);
async function login(id){await db.exec(`reset role;set test.actor='${id}';set role authenticated`)}
const call=async(op,data={})=>(await db.query('select public.team_desk_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const task={id:randomUUID(),title:'작업',goal:'교부 확인',due:'2026-12-15',seat:'field',requires_review:true};
const original={id:randomUUID(),person,held:'2025-01-01T14:00',kind:'정기',place:'회의실',shift:'오전반',body:'sample',work:'sample',wish:'sample',bodyState:'좋음',wishState:'보통',workState:'보통',action:'없음'};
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
await login(director);
const readTask=async id=>(await call('board')).tasks.find(row=>row.id===id);
const journal=async()=>call('journal',{date:(await call('board')).today});
const confirm=revision=>call('move',{id:task.id,revision,stage:'closed'});
const undo=revision=>call('move',{id:task.id,revision,stage:'review'});
assert.equal((await readTask(task.id)).result_note,'수정본 제출');
await confirm(7);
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
await db.close();
console.log('Team desk permissions, handover, proposals and recurrence passed');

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
    if(!/^\/app\/assets\/(team-desk|daily-work-log|erp-pdf)\.(mjs|css)$/.test(path))return route.abort();
    return route.fulfill({path:'.'+path,contentType:path.endsWith('css')?'text/css':'application/javascript'});
   });
   await page.exposeFunction('rpc',(_,args)=>call(args.op,args.data));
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
    await (await active.count()?active:page).getByRole('button',{name,exact:true}).first().click();
   };
   const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
     [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)));
   const filter=kind=>page.locator('[data-kind='+kind+']').click();
   const submitNote=async(label,note)=>{
    await click(label);await page.fill('[name=note]',note);await click(label);
    await page.getByText('저장했습니다.').waitFor();await click('닫기');
   };
   await mount(shipping);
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
   await mount(director);await filter('mine');await click('결정 전달');
   await click('결정 전달');await page.getByText('내용을 입력해 주세요.').waitFor();
   await page.fill('[name=note]','수정 전');await click('닫기');await click('계속 작성');
   assert.equal(await page.inputValue('[name=note]'),'수정 전');
   await click('닫기');await click('저장하지 않고 닫기');
   await click('결정 전달');assert.equal(await page.inputValue('[name=note]'),'');
   await page.fill('[name=note]','구매 진행');await click('결정 전달');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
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
   await filter('done');await page.getByText('포장재 준비',{exact:true}).first().waitFor();
   await mount(shipping);
   await page.evaluate(async()=>{const {mountDailyWork}=await import('/app/assets/daily-work-log.mjs');mountDailyWork(document.querySelector('main'))});
   await click('제출한 팀 업무 가져오기');await click('제출한 팀 업무 가져오기');
   assert.equal(await page.locator('textarea').first().inputValue(),'• 포장재 준비');
   await mount(successor);await click('면담 작성');await fits();
   assert.equal(await page.getByText('면담 원문').count(),0);
   for(const key of ['person','shift','kind','bodyState','workState','wishState','action'])
    await page.selectOption('[name='+key+']',{index:1});
   for(const key of ['place','body','wish','work'])await page.fill('[name='+key+']','synthetic');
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
   await click('최근 두 면담 비교');await fits();await click('목록');
   await page.getByText(/미확인/).first().click();await fits();await click('원문 확인 기록');
   await page.getByText('원문 확인 기록').waitFor({state:'detached'});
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
   await click('담당 변경');await page.selectOption('dialog [name=seat]','office');
   await page.fill('[name=note]','휴가 중 대행');await click('담당 변경');
   await page.getByText('저장했습니다.').waitFor();
   await mount(office);await filter('mine');await page.getByText('휴가 중 대행',{exact:true}).waitFor();
   await submitNote('인수','시범 적용 예정');
   await db.exec('reset role;delete from team_desk.tasks;delete from team_desk.rules');
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close()}
}
