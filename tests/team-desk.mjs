import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const db=new PGlite();
const [director,field,office,successor,staff,person]=Array.from({length:6},()=>randomUUID());
await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
 create table profiles(id uuid primary key,display_name text,role_code text,active boolean default true);
 create table people(id uuid primary key,full_name text);
 create table positions(id uuid,code text);
 create table employees(person_id uuid,position_id uuid,archived_at timestamp,employment_status text,hired_on date);
 create table account_person_links(profile_id uuid,person_id uuid,revoked_at timestamp);
 create table role_simulation_modes(profile_id uuid,expires_at timestamptz);
 create function current_profile_is_active() returns boolean language sql as $$select active from public.profiles where id=auth.uid()$$;
 create function private_actual_role_codes() returns text[] language sql as $$select array[role_code] from public.profiles where id=auth.uid()$$;
 create function private_effective_role_codes() returns text[] language sql as $$select public.private_actual_role_codes()$$;
 insert into profiles(id,display_name,role_code) values
 ('${director}','D','operations_manager'),('${field}','F','department_lead'),('${office}','O','promotion_lead'),
 ('${successor}','S','department_lead'),('${staff}','X','operations_manager');
 insert into people values ('${person}','가상 직원');
 insert into employees values ('${person}',null,null,'active',current_date);
`);
await db.exec(readFileSync('supabase/migrations/20261215040000_team_desk.sql','utf8'));
await db.exec(`update team_desk.seats set account=(case seat when 'director' then '${director}' when 'office' then '${office}' when 'field' then '${field}' end)::uuid`);
async function login(id){await db.exec(`reset role;set test.actor='${id}';set role authenticated`)}
const call=async(op,data={})=>(await db.query('select public.team_desk_v1($1,$2) as val',[op,JSON.stringify(data)])).rows[0].val;
const task={id:randomUUID(),title:'작업',goal:'교부 확인',due:'2026-12-15',seat:'field'};
const original={id:randomUUID(),person,held:'2025-01-01T14:00',kind:'정기',place:'회의실',shift:'오전반',body:'sample',work:'sample',wish:'sample',bodyState:'좋음',wishState:'보통',workState:'보통',action:'없음'};
await login(director);
await call('create',task);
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
await move(4,'review');
await assert.rejects(move(5,'closed'));
assert.deepEqual(await call('journal',{date:(await call('board')).today}),['작업']);
await login(director);
await move(5,'doing');
await login(successor);
await move(6,'review');
await login(director);
await move(7,'closed');
assert.deepEqual((await call('read',original)).original,original);
assert.ok((await call('confirm',original)).checked);
await db.exec(`reset role;insert into role_simulation_modes values ('${director}',now()+interval '1 hour')`);
await login(director);
await assert.rejects(call('read',original));
await db.exec(`reset role;update profiles set active=false where id='${successor}'`);
await login(successor);
assert.equal(await call('board'),null);
if(process.env.TEAM_DESK_BROWSER==="1"){await db.exec("reset role;delete from role_simulation_modes;update profiles set active=true");await browserPass()}
await db.close();
console.log('Team desk permissions and handover passed');

// Optional local browser pass using the same RPC and isolated database.
async function browserPass(){
 const {chromium}=await import('playwright');
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
 try{
  for(const width of [360,1366]){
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
   await mount(office);
   await fits();await click('업무 등록');
   await page.fill('[name=title]','홍보 준비');
   await page.fill('[name=goal]','결과물 확인');
   await click('등록');await page.getByText('저장했습니다.').waitFor();
   await click('닫기');await fits();
   await page.locator('[data-kind=mine]').click();
   await click('인수');
   await page.fill('[name=note]','시안 제작');await click('인수');
   await page.getByText('저장했습니다.').waitFor();
   await click('닫기');await page.locator('[data-kind=all]').click();await click('결정 요청');
   await page.fill('[name=note]','포장재 구매 승인 요청');await click('결정 요청');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await mount(director);await click('결정 전달');
   await click('결정 전달');await page.getByText('내용을 입력해 주세요.').waitFor();
   await page.fill('[name=note]','수정 전');await click('닫기');await click('계속 작성');
   assert.equal(await page.inputValue('[name=note]'),'수정 전');
   await click('닫기');await click('저장하지 않고 닫기');
   await click('결정 전달');assert.equal(await page.inputValue('[name=note]'),'');
   await page.fill('[name=note]','구매 진행');await click('결정 전달');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await mount(office);await page.getByText('구매 진행',{exact:true}).waitFor();
   await click('전체 이력');await click('결과 제출');
   await page.fill('[name=note]','결과물 제출');await click('결과 제출');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await page.evaluate(async()=>{const {mountDailyWork}=await import('/app/assets/daily-work-log.mjs');mountDailyWork(document.querySelector('main'))});
   await click('제출한 팀 업무 가져오기');await click('제출한 팀 업무 가져오기');
   assert.equal(await page.locator('textarea').first().inputValue(),'• 홍보 준비');
   await mount(successor);await click('면담 작성');await fits();
   assert.equal(await page.getByText('면담 원문').count(),0);
   for(const key of ['person','shift','kind','bodyState','workState','wishState','action'])
    await page.selectOption('[name='+key+']',{index:1});
   for(const key of ['place','body','wish','work'])await page.fill('[name='+key+']','synthetic');
   await click('확인 후 제출');await page.getByText('저장했습니다.').waitFor();
   await mount(director);
   await page.selectOption('select[aria-label="담당 팀"]','office');
   await page.locator('[data-kind=mine]').click();
   await click('완료 확인');await click('완료 확인');
   await page.getByText('저장했습니다.').waitFor();await click('닫기');
   await click('면담 원문');
   await click('최근 두 면담 비교');await fits();await click('목록');
   await page.getByText(/미확인/).first().click();await fits();await click('원문 확인 기록');
   await page.getByText('원문 확인 기록').waitFor({state:'detached'});
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close()}
}
