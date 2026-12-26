import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath:process.env.CHROME_PATH });
try {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(4000);
  await page.setContent('<main></main>');
  await page.addStyleTag({path:'app/assets/payroll-month-end.css'});
  for (const script of ['platform-navigation-registry','payroll-month-end-core','payroll-month-end']) {
    await page.addScriptTag({path:'app/assets/'+script+'.js'});
  }
  await page.evaluate(() => {
    window.TaejangApp = {getRoute:()=> 'operations_manager',hasCapabilityContract:()=>true,can:()=>true};
    window.calls = [];
    window.respond = [];
    window.mount = manage => window.TaejangMonthEndPayroll.mount(document.querySelector('main'),{
      month:'2026-12',manage,rpc:(name,args)=>{
        calls.push([name,args.p_month,args.p_action]);
        if (name === 'payroll_month_end') return Promise.resolve({});
        return new Promise(resolve=>respond.push(resolve));
      }
    });
    mount(true);
  });
  const panel = page.locator('.pme-checks');
  const answer = async data => {
    await page.waitForFunction(()=>window.respond.length);
    await page.evaluate(data=>window.respond.pop()(data),data);
  };
  const staff = [{name:'검수 <b>직원</b>',employee_id:'TEST-01'}];
  const empty = {month:'2026-12-01',through:'2026-12-25',staff_through:'2026-12-26',
    unconfirmed_dates:[],missing_leave:[],monthly_holds:[],missing_deductions:[]};
  await answer({...empty,unconfirmed_dates:['2026-12-03','2026-12-14'],missing_leave:staff,monthly_holds:staff,missing_deductions:staff});
  assert.match(await panel.innerText(),/4개 항목 확인 필요/);
  assert.match(await panel.innerText(),/다음 달 연차 발생 재검토 1명/);
  assert.equal(await panel.locator('b').count(),0);
  for (const summary of await panel.locator('summary').all()) await summary.click();
  assert.match(await panel.innerText(),/3일, 14일/);
  assert.match(await panel.innerText(),/검수 <b>직원<\/b> \(TEST-01\)/);
  assert.deepEqual(await panel.locator('a').evaluateAll(links=>links.map(l=>l.getAttribute('href'))),
    ['?view=attendance.view','?view=leave.manage','?view=leave.manage','?view=employee.manage']);
  assert.ok(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  const retry = panel.getByText('다시 점검');
  await retry.click();
  await answer({});
  assert.match(await panel.innerText(),/불러오지 못했습니다/);
  await retry.click();
  await answer(empty);
  assert.match(await panel.innerText(),/누락 없음/);
  await retry.click();
  await page.locator('input[type=month]').evaluate(input=>{
    input.value='2027-01';input.dispatchEvent(new Event('input'));
  });
  assert.equal(await panel.isVisible(),false);
  await page.getByRole('button',{name:'조회',exact:true}).click();
  await page.waitForFunction(()=>window.respond.length===2);
  await answer({...empty,month:'2027-01-01',through:null,staff_through:'2027-01-01',missing_leave:staff});
  await answer(empty);
  assert.match(await panel.innerText(),/연차 미등록 1명/);
  assert.match(await panel.innerText(),/근태 점검 대상일 없음 · 인사 2027-01-01까지/);
  await page.evaluate(()=>window.mount(false));
  assert.equal(await panel.count(),0);
  assert.equal(await page.locator('.pme-incentive').count(),0);
  const calls = await page.evaluate(()=>window.calls);
  assert.equal(calls.filter(([name])=>name==='payroll_month_end_checks').length,5);
  assert.ok(calls.every(([name,,action])=>name==='payroll_month_end_checks'||(name==='payroll_month_end'&&action==='read')));
  console.log('PASS monthly checks, source links, recheck, stale response, first day, issue-only access');
  await page.addStyleTag({path:'app/assets/taejang-ui.css'});
  await page.addStyleTag({path:'staff/assets/staff.css'});
  await page.addStyleTag({path:'app/assets/dashboard-shell.css'});
  await page.addStyleTag({path:'app/assets/payroll-month-end.css'});
  await page.addScriptTag({path:'app/assets/attendance-monthly-xlsx.js'});
  await page.evaluate(()=>{
    document.querySelector('main').id='dashboard-main';
    window.requests=[];
    window.access={id:'operator',account_status:'active'};
    const month=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()).slice(0,7);
    const employee={employee_id:'E1',name:'가상직원',gross:1000,deduction:0,tax_id:'01',staff:true};
    window.snapshot={
      latest:{id:'a',revision:1,payroll_month:month+'-01',confirmed_at:month+'-25',
        draft:{cutoff:month+'-22',rows:[{...employee,days:[{date:month+'-01',label:'확정 근무'}]}]},
        review:{reply:[employee],attendance:{differences:[]}}},
      publication:{id:'a',revision:1,slips:[employee]}
    };
    TaejangApp.getAccessContext=()=>access;
    TaejangApp.rpc=async(name,args)=>{
      if(window.denied===name)throw {code:'42501'};
      if(name==='payroll_month_end')return structuredClone(snapshot);
      if(name==='payroll_month_end_checks')return {};
      if(name!=='payroll_incentive_review')throw Error(name);
      requests.push(args);
      return new Promise(resolve=>respond.push(resolve));
    };
    TaejangMonthEndPayroll.open(true);
  });
  const grant=page.locator('.pme-incentive');
  const click=name=>grant.getByRole('button',{name,exact:true}).click();
  const amount=name=>grant.getByLabel(name+' (원)',{exact:true});
  const dirty=()=>page.evaluate(()=>TaejangMonthEndPayroll.hasUnsavedChanges());
  await grant.locator('summary').click();
  assert.match(await grant.innerText(),/추가 입금은 처음 기록한 관리월/);
  assert.equal(await page.evaluate(()=>requests.length),0);
  await click('장려금 조회');
  await answer({revision:0});
  await grant.getByLabel('지급 대상 기간').fill('2026년 4분기');
  await amount('결정액').fill('3,000,000');
  await amount('누적 입금액').fill('0');
  assert.match(await grant.innerText(),/신청 대비 결정 · 비교 대기/);
  assert.match(await grant.innerText(),/미입금 3,000,000원/);
  await amount('신청액').fill('-1');
  await click('장려금 저장');
  assert.equal(await page.evaluate(()=>requests.length),1);
  await amount('신청액').fill('3500000');
  await amount('누적 입금액').fill('3200000');
  assert.match(await grant.innerText(),/초과 입금 200,000원/);
  await amount('누적 입금액').fill('2500000');
  assert.match(await grant.innerText(),/500,000원 감액/);
  assert.match(await grant.innerText(),/일부 입금 · 잔액 500,000원/);
  const date=grant.getByLabel('신청일',{exact:true});
  await date.focus();
  await date.press('1');
  assert.ok(await date.evaluate(input=>input.validity.badInput));
  await click('장려금 저장');
  assert.equal(await page.evaluate(()=>requests.length),1);
  await date.fill('2026-11-01');
  await date.fill('');
  assert.equal(await dirty(),true);
  await click('장려금 저장');
  await answer({revision:1,period:[],applied:-1});
  await grant.getByText(/저장 실패/).waitFor();
  assert.equal(await dirty(),true);
  assert.equal(await amount('결정액').inputValue(),'3,000,000');
  await click('장려금 저장');
  const saved=await page.evaluate(()=>requests.at(-1).p_data);
  assert.deepEqual(saved,{revision:0,period:'2026년 4분기',applied:3500000,decided:3000000,received:2500000,
    applied_on:null,decided_on:null,received_on:null});
  await answer({...saved,revision:1});
  await grant.getByText('저장했습니다.',{exact:true}).waitFor();
  assert.equal(await dirty(),false);
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:960});
    assert.ok(await grant.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
    if(process.env.INCENTIVE_QA_OUTPUT){
      await mkdir(process.env.INCENTIVE_QA_OUTPUT,{recursive:true});
      await grant.screenshot({path:path.join(process.env.INCENTIVE_QA_OUTPUT,'grant-'+width+'.png')});
    }
  }
  const download=page.waitForEvent('download');
  await click('증빙 초안 엑셀');
  assert.match((await download).suggestedFilename(),/고용장려금_증빙초안_.*_v1.xlsx/);
  await page.evaluate(()=>snapshot.latest.id='new');
  await click('증빙 초안 엑셀');
  await grant.getByText(/급여가 변경/).waitFor();
  await amount('신청액').fill('0');
  await page.locator('input[type=month]').fill('2020-01');
  assert.equal(await grant.isVisible(),false);
  await page.getByRole('button',{name:'조회',exact:true}).click();
  assert.equal(await amount('신청액').inputValue(),'0');
  page.once('dialog',dialog=>dialog.accept());
  await click('장려금 다시 조회');
  await page.waitForFunction(()=>respond.length===1);
  await page.evaluate(()=>{
    access.id='other';
    document.dispatchEvent(new Event('taejang-app-ready'));
    respond.pop()({revision:0});
  });
  assert.equal(await grant.count(),0);
  for (const action of ['조회','저장','증빙']) {
    await page.evaluate(()=>{window.denied=null;TaejangMonthEndPayroll.open(true);});
    await grant.locator('summary').click();
    if(action!=='조회'){
      await click('장려금 조회');
      await answer({...saved,revision:1});
      await grant.getByText('저장된 합계를 불러왔습니다.').waitFor();
    }
    await page.evaluate(action=>{window.denied=action==='증빙'?'payroll_month_end':'payroll_incentive_review';},action);
    await click(action==='증빙'?'증빙 초안 엑셀':'장려금 '+action);
    await page.getByText('급여 화면 권한을 다시 확인해 주세요.').waitFor();
    assert.equal(await grant.count(),0);
  }
  console.log('PASS incentive comparisons, malformed save, recheck, evidence and account change');
} finally {
  await browser.close();
}
