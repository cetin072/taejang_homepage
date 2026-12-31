// 쇼핑몰 가격. In-process PostgreSQL with synthetic products only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { FEE_BASE, basisOf, competitorUrlError, marginUnits } from '../app/assets/erp-shop-price-core.mjs';
import { CEO, LEAD, OPS, OTHER_LEAD, SHIPPING, STAFF, createShopDatabase, importRows, product, rival, settings, shift, today } from './helpers/erp-shop-price-db.mjs';

const db = await createShopDatabase();
let count = 0;
const check = async (name, work) => { await work(); count++; console.log('ok -', name); };
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const detail = async no => (await db.rpc('shop_price_detail', { p_product_no:no }));
const get = async no => (await detail(no)).product;
const save = async (no, extra, revision) => { const row = await get(no);
  return db.rpc('shop_price_save', { p_product_no:no, p_revision:revision ?? row.revision, p_data:settings({ ...Object.fromEntries(Object.keys(settings()).map(key => [key, row[key]])), ...extra }) }); };
const compete = async (no, extra, id = randomUUID()) => db.rpc('shop_price_save_competitor', { p_product_no:no, p_revision:(await get(no)).revision, p_id:id, p_data:extra && rival(extra) });
const apply = async (no, extra, id = randomUUID(), revision) => db.rpc('shop_price_record_applied', { p_id:id, p_product_no:no,
  p_revision:revision ?? (await get(no)).revision, p_data:{ price:9900, shipping_fee:3000, applied_on:today, reason:'가상 사유', corrects:null, ...extra } });
const dump = () => db.query(`select (select jsonb_agg(to_jsonb(p) order by product_no) from private.shop_price_products p) p,
  (select jsonb_agg(to_jsonb(c) order by id) from private.shop_price_competitors c) c, (select count(*)::int from private.shop_price_events) e`);

try {
  const base = [product('1', '가상 하나'), product('2', '가상 둘'), product('3', '가상 셋', { shipping_fee:null })];

  await check('대표와 물류팀장만 모든 RPC 허용, 나머지와 익명은 거부', async () => {
    const calls = [['shop_price_list', {}], ['shop_price_detail', { p_product_no:'1' }],
      ['shop_price_save', { p_product_no:'1', p_revision:1, p_data:settings() }],
      ['shop_price_save_competitor', { p_product_no:'1', p_revision:1, p_id:randomUUID(), p_data:rival() }],
      ['shop_price_record_applied', { p_id:randomUUID(), p_product_no:'1', p_revision:1, p_data:{ price:1, shipping_fee:0, applied_on:today, reason:'x' } }],
      ['shop_price_import', { p_rows:base }], ['shop_price_import_costs', { p_rows:[] }]];
    for (const actor of [OTHER_LEAD, LEAD, STAFF, CEO, null]) {
      assert.equal(await db.rpc('shop_price_access', {}, { actor }), false);
      for (const [name, params] of calls) await rejects(db.rpc(name, params, { actor }), 'ERP_FORBIDDEN');
    }
    for (const [name, params] of [['shop_price_access', {}], ...calls]) await rejects(db.rpc(name, params, { actor:null, role:'anon' }), 'permission denied');
    for (const actor of [OPS, SHIPPING]) {
      assert.equal(await db.rpc('shop_price_access', {}, { actor }), true);
      assert.deepEqual((await db.rpc('shop_price_list', {}, { actor })).items, []);
    }
    // 물류팀장에게 다른 화면 권한은 생기지 않는다.
    await rejects(db.rpc('erp_sales_parent_list', {}, { actor:SHIPPING }), 'ERP_FORBIDDEN');
    assert.equal((await db.as(SHIPPING, 'authenticated', "select public.erp_sales_can('read') ok"))[0].ok, false);
  });

  await check('역할 체험, 자리 해제, 비활성 계정은 다음 요청부터 거부', async () => {
    const denied = async (actor, sql, undo) => {
      await db.raw(sql);
      assert.equal(await db.rpc('shop_price_access', {}, { actor }), false);
      await rejects(db.rpc('shop_price_list', {}, { actor }), 'ERP_FORBIDDEN');
      await db.raw(undo);
      assert.equal(await db.rpc('shop_price_access', {}, { actor }), true);
    };
    for (const actor of [OPS, SHIPPING]) {
      await denied(actor, `insert into public.role_simulation_modes values('${actor}','promotion_staff',now()+interval '1 hour')`, 'delete from public.role_simulation_modes');
      await denied(actor, `update public.profiles set account_status='suspended' where id='${actor}'`, `update public.profiles set account_status='active' where id='${actor}'`);
    }
    await denied(SHIPPING, "update team_desk.seats set account=null where seat='shipping'", `update team_desk.seats set account='${SHIPPING}' where seat='shipping'`);
  });

  await check('표와 내부 함수는 직접 읽거나 쓸 수 없음', async () => {
    for (const actor of [OPS, SHIPPING]) {
      for (const table of ['products','competitors','events']) for (const sql of [`select * from private.shop_price_${table}`, `delete from private.shop_price_${table}`])
        await rejects(db.as(actor, 'authenticated', sql), 'permission denied');
      await rejects(db.as(actor, 'authenticated', "select private.shop_price_touch('1')"), 'permission denied');
    }
    const rls = await db.query("select relrowsecurity r from pg_class where relname like 'shop_price_%' and relkind='r'");
    assert.deepEqual(rls.map(row => row.r), [true, true, true]);
  });

  await check('첫 가져오기: 미리보기는 저장하지 않고, 오류가 있으면 전부 취소', async () => {
    const preview = await db.rpc('shop_price_import', { p_rows:base });
    assert.deepEqual(preview.rows.map(row => row.status), ['new','new','new']);
    assert.equal(preview.committed, false);
    assert.equal((await db.rpc('shop_price_list')).items.length, 0);
    for (const bad of [product('1', '중복'), product('4', '', {}), product('4', '가격 없음', { price:null }), product('4', '실수', { price:10.5 }),
      product('4', '음수', { shipping_fee:-1 }), product('a', '번호'), product('4', '옵션', { has_options:'N' }), product('4', '초과', { price:100000001 })]) {
      const rows = [...base, bad];
      const failed = await db.rpc('shop_price_import', { p_rows:rows });
      assert.deepEqual(failed.rows.map(row => row.status), ['new','new','new','error'], bad.name);
      await rejects(db.rpc('shop_price_import', { p_rows:rows, p_token:failed.token }), 'ERP_SHOP_IMPORT_INVALID');
    }
    await rejects(db.rpc('shop_price_import', { p_rows:base, p_token:'wrong' }), 'ERP_SHOP_PREVIEW_STALE');
    assert.equal((await db.rpc('shop_price_list')).items.length, 0);
    assert.equal((await importRows(db, 'shop_price_import', base, { actor:SHIPPING })).committed, true);
    const items = (await db.rpc('shop_price_list')).items;
    assert.deepEqual(items.map(row => row.product_no).sort(), ['1','2','3']);
    assert.equal(items.find(row => row.product_no === '3').shipping_fee, null);
    assert.equal(items[0].fee_rate, 5728);
  });

  await check('매입가 저장과 검증, 공란과 이력', async () => {
    const row = await save('1', { cost:5000, cost_source:'가상 영수증', cost_on:today, memo:'가상 메모', extra_cost:100 });
    assert.equal(row.cost, 5000);
    const [event] = (await detail('1')).events;
    assert.deepEqual([event.kind, event.before, event.after], ['edit', { cost:null, cost_source:'', cost_on:null, memo:'', extra_cost:0 },
      { cost:5000, cost_source:'가상 영수증', cost_on:today, memo:'가상 메모', extra_cost:100 }]);
    assert.equal((await save('1', {})).revision, row.revision, 'unchanged save adds nothing');
    for (const extra of [{ cost_source:'' }, { cost_on:null }, { cost:null }]) await rejects(save('1', extra), 'ERP_SHOP_COST_BASIS');
    for (const extra of [{ cost:0 }, { cost:-1 }, { cost:1.5 }, { cost_on:shift(1) }, { cost_on:'2026-02-30' }, { extra_cost:null }, { fee_rate:50001 }, { memo:'가'.repeat(4001) }])
      await rejects(save('1', extra), 'ERP_INVALID_INPUT');
    assert.deepEqual(await get('1'), row);
  });

  const rivalId = randomUUID();
  await check('경쟁사 주소는 서버도 거부하고 화면과 같은 규칙', async () => {
    const urls = ['https://smartstore.naver.com/virtual/products/1', 'http://M.SmartStore.naver.com/Vir-tual_1/products/12?NaPm=a%7Cb#x', 'https://smartstore.naver.com/a/products/1/',
      '', 'smartstore.naver.com/a/products/1', 'https://brand.naver.com/a/products/1', 'https://www.coupang.com/vp/products/1', 'https://smartstore.naver.com/a',
      'https://smartstore.naver.com/main/products/1', 'https://smartstore.naver.com/inflow/products/1', 'https://smartstore.naver.com.evil.kr/a/products/1',
      'https://smartstore.naver.com@evil.kr/a/products/1', 'https://smartstore.naver.com/%6borea_o_s/products/1', 'https://smartstore.naver.com/a/products/1?q="<x>',
      'https://smartstore.naver.com/a/products/1\\x', 'https://smartstore.naver.com/a/products/1 x', 'https://smartstore.naver.com/korea_o_s/products/1',
      'https://m.smartstore.naver.com/KOREA_O_S/products/1', 'https://smartstore.naver.com/a/products/1?' + 'x'.repeat(2000)];
    for (const url of urls) {
      const [{ e }] = await db.query('select private.shop_price_url_error($1) e', [url]);
      assert.equal(e, competitorUrlError(url), url);
      if (e) await rejects(compete('1', { url }), e);
    }
    for (const extra of [{ price:null }, { price:0 }, { shipping_fee:null }, { store_name:' ' }, { same_pack:null }, { checked_at:null }, { checked_at:'어제' },
      { checked_at:new Date(Date.now() + 3600000).toISOString() }]) await rejects(compete('1', extra), 'ERP_INVALID_INPUT');
    const row = await compete('1', {}, rivalId);
    assert.equal(row.competitors.length, 1);
    await rejects(db.rpc('shop_price_save_competitor', { p_product_no:'2', p_revision:(await get('2')).revision, p_id:rivalId, p_data:rival() }), 'ERP_INVALID_INPUT');
    const extraId = randomUUID();
    await compete('1', { price:8000, same_pack:false }, extraId);
    assert.equal((await compete('1', null, extraId)).competitors.length, 1);
    assert.equal((await detail('1')).events[0].after, null, '지운 값도 이력에 남는다');
  });

  await check('동시 수정: 먼저 본 값이 바뀌면 모든 저장이 멈춤', async () => {
    const { revision } = await get('1');
    const results = await Promise.allSettled([save('1', { memo:'먼저' }, revision), save('1', { memo:'나중' }, revision),
      db.rpc('shop_price_save_competitor', { p_product_no:'1', p_revision:revision, p_id:rivalId, p_data:rival({ memo:'나중' }) }), apply('1', {}, randomUUID(), revision)]);
    const failed = results.filter(result => result.status === 'rejected');
    assert.equal(failed.length, 3, '하나만 저장된다');
    for (const result of failed) assert.match(result.reason.message, /ERP_REVISION_CONFLICT/);
    assert.equal((await get('1')).revision, revision + 1);
    await save('1', { memo:'먼저' });
  });

  await check('네이버 반영 기록: 이전/이후·매입가·기준 경쟁사·마진을 서버가 남기고 현재가 갱신', async () => {
    const id = randomUUID(), before = await get('1');
    const row = await apply('1', { price:9450 }, id, before.revision);
    assert.deepEqual([row.price, row.shipping_fee, row.revision], [9450, 3000, before.revision + 1]);
    // 응답을 못 받아 다시 보내도 한 번만 남고, 다른 내용이면 거부한다.
    assert.deepEqual(await apply('1', { price:9450 }, id, before.revision), row);
    await rejects(apply('1', { price:9440 }, id), 'ERP_REQUEST_REUSE');
    const [event] = (await detail('1')).events;
    assert.deepEqual([event.kind, event.before, event.after], ['applied', { price:10000, shipping_fee:3000 }, { price:9450, shipping_fee:3000 }]);
    assert.equal(event.detail.margin, marginUnits(9450, before) / FEE_BASE);
    assert.deepEqual([event.detail.cost, event.detail.basis.id, event.detail.basis.price], [5000, rivalId, 9500]);
    for (const extra of [{ price:0 }, { shipping_fee:null }, { applied_on:shift(1) }, { reason:' ' }, { applied_on:null }]) await rejects(apply('1', extra), 'ERP_INVALID_INPUT');
    // 정정은 마지막 기록에만, 새 이력으로 남는다.
    await apply('1', { price:9460, corrects:id, reason:'오타' });
    const { events, product:now } = await detail('1');
    assert.equal(now.price, 9460);
    assert.deepEqual(events.filter(e => e.kind === 'applied').map(e => [e.before.price, e.after.price, e.detail.corrects]), [[9450, 9460, id], [10000, 9450, null]]);
    await rejects(apply('1', { corrects:id }), 'ERP_SHOP_CORRECT_LATEST');
    const unknown = await apply('2', {});
    assert.equal(unknown.price, 9900);
    assert.deepEqual([(await detail('2')).events[0].detail.margin, (await detail('2')).events[0].detail.basis], [null, null]);
  });

  await check('이력은 소유자 권한으로도 수정·삭제·비우기 불가', async () => {
    for (const sql of ["update private.shop_price_events set reason='x'", 'delete from private.shop_price_events', 'truncate private.shop_price_events'])
      await rejects(db.raw(sql), 'ERP_HISTORY_IMMUTABLE');
  });

  await check('재가져오기: 매입가·경쟁가·메모 보존, 없는 상품은 표시만', async () => {
    const before = await get('1');
    const rows = [product('1', '가상 하나 새이름', { price:10000 }), product('2', '가상 둘', { price:9900 }), product('5', '가상 다섯')];
    const preview = await db.rpc('shop_price_import', { p_rows:rows });
    assert.deepEqual(preview.rows.map(row => row.status), ['changed','same','new']);
    assert.equal(preview.missing, 1);
    assert.deepEqual(preview.rows[0].before, { name:'가상 하나', price:9460 });
    assert.deepEqual(preview.rows[0].applied, { on:today, price:9460, shipping_fee:3000 }, '반영 기록과 다른 파일을 알린다');
    // 미리보기와 저장 사이에 자료가 바뀌면 전부 멈춘다.
    await apply('1', { price:9470 });
    const state = await dump();
    await rejects(db.rpc('shop_price_import', { p_rows:rows, p_token:preview.token }), 'ERP_SHOP_PREVIEW_STALE');
    assert.deepEqual(await dump(), state);
    await importRows(db, 'shop_price_import', rows);
    const after = await get('1');
    for (const key of ['cost','cost_source','cost_on','extra_cost','fee_rate','shipping_check','search_query','memo','competitors']) assert.deepEqual(after[key], before[key], key);
    assert.deepEqual([after.name, after.price], ['가상 하나 새이름', 10000]);
    assert.deepEqual((await detail('1')).events[0].before, { name:'가상 하나', price:9470 });
    const list = Object.fromEntries((await db.rpc('shop_price_list')).items.map(row => [row.product_no, row.in_list]));
    assert.deepEqual(list, { 1:true, 2:true, 3:false, 5:true });
    await importRows(db, 'shop_price_import', [...rows, base[2]]);
    assert.equal((await get('3')).in_list, true);
  });

  await check('매입가 일괄 입력: 전후 표시, 중복·없는 상품 거부, 전부 또는 전무', async () => {
    const cost = (product_no, value, extra) => ({ product_no, cost:value, cost_source:'가상 단가표', cost_on:today, ...extra });
    const rows = [cost('1', 5200), cost('2', 4000)];
    const preview = await db.rpc('shop_price_import_costs', { p_rows:rows });
    assert.deepEqual(preview.rows.map(row => [row.status, row.before.cost]), [['changed', 5000], ['new', null]]);
    const state = await dump();
    for (const [bad, code] of [[cost('999', 1), 'ERP_SHOP_UNKNOWN_PRODUCT'], [cost('1', 1), 'ERP_SHOP_DUPLICATE_ROW'], [cost('3', null), 'ERP_INVALID_INPUT'],
      [cost('3', 1, { cost_source:'' }), 'ERP_INVALID_INPUT'], [cost('3', 1, { cost_on:shift(1) }), 'ERP_INVALID_INPUT']]) {
      const failed = await db.rpc('shop_price_import_costs', { p_rows:[...rows, bad] });
      assert.equal(failed.rows[2].error, code);
      await rejects(db.rpc('shop_price_import_costs', { p_rows:[...rows, bad], p_token:failed.token }), 'ERP_SHOP_IMPORT_INVALID');
    }
    assert.deepEqual(await dump(), state);
    await save('2', { cost:4100, cost_source:'다른 화면', cost_on:today });
    await rejects(db.rpc('shop_price_import_costs', { p_rows:rows, p_token:preview.token }), 'ERP_SHOP_PREVIEW_STALE');
    assert.equal((await get('1')).cost, 5000);
    await importRows(db, 'shop_price_import_costs', rows, { actor:SHIPPING });
    assert.deepEqual([(await get('1')).cost, (await get('2')).cost, (await get('1')).memo], [5200, 4000, '먼저']);
    const [event] = (await detail('2')).events;
    assert.deepEqual([event.reason, event.before, event.recorded_by], ['매입가 일괄 입력', { cost:4100, cost_source:'다른 화면' }, '가상 물류팀장']);
    assert.deepEqual((await db.rpc('shop_price_import_costs', { p_rows:rows })).rows.map(row => row.status), ['same','same']);
  });

  await check('화면과 서버의 마진·기준 경쟁사 계산이 같음', async () => {
    let seed = 7;
    const random = max => { seed = (seed * 48271) % 2147483647; return seed % max; };
    const cases = Array.from({ length:400 }, () => [1 + random(99999), 1 + random(90000), random(3) * 500, [5728, 0, 3333, 50000][random(4)]]);
    cases.push([39650, 36800, 0, 5728], [100000000, 1, 0, 1], [1, 100000000, 100000000, 50000], [10000, 10000, 0, 0]);
    const rows = await db.query(`select private.shop_price_margin((c->>0)::int,(c->>1)::int,(c->>2)::int,(c->>3)::int) * 100000 m
      from jsonb_array_elements($1::jsonb) with ordinality x(c,n) order by n`, [JSON.stringify(cases)]);
    rows.forEach((row, i) => { const [price, cost, extra_cost, fee_rate] = cases[i];
      assert.equal(Number(row.m), marginUnits(price, { cost, extra_cost, fee_rate }), String(cases[i])); });
    for (let round = 0; round < 40; round++) {
      await db.raw("delete from private.shop_price_competitors where product_no='5'");
      const base = Date.parse('2026-06-15T14:59:59Z');
      const list = Array.from({ length:6 }, () => rival({ id:randomUUID(), price:9000 + random(4) * 500, shipping_fee:random(3) * 500, same_pack:random(4) > 0,
        checked_at:new Date(base - random(16) * 86400000 + random(2) * 1000).toISOString() }));
      await db.query(`insert into private.shop_price_competitors select r.id,'5',r.store_name,r.url,r.price,r.shipping_fee,r.same_pack,r.checked_at,''
        from jsonb_populate_recordset(null::private.shop_price_competitors,$1::jsonb) r`, [JSON.stringify(list)]);
      const [{ b }] = await db.query("select private.shop_price_basis('5','2026-06-16') b");
      assert.equal(b?.id, basisOf(list, '2026-06-16')?.id, 'round ' + round);
    }
  });
  console.log(`shop price isolated: ${count} checks passed`);
} finally { await db.close(); }
