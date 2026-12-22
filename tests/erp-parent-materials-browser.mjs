// Isolated browser test. All network traffic, including the RPC store, stays local.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath:process.env.CHROME_PATH ||
  (existsSync(chromium.executablePath()) ? undefined : 'C:/Program Files/Google/Chrome/Application/chrome.exe') });
try {
  const page = await browser.newPage({ viewport:{ width:340, height:720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType:'text/html', body:'<link rel="stylesheet" href="/erp-parent-pipeline.css"><aside class="ppl-panel"><main class="ppl-materials"></main></aside>' });
    if (!/^\/erp-parent-(pipeline|materials)\.(mjs|css)$/.test(path)) return route.abort();
    let body = await readFile(new URL('../app/assets' + path, import.meta.url), 'utf8');
    if (path === '/erp-parent-pipeline.mjs') body += '\nexport { el, button };';
    await route.fulfill({ body, contentType:path.endsWith('.css') ? 'text/css' : 'text/javascript' });
  });
  await page.goto('https://fixture.invalid/');
  await page.evaluate(async () => {
    const { mountMaterials } = await import('/erp-parent-materials.mjs');
    const { el, button, errorText } = await import('/erp-parent-pipeline.mjs');
    const db = {};
    window.calls = [];
    async function rpc(name, args) {
      const state = db[args.p_id] ??= { revision:0, draft:{}, documents:[] };
      if (name === 'erp_sales_parent_materials') {
        if (args.p_id === 'slow') await new Promise(resolve => { window.resume = resolve; });
        return structuredClone(state);
      }
      if (name !== 'erp_sales_parent_save_materials') throw Error(name);
      calls.push(args);
      if (window.conflict || args.p_revision !== state.revision) throw Error('ERP_REVISION_CONFLICT');
      state.draft = args.p_draft;
      state.revision++;
      if (args.p_document) state.documents.unshift(args.p_document);
      return structuredClone(state);
    }
    window.mount = (id, canWrite = true) => mountMaterials(document.querySelector('main'),
      { id, name:id + ' 회사', stages:{ contact:{ state:'confirmed' } } },
      { canWrite, el, button, rpc, today:'2026-12-22', errorText });
    await mount('A');
  });
  const click = name => page.getByRole('button', { name, exact:true }).click();
  const input = name => page.locator('[name=' + name + ']').first();
  const checks = page.getByRole('checkbox');
  const sent = page.getByRole('button', { name:/실제 발송 확인/ });
  assert.equal(await input('template').inputValue(), '참여 안내서');
  await input('year').fill('2026');
  await click('초안 저장');
  assert.equal(await page.evaluate(() => calls[0].p_draft.share), null);
  for (const [key, value] of Object.entries({ people:'12', share:'1.25', fee:'2300' })) await input(key).fill(value);
  await click('문서 미리보기');
  assert.equal(await page.locator('a').getAttribute('href'), 'https://mail.naver.com/v2/new');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('aside').scrollWidth <= document.querySelector('aside').clientWidth), true);
  const popup = page.waitForEvent('popup');
  await click('인쇄 / PDF 저장');
  const print = await popup;
  assert.match(await print.locator('body').innerText(), /A 회사 귀중.*1.25%.*2,300/s);
  assert.equal(await print.locator('button').count(), 0);
  await print.close();
  for (let i = 0; i < 4; i++) await checks.nth(i).check();
  assert(await sent.isDisabled());
  await checks.last().check();
  assert(await sent.isEnabled());
  await input('version').fill('v4');
  assert(await sent.isDisabled());
  await input('fee').fill('0');
  assert.equal(await checks.count(), 0);
  assert.equal(await page.evaluate(() => calls.length), 1);
  await click('문서 미리보기');
  await click('준비본 저장 · 미발송');
  assert.equal(await page.evaluate(() => calls.at(-1).p_document.direction), 'prepared');
  await click('문서 미리보기');
  for (let i = 0; i < 5; i++) await checks.nth(i).check();
  await sent.click();
  assert.equal(await page.evaluate(() => calls.at(-1).p_document.direction), 'sent');
  await page.getByText('받은 자료 등록').click();
  await input('name').fill('검토 의견');
  await input('version').fill('v3');
  await input('url').fill('javascript:alert(1)');
  await click('받은 자료 저장');
  assert.equal(await page.evaluate(() => calls.length), 3);
  await input('url').fill('https://example.org/test');
  await click('받은 자료 저장');
  await page.getByText(/검토 의견 · v3/).click();
  assert.equal(await page.locator('a').getAttribute('href'), 'https://example.org/test');
  await page.evaluate(async () => { void mount('slow'); await mount('B'); resume(); });
  assert.equal(await input('year').inputValue(), '');
  await page.evaluate(() => mount('A', false));
  assert(await input('year').isDisabled());
  assert.equal(await page.getByRole('button', { name:/저장/ }).count(), 0);
  await page.evaluate(() => { window.conflict = true; return mount('A'); });
  await input('fee').fill('123');
  await click('초안 저장');
  assert.equal(await input('fee').inputValue(), '123');
  await click('최신 자료 다시 조회');
  assert.equal(await input('fee').inputValue(), '0');
  assert.deepEqual(errors, []);
  console.log('Parent materials browser checks passed.');
} finally {
  await browser.close();
}