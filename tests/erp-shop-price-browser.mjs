// Real Chromium against the app shell and isolated PGlite. Synthetic products only.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { LEAD, OPS, OTHER_LEAD, SHIPPING, createShopDatabase, csv, importRows, product, rival, settings, shift, today } from './helpers/erp-shop-price-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createShopDatabase();
const shots = path.resolve(process.env.SHP_SHOTS || 'admin-ui-qa-artifacts/erp-shop-price');
await mkdir(shots, { recursive:true });

const products = [
  product('101', '가상 손실 세제 (1L x 2개) 주방용', { price:25000, list_price:27000 }),
  product('102', '가상 인하 커피 40mL × 12팩', { price:12000 }),
  product('103', '가상 유지 치약 200g'), product('104', '가상 매입가 없는 비누 3개입', { shipping_type:'수량별' }),
  product('105', '가상 옵션 장갑', { has_options:true }), product('106', '가상 라면 40개입', { brand:'다른브랜드', shipping_type:'조건부 무료' }),
  product('107', '가상 품절 물티슈', { sale_status:'품절' })];
await importRows(db, 'shop_price_import', products);
await importRows(db, 'shop_price_import_costs', [['101',25800],['102',8000],['103',6000],['106',9000]].map(([product_no, cost]) =>
  ({ product_no, cost, cost_source:'가상 단가표', cost_on:shift(-3) })));
const compete = async (no, extra) => { const { product:row } = await db.rpc('shop_price_detail', { p_product_no:no });
  return db.rpc('shop_price_save_competitor', { p_product_no:no, p_revision:row.revision, p_id:randomUUID(), p_data:rival(extra) }); };
await compete('101', { store_name:'가상 가게 가', price:31000 });
await compete('102', { store_name:'가상 가게 나', price:11000 });
await compete('102', { store_name:'가상 가게 다', price:10000, same_pack:false });
await compete('103', { store_name:'가상 가게 라', price:12500, checked_at:new Date(Date.now() - 20 * 86400000).toISOString() });
{ const { product:row } = await db.rpc('shop_price_detail', { p_product_no:'106' });
  await db.rpc('shop_price_save', { p_product_no:'106', p_revision:row.revision, p_data:settings({ cost:9000, cost_source:'가상 단가표', cost_on:shift(-3), shipping_check:true }) }); }

// The shared fixture knows only the parent CRM; point its shell at the price RPCs and the synthetic lead accounts.
const patch = `<script>{const base=TaejangApp.rpc,ctx=TaejangApp.getContext;
const lead=()=>['shipping','other'].includes(fixtureActor);
TaejangApp.rpc=async(name,params={})=>{if(!name.startsWith('shop_price_'))return base(name,params);
  const fail=window.fixtureFailNext;window.fixtureFailNext=false;
  const r=await fetch('/fixture-rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,params:{...params,as:fixtureActor},actor:fixtureActor,fail})});
  const d=await r.json();if(!r.ok)throw new Error(d.message);return d;};
for(const key of ['getRoute','getActualRoute']){const f=TaejangApp[key];TaejangApp[key]=()=>lead()?'department_lead':f();}
TaejangApp.getContext=()=>({...ctx(),can_manage_shop_prices:window.shopAccess});}
</script><script>{const send=document.dispatchEvent.bind(document);let held=true;
document.dispatchEvent=event=>{if(!held||event.type!=='taejang-app-ready')return send(event);
  TaejangApp.rpc('shop_price_access').then(ok=>{window.shopAccess=ok;held=false;send(new CustomEvent('taejang-app-ready',{detail:{route:TaejangApp.getRoute(),label:'격리 검수'}}));});return true;};}</script>`;
const ACTORS = { ops:OPS, shipping:SHIPPING, other:OTHER_LEAD, lead:LEAD };
const server = await startParentServer({ ...db, rpc:(name, { as, ...params }, options) => db.rpc(name, params, as ? { actor:ACTORS[as] } : options) }, { scripts:patch });
const browser = await chromium.launch({ executablePath:server.executablePath });
const latest = async no => db.rpc('shop_price_detail', { p_product_no:no });
try {
  const page = await browser.newPage({ viewport:{ width:1280, height:900 }, locale:'ko-KR', timezoneId:'Asia/Seoul' });
  const errors = [];
  let expected = false;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !expected && !/favicon/.test(message.text() + message.location().url)) errors.push(message.text() + ' ' + message.location().url); });
  const open = async (actor = 'ops') => { await page.goto(`${server.base}?view=shop.prices&actor=${actor}`); };
  const names = () => page.locator('.ppl-item').evaluateAll(rows => rows.map(row => row.dataset.product));
  const group = key => page.locator(`[data-group=${key}]`);
  const row = no => page.locator(`[data-product="${no}"].ppl-item`);
  const panel = page.locator('.ppl-panel');
  const dialog = page.locator('dialog.ppl-dialog');
  const toast = text => page.locator('.ppl-toast').filter({ hasText:text }).waitFor();
  const shot = name => page.screenshot({ path:path.join(shots, name + '.png') });

  await open();
  await row('101').waitFor();
  assert.match(await page.locator('#app-nav').innerText(), /쇼핑몰 가격/);
  assert.match(await page.locator('.ppl-head').innerText(), /판단과 기록만 합니다/);
  assert.deepEqual(await Promise.all(['all','losing','lower','noCost','needsCheck'].map(key => group(key).locator('b').innerText())), ['7','1','1','1','3']);
  assert.equal((await names())[0], '101', '손실 상품이 맨 위');
  await panel.getByText('29,670원 · 배송 3,000').first().waitFor();
  assert.match(await panel.innerText(), /매입가의 1\.15배/);
  await shot('list-detail-1280');

  // 요약과 필터
  for (const [key, expectedRows] of [['losing',['101']], ['lower',['102']], ['noCost',['104']], ['needsCheck',['103','104','106']]]) {
    await group(key).click();
    assert.deepEqual((await names()).sort(), expectedRows, key);
    assert.equal(await group(key).getAttribute('aria-pressed'), 'true');
  }
  await page.getByRole('button', { name:'초기화' }).click();
  await page.locator('[name=search]').fill('커피');
  assert.deepEqual(await names(), ['102']);
  await page.locator('[name=search]').fill('104');
  assert.deepEqual(await names(), ['104']);
  await page.locator('[name=search]').fill('');
  await page.getByRole('button', { name:'세부 필터' }).click();
  for (const [name, value, expectedRows] of [['brand','다른브랜드',['106']], ['status','품절',['107']], ['verdict','hold',['104','105','106','107']]]) {
    await page.locator(`.ppl-filters [name=${name}]`).selectOption(value);
    assert.deepEqual((await names()).sort(), expectedRows, name);
    await page.locator(`.ppl-filters [name=${name}]`).selectOption('');
  }
  await page.getByRole('button', { name:'초기화' }).click();

  // 링크: 자사 상품 주소와 용량을 뺀 검색어
  const links = await row('102').locator('a').evaluateAll(list => list.map(a => [decodeURIComponent(a.href), a.target, a.rel]));
  assert.deepEqual(links, [['https://smartstore.naver.com/korea_o_s/products/102','_blank','noopener noreferrer'],
    ['https://search.shopping.naver.com/search/all?query=가상브랜드 가상 인하 커피','_blank','noopener noreferrer']]);

  // 매입가 수정: 실패해도 입력 유지, 키보드만으로 저장
  await row('104').locator('.ppl-pick').focus();
  await page.keyboard.press('Enter');
  await panel.getByRole('button', { name:'매입가·설정 수정' }).focus();
  await page.keyboard.press('Enter');
  await dialog.getByLabel('매입가 (판매 1단위, 원)').fill('7000');
  await dialog.getByLabel('매입가 출처').fill('가상 영수증');
  assert.equal(await dialog.getByLabel('매입가 확인일').inputValue(), today);
  expected = true;
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await page.keyboard.press('Enter');
  await dialog.getByRole('alert').filter({ hasText:'입력은 그대로' }).waitFor();
  assert.equal(await dialog.getByLabel('매입가 (판매 1단위, 원)').inputValue(), '7000');
  assert.equal(await page.evaluate(() => window.TaejangShopPrice.hasUnsavedChanges()), true);
  page.once('dialog', prompt => prompt.dismiss());
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 1, '저장하지 않은 입력은 확인 뒤에만 닫힌다');
  expected = false;
  await dialog.getByLabel('매입가 출처').press('Enter');
  await toast('저장했습니다');
  assert.equal((await latest('104')).product.cost, 7000);
  assert.equal(await group('noCost').locator('b').innerText(), '0');

  // 경쟁가 추가: 다른 쇼핑몰과 우리 스토어는 화면에서 먼저 막는다
  await panel.locator('[data-tab=competitors]').click();
  await panel.getByRole('button', { name:'+ 경쟁가 추가' }).click();
  await dialog.getByLabel('스토어명').fill('가상 가게 마');
  const url = dialog.getByLabel('상품 주소');
  for (const [value, pattern] of [['https://www.coupang.com/vp/products/1', /스마트스토어 상품 주소만/], ['https://smartstore.naver.com/korea_o_s/products/1', /우리 스토어/]]) {
    await url.fill(value);
    assert.match(await url.evaluate(node => node.validationMessage), pattern);
  }
  await url.fill('https://smartstore.naver.com/virtual-shop/products/5');
  await dialog.getByLabel('표시가 (할인 후, 원)').fill('9900');
  await dialog.getByLabel('배송비 (무료면 0, 원)').fill('3000');
  await dialog.locator('[name=same_pack][value=yes]').check();
  await shot('competitor-1280');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await toast('경쟁가를 저장했습니다');
  await panel.locator('[data-tab=competitors]').click();
  assert.match(await panel.innerText(), /가상 가게 마[\s\S]*기준/);
  assert.match(await panel.innerText(), /9,850원 · 배송 3,000/);

  // 다른 화면에서 먼저 바뀌면 멈추고 닫을 때 새로 조회한다
  await panel.getByRole('button', { name:'네이버에 반영함' }).click();
  assert.equal(await dialog.getByLabel('저장한 표시가 (할인 후, 원)').inputValue(), '9850');
  const { product:stale } = await latest('104');
  await db.rpc('shop_price_save', { p_product_no:'104', p_revision:stale.revision, p_data:settings({ cost:7100, cost_source:'다른 화면', cost_on:today }) });
  expected = true;
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.getByRole('alert').filter({ hasText:'다른 화면에서 변경' }).waitFor();
  expected = false;
  await dialog.getByRole('button', { name:'닫기' }).click();
  await panel.locator('dd').filter({ hasText:'7,100원' }).waitFor({ state:'attached' });

  // 반영 기록과 정정
  await panel.getByRole('button', { name:'네이버에 반영함' }).click();
  await dialog.getByLabel('저장한 표시가 (할인 후, 원)').fill('6000');
  assert.match(await dialog.innerText(), /남지 않는 가격/);
  await dialog.getByLabel('저장한 표시가 (할인 후, 원)').fill('9850');
  await shot('applied-1280');
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await toast('반영 기록을 남겼습니다');
  assert.match(await panel.innerText(), /10,000원 · 배송 3,000 → 9,850원 · 배송 3,000/);
  assert.equal(await page.locator('[data-tab=history]').getAttribute('aria-pressed'), 'true');
  await panel.getByRole('button', { name:'이 기록 정정' }).click();
  await dialog.getByLabel('저장한 표시가 (할인 후, 원)').fill('9840');
  await dialog.getByLabel('정정 사유').fill('숫자 오타');
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await panel.getByText('반영 기록 정정').waitFor();
  assert.equal((await latest('104')).product.price, 9840);
  await shot('history-1280');

  // 상품목록 가져오기: 오류가 있으면 저장 버튼이 나오지 않는다
  const file = rows => ({ name:'products.csv', mimeType:'text/csv', buffer:Buffer.from(csv(rows)) });
  const next = [...products.slice(0, 6).map(item => item.product_no === '102' ? { ...item, price:11800 } : item), product('108', '가상 새 상품')];
  await page.getByRole('button', { name:'상품목록 가져오기' }).click();
  await dialog.locator('input[type=file]').setInputFiles(file([...next, { ...product('109', '가상 오류'), list_price:'문의' }]));
  await dialog.getByRole('button', { name:'미리보기' }).click();
  await dialog.getByText('총 8건').waitFor();
  assert.match(await dialog.innerText(), /동일 4 · 신규 1 · 변경 2 · 오류 1 · 이번 목록에 없음 1/);
  assert.equal(await dialog.getByRole('button', { name:/모두 저장/ }).count(), 0);
  await dialog.locator('input[type=file]').setInputFiles(file(next));
  assert.equal(await dialog.locator('.shp-preview').count(), 0, '파일을 바꾸면 미리보기를 버린다');
  await dialog.getByRole('button', { name:'미리보기' }).click();
  await dialog.getByRole('button', { name:'7건 모두 저장' }).waitFor();
  assert.match(await dialog.innerText(), /표시가 12,000원 → 11,800원/);
  assert.match(await dialog.innerText(), /반영했다고 적은 9,840원/);
  await shot('import-1280');
  await dialog.getByRole('button', { name:'7건 모두 저장' }).click();
  await toast('저장했습니다');
  assert.deepEqual([(await latest('102')).product.cost, (await latest('102')).product.competitors.length, (await latest('107')).product.in_list], [8000, 2, false]);
  assert.match(await row('107').innerText(), /이번 목록에 없음/);

  // 매입가 붙여넣기: 전후 값 확인
  await page.getByRole('button', { name:'매입가 붙여넣기' }).click();
  await dialog.locator('textarea').fill(`상품번호\t매입가\t출처\t확인일\n102\t8,100\t가상 새 단가표\t${today}\n108\t5000\t가상 새 단가표\t${today}\n`);
  await dialog.getByRole('button', { name:'미리보기' }).click();
  await dialog.getByRole('button', { name:'2건 모두 저장' }).waitFor();
  assert.match(await dialog.innerText(), /매입가 8,000원 → 8,100원/);
  await shot('costs-1280');
  await dialog.getByRole('button', { name:'2건 모두 저장' }).click();
  await toast('저장했습니다');
  assert.equal((await latest('108')).product.cost, 5000);

  // 모든 폭에서 가로 넘침이 없고, 좁은 화면은 목록과 상세를 오간다
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height:width < 700 ? 844 : 900 });
    await open();
    await row('101').waitFor();
    await server.noOverflow(page, 'list ' + width);
    if (width < 1280) await shot('list-' + width);
    const clipped = await page.locator('.shp .ppl-item .shp-cell b, .shp .ppl-group').evaluateAll(list => list.filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent));
    assert.deepEqual(clipped, [], 'no clipped amounts at ' + width);
    if (width < 700) {
      const small = await page.locator('.shp .ppl-item a, .shp .ppl-pick').evaluateAll(list => list.filter(node => node.getBoundingClientRect().height < 43.5).length);
      assert.equal(small, 0, 'touch targets at ' + width);
    }
    await row('102').locator('.ppl-pick').click();
    await panel.getByRole('button', { name:'네이버에 반영함' }).waitFor();
    await server.noOverflow(page, 'detail ' + width);
    if (width < 1280) await shot('detail-' + width);
    for (const name of ['네이버에 반영함', '매입가·설정 수정']) {
      await panel.getByRole('button', { name }).click();
      await server.noOverflow(page, name + ' ' + width);
      assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), name + ' fits ' + width);
      if (width === 390) await shot(name === '네이버에 반영함' ? 'applied-390' : 'edit-390');
      await dialog.getByRole('button', { name:'닫기' }).click();
    }
    const back = panel.getByRole('button', { name:'목록으로' });
    assert.equal(await back.isVisible(), width < 900, 'one pane at a time on narrow screens ' + width);
    if (width < 900) {
      await back.click();
      assert.equal(await page.evaluate(() => document.activeElement.closest('[data-product]')?.dataset.product), '102');
    }
    await page.getByRole('button', { name:'상품목록 가져오기' }).click();
    await dialog.locator('input[type=file]').setInputFiles(file([...next, product('110', '가상 추가 상품')]));
    await dialog.getByRole('button', { name:'미리보기' }).click();
    await dialog.getByRole('button', { name:'8건 모두 저장' }).waitFor();
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'import fits ' + width);
    if (width === 390) await shot('import-390');
    page.once('dialog', prompt => prompt.accept());
    await dialog.getByRole('button', { name:'닫기' }).click();
  }

  // 물류팀장은 열리고, 같은 역할 코드를 쓰는 다른 팀장과 운영팀장은 메뉴도 주소도 막힌다
  await open('shipping');
  await row('101').waitFor();
  assert.match(await page.locator('#app-nav').innerText(), /쇼핑몰 가격/);
  assert.doesNotMatch(await page.locator('#app-nav').innerText(), /모회사 유치 현황/);
  for (const actor of ['other', 'lead']) {
    await open(actor);
    await page.getByText(/접근할 권한이 없습니다|찾을 수 없는 업무/).waitFor();
    assert.doesNotMatch(await page.locator('#app-nav').innerText(), /쇼핑몰 가격/);
    assert.equal(await page.locator('.shp').count(), 0);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.fixtureErrors), []);
  console.log('shop price browser: passed · ' + shots);
} finally { await browser.close(); server.close(); await db.close(); }
