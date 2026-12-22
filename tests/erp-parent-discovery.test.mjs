import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const header = '\uFEFF사업장명,국민연금가입자수,사업장주소,업종,명칭기반검토구분,자료생성년월,공개일,출처,원문URL';
const row = (name, count) => [name, count, '가상시', '제조업', '', '2027-01', '', '국민연금공단', ''].join(',');

test('local discovery validates CSV, blocks CRM duplicates and returns one draft', async t => {
  const browser = await chromium.launch().catch(() => chromium.launch({ channel:'chrome' }));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{ width:360, height:700 } });
  const source = await readFile(new URL('../app/assets/erp-parent-discovery.mjs', import.meta.url), 'utf8');
  await page.evaluate(async source => {
    const { openDiscovery } = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source));
    window.picks = [];
    openDiscovery([{ name:'주식회사 A B' }], draft => {
      window.picks.push({ draft, closed:!document.querySelector('dialog[open]') });
    });
  }, source);
  const upload = buffer => page.locator('input[type=file]').setInputFiles({
    name:'next.csv', mimeType:'text/csv', buffer:Buffer.from(buffer)
  });
  const wait = text => page.getByRole('status').filter({ hasText:text }).waitFor({ timeout:3000 });
  for (const bad of ['잘못된 열', [255], header + '\n"미완성']) {
    await upload(bad);
    await wait('형식을 확인');
  }
  await upload([header, row('㈜ab', 100), row('제외', 99), row('오류', '101명'),
    row('"<img>, ""가상""\n공장"', '"1,250"')].join('\r\n'));
  await wait('2곳');
  assert.equal(await page.locator('img').count(), 0);
  assert.equal(await page.getByText('CRM 등록됨').count(), 1);
  const pick = page.getByRole('button', { name:'선택', exact:true });
  assert.equal(await pick.count(), 1);
  assert.ok(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.getByRole('searchbox').fill('가상시 제조 공장');
  await wait('1곳');
  assert.deepEqual(await page.evaluate(() => window.picks), []);
  await pick.click();
  const picks = await page.evaluate(() => window.picks);
  assert.equal(picks.length, 1);
  assert.ok(picks[0].closed);
  const { draft } = picks[0];
  assert.deepEqual(Object.keys(draft).sort(), ['info_source', 'memo', 'name']);
  assert.equal(draft.name, '<img>, "가상"\n공장');
  assert.match(draft.info_source, /2027-01/);
  assert.match(draft.memo, /1,250명.*\n.*지점.*실제 인원/);
});
