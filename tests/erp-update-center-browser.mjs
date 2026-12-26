import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve('.');
const browser = await chromium.launch({headless:true,...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'})});
// A synthetic production-origin page intercepts every request locally; no real
// production credentials, network requests or data writes are used.
async function checkUpdateCenterLive() {
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const page=await context.newPage();
  const files=new Set(['/app/assets/erp-updates.mjs','/app/assets/erp-update-center.mjs',
    '/app/assets/dashboard-shell.css','/app/assets/dashboard-accent-theme.css','/app/assets/employee-management.css','/staff/assets/staff.css']);
  await page.route('https://taejang.co.kr/**',async route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname==='/erp-update-fixture')return route.fulfill({contentType:'text/html',body:
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/staff/assets/staff.css"><link rel="stylesheet" href="/app/assets/dashboard-shell.css"><link rel="stylesheet" href="/app/assets/employee-management.css"><link rel="stylesheet" href="/app/assets/dashboard-accent-theme.css"><main id="dashboard-main"></main>'});
    if(!files.has(pathname))return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.css')?'text/css':'application/javascript',
      body:await fs.readFile(path.join(root,pathname.slice(1)))});
  });
  try {
    await page.goto('https://taejang.co.kr/erp-update-fixture');
    await page.evaluate(async()=>{
      const notes=await import('/app/assets/erp-update-center.mjs');
      window.updateFixture={role:'promotion_lead',id:'lead',receipts:[],calls:[]};
      window.confirm=()=>true;
      window.TaejangMenuAuthority={allowed:()=>true};
      window.TaejangDashboard={openMenu:key=>{updateFixture.menu=key;}};
      window.TaejangApp={
        getRoute:()=>updateFixture.role,
        getAccessContext:()=>({id:updateFixture.id,account_status:'active',actual_roles:[updateFixture.role]}),
        rpc:async(name,args)=>{
          updateFixture.calls.push({name,args});
          if(name==='get_erp_update_status'){
            const own=updateFixture.id==='lead'?updateFixture.receipts:[];
            return {own,team:args.p_team?[{id:'lead',name:'가상 운영팀장',roles:['promotion_lead'],receipts:updateFixture.receipts}]:[]};
          }
          if(name==='acknowledge_erp_update'){
            if(updateFixture.id!=='lead')throw Error('unexpected actor');
            const receipt={key:args.p_key,acknowledged_at:'2026-12-21T00:00:00Z',
              completed_at:args.p_done?'2026-12-21T00:01:00Z':null};
            updateFixture.receipts=updateFixture.receipts.filter(r=>r.key!==receipt.key).concat(receipt);
            return receipt;
          }
          throw Error('unexpected RPC');
        }
      };
      window.mountFixture=()=>notes.mountUpdateCenter(document.getElementById('dashboard-main'));
      await mountFixture();
    });
    const matching=page.locator('[data-erp-update-key="20261221-support-matching"]');
    const leave=page.locator('[data-erp-update-key="20261226-leave-calendar-year"]');
    const payroll=page.locator('[data-erp-update-key="20261226-payroll-month-checks"]');
    const keys=await page.locator('[data-erp-update-key]').evaluateAll(cards=>cards.map(card=>card.dataset.erpUpdateKey));
    assert.ok(keys.includes('20261226-leave-calendar-year') && keys.indexOf('20261226-leave-calendar-year')<keys.indexOf('20261221-support-matching'));
    assert.equal(await payroll.count(),0);
    await leave.locator('summary').click();
    await leave.getByText(/전월 만근이 확인되면/).waitFor();
    assert.equal(await matching.locator('details[open]').count(),0);
    await matching.locator('summary').click();
    await matching.getByText(/최대 3명/).waitFor();
    await matching.getByRole('button',{name:'확인',exact:true}).click();
    await matching.getByText('조치 필요',{exact:true}).waitFor();
    await matching.getByRole('button',{name:'조치 완료 보고',exact:true}).click();
    await matching.waitFor({state:'detached'});
    await page.getByRole('button',{name:'전체 기록'}).click();
    await matching.getByText('조치 완료 보고',{exact:true}).waitFor();
    const writes=await page.evaluate(()=>updateFixture.calls.filter(c=>c.name==='acknowledge_erp_update').map(c=>c.args.p_done));
    assert.deepEqual(writes,[false,true]);
    // The manager can inspect lead's reports and prefill the existing authoring
    // form, but the update center does not issue tasks or write on their behalf.
    await page.evaluate(async()=>{Object.assign(updateFixture,{role:'operations_manager',id:'director'});await mountFixture();});
    await payroll.getByText('급여 월 마감 누락 자동 점검',{exact:true}).waitFor();
    const employee=page.locator('[data-erp-update-key="20261221-employee-details"]');
    await employee.getByText('팀 확인 0/1 · 조치 완료 보고 0/1').click();
    await employee.getByText('가상 운영팀장 · 미확인',{exact:true}).waitFor();
    await employee.getByRole('button',{name:'업무지시 작성'}).click();
    const draft=await page.evaluate(()=>({menu:updateFixture.menu,draft:TaejangERPUpdateDraft('director','2026-12-21'),writes:updateFixture.calls.filter(c=>c.name==='acknowledge_erp_update').length}));
    assert.equal(draft.menu,'dashboard');assert.equal(draft.draft.seat,'office');assert.equal(draft.draft.due,'2026-12-21');assert.equal(draft.writes,2);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log('ERP_UPDATE_LIVE_ORIGIN_SYNTHETIC_PASS');
  } finally { await context.close(); }
}
try {
  await checkUpdateCenterLive();
} finally { await browser.close(); }
