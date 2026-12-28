// Real Chromium against the app shell and isolated PGlite. Synthetic stores only.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createBaroDatabase, seller, LEAD, OPS, OTHER_LEAD, SHIPPING, STAFF } from './helpers/erp-baro-sellers-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createBaroDatabase();
const shots = path.resolve(process.env.BRS_SHOTS || 'admin-ui-qa-artifacts/erp-baro-sellers');
await mkdir(shots, { recursive:true });
const day = offset => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });

const ids = {};
const add = async (key, data) => {
  ids[key] = randomUUID();
  await db.rpc('baro_seller_save', { p_id:ids[key], p_revision:0, p_data:data });
};
const revision = async key => (await db.rpc('baro_seller_detail', { p_id:ids[key] })).seller.revision;
const act = async (key, data) => db.rpc('baro_seller_record_activity', { p_id:randomUUID(), p_seller_id:ids[key], p_revision:await revision(key),
  p_data:{ occurred_on:day(-3), channel:'talktalk', direction:'out', content:'가상 안내 남김', result:'', ...data } });
const stage = async (key, to, status = 'active', reason = '') => db.rpc('baro_seller_save_stage',
  { p_id:ids[key], p_revision:await revision(key), p_stage:to, p_status:status, p_reason:reason });
await add('today', seller('가상 문구점', 'fake-stationery', { priority:'A', evidence_urls:['https://example.com/evidence/1', 'https://example.com/evidence/2'] }));
await act('today', { next_on:day(0), result:'회신 대기' });
await add('late', seller('가상 도자기 공방', 'fake-pottery', { kind:'subscription' }));
await act('late', { next_on:day(-1) });
await add('reply', seller('가상 펀딩 스튜디오', 'fake-funding', { kind:'funding', priority:'A' }));
await act('reply', { direction:'in', channel:'email', content:'가상 회신', next_on:day(5) });
await add('fresh', seller('가상 해외 소품', 'fake-overseas', { kind:'overseas', verified:false, verified_on:null }));
await add('long', seller('아주 긴 이름을 가진 가상의 정기배송 꽃다발과 소품 판매 스토어 본점', 'fake-long-name', { kind:'subscription', priority:'C', inquiry_url:'' }));
await add('refused', seller('가상 수신거부 상점', 'fake-refused', { next_on:day(0), opt_out:true }));
await add('hold', seller('가상 보류 상점', 'fake-hold', { next_on:day(0) }));
await stage('hold', 'checked', 'hold', '가상 성수기 이후 재검토');

const people = { ops:[OPS, 'operations_manager'], shipping:[SHIPPING, 'department_lead'], other:[OTHER_LEAD, 'department_lead'],
  lead:[LEAD, 'promotion_lead'], staff:[STAFF, 'promotion_staff'] };
const server = await startParentServer(db, { people, sellers:true });
const { base } = server;
const browser = await chromium.launch({ executablePath:server.executablePath });
try {
  const context = await browser.newContext({ viewport:{ width:1280, height:900 }, locale:'ko-KR', timezoneId:'Asia/Seoul' });
  // Seller links must never load outside pages during the check.
  await context.route(url => url.hostname !== '127.0.0.1', route => route.fulfill({ contentType:'text/html', body:'<title>blocked</title>' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text() + ' ' + message.location().url); });
  const open = async actor => { await page.goto(`${base}?actor=${actor}&view=logistics.sales`); };
  const rows = page.locator('.brs .ppl-item');
  const names = () => rows.evaluateAll(list => list.map(node => node.getAttribute('aria-label')));
  const group = key => page.locator(`.brs [data-group="${key}"]`);
  const panel = page.locator('.brs .ppl-panel');
  const dialog = page.locator('dialog.ppl-dialog');
  const saveClosed = async label => { await dialog.getByRole('button', { name:label, exact:true }).click(); await dialog.waitFor({ state:'detached' }); await rows.first().waitFor(); };

  // Other roles see neither the menu nor the screen, even by address.
  for (const actor of ['other', 'lead', 'staff']) {
    await open(actor);
    await page.locator('#app-nav button').first().waitFor();
    assert.doesNotMatch(await page.locator('#app-nav').innerText(), /바로물류 영업/, actor);
    assert.equal(await page.locator('.brs').count(), 0, actor);
  }
  await open('shipping');
  await rows.first().waitFor();
  assert.match(await page.locator('#app-nav').textContent(), /바로물류 영업/);
  assert.doesNotMatch(await page.locator('#app-nav').textContent(), /모회사 유치 현황/);

  await open('ops');
  await rows.first().waitFor();
  const nav = await page.locator('#app-nav').textContent();
  assert.ok(nav.indexOf('물류 견적·거래') < nav.indexOf('바로물류 영업'), 'next to the logistics quotation menu');
  // Summary counts leave out refused and paused stores.
  for (const [key, count] of [['due', 2], ['reply', 1], ['fresh', 2], ['active', 6], ['paused', 1], ['all', 7]]) {
    assert.equal(await group(key).locator('b').textContent(), String(count), key);
  }
  assert.deepEqual((await names()).slice(0, 2), ['가상 도자기 공방', '가상 문구점'], 'overdue, then today');
  await group('due').click();
  assert.deepEqual(await names(), ['가상 도자기 공방', '가상 문구점']);
  await group('reply').click();
  assert.deepEqual(await names(), ['가상 펀딩 스튜디오']);
  await group('active').click();
  await page.getByLabel('검색어').fill('긴 이름');
  assert.equal(await rows.count(), 1);
  await page.getByRole('button', { name:'초기화' }).click();
  await page.getByRole('button', { name:'세부 필터' }).click();
  await page.getByLabel('확인 상태').selectOption('no');
  assert.deepEqual(await names(), ['가상 해외 소품']);
  await page.getByRole('button', { name:'초기화' }).click();

  // Links are web-only, open separately and carry no referrer.
  for (const node of await page.locator('.brs a').all()) {
    assert.match(await node.getAttribute('href'), /^https?:\/\//);
    assert.equal(await node.getAttribute('target'), '_blank');
    assert.equal(await node.getAttribute('rel'), 'noopener noreferrer');
  }
  assert.equal(await page.locator(`[data-seller="${ids.long}"] a`).count(), 1, 'no inquiry link without an address');
  assert.match(await page.locator('.brs .ppl-summary').innerText(), /사전 동의/);
  const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name:/^가상 문구점 스토어 \(/ }).click()]);
  await popup.waitForURL('https://smartstore.naver.com/fake-stationery');
  await popup.close();
  await page.getByRole('button', { name:/^가상 수신거부 상점/ }).first().click();
  await panel.getByText('연락하지 마세요', { exact:false }).waitFor();

  // A failed save keeps the input; the retry stores one record.
  await page.locator(`[data-seller="${ids.fresh}"] .ppl-pick`).click();
  await panel.getByRole('button', { name:'가상 해외 소품 활동 기록' }).click();
  await dialog.getByLabel('톡톡').check();
  await dialog.getByLabel('보낸 활동').check();
  await dialog.getByLabel('내용', { exact:true }).fill('가상 첫 안내');
  await dialog.getByLabel('1주 뒤').check();
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByLabel('내용', { exact:true }).inputValue(), '가상 첫 안내');
  assert.equal(await page.evaluate(() => window.TaejangBaroSellers.hasUnsavedChanges()), true);
  await saveClosed('기록 저장');
  assert.equal(await page.evaluate(() => window.TaejangBaroSellers.hasUnsavedChanges()), false);
  const recorded = await db.rpc('baro_seller_detail', { p_id:ids.fresh });
  assert.deepEqual([recorded.activities.length, recorded.seller.stage, recorded.seller.next_on], [1, 'contact', day(7)]);

  // Change a stage from its circle; a pause needs a reason.
  await page.locator(`[data-seller="${ids.fresh}"] [data-stage=quote]`).click();
  await saveClosed('저장');
  assert.equal((await db.rpc('baro_seller_detail', { p_id:ids.fresh })).seller.stage, 'quote');
  await page.locator(`[data-seller="${ids.fresh}"] [data-stage=quote]`).click();
  await dialog.locator('[name=status][value=excluded]').check();
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  assert.equal(await dialog.count(), 1, 'a reason is required');
  await dialog.getByLabel('보류·제외 사유').fill('가상 거절');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.waitFor({ state:'detached' });
  await page.locator('.brs .ppl-dropped').waitFor();
  assert.equal(await group('paused').locator('b').textContent(), '2');

  // Someone else saved first: nothing is overwritten and the input stays.
  await page.locator(`[data-seller="${ids.today}"] .ppl-pick`).click();
  await panel.getByRole('button', { name:'정보 수정' }).click();
  await dialog.getByLabel('제안 포인트').fill('늦은 가상 수정');
  await db.rpc('baro_seller_save', { p_id:ids.today, p_revision:await revision('today'),
    p_data:seller('가상 문구점', 'fake-stationery', { priority:'A', next_on:day(0), pitch:'먼저 저장한 가상 값' }) }, { actor:SHIPPING });
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.getByText('다른 화면에서 변경되었습니다', { exact:false }).waitFor();
  assert.equal(await dialog.getByLabel('제안 포인트').inputValue(), '늦은 가상 수정');
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByRole('button', { name:'닫기' }).click();
  await panel.getByText('먼저 저장한 가상 값', { exact:false }).first().waitFor();

  // New stores: bad addresses and duplicates are refused with the form intact.
  await page.getByRole('button', { name:'스토어 추가' }).click();
  await dialog.getByLabel('스토어명').fill('가상 새 상점');
  await dialog.getByLabel('스토어 주소').fill('javascript:alert(1)');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  assert.equal(await dialog.getByLabel('스토어 주소').evaluate(node => node.checkValidity()), false);
  await dialog.getByLabel('스토어 주소').fill('https://m.smartstore.naver.com/fake-pottery/products/1?x=1');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.getByText('이미 등록된 스토어입니다', { exact:false }).waitFor();
  await dialog.getByLabel('스토어 주소').fill('https://smartstore.naver.com/fake-added');
  await saveClosed('저장');
  assert.ok((await names()).includes('가상 새 상점'));

  // Import: preview, blocked by an error, then all new rows at once.
  const line = (no, name, url, more = {}) => [no, 'B', '펀딩', name, url, '가상 상품', more.fit || '가상 이유', '"https://example.com/a\nhttps://example.com/b"',
    '톡톡', more.inquiry || '미확인', '확인됨', '가상 제안', '미접촉', day(0)].join('\t');
  const good = [line(1, '가져온 상점 하나', 'https://m.smartstore.naver.com/fake-import-a', { fit:'"안내 ""문구""\n둘째 줄"' }),
    line(2, '가상 도자기 공방', 'https://smartstore.naver.com/fake-pottery/'), line(3, '가져온 상점 둘', 'https://brand.naver.com/fake-import-b')];
  const total = async () => (await db.rpc('baro_seller_list')).items.length;
  const before = await total();
  await page.getByRole('button', { name:'시트에서 가져오기' }).click();
  const paste = dialog.getByLabel('붙여넣기');
  await paste.fill([...good, line(4, '오류 상점', 'ftp://example.com')].join('\n'));
  await dialog.getByRole('button', { name:'미리보기' }).click();
  await dialog.getByText('신규 2건 · 중복 1건 · 오류 1건').waitFor();
  assert.equal(await dialog.getByRole('button', { name:'저장', exact:true }).isDisabled(), true);
  await paste.fill(good.join('\n'));
  await dialog.getByRole('button', { name:'미리보기' }).click();
  await dialog.getByText('신규 2건 · 중복 1건 · 오류 0건').waitFor();
  assert.equal(await total(), before);
  await page.screenshot({ path:path.join(shots, 'import-1280.png') });
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await dialog.getByRole('button', { name:'신규 2건 저장' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await paste.inputValue(), good.join('\n'));
  await dialog.getByRole('button', { name:'신규 2건 저장' }).click();
  await dialog.waitFor({ state:'detached' });
  await rows.first().waitFor();
  assert.equal(await total(), before + 2);
  assert.equal(await group('fresh').getAttribute('aria-pressed'), 'true');

  // Keyboard: select a row, open a stage, move between options, leave with Escape and get focus back.
  await group('active').click();
  await page.locator(`[data-seller="${ids.today}"] .ppl-pick`).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator(`[data-seller="${ids.today}"] .ppl-pick`).getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.stage), 'candidate');
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state:'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.stage), 'candidate', 'focus returns to the circle');

  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height:width > 700 ? 900 : 844 });
    await open('ops');
    await rows.first().waitFor();
    await panel.locator('h3').waitFor({ state:'attached' });
    await page.evaluate(() => document.fonts.ready);
    await server.noOverflow(page, 'list ' + width);
    assert.ok(await rows.evaluateAll(list => list.every(node => node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth + 1)), 'rows fit ' + width);
    await page.screenshot({ path:path.join(shots, `list-${width}.png`), fullPage:width < 700 });
    await page.locator(`[data-seller="${ids.today}"] .ppl-pick`).click();
    await panel.getByText('활동 이력 1').waitFor();
    await page.screenshot({ path:path.join(shots, `activity-${width}.png`) });
    await panel.getByRole('button', { name:'스토어 정보', exact:true }).click();
    await server.noOverflow(page, 'detail ' + width);
    await page.screenshot({ path:path.join(shots, `detail-${width}.png`) });
    for (const [name, key] of [['가상 문구점 활동 기록', 'record'], ['정보 수정', 'edit']]) {
      await panel.getByRole('button', { name }).click();
      assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth), `${key} fits ${width}`);
      await page.screenshot({ path:path.join(shots, `${key}-${width}.png`) });
      await dialog.getByRole('button', { name:'닫기' }).click();
    }
    const back = panel.getByRole('button', { name:'목록으로' });
    assert.equal(await back.isVisible(), width < 1280, 'narrow layouts open the detail over the list');
    // Like the parent pipeline, narrow lists show only the current stage and change it from the detail.
    assert.equal(await page.locator(`[data-seller="${ids.today}"] .ppl-stage-now`).evaluate(node => getComputedStyle(node).display !== 'none'), width < 1280);
    await panel.locator('[data-step=quote]').click();
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), 'stage fits ' + width);
    await page.screenshot({ path:path.join(shots, `stage-${width}.png`) });
    if (width === 390) {
      await dialog.locator('[name=stage][value=quote]').check();
      await dialog.getByRole('button', { name:'저장', exact:true }).click();
      await dialog.waitFor({ state:'detached' });
      await panel.locator('[data-step=quote].is-progress').waitFor();
      assert.equal(await back.isVisible(), true, 'the phone stays on the store after saving');
      assert.equal((await db.rpc('baro_seller_detail', { p_id:ids.today })).seller.stage, 'quote');
    } else await dialog.getByRole('button', { name:'닫기' }).click();
    if (width < 1280) await back.click();
    await page.getByRole('button', { name:'시트에서 가져오기' }).click();
    await dialog.getByLabel('붙여넣기').fill(good.join('\n') + '\n' + line(4, '오류 상점', 'ftp://example.com'));
    await dialog.getByRole('button', { name:'미리보기' }).click();
    await dialog.getByText('오류 1건', { exact:false }).waitFor();
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), 'import fits ' + width);
    await page.screenshot({ path:path.join(shots, `import-error-${width}.png`) });
    page.once('dialog', prompt => prompt.accept());
    await dialog.getByRole('button', { name:'닫기' }).click();
  }
  // Only the deliberate failures may reach the console.
  const unexpected = errors.filter(text => !/status of (503|400).*\/fixture-rpc/.test(text));
  assert.deepEqual(unexpected, []);
  assert.equal(errors.length, 4, 'two synthetic failures, one conflict, one duplicate');
} finally {
  await browser.close();
  server.close();
  await db.close();
}
console.log('baro seller browser checks passed: ' + shots);
