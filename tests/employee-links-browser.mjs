import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkEmployeeLinks(browser) {
  for(const width of [1440,390,320,768]){
    const page=await browser.newPage({viewport:{width,height:940}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='https://qa.invalid'||!/^\/(tests\/browser|app\/assets|staff\/assets)\/[\w.-]+$/.test(url.pathname))return route.abort();
      await route.fulfill({path:path.resolve('.'+url.pathname)}).catch(()=>route.abort());
    });
    const appFirst=width===1440||width===320;
    await page.goto('https://qa.invalid/tests/browser/employee-profile-gate.html?view=employee.manage');
    await page.evaluate(appFirst=>{
      document.querySelector('aside').innerHTML='<nav id="app-nav"></nav>';
      document.querySelector('.app-topbar').insertAdjacentHTML('beforeend','<span id="desktop-user-label"></span><button id="desktop-logout-button"></button>');
      window.fixtureRoute='promotion_lead';
      const people=fixtureContext.employees=[];
      fixtureContext.access_level='promotion_lead_global';
      fixtureContext.positions=[{id:'worker',name:'일반 근로자',code:'general_worker'}];
      window.pending=appFirst;
      window.creations=0;
      const rpc=TaejangApp.rpc;
      TaejangApp.getContext=()=>({});
      TaejangApp.can=()=>true;
      TaejangApp.rpc=async(name,args)=>{
        const person=people[0];
        switch(name){
          case 'list_employee_signup_requests':return pending?[{id:'pending',display_name:'가상신입',hired_on:'2026-12-01'}]:[];
          case 'get_employee_signup_approval_options':return {roles:[{name:'근로자',code:'general_worker'}]};
          case 'list_existing_employee_signup_candidates':return people.filter(e=>!e.linked_profile).map(e=>({...e,employee_uuid:e.id}));
          case 'create_employee':
          case 'create_employee_at_worksite':
            window.creations++;
            people.push({id:'new-uuid',employee_id:'QA-775',full_name:args.p_full_name,hired_on:args.p_hired_on,
              employment_status:'active',position_id:args.p_position_id,position_name:'일반 근로자',attendance_required:args.p_attendance_required,work_shift:'근무반 미지정'});
            return {ok:true,employee_uuid:'new-uuid'};
          case 'approve_existing_employee_signup_request':
            if(args.p_employee_uuid!==person.id||args.p_confirm_employee_id!==person.employee_id||!args.p_identity_mismatch_confirmed)throw Error('identity');
            person.linked_profile={account_status:'active',id:'pending'};window.pending=false;return {ok:true};
          case 'save_employee_work_terms':
            if(args.p_employee_uuid!=='new-uuid'||args.p_values.effective_from!=='2026-12-02')throw Error('bad date');
            person.work_shift='오후반';person.terms=[args.p_values];return {ok:true};
          case 'get_employee_leave_admin_context':return {can_manage_work_terms:true,locations:[{id:'work',name:'가상 근무지'}],roster_version:1,server_today:'2026-12-02',positions:fixtureContext.positions,
            employees:people.map(e=>({...e,name:e.full_name,terms:e.terms||[]})),days_off:[],ledger:[],requests:[],change_requests:[]};
          case 'get_attendance_admin_today':return {rows:people.map(e=>({employee_uuid:e.id,employee_id:e.employee_id,display_name:e.full_name,roster_group:'morning'}))};
          case 'get_attendance_correction_history':return [];
          default:return rpc(name,args);
        }
      };
    },appFirst);
    for(const file of ['platform-navigation-registry','phase-c-account-approval','attendance-roster-sort','attendance-integrity-ui','dashboard-shell']){
      await page.addScriptTag({url:'/app/assets/'+file+'.js'});
    }
    await page.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:fixtureRoute,label:'QA'}})));
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const open=()=>page.locator('[data-employee-id="new-uuid"]').click();
    const goList=()=>page.evaluate(()=>TaejangDashboard.openMenu('employee.manage'));
    const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator('.employee-toolbar').waitFor();
    if(appFirst){
      await page.evaluate(async()=>{
        const {mountDesk}=await import('/app/assets/team-desk.mjs');
        TaejangApp.getAccessContext=()=>({id:'qa-lead',account_status:'active'});
        const rpc=TaejangApp.rpc;
        TaejangApp.rpc=async(name,args)=>name==='team_desk_v1'
          ? {seat:'office',today:'2026-12-02',rules:[],tasks:[{id:'qa',title:'[입사] 입사 준비',seat:'office',goal:'인사 확인',stage:'doing',last_event:{note:''},events:[],requires_review:false}]}
          : rpc(name,args);
        await mountDesk(document.querySelector('.employee-toolbar'));
      });
      await page.locator('.td-detail').click();
      await page.getByRole('button',{name:'신규 직원 등록 열기'}).waitFor();
      await click('직원앱 가입 승인 열기');
      await page.getByText('연결할 직원이 없나요?').click();
      await click('신규 직원 등록');
    }else await click('+ 직원 등록');
    await page.getByLabel('이름',{exact:true}).fill('가상신입');
    await page.getByLabel('입사일',{exact:true}).fill('2026-12-01');
    await click('직원 등록');
    await page.getByText('가상신입 · QA-775 등록 완료').waitFor();
    await fits();
    if (appFirst) {
      await click('근무시간 확인');
      await page.locator('dialog .employee-section-work[open]').getByText('등록된 근무시간이 없습니다.').waitFor();
      await click('적용 시작일');
      await click('2026-12-02 선택');
      for(const [name,value] of [['출근 시각 시','13'],['출근 시각 분','00'],['퇴근 시각 시','16'],['퇴근 시각 분','00'],['근무장소','work']])await page.getByLabel(name,{exact:true}).selectOption(value);
      await page.locator('.leave-weekdays input').first().check();
      await click('근무시간 저장');
      await page.locator('.employee-work-summary').getByText(/13:00 ~ 16:00/).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.employee-list-group-title').filter({hasText:'오후반'}).waitFor();
      await page.evaluate(()=>{window.pending=true;});
      await click('직원앱 가입 승인');
    } else {
      await page.evaluate(()=>{window.pending=true;});
      await click('가입 신청 확인');
    }
    const picker=page.getByLabel('기존 직원 선택',{exact:true});
    assert.equal(await picker.inputValue(),'');
    await picker.selectOption('new-uuid');
    await page.getByLabel('앱 업무 권한',{exact:true}).selectOption('general_worker');
    await page.getByRole('checkbox',{name:/신원을 직접/}).check();
    await click('기존 직원 연결 후 가입 승인');
    await page.getByText('현재 승인할 신입 가입 요청이 없습니다.').waitFor();
    await goList();
    await open();
    await page.locator('.employee-profile .employee-badges').getByText('앱 연결됨').waitFor();
    await click('연차 등록·현황');
    assert.equal(await page.getByLabel('직원 선택',{exact:true}).inputValue(),'new-uuid');
    await page.getByText('가상신입 · 연차 등록·현황').waitFor();
    await goList();
    await open();
    await page.locator('.employee-linked-actions').getByText('근태 보정').click();
    await page.locator('[data-employee-uuid="new-uuid"]').waitFor();
    assert.equal(await page.getByLabel('직원 찾기').inputValue(),'QA-775');
    await page.getByText('일반 근로자 · 오전반 · 1명').waitFor();
    await fits();
    assert.doesNotMatch(page.url(),/new-uuid|QA-775/);
    await goList();
    await click('+ 직원 등록');
    await page.getByLabel('이름',{exact:true}).fill('가상 신입');
    await page.getByLabel('입사일',{exact:true}).fill('2026-12-01');
    const confirm=page.waitForEvent('dialog').then(async d=>{const message=d.message(); await d.dismiss(); return message;});
    await click('직원 등록');
    assert.match(await confirm,/기존 사번/);
    assert.equal(await page.evaluate(()=>creations),1);
    await page.evaluate(()=>{
      window.confirm=()=>true;
      TaejangApp.can=key=>key==='employee.view_all';
    });
    await click('← 직원 목록');
    await open();
    assert.equal(await page.locator('.employee-linked-actions').count(),0);
    assert.deepEqual(errors,[]);
    console.log('EMPLOYEE_LINKS_PASS',width,appFirst?'app-first':'ERP-first');
    await page.close();
  }
}
