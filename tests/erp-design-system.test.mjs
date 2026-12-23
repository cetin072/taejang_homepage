import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const source = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('ERP theme keeps controls usable on small screens and stays out of print and staff views', async t => {
  const browser = process.env.CHROME_PATH
    ? await chromium.launch({ executablePath:process.env.CHROME_PATH })
    : await chromium.launch().catch(() => chromium.launch({ channel:'chrome' }));
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  const html = await source('app/index.html');
  const start = html.indexOf('<section id="desktop-app-shell"');
  const shell = html.slice(start, html.indexOf('</section>', start) + 10);
  await page.setContent('<!doctype html><body class="desktop-app-mode"><main class="staff-shell">' +
    shell.replace(' hidden', '') + '</main><button id="staff" class="button button-danger">삭제</button>');
  await page.locator('#desktop-page-title').evaluate(el => { el.textContent = '참여기업 월간 용역 서류 관리'; });
  await page.locator('#dashboard-main').evaluate(el => {
    el.innerHTML = `
      <nav class="mcd-actions"><button class="button mcd-button" aria-pressed="true">정기 용역</button>
        <button class="button mcd-button" aria-pressed="false">단건 의뢰</button></nav>
      <div class="employee-toolbar"><h2>직원 검색</h2><input type="search">
        <button class="button primary">저장</button><button class="button button-quiet">취소</button>
        <button class="button button-danger">삭제</button><button class="button button-quiet" disabled>보류</button></div>
      <div class="lg-table-wrap"><table style="min-width:780px"><tr><th>거래처</th><td>1,000</td></tr></table></div>`;
  });
  const style = (selector, prop) => page.locator(selector).evaluate((el, key) => getComputedStyle(el)[key], prop);
  for (const file of ['staff/assets/staff.css','app/assets/admin-authoring.css','app/assets/dashboard-shell.css',
    'app/assets/employee-management.css','app/assets/logistics.css','app/assets/monthly-client-documents.css']) {
    await page.addStyleTag({ content:(await source(file)).replace(/^@import[^;]*;/gm, '') });
  }
  const staff = await style('#staff','backgroundColor');
  await page.emulateMedia({ media:'print' });
  const print = await style('.employee-toolbar .button-danger','backgroundColor');
  await page.addStyleTag({ content:await source('app/assets/dashboard-accent-theme.css') });
  assert.equal(await style('.employee-toolbar .button-danger','backgroundColor'), print);
  await page.emulateMedia({ media:'screen' });
  assert.equal(await style('#staff','backgroundColor'), staff);
  assert.notEqual(await style('[aria-pressed=true]','backgroundColor'), await style('[aria-pressed=false]','backgroundColor'));
  assert.notEqual(await style('[aria-pressed=true]','boxShadow'), 'none');
  assert.equal(await style('.employee-toolbar :disabled','cursor'), 'not-allowed');
  assert.equal(new Set(await page.locator('.employee-toolbar button').evaluateAll(nodes =>
    nodes.map(el => getComputedStyle(el).backgroundColor))).size, 4);
  await page.locator('.employee-toolbar input').focus();
  await page.keyboard.press('Tab');
  assert.equal(await style('.employee-toolbar .primary','outlineStyle'), 'solid');
  for (const width of [320,360,390,768,901,1440]) {
    await page.setViewportSize({ width, height:850 });
    assert.ok(await page.locator('.app-topbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      'topbar at ' + width);
    const failures = await page.locator('#dashboard-main').evaluate(main => {
      const box = main.getBoundingClientRect();
      return [...main.querySelectorAll('button,input,.lg-table-wrap')].filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.left < box.left - 1 || rect.right > box.right + 1 ||
          (el.matches('button,input') && rect.height < 44);
      }).map(el => el.outerHTML);
    });
    assert.deepEqual(failures, [], 'control bounds at ' + width);
    if (width <= 768) assert.ok(await page.locator('.lg-table-wrap').evaluate(el => {
      el.scrollLeft = 20;
      return el.scrollLeft > 0;
    }));
  }
});
