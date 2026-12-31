import { checkEmployeeLinks } from './employee-links-browser.mjs';
import { checkOrgRoster } from './org-roster-browser.mjs';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve('.');
const output = process.env.EMPLOYEE_QA_OUTPUT || path.join(os.tmpdir(), 'taejang-issue-451');
await fs.mkdir(output, { recursive:true });
let html = await fs.readFile('tests/browser/employee-profile-gate.html','utf8');
const preview = String(process.env.EMPLOYEE_PREVIEW_URL || '').replace(/\/$/,'');
if (preview && new URL(preview).protocol !== 'https:') throw Error('HTTPS preview required');
html = html.replaceAll('../../app/assets/', (preview || '') + '/app/assets/');
html = html.replaceAll('../../staff/assets/', (preview || '') + '/staff/assets/');
const server = http.createServer(async(req,res) => {
  try {
    if (req.url === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(html); return; }
    const file = path.resolve(root, '.' + req.url);
    if (!file.startsWith(root + path.sep)) throw Error('path');
    res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'application/javascript'); res.end(await fs.readFile(file));
  } catch { res.statusCode=404; res.end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser = await playwright.chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
const errors = [];
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12MQtzECAADzAIbQcqsEAAAAAElFTkSuQmCC','base64');
try {
  await checkOrgRoster(browser);
  await checkEmployeeLinks(browser);
  for (const [device,width,height] of [['pc',1440,1000],['mobile',390,844],['narrow',320,844],['tablet',768,1024]]) {
    const context = await browser.newContext({viewport:{width,height}}), page = await context.newPage();
    page.on('pageerror',error=>{errors.push(error.message);console.error('BROWSER_ERROR',error.stack);});
    await page.route('https://fixture.invalid/**', route=>route.fulfill({contentType:'image/png',body:image}));
    const load = async()=>{
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
      await page.locator('.employee-list-row').first().waitFor();
    };
    const open = async(index=0)=>{await page.locator('[data-employee-id="fixture-'+index+'"]').click();await page.locator('[data-employee-profile]').waitFor();};
    const fits = async()=>{
      const overflow = await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,nodes:[...document.querySelectorAll('body *')].filter(node=>node.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(node=>[node.className,Math.round(node.getBoundingClientRect().right)])}));
      assert.ok(overflow.scroll<=overflow.width,device+' no horizontal overflow '+JSON.stringify(overflow));
    };
    const count = async(n)=>assert.equal(await page.locator('.employee-list-row').count(),n);
    const setFail = value=>page.evaluate(value=>{window.fail=value;},value);
    const file = ()=>page.locator('.employee-photo-actions input[type=file]').first().setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:image});
    {
      await load();
      await page.evaluate(()=>{
        const rpc=TaejangApp.rpc;
        TaejangApp.getAccessContext=()=>({id:'pay-manager',account_status:'active'});
        window.testPay={revision:0};
        TaejangApp.rpc=async(name,args)=>{
          if(name==='create_employee_with_pay_account'){
            window.createdWithPay=args.p_number;
            return {ok:true};
          }
          if(name!=='employee_pay_account')return rpc(name,args);
          if(args.p_employee_uuid!=='fixture-0')throw Error('wrong target');
          if(args.p_action==='save'){
            if(window.rejectPay)throw Error('synthetic refusal');
            window.testPay={revision:1,bank:args.p_bank,last_four:args.p_number.slice(-4)};
          }
          if(args.p_action==='reveal')return {...testPay,number:'0012345678'};
          return testPay;
        };
      });
      await open();
      const pay=page.locator('.employee-pay-account');
      await pay.locator('summary').click();
      await pay.getByText('계좌 등록',{exact:true}).click();
      await pay.getByLabel('급여 은행').selectOption('011');
      const accountInput=pay.getByLabel('급여 계좌번호');
      await accountInput.fill('001-234-5678');
      await page.evaluate(()=>window.rejectPay=true);
      await pay.getByText('계좌 저장').click();
      await pay.getByText(/입력은 유지/).waitFor();
      assert.equal(await accountInput.inputValue(),'001-234-5678');
      await fits();
      await pay.screenshot({path:path.join(output,device+'-pay.png')});
      await page.evaluate(()=>window.rejectPay=false);
      await pay.getByText('계좌 저장').click();
      await pay.getByText(/•••• 5678/).waitFor();
      assert.ok(!(await pay.textContent()).includes('0012345678'));
      await pay.getByText('전체 번호 보기').click();
      await pay.getByText(/0012345678/).waitFor();
      await pay.locator('summary').click();
      await pay.locator('strong').waitFor({state:'detached'});
      assert.ok(!(await pay.textContent()).includes('0012345678'));
      await page.keyboard.press('Escape');
      await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement('new'));
      await page.locator('select').filter({has:page.locator('option[value="position"]')}).selectOption('position');
      await page.getByLabel('이름',{exact:true}).fill('가상 신규직원');
      await page.getByLabel('입사일',{exact:true}).fill('2026-10-14');
      await page.getByLabel('급여 은행').selectOption('011');
      await page.getByRole('button',{name:'직원 등록',exact:true}).click();
      await page.getByText(/급여 은행과 계좌번호/).waitFor();
      await page.getByLabel('급여 계좌번호').fill('0012345678');
      await fits();
      await page.getByRole('button',{name:'직원 등록',exact:true}).click();
      await page.locator('.employee-list-row').first().waitFor();
      assert.equal(await page.evaluate(()=>window.createdWithPay),'0012345678');
      await page.evaluate(()=>TaejangApp.can=()=>false);
      await open();
      assert.equal(await pay.count(),0);
      console.log('EMPLOYEE_PAY_ACCOUNT_PASS:'+device);
    }
    // The check uses the authorized roster before the default departed-staff filter.
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(async()=>{
      const [leaver,joiner,other]=fixtureContext.employees;
      Object.assign(leaver,{full_name:'가상 김지원',hired_on:'2026-11-01',departed_on:'2026-11-30',employment_status:'departed',attendance_required:true,work_shift:'근무반 미지정'});
      Object.assign(joiner,{full_name:'가상 이현수',hired_on:'2026-11-16',work_shift:'오전반'});
      Object.assign(other,{full_name:joiner.full_name,hired_on:'2026-10-31',departed_on:'2099-01-01'});
      fixtureContext.employees=[leaver,joiner,other];
      window.lifecycleActor={id:'qa-manager',account_status:'active'};
      TaejangApp.getAccessContext=()=>lifecycleActor;
      const rpc=TaejangApp.rpc;
      TaejangApp.rpc=async(name,args)=>{
        if(name!=='payroll_month_end_checks')return rpc(name,args);
        calls.push({name,args});
        if(fail==='payroll')throw Error('합성 급여 조회 실패');
        if(fail==='defer')await new Promise(resolve=>{window.releaseChecks=resolve;});
        const person=e=>({employee_id:e.employee_id,name:e.full_name});
        return {month:'2026-11-01',through:'2026-11-30',staff_through:'2026-11-30',
          unconfirmed_dates:[],monthly_holds:[],missing_leave:[person(joiner)],missing_deductions:[person(leaver),person(other)]};
      };
      await TaejangEmployeeManagement.openEmployeeManagement();
    });
    const lifecycle=page.locator('.employee-lifecycle');
    await lifecycle.locator('summary').click();
    const month=lifecycle.locator('input[type=month]');
    const query=lifecycle.getByRole('button',{name:'조회',exact:true});
    const checks=()=>page.evaluate(()=>calls.filter(c=>c.name==='payroll_month_end_checks').map(c=>c.args));
    await month.fill('2099-01');
    await query.click();
    assert.match(await lifecycle.innerText(),/퇴사 예정 2099-01-01/);
    await month.fill('2026-11');
    assert.equal(await lifecycle.locator('.employee-lifecycle-row').count(),0);
    assert.deepEqual(await checks(),[]);
    await setFail('payroll');
    await query.click();
    await lifecycle.getByText(/월 마감 조회 실패/).first().waitFor();
    assert.doesNotMatch(await lifecycle.innerText(),/공제 설정 공백|연차 미등록/);
    await setFail('');
    await query.click();
    const lifecycleRows=lifecycle.locator('.employee-lifecycle-row');
    const leaver=lifecycleRows.filter({hasText:'가상 김지원'});
    const joiner=lifecycleRows.filter({hasText:'가상 이현수'});
    await joiner.getByText(/연차 미등록/).first().waitFor();
    assert.equal(await lifecycleRows.count(),2);
    assert.match(await leaver.innerText(),/퇴사 · 계정 활성/);
    assert.match(await leaver.innerText(),/공제 설정 공백/);
    assert.match(await leaver.innerText(),/인계 직접 확인/);
    assert.match(await joiner.innerText(),/근무 배정 확인/);
    assert.doesNotMatch(await joiner.innerText(),/공제 설정 공백|인계 직접 확인/);
    assert.deepEqual(await checks(),[{p_month:'2026-11-01'},{p_month:'2026-11-01'}]);
    assert.equal(await page.evaluate(()=>calls.some(c=>c.name==='get_employee_leave_admin_context')),false,'checking does not accrue leave');
    await fits();
    assert.ok(await lifecycle.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await lifecycle.screenshot({path:path.join(output,'lifecycle-'+width+'.png')});
    await leaver.getByRole('button',{name:/인사카드 열기/}).click();
    await page.locator('[data-employee-profile="fixture-0"] [data-employee-heading]').filter({hasText:'가상 김지원'}).waitFor();
    await page.keyboard.press('Escape');
    await setFail('defer');
    await query.click();
    await page.waitForFunction(()=>typeof releaseChecks==='function');
    await page.evaluate(()=>{
      const can=TaejangApp.can;
      TaejangApp.can=key=>key!=='payroll.manage'&&can(key);
      document.dispatchEvent(new Event('taejang-menu-authority-changed'));
      releaseChecks();
    });
    assert.doesNotMatch(await lifecycle.innerText(),/공제 설정 공백|연차 미등록/,'late results cannot restore payroll after revocation');
    await query.click();
    await lifecycle.getByText(/급여 조회 권한 없음/).first().waitFor();
    assert.equal((await checks()).length,3);
    assert.doesNotMatch(await lifecycle.innerText(),/공제 설정 공백|연차 미등록/);
    for(const change of ['route','simulation','user']){
      await page.evaluate(async()=>{
        fixtureRoute='operations_manager';
        window.lifecycleActor={id:'qa-manager',account_status:'active'};
        TaejangApp.can=()=>true;
        window.releaseChecks=null;
        await TaejangEmployeeManagement.openEmployeeManagement();
      });
      await lifecycle.locator('summary').click();
      await month.fill('2026-11');
      await setFail(change==='route'?'':'defer');
      await query.click();
      if(change==='route')await joiner.getByText(/연차 미등록/).first().waitFor();
      else await page.waitForFunction(()=>typeof releaseChecks==='function');
      await page.evaluate(change=>{
        if(change==='route')fixtureRoute='department_lead';
        if(change==='simulation')lifecycleActor.role_simulation={active:true};
        if(change==='user')lifecycleActor.id='different-manager';
        document.dispatchEvent(new Event('taejang-app-ready'));
        releaseChecks?.();
      },change);
      assert.equal(await lifecycle.count(),0,change+' cannot retain or repopulate the previous lifecycle panel');
    }
    // A task lead heads their own shift, retaining the displayed position.
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(async()=>{
      const positions=[
        {id:'lead',code:'task_field_lead',name:'업무반장',sort_order:60},
        {id:'worker',code:'general_worker',name:'일반 근로자',sort_order:90},
        {id:'manager',code:'field_manager',name:'현장 관리자',sort_order:70}
      ];
      fixtureContext.positions=positions;
      fixtureContext.employees=['worker','worker','lead','lead','manager'].map((id,i)=>({
        ...fixtureContext.employees[i],position_id:id,position_name:positions.find(p=>p.id===id).name,
        work_shift:['오전반','오후반','오후반','오전반','오전반'][i]
      }));
      await TaejangEmployeeManagement.openEmployeeManagement();
    });
    const shiftGroups=page.locator('.employee-list-shift');
    const rowIds=locator=>locator.locator('.employee-list-row').evaluateAll(rows=>rows.map(row=>row.dataset.employeeId));
    assert.deepEqual(await shiftGroups.locator('h3').allTextContents(),['일반 근로자 · 오전반','일반 근로자 · 오후반']);
    assert.deepEqual(await rowIds(shiftGroups.nth(0)),['fixture-3','fixture-0']);
    assert.deepEqual(await rowIds(shiftGroups.nth(1)),['fixture-2','fixture-1']);
    assert.equal((await rowIds(page))[0],'fixture-4');
    assert.equal(await shiftGroups.getByText('업무반장',{exact:true}).count(),2);
    await fits();
    await page.getByPlaceholder('이름, 직원번호 또는 부서').fill('업무반장');
    assert.deepEqual(await rowIds(page),['fixture-3','fixture-2']);
    await page.getByLabel('정렬',{exact:true}).selectOption('employee_asc');
    assert.deepEqual(await rowIds(page),['fixture-2','fixture-3']);
    // Use real shell routes with synthetic data, including a grant without directory access.
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(()=>{
      document.querySelector('aside').innerHTML='<nav id="app-nav"></nav>';
      document.querySelector('.app-topbar').insertAdjacentHTML('beforeend','<span id="desktop-user-label"></span><button id="desktop-logout-button"></button>');
      history.replaceState({},'', '?view=employee.manage');
      TaejangApp.getContext=()=>({});
      const rpc=TaejangApp.rpc;
      TaejangApp.rpc=async(name,args)=>{
        if(name==='get_employee_support_assignments')return {workers:[],assistants:[]};
        if(['list_employee_signup_requests','get_employee_signup_approval_options','list_existing_employee_signup_candidates'].includes(name))return [];
        return rpc(name,args);
      };
    });
    for(const name of ['platform-navigation-registry','phase-c-account-approval','dashboard-shell'])
      await page.addScriptTag({url:(preview || 'http://127.0.0.1:'+server.address().port)+'/app/assets/'+name+'.js'});
    await page.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:fixtureRoute,label:'QA'}})));
    const actionButton=name=>page.locator('.employee-toolbar').getByRole('button',{name,exact:true});
    await actionButton('+ 직원 등록').waitFor();
    for(const key of ['employee.new','employee.support_assignments','account.approval'])
      assert.equal(await page.locator('#app-nav [data-menu-key="'+key+'"]').count(),0);
    await fits();
    await actionButton('+ 직원 등록').click();
    await actionButton('← 직원 목록').click();
    await actionButton('근로지원인 매칭').click();
    await page.getByRole('dialog',{name:'근로지원인 매칭'}).waitFor();
    await page.keyboard.press('Escape');
    await actionButton('직원앱 가입 승인').click();
    await page.getByText('현재 승인할 신입 가입 요청이 없습니다.').waitFor();
    assert.equal(await page.locator('#app-nav [aria-current="page"]').getAttribute('data-menu-key'),'employee.manage');
    await page.evaluate(async()=>{
      TaejangApp.can=code=>code==='employee.view_all'||code==='account.approve';
      await TaejangDashboard.openMenu('employee.manage');
    });
    assert.equal(await actionButton('직원앱 가입 승인').count(),0);
    assert.equal(await actionButton('+ 직원 등록').count(),0);
    await page.evaluate(async()=>{
      TaejangApp.can=code=>code==='employee.onboard';
      window.fixtureRoute='promotion_lead';
      await TaejangDashboard.render();
    });
    await actionButton('직원앱 가입 승인').waitFor();
    assert.equal(await page.locator('.employee-list-row').count(),0);
    console.log('EMPLOYEE_ACTIONS_PASS:'+device);
    // Same names must not link records. The edit control must preserve a blank HR value.
    await load();
    await page.evaluate(async () => {
      Object.assign(fixtureContext.employees[0],{department_id:null,department_name:null,org_units:['포장팀','물류팀']});
      await TaejangEmployeeManagement.openEmployeeManagement();
    });
    const lookup=page.getByRole('searchbox',{name:'직원 검색'});
    await lookup.fill('물류팀');
    const departmentTab=page.getByRole('button',{name:'부서 확인 1',exact:true});
    await departmentTab.click();
    assert.equal(await departmentTab.getAttribute('aria-pressed'),'true');
    await page.locator('.employee-list-row').getByText('주부서 미지정',{exact:true}).waitFor();
    await fits();
    await count(1);
    await open(0);
    await page.getByText('포장팀 · 물류팀',{exact:true}).first().waitFor();
    const basicCard=page.locator('.employee-section-basic');
    await basicCard.getByRole('button',{name:'수정',exact:true}).click();
    const primary=basicCard.getByRole('combobox',{name:'부서',exact:true});
    assert.equal(await primary.inputValue(),'');
    await basicCard.getByRole('button',{name:'포장팀 주부서로 선택'}).click();
    assert.equal(await primary.inputValue(),'dept');
    await fits();
    await basicCard.getByRole('button',{name:'취소',exact:true}).click();
    assert.equal(await page.evaluate(()=>fixtureContext.employees[0].department_id),null);
    // Support management uses the same authorized employee roster entry.
    await load();
    await page.evaluate(()=>{
      const original=TaejangApp.rpc;
      const support={workers:[
        {id:'w1',name:'가상 대상 1',shift:'오전반',assistant_id:null},
        {id:'w2',name:'가상 대상 2',shift:'오후반',assistant_id:'a1'}
      ],assistants:[{id:'a1',name:'가상 지원인',shift:'오전반',concurrent:true}]};
      TaejangApp.rpc=async(name,args)=>{
        if(name==='get_employee_support_assignments')return structuredClone(support);
        if(name==='save_employee_support_assignment'){
          const worker=support.workers.find(w=>w.id===args.p_worker_id);
          if(worker.assistant_id!==args.p_expected_assistant_id)throw Error('SUPPORT_ASSIGNMENT_STALE');
          worker.assistant_id=args.p_assistant_id;
          return structuredClone(support);
        }
        return original(name,args);
      };
    });
    await page.getByRole('button',{name:'근로지원인 매칭',exact:true}).click();
    const supportDialog=page.getByRole('dialog',{name:'근로지원인 매칭'});
    await supportDialog.getByLabel('가상 대상 1 담당 근로지원인').selectOption('a1');
    await supportDialog.locator('.employee-support-row').first().getByRole('button',{name:'저장'}).click();
    await supportDialog.getByText('가상 대상 1 담당 근로지원인을 저장했습니다.',{exact:true}).waitFor();
    assert.match(await supportDialog.innerText(),/가상 지원인.*2\/3명/);
    await fits();
    await supportDialog.getByRole('button',{name:'닫기',exact:true}).click();
    await page.getByRole('button',{name:'근로지원인 매칭',exact:true}).click();
    assert.equal(await supportDialog.getByLabel('가상 대상 1 담당 근로지원인').inputValue(),'a1');
    await supportDialog.getByLabel('가상 대상 1 담당 근로지원인').selectOption('');
    await supportDialog.locator('.employee-support-row').first().getByRole('button',{name:'저장'}).click();
    await supportDialog.getByText('가상 대상 1 담당 근로지원인을 저장했습니다.',{exact:true}).waitFor();
    await supportDialog.getByRole('button',{name:'닫기',exact:true}).click();
    console.log('EMPLOYEE_SUPPORT_ASSIGNMENTS_PASS:'+device);
    // Independent matching menu: a delegated lead never loads the employee master.
    await page.evaluate(()=>{
      fixtureRoute='promotion_lead';
      window.TaejangMenuAuthority={allowed:(key,base)=>key==='employee.support_assignments'?true:base};
      const prior=TaejangApp.rpc;
      window.matchCalls=[];
      TaejangApp.rpc=async(name,...args)=>{matchCalls.push(name);return prior(name,...args);};
      TaejangEmployeeManagement.openSupportWorkspace();
    });
    await supportDialog.getByLabel('가상 대상 1 담당 근로지원인').waitFor();
    assert.deepEqual(await page.evaluate(()=>matchCalls),['get_employee_support_assignments']);
    await page.evaluate(()=>{
      TaejangMenuAuthority.allowed=(key,base)=>key==='employee.support_assignments'?false:base;
      document.dispatchEvent(new Event('taejang-menu-authority-changed'));
    });
    await supportDialog.waitFor({state:'detached'});
    await page.getByRole('button',{name:'근로지원인 매칭 열기'}).click();
    assert.equal(await supportDialog.count(),0);
    console.log('EMPLOYEE_SUPPORT_DELEGATION_PASS:'+device);
    // The release center is role-scoped and preview mode has no write RPC.
    await page.evaluate(async()=>{
      const app=TaejangApp;
      app.getAccessContext=()=>({id:'fixture-lead',account_status:'active',actual_roles:['promotion_lead']});
      app.rpc=async name=>{matchCalls.push(name);throw Error('unexpected preview RPC');};
      window.TaejangMenuAuthority={allowed:(key,base)=>key==='employee.support_assignments'||base};
      window.TaejangDashboard={openMenu:key=>{window.chosenMenu=key;}};
      const mod=await import('/app/assets/erp-update-center.mjs');
      await mod.mountUpdateCenter(document.getElementById('dashboard-main'));
    });
    await page.getByText('직원 기본정보 및 인턴 구분 확인',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'조치 완료 보고'}).first().isEnabled(),false);
    assert.equal(await page.getByRole('button',{name:'업무지시 작성'}).count(),0);
    await page.getByRole('button',{name:'근로지원인 매칭 열기'}).click();
    assert.equal(await page.evaluate(()=>chosenMenu),'employee.support_assignments');
    await page.getByRole('button',{name:'전체 기록'}).click();
    assert.ok(await page.locator('[data-erp-update-key]').count()>=4);
    assert.deepEqual(await page.evaluate(()=>matchCalls),['get_employee_support_assignments']);
    await fits();
    console.log('ERP_UPDATE_PREVIEW_PASS:'+device);

    // Missing roster options must not silently substitute an active department or position.
    await load();
    await page.addScriptTag({url:(preview || 'http://127.0.0.1:'+server.address().port)+'/app/assets/issue-146-end-to-end.js'});
    await page.evaluate(async()=>{
      window.accountProbe={reads:0,writes:[],mode:'deny'};
      window.prompt=()=>'가상 변경 사유';
      window.confirm=()=>true;
      const original=TaejangApp.rpc;
      TaejangApp.rpc=async(name,args)=>{
        if(name==='get_archived_employee_management')return [{id:'past',full_name:'가상 보관 직원'}];
        if(name==='get_operations_account_management'){
          accountProbe.reads++;
          if(accountProbe.readError) throw Error('합성 목록 조회 실패');
          const data={profiles:[
            {id:'p',display_name:'가상 직원',account_status:'active',department_id:'old',position_id:'retired',roles:['worker'],linked_employee_uuid:'linked'},
            {id:'pending',display_name:'가상 승인 대기',account_status:'pending',position_id:'pos1',roles:[]}
          ],employees:[{id:'linked',linked_profile_id:'p'},{id:'new'}],
          departments:[{id:'team',name:'운영팀'}],positions:[{id:'pos1',name:'사원'},{id:'pos2',name:'팀장'}],
          roles:[{code:'worker',name:'직원'},{code:'lead',name:'팀장'}],can_manage_roles:true};
          if(accountProbe.saved)Object.assign(data.profiles[0],{department_id:'team',position_id:'pos2'});
          if(accountProbe.conflict){
            data.profiles[0].roles=[];
            data.profiles[1].linked_employee_uuid='other';
            data.profiles.reverse();
          }
          return data;
        }
        if(!['assign_profile_organization','set_profile_roles','restore_employee','link_employee_account','unlink_employee_account'].includes(name))return original(name,args);
        accountProbe.writes.push({name,args});
        if(accountProbe.mode==='wait')return new Promise(resolve=>{accountProbe.finish=resolve;});
        if(accountProbe.mode==='missing')return null;
        return {ok:false,code:'FORBIDDEN'};
      };
      await TaejangIssue146.openOperationsSafety();
    });
    const accountButton=name=>page.getByRole('button',{name,exact:true}).first();
    const accountSelect=name=>page.getByRole('combobox',{name,exact:true}).first();
    const orgSave=accountButton('소속·직책 저장'),roleSave=accountButton('운영 역할 저장');
    const dept=accountSelect('부서'),position=accountSelect('직책');
    assert.equal(await dept.locator('option:checked').innerText(),'기존 부서 확인 필요');
    assert.equal(await position.locator('option:checked').innerText(),'기존 직책 확인 필요');
    await orgSave.click();
    await position.selectOption('pos2');
    await orgSave.click();
    assert.equal(await page.evaluate(()=>accountProbe.writes.length),0);
    await dept.selectOption('team');
    await orgSave.click();
    assert.equal(await page.evaluate(()=>alerts.at(-1).includes('거절')),true);
    assert.deepEqual(await page.evaluate(()=>accountProbe.writes[0].args),
      {p_target_profile_id:'p',p_department_id:'team',p_position_id:'pos2',p_reason_summary:'가상 변경 사유'});
    await page.evaluate(()=>{accountProbe.mode='missing';});
    const lead=page.getByRole('checkbox',{name:'팀장'}).first();
    await lead.check(); await roleSave.click();
    assert.equal(await page.evaluate(()=>alerts.at(-1).includes('저장 결과')),true);
    assert.deepEqual(await page.evaluate(()=>accountProbe.writes[1].args.p_role_codes),['worker','lead']);
    await accountButton('직원 복원').click();
    await accountButton('계정 연결 해제').click();
    await page.locator('select').filter({hasText:'연결할 계정 선택'}).selectOption('pending');
    await accountButton('이 계정과 연결').click();
    assert.deepEqual(await page.evaluate(()=>accountProbe.writes.slice(2).map(w=>w.name)),
      ['restore_employee','unlink_employee_account','link_employee_account']);
    assert.equal(await page.evaluate(()=>accountProbe.reads),1);
    assert.equal(await dept.inputValue(),'team'); assert.equal(await position.inputValue(),'pos2');
    assert.equal(await lead.isChecked(),true);
    assert.equal(await page.locator('[aria-label="계정 상태"]').last().isDisabled(),true);
    await page.evaluate(()=>{accountProbe.mode='wait';});
    await orgSave.evaluate(btn=>{btn.click();btn.click();});
    assert.equal(await roleSave.isDisabled(),true);
    assert.equal(await page.evaluate(()=>accountProbe.writes.length),6);
    await page.evaluate(()=>{accountProbe.saved=true;accountProbe.finish({ok:true});});
    await page.waitForFunction(()=>accountProbe.reads===2);
    const linkSelect=page.locator('select').filter({hasText:'연결할 계정 선택'});
    assert.equal(await lead.isChecked(),true);
    assert.equal(await linkSelect.inputValue(),'pending');
    assert.match(await roleSave.textContent(),/미저장/);
    assert.doesNotMatch(await orgSave.textContent(),/미저장/);
    assert.equal(await orgSave.evaluate(btn=>btn===document.activeElement),true);
    await lead.uncheck();
    assert.doesNotMatch(await roleSave.textContent(),/미저장/);
    await lead.check();
    await fits();
    await roleSave.locator('xpath=ancestor::article[1]').screenshot({path:path.join(output,device+'-pending-selection.png')});

    // Retrying a failed read must not repeat the write. Other edits stay on their own account.
    await accountSelect('계정 상태').selectOption('suspended');
    await page.getByRole('combobox',{name:'부서',exact:true}).last().selectOption('team');
    await accountButton('직원 복원').click();
    await page.evaluate(()=>{accountProbe.readError=true;accountProbe.finish({ok:true});});
    await page.getByText('저장은 완료됐지만 목록을 다시 불러오지 못했습니다.').waitFor();
    await page.evaluate(()=>{accountProbe.readError=false;});
    await accountButton('목록 다시 불러오기').click();
    await roleSave.waitFor();
    assert.equal(await page.evaluate(()=>accountProbe.writes.length),7);
    assert.equal(await lead.isChecked(),true);
    assert.equal(await accountSelect('계정 상태').inputValue(),'suspended');
    assert.equal(await linkSelect.inputValue(),'pending');
    const departments=page.getByRole('combobox',{name:'부서',exact:true});
    assert.equal(await departments.last().inputValue(),'team');

    // A changed role baseline or a newly linked account must not be overwritten.
    await accountButton('직원 복원').click();
    await page.evaluate(()=>{accountProbe.conflict=true;accountProbe.finish({ok:true});});
    await page.waitForFunction(()=>alerts.at(-1)?.includes('미저장 항목 3건'));
    assert.equal(await linkSelect.inputValue(),'');
    assert.equal(await dept.inputValue(),'');
    assert.equal(await page.locator('.issue146-checkboxes input:checked').count(),0);
    assert.equal(await page.locator('select[aria-label="계정 상태"]').last().inputValue(),'suspended');
    assert.equal(await page.evaluate(()=>accountProbe.writes.length),8);
    await roleSave.click();
    await page.evaluate(async()=>{await TaejangEmployeeManagement.openEmployeeManagement();accountProbe.finish({ok:true});});
    await page.locator('.employee-list-row').first().waitFor();
    assert.equal(await page.evaluate(()=>accountProbe.reads),5,'late save cannot reopen the account screen');
    console.log('ACCOUNT_SAVE_RECOVERY_PASS:'+device);
    // An HTTP success is not necessarily a saved edit. Late requests must not
    // replace a different profile, even if it is another edit of the same ID.
    for (const mode of ['team','direct','late-write','late-read']) {
      await load();
      await page.evaluate(async mode=>{
        const direct=mode==='direct';
        window.fixtureRoute=direct?'promotion_lead':'department_lead';
        fixtureContext.access_level=direct?'promotion_lead_global':'team_lead';
        fixtureContext.can_manage_sensitive_identity=false;
        fixtureContext.employees[0].can_edit_basic=true;
        fixtureContext.employees[0].updated_at='2026-10-15T00:00:00Z';
        window.confirm=()=>true;
        await TaejangEmployeeManagement.openEmployeeManagement();
        const original=TaejangApp.rpc;
        window.editProbe={reads:0,writes:[]};
        const hold=()=>new Promise(resolve=>{editProbe.release=resolve;});
        TaejangApp.rpc=async(name,args)=>{
          if(name==='get_employee_management_context'){
            editProbe.reads++;
            if(mode==='late-read')await hold();
          }
          if(name==='update_employee_field_audit_basic'||name==='submit_employee_change_request'){
            editProbe.writes.push(name);
            if(mode==='late-write')await hold();
            if(mode.startsWith('late'))return {ok:true};
            return {ok:false,code:direct?'FORBIDDEN':'REJECTED'};
          }
          return original(name,args);
        };
      },mode);
      const editor=page.locator('[data-employee-edit-form]');
      const name=editor.getByLabel('이름',{exact:true});
      async function startEdit(index,value) {
        await open(index);
        await page.getByRole('button',{name:'수정',exact:true}).click();
        await name.fill(value);
      }
      await startEdit(0,'수정 중인 직원');
      await editor.evaluate(form=>{form.requestSubmit();form.requestSubmit();});
      if(mode.startsWith('late')){
        await page.waitForFunction(()=>editProbe.release);
        await page.getByRole('button',{name:'← 직원 목록',exact:true}).click();
        await startEdit(mode==='late-read'?0:1,'새 창 입력 보존');
        await page.evaluate(async()=>{
          editProbe.release();
          await new Promise(resolve=>requestAnimationFrame(resolve));
        });
        assert.equal(await name.inputValue(),'새 창 입력 보존');
      }else{
        const feedback=editor.getByRole('alert').filter({hasText:/입력한 내용/});
        await feedback.waitFor();
        assert.match(await feedback.innerText(),mode==='direct'?/운영총괄/:/다시 시도/);
        assert.ok(await editor.locator('button[type=submit]').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
        assert.equal(await name.inputValue(),'수정 중인 직원');
        assert.equal(await editor.locator('button[type=submit]').isEnabled(),true);
        await fits();
        await page.screenshot({path:path.join(output,device+'-'+mode+'-rejected.png')});
      }
      assert.deepEqual(await page.evaluate(()=>[editProbe.reads,editProbe.writes]),
        [mode==='late-read'?1:0,[mode==='direct'?'update_employee_field_audit_basic':'submit_employee_change_request']]);
    }
    console.log('EMPLOYEE_EDIT_RECOVERY_PASS:'+device);
    await load();
    await page.evaluate(async()=>{
      fixtureContext.change_requests=[{id:'edit',status:'pending',request_type:'employee_update',requested_changes:{full_name:'가상 직원'}}];
      fixtureContext.self_service_contact_requests=[{id:'contact',kind:'employee_contact',status:'pending',request_type:'contact_update',proposed_phone:'010-0000-0000'}];
      const original=TaejangApp.rpc;
      window.prompt=()=>'합성 검수 사유';
      window.decisions=[];
      TaejangApp.rpc=(name,args)=>{
        if(!name.startsWith('review_employee'))return original(name,args);
        decisions.push([name,args.p_request_id,args.p_action]);
        return new Promise(resolve=>{window.finishDecision=resolve;});
      };
      await TaejangEmployeeManagement.openEmployeeManagement();
      document.querySelector('.employee-request-grid').closest('details').open=true;
    });
    const requests=page.locator('.employee-request-grid article');
    const decide=card=>card.evaluate(node=>{
      const [approve,change,reject]=node.querySelectorAll('button');
      approve.click();change.click();reject.click();
    });
    assert.deepEqual(await requests.locator('h3').allTextContents(),['직원정보 수정','연락처 변경']);
    await decide(requests.first());
    assert.equal(await requests.first().locator('button:enabled').count(),0);
    assert.equal(await requests.last().locator('button:enabled').count(),3);
    await page.evaluate(()=>finishDecision({ok:false}));
    assert.equal(await requests.first().locator('button:enabled').count(),3);
    await decide(requests.last());
    await requests.last().scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(output,device+'-pending-request.png')});
    await page.evaluate(()=>{window.fail='refresh';fixtureContext.self_service_contact_requests=[];finishDecision({ok:true});});
    await requests.last().getByText('승인 완료 · 목록 조회 실패',{exact:true}).waitFor();
    await requests.last().getByRole('button',{name:'목록 다시 조회'}).click();
    await page.locator('.employee-list-row').first().waitFor();
    assert.equal(await requests.count(),1);
    assert.deepEqual(await page.evaluate(()=>decisions),[
      ['review_employee_change_request','edit','approve'],['review_employee_contact_change_request','contact','approve']
    ]);
    console.log('EMPLOYEE_REVIEW_GUARD_PASS:'+device);
    // Opening multiple employee records must not refetch the entire directory.
    await load();
    const directoryReads=()=>page.evaluate(()=>calls.filter(c=>c.name==='get_employee_management_context').length);
    const initialReads=await directoryReads();
    for (const i of [0,1,0]) {
      await open(i);
      await page.locator('[data-ops-employee-tools]').waitFor({state:'attached'});
      await page.locator('.employee-section-record > summary').click();
      await page.getByText('기존 변경 이력·직원 관리 도구',{exact:true}).click();
      if (i===1) {
        const actions=page.locator('[data-employee-record-actions]');
        assert.deepEqual(await actions.locator('button').allTextContents(),['변경 이력','직원 삭제']);
        await actions.evaluate(el=>el.scrollIntoView({block:'center'}));
        const remove=actions.locator('[data-ops-delete-employee]');
        await remove.hover();
        assert.equal(await remove.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(156, 47, 47)','hover keeps the warning color');
        await fits();
        await page.screenshot({path:path.join(output,device+'-history-tools.png')});
      }
      await page.getByRole('button',{name:'변경 이력',exact:true}).click();
      assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='get_target_audit_trail').at(-1).args.p_target_id),'fixture-'+i);
      await page.getByRole('button',{name:'← 직원 목록',exact:true}).click();
    }
    assert.equal(await directoryReads(),initialReads,'history tools reuse the displayed record');
    await open(0);
    await page.locator('.employee-section-record > summary').click();
    await page.getByText('기존 변경 이력·직원 관리 도구',{exact:true}).click();
    await page.evaluate(()=>{
      fixtureContext.employees[0].protected=true;
      window.confirm=()=>{window.confirmedProtected=true;return false;};
    });
    await page.getByRole('button',{name:'직원 삭제',exact:true}).click();
    assert.equal(await directoryReads(),initialReads+1,'delete rechecks the latest protection status');
    assert.equal(await page.evaluate(()=>!!window.confirmedProtected || calls.some(c=>c.name==='archive_employee')),false);
    await page.getByRole('button',{name:'← 직원 목록',exact:true}).click();
    console.log('EMPLOYEE_DIRECTORY_REUSE_PASS:'+device);
    await load(); await count(49); await fits();
    const reviewDeparture=page.getByRole('button',{name:/가상직원 49 계정 확인/});
    await reviewDeparture.waitFor();
    await page.screenshot({path:path.join(output, device+'-departure-warning.png')});
    await reviewDeparture.click();
    await page.locator('[data-employee-profile="fixture-48"] .employee-section-account[open]').waitFor();
    await page.getByText('퇴사 기록에 활성 계정이 연결돼 있습니다.',{exact:false}).waitFor();
    await fits();
    await page.keyboard.press('Escape');
    await count(49);
    assert.equal(await reviewDeparture.evaluate(node=>node===document.activeElement),true);
    assert.equal(await page.evaluate(()=>calls.some(c=>c.name==='change_account_status')),false);
    await page.evaluate(async()=>{
      fixtureContext.employees[48].linked_profile.account_status='departed';
      await TaejangEmployeeManagement.openEmployeeManagement();
    });
    await count(49);
    assert.equal(await page.locator('.employee-departure-alert').count(),0,'resolved departures clear the alert');
    await load();
    const employeeContextCalls = await page.evaluate(() => calls.filter(call => call.name === 'get_employee_management_context').length);
    await page.getByRole('button', {name:'조직도 보기',exact:true}).click();
    const chart = page.locator('.employee-management .dashboard-section');
    await chart.getByRole('heading',{name:'부서 및 직책',exact:true}).waitFor();
    const representative = chart.locator('article').first();
    assert.equal(await representative.locator('h3').innerText(),'경영진');
    await representative.getByText('가상직원 13',{exact:true}).waitFor();
    await representative.getByText('대표이사',{exact:true}).waitFor();
    await chart.getByRole('heading',{name:'포장팀',exact:true}).waitFor();
    await chart.getByRole('button',{name:'조직도 편집'}).click();
    await chart.getByRole('button',{name:'직원 넣기'}).last().click();
    const assign=chart.getByRole('dialog');
    await assign.getByLabel('근무지').selectOption('site');
    await assign.getByRole('button',{name:'취소'}).click();
    await chart.getByRole('button',{name:'편집 마치기'}).click();
    assert.equal(await chart.locator('li').count(),49,device+' current roster only');
    assert.doesNotMatch(await chart.innerText(),/가상직원 49|synthetic@example\.test|TJ-000001/,device+' no departed or private metadata');
    await fits();
    await page.getByRole('button',{name:'← 직원 목록',exact:true}).click(); await count(49);
    assert.equal(await page.evaluate(() => calls.filter(call => call.name === 'get_employee_management_context').length),employeeContextCalls);

    // The chart uses person IDs and independent placements. Never pair homonyms
    // by name, infer departures from a site filter or rewrite another assignment.
    await load();
    await page.evaluate(()=>{
      const original=TaejangApp.rpc;
      const people=[
        {id:'advisor',name:'외부 고문'},
        {id:'new',name:'가상 직원',position_name:'인턴',worksite_id:'farm'},
        {id:'existing',name:'가상 직원',position_name:'팀장',worksite_id:'office'},
        {id:'dual',name:'겸직 직원',position_name:'부장',worksite_id:'office'},
        {id:'other',name:'다른 근무지',position_name:'사원',worksite_id:'farm'}
      ];
      const placements=[
        {id:'p1',person_id:'existing',unit_id:'ops',site_id:'farm',title:'사원',sort_order:10,remote_work:true,revision:7},
        {id:'p2',person_id:'dual',unit_id:'ops',site_id:'office',title:'운영팀장',concurrent_work_assistant:true},
        {id:'p3',person_id:'dual',unit_id:'pr',site_id:'office',title:'홍보팀장'},
        {id:'p4',person_id:'other',unit_id:'ops',site_id:'farm',title:'사원'}
      ];
      window.chartWrites=[];
      window.editChart=true;
      TaejangApp.rpc=async(name,args)=>{
        if(name==='get_employee_org_chart')return {
          can_edit:editChart,people:editChart?people:[],
          sites:[{id:'office',name:'창원 본사'},{id:'farm',name:'진전면 농장'}],
          units:[{id:'ops',kind:'team',name:'운영팀'},{id:'pr',kind:'team',name:'홍보팀'}],
          placements:placements.map(p=>({...p,full_name:people.find(e=>e.id===p.person_id).name}))
        };
        if(name!=='save_employee_org_chart')return original(name,args);
        chartWrites.push(args);
        const values=args.p_values;
        if(args.p_action==='add')placements.push({...values,id:'p5'});
        else Object.assign(placements.find(p=>p.id===values.id),values);
      };
    });
    const enterChart=()=>page.getByRole('button',{name:'조직도 보기',exact:true}).click();
    await enterChart();
    await chart.getByRole('button',{name:'전체 근무지 배치 확인 2명'}).click();
    const review=chart.locator('.org-review');
    await review.getByText('전체 근무지 배치 확인 2명',{exact:true}).waitFor();
    assert.doesNotMatch(await review.innerText(),/겸직 직원|다른 근무지/);
    await chart.locator('.org-filters select').selectOption('office');
    assert.equal(await review.locator('.org-person').count(),2);
    await fits();
    await chart.locator('.org-filters').evaluate(n=>n.scrollIntoView({block:'start'}));
    await page.screenshot({path:path.join(output,'placements-'+device+'.png')});
    await review.getByRole('button',{name:'배치하기'}).click();
    assert.equal(await assign.getByLabel('구성원').inputValue(),'new');
    assert.equal(await assign.getByLabel('직책').inputValue(),'인턴');
    assert.equal(await assign.getByLabel(/^근무지/).inputValue(),'farm');
    await assign.getByRole('button',{name:'저장'}).click();
    assert.equal(await page.evaluate(()=>chartWrites.length),0,'department required');
    await assign.getByLabel('부서').selectOption('pr');
    await assign.getByRole('button',{name:'저장'}).click();
    await review.getByText('전체 근무지 배치 확인 1명',{exact:true}).waitFor();
    await review.getByRole('button',{name:'변경 검토'}).click();
    assert.equal(await assign.getByLabel('구성원').inputValue(),'existing');
    assert.equal(await assign.getByLabel('직책').inputValue(),'팀장');
    assert.equal(await assign.getByLabel(/^근무지/).inputValue(),'office');
    await assign.getByRole('button',{name:'취소'}).click();
    assert.equal(await page.evaluate(()=>chartWrites.length),1,'cancel does not change placement');
    await review.getByRole('button',{name:'변경 검토'}).click();
    await assign.getByRole('button',{name:'저장'}).click();
    await review.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>chartWrites.map(({p_action,p_values:v})=>
      [p_action,v.person_id,v.unit_id,v.title,v.site_id,v.lead,v.remote_work,v.revision??null])),[
      ['add','new','pr','인턴','farm',false,false,null],['edit','existing','ops','팀장','office',true,true,7]
    ]);
    assert.equal(await chart.getByText('겸직',{exact:true}).count(),2);
    await chart.getByText('근로지원인',{exact:true}).waitFor();
    await chart.getByRole('button',{name:'← 직원 목록',exact:true}).click();
    await page.evaluate(()=>{window.editChart=false;});
    await enterChart();
    await chart.getByRole('heading',{name:'운영팀'}).waitFor();
    assert.equal(await chart.locator('.org-review, .org-row-actions').count(),0);
    assert.equal(await chart.getByRole('button',{name:'조직도 편집'}).count(),0);
    console.log('EMPLOYEE_PLACEMENT_REVIEW_PASS:'+device);
    await load();
    await page.locator('[data-employee-id="fixture-2"]').evaluate(node=>window.originalEmployeeTrigger=node);
    await open(2);
    const record=page.locator('dialog.erp-employee-review[open]');await record.waitFor();
    await record.locator('.employee-section-basic .employee-work-summary dd').getByText('미등록',{exact:true}).waitFor();
    const bounds=await record.boundingBox();assert.ok(bounds&&bounds.x+bounds.width>=width-1&&(width<=700?bounds.x<1:bounds.x>0),device+' employee record bounds');
    await page.keyboard.press('Escape');await record.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>document.activeElement===originalEmployeeTrigger),true,device+' same list row restored');
    const initialPhoto=page.locator('[data-employee-id="fixture-2"]');
    await initialPhoto.scrollIntoViewIfNeeded();
    await initialPhoto.locator('img').waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-employee-id="fixture-2"] img')?.naturalWidth>0);
    assert.deepEqual(await page.evaluate(()=>[...objects].filter(([path])=>path.endsWith('.display-v1.jpg')).map(([path,blob])=>[path,blob.type,blob.size<=48*1024])),[
      ['fixture-2/profile/existing.png.display-v1.jpg','image/jpeg',true]
    ],'registered photo gets a small derivative inside the private bucket');
    assert.equal(await page.evaluate(()=>calls.filter(call=>call.method==='GET'&&call.url.endsWith('/existing.png')).length),1);
    assert.equal(await page.getByLabel('재직 상태',{exact:true}).inputValue(),'active');
    assert.equal(await page.locator('[data-employee-id="fixture-48"]').count(),0);
    await page.getByLabel('재직 상태',{exact:true}).selectOption(''); await count(50);
    assert.deepEqual(await page.locator('.employee-list-group-title').allTextContents(),['재직 직원','퇴직 직원']);
    assert.equal(await page.locator('.employee-list-row').last().getAttribute('data-employee-id'),'fixture-48');
    assert.equal(await page.locator('.employee-grid,.employee-card,.employee-form,.employee-sensitive-section').count(),0);
    await page.getByText('일괄 작업',{exact:true}).click();
    await page.getByLabel('주민등록번호 일괄등록 붙여넣기').waitFor();
    await page.getByText('일괄 작업',{exact:true}).click();
    await page.screenshot({path:path.join(output,device+'-list.png')});
    assert.ok((await page.locator('.employee-list-row').first().boundingBox()).height < (device==='pc'?100:230));
    assert.match(await page.locator('[data-employee-id="fixture-0"]').innerText(),/앱 연결됨/);
    assert.match(await page.locator('[data-employee-id="fixture-1"]').innerText(),/앱 미연결/);
    assert.match(await page.locator('[data-employee-id="fixture-4"]').innerText(),/계정 비활성/);
    assert.match(await page.locator('[data-employee-id="fixture-0"]').innerText(),/연결 확인 필요/);
    const search=page.getByLabel('직원 검색');
    for (const query of ['TJ-990043', 'Google Play Reviewer']) {
      await search.fill(query);
      await count(0);
      await page.getByRole('heading', {name:'직원 목록 · 0명 / 전체 50명',exact:true}).waitFor();
    }
    await search.fill('TJ-000050'); await count(1); await fits(); await open(49); await fits();
    assert.match(await page.locator('[data-employee-profile]').innerText(),/가상 매우 긴/);
    await page.screenshot({path:path.join(output,device+'-long-profile.png'),fullPage:true});
    await page.getByRole('button',{name:'← 직원 목록',exact:true}).click(); await count(1); assert.equal(await search.inputValue(),'TJ-000050');
    assert.equal(await page.locator('[data-employee-id="fixture-49"]').evaluate(node=>node===document.activeElement),true);
    await search.fill('가상직원 03'); await count(1); await search.fill('');
    await page.getByLabel('재직 상태',{exact:true}).selectOption('departed'); await count(1);
    await page.getByLabel('재직 상태',{exact:true}).selectOption('active'); await count(49);
    await page.getByLabel('재직 상태',{exact:true}).selectOption('');
    await page.getByLabel('앱 계정',{exact:true}).selectOption('linked'); await count(25);
    await page.getByLabel('앱 계정',{exact:true}).selectOption('unlinked'); await count(25);
    await page.getByLabel('앱 계정',{exact:true}).selectOption('review'); await count(4);
    await page.locator('[data-employee-id="fixture-48"]').getByText('퇴사 · 계정 활성',{exact:true}).waitFor();
    await page.getByLabel('앱 계정',{exact:true}).selectOption('');
    await page.getByLabel('업무용 사진',{exact:true}).selectOption('yes'); await count(1);
    await page.locator('.employee-list-row').focus(); await page.keyboard.press('Enter');
    await page.locator('[data-employee-profile="fixture-2"]').waitFor();
    await page.locator('.employee-profile-head img').waitFor();
    assert.match(await page.locator('.employee-profile-head img').getAttribute('src'), /^blob:/);
    assert.equal(await page.evaluate(()=>calls.filter(call=>call.method==='GET'&&call.url.endsWith('/existing.png')).length),1,
      'filter changes and opening the card only download the same compressed copy');
    if(device==='pc'){
      const generated=await page.evaluate(async()=>{
        const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=1200;
        const context=canvas.getContext('2d');context.fillStyle='#1c5544';context.fillRect(0,0,1600,1200);
        const source=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        const {optimizeEmployeeDisplay}=await import('/app/assets/photo-optimizer.mjs');
        const display=await optimizeEmployeeDisplay(source);
        const bitmap=await createImageBitmap(display);
        const shape=[bitmap.width,bitmap.height,display.type,display.size<=48*1024];
        bitmap.close();return shape;
      });
      assert.deepEqual(generated,[320,240,'image/jpeg',true]);
    }
    await page.getByRole('button',{name:'← 직원 목록',exact:true}).click();
    if(device==='pc'){
      await setFail('photo-denied');
      const readCount=await page.evaluate(()=>calls.filter(call=>call.method==='GET'&&call.url.endsWith('.display-v1.jpg')).length);
      await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
      await page.waitForFunction(count=>calls.filter(call=>call.method==='GET'&&call.url.endsWith('.display-v1.jpg')).length>count,readCount);
      await page.locator('[data-employee-id="fixture-2"] .employee-avatar-placeholder').waitFor();
      assert.equal(await page.evaluate(()=>calls.filter(call=>call.method==='GET'&&call.url.endsWith('/existing.png')).length),1,
        'a denied derivative request cannot trigger an original download');
      await setFail('');
    }
    await page.getByLabel('업무용 사진',{exact:true}).selectOption('no'); await count(49);
    await page.getByLabel('업무용 사진',{exact:true}).selectOption('');

    await open(); await fits();
    assert.equal(await page.locator('[data-employee-profile] > details[open]').count(),0);
    const basic = page.locator('.employee-section-basic');
    const fields = basic.locator('dl.employee-meta > div');
    const valueFor = name => fields.filter({has:page.getByText(name,{exact:true})}).locator('dd');
    await valueFor('이메일').getByText('synthetic@example.test',{exact:true}).waitFor();
    const workHours = valueFor('근무시간');
    await workHours.getByText('변경 예정 · 09:00 ~ 17:00 (2026-12-01부터)',{exact:true}).waitFor();
    assert.match(await workHours.innerText(),/^08:00 ~ 17:00 \(2026-11-05부터\)/);
    if(device==='pc'){
      const refreshWorkHours=()=>page.locator('[data-employee-profile]').dispatchEvent('employee-work-terms-saved',{bubbles:true});
      await setFail('work-terms'); await refreshWorkHours();
      await workHours.getByText('불러오기 실패',{exact:true}).waitFor();
      await setFail('');
      await page.evaluate(()=>workTerms[1].starts_at='08:30:00');
      await refreshWorkHours();
      await workHours.getByText('08:30 ~ 17:00 (2026-11-05부터)',{exact:false}).waitFor();
    }
    const disability=page.locator('.employee-section-basic + .employee-disability-section');
    await disability.waitFor();
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='get_employee_disability_info')),false);
    await disability.getByText('장애정보 등록·수정',{exact:true}).click();
    await disability.getByText('장애 여부가 미등록 상태입니다.',{exact:true}).waitFor();
    assert.equal(await disability.getByLabel('장애 유형',{exact:true}).isVisible(),false);
    assert.equal(await disability.getByRole('radio',{name:'비장애인',exact:true}).isChecked(),false);
    await disability.getByRole('radio',{name:'장애인',exact:true}).check();
    await disability.getByLabel('장애 정도',{exact:true}).selectOption('severe');
    await disability.getByLabel('장애 유형',{exact:true}).selectOption('뇌병변');
    await setFail('db');
    await disability.getByRole('button',{name:'장애정보 저장'}).click();
    await disability.getByText('장애정보를 저장하지 못했습니다.',{exact:false}).waitFor();
    assert.equal(await disability.getByLabel('장애 유형',{exact:true}).inputValue(),'뇌병변');
    await setFail('');
    await disability.getByRole('button',{name:'장애정보 저장'}).click();
    await disability.getByText('장애정보를 저장했습니다.',{exact:true}).waitFor();
    await disability.getByText('장애정보 등록·수정',{exact:true}).click();
    await disability.getByLabel('장애 유형',{exact:true}).waitFor({state:'detached'});
    await disability.getByText('장애정보 등록·수정',{exact:true}).click();
    await disability.getByText('등록된 장애정보입니다.',{exact:true}).waitFor();
    assert.equal(await disability.getByLabel('장애 유형',{exact:true}).inputValue(),'뇌병변');
    await fits();
    await disability.screenshot({path:path.join(output,device+'-disability.png')});
    await disability.getByRole('radio',{name:'비장애인',exact:true}).check();
    assert.equal(await disability.getByLabel('장애 유형',{exact:true}).isVisible(),false);
    await disability.getByRole('button',{name:'장애정보 저장'}).click();
    await disability.getByText('장애정보를 저장했습니다.',{exact:true}).waitFor();
    await disability.getByText('장애정보 등록·수정',{exact:true}).click();
    await disability.getByRole('radio',{name:'비장애인',exact:true}).waitFor({state:'detached'});
    await disability.getByText('장애정보 등록·수정',{exact:true}).click();
    await disability.getByText('비장애인으로 등록되어 있습니다.',{exact:true}).waitFor();
    assert.equal(await disability.getByRole('radio',{name:'비장애인',exact:true}).isChecked(),true);
    assert.equal(await disability.getByLabel('장애 유형',{exact:true}).isVisible(),false);
    await disability.getByText('장애정보 등록·수정',{exact:true}).click();
    const welfare=page.locator('.employee-welfare-section');
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='get_employee_welfare_info')),false);
    await welfare.getByText('복지 자격 보기',{exact:true}).click();
    assert.equal(await welfare.getByLabel('기초생활수급자',{exact:true}).inputValue(),'');
    await welfare.getByLabel('기초생활수급자',{exact:true}).selectOption('yes');
    await welfare.getByLabel('차상위계층',{exact:true}).selectOption('no');
    await setFail('db');
    await welfare.getByRole('button',{name:'복지 자격 저장'}).click();
    await welfare.getByText('복지 자격을 저장하지 못했습니다.',{exact:false}).waitFor();
    assert.equal(await welfare.getByLabel('기초생활수급자',{exact:true}).inputValue(),'yes');
    await setFail('');
    await welfare.getByRole('button',{name:'복지 자격 저장'}).click();
    await welfare.getByText('복지 자격을 저장했습니다.',{exact:true}).waitFor();
    await welfare.getByText('복지 자격 보기',{exact:true}).click();
    await welfare.getByLabel('차상위계층',{exact:true}).waitFor({state:'detached'});
    await welfare.getByText('복지 자격 보기',{exact:true}).click();
    assert.equal(await welfare.getByLabel('기초생활수급자',{exact:true}).inputValue(),'yes');
    assert.equal(await welfare.getByLabel('차상위계층',{exact:true}).inputValue(),'no');
    await welfare.screenshot({path:path.join(output,device+'-welfare.png')});
    await welfare.getByText('복지 자격 보기',{exact:true}).click();
    const auditFold=page.locator('.employee-section-audit > summary');
    await auditFold.click();
    const auditCheck=page.getByRole('checkbox',{name:'인적사항 대조 완료',exact:true});
    await auditCheck.focus();
    const wasChecked=await auditCheck.isChecked();
    await page.keyboard.press('Space');
    assert.equal(await auditCheck.isChecked(),!wasChecked,'keyboard toggles native audit checkbox');
    await page.keyboard.press('Space');
    const checkBox=await auditCheck.boundingBox();
    assert.ok(checkBox.width<=24&&checkBox.height<=24,'checkbox keeps native compact dimensions');
    const checkLabel=await auditCheck.locator('..').boundingBox();
    assert.ok(checkLabel.height>=44,'checkbox label remains a full touch target');
    await page.keyboard.press('Tab');
    assert.equal(await page.getByLabel('앱 설치 상태',{exact:true}).evaluate(n=>n===document.activeElement),true,'predictable audit keyboard order');
    assert.ok(await page.getByLabel('앱 설치 상태',{exact:true}).evaluate(n=>parseFloat(getComputedStyle(n).outlineWidth)>=2),'visible keyboard focus');
    await auditFold.click();
    assert.equal(await auditCheck.isVisible(),false,'field audit can close after opening');
    await basic.getByText('가상시 테스트로 10', { exact:true }).waitFor();
    await basic.getByRole('button', {name:'수정',exact:true}).click();
    await basic.getByLabel('주소', {exact:true}).fill('가상시 변경로 20');
    await basic.getByLabel('재택근무자', {exact:true}).check();
    assert.equal(await page.getByLabel('위도',{exact:true}).count(),0);
    assert.equal(await page.getByLabel('경도',{exact:true}).count(),0);
    await basic.getByRole('button',{name:'직원정보 저장',exact:true}).click();
    await basic.getByText('가상시 변경로 20',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>calls.some(c=>c.name==='update_employee_basic_with_remote'&&c.args.p_address==='가상시 변경로 20'&&c.args.p_enabled)));
    await basic.getByRole('button',{name:'수정',exact:true}).click();
    await basic.getByLabel('주소',{exact:true}).fill('');
    assert.equal(await basic.getByLabel('재택근무자',{exact:true}).isChecked(),false);
    await basic.getByRole('button',{name:'직원정보 저장',exact:true}).click();
    await basic.getByText('미등록',{exact:true}).waitFor();
    assert.equal(await page.getByText('내 직원카드',{exact:true}).count(),0);
    await page.evaluate(()=>{calls.length=0;});
    await fits();


    assert.equal(await record.getByText('일괄 작업',{exact:true}).count(),0);
    assert.equal(await record.locator('.employee-sensitive-bulk').count(),0);
    assert.equal(await page.locator('[data-employee-edit-form]').count(),0);
    const standardSections=page.locator('.employee-profile-section:not(.employee-disability-section):not(.employee-welfare-section):not(.employee-section-work)');
    assert.equal(await standardSections.count(),5);
    const sectionColors=await standardSections.evaluateAll(nodes=>nodes.slice(0,4).map(n=>getComputedStyle(n).backgroundColor));
    assert.equal(new Set(sectionColors).size,4,'employee sections must remain visually distinct');
    await page.evaluate(()=>{document.querySelector('.app-workspace').scrollTop=0;window.scrollTo(0,0);});
    await page.screenshot({path:path.join(output,device+'-profile.png'),fullPage:true});
    await page.locator('.employee-profile-head').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(output,device+'-photos-and-audit.png'),fullPage:true});
    await page.getByRole('button',{name:'수정',exact:true}).click();
    await page.getByLabel('이름',{exact:true}).fill('취소할 가상 이름');
    await fits();
    assert.equal(await page.getByRole('button',{name:'취소',exact:true}).evaluate(node=>node.getBoundingClientRect().height>=44),true);
    await page.getByRole('button',{name:'취소',exact:true}).click();
    assert.equal(await page.locator('[data-employee-edit-form]').count(),0);
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='update_employee_basic_with_remote')),false);
    await page.getByRole('button',{name:'수정',exact:true}).click();
    await page.getByLabel('이름',{exact:true}).fill('수정한 가상 직원');
    const employmentStatus=basic.getByLabel('재직상태',{exact:true});
    const departureDate=basic.getByLabel('퇴사일',{exact:true});
    const saveBasic=basic.getByRole('button',{name:'퇴사 처리 저장',exact:true});
    assert.equal(await departureDate.evaluate(input=>input.required),false);
    await employmentStatus.selectOption('departed');
    await basic.getByText('재직상태를 퇴사로 변경하면 퇴사일을 입력해 주세요.',{exact:true}).waitFor();
    await saveBasic.click();
    assert.equal(await departureDate.evaluate(input=>input.validity.valueMissing),true);
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='update_employee_basic_with_remote')),false);
    await departureDate.fill('2026-11-30');
    assert.equal(await departureDate.evaluate(input=>input.validity.valid),true);
    await employmentStatus.selectOption('active');
    assert.equal(await departureDate.evaluate(input=>input.required),false);
    await setFail('db'); await page.getByRole('button',{name:'직원정보 저장',exact:true}).click();
    await page.waitForFunction(()=>alerts.length>0);
    assert.equal(await page.getByLabel('이름',{exact:true}).inputValue(),'수정한 가상 직원');
    await setFail('afterwrite'); await page.getByRole('button',{name:'직원정보 저장',exact:true}).click();
    await page.getByRole('button',{name:'최신 정보 다시 불러오기',exact:true}).waitFor();
    const writes=await page.evaluate(()=>calls.filter(call=>call.name==='update_employee_basic_with_remote').length);
    await page.getByRole('button',{name:'최신 정보 다시 불러오기',exact:true}).click();
    await page.locator('[data-employee-heading]').filter({hasText:'수정한 가상 직원'}).waitFor();
    assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='update_employee_basic_with_remote').length),writes);

    for (const failure of ['storage','db','mismatch','afterwrite']) {
      await setFail(failure); await file();
      await page.locator('.employee-photo-actions .error').waitFor();
      assert.equal(await page.getByText('사진 등록 완료 · 저장 결과를 다시 확인했습니다.',{exact:true}).count(),0);
      assert.equal(await page.locator('.employee-photo-actions input[type=file]').first().evaluate(node=>node.files.length),1);
      if (failure === 'storage' || failure === 'db') {
        await setFail(''); await page.getByRole('button',{name:'사진 저장 재시도',exact:true}).click();
        await page.getByText('사진 등록 완료 · 저장 결과를 다시 확인했습니다.',{exact:true}).waitFor();
      }
      if (failure === 'mismatch') {
        await page.getByRole('button',{name:'최신 정보 다시 불러오기',exact:true}).click();
        await page.getByText('등록 결과를 아직 확인하지 못했습니다. 다시 불러와 확인해 주세요.',{exact:true}).waitFor();
      }
      if (failure === 'afterwrite') {
        const photoWrites = await page.evaluate(()=>calls.filter(call=>call.name==='set_employee_photo').length);
        await page.getByRole('button',{name:'최신 정보 다시 불러오기',exact:true}).click();
        await page.getByText('사진 등록 완료 · 저장 결과를 다시 확인했습니다.',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>calls.filter(call=>call.name==='set_employee_photo').length),photoWrites);
      }
      // Reset UI between failed phases; all state is synthetic and local.
      await setFail(''); await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement()); await open();
    }
    // The visible app session, not stale sessionStorage, owns Storage auth.
    // Expired JWT gets one existing app refresh and retries exactly once.
    await page.evaluate(()=>{fixtureAccessToken='synthetic-expired';fixtureRefreshCount=0;});
    await file(); await page.getByText('사진 등록 완료 · 저장 결과를 다시 확인했습니다.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>fixtureRefreshCount),1,'expired Storage session refreshed once');
    assert.equal(await page.evaluate(()=>objects.size>0),true);
    assert.deepEqual(await page.evaluate(()=>{
      const source=fixtureContext.employees[0].profile_photo_path;
      return [objects.get(source)?.type,objects.get(source+'.display-v1.jpg')?.type,
        calls.some(call=>call.method==='GET'&&call.url.endsWith('/'+source))];
    }),['image/png','image/jpeg',false],'new upload keeps the original and displays only its private JPEG');
    assert.ok(await page.evaluate(()=>calls.findIndex(call=>call.name==='storage'&&call.method==='POST') < calls.findIndex(call=>call.name==='set_employee_photo')));
    assert.match(await page.locator('.employee-profile-head').innerText(),/등록됨/);
    await fits();
    await page.locator('[data-ops-employee-tools]').waitFor({state:'attached'});
    await page.locator('.employee-section-record > summary').click();
    await page.getByText('기존 변경 이력·직원 관리 도구',{exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'변경 이력',exact:true}).count(),1);
    assert.equal(await page.getByRole('button',{name:'직원 삭제',exact:true}).count(),1);
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='archive_employee')),false);

    await basic.getByRole('button',{name:'수정',exact:true}).click();
    await employmentStatus.selectOption('departed');
    await departureDate.fill('2026-11-30');
    await saveBasic.click();
    await valueFor('퇴사일').getByText('2026-11-30',{exact:true}).waitFor();
    await valueFor('재직상태').getByText('퇴사',{exact:true}).waitFor();

    await load();
    await page.getByRole('button',{name:'+ 직원 등록',exact:true}).click();
    assert.equal(await page.locator('.employee-list-row').count(),0);
    const positionPicker = page.locator('select').filter({has:page.locator('option[value="position"]')});
    assert.equal(await positionPicker.inputValue(),'','missing default code must not silently assign a title');
    await positionPicker.selectOption('position');
    await page.getByLabel('이름',{exact:true}).fill('가상 신규직원'); await page.getByLabel('입사일',{exact:true}).fill('2026-10-14');
    await page.getByRole('button',{name:'직원 등록',exact:true}).click(); await page.locator('.employee-list-row').first().waitFor();
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='create_employee')),true);

    // Actual personal-menu contract + shared employee screen for non-manager roles.
    await page.addScriptTag({url:'http://127.0.0.1:'+server.address().port+'/app/assets/menu-authority.js'});
    await page.evaluate(()=>{
      const original=TaejangApp.rpc;
      window.personalAllowed=true;
      TaejangApp.getAccessContext=()=>({id:'qa-delegated',account_status:'active'});
      TaejangApp.rpc=async(name,args)=>name==='get_my_menu_authority'
        ? {version:1,can_manage:false,decisions:[{menu_key:'employee.manage',allowed:personalAllowed,revision:personalAllowed?1:2}]}
        : original(name,args);
    });
    for (const delegatedRole of ['general_worker','promotion_staff','promotion_lead']) {
      await page.evaluate(async role=>{fixtureRoute=role;personalAllowed=true;await TaejangMenuAuthority.refresh();await TaejangEmployeeManagement.openEmployeeManagement();},delegatedRole);
      assert.equal(await reviewDeparture.count(),delegatedRole==='promotion_lead'?1:0,'only the delegated operations lead receives the alert');
      assert.equal(await lifecycle.count(),0,'delegation does not grant lifecycle checks');
      await open();
      assert.equal(await page.locator('.employee-disability-section').count(),0,'delegated employee management does not reveal disability section');
      await page.locator('.employee-section-account > summary').click();
      assert.match(await page.locator('.employee-section-account').innerText(),/synthetic@example.test/);
      await page.locator('.employee-section-account > summary').click();
      assert.equal(await page.getByText('synthetic@example.test',{exact:true}).isVisible(),false);
      assert.equal(await page.getByRole('button',{name:'수정',exact:true}).count(),1);
      await page.getByRole('button',{name:'수정',exact:true}).click();
      await page.getByLabel('이름',{exact:true}).fill('합성 위임 수정 '+delegatedRole);
      await page.getByRole('button',{name:'직원정보 저장',exact:true}).click();
      await page.locator('[data-employee-heading]').filter({hasText:'합성 위임 수정 '+delegatedRole}).waitFor();
      await page.evaluate(async()=>{personalAllowed=false;await TaejangMenuAuthority.refresh();});
      assert.equal(await page.locator('[data-employee-profile]').count(),0,'revoked card and sensitive DOM cleared');
      const countBefore=await page.evaluate(()=>calls.filter(c=>c.name==='get_employee_management_context').length);
      await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
      assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='get_employee_management_context').length),countBefore,'direct open after revoke cannot fetch');
    }
    // Existing account authority. No write on opening, cancelling, or finding a stale link.
    await page.addScriptTag({url:'http://127.0.0.1:'+server.address().port+'/app/assets/issue-146-end-to-end.js'});
    await page.evaluate(async()=>{
      window.personalAllowed=true;
      await TaejangMenuAuthority.refresh();
      const original=TaejangApp.rpc;
      window.departure={writes:[],mode:'denied',reason:null};
      window.prompt=()=>departure.reason;
      TaejangApp.rpc=async(name,args)=>{
        const e=fixtureContext.employees[48];
        if(name==='get_operations_account_management')return {
          profiles:[{...e.linked_profile,linked_employee_uuid:departure.mode==='stale'?null:e.id}],
          employees:[{...e,linked_profile_id:e.linked_profile.id}]
        };
        if(name!=='change_account_status')return original(name,args);
        departure.writes.push(args);
        if(departure.mode==='denied')return {ok:false,code:'FORBIDDEN'};
        if(departure.mode==='missing')return null;
        await new Promise(resolve=>{departure.complete=resolve;});
        e.linked_profile.account_status=args.p_new_status;
        return {ok:true};
      };
      await TaejangEmployeeManagement.openEmployeeManagement();
    });
    await reviewDeparture.click();
    await page.getByRole('button',{name:'퇴사자 계정 관리',exact:true}).click();
    const block=page.getByRole('button',{name:'퇴사 상태로 변경',exact:true});
    await block.waitFor(); await fits();
    await page.screenshot({path:path.join(output,device+'-departure-account.png')});
    await block.click();
    assert.equal(await page.evaluate(()=>departure.writes.length),0);
    await page.evaluate(()=>{departure.reason='합성 계정 확인';departure.mode='stale';});
    await block.click();
    await page.waitForFunction(()=>alerts.at(-1)?.includes('달라졌습니다'));
    assert.equal(await page.evaluate(()=>departure.writes.length),0);
    for(const [mode,copy] of [['denied','거절'],['missing','저장 결과']]){
      await page.evaluate(mode=>{departure.mode=mode;},mode);
      await block.click();
      await page.waitForFunction(s=>alerts.at(-1)?.includes(s),copy);
      await page.getByText('계정 상태 · 활성',{exact:true}).waitFor();
    }
    await page.evaluate(()=>{departure.mode='success';});
    await block.evaluate(node=>{node.click();node.click();});
    await page.waitForFunction(()=>departure.complete);
    assert.equal(await block.isDisabled(),true);
    assert.deepEqual(await page.evaluate(()=>departure.writes),Array(3).fill({
      p_target_profile_id:'profile-48',p_new_status:'departed',p_reason_summary:'합성 계정 확인'
    }));
    await page.evaluate(()=>departure.complete());
    await page.getByText('계정 상태 · 퇴사',{exact:true}).waitFor();
    assert.equal(await block.count(),0);
    await page.getByRole('button',{name:'← 직원 목록',exact:true}).click();
    await page.locator('.employee-list-row').first().waitFor();
    assert.equal(await reviewDeparture.count(),0);
    await page.evaluate(()=>{fixtureContext.employees[48].linked_profile.account_status='active';});
    console.log('DELEGATED_DEPARTURE_ACCOUNT_PASS:'+device);
    // Restore the legacy, undecided contract for the pre-existing team-lead cases.
    await page.evaluate(async()=>{
      const original=TaejangApp.rpc;
      TaejangApp.rpc=(name,args)=>name==='get_my_menu_authority'?Promise.resolve({version:1,can_manage:false,decisions:[]}):original(name,args);
      await TaejangMenuAuthority.refresh();
    });

    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
    assert.equal(await reviewDeparture.count(),0,'operations lead without the explicit grant has no departure alert');

    // Team lead contract: no sensitive fields/email/private-photo disclosure, protected employee boundary, approval requests.
    await page.evaluate(()=>{
      window.fixtureRoute='department_lead';fixtureContext.access_level='team_lead';fixtureContext.can_manage_sensitive_identity=false;
      fixtureContext.employees.forEach(employee=>{if(employee.linked_profile)employee.linked_profile.work_email=null;});
      fixtureContext.employees[3].protected=true;
    });
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
    assert.equal(await reviewDeparture.count(),0,'no operations alert for team leaders');
    assert.equal(await lifecycle.count(),0);
    await open(3);
    assert.equal(await page.getByText('일괄 작업',{exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'수정',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'증명사진 변경',exact:true}).count(),0);
    await page.getByRole('button',{name:'← 직원 목록',exact:true}).click(); await open();
    assert.equal(await page.locator('.employee-sensitive-section,input[type=password]').count(),0);
    assert.equal(await valueFor('이메일').count(),0);
    assert.equal(await workHours.count(),0);
    assert.doesNotMatch(await page.locator('[data-employee-profile]').innerText(),/synthetic@example|2000-01-01|26세/);
    assert.doesNotMatch(await page.locator('.employee-profile-head').innerText(),/증명사진/);
    await page.getByRole('button',{name:'수정',exact:true}).click(); await page.getByLabel('이름',{exact:true}).fill('가상 팀장 요청');
    await page.getByRole('button',{name:'수정 요청 보내기',exact:true}).click(); await page.getByText('직원정보 수정 · 처리 대기',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='submit_employee_change_request'&&call.args.p_request_type==='employee_update'&&call.args.p_requested_changes.full_name==='가상 팀장 요청')),true);
    assert.equal(await page.locator('.employee-profile-head input[type=file]').count(),1);
    await fits();

    // Operations lead must use ONE staff card, not a second survey page.
    await page.evaluate(()=>{
      window.fixtureRoute='promotion_lead';
      fixtureContext.access_level='promotion_lead_global';
      fixtureContext.can_manage_resident_number=true;
      fixtureContext.can_manage_sensitive_identity=false;
      fixtureContext.employees[0].can_edit_basic=true;
      fixtureContext.employees[0].updated_at='2026-10-15T00:00:00Z';
      fixtureContext.employees[0].resident_number_registered=false;
      fixtureContext.employees[0].can_manage_resident_number_for_employee=true;
      fixtureContext.employees[0].identity_verified=false;
      fixtureContext.employees[0].app_install_status='unchecked';
      const original=window.TaejangApp.rpc;
      window.TaejangApp.rpc=async (name,args)=>{
        if(name==='get_employee_resident_registration_number'){
          window.calls.push({name,args});
          return {ok:true,resident_number:'9003071234569'};
        }
        if(name==='update_employee_field_audit_basic'){
          window.calls.push({name,args});
          return {ok:true};
        }
        if(name==='update_employee_field_audit'){
          window.calls.push({name,args});
          fixtureContext.employees[0].app_install_status=args.p_app_install_status;
          fixtureContext.employees[0].identity_verified=args.p_identity_verified;
          return {ok:true};
        }
        return original(name,args);
      };
    });
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
    await count(49);
    assert.equal(await page.getByText('직원 현장 전수조사',{exact:true}).count(),0);
    await open(0);
    await workHours.getByText('변경 예정 · 09:00 ~ 17:00 (2026-12-01부터)',{exact:true}).waitFor();
    assert.equal(await valueFor('이메일').count(),0);
    const leadDisability=page.locator('.employee-section-basic + .employee-disability-section');
    await leadDisability.getByText('장애정보 등록·수정',{exact:true}).click();
    await leadDisability.getByRole('radio',{name:'장애인',exact:true}).check();
    await leadDisability.getByLabel('장애 정도',{exact:true}).selectOption('mild');
    await leadDisability.getByLabel('장애 유형',{exact:true}).selectOption('지체');
    await leadDisability.getByRole('button',{name:'장애정보 저장',exact:true}).click();
    await leadDisability.getByText('장애정보를 저장했습니다.',{exact:true}).waitFor();
    await leadDisability.getByText('장애정보 등록·수정',{exact:true}).click();
    // A delegated Employee menu returns operations_manager context for the actual lead.
    await page.evaluate(()=>{fixtureContext.access_level='operations_manager';});
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
    await open(0);
    const delegatedDisability=page.locator('.employee-disability-section');
    await delegatedDisability.getByText('장애정보 등록·수정',{exact:true}).click();
    await delegatedDisability.getByLabel('장애 정도',{exact:true}).selectOption('severe');
    await delegatedDisability.getByRole('button',{name:'장애정보 저장',exact:true}).click();
    await delegatedDisability.getByText('장애정보를 저장했습니다.',{exact:true}).waitFor();
    await delegatedDisability.getByText('장애정보 등록·수정',{exact:true}).click();
    await page.evaluate(()=>{fixtureContext.access_level='promotion_lead_global';});
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
    await open(0);
    await page.getByText('주민등록번호 등록·조회',{exact:true}).waitFor();
    await page.getByText('앱 설치 및 현장 확인',{exact:true}).waitFor();
    const residentFold=page.locator('[data-employee-section="resident"] > summary');
    await residentFold.click();
    assert.equal(await page.locator('.employee-resident-reveal').count(),0,'RRN hidden by default');
    const confirmDialog=dialog=>dialog.accept();
    page.on('dialog',confirmDialog);
    await page.getByRole('button',{name:'주민번호 조회',exact:true}).click();
    await page.locator('.employee-resident-reveal').waitFor();
    assert.match(await page.locator('.employee-resident-reveal').innerText(),/^[0-9]{6}-[0-9]{7}$/);
    await residentFold.click();
    await page.locator('.employee-resident-reveal').waitFor({state:'detached'});
    await residentFold.click();
    assert.equal(await page.locator('.employee-resident-reveal').count(),0,'closing the section clears the revealed number');
    await residentFold.click();
    await page.locator('.employee-section-audit > summary').click();
    const checkForm=page.locator('.employee-app-audit-form');
    await checkForm.getByLabel('앱 설치 상태',{exact:true}).selectOption('not_installed');
    await checkForm.getByRole('button',{name:'현장 확인 저장',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('details.employee-section-audit[open] select')?.value==='not_installed'
      && calls.some(call=>call.name==='update_employee_field_audit'));
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='update_employee_field_audit'
        &&call.args.p_app_install_status==='not_installed')),true);
    await page.getByRole('button',{name:'수정',exact:true}).click();
    await page.getByRole('button',{name:'직원정보 저장',exact:true}).click();
    assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='update_employee_field_audit_basic')),true);
    page.off('dialog',confirmDialog);
    await fits();

    await page.evaluate(()=>{window.fixtureRoute='general_worker';document.getElementById('dashboard-main').textContent='일반 직원 기존 화면';});
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());
    assert.equal(await page.locator('#dashboard-main').innerText(),'일반 직원 기존 화면');

    // New-hire form shares the same native checkbox contract, without saving.
    await page.evaluate(()=>{fixtureRoute='operations_manager';fixtureContext.access_level='operations_manager';});
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement('new'));
    await page.getByRole('button',{name:'직원 등록',exact:true}).waitFor();
    await fits();
    const attendance=page.getByRole('checkbox',{name:'근태 대상',exact:true});
    const attendanceBox=await attendance.boundingBox();
    assert.ok(attendanceBox.width<=24&&attendanceBox.height<=24,'new-hire checkbox remains compact');
    await page.screenshot({path:path.join(output,device+'-registration.png'),fullPage:true});
    // A new-registration-only grant must never fetch or render an existing roster.
    const managementReads=await page.evaluate(()=>calls.filter(c=>c.name==='get_employee_management_context').length);
    await page.evaluate(async()=>{
      fixtureRoute='general_worker';window.registrationAllowed=true;window.registrationWait=false;
      const previous=TaejangApp.rpc;
      window.registrationMetadata={registration_only:true,access_level:'operations_manager',
        departments:fixtureContext.departments,positions:fixtureContext.positions.map(row=>
          row.id==='position'?{...row,code:'general_worker'}:row)};
      TaejangApp.rpc=async(name,args)=>{
        if(name==='get_my_menu_authority')return {version:1,can_manage:false,decisions:[
          {menu_key:'employee.manage',allowed:false},{menu_key:'employee.new',allowed:registrationAllowed}]};
        if(name==='get_employee_registration_context'){
          calls.push({name,args});
          if(registrationWait)return new Promise(resolve=>{window.registrationRelease=resolve;});
          return structuredClone(registrationMetadata);
        }
        if(name==='create_employee_from_registration'){calls.push({name,args});return {ok:true,employee_uuid:'synthetic-registration'};}
        return previous(name,args);
      };
      await TaejangMenuAuthority.refresh();await TaejangEmployeeManagement.openEmployeeManagement('new');
    });
    await page.getByRole('button',{name:'직원 등록',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'← 직원 목록',exact:true}).count(),0);
    assert.equal(await page.locator('.employee-list-row,[data-employee-profile]').count(),0);
    assert.equal(await positionPicker.inputValue(),'position','registration metadata selects general_worker');
    await page.getByLabel('이름',{exact:true}).fill('합성 등록 전용 직원');
    await page.getByLabel('입사일',{exact:true}).fill('2026-01-01');
    await page.getByRole('button',{name:'직원 등록',exact:true}).click();
    await page.getByText('직원을 등록했습니다. 다음 직원을 등록할 수 있습니다.',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('이름',{exact:true}).inputValue(),'');
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='get_employee_management_context').length),managementReads);
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='create_employee_from_registration').length),1);
    await fits();
    await page.evaluate(()=>{registrationWait=true;window.registrationLoading=TaejangEmployeeManagement.openEmployeeManagement('new');});
    await page.waitForFunction(()=>typeof registrationRelease==='function');
    await page.evaluate(async()=>{registrationAllowed=false;await TaejangMenuAuthority.refresh();registrationRelease(structuredClone(registrationMetadata));await registrationLoading;});
    assert.equal(await page.locator('.employee-form,[data-employee-loading]').count(),0,'late registration metadata cannot restore revoked screen');
    const registrationReads=await page.evaluate(()=>calls.filter(c=>c.name==='get_employee_registration_context').length);
    await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement('new'));
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='get_employee_registration_context').length),registrationReads);
    await context.close();
    console.log('EMPLOYEE_PROFILE_BROWSER_PASS:'+device+':'+(preview?'PREVIEW':'LOCAL'));
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }

