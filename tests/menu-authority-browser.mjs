import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const scripts = Object.fromEntries(await Promise.all(['app-ui.js','menu-authority.js']
  .map(async name=>['/assets/'+name,await readFile('app/assets/'+name,'utf8')])));
const styles = Object.fromEntries(await Promise.all(['dashboard-shell.css','admin-authoring.css','dashboard-accent-theme.css']
  .map(async name=>['/assets/'+name,await readFile('app/assets/'+name,'utf8')])));
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/assets/dashboard-shell.css">
<div id="desktop-app-shell"><button type="button" id="fixture-settings">설정</button><main class="dashboard-main"></main></div>
<script>
window.calls=[];
const lead={code:'lead',name:'부서 팀장',sort_order:40};
const worker={code:'worker',name:'일반 근로자',sort_order:90};
window.context={accounts:[
 {id:'00000000-0000-4000-8000-000000000002',display_name:'다 합성 직원',position:worker},
 {id:'00000000-0000-4000-8000-000000000004',display_name:'자 합성 팀장',position:lead},
 {id:'00000000-0000-4000-8000-000000000005',display_name:'직책 미등록 계정',position:null},
 {id:'00000000-0000-4000-8000-000000000003',display_name:'가 합성 직원',position:worker}],
 menus:[{menu_key:'employee.manage',label:'직원 관리',scope_summary:'조회·수정·보관·복원, 권한 재위임 제외',sensitive_fields:['이메일','주민번호'],adapter_ready:true},
 {menu_key:'payroll.manage',label:'급여 관리',scope_summary:'급여 조회·수정',sensitive_fields:['급여'],adapter_ready:false}],decisions:[]};
window.TaejangApp={rpc:async(name,body)=>{
 if(name==='get_my_menu_authority')return {version:1,can_manage:true,decisions:[]};
 if(name==='get_menu_authority_administration')return structuredClone(context);
 if(name==='set_profile_menu_authority'){
   calls.push(body);context.decisions=[{profile_id:body.p_profile_id,menu_key:body.p_menu_key,allowed:body.p_allowed,revision:body.p_expected_revision+1}];return {ok:true};
 }
 throw Error('unexpected RPC '+name);
}};
</script><script src="/assets/app-ui.js"></script><script>
// Enter Settings by its real launch event. Other Settings panels are outside this fixture.
document.querySelector('#fixture-settings').addEventListener('click',()=>document.dispatchEvent(new CustomEvent('taejang-open-platform-settings')));
document.addEventListener('taejang-open-platform-settings',async()=>{
  document.querySelector('main').replaceChildren(await TaejangMenuAuthority.administrationPanel());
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
    await page.waitForFunction(()=>typeof window.TaejangMenuAuthority?.administrationPanel==='function');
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
    await page.getByRole('button',{name:'설정',exact:true}).click();
    assert.equal(await page.locator('link[rel="stylesheet"][href$="/admin-authoring.css"]').count(),0,'opening Settings does not attach another authoring stylesheet');
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS: synthetic menu authority administration, 390/1440, position/name ordering, styles and grant/revoke/revision/not-ready');
} finally {
  await browser?.close(); await new Promise(resolve=>server.close(resolve));
}
