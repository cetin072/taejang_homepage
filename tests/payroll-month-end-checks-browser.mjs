import assert from 'node:assert/strict';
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
  const calls = await page.evaluate(()=>window.calls);
  assert.equal(calls.filter(([name])=>name==='payroll_month_end_checks').length,5);
  assert.ok(calls.every(([name,,action])=>name==='payroll_month_end_checks'||(name==='payroll_month_end'&&action==='read')));
  console.log('PASS monthly checks, source links, recheck, stale response, first day, issue-only access');
} finally {
  await browser.close();
}
