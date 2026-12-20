import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const scripts = Object.fromEntries(await Promise.all(['app-ui.js','menu-authority.js','platform-navigation-registry.js','platform-ui-settings.js']
  .map(async name=>['/assets/'+name,await readFile('app/assets/'+name,'utf8')])));
const styles = Object.fromEntries(await Promise.all(['dashboard-shell.css','admin-authoring.css','dashboard-accent-theme.css']
  .map(async name=>['/assets/'+name,await readFile('app/assets/'+name,'utf8')])));
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/assets/dashboard-shell.css">
<div id="desktop-app-shell"><button type="button" id="fixture-settings">설정</button>
<nav id="app-nav">
 <button data-menu-key="logistics.manage">물류 견적·거래</button>
 <button data-menu-key="employee.manage">직원 관리</button>
 <button data-menu-key="payroll.manage" hidden data-capability-denied="1">급여 관리</button>
</nav><main id="dashboard-main" class="dashboard-main" tabindex="-1"></main></div>
<script>
window.calls=[]; window.sidebarCalls=[]; window.navigationVisibility={};
const lead={code:'lead',name:'부서 팀장',sort_order:40};
const worker={code:'worker',name:'일반 근로자',sort_order:90};
window.context={accounts:[
 {id:'00000000-0000-4000-8000-000000000002',display_name:'다 합성 직원',position:worker},
 {id:'00000000-0000-4000-8000-000000000004',display_name:'자 합성 팀장',position:lead},
 {id:'00000000-0000-4000-8000-000000000005',display_name:'직책 미등록 계정',position:null},
 {id:'00000000-0000-4000-8000-000000000003',display_name:'가 합성 직원',position:worker}],
 menus:[{menu_key:'employee.manage',label:'직원 관리',scope_summary:'조회·수정·보관·복원, 권한 재위임 제외',sensitive_fields:['이메일','주민번호'],adapter_ready:true},
 {menu_key:'support.radar',label:'지원사업 레이더',scope_summary:'공고 확인',sensitive_fields:[],adapter_ready:false},
 {menu_key:'payroll.manage',label:'급여 관리',scope_summary:'급여 조회·수정',sensitive_fields:['급여'],adapter_ready:false}],decisions:[]};
const logistics={id:'00000000-0000-4000-8000-000000000006',code:'logistics_lead',name:'물류팀장',sort_order:41};
const navigation={roles:[
 {code:'department_lead',name:lead.name,sort_order:40},
 {code:'operations_manager',name:'운영총괄',sort_order:20},
 {code:'ceo',name:'대표이사',sort_order:10}],
 visibility:[],sidebar_positions:[logistics],
 sidebar_accounts:context.accounts.map(account=>({...account,position:account.position===lead?logistics:account.position})),
 sidebar_overrides:[]};
window.TaejangApp={can:()=>true,getRoute:()=> 'operations_manager',rpc:async(name,body)=>{
 if(name==='get_my_menu_authority')return structuredClone(window.myAuthority ?? {version:1,can_manage:true,decisions:[]});
 if(name==='get_menu_authority_administration')return structuredClone(context);
 if(name==='get_platform_navigation_settings')return structuredClone(navigation);
 if(name==='get_my_navigation_visibility')return structuredClone(window.navigationVisibility);
 if(name==='get_my_ui_preferences')return {};
 if(name==='save_sidebar_visibility_override'){
   sidebarCalls.push(body);
   const targetKey=body.p_scope+'_id';
   const revision=body.p_expected_revision+1;
   navigation.sidebar_overrides=navigation.sidebar_overrides.filter(row=>row[targetKey]!==body.p_target_id);
   navigation.sidebar_overrides.push({[targetKey]:body.p_target_id,revision,visibility:body.p_visibility});
   return revision;
 }
 if(name==='set_profile_menu_authority'){
   calls.push(body);context.decisions=[{profile_id:body.p_profile_id,menu_key:body.p_menu_key,allowed:body.p_allowed,revision:body.p_expected_revision+1}];return {ok:true};
 }
 throw Error('unexpected RPC '+name);
}};
</script><script src="/assets/platform-navigation-registry.js"></script><script src="/assets/app-ui.js"></script><script>
document.querySelector('#fixture-settings').addEventListener('click',async()=>{
  await TaejangMenuAuthority.refresh();
  document.dispatchEvent(new CustomEvent('taejang-open-platform-settings'));
});
</script>`;
const server = http.createServer((req,res)=>{
  const type = req.url.endsWith('.js') ? 'application/javascript' : req.url.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8';
  res.setHeader('Content-Type',type);
  // Unrelated feature modules should complete loading without running against synthetic data.
  res.end(scripts[req.url] ?? styles[req.url] ?? (req.url==='/' ? html : ''));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || '/usr/bin/chromium'});
  for(const width of [390,1440]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
    page.on('dialog',dialog=>dialog.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(()=>typeof window.TaejangPlatformUiSettings?.renderSettings==='function');
    await page.evaluate(()=>window.TaejangFeatureModulesReady);
    assert.equal(await page.locator('script[src*="support-radar"],link[href*="support-radar"]').count(),0);
    const formImports = await page.locator('link[href="/assets/dashboard-shell.css"]').evaluate(link=>
      Array.from(link.sheet.cssRules).filter(rule=>rule instanceof CSSImportRule
        && rule.href.endsWith('/admin-authoring.css') && rule.styleSheet?.cssRules.length).length);
    assert.equal(formImports,1,'the ERP shell has loaded the common form rules before opening Settings');
    await page.getByRole('button',{name:'설정',exact:true}).click();
    const accounts=page.getByLabel('권한을 변경할 계정');
    await accounts.waitFor();
    assert.equal(await accounts.evaluate(select=>getComputedStyle(select.closest('label')).display),'grid','the first Settings visit uses the common form layout');
    assert.deepEqual(await accounts.locator('optgroup').evaluateAll(groups=>groups.map(group=>[
      group.label,...Array.from(group.children,option=>option.value.slice(-1))
    ])),[['부서 팀장','4'],['일반 근로자','3','2'],['직책 미지정','5']]);
    await accounts.selectOption('00000000-0000-4000-8000-000000000002');
    assert.equal(await page.locator('.platform-settings-shell').getByText(/지원사업|기업 프로필/).count(),0);
    const employee=page.locator('fieldset').filter({has:page.locator('legend',{hasText:'직원 관리'})});
    const payroll=page.locator('fieldset').filter({has:page.locator('legend',{hasText:'급여 관리'})});
    assert.equal(await employee.evaluate(el=>getComputedStyle(el).display),'grid','permission cards load the ERP style');
    assert.ok((await employee.getByRole('button',{name:'허용',exact:true}).boundingBox()).height>=44);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await payroll.getByRole('button',{name:'허용',exact:true}).isDisabled(),true);
    await employee.getByRole('button',{name:'허용',exact:true}).click();
    assert.equal(await page.evaluate(()=>calls.length),0,'reason required before write');
    await page.getByLabel('직원 관리 권한 변경 사유').fill('합성 메뉴 위임 검사');
    await employee.getByRole('button',{name:'허용',exact:true}).click();
    await page.getByRole('status').filter({hasText:'허용했습니다.'}).waitFor();
    await page.getByLabel('직원 관리 권한 변경 사유').fill('합성 메뉴 회수 검사');
    await employee.getByRole('button',{name:'회수',exact:true}).click();
    await page.getByRole('status').filter({hasText:'회수했습니다.'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>calls.map(call=>[call.p_allowed,call.p_expected_revision])),[[true,0],[false,1]]);
    assert.equal(await employee.getByText('현재 회수 · 기존 역할 권한보다 우선').count(),1);

    const card=page.locator('section').filter({has:page.getByRole('heading',{name:'직책·역할별 사이드바 메뉴'})});
    const target=card.getByLabel('직책·역할 선택');
    const staff=card.getByLabel('메뉴를 설정할 직원 계정');
    const logistics=card.getByLabel('물류 견적·거래',{exact:true});
    const save=card.getByRole('button',{name:'메뉴 설정 저장'});
    const status=card.getByRole('status');
    assert.deepEqual(await target.locator('option').allTextContents(),['대표이사','운영총괄','부서 팀장','물류팀장','직원 개인별']);
    assert.equal(await staff.isVisible(),false);
    await target.selectOption({label:'물류팀장'});
    await logistics.selectOption('hide');
    await save.click();
    await status.filter({hasText:'저장했습니다.'}).waitFor();
    await target.selectOption('profile');
    assert.equal(await save.isVisible(),false);
    await staff.selectOption('00000000-0000-4000-8000-000000000004');
    assert.equal(await staff.locator('optgroup').first().getAttribute('label'),'물류팀장');
    assert.equal(await logistics.inputValue(),'');
    await logistics.selectOption('show');
    await save.click();
    await status.filter({hasText:'저장했습니다.'}).waitFor();
    await card.getByRole('button',{name:'기본값으로 초기화'}).click();
    await status.filter({hasText:'초기화했습니다.'}).waitFor();
    assert.equal(await logistics.inputValue(),'');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(await page.evaluate(()=>sidebarCalls.map(call=>[
      call.p_scope,call.p_target_id.slice(-1),call.p_expected_revision,call.p_visibility
    ])),[['position','6',0,{'logistics.manage':false}],['profile','4',0,{'logistics.manage':true}],['profile','4',1,{}]]);
    assert.equal(await page.evaluate(()=>calls.length),2,'display preferences never write menu authority');

    await page.evaluate(async()=>{
      window.myAuthority={version:1,can_manage:false,decisions:[{menu_key:'employee.manage',allowed:false}]};
      await TaejangMenuAuthority.refresh();
      window.navigationVisibility={
        hidden_menu_keys:['logistics.manage'],
        sidebar_visibility:{'logistics.manage':true,'employee.manage':true,'payroll.manage':true}
      };
      await TaejangPlatformUiSettings.refresh();
    });
    assert.equal(await page.locator('#app-nav [data-menu-key="logistics.manage"]').isVisible(),true);
    assert.equal(await page.locator('#app-nav [data-menu-key="employee.manage"]').isVisible(),false);
    assert.equal(await page.locator('#app-nav [data-menu-key="payroll.manage"]').isVisible(),false);
    await page.evaluate(async()=>{
      window.navigationVisibility.sidebar_visibility['logistics.manage']=false;
      await TaejangPlatformUiSettings.refresh();
    });
    assert.equal(await page.locator('#app-nav [data-menu-key="logistics.manage"]').isVisible(),false);

    await page.evaluate(()=>{delete window.myAuthority;});
    await page.getByRole('button',{name:'설정',exact:true}).click();
    assert.equal(await page.locator('link[rel="stylesheet"][href$="/admin-authoring.css"]').count(),0,'opening Settings does not attach another authoring stylesheet');
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS: menu authority and sidebar display administration at 390/1440, ordering, saves, inheritance, denial and reset');
} finally {
  await browser?.close(); await new Promise(resolve=>server.close(resolve));
}
