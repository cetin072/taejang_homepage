import assert from 'node:assert/strict';
import { chromium } from 'playwright';

export async function verifyNewHireReply({rpc,admin,worker,lead,monthXlsx}) {
  const period='2026-08-01';
  const call=async(action,data={})=>{
    const result=await rpc('payroll_month_end',admin.token,{p_month:period,p_action:action,p_data:data});
    assert.ok(result.ok,action+' '+JSON.stringify(result.data?.message));
    return result.data;
  };
  const {latest,progress}=await call('read');
  assert.ok(!latest && !progress);
  const rows=[worker,lead].map(({employeeId},i)=>({employee_id:employeeId,tax_id:null,
    gross:80000+i*10000,deduction:null,basis:'가상 근무'}));
  const saved=await call('save_draft',{rows,cutoff:'2026-08-31',decisions:{}});
  const reply=rows.map((r,i)=>({name:saved.draft.rows.find(d=>d.employee_id===r.employee_id).name,
    tax_id:String(890001+i),gross:r.gross,deduction:i*1000,net:r.gross-i*1000,
    earnings:[{label:'기본급',amount:r.gross}],deductions:i?[{label:'건강보험',amount:1000}]:[]}));
  const packet={version:saved.id,updated_at:saved.updated_at,changes:{},filename:'test.xlsx',fingerprint:'b'.repeat(64)};
  for (const list of [[reply[0]],[reply[0],{...reply[1],name:reply[0].name}],
      [reply[0],{...reply[1],tax_id:reply[0].tax_id}],
      [reply[1],{...reply[0],gross:81000,net:81000,earnings:[{label:'기본급',amount:81000}]}]]) {
    const blocked=await rpc('payroll_month_end',admin.token,{p_month:period,p_action:'match_reply',p_data:{...packet,reply:list}});
    assert.ok(!blocked.ok,'unsafe match');
  }
  const forbidden=await rpc('payroll_month_end',worker.token,{p_month:period,p_action:'match_reply',p_data:{...packet,reply}});
  assert.ok(!forbidden.ok,'worker cannot preview payroll');
  const matched=await call('match_reply',{...packet,reply:[...reply].reverse(),
    auto_tax:{[worker.employeeId]:{tax_id:'333',deduction:999}}});
  const premature=await rpc('payroll_month_end',admin.token,{p_month:period,p_action:'finalize',p_data:{...packet,reply}});
  assert.ok(!premature.ok,'cannot finalize before attendance and review');
  assert.equal((await call('read')).latest.confirmed_at,null);
  assert.deepEqual(matched[worker.employeeId],{tax_id:'890001',deduction:0});
  assert.deepEqual(matched[lead.employeeId],{tax_id:'890002',deduction:1000});
  assert.equal((await call('read')).latest.review,null);
  const file=monthXlsx.buildTableWorkbookXlsx([{name:'회신',title:'2026년 8월분 급여대장',note:'지급일 : 2026년 8월 31일',
    headers:['사원번호','성명','기본급','직책수당','월차수당','식대','자가운전보조금','야간근로수당','기타수당','국민연금','건강보험','장기요양보험','소득세','지방소득세','미제출비과세'],
    rows:[['입사일','직위','보육수당',null,null,null,null,null,null,'고용보험','국민연금정산',null,null,null,'공제합계'],
      ['퇴사일','부서',null,null,null,null,null,null,'지급합계',null,null,null,null,'농특세','차인지급액'],
      ...[...reply].reverse().flatMap(r=>[[r.tax_id,r.name,r.gross,null,null,null,null,null,null,null,r.deduction],
        [...Array(14).fill(null),r.deduction],[...Array(8).fill(null),r.gross,...Array(5).fill(null),r.net]])]}]);
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',args:['--no-sandbox']});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:850}});
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>console.error(e.message));
    await page.route('**/*',route=>route.request().url()==='https://fixture.invalid/'?
      route.fulfill({contentType:'text/html',body:'<main></main>'}):route.abort());
    await page.goto('https://fixture.invalid/');
    await page.exposeFunction('localPayroll',async(name,args)=>{
      assert.equal(name,'payroll_month_end'); assert.equal(args.p_month,period);
      return call(args.p_action,args.p_data);
    });
    for (const asset of ['attendance-monthly-xlsx','payroll-attendance-xls','payroll-attendance-xlsx','payroll-month-end-core','payroll-month-end'])
      await page.addScriptTag({path:'app/assets/'+asset+'.js'});
    const click=name=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
    const open=async()=>{
      await page.evaluate(()=>window.TaejangMonthEndPayroll.mount(document.querySelector('main'),
        {month:'2026-08',manage:true,rpc:window.localPayroll}));
      await page.getByRole('navigation',{name:'급여 업무 단계'}).getByRole('button',{name:/^4 회신·확정/}).click();
    };
    await open();
    const chooser=page.waitForEvent('filechooser');
    await click('세무사 회신 엑셀 선택');
    await (await chooser).setFiles({name:'reply.xlsx',buffer:Buffer.from(file),
      mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    await click('회신 엑셀 대조');
    await page.getByText(/일치 2명 · 확인 필요 0명/).waitFor();
    const search=page.getByRole('searchbox',{name:'회신 직원 검색'});
    const visibleRows=page.locator('.pme-comparison tbody tr:visible');
    await search.fill(reply[0].tax_id);
    assert.equal(await visibleRows.count(),1);
    assert.ok((await visibleRows.innerText()).includes(reply[0].name));
    await page.locator('.pme-filter button').first().click();
    assert.equal(await visibleRows.count(),2);
    await click('대조 내용 저장');
    await page.getByText('회신 파일과 대조 내용을 저장했습니다.').waitFor();
    assert.deepEqual((await call('read')).latest.review.auto_tax,matched);
    await page.setViewportSize({width:390,height:844});
    await open();
    await page.getByText(/일치 2명 · 확인 필요 0명/).waitFor();
    const finish=page.getByRole('button',{name:'회신 확정 및 직원 명세서 생성'});
    assert.ok(await finish.isDisabled());
    await click('발송 이후 근태 대조');
    await page.getByText('발송 후 근태 변경을 조회했습니다.').waitFor();
    await page.getByRole('checkbox').check();
    page.once('dialog',d=>d.accept());
    await finish.click();
    await page.getByText('확정했습니다. 직원 명세서를 교부할 수 있습니다.').waitFor();
    const getFile=async name=>{
      const pending=page.waitForEvent('download');
      await click(name);
      return (await pending).suggestedFilename();
    };
    assert.match(await getFile('농협 이체 대조표 엑셀'),/이체대조용/);
    const accountFile=page.locator('.pme-review-task input[type=file]');
    const checkAccount=async account=>{
      const bytes=monthXlsx.buildTableWorkbookXlsx([{name:'급여계좌',title:'가상 계좌표',note:'테스트',
        headers:['성명','지급구분','은행코드','급여계좌'],rows:[[reply[0].name,'별도 지급','',''],[reply[1].name,'이체','011',account]]}]);
      await accountFile.setInputFiles({name:'accounts.xlsx',buffer:Buffer.from(bytes),
        mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    };
    await checkAccount('');
    await page.getByText(/생성 보류/).waitFor();
    assert.equal(await page.getByText('농협 대량이체 XLS 받기').count(),0);
    await checkAccount('000123456789');
    await page.locator('.pme-bank-result input[type=checkbox]').check();
    page.once('dialog',d=>d.accept());
    assert.match(await getFile('농협 대량이체 XLS 받기'),/급여대량이체_농협\.xls$/);
    await click('명세서 교부로 이동');
    assert.equal(await page.getByText('5 급여 지급 보기').count(),0);
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
    await click('운영팀장 교부 요청문 복사');
    const note=await page.getByRole('textbox',{name:'운영팀장 교부 요청문'}).inputValue();
    assert.match(note,/교부 대상 2명 · 완료 0명 · 미교부 2명/);
    assert.match(note,/인사·근태관리 → 급여명세서/);
    for(const r of reply) assert.ok(!note.includes(r.name) && !note.includes(String(r.net)));
    assert.match(await getFile('전체 명세서 엑셀'),/직원급여명세서_전체/);
    await click('전체 인쇄 · PDF 저장');
    await page.locator('dialog[open]').waitFor();
    assert.equal(await page.locator('dialog .pme-slip').count(),2);
    await click('닫기');
    assert.deepEqual((await call('read')).publication.issued,{});
    const result=await call('read');
    assert.ok(result.latest.confirmed_at);
    assert.equal(result.publication.slips.length,2);
    for (const r of rows) {
      const expected=matched[r.employee_id], actual=result.latest.draft.rows.find(d=>d.employee_id===r.employee_id);
      assert.equal(actual.tax_id,expected.tax_id);
      assert.equal(actual.deduction,expected.deduction);
      assert.equal(result.publication.slips.find(d=>d.employee_id===r.employee_id).net,r.gross-expected.deduction);
    }
    console.log('PASS new hire reply XLSX: reversed rows, zero, negative cases, desktop review, mobile restore, finalize, slips');
  } catch(error) {
    console.error('Synthetic review status:',await browser.contexts()[0]?.pages()[0]?.locator('[role=status]').textContent({timeout:1000}).catch(()=>''));throw error;
  } finally {await browser.close();}
}
