import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';
const b=await chromium.launch({executablePath:process.env.CHROME_PATH || ['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(existsSync),args:['--no-sandbox']});
const fixture=`<!doctype html><meta charset="utf-8"><div id="desktop-app-shell"><button id="sidebar-close"></button><input id="menu-search" type="search"><span id="menu-search-status"></span><nav id="app-nav"></nav><button id="sidebar-toggle"></button><button id="logout-button"></button><div class="app-user-actions"><button id="desktop-logout-button"></button></div><span id="desktop-user-label"></span><span id="desktop-role-label"></span><h1 id="desktop-page-title"></h1><main id="dashboard-main"></main></div><script>
window.opens=[];window.allowed=true;window.role='operations_manager';
const show=k=>{opens.push(k);document.getElementById('dashboard-main').innerHTML='<h2>'+k+'</h2><input aria-label="합성 입력">';};
window.TaejangApp={getRoute:()=>role,getContext:()=>({display_name:'합성 사용자'}),hasCapabilityContract:()=>true,can:()=>allowed,rpc:async()=>[]};
window.TaejangEmployeeManagement={openEmployeeManagement:v=>show('employee.'+v)};
window.TaejangAccountApproval={openAccountApproval:()=>show('account.approval')};
window.TaejangPromotionWorkspaceV2Api={openPromotion:v=>show('promotion.'+v)};
window.TaejangMonthlyClientDocumentsLoader=selection=>{window.serviceSelection=selection;show('monthly_client_documents.manage');};
window.TaejangAppWorkspaceSurface={showDashboard:()=>{window.surfaceResets=(window.surfaceResets||0)+1;}};
window.TaejangAttendanceAdmin={openAttendance:()=>show('attendance.view')};window.TaejangAttendanceIntegrity={openCorrectionScreen:()=>show('attendance.correct')};
window.TaejangIssue207Ux={openSent:()=>show('promotion.sent')};window.TaejangPublicationAdmin={openPublicationAdmin:()=>show('promotion.existing')};
document.addEventListener('taejang-open-app-panel',e=>show(e.detail.id));
</script><script src="/app/assets/platform-navigation-registry.js"></script><script src="/app/assets/dashboard-shell.js"></script><script>if(!new URL(location.href).searchParams.has('login'))document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:role,label:'합성 역할'}}));</script>`;
try{
// Real dashboard shell, card controllers and permission refresh, with delayed synthetic RPCs.
for (const width of [1440,390]) {
  const p=await b.newPage({viewport:{width,height:940}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const html=(await fs.readFile('app/index.html','utf8')).split('<script')[0];
  const shell=html.slice(0,html.indexOf('<section id="loading-panel"'))+fixture.slice(fixture.indexOf('<script>'));
  await p.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.pathname==='/app/')return r.fulfill({contentType:'text/html',body:shell});
    if(!/^\/(app|staff)\/assets\/[\w.-]+\.(css|js)$/.test(u.pathname))return r.abort();
    return r.fulfill({contentType:u.pathname.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile('.'+u.pathname)});
  });
  await p.goto('http://fixture.test/app/?view=dashboard&login=1');
  await p.addStyleTag({url:'/app/assets/dashboard-accent-theme.css'});
  for(const file of ['menu-authority','management-attention-cards','dashboard-priority-cards']){
    await p.addScriptTag({url:'/app/assets/'+file+'.js'});
  }
  await p.evaluate(async()=>{
    document.body.classList.add('desktop-app-mode');
    document.getElementById('desktop-app-shell').hidden=false;
    window.probe={decisions:[],reviews:1,requests:1,reads:0};
    TaejangApp.getSession=()=>({user:{id:'synthetic'}});
    TaejangApp.rpc=async name=>{
      if(name==='get_my_menu_authority')return {version:1,can_manage:false,decisions:probe.decisions};
      if(name==='get_my_promotion_workspace'){
        if(probe.holdDashboard){
          probe.holdDashboard=false;
          return new Promise(resolve=>{probe.resolveOld=()=>resolve({review_items:[{}, {}, {}]});});
        }
        return {review_items:Array(probe.reviews).fill({}),my_items:[{lifecycle:'needs_revision'}]};
      }
      if(name==='get_employee_management_context'){
        probe.reads++;
        if(probe.failed)throw new Error('offline');
        if(probe.holdEmployee){
          probe.holdEmployee=false;
          return new Promise(resolve=>{probe.resolveCard=()=>resolve({change_requests:[{}]});});
        }
        return {change_requests:Array(probe.requests).fill({}),self_service_contact_requests:probe.contacts||[]};
      }
      if(name==='get_management_attention_cards')return {leave_allowed:true,pending_leaves:[{name:'검수 직원',kind:'application',work_date:'2026-12-18'}]};
      return [];
    };
    await TaejangMenuAuthority.refresh();
    document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:role,label:'운영총괄'}}));
  });
  const employee=p.locator('[data-priority-dashboard-card="직원관리 요청"]');
  const homepage=p.locator('[data-priority-dashboard-card="홈페이지 수정 승인"]');
  const leave=p.locator('[data-management-attention] article');
  const input=p.getByLabel('합성 입력');
  await employee.waitFor();
  await p.addScriptTag({url:'/app/assets/phase-c-account-approval.js'});
  await p.evaluate(async()=>{
    probe.failed=true;
    const rpc=TaejangApp.rpc;
    TaejangApp.rpc=async name=> {
      if(name==='list_employee_signup_requests' && probe.failed)throw new Error('offline');
      return rpc(name);
    };
    await TaejangDashboard.render();
    await TaejangDashboardPriorityCards.sync();
    await TaejangAccountApproval.syncDashboard();
  });
  const warnings=p.locator('.dashboard-grid [data-state="error"]');
  await p.getByRole('button',{name:'가입 요청 다시 조회'}).waitFor();
  assert.equal(await warnings.count(),2);
  assert.equal(await warnings.locator('.dashboard-value').count(),0);
  assert.equal(await p.locator('.dashboard-pending-links').getByText('직원관리 요청').count(),0);
  await p.evaluate(()=>{probe.failed=false;probe.requests=0;probe.contacts=[{}]});
  await p.getByRole('button',{name:'가입 요청 다시 조회'}).click();
  await p.getByRole('button',{name:'직원관리 요청 다시 조회'}).click();
  await employee.getByText('등록·수정 0건 · 연락처 변경 1건').waitFor();
  assert.equal(await warnings.count(),0);
  await p.evaluate(()=>{probe.contacts=[];probe.requests=1});
  await employee.waitFor();
  await leave.waitFor();
  await p.evaluate(()=>{window.TaejangEmployeeCalendar={hasUnsavedChanges:()=>true};window.confirm=()=>false;});
  await employee.getByRole('button').click();
  assert.equal(await input.count(),0,'employee shortcut respects unsaved calendar input');
  await p.evaluate(()=>{window.TaejangEmployeeCalendar=null;});
  await employee.getByRole('button').click();
  await input.fill('유지할 입력');
  assert.equal(new URL(p.url()).searchParams.get('view'),'employee.manage');
  await p.evaluate(async()=>{
    probe.decisions=[{menu_key:'leave.manage',allowed:false}];
    await TaejangMenuAuthority.refresh();
  });
  assert.equal(await input.inputValue(),'유지할 입력','other menu permission changes preserve an active form');
  await p.evaluate(()=>{probe.requests=2;window.confirm=()=>true;});
  await p.goBack();
  await employee.getByText('2건',{exact:true}).waitFor();
  assert.equal(await leave.count(),0);
  await p.evaluate(async()=>{
    probe.decisions=[];
    await TaejangMenuAuthority.refresh();
  });
  await leave.waitFor();
  await p.evaluate(async()=>{
    probe.decisions=[{menu_key:'employee.manage',allowed:false}];
    await TaejangMenuAuthority.refresh();
  });
  assert.equal(await employee.count(),0,'revoked summary removed');
  await p.evaluate(async()=>{probe.decisions=[];await TaejangMenuAuthority.refresh();});
  assert.equal(await homepage.count(),0,'retired homepage approval stays absent');
  assert.equal(await p.locator('[data-menu-key="homepage.content"],[data-menu-key="homepage.direct"]').count(),0);
  await employee.getByRole('button').click();
  await input.waitFor();
  assert.equal(new URL(p.url()).searchParams.get('view'),'employee.manage');
  await p.goBack();
  await employee.waitFor();
  await p.evaluate(async()=>{
    probe.holdDashboard=true;
    const old=TaejangDashboard.render();
    probe.reviews=2;
    await TaejangDashboard.render();
    probe.resolveOld();
    await old;
  });
  const review=p.locator('.dashboard-grid article').filter({hasText:'중요 홍보 승인'});
  assert.equal(await review.locator('.dashboard-value').textContent(),'2건');
  await p.evaluate(async()=>{
    probe.holdEmployee=true;
    await TaejangDashboard.render();
    const old=TaejangDashboardPriorityCards.sync();
    probe.requests=3;
    await TaejangDashboard.render();
    await TaejangDashboardPriorityCards.sync();
    probe.resolveCard();
    await old;
  });
  assert.equal(await employee.locator('.dashboard-value').textContent(),'3건');
  await leave.waitFor();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  if(process.env.DASHBOARD_SYNC_OUTPUT){
    await p.locator('.dashboard-home-heading').evaluate(el=>el.scrollIntoView({block:'start'}));
    await p.screenshot({path:process.env.DASHBOARD_SYNC_OUTPUT+'/dashboard-'+width+'.png'});
    await review.evaluate(el=>el.scrollIntoView({block:'end'}));
    await p.screenshot({path:process.env.DASHBOARD_SYNC_OUTPUT+'/cards-'+width+'.png'});
  }
  await p.evaluate(async()=>{
    probe.holdDashboard=true;
    const old=TaejangDashboard.render();
    await TaejangDashboard.openMenu('employee.manage');
    probe.resolveOld();
    await old;
  });
  assert.equal(await input.count(),1,'late dashboard response cannot replace employee management');
  await p.evaluate(async()=>{
    window.role='promotion_staff';
    await TaejangDashboard.openMenu('dashboard');
  });
  for(const [label,view] of [['보완 글 확인','promotion.revision'],['새 태장 소식 작성','promotion.write']]){
    await p.getByRole('button',{name:label,exact:true}).click();
    await p.getByRole('heading',{name:view,exact:true}).waitFor();
    assert.equal(new URL(p.url()).searchParams.get('view'),view);
    await p.goBack();
    await p.locator('.dashboard-grid').waitFor();
  }
  // A dashboard shortcut must be usable under the same rules as the menu.
  await p.addScriptTag({url:'/app/assets/capability-ui-gates.js'});
  await p.addScriptTag({url:'/app/assets/platform-ui-settings.js'});
  await p.evaluate(async()=>{
    window.role='operations_manager';
    probe.decisions=[];
    await TaejangMenuAuthority.refresh();
    await TaejangDashboard.render();
    await TaejangPlatformUiSettings.refresh();
    await TaejangDashboardPriorityCards.sync();
  });
  await p.getByRole('button',{name:'대시보드 편집',exact:true}).click();
  await p.getByRole('button',{name:'+ 카드 추가',exact:true}).click();
  const picker=p.locator('[data-dashboard-card-picker]');
  const choice=key=>picker.locator('[data-dashboard-add-card="'+key+'"]');
  await choice('promotion.write').waitFor();
  assert.equal(await p.locator('#app-nav [data-menu-key^="support."]').count(),0);
  assert.equal(await p.locator('[data-dashboard-card-key^="support."]').count(),0);
  if(process.env.DASHBOARD_SYNC_OUTPUT) {
    await picker.evaluate(node=>node.scrollIntoView({block:'start'}));
    await p.screenshot({path:process.env.DASHBOARD_SYNC_OUTPUT+'/picker-'+width+'.png'});
  }
  const excluded=['support.radar','support.mywork','support.profile','employee.organization','promotion.revision','payslip.issue'];
  assert.deepEqual(await picker.locator('[data-dashboard-add-card]').evaluateAll((buttons,keys)=>
    buttons.map(b=>b.dataset.dashboardAddCard).filter(k=>keys.includes(k)),excluded),[],
    'a broad capability set cannot create cards for missing org membership or another role');
  const toggleCorrection=enabled=>p.evaluate(enabled=>{
    TaejangApp.can=code=>enabled || code!=='attendance.correct';
    document.dispatchEvent(new CustomEvent('taejang-capabilities-ready'));
  },enabled);
  await choice('attendance.correct').waitFor();
  await toggleCorrection(false);
  await choice('attendance.correct').waitFor({state:'detached'});
  await toggleCorrection(true);
  await choice('attendance.correct').waitFor();
  const salesKeys=['erp_sales.manage','erp_sales.quotation','erp_sales.contracts'];
  const setSales=allowed=>p.evaluate(async allowed=>{
    probe.decisions=allowed?[]:[{menu_key:'erp_sales.manage',allowed:false}];
    await TaejangMenuAuthority.refresh();
  },allowed);
  for(const key of salesKeys)await choice(key).waitFor();
  await setSales(false);
  for(const key of salesKeys){
    assert.equal(await choice(key).count(),0,'revoked sales entry remained in open picker: '+key);
    assert.equal(await p.evaluate(k=>!!TaejangDashboardPriorityCards.addCardByKey(k),key),false);
  }
  await setSales(true);
  for(const key of salesKeys)await choice(key).waitFor();
  await choice('promotion.write').click();
  const shortcut=p.locator('[data-dashboard-shortcut-card][data-dashboard-card-key="promotion.write"]');
  await shortcut.waitFor();
  await p.evaluate(async()=>{
    probe.decisions=[{menu_key:'promotion.write',allowed:false}];
    await TaejangMenuAuthority.refresh();
  });
  assert.equal(await shortcut.count(),0,'revocation removes an added shortcut during editing');
  assert.equal(await p.evaluate(()=>TaejangPlatformUiSettings.isDashboardEditing()),true);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  console.log('DASHBOARD_PICKER_PASS:'+width);
  // A settings request can finish after a different view has accepted input.
  await p.evaluate(async()=>{
    window.confirm=()=>true;
    const call=TaejangApp.rpc;
    TaejangApp.rpc=async(name,params)=>{
      const visibility=probe.visibility;
      if(name===probe.defer){
        probe.defer=null;
        await new Promise((resolve,reject)=>{probe.finish=fail=>fail?reject(new Error('late')):resolve();});
      }
      if(name==='get_my_navigation_visibility')return {hidden_menu_keys:visibility||[]};
      if(name==='get_platform_navigation_settings')return {roles:[{code:'operations_manager',name:'운영총괄'}]};
      if(name==='get_menu_authority_administration')return {accounts:[],menus:[],decisions:[]};
      return call(name,params);
    };
  });
  const settings=p.locator('[data-platform-settings-action]');
  const defer=rpc=>p.evaluate(name=>{probe.finish=null;probe.defer=name;},rpc);
  const release=async(fail=false)=>{
    await p.evaluate(fail=>probe.finish(fail),fail);
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
  };
  const leaveSettings=async()=>{
    await p.waitForFunction(()=>probe.finish!==null);
    await p.evaluate(()=>TaejangDashboard.openMenu('employee.manage'));
    await input.fill('저장 전 부서명');
  };
  for(const fail of [false,true]){
    await defer('get_my_navigation_visibility');
    await p.evaluate(async()=>{
      probe.visibility=[];
      probe.oldVisibility=TaejangPlatformUiSettings.refresh();
      probe.visibility=['erp_sales.manage'];
      await TaejangPlatformUiSettings.refresh();
    });
    await release(fail);
    await p.evaluate(()=>probe.oldVisibility);
    assert.equal(await p.locator('#app-nav [data-menu-key="erp_sales.manage"]').getAttribute('data-role-hidden'),'1',
      'a stale visibility read must not undo a more recent preference');
    await defer('get_platform_navigation_settings');
    await settings.click();
    await leaveSettings();
    await release(fail);
    assert.equal(await input.count(),1,'late settings response replaced employee input');
    assert.equal(await input.inputValue(),'저장 전 부서명');
    assert.equal(await input.evaluate(node=>node===document.activeElement),true);
    if(!fail && process.env.DASHBOARD_SYNC_OUTPUT)await p.screenshot({path:process.env.DASHBOARD_SYNC_OUTPUT+'/after-'+width+'.png'});
  }
  await p.evaluate(async()=>{
    const call=TaejangApp.rpc;
    TaejangApp.rpc=async(name,params)=>name==='get_my_menu_authority'
      ? {version:1,can_manage:true,decisions:[]} : call(name,params);
    await TaejangMenuAuthority.refresh();
  });
  await defer('get_menu_authority_administration');
  await settings.click();
  await leaveSettings();
  await release();
  assert.equal(await input.count(),1,'late settings permissions replaced employee input');
  await settings.click();
  await p.getByRole('heading',{name:'플랫폼 설정'}).waitFor();
  if(process.env.DASHBOARD_SYNC_OUTPUT)await p.screenshot({path:process.env.DASHBOARD_SYNC_OUTPUT+'/settings-'+width+'.png'});
  await p.getByRole('button',{name:'사이드바 메뉴 순서 편집'}).click();
  await defer('save_my_ui_preferences');
  await p.getByRole('button',{name:'메뉴 순서 저장'}).click();
  await leaveSettings();
  await release();
  assert.equal(await input.count(),1,'late layout save reopened settings');
  assert.equal(await input.inputValue(),'저장 전 부서명');
  console.log('SETTINGS_HANDOFF_PASS:'+width);
  for(const file of ['attendance-roster-sort','attendance-integrity-ui']){
    await p.addScriptTag({url:'/app/assets/'+file+'.js'});
  }
  await p.addScriptTag({url:'/app/assets/employee-common-home-v1.js'});
  await p.evaluate(()=>TaejangDashboard.openMenu('attendance.correct'));
  const back=p.getByRole('button',{name:'대시보드로',exact:true});
  await back.click();
  await p.locator('.dashboard-grid').waitFor();
  await employee.waitFor();
  if(width===390)assert.ok((await p.locator('#sidebar-toggle').boundingBox()).y>=0,'menu button cropped on dashboard return');
  if(process.env.DASHBOARD_SYNC_OUTPUT)await p.screenshot({path:process.env.DASHBOARD_SYNC_OUTPUT+'/return-'+width+'.png'});
  assert.equal(new URL(p.url()).searchParams.get('view'),'dashboard');
  assert.equal(await p.locator('#app-nav [aria-current="page"]').getAttribute('data-menu-key'),'dashboard');
  await p.evaluate(()=>TaejangDashboard.openMenu('attendance.correct'));
  await back.waitFor();
  await p.getByRole('button',{name:'직원 홈',exact:true}).click();
  await p.getByRole('button',{name:'운영팀 업무 열기'}).click();
  await p.locator('.dashboard-grid').waitFor();
  assert.equal(new URL(p.url()).searchParams.get('view'),'dashboard');
  const historyCount=await p.evaluate(()=>history.length);
  await p.getByRole('button',{name:'직원 홈',exact:true}).click();
  await p.getByRole('button',{name:'운영팀 업무 열기'}).click();
  await p.locator('.dashboard-grid').waitFor();
  assert.equal(await p.evaluate(()=>history.length),historyCount);
  await p.goBack();
  await back.waitFor();
  console.log('ATTENDANCE_RETURN_PASS:'+width);
  assert.deepEqual(errors,[]);
  await p.close();
  console.log('DASHBOARD_SYNC_PASS:'+width);
}
for(const width of [1440,390]){
const p=await b.newPage({viewport:{width,height:900}});p.on('pageerror',error=>console.error(error));await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.pathname.startsWith('/app/assets/'))return r.fulfill({contentType:'text/javascript',body:await fs.readFile(new URL('..'+u.pathname,import.meta.url),'utf8')});return r.fulfill({contentType:'text/html',body:fixture});});
await p.goto('http://fixture.test/?view=employee.manage');await p.waitForFunction(()=>opens.length===1);assert.equal(await p.locator('main h2').innerText(),'employee.existing');
await p.reload();await p.waitForFunction(()=>opens.length===1);
const search=p.locator('#menu-search');
await search.fill('직원관리');
assert.equal(await p.locator('[data-menu-key="employee.manage"].menu-filtered').count(),0);
assert.equal(await p.locator('[data-menu-key="notice.manage"].menu-filtered').count(),1);
await search.fill('일치하지않는검색');
assert.equal(await p.locator('#menu-search-status').innerText(),'일치하는 메뉴가 없습니다.');
await search.press('Escape');
assert.equal(await p.locator('.menu-filtered').count(),0);
await p.locator('#sidebar-toggle').click();
await p.locator('#sidebar-close').click();
assert.equal(await p.locator('#sidebar-toggle').getAttribute('aria-label'),'메뉴 열기');
await p.addScriptTag({url:'/app/assets/platform-ui-settings.js'});
const settingsHeading=p.getByRole('heading',{name:'플랫폼 설정',exact:true});
await p.locator('[data-platform-settings-action]').click();
await settingsHeading.waitFor();
assert.equal(await p.locator('#app-nav [aria-current]').count(),0);
await search.fill('용역');
await search.press('Enter');
assert.equal(await p.locator('[data-platform-settings-action]').getAttribute('aria-current'),'page');
await search.fill('월간용역서류');
await search.press('Enter');await p.waitForFunction(()=>location.search.includes('monthly_client_documents.manage'));assert.equal(await p.locator('main h2').innerText(),'monthly_client_documents.manage');
// Settings has its own history entry between employee management and monthly documents.
await p.goBack();await settingsHeading.waitFor();
assert.equal(new URL(p.url()).searchParams.get('view'),'settings');
assert.equal(await p.locator('[data-platform-settings-action]').getAttribute('aria-current'),'page');
await p.goBack();await p.getByRole('heading',{name:'employee.existing',exact:true}).waitFor();
assert.equal(new URL(p.url()).searchParams.get('view'),'employee.manage');
await p.goForward();await settingsHeading.waitFor();
assert.equal(new URL(p.url()).searchParams.get('view'),'settings');
await p.goForward();await p.getByRole('heading',{name:'monthly_client_documents.manage',exact:true}).waitFor();
assert.equal(new URL(p.url()).searchParams.get('view'),'monthly_client_documents.manage');
const count=await p.evaluate(()=>opens.length);await p.locator('[data-menu-key="monthly_client_documents.manage"]').click();assert.equal(await p.evaluate(()=>opens.length),count);
await p.getByLabel('합성 입력').fill('보존');p.once('dialog',d=>d.dismiss());await p.locator('[data-menu-key="notice.manage"]').click();assert.equal(await p.getByLabel('합성 입력').inputValue(),'보존');
p.once('dialog',d=>d.accept());await p.locator('[data-menu-key="notice.manage"]').click();await p.waitForFunction(()=>document.querySelector('main h2').textContent==='notice-admin-panel');
await p.evaluate(()=>{allowed=false;});await p.locator('[data-menu-key="attendance.view"]').click();await p.waitForFunction(()=>document.body.textContent.includes('접근할 권한이 없습니다'));
await p.goto('http://fixture.test/?view=task.manage');await p.getByText('찾을 수 없는 업무 주소입니다.').waitFor();assert.equal(await p.locator('[data-menu-key="task.manage"]').count(),0);
for(const key of ['support.profile','support.radar','support.mywork']){
  await p.goto('http://fixture.test/?view='+key);
  await p.getByText('찾을 수 없는 업무 주소입니다.').waitFor();
  assert.equal(await p.locator('[data-menu-key^="support."]').count(),0);
  assert.equal(await p.evaluate(()=>opens.length),0);
}
await p.goto('http://fixture.test/?view=bad-address');await p.getByText('찾을 수 없는 업무 주소입니다.').waitFor();
await p.getByRole('button',{name:'대시보드로',exact:true}).click();await p.waitForFunction(()=>location.search.includes('dashboard'));
// Unknown counts must not become a false zero. Only a positive queue gets a pending marker.
await p.locator('.dashboard-grid').waitFor();
for (const [payload, expected] of [[{},null],[{review_items:[]},'0건'],[{review_items:[{},{}]},'2건']]) {
  await p.evaluate(async data=>{window.TaejangApp.rpc=async()=>data;await TaejangDashboard.render();},payload);
  const card=p.locator('.dashboard-card').filter({hasText:'중요 홍보 승인'});
  assert.equal(await card.evaluate(n=>n.querySelector('.dashboard-value')?.textContent??null),expected);
  assert.equal(await card.getAttribute('data-pending'),expected==='2건'?'1':null);
}
await p.getByText('홍보 검토 열기',{exact:true}).click();
await p.waitForFunction(()=>location.search.includes('promotion.review'));
// Slow access check: menu clicks go through the real sidebar event handler.
await p.goto('http://fixture.test/?view=employee.manage');
await p.getByRole('heading',{name:'employee.existing',exact:true}).waitFor();
await p.evaluate(()=>{window.asked=[];let release;
  const gate=new Promise(resolve=>{release=resolve;});window.releaseAuthority=release;
  window.TaejangMenuAuthority={beforeOpen:async(key,allowed)=>{asked.push(key);if(key==='promotion.review')await gate;return allowed;}};
});
await p.locator('[data-menu-key="promotion.review"]').click();
await p.locator('[data-menu-key="promotion.sent"]').click();
await p.locator('[data-menu-key="attendance.view"]').click();
assert.equal(await p.locator('main h2').innerText(),'employee.existing','in-flight access check does not retire the open view');
await p.evaluate(()=>releaseAuthority());
await p.getByRole('heading',{name:'attendance.view',exact:true}).waitFor();
assert.deepEqual(await p.evaluate(()=>asked),['promotion.review','attendance.view'],'last click survives; superseded pages are not opened');
assert.deepEqual(await p.evaluate(()=>opens),['employee.existing','attendance.view']);
assert.equal(new URL(p.url()).searchParams.get('view'),'attendance.view');
assert.equal(await p.locator('#desktop-page-title').innerText(),'출근부');
assert.equal(await p.locator('#app-nav [aria-current="page"]').getAttribute('data-menu-key'),'attendance.view');
await p.goBack();await p.getByRole('heading',{name:'employee.existing',exact:true}).waitFor();
await p.goForward();await p.getByRole('heading',{name:'attendance.view',exact:true}).waitFor();

// A queued native Back keeps the browser-selected history entry, including
// its query; no late click may insert its own stale history entry.
await p.evaluate(()=>{let release;const gate=new Promise(resolve=>{release=resolve;});window.releaseHistoryAuthority=release;
  window.TaejangMenuAuthority.beforeOpen=async(key,allowed)=>{if(key==='promotion.review')await gate;return allowed;};
});
await p.locator('[data-menu-key="promotion.review"]').click();
await p.goBack();
await p.evaluate(()=>releaseHistoryAuthority());
await p.getByRole('heading',{name:'employee.existing',exact:true}).waitFor();
assert.equal(new URL(p.url()).searchParams.get('view'),'employee.manage');
assert.equal(await p.locator('#app-nav [aria-current="page"]').getAttribute('data-menu-key'),'employee.manage');
await p.goForward();
await p.getByRole('heading',{name:'attendance.view',exact:true}).waitFor();

// A committed view may still be fetching. Old content is retired, and a
// later action cannot race a feature which is settling into the shared DOM.
await p.evaluate(()=>{let release;const gate=new Promise(resolve=>{release=resolve;});window.releaseRender=release;
  const original=TaejangIssue207Ux.openSent;
  TaejangIssue207Ux.openSent=async()=>{await gate;original();};
});
await p.locator('[data-menu-key="promotion.sent"]').click();
await p.getByRole('heading',{name:'보낸 글',exact:true}).waitFor();
assert.equal(await p.locator('main h2').count(),0,'new title never sits above the old body');
await p.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-open-service-documents',{detail:{companyId:'sample-42',month:'2026-11'}})));
await p.evaluate(()=>releaseRender());
await p.getByRole('heading',{name:'monthly_client_documents.manage',exact:true}).waitFor();
assert.deepEqual(await p.evaluate(()=>serviceSelection),{companyId:'sample-42',month:'2026-11'});
assert.equal(new URL(p.url()).searchParams.get('serviceCompany'),'sample-42');
await p.getByLabel('합성 입력').fill('작성 중인 입력');
p.once('dialog',d=>d.dismiss());
await p.goBack();
await p.waitForFunction(()=>location.search.includes('serviceCompany=sample-42'));
assert.equal(await p.getByLabel('합성 입력').inputValue(),'작성 중인 입력');

await p.goto('http://fixture.test/?view=employee.manage&login=1');assert.equal(await p.evaluate(()=>opens.length),0);await p.evaluate(()=>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:role,label:'합성 역할'}})));await p.waitForFunction(()=>opens.length===1);
console.log(JSON.stringify({width,direct:true,reload:true,history:true,dirtyGuard:true,denied:true,invalid:true,loginDeferred:true}));await p.close();
}

// Personal delegation uses the same shell and direct URL gate without changing role.
const delegatedFixture=fixture
 .replace('<div id="desktop-app-shell">','<div id="general-worker-board"></div><div id="desktop-app-shell">')
 .replace("window.allowed=true;window.role='operations_manager';", "window.allowed=false;window.personalAllowed=true;window.role=new URL(location.href).searchParams.get('role');")
 .replace('rpc:async()=>[]',"rpc:async name=>name==='get_my_menu_authority'?{version:1,can_manage:false,decisions:[{menu_key:'employee.manage',allowed:personalAllowed}]}:[]")
 .replace('<script src="/app/assets/dashboard-shell.js">','<script src="/app/assets/menu-authority.js"></script><script src="/app/assets/dashboard-shell.js">')
 .replace("if(!new URL(location.href).searchParams.has('login'))document.dispatchEvent", "TaejangMenuAuthority.refresh().then(()=>document.dispatchEvent")
 .replace("{detail:{route:role,label:'합성 역할'}}));</script>","{detail:{route:role,label:'합성 역할'}})));</script>");
for(const role of ['general_worker','promotion_staff','promotion_lead']) {
 const p=await b.newPage({viewport:{width:390,height:900}});const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',async r=>{
  const u=new URL(r.request().url());
  if(u.pathname.startsWith('/app/assets/'))return r.fulfill({contentType:'text/javascript',body:await fs.readFile(new URL('..'+u.pathname,import.meta.url),'utf8')});
  return r.fulfill({contentType:'text/html',body:delegatedFixture});
 });
 await p.goto('http://fixture.test/?view=employee.manage&role='+role);
 await p.getByRole('heading',{name:'employee.existing',exact:true}).waitFor();
 assert.equal(await p.evaluate(()=>TaejangApp.getRoute()),role,'delegation does not impersonate operations role');
 await p.evaluate(async()=>{personalAllowed=false;await TaejangMenuAuthority.refresh();});
 assert.equal(await p.locator('main h2').innerText(),'이 메뉴의 접근 권한이 변경되었습니다.');
 assert.equal(await p.locator('[data-menu-key="employee.manage"]').count(),0,'revoked menu is removed');
 assert.deepEqual(errors,[]);
 await p.close();
 console.log(JSON.stringify({role,personalDirectUrl:true,revocation:true,actualRoleUnchanged:true}));
}
// An access notice is not a loaded view. A fresh grant must make the very same URL usable.
for (const width of [390,1440]) {
 const p=await b.newPage({viewport:{width,height:900}});
 p.setDefaultTimeout(4500);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const pageHtml=delegatedFixture.replace('window.personalAllowed=true','window.personalAllowed=false');
 await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.pathname.startsWith('/app/assets/'))return r.fulfill({contentType:'text/javascript',body:await fs.readFile(new URL('..'+u.pathname,import.meta.url),'utf8')});
   return r.fulfill({contentType:'text/html',body:pageHtml});
 });
 const url='http://fixture.test/?view=employee.manage&role=promotion_staff';
 await p.goto(url);
 await p.getByText('이 화면에 접근할 권한이 없습니다.').waitFor();
 const employee=p.locator('[data-menu-key="employee.manage"]');
 await p.evaluate(async()=>{personalAllowed=true;await TaejangMenuAuthority.refresh();});
 assert.equal(await employee.getAttribute('aria-current'),null,'newly granted menu is not yet open');
 await employee.click();
 await p.getByRole('heading',{name:'employee.existing',exact:true}).waitFor();
 assert.equal(p.url(),url);
 assert.equal(await p.evaluate(()=>opens.length),1);
 await p.evaluate(async()=>{
   // Model a legacy panel hiding the shared workspace while it is active.
   document.querySelector('main').hidden=true;
   TaejangAppWorkspaceSurface.showDashboard=()=>{document.querySelector('main').hidden=false;};
   personalAllowed=false;
   await TaejangMenuAuthority.refresh();
 });
 await p.getByText('이 메뉴의 접근 권한이 변경되었습니다.').waitFor();
 assert.equal(await employee.count(),0);
 assert.equal(await p.locator('#app-nav [aria-current="page"]').count(),0);
 assert.equal(await p.locator('#desktop-page-title').innerText(),'업무 접근 안내');
 await p.evaluate(async()=>{personalAllowed=true;await TaejangMenuAuthority.refresh();});
 await employee.click();
 await p.getByLabel('합성 입력').waitFor();
 await p.evaluate(async()=>{
   // The server can remove the personal decision entirely, falling back to the actual role.
   TaejangApp.rpc=async()=>({version:1,can_manage:false,decisions:[]});
   await TaejangMenuAuthority.refresh();
 });
 assert.equal(await p.getByLabel('합성 입력').count(),0,'cleared grant no longer holds the private view open');
 // A late feature render must not bring the withdrawn view back.
 await p.evaluate(async()=>{
   const open=TaejangEmployeeManagement.openEmployeeManagement;
   TaejangEmployeeManagement.openEmployeeManagement=async view=>{
     await new Promise(resolve=>{window.finishEmployee=resolve;});
     open(view);
   };
   TaejangApp.rpc=async()=>({version:1,can_manage:false,decisions:[{menu_key:'employee.manage',allowed:personalAllowed}]});
   await TaejangMenuAuthority.refresh();
 });
 await employee.click();
 await p.waitForFunction(()=>!!window.finishEmployee);
 await p.evaluate(async()=>{personalAllowed=false;await TaejangMenuAuthority.refresh();finishEmployee();});
 await p.waitForFunction(()=>opens.length===3);
 assert.equal(await p.getByLabel('합성 입력').count(),0);
 await p.getByRole('button',{name:'대시보드로',exact:true}).click();
 await p.locator('.dashboard-grid').waitFor();
 // A failed recheck is recoverable, but cannot leave restricted content on screen.
 await p.goto(url);
 await p.getByText('이 화면에 접근할 권한이 없습니다.').waitFor();
 await p.evaluate(async()=>{personalAllowed=true;await TaejangMenuAuthority.refresh();});
 await employee.click();
 await p.getByLabel('합성 입력').waitFor();
 await p.evaluate(async()=>{
   const rpc=TaejangApp.rpc;
   TaejangApp.rpc=async()=>{throw new Error('OFFLINE');};
   await TaejangMenuAuthority.refresh().catch(()=>{});
   TaejangApp.rpc=rpc;
 });
 assert.equal(await p.getByLabel('합성 입력').count(),0);
 await p.getByRole('button',{name:'다시 시도',exact:true}).click();
 await p.getByLabel('합성 입력').waitFor();
 assert.equal(await p.evaluate(()=>opens.length),2);
 // A role downgrade hides the desktop shell. The notice belongs on the visible board.
 await p.evaluate(async()=>{
   window.role='general_worker';
   TaejangMenuAuthority.hasDelegatedMenus=()=>false;
   TaejangMenuAuthority.allowed=(_,fallback)=>fallback;
   document.addEventListener('taejang-capabilities-ready',()=>{
     window.scrubSawEditor=!!document.querySelector('main input');
   },{once:true});
   document.dispatchEvent(new CustomEvent('taejang-capabilities-ready'));
 });
 assert.equal(await p.evaluate(()=>scrubSawEditor),true);
 assert.equal(await p.locator('#desktop-app-shell').isVisible(),false);
 assert.equal(await p.getByLabel('합성 입력').count(),0);
 await p.locator('#general-worker-board').getByText('접근 권한을 다시 확인해 주세요.',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 await p.close();
 console.log(JSON.stringify({width,retry:true,sameAddressGrant:true,revokedPanel:true,removedGrant:true}));
}
}finally{await b.close();}
