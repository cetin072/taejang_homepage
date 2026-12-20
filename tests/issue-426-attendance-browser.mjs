import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const playwright=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const monthly=require('../app/assets/attendance-monthly.js');
const root=path.resolve('.');
const output=process.env.ATTENDANCE_QA_OUTPUT || path.join(os.tmpdir(),'taejang-issue-426');await fs.mkdir(output,{recursive:true});
const month='2026-09',dates=monthly.monthDates(month);
const today='2026-11-26', scheduledDate='2026-11-30';
const good={employee_uuid:'fixture-normal',employee_id:'V001',display_name:'가상 정상 직원',account_active:true,account_linked:true,attendance_status:{status:'work'},clock_in:{event_at:'2026-09-01T09:00:00+09:00',status:'recorded'},clock_out:{event_at:'2026-09-01T18:00:00+09:00',status:'recorded'}};
const missing={...good,employee_uuid:'fixture-missing',employee_id:'V002',display_name:'가상 누락 직원',clock_out:null};
const ledger={period_fingerprint:'fixture-only',rows:dates.map(d=>({employee_uuid:good.employee_uuid,employee_id_at_confirmation:good.employee_id,display_name_at_confirmation:good.display_name,work_date:d,clock_in_at:d+'T09:00:00+09:00',clock_out_at:d+'T18:00:00+09:00',record_snapshot:{attendance_status:'work'},revision_no:1,record_fingerprint:'fixture-'+d}))};
const deleted={...good,employee_uuid:'fixture-deleted',employee_id:'V003',display_name:'가상 삭제 계정',account_active:false};
const scheduledEmployee={...good,employee_uuid:'fixture-scheduled',employee_id:'V004',display_name:'가상 예정일 직원',clock_in:null,clock_out:null,roster_group:'afternoon',shift_start:'2026-11-30T13:00:00+09:00',shift_end:'2026-11-30T16:00:00+09:00',shift_minutes:180};
const corrected={...good,employee_uuid:'fixture-corrected',employee_id:'V005',display_name:'가상 보정 직원',clock_out:{event_at:'2026-11-26T13:00:00+09:00',status:'corrected'}};
const groupedDate='2026-10-15';
const groupedRows=[
 ['morning', '가상 오전 직원', 90], ['afternoon', '가상 오후 직원', 40],
 ['full_day', '가상 종일 직원', 90], ['remote', '가상 자택 직원', 90],
 ['morning', '가상 오전 팀장', 40], ['unassigned', '가상 미지정 직원', 40]
].map(([roster_group,display_name,position_order],index)=>({
 ...good,roster_group,display_name,position_order,employee_uuid:'fixture-shift-'+index,employee_id:'S00'+index
}));
const largeRosterDate='2026-12-01';
const largeRoster=Array.from({length:28},(_,index)=>{
 const number=String(index+1).padStart(2,'0');
 return {employee_uuid:'fixture-roster-'+number,employee_id:'R'+number,display_name:'직원 '+number};
});
const html=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/staff/assets/staff.css"><link rel="stylesheet" href="/app/assets/dashboard-shell.css"><link rel="stylesheet" href="/app/assets/admin-authoring.css"><style>body{margin:16px}</style></head><body><h1 id="desktop-page-title"></h1><main id="dashboard-main"></main><script>
const rows=${JSON.stringify([good,missing,deleted])};const ledger=${JSON.stringify(ledger)};
const scheduledEmployee=${JSON.stringify(scheduledEmployee)}, scheduledDate=${JSON.stringify(scheduledDate)};
const largeRoster=${JSON.stringify(largeRoster)}, largeRosterDate=${JSON.stringify(largeRosterDate)};
const groupedDate=${JSON.stringify(groupedDate)}, groupedRows=${JSON.stringify(groupedRows)};
window.fail=false;window.calls=[];const fieldWorkByDate=new Map();
const corrected=${JSON.stringify(corrected)};
window.seedFieldReview=()=>{
 window.fieldReviewSeeded=true;
 const assignment={site:'가상 환경미화',starts_at:'09:00',ends_at:'13:00',field_clock_in:true};
 const clock_in='2026-11-26T09:00:00+09:00';
 fieldWorkByDate.set('${today}',[
  {...assignment,employee_uuid:rows[0].employee_uuid,clock_in,clock_out:rows[0].clock_out.event_at},
  {...assignment,employee_uuid:rows[1].employee_uuid,clock_in},
  {...assignment,employee_uuid:rows[2].employee_uuid},
  {...assignment,employee_uuid:corrected.employee_uuid,clock_in}
 ]);
};
window.TaejangApp={getRoute:()=> 'operations_manager',hasCapabilityContract:()=>true,can:()=>true,rpc:async(name,p)=>{
 calls.push({name,p});if(window.fail)throw Error('fixture network failure');
 if(name==='get_attendance_admin_today'){
  if(p.p_work_date===largeRosterDate)return {work_date:p.p_work_date,rows:largeRoster};
  if(p.p_work_date===groupedDate)return {work_date:p.p_work_date,rows:groupedRows};
  if(p.p_work_date===scheduledDate){
   if(window.failRoster)throw Error('fixture roster read failure');
   return {work_date:p.p_work_date,rows:[...rows,scheduledEmployee]};
  }
  return {work_date:p.p_work_date,rows:window.fieldReviewSeeded&&p.p_work_date==='${today}'?[...rows,corrected]:rows};
 }
 if(name==='get_attendance_app_failures'){
  if(window.failDiagnostics)throw Error('fixture diagnostic failure');
  return [{employee_uuid:'fixture-normal',action:'clock_in',reason:'UNCONFIRMED',attempted_at:'2026-11-26T00:01:00Z'},
   {employee_uuid:'fixture-missing',action:'clock_out',reason:'TIMEOUT',attempted_at:'2026-11-26T09:00:00Z'}];
 }
 if(name==='get_attendance_external_evidence')return {rows:[]};
 if(name==='get_attendance_confirmation_status')return {is_confirmed:false,blockers:[]};
 if(name==='get_attendance_workday_status')return {is_workday:true};
 if(name==='get_attendance_holiday_work_assignments')return {rows:[]};
 if(name==='get_attendance_field_work'){if(window.failField)throw Error('fixture field read failure');return fieldWorkByDate.get(p.p_work_date) || [];}
 if(name==='manage_attendance_field_work'){
  if(window.failSave)throw Error('FIELD_WORK_INELIGIBLE');
  if(p.p_action==='review'){
   if(window.failReview)throw Error('FIELD_WORK_INCOMPLETE');
   const items=fieldWorkByDate.get(p.p_work_date);
   for(const item of items)if(p.p_employee_uuids.includes(item.employee_uuid))item.reviewed_at='2026-11-26T14:00:00+09:00';
   return null;
  }
  fieldWorkByDate.set(p.p_work_date,p.p_employee_uuids.map(employee_uuid=>({employee_uuid,site:p.p_site,starts_at:p.p_starts_at,ends_at:p.p_ends_at,field_clock_in:p.p_field_clock_in})));
  return null;
 }
 if(name==='get_confirmed_attendance_period')return ledger;
 if(name==='get_today_board_admin_options')return {work_groups:[{id:'fixture-group',name:'가상 작업반'}]};
 if(name==='list_field_work_group_members')return [{employee_uuid:rows[0].employee_uuid,name:rows[0].display_name,member_type:'worker'},{employee_uuid:'fixture-leader',name:'가상 배정 팀장',member_type:'lead'}];
 if(name==='get_employee_management_context')return {positions:[{id:'worker',code:'general_worker'},{id:'lead',code:'department_lead'}],employees:[{id:rows[0].employee_uuid,position_id:'worker',department_name:'가상 부서',position_name:'일반 근로자',employment_status:'active',attendance_required:true,linked_profile:{account_status:'active'}},{id:rows[1].employee_uuid,position_id:'lead',department_name:null,position_name:'부서 팀장',employment_status:'active',attendance_required:true}]};
 throw Error('Unhandled fixture RPC '+name);
}};
</script><script src="/app/assets/attendance-monthly-xlsx.js"></script><script src="/app/assets/attendance-monthly.js"></script><script src="/app/assets/attendance-roster-sort.js"></script><script src="/app/assets/attendance-admin.js"></script></body></html>`;
const server=http.createServer(async(req,res)=>{try{if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}const file=path.resolve(root,'.'+req.url);if(!file.startsWith(root+path.sep))throw Error('path');res.setHeader('Content-Type',file.endsWith('.css')?'text/css; charset=utf-8':'application/javascript; charset=utf-8');res.end(await fs.readFile(file));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await playwright.chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
const errors=[];
try{
 for(const [device,width,height,minimumVisible] of [['pc',1440,1000,28],['compact-pc',1024,768,20],['mobile',390,844,12],['narrow-mobile',320,720,6]]){
  const context=await browser.newContext({viewport:{width,height},locale:'ko-KR',acceptDownloads:true});const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-11-25T16:00:00Z'));
  await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>TaejangAttendanceAdmin.openAttendance('2026-09-01'));
  await page.getByRole('button',{name:'월별',exact:true}).waitFor();
  const registration=page.getByRole('navigation',{name:'출근부 보기'}).getByRole('button',{name:'현장근무 등록',exact:true});
  const dialog=page.getByRole('dialog',{name:'현장근무 등록',exact:true});
  const workDate=dialog.getByLabel('근무일',{exact:true});
  const date=page.getByLabel('확인 날짜',{exact:true});
  const field=page.locator('[data-field-work-panel]');
  await registration.click();
  await dialog.waitFor();
  assert.equal(await workDate.inputValue(),today,'opening from a past day defaults registration to today');
  assert.equal(await workDate.getAttribute('min'),today);
  await workDate.fill(largeRosterDate);
  const lastEmployee=dialog.getByRole('checkbox',{name:/직원 28.*R28/});
  await lastEmployee.waitFor();
  const visibleEmployees=await dialog.locator('.attendance-field-participants').evaluate(list=>{
   const bounds=list.getBoundingClientRect();
   return Array.from(list.children).filter(label=>{
    const row=label.getBoundingClientRect();
    return row.top>=bounds.top && row.bottom<=bounds.bottom;
   }).length;
  });
  assert.ok(visibleEmployees>=minimumVisible,device+' shows '+visibleEmployees+' employees before scrolling');
  const saveBounds=await dialog.getByRole('button',{name:'현장근무 저장',exact:true}).boundingBox();
  const modalBounds=await dialog.boundingBox();
  assert.ok(saveBounds.y+saveBounds.height<=modalBounds.y+modalBounds.height,device+' keeps the save button in view');
  await page.screenshot({path:path.join(output,device+'-field-roster.png')});
  await lastEmployee.check();
  assert.ok(await lastEmployee.isChecked(),'staff outside the initial view can be selected');
  await dialog.getByRole('button',{name:'취소',exact:true}).click();
  await field.getByText('현장근무 내역·확인',{exact:true}).click();
  await field.getByText('등록된 현장근무가 없습니다.',{exact:true}).waitFor();
  assert.equal(await field.getByRole('button',{name:'현장근무 등록',exact:true}).count(),0);
  assert.match(await page.locator('.attendance-compact').first().innerText(),/가상 누락/);
  assert.doesNotMatch(await page.locator('#dashboard-main').innerText(), /보안업체|지문/);
  assert.equal(await page.locator('.attendance-compact[open]').count(),0);
  assert.equal(await page.locator('.attendance-compact').count(),2);
  const details=page.locator('.attendance-filter-options:visible');
  assert.equal(await details.evaluate(node=>node.open),false,'advanced filters start collapsed');
  await details.getByText('상세 필터',{exact:true}).click();
  await page.locator('select[data-filter-key=accounts]:visible').selectOption('all');assert.equal(await page.locator('.attendance-compact').count(),3);
  await page.locator('select[data-filter-key=accounts]:visible').selectOption('normal');
  await page.locator('select[data-filter-key=department]:visible').selectOption('가상 부서');assert.equal(await page.locator('.attendance-compact').count(),1);
  await page.locator('select[data-filter-key=department]:visible').selectOption('');
  await page.locator('select[data-filter-key=group]:visible').selectOption('가상 작업반');assert.equal(await page.locator('.attendance-compact').count(),1);
  await page.locator('select[data-filter-key=group]:visible').selectOption('');
  await page.locator('.attendance-compact summary').first().focus();await page.keyboard.press('Enter');assert.equal(await page.locator('.attendance-compact[open]').count(),1);await page.keyboard.press('Enter');
  await page.screenshot({path:path.join(output,device+'-daily.png'),fullPage:true});
  await page.getByRole('button',{name:'월별',exact:true}).click();
  await page.getByRole('button',{name:'엑셀 다운로드',exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('[data-attendance-monthly] .attendance-toolbar button:last-child').disabled);
  assert.equal(await page.locator('.attendance-matrix thead th').count(),31);
  assert.deepEqual((await page.locator('.attendance-matrix tbody th button').allTextContents()).slice(0,2), ['가상 누락 직원', '가상 정상 직원'], 'monthly view follows position hierarchy, not review count');
  const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'엑셀 다운로드',exact:true}).click();const download=await downloadPromise;assert.match(download.suggestedFilename(),/2026-09.*\.xlsx$/);await download.saveAs(path.join(output,device+'-monthly.xlsx'));
  const monthToolbar=page.locator('[data-attendance-monthly] .attendance-toolbar').first();
  const alignment=await monthToolbar.locator('input,button').evaluateAll(items=>items.map(item=>{const box=item.getBoundingClientRect();return [box.height,box.bottom]}));
  assert.ok(alignment.every(([height])=>Math.abs(height-alignment[0][0])<=1),device+' month field and buttons use the same height '+JSON.stringify(alignment));
  if(width>=1024) assert.ok(alignment.every(([,bottom])=>Math.abs(bottom-alignment[0][1])<=1),'month field and actions share a baseline');
  await page.locator('.attendance-filter-options:visible').getByText('상세 필터',{exact:true}).click();
  await page.locator('select[data-filter-key=department]:visible').selectOption('가상 부서');
  await page.locator('.attendance-filter-options:visible').getByText('상세 필터 (1)',{exact:true}).waitFor();
  const filteredPromise=page.waitForEvent('download');await page.getByRole('button',{name:'엑셀 다운로드',exact:true}).click();const filtered=await filteredPromise;
  assert.doesNotMatch(filtered.suggestedFilename(),/_개인\.xlsx$/,'one-row filtered monthly export is not a personal export');
  const filteredPath=path.join(output,device+'-filtered-monthly.xlsx');await filtered.saveAs(filteredPath);
  const filteredBytes=await fs.readFile(filteredPath);
  assert.match(filteredBytes.toString('utf8'),/부서=가상 부서/,'export note must describe the actual selected filter');
  assert.match(filteredBytes.toString('utf8'),/표시 직원 1명/,'export note must describe filtered row count');
  assert.match(filteredBytes.toString('utf8'),/조회시각\(UTC\)/,'export identifies UTC query timestamp distinctly from Korean punch times');
  await page.locator('select[data-filter-key=department]:visible').selectOption('');
  await page.getByRole('button',{name:'가상 정상 직원',exact:true}).click();const personalPromise=page.waitForEvent('download');await page.getByRole('button',{name:'개인 엑셀 다운로드'}).click();const personal=await personalPromise;
  assert.match(personal.suggestedFilename(),/_개인\.xlsx$/,'personal scope controls filename, not row count');
  await personal.saveAs(path.join(output,device+'-personal.xlsx'));
  await page.screenshot({path:path.join(output,device+'-monthly.png'),fullPage:true});
  const bounds=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(bounds.scroll<=bounds.width+1,'page has horizontal overflow');
  await page.locator('input[type=month]').fill('2026-10');
  assert.equal(await page.getByRole('button',{name:'개인 엑셀 다운로드'}).count(),0,'changed month clears the old personal export button');
  await page.evaluate(()=>window.fail=true);await page.getByRole('button',{name:'월별 조회',exact:true}).click();await page.getByText('월간 출근부를 불러오지 못했습니다.',{exact:false}).waitFor();assert.equal(await page.locator('input[type=month]').inputValue(),'2026-10');assert.equal(await page.locator('.attendance-matrix').count(),1);
  await page.evaluate(()=>window.fail=false);
  await page.getByRole('button',{name:'확정 이력·휴일근무',exact:true}).click();await page.getByRole('heading',{name:'일일 확정 이력'}).waitFor();
  await registration.click();
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'일일 확정 이력'}).waitFor();
  await page.getByRole('button',{name:'일별',exact:true}).click();
  await page.evaluate(()=>{
    TaejangApp.getRoute=()=> 'promotion_lead';
    TaejangApp.can=capability=>['attendance.admin_view','attendance.correct'].includes(capability);
    window.failField=true;
    return TaejangAttendanceAdmin.openAttendance();
  });
  await field.getByText('현장근무를 불러오지 못했습니다.',{exact:false}).waitFor();
  assert.equal(await page.locator('.attendance-compact').count(),2);
  await page.evaluate(()=>{window.failField=false;});
  await field.getByRole('button',{name:'현장근무 다시 조회',exact:true}).click();
  await field.getByText('등록된 현장근무가 없습니다.',{exact:true}).waitFor();
  assert.equal(await date.inputValue(),today);
  await registration.click();
  assert.equal(await workDate.inputValue(),today);
  const save=dialog.getByRole('button',{name:'현장근무 저장',exact:true});
  await dialog.getByLabel('현장명').fill('가상 환경미화');
  assert.equal(await dialog.getByLabel('시작 시각').inputValue(),'09:00');
  assert.equal(await dialog.getByLabel('종료 시각').inputValue(),'12:00');
  await dialog.getByLabel('종료 시각').fill('13:00');
  assert.equal(await dialog.getByLabel('기록 방식').inputValue(),'out');
  await dialog.getByText(/본사·현장 어디서나/).waitFor();
  assert.equal(await dialog.getByLabel('기록 방식').locator('option:checked').textContent(),'평소 근무지 출근 → 현장 퇴근');
  await save.click();
  await dialog.getByText('직원을 한 명 이상 선택해주세요.',{exact:true}).waitFor();
  await dialog.getByRole('checkbox',{name:'가상 정상 직원'}).check();
  await page.evaluate(()=>window.failRoster=true);
  await workDate.fill(scheduledDate);
  await dialog.getByText('직원 명단을 불러오지 못했습니다.',{exact:true}).waitFor();
  assert.equal(await save.isDisabled(),true);
  assert.equal(await dialog.getByLabel('현장명').inputValue(),'가상 환경미화');
  await page.evaluate(()=>window.failRoster=false);
  await dialog.getByRole('button',{name:'직원 다시 조회',exact:true}).click();
  const scheduledCheckbox=dialog.getByRole('checkbox',{name:/가상 예정일 직원.*V004/});
  const fieldSearch=dialog.getByRole('searchbox');
  assert.equal(await dialog.getByRole('checkbox',{name:/가상 삭제 계정/}).isDisabled(),true);
  await fieldSearch.fill('오후반');
  await dialog.getByText(/검색 외 선택 유지 · 가상 정상 직원/).waitFor();
  assert.equal(await dialog.getByRole('checkbox').count(),1);
  await scheduledCheckbox.check();
  await dialog.getByText('참여 직원 · 2명 선택').waitFor();
  await dialog.getByText(/기존 근무시간과 다릅니다/).waitFor();
  await fieldSearch.fill('');
  assert.equal(await dialog.getByRole('checkbox',{name:'가상 정상 직원'}).isChecked(),true);
  assert.equal(await date.inputValue(),today,'changing the modal date leaves the current ledger in place until save');
  const dialogBounds=await dialog.evaluate(node=>({width:node.clientWidth,scrollWidth:node.scrollWidth,top:node.getBoundingClientRect().top}));
  assert.ok(dialogBounds.scrollWidth<=dialogBounds.width+1 && dialogBounds.top>=0,'dialog fits the viewport');
  await page.screenshot({path:path.join(output,device+'-field-scheduling.png')});
  await page.evaluate(()=>window.failSave=true);
  await save.click();
  await dialog.getByText('휴가·휴무 또는 근태 제외 직원이 포함돼 있습니다.',{exact:true}).waitFor();
  assert.equal(await scheduledCheckbox.isChecked(),true);
  assert.equal(await workDate.inputValue(),scheduledDate);
  assert.equal(await dialog.getByLabel('종료 시각').inputValue(),'13:00');
  await page.evaluate(()=>window.failSave=false);
  await save.click();
  await page.getByText('현장근무를 등록했습니다.',{exact:true}).waitFor();
  await page.getByRole('heading',{name:scheduledDate+' 출근부',exact:true}).waitFor();
  assert.equal(await field.evaluate(panel=>panel.open),true);
  const scheduledRows=field.getByText('근무 예정',{exact:true});
  await scheduledRows.first().waitFor();
  assert.equal(await scheduledRows.count(),2);
  const saved=await page.evaluate(()=>calls.findLast(c=>c.name==='manage_attendance_field_work').p);
  assert.equal(saved.p_work_date,scheduledDate);
  assert.deepEqual(saved.p_employee_uuids,[good.employee_uuid,scheduledEmployee.employee_uuid]);
  assert.equal(saved.p_field_clock_in,false);
  const scheduledLine=page.locator('.attendance-compact').filter({hasText:'가상 예정일 직원'});
  assert.match(await scheduledLine.innerText(),/현장근무 예정/);
  assert.match(await scheduledLine.innerText(),/09:00–13:00 · 어디서나 퇴근/);
  assert.equal(saved.p_starts_at,'09:00');
  assert.equal(saved.p_ends_at,'13:00');
  await registration.click();
  assert.equal(await workDate.inputValue(),scheduledDate,'opening from a future workday prefills that date');
  await dialog.getByRole('button',{name:'취소',exact:true}).click();
  await date.fill(today);
  await page.getByRole('heading',{name:today+' 출근부',exact:true}).waitFor();
  await field.getByText('현장근무 내역·확인',{exact:true}).click();
  await field.getByText('등록된 현장근무가 없습니다.',{exact:true}).waitFor();
  await page.evaluate(async()=>{
    window.seedFieldReview();
    await TaejangAttendanceAdmin.openAttendance();
  });
  await field.getByText('현장근무 내역·확인',{exact:true}).click();
  const fieldRow=name=>field.locator('.attendance-field-work-row').filter({has:page.getByText(name,{exact:true})});
  const pending=fieldRow(missing.display_name);
  const correctedRow=fieldRow(corrected.display_name);
  await pending.getByText('퇴근 기록 필요',{exact:true}).waitFor();
  assert.equal(await pending.getByRole('checkbox').count(),0);
  assert.equal(await fieldRow(deleted.display_name).getByRole('button',{name:'지정 해제'}).count(),1);
  await correctedRow.getByText(/퇴근 13:00 \(보정\)/).waitFor();
  const checkbox=correctedRow.getByRole('checkbox',{name:corrected.display_name+' 확인할 기록 선택'});
  const box=await checkbox.boundingBox();
  assert.deepEqual([box.width,box.height],[20,20]);
  const label=correctedRow.locator('label');
  assert.ok((await label.boundingBox()).height>=44);
  const review=field.getByRole('button',{name:'선택한 출퇴근 확인',exact:true});
  assert.equal(await review.isDisabled(),true);
  await label.click();
  assert.equal(await checkbox.isChecked(),true);
  await field.getByText('1명 선택',{exact:true}).waitFor();
  assert.equal(await review.isEnabled(),true);
  await label.click();
  assert.equal(await review.isDisabled(),true);
  await checkbox.check();
  await page.evaluate(()=>window.failReview=true);
  await review.click();
  await field.getByText('현장 퇴근 기록 또는 보정 여부를 확인해주세요.',{exact:true}).waitFor();
  assert.equal(await checkbox.isChecked(),true);
  assert.equal(await review.isEnabled(),true);
  await page.evaluate(()=>window.failReview=false);
  await review.click();
  await correctedRow.getByText('확인 완료',{exact:true}).waitFor();
  await field.getByText('출퇴근을 확인했습니다.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>calls.findLast(call=>call.p?.p_action==='review').p.p_employee_uuids),[corrected.employee_uuid]);
  const fieldWidth=await field.evaluate(el=>({rendered:el.clientWidth,content:el.scrollWidth}));
  assert.ok(fieldWidth.content<=fieldWidth.rendered+1,device+': field review panel must fit the viewport');
  await field.screenshot({path:path.join(output,device+'-field-work-review.png')});
  await page.evaluate(async () => {
    TaejangApp.can = capability => ['attendance.admin_view', 'attendance.correct', 'attendance.exception_review'].includes(capability);
    rows[1].clock_in = { ...rows[1].clock_in, status: 'exception_approved', failure_code: 'TIMEOUT' };
    rows[1].clock_out = { id: 'fixture-exception', requested_at: '2026-11-26T16:00:00+09:00', status: 'exception_pending', failure_code: 'POSITION_UNAVAILABLE' };
    await TaejangAttendanceAdmin.openAttendance('2026-11-26');
  });
  const exceptionSummary = page.locator('.attendance-compact summary').filter({ hasText: missing.display_name });
  await exceptionSummary.click();
  const reason = page.getByText('GPS 위치 확인 실패 · 관리자 승인 필요', { exact: true });
  await reason.waitFor();
  assert.equal(await reason.count(), 1);
  const exceptionCell = page.locator('.attendance-cell').filter({ has: reason });
  assert.match(await exceptionCell.innerText(), /16:00 · 확인 필요/);
  assert.equal(await exceptionCell.locator('.attendance-review-reason + .attendance-review-actions')
    .getByRole('button', { name: '승인', exact: true }).count(), 1);
  const approvedCell = page.locator('.attendance-cell').filter({ has: page.getByText('GPS 위치 확인 시간 초과', { exact: true }) });
  assert.match(await approvedCell.innerText(), /관리자 승인/);
  assert.doesNotMatch(await approvedCell.innerText(), /승인 필요/);
  // Hold writes open so opposing decisions, repeated clicks and navigation race deterministically.
  await page.evaluate(()=>{
    window.beforeGuardRpc=TaejangApp.rpc;
    window.fixtureChanges=[];
    window.guardAlerts=[];
    window.alert=message=>guardAlerts.push(message);
    window.confirm=()=>true;
    window.prompt=()=>'휴일근무 검수용 사유';
    TaejangApp.rpc=(name,args)=>{
      if(['review_attendance_exception','confirm_attendance_day','set_attendance_holiday_work_assignment'].includes(name)){
        fixtureChanges.push({name,args});
        return new Promise(resolve=>{window.finishWrite=resolve;});
      }
      if(name==='get_attendance_workday_status')return Promise.resolve({is_workday:false});
      return beforeGuardRpc(name,args);
    };
    const [yes,no]=document.querySelectorAll('.attendance-review-actions button');
    yes.click();no.click();
  });
  const pendingRow=page.locator('.attendance-row').filter({has:reason});
  assert.equal(await pendingRow.locator('button:enabled,select:enabled').count(),0);
  assert.ok(await page.locator('.attendance-day-status button:enabled').count()>0,'other employees remain editable');
  assert.equal(await pendingRow.locator('[aria-busy=true]').innerText(),'승인 중…');
  assert.deepEqual(await page.evaluate(()=>fixtureChanges.map(c=>c.args.p_approve)),[true]);
  await exceptionCell.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(output,device+'-pending-exception.png')});
  await page.evaluate(()=>finishWrite({ok:false}));
  assert.equal(await exceptionCell.locator('button:enabled').count(),2);
  assert.equal(await pendingRow.locator('.attendance-day-status button').isEnabled(),true);
  assert.equal(await page.evaluate(()=>guardAlerts.length),1);
  await page.evaluate(async()=>{
    document.querySelector('.attendance-review-actions button:last-child').click();
    TaejangApp.can=()=>true;
    await TaejangAttendanceAdmin.openAttendance('2026-09-01');
    finishWrite({ok:true});
  });
  assert.equal(await date.inputValue(),'2026-09-01','late review must not replace the selected date');
  await page.evaluate(()=>{
    const confirm=document.querySelector('.attendance-confirmation-actions button');
    confirm.click();confirm.click();
    document.getElementById('dashboard-main').textContent='다른 메뉴';
    finishWrite({ok:true,revision_no:1});
  });
  assert.equal(await page.locator('#dashboard-main').innerText(),'다른 메뉴');
  assert.equal(await page.evaluate(()=>guardAlerts.length),1,'no late success popup');
  await page.evaluate(async()=>{
    await TaejangAttendanceAdmin.openAttendance('2026-09-01');
    const holiday=document.querySelector('.attendance-holiday-work-row button');
    holiday.click();holiday.click();
    finishWrite({ok:false});
  });
  assert.deepEqual(await page.evaluate(()=>fixtureChanges.map(c=>c.name)),[
    'review_attendance_exception','review_attendance_exception','confirm_attendance_day','set_attendance_holiday_work_assignment'
  ]);
  assert.equal(await page.locator('.attendance-holiday-work-row button').first().isEnabled(),true);
  await page.evaluate(async()=>{
    TaejangApp.rpc=beforeGuardRpc;
    const loading=TaejangAttendanceAdmin.openAttendance('2026-09-02');
    document.getElementById('dashboard-main').textContent='다른 메뉴';
    await loading;
  });
  assert.equal(await page.locator('#dashboard-main').innerText(),'다른 메뉴','a late list may not reclaim the dashboard');
  console.log('ATTENDANCE_ACTION_GUARD_PASS:'+device);
  await page.evaluate(()=>{
    TaejangApp.can=capability=>capability==='attendance.admin_view';
    window.calls=[];
    return TaejangAttendanceAdmin.openAttendance('2026-11-26');
  });
  assert.equal(await registration.count(),0,'view-only accounts do not see the field-work management button');
  assert.equal(await page.evaluate(()=>calls.some(call=>call.name==='get_attendance_field_work')),false);
  const diagnostics=page.locator('details').filter({has:page.getByText('직원앱 오류 내역',{exact:true})});
  assert.equal(await page.evaluate(()=>calls.some(c=>c.name==='get_attendance_app_failures')),false);
  await diagnostics.locator('summary').click();
  await diagnostics.getByText('오류 내역 2건').waitFor();
  assert.match(await diagnostics.innerText(),/09:01.*가상 정상 직원/);
  assert.match(await diagnostics.innerText(),/저장 결과 확인 실패/);
  assert.match(await diagnostics.innerText(),/위치 확인 시간 초과/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(()=>window.failDiagnostics=true);
  await diagnostics.getByRole('button').click();
  await diagnostics.getByText(/내역을 불러오지 못했습니다/).waitFor();
  assert.equal(await diagnostics.locator('li').count(),0);
  await page.evaluate(()=>window.failDiagnostics=false);
  await diagnostics.getByRole('button').click();
  await diagnostics.getByText('오류 내역 2건').waitFor();
  await diagnostics.locator('summary').click();
  console.log('APP_DIAGNOSTICS_PASS:'+device);
  await exceptionSummary.click();
  await reason.waitFor();
  assert.equal(await exceptionCell.getByRole('button', { name: '승인', exact: true }).count(), 0);
  await page.evaluate(day=>TaejangAttendanceAdmin.openAttendance(day),groupedDate);
  const groupHeadings=page.locator('.attendance-roster-heading');
  const expectedGroups=['자택근무','종일근무','오전반','오후반','근무반 미지정'];
  const rosterNames=['가상 자택 직원','가상 종일 직원','가상 오전 팀장','가상 오전 직원','가상 오후 직원','가상 미지정 직원'];
  assert.deepEqual(await groupHeadings.allTextContents(),expectedGroups);
  assert.deepEqual(await page.locator('.attendance-compact summary strong').allTextContents(),rosterNames);
  assert.equal(await groupHeadings.first().evaluate(e=>getComputedStyle(e,'::after').borderTopStyle),'solid');
  const search=page.getByRole('searchbox',{name:'이름·사번 검색'});
  await search.fill('가상 오전');
  assert.deepEqual(await groupHeadings.allTextContents(),['오전반']);
  assert.equal(await page.locator('.attendance-compact').count(),2);
  await search.fill('');
  await page.locator('.attendance-list').screenshot({path:path.join(output,device+'-grouped-daily.png')});
  await page.getByRole('button',{name:'월별',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-attendance-monthly] .attendance-toolbar button:last-child').disabled);
  assert.deepEqual(await page.locator('.attendance-roster-divider th').allTextContents(),expectedGroups);
  assert.deepEqual((await page.locator('.attendance-matrix tbody th button').allTextContents()).filter(name=>rosterNames.includes(name)),rosterNames);
  const groupedDownload=page.waitForEvent('download');
  await page.getByRole('button',{name:'엑셀 다운로드',exact:true}).click();
  const groupedXlsx=await groupedDownload;
  const workbook=await fs.readFile(await groupedXlsx.path(),'utf8');
  assert.ok(rosterNames.every((name,index)=>workbook.includes(name) && (!index||workbook.indexOf(name)>workbook.indexOf(rosterNames[index-1]))),'Excel preserves grouped row order');
  await page.evaluate(()=>{TaejangApp.can=()=>false;window.calls=[];});
  await page.evaluate(()=>TaejangAttendanceAdmin.openAttendance('2026-09-01'));assert.equal(await page.evaluate(()=>calls.length),0,'unauthorized UI performs no attendance reads');
  await context.close();
 }
 assert.deepEqual(errors,[]);console.log('PASS PC/mobile fixture UI, monthly/personal downloads, failure preservation. Artifacts: '+output);
}finally{await browser.close();await new Promise(r=>server.close(r));}
