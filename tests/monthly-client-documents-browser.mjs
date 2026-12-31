import { prepareMonthlyPdf } from '../scripts/build-monthly-pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
await prepareMonthlyPdf(process.cwd());
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || ['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(existsSync),args:['--no-sandbox']});
const fixture = `<!doctype html><html lang="ko"><meta charset="utf-8"><base href="/app/"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/staff/assets/staff.css"><link rel="stylesheet" href="/app/assets/monthly-client-documents.css"><div id="dashboard-main"></div><script>
const ids=['beomhan','samhyeon','cheongwoo-bj','hyundai-bng-steel'];
const [year,month]=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).format(new Date()).split('-').map(Number);
window.calls=[]; window.failUnlock=false; const enhanced=new URL(location.href).searchParams.has('v2');
const defaults=ids.map((id,i)=>({id,key:id,name:id,share:19,cap:7,override:i===0?6:'',pay:7,seq:i+1}));
let record={year,month,status:'confirmed',revision:4,calculationVersion:'claude-core-1',templateVersion:'claude-template-1',payload:{common:{year,month,noticeActivity:'지역사회 환경정비',docDate:enhanced?'2026-10-30':'',perfDate:enhanced?'2026-10-14':'',place:'합성 장소',safety:'outdoor',severe:20,mildF:0,mildM:3,base:1295000,rate:70,note:'',extras:[]},companies:defaults.map(c=>({...c,enabled:true,note:''}))}};
if(enhanced)record.payload.common.documentOutput={month:year+'-'+String(month).padStart(2,'0'),shared:{},companies:{
  samhyeon:{actual:'2026-10-18'},'cheongwoo-bj':{actual:'2026-10-17',confirmedActual:'2026-10-17'}
}};
let equity={revision:0,doc:null};window.TaejangApp={hasCapabilityContract:()=>true,can:()=>true,rpc:async(name,args)=>{calls.push({name,args});
if(name==='monthly_client_documents_equity_reserve')return {credit:window.reserveCredit??45,unchecked:0,asOf:'2026-10-01'};
if(name==='monthly_client_documents_equity_get')return structuredClone(equity);
if(name==='monthly_client_documents_equity_save'){
  if(args.p_expected_revision!==equity.revision)return {conflict:true};
  equity={doc:args.p_doc,revision:equity.revision+1};return {revision:equity.revision};
}
if(name==='monthly_client_documents_get')return {defaults,months:[record],performanceVersion:enhanced?2:undefined};if(name==='monthly_client_documents_get_month')return args.p_year===year&&args.p_month===month?record:null;if(name==='monthly_client_documents_unconfirm'){if(failUnlock)throw Error('REVISION_CONFLICT'); if(args.p_expected_revision!==4)throw Error('wrong revision');record={...record,status:'draft',revision:5};return record;}if(name==='monthly_client_documents_copy_previous')throw Error('MONTH_ALREADY_EXISTS');if(name==='monthly_client_documents_confirm'){record={...record,status:'confirmed',revision:record.revision+1};return record;}if(name==='monthly_client_documents_list')return [record];if(name==='monthly_client_documents_save'){if(args.p_expected_revision!==record.revision)throw Error('REVISION_CONFLICT');record={...record,revision:record.revision+1,status:'draft',templateVersion:'client-template-2',payload:structuredClone(args.p_payload)};return record;}return defaults;}};
</script><script src="/app/assets/vendor/jszip-3.10.1.min.js"></script><script src="/app/assets/monthly-client-document-core.js"></script><script src="/app/assets/monthly-client-document-docx.js"></script><script src="/app/assets/monthly-client-document-email.js"></script><script src="/app/assets/monthly-client-documents.js"></script><script>MonthlyClientDocuments.open()</script></html>`;
try {
 for(const width of [1440,390]){
 const page=await browser.newPage({viewport:{width,height:900},timezoneId:'UTC'});
 // It is already October in Seoul, while the UTC runner is still in September.
 await page.clock.setFixedTime(new Date('2026-09-30T15:30:00Z'));
 await page.route('**/*',async route=>{const p=new URL(route.request().url()).pathname;if(p==='/')return route.fulfill({contentType:'text/html',body:fixture});if(/^\/assets\/fonts\/taejang-ui-(common|extra-[1-4])\.woff2$/.test(p))return route.fulfill({contentType:'font/woff2',body:await fs.readFile(new URL('..'+p,import.meta.url))});if(p.startsWith('/app/assets/') || p==='/staff/assets/staff.css')return route.fulfill({contentType:p.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile(new URL('..'+p,import.meta.url))});return route.abort();});
 await page.goto('http://localhost/');
 const btn=name=>page.getByRole('button',{name,exact:true});
 const tab=name=>page.getByRole('navigation').getByRole('button',{name,exact:true});
 const unconfirm=async (accept=true)=>{
   const opened=page.waitForEvent('dialog');
   const clicked=btn('확정 해제').click();
   const confirmation=await opened;
   const message=confirmation.message();
   await (accept?confirmation.accept():confirmation.dismiss());
   await clicked;
   return message;
 };
 await tab('공통 입력').waitFor();

 assert.equal(await tab('주주·정원 계산').count(),0);
 await page.evaluate(()=>MonthlyClientDocuments.open({equityOnly:true}));
 assert.equal(await tab('정기 용역').count(),0);
 const cap=page.locator('.parent-capacity');
 const chosen=cap.locator('.pc-months [aria-pressed=true]');
 const demand=async()=>Number.parseInt(await cap.locator('.pc-kpi strong').first().innerText(),10);
 await cap.locator('.pc-co').first().waitFor();
 const ownerCount=await cap.locator('.pc-owner').count();
 await cap.locator('[data-open=person]').click();
 await cap.locator('.pc-add-form [name=name]').fill('취소할 주주');
 await page.keyboard.press('Escape');
 await cap.locator('.pc-dialog h3').waitFor({state:'detached'});
 assert.equal(await cap.locator('.pc-owner').count(),ownerCount);
 const reserve=cap.locator('.pc-reserve');
 await reserve.getByText(/유지 목표 충족/).waitFor();
 await page.evaluate(()=>{window.reserveCredit=43;document.dispatchEvent(new Event('visibilitychange'));});
 await reserve.getByText(/예비 소진/).waitFor();
 await page.evaluate(()=>{window.reserveCredit=41;});
 await reserve.getByRole('button').click();
 await reserve.getByText(/긴급 충원/).waitFor();
 assert.equal(await page.evaluate(()=>MonthlyClientDocuments.equityDirty()),false);
 assert.equal(await page.evaluate(()=>calls.some(c=>c.name==='monthly_client_documents_equity_save')),false);
 const simulationCalls=await page.evaluate(()=>calls.length);
 const demandBefore=await demand();
 const startMonth=await chosen.getAttribute('data-month');
 await cap.locator('.pc-months button').nth(1).click();
 const nextMonth=await chosen.getAttribute('data-month');
 await cap.locator('[data-bump="1"]').first().click();
 assert.equal(await demand(),demandBefore+1);
 await cap.locator('[data-open=add]').click();
 await cap.locator('.pc-add-form [name=name]').fill('가상후보');
 await cap.locator('.pc-add-form [name=need]').fill('2');
 await cap.locator('.pc-add-form button').click();
 assert.equal(await demand(),demandBefore+3);
 await cap.locator(`.pc-months [data-month="${startMonth}"]`).click();
 assert.equal(await demand(),demandBefore);
 await cap.locator(`.pc-months [data-month="${nextMonth}"]`).click();
 assert.equal(await demand(),demandBefore+3);
 for(const name of ['지분','수익','2호점','설명서','배정']){
   await cap.getByRole('tab',{name,exact:true}).click();
   assert.doesNotMatch(await cap.innerText(),/NaN|undefined|Infinity/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' viewport overflow');
 }
 await cap.getByRole('tab',{name:'지분',exact:true}).click();
 assert.equal(await tab('모회사 시뮬레이터').count(),0);
 // PDF: 미리보기 2쪽, 입력란 없음, 인쇄창 호출까지 확인한다.
 await cap.locator('[data-act=report]').click();
 const report=cap.locator('.pc-report');
 const reportFrame=report.frameLocator('iframe');
 await reportFrame.getByText('모회사 참여 계획과 월 손익').waitFor();
 await reportFrame.getByText(/ERP 미저장/).first().waitFor();
 assert.equal(await reportFrame.locator('section').count(),2);
 assert.match(await reportFrame.locator('body').innerText(),/가상후보/);
 assert.doesNotMatch(await reportFrame.locator('body').innerText(),/NaN|undefined|Infinity/);
 assert.equal(await reportFrame.locator('input,button').count(),0);
 const capProof=await browser.newPage();
 await capProof.setContent(await report.locator('iframe').evaluate(f=>f.contentDocument.documentElement.outerHTML));
 const proofBytes=await capProof.pdf({preferCSSPageSize:true,printBackground:true});
 assert.equal((proofBytes.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,2);
 await capProof.close();
 await report.locator('iframe').evaluate(f=>{window.simPrints=0;f.contentWindow.print=()=>{window.simPrints++;f.contentWindow.dispatchEvent(new Event('afterprint'));};});
 await report.getByRole('button',{name:'PDF 저장 · 인쇄'}).click();
 await page.waitForFunction(()=>window.simPrints===1,null,{timeout:4000});
 await report.getByRole('button',{name:'닫기'}).click();
 await report.waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>MonthlyClientDocuments.hasUnsavedChanges()),false);
 await cap.locator('[data-open=credits]').click();
 assert.match(await cap.locator('.pc-dialog').innerText(),/산정 인원[\s\S]*월 매출 가능/);
 await cap.getByRole('button',{name:'팝업 닫기'}).click();
 await cap.getByRole('tab',{name:'수익',exact:true}).click();
 const lastBar=cap.locator('.pc-cols button').last();
 await lastBar.press('Enter');
 assert.equal(await lastBar.getAttribute('aria-pressed'),'true');
 assert.ok(await lastBar.evaluate(b=>b===document.activeElement && b.getBoundingClientRect().right<=innerWidth));
 await cap.locator(`.pc-months [data-month="${nextMonth}"]`).click();
 await cap.getByRole('tab',{name:'배정',exact:true}).click();
 const detailsButton=cap.getByRole('button',{name:'가상후보 상세'});
 await detailsButton.press('Enter');
 const details=cap.getByRole('dialog',{name:'가상후보'});
 const held=details.getByRole('textbox',{name:'보유 주식'});
 await details.locator('summary').click();
 assert.equal(await details.locator('.pc-heir').isVisible(),false);
 await held.fill('500');
 await held.blur();
 assert.notEqual(await details.locator('.pc-facts b').first().innerText(),'0.00%');
 assert.equal(await details.getByRole('combobox',{name:'500주를 넘겨받을 주주'}).isVisible(),true);
 await held.fill('0');
 await held.blur();
 assert.equal(await details.locator('.pc-heir').isVisible(),false);
 await page.keyboard.press('Escape');
 await cap.locator('.pc-dialog h3').waitFor({state:'detached'});
 assert.ok(await detailsButton.evaluate(b=>b===document.activeElement));
 await cap.locator('.pc-top [data-open=settings]').click();
 const capitalField=cap.locator('.pc-dialog [data-k=capital]');
 await capitalField.fill('100000000');
 assert.equal(await capitalField.inputValue(),'100,000,000');
 await capitalField.fill('100,000,000');
 assert.equal(await capitalField.inputValue(),'100,000,000');
 assert.match(await cap.locator('.pc-dialog [data-k=base]').inputValue(),/^\d{1,3}(,\d{3})+$/);

 if(width===390){
   await page.setViewportSize({width:320,height:900});
   await cap.locator('.pc-dialog [data-k=base]').fill('6549000');
   const sales=cap.locator('.pc-kpi strong').nth(2);
   assert.match(await sales.innerText(),/억/);
   assert.ok(await sales.evaluate(e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().right<=innerWidth));
   await page.setViewportSize({width,height:900});
 }
 page.once('dialog',dialog=>dialog.accept());
 await cap.getByRole('button',{name:'처음 상태로'}).click();
 assert.equal(await demand(),demandBefore);
 assert.equal(await page.evaluate(()=>calls.length),simulationCalls);
 assert.ok(await page.evaluate(()=>MonthlyClientDocuments.equityDirty()));
 await btn('ERP 저장').click();
 await cap.getByText(/내 ERP에 저장됨/).waitFor();
 assert.equal(await page.evaluate(()=>MonthlyClientDocuments.equityDirty()),false);
 await page.evaluate(()=>{equity.revision++;});
 await cap.locator('[data-bump="1"]').first().click();
 await btn('ERP 저장').click();
 await btn('최신본 열기').waitFor();
 assert.equal(await cap.locator('[data-act=apply]:enabled').count(),0);
 page.once('dialog',d=>d.accept());
 await btn('최신본 열기').click();
 await cap.getByText(/저장됨 · v2/).waitFor();
 assert.equal(await demand(),demandBefore);
 await page.evaluate(()=>MonthlyClientDocuments.open());
 await tab('정기 용역').click();
 assert.equal(await btn('수행 내용 수정').isDisabled(),true);
 const beforeCancel=await page.evaluate(()=>calls.length);
 assert.match(await unconfirm(false),/2026년 10월.*발송 완료.*직인 PDF/s);
 assert.equal(await page.evaluate(()=>calls.length),beforeCancel,'cancel needs no additional dispatch lookup and sends no unconfirm RPC');
 assert.equal(await btn('수행 내용 수정').isDisabled(),true);
 await page.evaluate(()=>window.failUnlock=true);
 await unconfirm();
 await page.getByText(/다른 곳에서 수정했습니다/).waitFor();
 assert.equal(await btn('수행 내용 수정').isDisabled(),true);
 await page.evaluate(()=>window.failUnlock=false);
 await unconfirm();
 assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{
   name:'monthly_client_documents_unconfirm',args:{p_year:2026,p_month:10,p_expected_revision:4}
 });
 await btn('수행 내용 수정').click();
 await page.getByLabel('수행 장소').fill('취소한 장소');
 await btn('취소').click();
 assert.equal(await page.getByText('취소한 장소').count(),0);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'monthly document viewport overflow');
 await btn('수행 내용 수정').click();
 await page.getByLabel('수행 장소').fill('변경된 장소');
 await btn('적용').click();
 assert.ok(await page.evaluate(()=>MonthlyClientDocuments.hasUnsavedChanges()));
 assert.ok(await btn('확정').isDisabled());
 assert.equal(await page.locator('[data-mcd-save]:focus').count(),1);
 // Exercise the real dashboard style cascade without a live session.
 await page.evaluate(()=>{
   const main=document.getElementById('dashboard-main');
   main.className='dashboard-main';
   const shell=document.createElement('section');
   shell.id='desktop-app-shell';
   main.replaceWith(shell);
   shell.append(main);
 });
 for(const name of ['dashboard-shell','admin-authoring','dashboard-accent-theme']){
   await page.addStyleTag({url:'/app/assets/'+name+'.css'});
 }
 assert.ok(await tab('공통 입력').evaluate(e=>{
   const style=getComputedStyle(e);
   return style.backgroundColor==='rgb(233, 240, 251)' && style.boxShadow.includes('inset');
 }));
 for(const w of width===390?[320,360,768,390]:[width]){
   await page.setViewportSize({width:w,height:800});
   await page.evaluate(()=>scrollTo(0,0));
   const saveBox=await btn('저장').boundingBox();
   assert.ok(saveBox.y>=0 && saveBox.y+saveBox.height<=800,'save visible at '+w);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+w);
   assert.ok(await btn('저장').evaluate(e=>{
     const b=e.getBoundingClientRect();
     return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===e;
   }));
   if(process.env.MONTHLY_CAPTURE_DIR){
     await fs.mkdir(process.env.MONTHLY_CAPTURE_DIR,{recursive:true});
     await page.screenshot({path:process.env.MONTHLY_CAPTURE_DIR+'/monthly-'+w+'.png'});
   }
 }
 if(width===390){
   const toggle=page.locator('.mcd-toggle').first();
   await toggle.press('Enter');
   if(process.env.MONTHLY_CAPTURE_DIR)await page.screenshot({path:process.env.MONTHLY_CAPTURE_DIR+'/expanded-390.png'});
   await toggle.press('Space');
   assert.equal(await toggle.getAttribute('aria-expanded'),'false');
 }
 await page.getByLabel('기준 월').fill('2026-11');
 await page.getByRole('dialog',{name:/저장하지 않고/}).waitFor();
 await btn('취소').click();
 assert.ok(await page.evaluate(()=>MonthlyClientDocuments.hasUnsavedChanges()));
 await page.setViewportSize({width,height:900});
 await fs.mkdir('/tmp/monthly-documents-qa',{recursive:true});
 await page.screenshot({path:'/tmp/monthly-documents-qa/monthly-'+width+'.png'});
 await page.goto('http://localhost/?v2=1');
 await tab('beomhan').click();
 for(const label of ['회사 서류 모음 받기','선택 회사 서류 모음']){
   let confirmation='';
   if(label==='회사 서류 모음 받기')page.once('dialog',async d=>{confirmation=d.message();await d.dismiss();});
   await btn(label).click();
   if(label==='회사 서류 모음 받기')assert.match(confirmation,/2026-10-14.*실제 수행일/s);
   else await page.getByText(/실제 수행일과 공통 일정이 다릅니다/).waitFor();
 }
 await btn('발송 서류 미리보기').click();
 const dialog=page.locator('dialog[open]');
 await dialog.getByText('수행 내용과 품목',{exact:true}).click();
 await dialog.getByLabel('수행 내용 (줄마다 한 항목)').fill('합성 작업 내용');
 for(const [stage,count] of [['notice',1],['advance',2],['quote',1],['report',1],['result',2],['skipped',2],['bundle',3]]){
   await dialog.getByLabel('발행 문서').selectOption(stage);
   const preview=dialog.getByRole('button',{name:'미리보기',exact:true});
   if(stage==='report'){
     const missing='결과 서류를 만들려면 실제 수행일을 입력해 주세요.';
     const actual=dialog.getByLabel('실제 수행일 1');
     for(const completedStage of ['report','result','skipped','bundle']){
       await dialog.getByLabel('발행 문서').selectOption(completedStage);
       await preview.click();
       await dialog.getByText(missing,{exact:true}).waitFor();
       assert.equal(await actual.inputValue(),'','planned date must not populate actual');
       assert.equal(await actual.evaluate(input=>document.activeElement===input),true);
       assert.equal(await dialog.locator('iframe:visible').count(),0);
       assert.equal(await dialog.getByRole('button',{name:'Word 받기'}).isDisabled(),true);
       assert.equal(await dialog.getByRole('button',{name:'인쇄 · PDF로 저장'}).isDisabled(),true);
     }
     await dialog.getByLabel('발행 문서').selectOption(stage);
     assert.equal(await actual.getAttribute('type'),'date');
     await actual.fill('2026-10-16');
     const verified=dialog.getByRole('checkbox',{name:'입력한 날짜가 실제 수행일임을 확인'});
     await verified.check();
     await btn('+ 실제 수행일 추가').click();
     assert.equal(await verified.isChecked(),false);
     await dialog.getByLabel('실제 수행일 2',{exact:true}).fill('2026-10-16');
     await preview.click();
     await dialog.getByText(/중복 없이 날짜순/).waitFor();
     await dialog.getByLabel('실제 수행일 2',{exact:true}).fill('2026-10-20');
     await dialog.locator('.mcd-actual-dates').screenshot({path:'/tmp/monthly-documents-qa/dates-'+width+'.png'});
     await verified.check();
     await preview.click();
     await dialog.locator('iframe:visible').waitFor();
     assert.match(await dialog.frameLocator('iframe').locator('.sheet').first().textContent(),/20일/);
     assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
     await btn('실제 수행일 2 삭제').click();
     assert.equal(await dialog.locator('iframe:visible').count(),0);
     assert.equal(await verified.isChecked(),false);
     await verified.check();
     await dialog.getByLabel('발행 문서').selectOption(stage);
   }
   if(stage==='bundle'){
     const issue=dialog.getByLabel('합본 공문 발행일');
     const word=dialog.getByRole('button',{name:'Word 받기'});
     const pdf=dialog.getByRole('button',{name:'인쇄 · PDF로 저장'});
     await preview.click();
     await dialog.getByText('합본 공문 발행일을 직접 선택해 주세요.',{exact:true}).waitFor();
     assert.equal(await issue.inputValue(),'');
     assert.equal(await issue.evaluate(input=>document.activeElement===input),true);
     await issue.fill('2026-10-13');
     await preview.click();
     await dialog.getByText('합본 공문 발행일은 마지막 실제 수행일과 같거나 그 이후여야 합니다.',{exact:true}).waitFor();
     assert.equal(await issue.inputValue(),'2026-10-13');
     assert.equal(await dialog.locator('iframe:visible').count(),0);
     assert.equal(await word.isDisabled(),true);
     assert.equal(await pdf.isDisabled(),true);
     await issue.fill('2026-10-21');
   }
   await preview.click();
   await dialog.locator('iframe:visible').waitFor();
   const sheets=dialog.frameLocator('iframe').locator('.sheet');
   assert.equal(await sheets.count(),count);
   assert.ok((await sheets.first().textContent()).includes('beomhan'));
   if(stage==='bundle'){
     const cover=await sheets.first().textContent();
     assert.match(cover,/2026\. 10\. 21\./);
     assert.match(cover,/2026년 10월 16일\(금\).*수행하였으며/s);
     assert.doesNotMatch(cover,/2026\. 10\. 30\./);
     assert.match(await sheets.nth(1).textContent(),/2026\. 10\. 30\./);
     assert.match(await sheets.nth(2).textContent(),/2026\. 10\. 30\./);
   }
   if(stage==='report'){
     const report=await sheets.first().textContent();
     assert.match(report,/2026년 10월 16일\(금\)/);
     assert.doesNotMatch(report,/2026년 10월 14일\(수\)/);
   }
   const printPage=await browser.newPage();
   try {
     const html=await dialog.locator('iframe').evaluate(frame=>frame.contentDocument.documentElement.outerHTML);
     await printPage.setContent(html);
     const bytes=await printPage.pdf({preferCSSPageSize:true});
     assert.equal((bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,count,'print page count '+stage);
   } finally { await printPage.close(); }
   const downloaded=page.waitForEvent('download');
   await dialog.getByRole('button',{name:'Word 받기'}).click();
   assert.match((await downloaded).suggestedFilename(),/beomhan\.docx$/);
 }
 await dialog.getByLabel('발행 문서').selectOption('notice');
 assert.equal(await dialog.getByLabel('공문일',{exact:true}).inputValue(),'2026-10-30');
 await dialog.getByRole('button',{name:'미리보기',exact:true}).click();
 await dialog.locator('iframe:visible').waitFor();
 const originalNotice=await dialog.frameLocator('iframe').locator('.sheet').first().textContent();
 assert.match(originalNotice,/2026\. 10\. 30\./);
 assert.match(originalNotice,/수행할 예정이며/);
 assert.doesNotMatch(originalNotice,/2026\. 10\. 21\./);
 await dialog.getByRole('button',{name:'닫기'}).click();
 for(const [company,date,confirmed] of [['samhyeon','2026-10-18',false],['cheongwoo-bj','2026-10-17',true]]){
   await tab(company).click();
   await btn('발송 서류 미리보기').click();
   await dialog.getByText('수행 내용과 품목',{exact:true}).click();
   await dialog.getByLabel('수행 내용 (줄마다 한 항목)').fill('합성 작업 내용');
   await dialog.getByText('교육·홍보·사진',{exact:true}).click();
   await dialog.getByLabel('발행 문서').selectOption('report');
   const actual=dialog.getByLabel('실제 수행일 1');
   const confirm=dialog.getByRole('checkbox',{name:'입력한 날짜가 실제 수행일임을 확인'});
   const preview=dialog.getByRole('button',{name:'미리보기',exact:true});
   assert.equal(await actual.inputValue(),date);
   assert.equal(await confirm.isChecked(),confirmed);
   if(!confirmed){
     await preview.click();
     await dialog.getByText('불러온 날짜가 실제 수행일인지 확인해 주세요.',{exact:true}).waitFor();
     assert.equal(await dialog.getByRole('button',{name:'Word 받기'}).isDisabled(),true);
     await confirm.check();
   }
   await preview.click();
   await dialog.locator('iframe:visible').waitFor();
   assert.match(await dialog.frameLocator('iframe').locator('.sheet').first().textContent(),new RegExp('2026년 10월 '+Number(date.slice(-2))+'일'));
   await btn('닫기').click();
 }
 await unconfirm();
 await tab('공통 입력').click();
 await btn('수행 내용 수정').click();
 await dialog.getByLabel('수행 내용',{exact:true}).fill('농원 작업 구역 정돈');
 await btn('+ 수행일 추가').click();
 await dialog.getByLabel('수행일 2').fill('2026-10-23');
 await btn('적용').click();
 await tab('beomhan').click();
 await btn('이번 달 회사 정보 수정').click();
 await dialog.getByLabel('지분율(%)',{exact:true}).fill('15');
 await dialog.getByLabel('적용 인원(자동 계산 시 비워 두세요)').fill('7');
 await btn('적용').click();
 await btn('저장').click();
 await page.getByText('월별 서류를 저장했습니다.').waitFor();
 const saved=await page.evaluate(()=>calls.filter(c=>c.name==='monthly_client_documents_save').at(-1).args.p_payload);
 assert.deepEqual(saved.common.perfDates,['2026-10-14','2026-10-23']);
 assert.equal(saved.companies[0].override,7);
 await tab('공통 입력').click();
 await btn('서류 공통 설정').click();
 await dialog.getByText('교육·홍보·사진',{exact:true}).click();
 await dialog.getByLabel('홍보 게시').selectOption('planned');
 await btn('전체 회사에 적용').click();
 await page.getByText('월별 서류를 저장했습니다.').waitFor();
 for(const id of ['beomhan','samhyeon','cheongwoo-bj','hyundai-bng-steel']){
   await tab(id).click();await btn('발송 서류 미리보기').click();
   assert.equal(await dialog.getByLabel('홍보 게시').inputValue(),'planned');
   await btn('닫기').click();
 }
 const next=await page.evaluate(()=>{const d=new Date(year,month,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')});
 await page.getByLabel('기준 월').fill(next);
 await page.getByText(/전월 공통 기록과 회사별 기본값 적용/).waitFor();
 await tab('beomhan').click();await btn('이번 달 회사 정보 수정').click();
 assert.equal(await dialog.getByLabel('지분율(%)',{exact:true}).inputValue(),'19');
 assert.equal(await dialog.getByLabel('적용 인원(자동 계산 시 비워 두세요)').inputValue(),'6');
 await btn('취소').click();
 await tab('공통 입력').click();await btn('수행 내용 수정').click();
 assert.equal(await dialog.getByLabel('수행 내용',{exact:true}).inputValue(),'농원 작업 구역 정돈');
 assert.equal(await dialog.getByLabel('수행일 2').inputValue(),next+'-23');
 await btn('취소').click();
 for(const company of ['samhyeon','cheongwoo-bj']){
   await tab(company).click();
   await btn('발송 서류 미리보기').click();
   await dialog.getByText('교육·홍보·사진',{exact:true}).click();
   assert.equal(await dialog.getByLabel('실제 수행일 1').inputValue(),'');
   assert.equal(await dialog.getByRole('checkbox',{name:'입력한 날짜가 실제 수행일임을 확인'}).isDisabled(),true);
   await btn('닫기').click();
 }
 await page.getByLabel('기준 월').fill('2099-12');
 await page.getByText('새 월 · 11월 발송 공문 기준').waitFor();
 await tab('공통 입력').click();await btn('수행 내용 수정').click();
 assert.equal(await dialog.getByLabel('수행 장소').inputValue(),'창원 팔용어울림운동장 일원');
 assert.equal(await dialog.getByLabel('안전교육 방식').inputValue(),'indoor_hq');
 assert.match(await dialog.getByLabel('수행 내용',{exact:true}).inputValue(),/보행로 일원 폐기물 수거/);
 await btn('취소').click();
 // Open an already saved December draft, including the old company output settings.
 await page.evaluate(()=>{
   const rpc=TaejangApp.rpc;
   const draft=structuredClone(record);
   Object.assign(draft,{year:2026,month:12,status:'draft'});
   Object.assign(draft.payload.common,{year:2026,month:12,noticeActivity:'',educationMode:'',safety:'indoor',
     perfDate:'2026-12-18',perfDates:['2026-12-18'],docDate:'2026-12-17',place:'창원 팔용근린공원 일원',workDescription:'환경정화',
     documentOutput:{month:'2026-12',shared:{work:'환경정화'},companies:{'hyundai-bng-steel':{work:'환경정화',mode:'indoor_video'}}}});
   TaejangApp.rpc=(name,args)=>name==='monthly_client_documents_get_month' && args.p_year===2026 && args.p_month===12 ? draft : rpc(name,args);
 });
 await page.getByLabel('기준 월').fill('2026-12');
 await page.getByText('작성 중',{exact:true}).waitFor();
 await tab('hyundai-bng-steel').click();await btn('공문').click();
 const sheet=dialog.frameLocator('iframe').locator('.sheet').first();
 await sheet.waitFor();
 const body=await sheet.textContent();
 assert.match(body,/4\. 관련 용역은 2026년 12월 18일\(금\) 창원 팔용어울림운동장 일원에서 지역사회 환경정비로 수행할 예정이며/);
 assert.ok(body.includes('가. 실내 안전교육 — 작업 전 태장 본사에서 실시하는 안전수칙 교육 및 보호장구 점검'));
 assert.ok(body.includes('나. 지역사회 환경정비 — 팔용어울림운동장 및 주변 보행로 일원 폐기물 수거 및 환경 정비'));
 await btn('닫기').click();
 // Exercise the exact company/month entry and the one-off flow using synthetic document records.
 await page.evaluate(async()=>{
   const previous=TaejangApp.rpc;
   const cases=[];
   TaejangApp.rpc=async(name,args)=>{
     if(name==='erp_list_single_service_cases')return {cases,customers:['검수 거래처']};
     if(name==='erp_save_single_service_case'){
       const record=Object.fromEntries(Object.entries(args).map(([key,value])=>[key.slice(2),value]));
       record.revision++;
       const existing=cases.findIndex(row=>row.id===record.id);
       if(existing<0)cases.push(record);else cases[existing]=record;
       return record;
     }
     return previous(name,args);
   };
   await MonthlyClientDocuments.open({companyId:'samhyeon',month:'2099-11'});
 });
 assert.equal(await page.getByLabel('기준 월').inputValue(),'2099-11');
 assert.equal(await tab('samhyeon').getAttribute('aria-pressed'),'true');
 await tab('단건 의뢰').click();
 await btn('+ 단건 의뢰').click();
 const single=page.getByRole('dialog',{name:'단건 의뢰 등록'});
 await single.getByLabel('거래처',{exact:true}).fill('외부 고객');
 await single.getByLabel('의뢰명').fill('단건 환경정비');
 await single.getByLabel('견적 금액 (원)').fill('12000');
 await single.getByLabel('견적 범위').fill('보행로 정비');
 await single.getByRole('button',{name:'저장',exact:true}).click();
 await single.getByRole('button',{name:'견적서 미리보기'}).click();
 await single.frameLocator('iframe').getByText('보행로 정비',{exact:true}).waitFor();
 await single.getByText('수행 결과보고서',{exact:true}).click();
 await single.getByLabel('수행일').fill('2026-11-24');
 await single.getByLabel('수행 내용').fill('정비 완료');
 await single.getByRole('button',{name:'저장',exact:true}).click();
 await single.getByRole('button',{name:'결과보고서 미리보기'}).click();
 await single.frameLocator('iframe').getByText('정비 완료',{exact:true}).waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'one-off document viewport overflow');
 await single.getByRole('button',{name:'닫기',exact:true}).click();
 await page.getByRole('row').filter({hasText:'단건 환경정비'}).getByRole('button',{name:'열기'}).click();
 assert.equal(await page.getByRole('dialog').getByLabel('수행 내용').inputValue(),'정비 완료');
 await btn('닫기').click();
 await tab('정기 용역').click();
 assert.equal(await tab('samhyeon').getAttribute('aria-pressed'),'true');

 // Preserve a late RPC response while personal permission is revoked. Neither
 // its company data nor the previous form may reappear under the cached capability.
 await page.evaluate(()=>{
   window.monthlyAllowed=true;
   window.TaejangMenuAuthority={allowed:()=>monthlyAllowed};
   const previous=TaejangApp.rpc;
   TaejangApp.rpc=(name,args)=>name==='monthly_client_documents_get'
     ? new Promise(resolve=>{window.monthlyRelease=()=>resolve({defaults,months:[record],performanceVersion:2});})
     : previous(name,args);
   window.monthlyPending=MonthlyClientDocuments.open();
 });
 await page.waitForFunction(()=>typeof monthlyRelease==='function');
 await page.evaluate(async()=>{monthlyAllowed=false;document.dispatchEvent(new CustomEvent('taejang-menu-authority-changed'));monthlyRelease();await monthlyPending;});
 assert.equal(await page.locator('.mcd-panel,input,textarea,.mcd-email-dialog').count(),0,'revoke clears forms and late response');
 const callsBefore=await page.evaluate(()=>calls.length);
 await page.evaluate(()=>MonthlyClientDocuments.open());
 assert.equal(await page.evaluate(()=>calls.length),callsBefore,'direct open cannot use stale capability after personal revoke');
 // The manual November action changes wording, not authored monthly data.
 await page.goto('http://fixture.test/?v2=1');
 const useNovember=btn('11월 발송 공문 기준 적용');
 await useNovember.waitFor();
 assert.equal(await useNovember.isDisabled(),true,'confirmed month cannot apply the template');
 await unconfirm();
 await page.evaluate(async()=>{
   const key=year+'-'+String(month).padStart(2,'0');
   Object.assign(record.payload.common,{perfDates:['2026-10-14','2026-10-23'],place:'사용자 지정 작업장',
     note:'공통 메모 유지',noticeActivity:'지역사회 환경정화',workDescription:'변경 전 공통 작업',severe:23,mildM:5,base:1370000,rate:68,
     noticeTextRevision:1,extras:[{name:'추가 활동',description:'유지할 설명'}],
     documentOutput:{month:key,shared:{work:'별도 공통 출력 내용',mode:'indoor_hq',noticeDate:'2026-10-29'},
       companies:{beomhan:{work:'회사별 출력 내용',mode:'indoor_video',noticeDate:'2026-10-27',actual:'2026-10-24'}}}});
   record.payload.companies[0].note='회사 메모 유지';
   window.beforeNovember=structuredClone(record.payload);
   await MonthlyClientDocuments.open();
 });
 await useNovember.waitFor();
 await useNovember.click();
 await dialog.getByRole('button',{name:'취소',exact:true}).click();
 await btn('저장').click();
 await page.getByText('월별 서류를 저장했습니다.').waitFor();
 assert.deepEqual(await page.evaluate(()=>record.payload),await page.evaluate(()=>beforeNovember),'cancel preserves the current draft');
 await useNovember.click();
 await dialog.getByRole('button',{name:'적용',exact:true}).click();
 assert.equal(await page.evaluate(()=>calls.filter(c=>c.name==='monthly_client_documents_save').length),1,'applying does not auto-save');
 await btn('저장').click();
 await page.getByText('월별 서류를 저장했습니다.').waitFor();
 const [before,after]=await page.evaluate(()=>[beforeNovember,record.payload]);
 assert.deepEqual(after,{...before,common:{...before.common,noticeActivity:'지역사회 환경정비',
   workDescription:'지역사회 환경정비 — 사용자 지정 작업장 및 주변 보행로 일원 폐기물 수거 및 환경 정비'}});
 await page.evaluate(()=>MonthlyClientDocuments.open());
 await useNovember.waitFor();
 await tab('beomhan').click();
 await btn('공문').click();
 const safeSheet=dialog.frameLocator('iframe').locator('.sheet').first();
 await safeSheet.waitFor();
 assert.match(await safeSheet.textContent(),/회사별 출력 내용/);
 assert.match(await safeSheet.textContent(),/2026\. 10\. 27\./);
 const printAfterApply=await browser.newPage();
 try {
   await printAfterApply.setContent(await dialog.locator('iframe').evaluate(frame=>frame.contentDocument.documentElement.outerHTML));
   const bytes=await printAfterApply.pdf({preferCSSPageSize:true});
   assert.equal((bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);
 } finally {await printAfterApply.close();}
 await btn('닫기').click();
 // Mixed activities must keep the date/site pairing from entry through printing.
 await page.goto('http://localhost/?v2=1');
 await unconfirm();
 await btn('날짜별 활동 등록').click();
 await dialog.getByLabel('공문 시행일').fill('2026-10-12');
 await dialog.getByLabel('세부 내용 1').fill('보행로 정비');
 await btn('+ 활동 추가').click();
 await dialog.getByLabel('예정일 2').fill('2026-10-22');
 await dialog.getByLabel('장소 2').fill('검수 급식소');
 await dialog.getByLabel('활동명 2').fill('급식 봉사');
 await dialog.getByLabel('세부 내용 2').fill('배식 보조');
 await btn('적용').click();
 await btn('저장').click();
 await page.getByText('월별 서류를 저장했습니다.').waitFor();
 await tab('beomhan').click();
 await btn('공문').click();
 const activityPage=dialog.frameLocator('iframe').locator('.sheet').first();
 await activityPage.waitFor({timeout:5000});
 const letter=await activityPage.textContent();
 assert.match(letter,/2026\. 10\. 12\..*14일.*합성 장소.*보행로 정비.*22일.*검수 급식소.*배식 보조/s);
 assert.match(letter,/5,439,000/);
 await dialog.getByLabel('발행 문서').selectOption('advance');
 await btn('미리보기').click();
 await dialog.locator('iframe:visible').waitFor();
 assert.equal(await dialog.frameLocator('iframe').locator('.sheet').count(),2);
 const proof=await browser.newPage();
 try {
   await proof.setContent(await dialog.locator('iframe').evaluate(f=>f.contentDocument.documentElement.outerHTML));
   const pdf=await proof.pdf({preferCSSPageSize:true});
   assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,2);
 }finally{await proof.close();}
 await dialog.getByLabel('발행 문서').selectOption('report');
 await btn('미리보기').click();
 await dialog.getByText(/불러온 날짜가 실제 수행일/).waitFor();
 await dialog.getByText('문서 날짜',{exact:true}).click();
 await dialog.getByLabel('결과보고일').fill('2026-10-24');
 await dialog.getByLabel('실제 수행일 2',{exact:true}).fill('2026-10-23');
 await dialog.getByLabel('실제 수행 내용 2').fill('식탁 정리');
 await dialog.getByLabel('수행일과 활동별 실제 내용을 확인했습니다').check();
 await btn('미리보기').click();
 await dialog.locator('iframe:visible').waitFor();
 assert.match(await activityPage.textContent(),/23.*검수 급식소.*식탁 정리/s);
 assert.doesNotMatch(await activityPage.textContent(),/배식 보조|안전조끼|서명 징구/);
 // The two closing signature lines move together and remain on the A4 sheet.
 const closingLayout=await activityPage.evaluate(sheet=>{
   const paragraphs=[...sheet.querySelectorAll(':scope > p')];
   const closing=paragraphs.find(p=>p.textContent.includes('수행하였음을 보고합니다.'));
   const company=closing?.nextElementSibling;
   const representative=company?.nextElementSibling;
   return {gap:company.getBoundingClientRect().top-closing.getBoundingClientRect().bottom,
     bottom:representative.getBoundingClientRect().bottom,
     pageBottom:sheet.getBoundingClientRect().bottom,
     company:company.textContent,representative:representative.textContent,height:sheet.getBoundingClientRect().height};
 });
 assert.match(closingLayout.company,/농업회사법인 태장 주식회사/);
 assert.match(closingLayout.representative,/대표이사/);
 assert.ok(closingLayout.gap>=75,'closing signature spacing should increase for two short activities');
 assert.ok(closingLayout.height<=1124 && closingLayout.bottom+35<closingLayout.pageBottom,'signature and stamp fit on one A4 page');
 await btn('닫기').click();
 await btn('확정').click();
 const zipEvent=page.waitForEvent('download',{timeout:5000});
 await btn('선택 회사 공문 ZIP').click();
 const zipBytes=await fs.readFile(await (await zipEvent).path());
 const files=await page.evaluate(async bytes=>{
   const zip=await JSZip.loadAsync(Uint8Array.from(bytes));
   return Object.keys(zip.files);
 },Array.from(zipBytes));
 assert.equal(files.length,4);
 assert.ok(files.every(name=>name.endsWith('.docx')));
 await btn('공문 + 견적서 합본').click();
 assert.equal(await dialog.getByLabel('발행 문서').inputValue(),'advance');
 await dialog.frameLocator('iframe').locator('.sheet').nth(1).waitFor();
 assert.equal(await dialog.frameLocator('iframe').locator('.sheet').count(),2);
 await btn('PDF 다운로드').click();
 await dialog.getByText(/직인이 등록되지 않아/).waitFor({timeout:4000});
 await dialog.getByRole('button',{name:'닫기',exact:true}).click();
 await page.evaluate(()=>{
   const previous=TaejangApp.rpc;
   const canvas=document.createElement('canvas');
   canvas.width=canvas.height=32;
   const ctx=canvas.getContext('2d');
   ctx.fillStyle='red';ctx.fillRect(0,0,32,32);
   window.sealDraws=0;window.sealWidths=[];
   // PDF canvases use the preview document's own loaded font faces.
   window.observeSeal=frame=>{
     const prototype=frame.contentWindow.CanvasRenderingContext2D.prototype;
     if(prototype.sealObserved)return;
     prototype.sealObserved=true;
     const draw=prototype.drawImage;
     prototype.drawImage=function(image,...args){
       if(image instanceof ImageBitmap && image.width===32){
         window.sealDraws++;
         window.sealWidths.push(args[2]*this.getTransform().a/this.canvas.width*210);
       }
       return draw.call(this,image,...args);
     };
   };
   TaejangApp.rpc=async(name,args)=>{
     if(name!=='monthly_client_documents_pdf_seal')return previous(name,args);
     if(args.p_company_id!=='beomhan'||Number(args.p_month)!==10||!args.p_expected_revision)throw Error('invalid seal request');
     return {webp:canvas.toDataURL('image/webp').split(',')[1]};
   };
 });
 // All seven non-empty subsets, including a resend with an actual date change.
 await btn('발송 서류 미리보기').click();
 await dialog.getByText('교육·홍보·사진',{exact:true}).click();
 await dialog.getByLabel('실제 수행일 1',{exact:true}).fill('2026-10-14');
 await dialog.getByLabel('실제 수행일 2',{exact:true}).fill('2026-10-23');
 await dialog.getByLabel('실제 수행 내용 2').fill('식탁 정리');
 await dialog.getByLabel('수행일과 활동별 실제 내용을 확인했습니다').check();
 const pdfPaths={};
 for(const [stage,count] of [['notice',1],['quote',1],['report',1],['advance',2],['noticeReport',2],['quoteReport',2],['resend',3]]){
   await dialog.getByLabel('발행 문서').selectOption(stage);
   assert.equal(await dialog.locator('.mcd-document-picks input:checked').count(),count);
   await btn('미리보기').click();
   await dialog.locator('iframe:visible').waitFor({timeout:5000});
   const pages=dialog.frameLocator('iframe').locator('.sheet');
   assert.equal(await pages.count(),count);
   const text=await pages.allTextContents();
   if(stage==='resend'){
     assert.match(text[0],/2026\. 10\. 12\..*22일.*배식 보조/s);
     assert.match(text[1],/22.*급식 봉사/s);
     assert.match(text[2],/23.*식탁 정리/s);
   }
   if(width===1440||stage==='resend'){
     await dialog.locator('iframe').evaluate(frame=>window.observeSeal(frame));
     const before=await page.evaluate(()=>window.sealDraws);
     const fileEvent=page.waitForEvent('download',{timeout:15000});
     await btn('PDF 다운로드').click();
     const file=await fileEvent;
     assert.match(file.suggestedFilename(),/beomhan\.pdf$/);
     assert.equal(await page.evaluate(()=>window.sealDraws),before+count);
     assert.ok(await page.evaluate(()=>window.sealWidths.every(mm=>Math.abs(mm-18)<0.02)));
     pdfPaths[stage]=await file.path();
     if(process.env.MONTHLY_RENDER_OUTPUT)await file.saveAs(process.env.MONTHLY_RENDER_OUTPUT+"/selection-"+stage+".pdf");
     const doc=await PDFDocument.load(await fs.readFile(pdfPaths[stage]));
     assert.equal(doc.getPageCount(),count);
     assert.equal(doc.getSubject(),'taejang-monthly/2026-10/beomhan');
   }
 }
 await dialog.locator('.mcd-document-picks input[value=quote]').uncheck();
 assert.equal(await dialog.getByLabel('발행 문서').inputValue(),'noticeReport');
 assert.equal(await btn('PDF 다운로드').isDisabled(),true);
 if(width===1440){
   await dialog.getByText('3차 · 기존 발송 PDF 그대로 합치기').click();
   await dialog.getByLabel('1차 공문·견적서 (2쪽)').setInputFiles(pdfPaths.advance);
   await dialog.getByLabel('2차 결과보고서 PDF').setInputFiles(pdfPaths.report);
   await dialog.getByLabel('두 파일의 회사명·기준 월과 내용을 확인했습니다').check();
   const fileEvent=page.waitForEvent('download',{timeout:8000});
   await btn('발송본 합쳐서 PDF 받기').click();
   const doc=await PDFDocument.load(await fs.readFile(await (await fileEvent).path()));
   assert.equal(doc.getPageCount(),3);
 }
 await btn('닫기').click();
 for(const split of [false,true]){
 await page.clock.setFixedTime(new Date('2026-10-18T03:00:00Z'));
 // Exercise all three rounds using a synthetic company, seal and private store.
 await page.goto('http://localhost/?v2=1');
 await tab('공통 입력').waitFor();
 await page.evaluate(async split=>{
   const parts=[];
   if(split){
     // The persisted snapshot is authoritative, even when local calculation would give 6 people.
     record.calculationSnapshot=[
       {companyId:'beomhan',yearMonth:'2026-09',appliedHeadcount:9},
       {companyId:'beomhan',yearMonth:'2026-10',appliedHeadcount:5,unitPrice:906500,supplyAmount:4532500,vatAmount:453250,totalAmount:4985750},
       {companyId:'samhyeon',yearMonth:'2026-10',appliedHeadcount:7,unitPrice:906500,supplyAmount:6345500,vatAmount:634550,totalAmount:6980050}
     ];
     const activities=[
       {date:'2026-10-14',place:'합성 공원',title:'공원 정비',detail:'보행로 청소'},
       {date:'2026-10-24',place:'합성 급식소',title:'급식 봉사',detail:'배식 보조'}
     ];
     Object.assign(record.payload.common,{activities,perfDates:activities.map(r=>r.date),workDescription:'활동별 용역',photoSets:['site']});
   }
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.copied=value;}}});
   if(split){
     TaejangApp.getActualRoles=()=>['operations_manager'];
     TaejangApp.getEffectiveRoles=()=>window.billRoleRevoked?[]:['operations_manager'];
     document.addEventListener('taejang-open-service-sales',event=>window.billingSelection=event.detail);
   }
   window.billCalls=[];
   window.deadlineCalls=[];
   const ready=[
     {company_id:'hyundai-bng-steel',status:'ready',party_name:'합성 동부 법인',business_number:'1234567890',contract_title:'합성 동부 용역 계약',
       supply:30000,vat:3000,total:33000,candidate:{party:'east',contract:'east-service',revision:4}},
     {company_id:'cheongwoo-bj',status:'ready',party_name:'합성 서부 법인',contract_title:'합성 서부 용역 계약',
       supply:25000,vat:2500,total:27500,candidate:{party:'west',contract:'west-service',revision:7}},
   ];
   window.expectedCandidates=ready.map(row=>row.candidate);
   const prior=TaejangApp.rpc, files=new Map(), receipts=[];
   const canvas=document.createElement('canvas');
   canvas.width=canvas.height=32;
   const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,32,32);
   TaejangApp.getConfig=()=>({url:location.origin,publishableKey:'fixture'});
   TaejangApp.getSession=()=>({access_token:'fixture'});
   TaejangApp.rpc=async(name,args)=>{
     if(name==='monthly_settlement_checks')return window.checks||{};
     if(name==='monthly_settlement_save'){
       window.settlement=args;
       if(!args.p_sale_id)(window.checks??={})[args.p_company+':'+args.p_step]={date:args.p_date,amount:args.p_amount,version:1};
       else if(args.p_step===5)window.paidMatching=true;
       else window.invoiceDate=args.p_date;
       return null;
     }
     if(name==='monthly_document_sales_status'){
       window.statusArgs=args;
       if(window.stale==='sales')throw Error('REVISION_CONFLICT');
       return {
         beomhan:window.linkChanged?{status:'link_changed'}:{id:args.p_year===2027?'september-sale':'sale',status:'confirmed'},
         samhyeon:{status:'no_party'},'cheongwoo-bj':{status:'no_sale'},'hyundai-bng-steel':{status:'no_sale'},
         ...window.billedSales,
       };
     }
     if(name==='erp_sales_tracking'){
       window.lastTracked=args.p_ids;
       if(window.failTracking)throw Error('fixture tracking unavailable');
       return {sale:{invoice_on:window.invoiceDate||'2026-10-15'}};
     }
     if(name==='erp_sales_invoice_deadline'){
       window.deadlineCalls.push(args);
       return args.p_month==='2027-09-01'?'2027-10-12':'2026-11-10';
     }
     if(name==='erp_sales_get_receipts'){
       if(window.failReceipts)throw Error('receipts unavailable');
       if(window.paidMatching)return {supply_amount:4532500,tax_amount:453250,total_amount:4985750,effective_total:4985750,net_received:4985750,balance:0,entries:[]};
       return {supply_amount:22727,tax_amount:2273,total_amount:25000,effective_total:25000,received:5000,balance:20000,entries:[]};
     }
     if(name==='monthly_client_documents_get_month' && args.p_year===2027 && args.p_month===9){
       const september=structuredClone(record);
       Object.assign(september,{year:2027,month:9});
       Object.assign(september.payload.common,{year:2027,month:9});
       return september;
     }
     if(name==='monthly_dispatch_status' && window.stale==='dispatch')return null;
     if(name==='monthly_dispatch_status')return {receipts:window.orderFixture||receipts,parts,sent_basis:{
       beomhan:window.paidMatching?{revision:3,sent:'2026-10-04T02:00:00Z',appliedHeadcount:5,unitPrice:906500,supplyAmount:4532500}
         :{revision:3,sent:'2026-10-04T02:00:00Z',appliedHeadcount:7,unitPrice:900000,supplyAmount:6300000},
       samhyeon:{revision:2,sent:'2026-10-03T02:00:00Z'}
     }};
     if(name==='erp_sales_bill_document_month'){
       window.billCalls.push(structuredClone(args));
       if(args.p_preview && window.holdBillPreview)await new Promise(resolve=>window.releaseBillPreview=resolve);
       if(!args.p_preview){
         if(window.rejectBillApply)throw Error('ERP_BILL_PREVIEW_CHANGED');
         window.billedSales=Object.fromEntries(ready.map(row=>[row.company_id,{id:row.company_id,status:'confirmed'}]));
       }
       return [
         args.p_preview?ready[0]:{...ready[0],status:'created'},
         {company_id:'samhyeon',status:'no_party',total:22000},
         args.p_preview?ready[1]:{...ready[1],status:'created'},
         {company_id:'beomhan',status:'exists',total:25000},
       ];
     }
     if(name==='monthly_client_documents_pdf_seal')return {webp:canvas.toDataURL('image/webp').split(',')[1]};
     if(name==='monthly_dispatch_complete'){
       if(args.p_step!==receipts.length+1 || args.p_company!=='beomhan')throw Error('wrong dispatch');
       if(split && args.p_step===2){
         if(args.p_parts.length!==1 || args.p_parts[0].position!==parts.length+1)throw Error('wrong activity');
         parts.push({...args.p_parts[0],company:args.p_company,digest:args.p_digest});
         if(parts.length<2)return null;
       }
       receipts.push({company:args.p_company,step:args.p_step,digest:args.p_digest,sent:new Date().toISOString()});
       return null;
     }
     return prior(name,args);
   };
   const realFetch=window.fetch;
   window.fetch=async(url,init)=>{
     if(!String(url).includes('/storage/v1/object/'))return realFetch(url,init);
     const path=url.split('/sent/')[1];
     if(!path.startsWith('2026-10/beomhan/4/'))throw Error('invalid path');
     if(init.method==='POST'){files.set(path,init.body);return new Response('{}');}
     return new Response(files.get(path));
   };
   window.roundCounts=()=>[files.size,receipts.length];
   await MonthlyClientDocuments.open();
 },split);
 const round=n=>page.locator('[data-dispatch="beomhan-'+n+'"]');
 const disclosure=page.locator('.mcd-toggle').first();
 async function openStages(){
   await round(1).waitFor({state:'attached'});
   if(width===390){
     assert.equal(await round(1).isVisible(),false);
     await disclosure.press('Enter');
     assert.equal(await disclosure.getAttribute('aria-expanded'),'true');
   }else assert.equal(await disclosure.isVisible(),false);
   await round(1).waitFor();
 }
 await openStages();
 if(split){
   const bill=n=>page.locator('[data-billing="beomhan-'+n+'"]');
   await bill(5).getByText(/일부 입금/).waitFor();
   assert.match(await bill(4).innerText(),/2026.10.15/);
   assert.match(await bill(5).innerText(),/20,000원/);
   const review=id=>page.locator('[data-dispatch="'+id+'-1"]').locator('..').locator('.mcd-reconciliation');
   assert.deepEqual(await page.evaluate(()=>statusArgs),{p_year:2026,p_month:10,p_expected_revision:4});
   const summary=review('beomhan').locator('.mcd-review-summary');
   const details=review('beomhan').locator('.mcd-review-detail');
   assert.match(await summary.innerText(),/기존 청구 잔액 20,000원/);
   assert.match(await summary.innerText(),/청구 금액 차이/);
   assert.match(await round(1).innerText(),/이전판 발송 · 현재판 미발송/);
   assert.match(await details.innerText(),/이전 1차 발송 .*3판.*현재 확정 4판/);
   assert.ok(await details.isVisible());
   const tables=details.locator('.mcd-review-comparison');
   assert.equal(await tables.count(),2);
   const cells=table=>table.locator('tbody tr').evaluateAll(rows=>rows.map(row=>Array.from(row.cells,c=>c.textContent.trim())));
   assert.deepEqual(await cells(tables.nth(0)),[['인원','7명','5명'],['단가','900,000원','906,500원'],['공급가액','6,300,000원','4,532,500원']]);
   assert.deepEqual(await cells(tables.nth(1)),[['공급가액','22,727원','4,532,500원'],['부가세','2,273원','453,250원'],['합계','25,000원','4,985,750원']]);
   assert.match(await review('samhyeon').textContent(),/수치 확인 불가/);
   assert.match(await review('samhyeon').textContent(),/기존 거래처 연결 전/);
   await page.evaluate(async()=>{
     window.orderFixture=ids.flatMap(company=>[1,2].map(step=>({company,step,sent:'2026-10-10'})));
     await MonthlyClientDocuments.open({month:'2026-10'});
   });
   await openStages();
   const popup=page.locator('dialog[open]');
   for(const id of ['beomhan','samhyeon','cheongwoo-bj','hyundai-bng-steel']){
     const action=page.locator('[data-billing="'+id+'-4"]');
     assert.ok(await action.isEnabled());
     assert.ok(await page.locator('[data-dispatch="'+id+'-3"]').isEnabled());
     if(!await action.isVisible())await action.locator('..').locator('.mcd-toggle').click();
     await action.click();
     assert.match(await popup.innerText(),new RegExp(id+' · 2026-10 · 4차'));
     assert.match(await popup.innerText(),/3차 발송과 순서가 자유/);
     assert.doesNotMatch(await popup.innerText(),/거래처 등록/);
     await popup.getByRole('button',{name:'닫기'}).click();
   }
   for(const step of [4,5]){
     const action=page.locator('[data-billing="samhyeon-'+step+'"]');
     await action.click();
     await popup.locator('input[type=date]').fill('2026-10-16');
     if(step===5)await popup.locator('input[type=number]').fill('23000');
     await popup.getByText('확인 기록 저장').click();
     await action.getByText(/장부 미반영/).waitFor();
     assert.ok(!await action.evaluate(e=>e.classList.contains('is-sent')));
     assert.equal(await page.evaluate(()=>settlement.p_sale_id),null);
   }
   await page.evaluate(async()=>{
     window.orderFixture.push(...ids.map(company=>({company,step:3,sent:'2026-10-16'})));
     await MonthlyClientDocuments.open({month:'2026-10'});
   });
   await openStages();
   assert.equal(await page.locator('[data-dispatch$="-3"].is-sent').count(),4);
   assert.equal(await page.locator('[data-billing$="-4"]:enabled').count(),4);
   await page.evaluate(async()=>{
     window.orderFixture=null;
     await MonthlyClientDocuments.open({month:'2026-10'});
   });
   await openStages();
   assert.doesNotMatch(await review('samhyeon').textContent(),/미수|원 →/);
   if(width===390){
     assert.ok(await details.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
     await disclosure.click();
     assert.ok(await summary.isVisible());
     assert.equal(await details.isVisible(),false);
     assert.ok(await review('beomhan').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   }
   assert.deepEqual(await page.evaluate(()=>billCalls),[]);
   await page.evaluate(async()=>{window.lastTracked=null;window.linkChanged=true;await MonthlyClientDocuments.open({month:'2026-10'});});
   await openStages();
   await bill(4).getByText('거래처 연결 변경').waitFor();
   for(const step of [4,5])assert.ok(await bill(step).isDisabled());
   assert.equal(await page.evaluate(()=>window.lastTracked),null,'changed links cannot load the old company sale');
   assert.doesNotMatch(await review('beomhan').innerText(),/20,000원|최초 청구|미수/);
   await page.evaluate(async()=>{window.linkChanged=false;window.paidMatching=true;await MonthlyClientDocuments.open({month:'2026-10'});});
   await openStages();
   await bill(5).getByText(/입금 완료/).waitFor();
   assert.equal(await review('beomhan').isVisible(),false);
   await page.evaluate(()=>window.paidMatching=false);
   assert.match(await page.locator('[data-billing="samhyeon-4"]').textContent(),/거래처 연결/);
   assert.equal(await page.getByRole('link',{name:'홈택스'}).getAttribute('href'),'https://www.hometax.go.kr/');
   await page.evaluate(()=>MonthlyClientDocuments.open({month:'2027-09'}));
   await openStages();
   await bill(4).getByText('2027.10.12까지 발급').waitFor();
   assert.match(await review('beomhan').innerText(),/발급일 미등록/);
   assert.match(await review('beomhan').innerText(),/수치 확인 불가/);
   assert.doesNotMatch(await review('beomhan').innerText(),/4,532,500원/);
   assert.deepEqual(await page.evaluate(()=>deadlineCalls),[{p_month:'2027-09-01'}]);
   await page.evaluate(async()=>{
     window.failTracking=true;
     window.failReceipts=true;
     await MonthlyClientDocuments.open({month:'2027-09'});
   });
   await openStages();
   await bill(4).getByText('발행 기록 조회 실패').waitFor();
   await bill(5).getByText('입금 조회 실패').waitFor();
   assert.match(await summary.innerText(),/조회 실패/);
   assert.doesNotMatch(await review('beomhan').innerText(),/미수|발급일 미등록/);
   assert.equal(await page.evaluate(()=>deadlineCalls.length),1);
   await page.evaluate(()=>{
     window.failTracking=false;
     window.failReceipts=false;
   });
   await review('beomhan').getByRole('button',{name:'다시 조회'}).click();
   await bill(4).getByText('2027.10.12까지 발급').waitFor({state:'attached'});
   assert.doesNotMatch(await review('beomhan').textContent(),/조회 실패/);
   assert.deepEqual(await page.evaluate(()=>billCalls),[],'retry is read-only');
   for(const stale of ['sales','dispatch']){
     await page.evaluate(async mode=>{window.stale=mode;await MonthlyClientDocuments.open({month:'2026-10'});},stale);
     await page.locator('.mcd-dispatch [role=status]').filter({hasText:'월을 다시 열어 주세요.'}).waitFor();
     assert.equal(await page.locator('.mcd-dispatch-row').count(),0);
     assert.ok(await page.locator('[data-bill-month]').isDisabled());
     assert.equal(await page.locator('.mcd-dispatch').getByRole('button',{name:'다시 조회'}).count(),0);
   }
   await page.evaluate(()=>window.stale=null);
   await page.evaluate(()=>MonthlyClientDocuments.open({month:'2026-10'}));
   await openStages();

   const create=page.locator('[data-bill-month]');
   const response=page.locator('[data-mcd-billing-status]');
   const confirmBilling=async accept=>{
     const opened=page.waitForEvent('dialog');
     const click=create.click();
     const confirmation=await opened;
     const message=confirmation.message();
     await (accept?confirmation.accept():confirmation.dismiss());
     await click;
     return message;
   };
   await page.evaluate(()=>window.holdBillPreview=true);
   await create.click();
   await page.waitForFunction(()=>window.releaseBillPreview);
   assert.ok(await create.isDisabled());
   await create.evaluate(button=>button.click());
   await page.getByLabel('기준 월').fill('2027-09');
   assert.equal(await page.getByLabel('기준 월').inputValue(),'2026-10');
   let stalePrompt=false;
   const dismissStale=dialog=>{stalePrompt=true;return dialog.dismiss();};
   page.on('dialog',dismissStale);
   await page.evaluate(()=>{window.billRoleRevoked=true;window.releaseBillPreview();});
   await create.waitFor({state:'detached'});
   page.off('dialog',dismissStale);
   assert.equal(stalePrompt,false,'a preview arriving after authority changes cannot request confirmation');
   assert.deepEqual(await page.evaluate(()=>billCalls.map(args=>args.p_preview)),[true]);
   await page.evaluate(async()=>{
     window.holdBillPreview=window.billRoleRevoked=false;
     await MonthlyClientDocuments.open({month:'2026-10'});
   });
   await openStages();

   const preview=await confirmBilling(false);
   assert.match(preview,/2026-10 용역 매출/);
   assert.match(preview,/합성 동부 법인 \(1234567890\) · 합성 동부 용역 계약 · 합계 33,000원 \(공급가액 30,000원, 부가세 3,000원\)/);
   assert.match(preview,/합성 서부 법인 · 합성 서부 용역 계약 · 합계 27,500원/);
   assert.match(preview,/2곳 합계 60,500원\(부가세 포함\)/);
   assert.match(preview,/이번 등록 제외\nsamhyeon 22,000원 · 기존 거래처 연결 확인/);
   assert.deepEqual(await page.evaluate(()=>billCalls.map(args=>args.p_preview)),[true,true]);
   await page.evaluate(()=>window.rejectBillApply=true);
   await confirmBilling(true);
   await response.waitFor();
   assert.match(await response.innerText(),/청구 대상이 바뀌었습니다/);
   assert.equal(await page.evaluate(()=>window.billedSales), undefined);
   await page.evaluate(()=>window.rejectBillApply=false);
   await confirmBilling(true);
   await page.getByText(/33,000원 · 등록함/).waitFor();
   assert.match(await response.innerText(),/27,500원 · 등록함/);
   assert.deepEqual(await page.evaluate(()=>billCalls.map(args=>args.p_preview)),[true,true,true,false,true,false]);
   assert.deepEqual(await page.evaluate(()=>billCalls.at(-1)),{
     p_year:2026,p_month:10,p_expected_revision:4,p_preview:false,
     p_expected_candidates:await page.evaluate(()=>expectedCandidates),
   });
   assert.ok(await round(1).isVisible(),'billing leaves the current stages visible');
   if(width===390)assert.equal(await disclosure.getAttribute('aria-expanded'),'true');
   for(const step of [4,5]){
     await bill(step).click();
     await popup.getByText('매출 상세 확인').click();
     assert.deepEqual(await page.evaluate(()=>window.billingSelection),{companyId:'beomhan',month:'2026-10',step});
   }
   await bill(4).click();
   await popup.locator('input[type=date]').fill('2026-10-17');
   await popup.getByText('발급일 저장').click();
   await bill(4).getByText('2026.10.17').waitFor();
   await bill(5).click();
   await popup.locator('input[type=date]').fill('2026-10-18');
   await popup.locator('input[type=number]').fill('20000');
   page.once('dialog',d=>d.accept());
   await popup.getByText('입금 기록 저장').click();
   await bill(5).getByText(/입금 완료/).waitFor();
   assert.equal(await page.evaluate(()=>settlement.p_sale_id),'sale');
   await page.evaluate(()=>window.paidMatching=false);
 }else {
   assert.equal(await page.locator('[data-billing]').count(),0);
   assert.equal(await page.locator('.mcd-reconciliation').count(),0);
 }
 assert.equal(await round(2).isDisabled(),true);
 assert.ok(await page.locator('.mcd-dispatch').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 let partial=false;
 for(const n of (split?[1,2,2,3]:[1,2,3])){
   if(split && n===2 && partial){
     assert.match(await round(2).innerText(),/1\/2 완료/);
     assert.ok(await round(3).isDisabled());
     await page.locator('.mcd-report-progress summary').first().click();
     await Promise.all([page.waitForEvent('download'),btn('2026-10-14 PDF').click()]);
     await page.clock.setFixedTime(new Date('2026-10-24T03:00:00Z'));
   }
   console.log('DISPATCH_ROUND',width,n);
   await round(n).click();
   if(n===3)await page.getByRole('dialog',{name:/3차/}).waitFor();
   if(n===1 && !split){
     await dialog.getByLabel('수행 내용 (줄마다 한 항목)').fill('합성 작업 내용');
     await btn('미리보기').click();
   }
   if(split && n===2){
     const photos=dialog.getByRole('group',{name:'증빙사진'});
     assert.equal(await photos.getByRole('checkbox').count(),3);
     const verification=dialog.getByLabel(/수행일과 활동별/);
     assert.ok(await verification.isChecked());
     assert.equal(await photos.locator('input:checked').count(),3);
     await verification.uncheck();
     await photos.getByLabel('단체사진').uncheck();
     assert.equal(await verification.isChecked(),false);
     assert.equal(await photos.locator('input:checked').count(),2);
     await photos.getByLabel('단체사진').check();
     await verification.check();
     assert.ok(await photos.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
     const current=partial?2:1;
     assert.ok(await dialog.getByLabel('활동 '+current+' 선택').isChecked());
     if(!partial){
       assert.ok(await dialog.getByLabel('활동 2 선택').isDisabled());
       await dialog.getByLabel('활동 1 선택').uncheck();
       assert.ok(await dialog.getByLabel(/수행일과 활동별/).isDisabled());
       await dialog.getByLabel('활동 1 선택').check();
       assert.equal(await verification.isChecked(),false);
     }
     await dialog.getByLabel(/수행일과 활동별/).check();
     await btn('미리보기').click();
     await btn('직인 PDF 받기').waitFor();
     if(!partial){
       await dialog.locator('.mcd-report-actions button:enabled').filter({hasText:'직인 PDF 받기'}).waitFor();
       const photo=photos.getByLabel('단체사진');
       await photo.click();
       assert.ok(await btn('직인 PDF 받기').isDisabled());
       assert.match(await dialog.locator('.mcd-report-actions [role=status]').innerText(),/미리보기/);
       await photo.click();
       await btn('미리보기').click();
     }
   }else if(n===2){
     await dialog.getByLabel('수행 내용 (줄마다 한 항목)').fill('합성 수행 완료');
     await dialog.getByLabel('실제 수행일 1',{exact:true}).fill('2026-10-15');
     await dialog.getByLabel('입력한 날짜가 실제 수행일임을 확인').check();
     await btn('미리보기').click();
   }
   if(n===3){
     const proof=await PDFDocument.create();proof.addPage([444,842]);
     await dialog.getByLabel('산입 증빙 PDF').setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(await proof.save())});
   }
   const draft=dialog.locator('.mcd-draft');
   // Wait for the frame to settle before opening the draft during automated preview.
   if(n!==3)await dialog.locator('iframe').waitFor({state:'visible',timeout:15000});
   if(split&&n===2){
     const face=await dialog.frameLocator('iframe').locator('td').first().evaluate(async cell=>{
       const doc=cell.ownerDocument;
       const loaded=await doc.fonts.load('400 10.5pt "Taejang UI"','용역');
       return loaded.length>0&&loaded.every(f=>f.status==='loaded')&&doc.defaultView.getComputedStyle(cell).fontFamily.startsWith('"Taejang UI"');
     });
     assert.ok(face,'report table uses the bundled Pretendard face');
   }
   await draft.locator('summary').press('Enter');
   const mail=draft.getByLabel('메일 본문');
   await mail.waitFor({timeout:10000}).catch(async error=>{throw Error(String(error)+' '+await dialog.locator('[role=status]').allTextContents());});
   assert.match(await mail.inputValue(),/김형철 전무이사.*고용산입 인원.*공급가액.*첨부/s);
   if(split && n===2){
     const preview=await dialog.frameLocator('iframe').locator('body').innerText();
     for(const value of [preview,await mail.inputValue()]){
       assert.match(value,partial?/배식 보조/:/보행로 청소/);
       assert.doesNotMatch(value,partial?/공원 정비|보행로 청소/:/급식소|배식 보조/);
     }
   }else if(n===2){
     assert.match(await mail.inputValue(),/10월 15일.*합성 수행 완료/s);
     await draft.getByLabel(/현장 사진 압축파일/).check();
     assert.match(await mail.inputValue(),/ESG.*압축파일 1건/s);
     const invoice=draft.getByLabel(/세금계산서 별도 발행 예정/);
     await invoice.check();
     assert.match(await mail.inputValue(),/세금계산서는 별도 발행할 예정이며/);
     await invoice.uncheck();
     assert.doesNotMatch(await mail.inputValue(),/세금계산서/);
   }
   await btn('제목 복사').click();
   const topic=['장애인 고용산입 현황 및 용역비 안내','용역 수행 결과보고서 송부','장애인 고용산입 증빙자료 송부'][n-1];
   assert.equal(await page.evaluate(()=>window.copied),'[태장] 2026년 10월 '+topic);
   assert.equal(await page.evaluate(()=>window.copied),await draft.getByLabel('메일 제목').inputValue());
   await btn('본문 복사').click();
   assert.equal(await page.evaluate(()=>window.copied),await mail.inputValue());
   await draft.locator('summary').click();
   assert.equal(await btn('발송 완료').isDisabled(),true);
   const [download]=await Promise.all([
     page.waitForEvent('download',{timeout:15000}),
     btn(n===3?'증빙 포함 PDF 받기':'직인 PDF 받기').click({timeout:12000})
   ]).catch(async error=>{throw Error(String(error)+' '+await dialog.locator('[role=status]').first().textContent());});
   const downloaded=await PDFDocument.load(await fs.readFile(await download.path()));
   assert.equal(downloaded.getPageCount(),[0,2,1,split?5:4][n]);
   if(n===3)assert.equal(downloaded.getPage(split?4:3).getWidth(),444);
   if(!split)assert.deepEqual(await page.evaluate(()=>roundCounts()),[n-1,n-1]);
   page.once('dialog',d=>d.accept());
   await btn('발송 완료').click();
   if(split && n===2 && !partial){
     await page.getByText(/1\/2 완료/).first().waitFor();
     partial=true;
     await page.evaluate(()=>MonthlyClientDocuments.open());
     await openStages();
     continue;
   }
   await page.locator('[data-dispatch="beomhan-'+n+'"].is-sent').waitFor({timeout:5000});
   if(!split)assert.deepEqual(await page.evaluate(()=>roundCounts()),[Math.min(n,2),n]);
   assert.equal(await page.locator('[data-dispatch="samhyeon-2"]').isDisabled(),true);
   if(n===2){await page.evaluate(()=>MonthlyClientDocuments.open());await openStages();}
 }
 console.log('MONTHLY_DISPATCH_THREE_ROUNDS_PASS width='+width);
 }
 if(width===1440){
   await page.goto('http://localhost/?v2=1');
   await tab('공통 입력').waitFor();
   await page.evaluate(()=>{
     const original=window.TaejangApp.rpc;
     const priorBases={'2026-12':1300000,'2027-03':1350000,'2027-12':1370000};
     window.TaejangApp.rpc=async (name,args)=>{
       if(name==='monthly_client_documents_get_month'){
         const base=priorBases[args.p_year+'-'+String(args.p_month).padStart(2,'0')];
         if(base!==undefined){
           const row=structuredClone(record);
           Object.assign(row,{year:args.p_year,month:args.p_month,status:'draft'});
           Object.assign(row.payload.common,{year:row.year,month:row.month,base});
           return row;
         }
       }
       return original(name,args);
     };
   });
   for(const [month,base] of [['2027-02','1342000'],['2027-01','1342000'],['2027-04','1350000'],['2028-01','1370000'],['2028-03','1295000']]){
     await page.evaluate(month=>MonthlyClientDocuments.open({month}),month);
     await btn('계산 기준 수정').click();
     assert.equal(await page.getByLabel('부담기초액(원)').inputValue(),base,month);
     await btn('취소').click();
   }
 }
 console.log('PERSONAL_MENU_MONTHLY_DOCUMENT_BROWSER_PASS width='+width);
 await page.close();
 }
} finally {await browser.close();}


// Both source files can have two pages when the second mailing repeated the quote.
const {mergeSent}=await import('../app/assets/monthly-client-document-pdf.mjs');
async function makeSource(widths,subject){
 const doc=await PDFDocument.create();
 if(subject)doc.setSubject(subject);
 widths.forEach(width=>doc.addPage([width,842]));
 return new Blob([await doc.save()]);
}
const sources=[await makeSource([502,501]),await makeSource([504,503])];
await assert.rejects(mergeSent(sources,'2026-11/example','sample'),/쪽수/);
const merged=await mergeSent(sources,'2026-11/example','sample',{quoteFirst:true,reportSecond:true});
assert.deepEqual((await PDFDocument.load(await merged.arrayBuffer())).getPages().map(p=>p.getWidth()),[501,502,503]);
await assert.rejects(mergeSent([sources[0],await makeSource([503],'taejang-monthly/2026-11/other')],'2026-11/example','sample'),/다른 PDF/);
