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
    if (!/^\/erp-parent-(pipeline|topics|agents|quick|leads|mail|materials)\.(mjs|css)$/.test(path)) return route.abort();
    let body = await readFile(new URL('../app/assets' + path, import.meta.url), 'utf8');
    if (path === '/erp-parent-pipeline.mjs') body += '\nexport { el, button };';
    await route.fulfill({ body, contentType:path.endsWith('.css') ? 'text/css' : 'text/javascript' });
  });
  await page.goto('https://fixture.invalid/');
  await page.evaluate(async () => {
    const { mountMaterials } = await import('/erp-parent-materials.mjs');
    const { el, button, errorText } = await import('/erp-parent-pipeline.mjs');
    const db = window.db = {};
    window.calls = [];
    window.materialDrafts = new Map();
    async function rpc(name, args) {
      if (name === 'monthly_client_documents_list') return [
        { year:2026, month:12, status:'draft' }, { year:2026, month:11, status:'confirmed' }
      ];
      if (name === 'monthly_client_documents_get_month') {
        if (window.delayMonth) await new Promise(resolve => { window.finishMonth = resolve; });
        return { year:args.p_year, month:args.p_month, status:'confirmed', payload:{ companies:[
          { id:'other', enabled:true, share:66 }, { id:'linked', enabled:true, share:2.25, cap:50 }
        ] } };
      }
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
      { id, name:id + ' 회사', employee_count:800, document_company_id:id === 'C' ? 'linked' : null,
        stages:{ contact:{ state:'confirmed' } } },
      { canWrite, materialDrafts, el, button, rpc, today:'2026-12-22', errorText });
    await mount('A');
  });
  const click = name => page.getByRole('button', { name, exact:true }).click();
  const input = name => page.locator('[name=' + name + ']').first();
  const checks = page.getByRole('checkbox');
  const sent = page.getByRole('button', { name:/실제 발송 확인/ });
  assert.equal(await input('template').inputValue(), '참여 안내서');
  assert.equal(await input('year').inputValue(), '');
  assert.match(await input('year').getAttribute('placeholder'), /2026/);
  assert.equal(await input('people').inputValue(), '');
  await input('year').fill('2026');
  await click('초안 저장');
  assert.equal(await page.evaluate(() => calls[0].p_draft.share), null);
  for (const [key, value] of Object.entries({ people:'12', share:'1.25', fee:'188.02' })) await input(key).fill(value);
  await click('문서 미리보기');
  assert.match(await page.locator('.pmt-sheet').innerText(), /188\.02만원/);
  assert.equal(await input('version').inputValue(), 'v1');
  assert.equal(await page.locator('a').getAttribute('href'), 'https://mail.naver.com/v2/new');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('aside').scrollWidth <= document.querySelector('aside').clientWidth), true);
  const popup = page.waitForEvent('popup');
  await click('인쇄 / PDF 저장');
  const print = await popup;
  assert.match(await print.locator('body').innerText(), /A 회사 귀중.*1.25%.*188\.02만원/s);
  assert.equal(await print.locator('button').count(), 0);
  await print.close();
  // 수신자·버전·수치·첨부는 글로 보여 주고 확인은 한 번만 받는다.
  assert.equal(await checks.count(), 1);
  assert.equal(await page.locator('.pmt-checks li').count(), 4);
  assert(await sent.isDisabled());
  await checks.check();
  assert(await sent.isEnabled());
  await input('version').fill('v4');
  assert(await sent.isDisabled());
  await input('fee').fill('0');
  assert.equal(await checks.count(), 0);
  assert.equal(await page.evaluate(() => calls.length), 1);
  await click('문서 미리보기');
  assert.equal(await input('version').inputValue(), 'v4');
  assert(await sent.isDisabled());
  await click('준비본 저장 · 미발송');
  assert.equal(await page.evaluate(() => calls.at(-1).p_document.direction), 'prepared');
  await click('문서 미리보기');
  assert.equal(await input('version').inputValue(), 'v5');
  await checks.check();
  await sent.click();
  assert.equal(await page.evaluate(() => calls.at(-1).p_document.direction), 'sent');
  await page.getByText('받은 자료 등록').click();
  assert.equal(await input('name').inputValue(), 'A 회사 회신 자료');
  assert.equal(await input('date').inputValue(), '2026-12-22');
  await input('name').fill('검토 의견');
  await input('version').fill('v3');
  await input('url').fill('javascript:alert(1)');
  await click('받은 자료 저장');
  assert.equal(await page.evaluate(() => calls.length), 3);
  await input('url').fill('https://example.org/test');
  await click('받은 자료 저장');
  assert.match(await page.locator('.pmt > small').innerText(), /최근 발송 · 2026-12-22 · v5/);
  await page.getByText(/자료 이력 열기/).press('Enter');
  await page.getByText(/검토 의견 · v3/).click();
  assert.equal(await page.locator('a').getAttribute('href'), 'https://example.org/test');
  await page.evaluate(async () => { void mount('slow'); await mount('B'); resume(); });
  assert.equal(await input('year').inputValue(), '');
  const figures = () => page.locator('.pmt-grid input[type=number]').evaluateAll(fields => fields.map(field => field.value));
  assert.deepEqual(await figures(), ['', '', '', '']);
  await page.evaluate(() => {
    db.B.documents = [
      { direction:'received', date:'2026-12-22', draft:{ year:2026, fee:888 } },
      { direction:'sent', date:'2026-09-01', draft:{ year:2024, people:4, share:8, fee:181.30 } },
      { direction:'prepared', date:'2026-12-20', version:'v2', draft:{ year:2025, people:0, share:null, fee:0 } }
    ];
    return mount('B');
  });
  assert.deepEqual(await figures(), ['2025', '0', '', '0']);
  assert.match(await page.locator('.pmt-source').innerText(), /준비한 자료.*2026-12-20/);
  await input('year').fill('2024');
  assert.deepEqual(await figures(), ['2024', '4', '8', '181.30']);
  await click('문서 미리보기');
  assert.match(await page.locator('.pmt-sheet').innerText(), /181\.30만원/);
  await input('fee').fill('0');
  await input('year').fill('2026');
  assert.deepEqual(await figures(), ['2026', '', '', '']);
  await input('year').fill('2024');
  assert.deepEqual(await figures(), ['2024', '4', '8', '0']);
  await page.evaluate(() => mount('C'));
  await input('year').fill('2026');
  assert.deepEqual(await figures(), ['2026', '', '2.25', '']);
  assert.match(await page.locator('.pmt-source').innerText(), /11월 확정/);
  await input('year').fill('2025');
  assert.deepEqual(await figures(), ['2025', '', '', '']);
  await page.evaluate(() => { window.delayMonth = true; });
  await input('year').fill('2026');
  await input('share').fill('0');
  await page.evaluate(() => finishMonth());
  assert.equal(await input('share').inputValue(), '0');
  assert.equal(await page.evaluate(() => calls.length), 4);
  await page.evaluate(() => mount('B'));
  await input('year').fill('');
  await click('초안 저장');
  await page.evaluate(() => mount('B'));
  assert.deepEqual(await figures(), ['', '', '', '']);
  await input('fee').fill('188.021');
  await click('초안 저장');
  assert.equal(await page.evaluate(() => calls.length), 5);
  await input('fee').fill('188.02');
  await input('year').fill('2026');
  await click('초안 저장');
  assert.equal(await page.evaluate(() => calls.at(-1).p_draft.fee), 188.02);
  assert.equal(await input('fee').inputValue(), '188.02');
  await input('fee').fill('181.30');
  await input('people').fill('0');
  await input('share').fill('0');
  await click('문서 미리보기');
  const secondPopup = page.waitForEvent('popup');
  await click('인쇄 / PDF 저장');
  const secondPrint = await secondPopup;
  assert.match(await secondPrint.locator('body').innerText(), /181\.30만원/);
  await secondPrint.close();
  await click('준비본 저장 · 미발송');
  assert.equal(await page.evaluate(() => calls.at(-1).p_document.draft.fee), 181.30);
  assert.equal(await input('fee').inputValue(), '181.30');
  await page.evaluate(() => mount('A', false));
  assert(await input('year').isDisabled());
  assert.equal(await page.getByRole('button', { name:/저장/ }).count(), 0);
  assert.equal(await page.evaluate(() => materialDrafts.has('A')), false);
  await page.evaluate(() => mount('A'));
  await input('people').fill('5');
  assert.equal(await page.evaluate(() => materialDrafts.has('A')), true);
  await click('문서 미리보기');
  assert(await page.locator('.pmt-sheet h3').evaluate(h => h === document.activeElement && h.getBoundingClientRect().top < innerHeight));
  await input('notes').fill('미등록 메모');
  await checks.check();
  await page.evaluate(() => mount('D'));
  assert.equal(await input('people').inputValue(), '');
  await page.getByText('받은 자료 등록').click();
  await input('version').fill('v9');
  await input('notes').fill('회신 메모');
  await page.evaluate(() => mount('A'));
  assert.equal(await input('people').inputValue(), '5');
  await click('문서 미리보기');
  assert.equal(await input('notes').inputValue(), '미등록 메모');
  assert.equal(await page.locator(':checked[type=checkbox]').count(), 0);
  assert(await sent.isDisabled());
  await checks.first().check();
  await page.evaluate(() => { document.querySelector('main').hidden = true; });
  await page.evaluate(() => { document.querySelector('main').hidden = false; });
  assert.equal(await checks.count(), 0);
  await click('문서 미리보기');
  assert.equal(await input('notes').inputValue(), '미등록 메모');
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  await page.evaluate(() => mount('D'));
  assert.equal(await input('notes').inputValue(), '회신 메모');
  await input('name').fill('새 자료');
  assert.equal(await input('version').inputValue(), 'v9');
  await click('받은 자료 저장');
  assert.equal(await page.evaluate(() => materialDrafts.has('D')), false);
  await page.evaluate(() => { db.A.revision++; db.A.draft.people = 7; return mount('A'); });
  assert.match(await page.getByRole('alert').innerText(), /변경.*7명/);
  assert.equal(await input('people').inputValue(), '5');
  assert(await page.getByRole('button', { name:'초안 저장' }).isDisabled());
  page.once('dialog', dialog => dialog.accept());
  await click('임시 입력 폐기');
  assert.equal(await input('people').inputValue(), '7');
  assert.equal(await page.evaluate(() => materialDrafts.has('A')), false);
  await page.evaluate(() => {
    db.Y = { revision:3, draft:{ template:'참여 안내서', year:2025, people:8, share:6, fee:125 },
      documents:[{ direction:'sent', date:'2025-01-01', draft:{ year:2025, people:4, share:3, fee:90 } }] };
    return mount('Y');
  });
  await input('people').fill('0');
  await input('share').fill('');
  await input('year').fill('2026');
  await input('people').fill('5');
  await click('초안 저장');
  assert.deepEqual(await page.evaluate(() => calls.at(-1).p_draft),
    { template:'참여 안내서', year:2026, people:5, share:null, fee:null });
  assert.equal(await page.evaluate(() => materialDrafts.has('Y')), true);
  await page.evaluate(async () => { await mount('D'); await mount('Y'); });
  assert.deepEqual(await figures(), ['2026', '5', '', '']);
  await input('year').fill('2025');
  assert.deepEqual(await figures(), ['2025', '0', '', '125']);
  await click('초안 저장');
  assert.equal(await page.evaluate(() => calls.at(-1).p_revision), 4);
  assert.equal(await page.evaluate(() => materialDrafts.has('Y')), false);
  await input('fee').fill('0');
  await input('year').fill('');
  await click('초안 저장');
  assert.match(await page.locator('.pmt fieldset small').first().innerText(), /2025/);
  await page.evaluate(() => mount('Y'));
  await input('year').fill('2025');
  assert.deepEqual(await figures(), ['2025', '0', '', '0']);
  await click('초안 저장');
  assert.equal(await page.evaluate(() => materialDrafts.has('Y')), false);
  await page.evaluate(() => { window.conflict = true; return mount('A'); });
  await input('fee').fill('123');
  await click('초안 저장');
  assert.equal(await input('fee').inputValue(), '123');
  await page.evaluate(() => db.A.revision++);
  await click('최신 자료 다시 조회');
  assert.equal(await input('fee').inputValue(), '123');
  assert(await page.getByRole('button', { name:'초안 저장' }).isDisabled());
  assert.deepEqual(errors, []);
  console.log('Parent materials browser checks passed.');
} finally {
  await browser.close();
}
