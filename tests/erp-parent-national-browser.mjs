// Isolated browser fixture. No live endpoints or company records.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [1440, 1024, 820, 390, 320]) {
    const page = await browser.newPage({ viewport:{ width, height:844 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(4000);
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset=utf-8><main></main></html>' });
      if (!/^\/(app|staff)\/assets\/[\w.-]+\.(mjs|css)$/.test(path)) return route.abort();
      return route.fulfill({ contentType:path.endsWith('css') ? 'text/css' : 'text/javascript', body:await readFile('.'+path) });
    });
    await page.goto('http://localhost/?national=1');
    for (const url of ['/app/assets/taejang-ui.css','/staff/assets/staff.css','/app/assets/dashboard-shell.css','/app/assets/dashboard-accent-theme.css']) await page.addStyleTag({ url });
    await page.evaluate(async () => {
      const { mountParentPipeline } = await import('/app/assets/erp-parent-pipeline.mjs');
      window.added = 0;
      window.TaejangApp = { rpc:async (name,p) => {
        if (name === 'erp_sales_parent_list') return { crm_version:2,topics:true,quick:true,leads:{},can_write:true,items:[],today:'2026-12-31' };
        if (name === 'erp_sales_parent_national_add') { window.added++; return 'added'; }
        if (name !== 'erp_sales_parent_national') throw Error(name);
        const f = p.p_filter;
        const row = { ref:'E1', name:'가상정밀', insured:312, pension:304, region:'경남', city:'창원시', industry:'제조업', state:window.added ? 'match':'open', review:'주소 확인', address:'가상시 가상동 123', history:'신규 조사' };
        return { total:f.q ? 0 : 41, items:f.q ? [] : [{ ...row, name:f.page === 1 ? row.name : '가상물류' }], page_size:40, can_add:!window.readOnly };
      } };
      await mountParentPipeline(document.querySelector('main'));
    });
    const press = name => page.getByRole('button',{name,exact:true}).click();
    await page.getByText('가상정밀').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await press('다음');
    await page.getByText('가상물류').waitFor();
    await press('이전');
    await page.getByText('가상정밀').waitFor();
    const q = page.getByLabel('전국 기업 검색');
    await q.fill('결과없음');
    await press('검색');
    await page.getByText(/조건에 맞는 사업장/).waitFor();
    await press('초기화');
    page.once('dialog',d => d.dismiss());
    await press('발굴 명단 추가');
    assert.equal(await page.evaluate(() => window.added),0);
    page.once('dialog',d => d.accept());
    await press('발굴 명단 추가');
    await page.locator('.pld-list').getByText('같은 이름 있음').waitFor();
    assert.equal(await page.evaluate(() => window.added),1);
    await page.evaluate(() => { window.readOnly = true; window.added = 0; });
    await press('초기화');
    await page.locator('.pld-list').getByText('같은 이름 있음').waitFor({state:'detached'});
    assert.equal(await page.getByRole('button',{name:'발굴 명단 추가'}).count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS',width);
  }
} finally { await browser.close(); }
