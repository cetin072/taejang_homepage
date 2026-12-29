import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root=process.cwd(), output=process.env.EMPLOYEE_QA_OUTPUT || path.join(os.tmpdir(),'employee-role-review');
await fs.mkdir(output,{recursive:true});
let html=await fs.readFile('tests/browser/employee-profile-gate.html','utf8');
html=html.replaceAll('../../app/assets/','/app/assets/').replaceAll('../../staff/assets/','/staff/assets/');
html=html.replace('</body>',`<script>
window.allowRole=true;window.roleFail=false;window.staleEmployee=false;window.saveCount=0;window.confirmed=false;
window.confirm=()=>confirmed;
employees[0].concurrent_work_assistant=false;
fixtureContext.positions.push({id:'lead',name:'부서 팀장'},{id:'ops',name:'운영총괄'});
const oldRpc=TaejangApp.rpc;
TaejangApp.rpc=async(name,args)=>{
 if(name==='get_employee_role_context')return {ok:true,profile_id:'profile-0',profile_updated_at:'2026-11-17T00:00:00Z',employee_updated_at:'2026-11-17T00:00:00Z',employee_basic:{...employees[0],full_name:staleEmployee?'다른 관리자 수정':employees[0].full_name},active_role_codes:['general_worker','promotion_staff'],role_codes:['general_worker','promotion_staff'],role_names:['일반 근로자','홍보 직원'],profile_position_id:'position',profile_department_id:'dept',can_manage:allowRole,recommendations:[{position_id:'position',role_code:'general_worker',role_name:'일반 근로자'},{position_id:'lead',role_code:'department_lead',role_name:'부서 팀장'}]};
 if(name==='update_employee_core_with_role'||name==='update_employee_basic_with_remote'&&args.p_role_context){saveCount++;window.lastRoleSave=args;await new Promise(r=>setTimeout(r,70));if(roleFail)throw Error('합성 저장 실패');return {ok:true};}
 return oldRpc(name,args);
};
</script></body>`);
const server=http.createServer(async(req,res)=>{try{if(req.url==='/'){res.setHeader('content-type','text/html;charset=utf-8');res.end(html);return;}const file=path.resolve(root,'.'+req.url);if(!file.startsWith(root+path.sep))throw Error('path');res.setHeader('content-type',file.endsWith('.html')?'text/html;charset=utf-8':file.endsWith('.css')?'text/css':'application/javascript');res.end(await fs.readFile(file));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
 for(const width of [1440,390,320]){
  const page=await browser.newPage({viewport:{width,height:960}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const open=async()=>{await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>TaejangEmployeeManagement.openEmployeeManagement());await page.locator('[data-employee-id="fixture-0"]').click();await page.getByText('실제 시스템 역할: 일반 근로자 · 홍보 직원',{exact:true}).waitFor();};
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async()=>{
    fixtureContext.worksites=[{id:'hq',name:'창원 본사'},{id:'other',name:'가상 농장'}];
    fixtureContext.positions.push({id:'intern',name:'인턴'},{id:'assistant',name:'근로지원인',code:'work_assistant'});
    fixtureContext.departments.push({id:'test',name:'시험 부서',code:'test_only'});
    const prev=TaejangApp.rpc;
    TaejangApp.rpc=async(n,a)=>{
      if(n==='create_employee_at_worksite'){window.registrationArgs=a;return {ok:true}}
      return prev(n,a)
    };
    await TaejangEmployeeManagement.openEmployeeManagement('new');
  });
  const field=name=>page.getByLabel(name,{exact:true});
  await field('이름').fill('가상 등록 테스트');
  await field('입사일').fill('2026-12-15');
  assert.equal(await field('부서').locator('option[value=test]').count(),0);
  assert.equal(await field('근무지').inputValue(),'hq');
  await field('근무지').selectOption('other');
  await field('직책').selectOption('assistant');
  assert.equal(await field('근로지원인 겸임').isVisible(),false);
  await field('직책').selectOption('intern');
  await field('근로지원인 겸임').check();
  await page.screenshot({path:path.join(output,'registration-'+width+'.png'),fullPage:true});
  await page.getByRole('button',{name:'직원 등록',exact:true}).click();
  await page.waitForFunction(()=>!!window.registrationArgs,null,{timeout:5000});
  const registration=await page.evaluate(()=>registrationArgs);
  assert.deepEqual([registration.p_position_id,registration.p_department_id,registration.p_worksite_id,
    registration.p_concurrent_work_assistant,registration.p_role_code],['intern',null,'other',true,undefined],
    'new intern with a concurrent designation has no implicit role');
  await open();await page.getByRole('button',{name:'수정',exact:true}).click();
  const form=page.locator('[data-employee-edit-form]'), apply=page.getByLabel('추천 역할을 확인하고 소속·직책과 함께 적용',{exact:true});
  await apply.waitFor();assert.equal(await apply.isChecked(),false);
  const chartHint=form.getByText('조직도를 다시 열면 직원 관리에서 저장한 최신 직책이 표시됩니다. 기존 부서 배치와 겸직은 유지됩니다.',{exact:true});
  assert.equal(await chartHint.isVisible(),false);
  await form.getByLabel('직책',{exact:true}).selectOption('lead');
  await chartHint.waitFor();
  await apply.check();
  await form.getByRole('button',{name:'직원정보 저장',exact:true}).click();
  assert.equal(await page.evaluate(()=>saveCount),0,'declining review does not write');
  assert.equal(await form.getByLabel('직책',{exact:true}).isEnabled(),true,'cancel restores controls');
  await page.evaluate(()=>{confirmed=true;roleFail=true;});
  await form.getByLabel('이름',{exact:true}).fill('합성 편집 보존');
  await form.getByRole('button',{name:'직원정보 저장',exact:true}).click();
  await page.waitForFunction(()=>alerts.includes('합성 저장 실패'));
  assert.equal(await form.getByLabel('이름',{exact:true}).inputValue(),'합성 편집 보존');
  assert.equal(await apply.isChecked(),true,'failed save preserves explicit choice');
  assert.deepEqual(await page.evaluate(()=>lastRoleSave.p_expected_role_codes),['general_worker','promotion_staff'],'concurrent roles retained in expected snapshot');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'responsive');
  await page.screenshot({path:path.join(output,'role-review-'+width+'.png'),fullPage:true});
  await form.getByLabel('직책',{exact:true}).selectOption('ops');assert.equal(await apply.isVisible(),false,'delegation roles not recommended');
  await form.getByLabel('직책',{exact:true}).selectOption('lead');assert.equal(await apply.isChecked(),false,'changed selection invalidates approval');
  await page.evaluate(()=>{roleFail=false;});await apply.check();
  await form.getByLabel('주소',{exact:true}).fill('가상시 역할주소로 21');
  await form.getByLabel('재택근무자',{exact:true}).check();
  await form.getByRole('button',{name:'직원정보 저장',exact:true}).dblclick();
  await page.waitForFunction(()=>!document.querySelector('[data-employee-edit-form]'));
  assert.equal(await page.evaluate(()=>saveCount),2,'double click submits once');
  assert.deepEqual(await page.evaluate(()=>[lastRoleSave.p_address,lastRoleSave.p_enabled,lastRoleSave.p_update_remote,
    lastRoleSave.p_values.position_id,lastRoleSave.p_role_context.expected_role_codes]),
    ['가상시 역할주소로 21',true,true,'lead',['general_worker','promotion_staff']],
    'address, remote permission, position and approved role are sent in one write');
  await open();await page.getByRole('button',{name:'수정',exact:true}).click();
  const employment=form.getByLabel('재직상태',{exact:true});
  const notice=form.getByText(/퇴사를 저장하면 연결 계정/);
  assert.equal(await notice.isVisible(),false);
  await form.getByLabel('직책',{exact:true}).selectOption('lead');
  await form.getByLabel('근로지원인 겸임',{exact:true}).check();
  assert.equal(await apply.isChecked(),false,'assistant designation does not grant a system role');
  await apply.check();
  await employment.selectOption('departed');
  assert.equal(await apply.isVisible(),false);
  assert.equal(await apply.isChecked(),false);
  await notice.waitFor();
  assert.match(await notice.innerText(),/가상직원 01/);
  await employment.selectOption('active');
  await apply.waitFor();
  assert.equal(await apply.isChecked(),false,'restoring employment requires a fresh role decision');
  await apply.check();
  await employment.selectOption('departed');
  await form.getByLabel('퇴사일',{exact:true}).fill('2026-12-15');
  for (const label of ['재택근무자','근로지원인 겸임']) {
    const title=form.getByLabel(label,{exact:true}).locator('..').locator('span');
    assert.ok(await title.evaluate(el=>el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight))),
      label+' stays on one line with help below');
  }
  await page.screenshot({path:path.join(output,'departure-'+width+'.png'),fullPage:true});
  await form.getByRole('button',{name:'퇴사 처리 저장',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-employee-edit-form]'));
  const write=await page.evaluate(()=>calls.find(c=>c.name==='update_employee_basic_with_remote')?.args);
  assert.equal(write.p_values.employment_status,'departed');
  assert.equal(write.p_values.concurrent_work_assistant,true);
  assert.equal(write.p_role_context,undefined);
  assert.equal(await page.evaluate(()=>saveCount),0,'no role write during departure');
  await open();await page.evaluate(()=>{allowRole=false;});await page.getByRole('button',{name:'수정',exact:true}).click();
  await page.getByText(/요청이 자동 전송되지는 않습니다/).waitFor();assert.equal(await apply.isVisible(),false,'ordinary editor cannot delegate roles');
  await open();await page.evaluate(()=>{staleEmployee=true;});await page.getByRole('button',{name:'수정',exact:true}).click();
  await page.getByText('직원정보가 변경되었습니다. 취소한 뒤 직원 목록을 다시 불러와 최신 정보로 수정해 주세요.',{exact:true}).waitFor();
  await form.getByLabel('직책',{exact:true}).selectOption('lead');
  assert.equal(await apply.isVisible(),false,'a position change cannot restore a stale role choice');
  assert.equal(await form.getByRole('button',{name:'직원정보 저장',exact:true}).isDisabled(),true,'stale form snapshot cannot overwrite newer employee');
  assert.deepEqual(errors,[]);await page.close();
 }
 const demo=await browser.newPage({viewport:{width:1440,height:1000}});
 const dataRequests=[];demo.on('request',r=>{if(['xhr','fetch'].includes(r.resourceType()))dataRequests.push(r.url());});
 await demo.goto('http://127.0.0.1:'+server.address().port+'/app/employee-role-demo.html');
 await demo.getByText('가상 직원으로 보는 화면 구성 미리보기',{exact:true}).waitFor();
 await demo.getByText('실제 시스템 역할: 일반 근로자',{exact:true}).waitFor();
 await demo.getByRole('button',{name:'수정',exact:true}).click();
 await demo.getByLabel('추천 역할을 확인하고 소속·직책과 함께 적용',{exact:true}).check();
 demo.once('dialog',d=>d.accept());await demo.getByRole('button',{name:'직원정보 저장',exact:true}).click();
 await demo.getByText('실제 시스템 역할: 일반 근로자 · 부서 팀장',{exact:true}).waitFor();
 assert.deepEqual(dataRequests,[],'standalone visual preview never contacts data API');
 assert.equal(await demo.evaluate(()=>localStorage.length+sessionStorage.length),0,'demo does not touch login storage');
 await demo.screenshot({path:path.join(output,'role-demo-1440.png'),fullPage:true});
 await demo.close();
 console.log('employee-role-review: three widths, cancel/failure/repeated submit/role guard PASS');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
