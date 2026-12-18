// Synthetic browser-only regression: all hosted requests are blocked.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {chromium,expect} from 'playwright/test';
const output=process.env.LOGISTICS_CUSTOMER_OUTPUT||'/tmp/logistics-customer';
await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:existsSync('/usr/bin/chromium')?{executablePath:'/usr/bin/chromium'}:{channel:'chrome'})});
const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/staff/assets/staff.css"><link rel="stylesheet" href="/app/assets/dashboard-shell.css"><main id="dashboard-main"></main><script type="module">
import '/app/assets/logistics-core.js';
const C=TaejangLogisticsCore;
const snapshot=C.draft();Object.assign(snapshot,{customerId:'a',customerName:'확정 당시 고객',issueDate:'2026-11-15'});snapshot.calculation=C.calculate(snapshot);
window.savedTotal=snapshot.calculation.total;window.reads=[];window.writes=0;window.fail=false;window.slow=false;window.missing=false;window.print=()=>{};
window.customers=[{id:'a',name:'변경된 고객 A',balance:30000,latest_debit:null},{id:'b',name:'고객 B',balance:30001,latest_debit:null}];
window.member={uid:'member-a',email:'a@example.test',company:'신청 상호',status:'pending',customer_id:null,applied_at:'2026-12-13T16:00:00Z'};
window.approvals=[];
window.TaejangApp={getAccessContext:()=>({id:'fixture',account_status:'active'}),getActualRoles:()=>['operations_manager'],getEffectiveRoles:()=>['operations_manager'],rpc:async(name,args)=>{
 if(name==='logistics_site_staff'&&args.p_action==='topup.bank'){
  window.bank=JSON.parse(args.p_proof);return {ok:true};
 }
 if(name==='logistics_site_staff'&&args.p_action==='topups')return {canEdit:true,bank:window.bank||null,rows:[{id:'order',number:1,name:'신규 고객 C',payer:'테스트',principal:200000,bonus:3000,status:window.paid?'approved':'reported',bank:{bank:'테스트',account:'12345678',holder:'예시'},created:'2026-12-13'}]};
 if(name==='logistics_site_staff'&&args.p_action==='topup.approve'){
  if(args.p_item!=='order'||args.p_proof!=='200000')throw Error('wrong transfer');
  customers.find(c=>c.id==='new').balance+=203000;
  window.paid=true;return {ok:true};
 }
 if(name==='logistics_site_staff'&&args.p_action==='members')return C.copy(window.previousMember?[previousMember,member]:[member]);
 if(name==='logistics_site_staff'&&['approve','approve_new'].includes(args.p_action)){
  approvals.push([args.p_action,args.p_item,args.p_proof]);
  if(args.p_item!==member.uid||member.status!=='pending')throw Error('wrong applicant');
  if(args.p_action==='approve_new'){
   if(window.duplicate)throw Error('LOGISTICS_DUPLICATE_CUSTOMER');
   await new Promise(r=>setTimeout(r,100));
   customers.push({id:'new',name:args.p_proof,balance:0,latest_debit:null});
  }
  Object.assign(member,{status:'approved',customer_id:args.p_action==='approve_new'?'new':args.p_proof});
  return {ok:true};
 }
 if(name==='logistics_site_staff'&&args.p_action==='list')return [{id:'TEST-123',created_at:'2026-12-11',request:{mode:'local',qty:2,box:'basic',ship:0,repack:true,height:false,label:true}}];
 if(name==='get_logistics_storage')return {items:[],more:false};
 if(name!=='get_logistics_workspace'){writes++;throw Error('Read-only scenario must not mutate');}
 reads.push(args);if(slow)await new Promise(r=>setTimeout(r,150));if(fail)throw Error('Synthetic read failure');
 const id=args.p_customer_id;
 const hasEntries=id==='a'||id==='b';
 const entry=c=>({id:'entry-'+c,customer_id:c,customer_name:c==='a'?'변경된 고객 A':'고객 B',type:'debit',source:'quote',amount:savedTotal,memo:'사용 '+c,quote_id:'quote-'+c,created_at:'2026-11-16',actor:'검수',reversed:false});
 return {settings:{data:{...C.copy(C.DEFAULTS),repack:999999},revision:2},customers:C.copy(customers),entries:hasEntries?[entry(id),{...entry(id),id:'manual',quote_id:null,source:'manual',memo:'수기 사용'}]:[],quoteCount:id==='a'?51:0,entryCount:id==='b'?51:hasEntries?2:0,
 quotes:id==='a'&&(args.p_page===1||args.p_query==='LQ-HISTORIC')&&!missing?[{id:'quote-a',number:'LQ-HISTORIC',customer_id:'a',snapshot:C.copy(snapshot),total:savedTotal,charged:true}]:[]};
}};await import('/app/assets/logistics.js');await TaejangLogistics.open();</script>`;
try{for(const width of [1440,390]){
 const p=await browser.newPage({viewport:{width,height:1000}}),errors=[];let accept=false;
 p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>accept?d.accept():d.dismiss());
 await p.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!=='https://fixture.test')return route.abort();if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:html});if(!['/staff/assets/staff.css','/app/assets/dashboard-shell.css','/app/assets/admin-authoring.css','/app/assets/logistics.js','/app/assets/logistics-core.js','/app/assets/logistics-site.mjs','/app/assets/erp-pdf.mjs','/app/assets/logistics.css'].includes(u.pathname))return route.abort();return route.fulfill({contentType:u.pathname.endsWith('.css')?'text/css':'text/javascript',body:readFileSync('.'+u.pathname,'utf8')});});
 await p.goto('https://fixture.test/');
 const customerTab=p.getByRole('tab',{name:'고객 관리',exact:true});
 await expect(p.getByRole('tab',{name:'견적 작성',exact:true})).toHaveAttribute('aria-selected','true');
 await p.evaluate(()=>fail=true);
 await customerTab.click();
 await expect(p.locator('.lg-status.error')).toBeVisible();
 await expect(customerTab).toHaveAttribute('aria-selected','false');
 await p.evaluate(()=>fail=false);
 await customerTab.click();
 await expect(customerTab).toHaveAttribute('aria-selected','true');
 const rowA=()=>p.locator('.lg-customer-row').filter({hasText:'변경된 고객 A'}),rowB=()=>p.locator('.lg-customer-row').filter({hasText:'고객 B'});
 await expect(rowA().locator('.lg-low-balance')).toHaveText('충전 안내 필요');
 await expect(rowB().locator('.lg-low-balance')).toHaveCount(0);
 await expect(p.getByText('충전 안내 필요 1명 · 잔액 30,000원 이하',{exact:true})).toBeVisible();
 const heading=()=>p.locator('[data-wallet-heading]');
 await rowA().getByRole('cell').nth(2).click();await expect(heading()).toHaveText('변경된 고객 A · 충전금');await expect(heading()).toBeFocused();await expect(rowA()).toHaveClass(/is-selected/);await expect(p.getByRole('cell',{name:'사용 a',exact:true})).toHaveCount(0);
 const payment=p.getByLabel('금액 (원)',{exact:true});
 const wallet=p.locator('.lg-wallet-editor');
 const walletForm=wallet.locator('form');
 const transaction=wallet.getByLabel('거래 종류',{exact:true});
 const preset=name=>wallet.getByRole('button',{name,exact:true});
 const direct=preset('직접 입력');
 const checkWallet=async(mode,label,after)=>{
  await expect(walletForm).toContainText('저장 후 잔액 '+after);
  await expect(preset(label)).toBeVisible();
  const before=await payment.inputValue();
  await preset('거래 이력').click();
  await expect(walletForm).toBeHidden();
  await expect(wallet.getByRole('cell',{name:'사용 a',exact:true})).toBeVisible();
  await preset('충전·차감').click();
  await expect(wallet.locator('table')).toBeHidden();
  await expect(payment).toHaveValue(before);
  assert.ok(await walletForm.evaluate(form=>form.scrollWidth<=form.clientWidth),mode+' 입력 영역 넘침');
  await wallet.screenshot({path:output+'/wallet-'+mode+'-'+width+'.png'});
 };
 await walletForm.evaluate(form=>{window.walletSubmits=0;form.addEventListener('submit',()=>window.walletSubmits++);});
 await expect(direct).toHaveAttribute('aria-pressed','true');
 for(const units of [10,20,50]){
  const choice=preset(units+'만원');
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed','true');
  await expect(payment).toHaveValue(String(units*10000));
 }
 await checkWallet('deposit','충전금 저장','530,000원');
 await direct.click();await expect(payment).toHaveValue('');
 await payment.fill('175000');
 await expect(walletForm).toContainText('저장 후 잔액 205,000원');
 await preset('20만원').click();await payment.fill('150000');
 await expect(direct).toHaveAttribute('aria-pressed','true');
 await preset('20만원').click();
 await transaction.selectOption('manual');
 await expect(payment).toHaveValue('');
 await expect(direct).toBeHidden();await expect(preset('20만원')).toBeHidden();
 await payment.fill('3600');
 const memo=wallet.getByLabel('작업 내용 (필수)',{exact:true});
 await memo.fill('포장 작업');
 await checkWallet('debit','작업비 차감 저장','26,400원');
 await expect(memo).toHaveValue('포장 작업');
 await memo.clear();await transaction.selectOption('deposit');
 await expect(payment).toHaveValue('');
 await expect(direct).toHaveAttribute('aria-pressed','true');
 assert.equal(await p.evaluate(()=>window.walletSubmits),0);
 assert.equal(await p.evaluate(()=>writes),0);
 console.log('PASS '+width+'px: wallet presets, custom amount, safe type changes, transaction preview and separate history');
 await payment.fill('99999');assert.equal(await payment.evaluate(n=>n.validity.rangeUnderflow),true);
 await payment.fill('100000');assert.equal(await payment.evaluate(n=>n.validity.valid),true);
 // Selecting the already selected customer keeps typed input.
 await p.getByLabel('금액 (원)',{exact:true}).fill('123');await rowA().getByRole('button',{name:'충전·사용',exact:true}).click();await expect(p.getByLabel('금액 (원)',{exact:true})).toHaveValue('123');
 await p.getByRole('button',{name:'새로고침',exact:true}).click();
 await expect(p.getByLabel('금액 (원)',{exact:true})).toHaveValue('123');
 assert.equal(await p.evaluate(()=>TaejangLogistics.hasUnsavedChanges()),true);
 await rowB().getByRole('cell').nth(2).click();await expect(heading()).toHaveText('변경된 고객 A · 충전금');await expect(p.getByLabel('금액 (원)',{exact:true})).toHaveValue('123');
 await p.getByRole('tab',{name:'거래 내역',exact:true}).click();await expect(heading()).toBeVisible();
 accept=true;await rowB().getByRole('button',{name:'고객 B 충전·사용 내역 보기',exact:true}).press('Enter');await expect(heading()).toHaveText('고객 B · 충전금');
 await rowA().getByRole('button',{name:'변경된 고객 A 충전·사용 내역 보기',exact:true}).press('Space');await expect(heading()).toHaveText('변경된 고객 A · 충전금');
 await rowB().getByRole('button',{name:'수정',exact:true}).press('Enter');
 const edit=p.getByRole('dialog',{name:'고객 정보 수정',exact:true});
 await expect(edit).toBeVisible();
 await edit.getByLabel('고객명',{exact:true}).fill('저장 전 고객명');
 assert.equal(await p.evaluate(()=>TaejangLogistics.hasUnsavedChanges()),true);
 accept=false;await p.keyboard.press('Escape');await expect(edit).toBeVisible();
 await expect(edit.getByLabel('고객명',{exact:true})).toHaveValue('저장 전 고객명');
 await p.locator('.lg-customer-row').first().locator('button').filter({hasText:/^수정$/}).dispatchEvent('click');
 await expect(p.locator('dialog[data-customer-editor][open]')).toHaveCount(1);
 accept=true;await edit.getByRole('button',{name:'닫기',exact:true}).click();
 await expect(edit).toHaveCount(0);await expect(heading()).toHaveText('변경된 고객 A · 충전금');
 // Search survives selection; failed reads preserve the selected customer's inputs.
 await p.getByLabel('고객명 검색').fill('고객');await p.evaluate(()=>fail=true);await rowB().getByRole('button',{name:'충전·사용',exact:true}).click();await expect(p.locator('.lg-status.error')).toBeVisible();await expect(heading()).toHaveText('변경된 고객 A · 충전금');await p.evaluate(()=>{fail=false;slow=true;});
 await rowB().getByRole('cell').nth(2).click();await rowA().getByRole('cell').nth(2).dispatchEvent('click');await expect(heading()).toHaveText('고객 B · 충전금');await payment.fill('150000');
 await preset('거래 이력').click();await expect(p.getByRole('cell',{name:'사용 b',exact:true})).toBeVisible();
 await p.evaluate(()=>fail=true);await preset('다음').click();
 await expect(wallet.locator('[data-wallet-feedback]')).toBeVisible();
 await expect(wallet).toContainText('1페이지');
 await p.evaluate(()=>fail=false);await preset('다음').click();await expect(wallet).toContainText('2페이지');
 await preset('충전·차감').click();await expect(payment).toHaveValue('150000');
 await rowA().getByRole('cell').nth(2).click();await expect(heading()).toHaveText('변경된 고객 A · 충전금');await expect(p.getByLabel('고객명 검색')).toHaveValue('고객');await p.evaluate(()=>slow=false);
 await p.getByRole('button',{name:'새로고침',exact:true}).click();
 await expect(heading()).toHaveText('변경된 고객 A · 충전금');
 assert.equal(await p.evaluate(()=>reads.at(-1).p_page),0);
 await p.screenshot({path:output+'/customers-'+width+'.png',fullPage:true});
 // Linked quote is on a different API page, uses the old customer and frozen totals.
 const writesBefore=await p.evaluate(()=>writes);
 await preset('거래 이력').click();
 const originAction=p.getByRole('button',{name:'확정 견적 / PDF',exact:true});await originAction.evaluate(node=>window.originalQuoteTrigger=node);
 await p.getByRole('cell',{name:'사용 a',exact:true}).click();const quoteReview=p.getByRole('dialog',{name:'물류 견적서',exact:true});await expect(quoteReview).toBeVisible();
 const reviewBounds=await quoteReview.boundingBox();assert.ok(reviewBounds&&reviewBounds.x+reviewBounds.width>=width-1&&(width===390?reviewBounds.x<1:reviewBounds.x>0));
 await p.keyboard.press('Escape');await expect(quoteReview).toHaveCount(0);assert.equal(await p.evaluate(()=>document.activeElement===originalQuoteTrigger),true,'same transaction row and focus retained');
 await originAction.click();await expect(quoteReview).toBeVisible();await expect(p.locator('[data-quote-sheet]')).toContainText('확정 당시 고객');await expect(p.locator('[data-amount=total]')).toHaveText((await p.evaluate(()=>savedTotal)).toLocaleString('ko-KR')+'원');await expect(p.getByRole('button',{name:'차감 기록 있음',exact:true})).toBeDisabled();
 await expect(p.locator('[data-quote-sheet]')).toContainText('원본 PDF 파일이 아닌');await p.getByRole('button',{name:'견적서 인쇄 / PDF 저장',exact:true}).click();await expect(p.locator('#logistics-print')).toContainText('확정 당시 고객');await p.pdf({path:output+'/historic-'+width+'.pdf',preferCSSPageSize:true});await p.evaluate(()=>dispatchEvent(new Event('afterprint')));
 await p.getByRole('button',{name:'복사해 새 견적',exact:true}).click();accept=false;await p.getByRole('button',{name:'거래 목록으로 돌아가기',exact:true}).click();await expect(p.locator('[data-quote-sheet]')).toBeVisible();accept=true;await p.getByRole('button',{name:'거래 목록으로 돌아가기',exact:true}).click();await expect(heading()).toHaveText('변경된 고객 A · 충전금');await expect(p.getByText('수기 사용 · 연결 견적 없음',{exact:true})).toBeVisible();
 await p.evaluate(()=>missing=true);await p.getByRole('button',{name:'확정 견적 / PDF',exact:true}).click();await expect(p.locator('[data-wallet-feedback]')).toContainText('복원할 수 없습니다');assert.equal(await p.evaluate(()=>writes),writesBefore);assert.deepEqual(errors,[]);
 const membersTab=p.getByRole('tab',{name:'회원 승인'});
 await membersTab.click();
 const link=p.getByRole('button',{name:'연결 승인',exact:true});
 await expect(p.getByText(/2026-12-14 01:00/)).toBeVisible();
 await expect(p.getByText(/신청 상호/)).toBeVisible();
 await expect(p.getByText(/a@example\.test/)).toBeVisible();
 await link.click();
 await expect(p.getByText(/연결할 거래처를 선택하세요/)).toBeVisible();
 assert.deepEqual(await p.evaluate(()=>approvals),[]);
 await p.getByLabel('연결할 ERP 고객').selectOption('b');
 accept=true;await link.click();
 await expect(p.getByText('승인 · 고객 B',{exact:true})).toBeVisible();
 assert.deepEqual(await p.evaluate(()=>approvals),[['approve','member-a','b']]);
 await customerTab.click();
 await expect(rowB()).toContainText('신청 상호');
 await expect(rowB()).toContainText('a@example.test');
 await expect(rowA()).not.toContainText('a@example.test');

 // The first signup must be approvable even before any ERP customer exists.
 await p.evaluate(empty=>{
  if(empty)customers.length=0;
  else window.previousMember={...member};
  Object.assign(member,{uid:'member-c',company:'신규 상호',email:'c@example.test',status:'pending',customer_id:null});
  approvals.length=0;
 },width===390);
 await membersTab.click();
 if(width===390)await expect(p.getByRole('button',{name:'기존 고객',exact:true})).toBeDisabled();
 else await p.getByRole('button',{name:'신규 고객',exact:true}).click();
 const newName=p.getByLabel('신규 고객명',{exact:true}),register=p.getByRole('button',{name:'등록 및 승인',exact:true});
 await expect(newName).toHaveValue('신규 상호');
 await newName.fill('  ');await register.click();
 await expect(p.getByText(/고객명을 입력하세요/)).toBeVisible();
 accept=false;await newName.fill('신규 고객 C');
 const confirmation=p.waitForEvent('dialog');
 await register.click();
 const prompt=(await confirmation).message();
 for(const value of ['신규 고객 C','c@example.test','0원'])assert.ok(prompt.includes(value),prompt);
 assert.deepEqual(await p.evaluate(()=>approvals),[]);
 accept=true;
 if(width===1440){
  await p.evaluate(()=>window.duplicate=true);
  await newName.fill('동시 등록 고객');await register.click();
  await expect(p.getByText(/같은 이름의 고객/)).toBeVisible();
  await expect(newName).toHaveValue('동시 등록 고객');
  assert.deepEqual(await p.evaluate(()=>approvals),[['approve_new','member-c','동시 등록 고객']]);
  await p.evaluate(()=>{duplicate=false;approvals.length=0;});
 }
 await newName.fill(' 신규 고객 C ');
 await register.evaluate(b=>{b.click();b.click();});
 await expect(p.getByText('승인 · 신규 고객 C',{exact:true})).toBeVisible();
 assert.deepEqual(await p.evaluate(()=>approvals),[['approve_new','member-c','신규 고객 C']]);
 await customerTab.click();
 const rowC=p.locator('.lg-customer-row').filter({hasText:'신규 고객 C'});
 await expect(rowC).toContainText('c@example.test');
 await expect(rowC).toContainText('신규 상호');
 await expect(rowC.getByRole('cell').nth(2)).toContainText('0원');
 await expect(rowC).not.toContainText('a@example.test');
 if(width===1440){
  await expect(rowB()).toContainText('a@example.test');
  await expect(rowB()).not.toContainText('c@example.test');
 }
 await rowC.getByRole('button',{name:'충전·사용',exact:true}).click();
 await expect(heading()).toHaveText('신규 고객 C · 충전금');
 await preset('거래 이력').click();
 await expect(wallet.getByText('거래 이력이 없습니다.')).toBeVisible();
 await expect(p.locator('.lg-entry-row')).toHaveCount(0);
 await rowC.getByRole('button',{name:'새 견적',exact:true}).click();
 const quoteCustomer=p.getByLabel('고객명',{exact:true});
 await expect(quoteCustomer).toHaveValue('new');
 const currentBalance=p.locator('[data-wallet-summary] .lg-billrow').first().locator('strong');
 await expect(currentBalance).toHaveText('0원');
 await expect(p.locator('[data-quote-sheet]')).not.toContainText('@example.test');
 assert.deepEqual(errors,[]);
 console.log('PASS '+width+'px: member profile, matching, first registration, cancel, duplicate protection and customer refresh');
 await p.getByRole('tab',{name:'충전 관리'}).click();
 await p.getByText('입금계좌 미등록 · 고객 신청 중지').click();
 await p.getByLabel('은행',{exact:true}).fill('신한은행');
 await p.getByLabel('계좌번호 (숫자만)').fill('123456789012');
 await p.getByLabel('예금주',{exact:true}).fill('테스트');
 await p.getByRole('button',{name:'입금계좌 저장'}).click();
 await p.getByText('입금계좌 설정',{exact:true}).click();
 await expect(p.locator('.lg-topups details').getByText('신한은행 · 123456789012 · 테스트',{exact:true})).toBeVisible();
 await p.getByText('입금계좌 설정',{exact:true}).click();
 await expect(p.locator('.lg-topup-amounts strong')).toHaveText(['200,000원','3,000원','203,000원']);
 await p.getByLabel('실제 입금액 (원)').fill('203000');
 await p.getByRole('button',{name:'충전 승인',exact:true}).click();
 await expect(p.getByText(/미처리 1건/)).toBeVisible();
 await p.getByLabel('실제 입금액 (원)').fill('200000');
 await p.getByRole('button',{name:'충전 승인',exact:true}).click();
 await expect(p.getByText(/미처리 0건/)).toBeVisible();
 if(width===1440){
  await p.evaluate(()=>fail=true);
  await p.getByRole('tab',{name:'견적 작성'}).click();
  await expect(p.locator('.lg-status.error')).toBeVisible();
  await expect(p.getByRole('tab',{name:'충전 관리'})).toHaveAttribute('aria-selected','true');
  await p.getByRole('tab',{name:'단가 설정'}).click();
  await expect(p.getByLabel('재포장',{exact:true})).toHaveValue('999999');
  await p.evaluate(()=>fail=false);
  await p.getByRole('tab',{name:'충전 관리'}).click();
  await expect(p.getByText(/미처리 0건/)).toBeVisible();
  await p.getByRole('tab',{name:'견적 작성'}).click();
  await expect(currentBalance).toHaveText('203,000원');
 }
 await p.getByRole('tab',{name:'홈페이지 문의'}).click();
 await expect(p.getByText('TEST-123')).toBeVisible();
 await p.getByRole('button',{name:'견적 초안 불러오기'}).click();
 await expect(p.locator('[data-amount=total]')).toHaveText('2,006,798원');
 await expect(p.getByRole('tab',{name:'견적 작성'})).toHaveAttribute('aria-selected','true');
 await expect(quoteCustomer).toHaveValue('');
 await quoteCustomer.selectOption({label:'신규 고객 C'});
 await expect(currentBalance).toHaveText('203,000원');
 await p.getByLabel('발송지',{exact:true}).fill('신규 배송지');
 await p.getByRole('tab',{name:'거래 내역'}).click();
 await expect(p.getByLabel('고객',{exact:true})).toHaveValue('new');
 assert.equal(await p.evaluate(()=>reads.at(-1).p_customer_id),'new');
 await expect(p.locator('.lg-panel tbody tr')).toHaveCount(0);
 await p.getByRole('tab',{name:'보관 관리'}).click();
 await p.getByRole('button',{name:'+ 보관 등록'}).click();
 const storageCustomer=p.getByLabel('고객',{exact:true});
 await storageCustomer.selectOption({label:'신규 고객 C'});
 await expect(storageCustomer).toHaveValue('new');
 await p.getByRole('button',{name:'취소',exact:true}).click();
 await p.getByRole('tab',{name:'단가 설정'}).click();
 await expect(p.getByLabel('재포장',{exact:true})).toHaveValue('999999');
 await p.getByRole('tab',{name:'견적 작성'}).click();
 await expect(quoteCustomer).toHaveValue('new');
 await expect(p.getByLabel('발송지',{exact:true})).toHaveValue('신규 배송지');
 await expect(p.locator('[data-amount=total]')).toHaveText('2,006,798원');
 assert.deepEqual(errors,[]);
 console.log('PASS '+width+'px: new customer wallet, quote, inquiry, empty history, storage, rates and restored draft');
 assert.equal(await p.evaluate(()=>writes),writesBefore);
 console.log('PASS '+width+'px: pointer/Enter/Space, nested edit, cancel, same/rapid selection, failure, customer history, paginated frozen quote/PDF, no writes');await p.close();
}}finally{await browser.close();}
