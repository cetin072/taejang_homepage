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
  assert.equal(await page.locator('.pme-annual').count(),0);
  assert.equal(await page.locator('.pme-profit').count(),0);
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

  await page.evaluate(()=>{
    window.denied=null;
    window.years=[];
    const original=TaejangApp.rpc;
    TaejangApp.rpc=(name,args)=>{
      if(name!=='payroll_annual_reference_review')return original(name,args);
      years.push(args);
      if(window.denied===name)return Promise.reject({code:'42501'});
      return new Promise(resolve=>respond.push(resolve));
    };
    TaejangMonthEndPayroll.open(true);
  });
  const annual=page.locator('.pme-annual');
  const reload=annual.getByRole('button',{name:'기준 다시 조회'});
  const selectMonth=async value=>{
    await page.locator('input[type=month]').fill(value);
    await page.getByRole('button',{name:'조회',exact:true}).click();
    await annual.getByText(new RegExp(value.slice(0,4)+'년')).waitFor();
  };
  await selectMonth('2027-02');
  assert.deepEqual(await page.evaluate(()=>years),[]);
  await grant.locator('summary').click();
  await click('장려금 조회');
  await answer({revision:0});
  await amount('신청액').fill('42000');
  const valid={year:2027,attendanceCount:15,paidCount:15,calendarDiffs:[],baseAllowed:true,baseAmount:1342000,
    hourlyCount:22,minimumWage:10700,belowCount:0,
    rates:['national_pension','health_insurance','long_term_care','employment_insurance']
      .map((code,i)=>({code,months:Array(12).fill([.05,.03595,.139,.009][i])}))};
  await annual.locator('summary').click();
  await answer(valid);
  assert.deepEqual(await page.evaluate(()=>years),[{p_year:2027}]);
  assert.match(await annual.innerText(),/1,342,000원/);
  assert.match(await annual.innerText(),/건강보험 · 1~12월 3\.595%/);
  assert.match(await annual.innerText(),/장기요양 \(건강보험료 대비\) · 1~12월 13\.9%/);
  assert.equal(await annual.locator('.pme-year-warning').count(),0);
  for (const baseAmount of [null,1342000]) {
    await reload.click();
    await answer({...valid,baseAllowed:false,baseAmount});
    assert.match(await annual.innerText(),/월간 서류 조회 권한 필요/);
    assert.doesNotMatch(await annual.innerText(),/1,342,000원|연도별 금액 미등록/);
  }
  await reload.click();
  await page.locator('input[type=month]').fill('2028-01');
  await answer(valid);
  await page.locator('input[type=month]').fill('2027-02');
  assert.match(await annual.innerText(),/급여월 선택이 바뀌었습니다/);
  assert.equal(await annual.locator('.pme-year-grid').count(),0);
  await reload.click();
  const gaps=structuredClone(valid);
  gaps.rates[0].months.fill(null,6);
  gaps.rates[3].months.fill(.01,8);
  await answer({...gaps,belowCount:2,baseAmount:null,calendarDiffs:[
    {date:'2027-01-01',attendance:'신정',payroll:null},{date:'2027-02-08',attendance:null,payroll:'설날 다음날'}]});
  for (const line of ['서로 다르게 등록된 날짜 2건','01-01 신정 · 근태에만 등록','02-08 설날 다음날 · 급여에만 등록',
    '월간 용역 서류 담당자에게 2027년 계약 기준 확인과 금액 등록을 요청하세요.',
    '기준 미만 2명','연도별 금액 미등록','국민연금 · 7~12월 확인 필요','고용보험 · 9~12월 1%']) {
    assert.ok((await annual.innerText()).includes(line),line);
  }
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:960});
    assert.ok(await annual.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
    if(process.env.ANNUAL_QA_OUTPUT){
      await mkdir(process.env.ANNUAL_QA_OUTPUT,{recursive:true});
      await annual.screenshot({path:path.join(process.env.ANNUAL_QA_OUTPUT,'annual-'+width+'.png')});
    }
  }
  for (const bad of [{...valid,year:2026},{...valid,rates:[]},{...valid,baseAllowed:undefined},null]) {
    await reload.click();
    await answer(bad);
    await annual.getByText(/불러오지 못했습니다/).waitFor();
    assert.equal(await annual.locator('.pme-year-grid').count(),0);
  }
  assert.equal(await dirty(),true);
  assert.equal(await amount('신청액').inputValue(),'42,000');
  await reload.click();
  page.once('dialog',dialog=>dialog.accept());
  await selectMonth('2028-01');
  await answer(valid);
  assert.equal(await annual.locator('.pme-year-grid').count(),0);
  await annual.locator('summary').click();
  await answer({...valid,year:2028,minimumWage:null,belowCount:null,attendanceCount:0,paidCount:0});
  assert.match(await annual.innerText(),/등록 내역 없음/);
  assert.match(await annual.innerText(),/비교 불가/);
  await page.evaluate(()=>window.denied='payroll_annual_reference_review');
  await reload.click();
  await page.getByText('급여 화면 권한을 다시 확인해 주세요.').waitFor();
  assert.equal(await annual.count(),0);
  console.log('PASS annual references, month gaps, draft preservation, stale and denied responses');

  const profit=page.locator('.pme-profit');
  const openProfit=()=>profit.locator(':scope > summary').click();
  const refreshProfit=profit.getByRole('button',{name:'손익 다시 조회'});
  const total=profit.locator('.pme-profit-total');
  await page.evaluate(()=>{
    window.denied=null;
    window.profitReads=[];
    const original=TaejangApp.rpc;
    TaejangApp.rpc=(name,args)=>{
      if(name!=='payroll_monthly_profit_review')return original(name,args);
      profitReads.push(args);
      if(window.denied===name)return Promise.reject({code:'42501'});
      return new Promise(resolve=>respond.push(resolve));
    };
    TaejangApp.getActualRoles=TaejangApp.getEffectiveRoles=()=>['operations_manager'];
    TaejangApp.can=key=>key!=='erp_sales.read';
    TaejangMonthEndPayroll.open(true);
  });
  await selectMonth('2026-11');
  assert.equal(await profit.isVisible(),false);
  await page.evaluate(()=>{TaejangApp.can=()=>true;TaejangMonthEndPayroll.open(true);});
  await selectMonth('2026-11');
  assert.deepEqual(await page.evaluate(()=>profitReads),[]);
  const statement={month:'2026-11-01',sales:24500000,salesCount:4,draftCount:0,incentive:3200000,
    payroll:21900000,expenses:550000,expenseCount:2,profit:5250000,receipts:[
      {date:'2026-11-12',amount:130000,location:'물류팀 11월 구매철 3쪽'},
      {date:'2026-11-23',amount:420000,location:'사무실 11월 증빙철 12쪽'}]};
  await openProfit();
  await answer(statement);
  assert.deepEqual(await page.evaluate(()=>profitReads),[{p_month:'2026-11-01'}]);
  assert.match(await total.innerText(),/예상 이익\s*5,250,000원/);
  for(const value of ['24,500,000원','3,200,000원','21,900,000원','550,000원','부가세']) {
    assert.ok((await profit.innerText()).includes(value),value);
  }
  await profit.locator('details summary').click();
  assert.match(await profit.innerText(),/사무실 11월 증빙철 12쪽/);
  assert.match(await profit.innerText(),/130,000원/);
  const captureProfit=async name=>{
    for(const width of [320,390,768,1440]){
      await page.setViewportSize({width,height:960});
      assert.ok(await profit.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1));
      if(process.env.PROFIT_QA_OUTPUT){
        await mkdir(process.env.PROFIT_QA_OUTPUT,{recursive:true});
        await profit.screenshot({path:path.join(process.env.PROFIT_QA_OUTPUT,name+'-'+width+'.png')});
      }
    }
  };
  await captureProfit('profit');
  const recalculate=async changes=>{
    await refreshProfit.click();
    await answer({...statement,...changes});
  };
  await recalculate({payroll:28000000,profit:-850000,receipts:[{...statement.receipts[0],location:'<b>보관함</b>'},statement.receipts[1]]});
  assert.match(await total.innerText(),/예상 손실\s*850,000원/);
  await profit.locator('details summary').click();
  assert.match(await profit.innerText(),/<b>보관함<\/b>/);
  assert.equal(await profit.locator('details b').count(),0);
  await recalculate({payroll:24500000,incentive:0,expenseCount:0,expenses:0,receipts:[],profit:0});
  assert.match(await total.innerText(),/손익 균형\s*0원/);
  for(const changes of [{payroll:null},{incentive:null},{salesCount:0,sales:0},{draftCount:1},
    {expenses:null,expenseCount:null,receipts:[]}]){
    await recalculate({...changes,profit:null});
    assert.match(await total.innerText(),/계산 보류/);
    assert.doesNotMatch(await profit.innerText(),/5,250,000원/);
  }
  assert.match(await profit.innerText(),/권한/);
  assert.equal(await profit.locator('details').count(),0);
  await recalculate({payroll:null,incentive:null,draftCount:2,profit:null});
  await captureProfit('incomplete');
  for(const bad of [{month:'2026-10-01'},{profit:1},{receipts:[]},{sales:Number.MAX_SAFE_INTEGER+1}]){
    await recalculate(bad);
    await profit.getByText(/불러오지 못했습니다/).waitFor();
    assert.equal(await total.count(),0);
  }
  await refreshProfit.click();
  await selectMonth('2025-12');
  await answer(statement);
  assert.equal(await total.count(),0);
  await grant.locator('summary').click();
  await click('장려금 조회');
  await answer({revision:0});
  await amount('결정액').fill('38000');
  await page.evaluate(()=>window.denied='payroll_monthly_profit_review');
  await openProfit();
  await profit.getByText(/권한/).first().waitFor();
  assert.equal(await total.count(),0);
  assert.equal(await amount('결정액').inputValue(),'38,000');
  assert.equal(await dirty(),true);
  console.log('PASS monthly profit, incomplete sources, receipts, permissions, stale responses and draft preservation');
} finally {
  await browser.close();
}
