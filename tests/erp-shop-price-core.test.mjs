import test from 'node:test';
import assert from 'node:assert/strict';
import { FEE_BASE, competitorUrlError, judge, marginText, marginUnits, readCosts, readProducts, readWon, searchQuery } from '../app/assets/erp-shop-price-core.mjs';
import { csv, product } from './helpers/erp-shop-price-db.mjs';

const today = '2026-12-24';
const rival = extra => ({ id:'a', store_name:'가상', price:10000, shipping_fee:3000, same_pack:true, checked_at:'2026-12-24T01:00:00Z', ...extra });
const item = extra => ({ ...product('1', '가상 상품'), cost:5000, extra_cost:0, fee_rate:5728, shipping_check:false, competitors:[rival()], ...extra });
const verdict = extra => { const { verdict:v, target } = judge(item(extra), today); return [v, target && [target.price, target.shipping_fee]]; };

test('손계산 예: 마진 579원, 복구가 29,670원', () => {
  const units = marginUnits(39650, { cost:36800, extra_cost:0, fee_rate:5728 });
  assert.equal(units / FEE_BASE, 578.848);
  assert.equal(marginText(units), '579원');
  assert.deepEqual(verdict({ price:25000, cost:25800 }), ['loss', [29670, 3000]]);
});

test('1순위 보류: 판매 중지, 옵션, 배송 규칙, 매입가 없음', () => {
  for (const [extra, reason] of [[{ sale_status:'품절' }, /판매 상태/], [{ has_options:true }, /옵션/], [{ shipping_check:true }, /배송 규칙/], [{ cost:null }, /매입가가 없/]]) {
    const result = judge(item(extra), today);
    assert.equal(result.verdict, 'hold');
    assert.match(result.reason, reason);
    assert.equal(result.target, null);
  }
  // 보류여도 팔고 있는 손실 상품은 요약에서 빠지지 않는다.
  assert.equal(judge(item({ shipping_check:true, cost:20000 }), today).losing, true);
  assert.equal(judge(item({ sale_status:'품절', cost:20000 }), today).losing, false);
  assert.equal(judge(item({ has_options:true, cost:20000 }), today).margin, null);
});

test('2순위 손실: 마진 0은 손실, 1원 미만 흑자는 손실이 아니다', () => {
  // 수수료 0%면 표시가 = 매입가일 때 정확히 0이다.
  assert.equal(verdict({ price:10000, cost:10000, fee_rate:0 })[0], 'loss');
  assert.equal(verdict({ price:10000, cost:9999, fee_rate:0 })[0], 'keep');
  const tiny = judge(item({ price:10001, cost:9428, fee_rate:5728, competitors:[] }), today);
  assert.ok(tiny.margin > 0 && tiny.margin < FEE_BASE);
  assert.equal(marginText(tiny.margin), '1원 미만');
  assert.equal(tiny.verdict, 'keep');
  assert.equal(marginText(-tiny.margin), '-1원 미만');
  // 10원 단위로 딱 떨어지면 올리지 않는다.
  assert.deepEqual(verdict({ price:1000, cost:2000 }), ['loss', [2300, 3000]]);
  assert.deepEqual(verdict({ price:1000, cost:2001 }), ['loss', [2310, 3000]]);
  // 배송비 수입으로 손실을 메우지 않는다.
  assert.equal(verdict({ price:5000, cost:5000, shipping_fee:50000 })[0], 'loss');
  assert.equal(verdict({ price:5000, cost:5000, extra_cost:9000 })[0], 'hold');
  assert.deepEqual(verdict({ price:1000, cost:2000, shipping_fee:null }), ['loss', [2300, null]]);
});

test('3순위 재조사: 후보 없음, 구성 미확인, 한국 날짜 14일 경계', () => {
  assert.equal(judge(item({ competitors:[] }), today).needsCheck, true);
  assert.equal(judge(item({ competitors:[rival({ same_pack:false })] }), today).basis, null);
  // 13일째 자정 직후(KST)는 유효, 14일째 자정 직전은 만료다.
  const at = checked_at => judge(item({ competitors:[rival({ checked_at })] }), today);
  assert.equal(at('2026-12-10T15:00:00Z').needsCheck, false);
  const stale = at('2026-12-10T14:59:59Z');
  assert.equal(stale.needsCheck, true);
  assert.equal(stale.verdict, 'keep');
  assert.match(stale.reason, /14일/);
});

test('4순위 기준 경쟁사: 총액이 낮은 곳, 같으면 표시가가 낮은 곳', () => {
  const pick = list => judge(item({ competitors:list }), today).basis.id;
  assert.equal(pick([rival({ id:'a', price:9000, shipping_fee:4000 }), rival({ id:'b', price:12000, shipping_fee:0 })]), 'b');
  assert.equal(pick([rival({ id:'a', price:12000, shipping_fee:0 }), rival({ id:'b', price:9000, shipping_fee:3000 })]), 'b');
  assert.equal(pick([rival({ id:'a', price:1000, checked_at:'2026-01-01T00:00:00Z' }), rival({ id:'b' })]), 'b');
});

test('5순위 이미 더 저렴하면 유지, 올리지 않는다', () => {
  assert.deepEqual(verdict({ price:9999, shipping_fee:3000 }), ['keep', null]);
  assert.deepEqual(verdict({ price:6000, shipping_fee:0 }), ['keep', null]);
  // 표시가만 싸고 총액이 같으면 더 저렴한 것이 아니다.
  assert.deepEqual(verdict({ price:9500, shipping_fee:3500 }), ['lower', [9500, 3000]]);
});

test('6순위 인하: 50원 낮추고 10원 단위로 내림, 현재가를 넘지 않는다', () => {
  assert.deepEqual(verdict({}), ['lower', [9950, 3000]]);
  assert.deepEqual(verdict({ price:12000, competitors:[rival({ price:9999 })] }), ['lower', [9940, 3000]]);
  // 정확히 50원 차이로 표시가와 총액이 모두 싸면 유지한다.
  assert.deepEqual(verdict({ price:9950 }), ['keep', null]);
  // 총액이 지금과 같은 안은 허용한다.
  assert.deepEqual(verdict({ price:12000, shipping_fee:0, competitors:[rival({ price:9050, shipping_fee:3000 })] }), ['lower', [9000, 3000]]);
  // 낮추면 마진이 0 이하면 유지한다.
  assert.deepEqual(verdict({ cost:9950, fee_rate:0, price:10100 }), ['keep', null]);
  assert.deepEqual(verdict({ cost:9949, fee_rate:0, price:10100 }), ['lower', [9950, 3000]]);
});

test('7순위 총액이 늘면 지금 배송비를 유지한 안만 본다', () => {
  assert.deepEqual(verdict({ price:10000, shipping_fee:0, competitors:[rival({ price:9900, shipping_fee:3000 })] }), ['lower', [9850, 0]]);
  assert.deepEqual(verdict({ price:10000, shipping_fee:0, cost:9850, fee_rate:0, competitors:[rival({ price:9900 })] }), ['keep', null]);
  assert.equal(judge(item({ shipping_fee:null }), today).verdict, 'hold');
  assert.deepEqual(verdict({ shipping_fee:0, price:10050, competitors:[rival({ shipping_fee:0 })] }), ['lower', [9950, 0]]);
});

test('권장안은 언제나 흑자이고 현재 총액·표시가를 넘지 않는다', () => {
  let lowered = 0;
  for (const price of [9000, 9950, 10000, 10005, 12340]) for (const fee of [0, 2500, 3000, 4000])
    for (const cost of [5000, 8450, 9380, 9400]) for (const cp of [9040, 9999, 10050, 11000]) for (const cs of [0, 3000, 3500]) {
      const result = judge(item({ price, shipping_fee:fee, cost, competitors:[rival({ price:cp, shipping_fee:cs })] }), today);
      if (result.verdict !== 'lower') continue;
      lowered++;
      const { target } = result;
      assert.ok(target.margin > 0 && target.price <= price && target.price + target.shipping_fee <= price + fee);
      assert.ok(cp - target.price >= 50 && cp + cs - target.price - target.shipping_fee >= 50);
      assert.ok(target.price < price || target.shipping_fee < fee);
    }
  assert.ok(lowered > 50);
});

test('경쟁사 주소는 다른 스마트스토어 상품만 받는다', () => {
  for (const url of ['https://smartstore.naver.com/virtual/products/1', 'http://m.smartstore.naver.com/Vir-tual_1/products/12?NaPm=a%7Cb#x'])
    assert.equal(competitorUrlError(url), '', url);
  for (const url of ['', 'smartstore.naver.com/virtual/products/1', 'https://brand.naver.com/virtual/products/1', 'https://www.coupang.com/vp/products/1',
    'https://smartstore.naver.com/virtual', 'https://smartstore.naver.com/main/products/1', 'https://smartstore.naver.com.evil.kr/a/products/1',
    'https://smartstore.naver.com@evil.kr/a/products/1', 'javascript:alert(1)//smartstore.naver.com/a/products/1', 'https://smartstore.naver.com/%6borea_o_s/products/1'])
    assert.equal(competitorUrlError(url), 'ERP_SHOP_URL_INVALID', url);
  for (const url of ['https://smartstore.naver.com/korea_o_s/products/1', 'https://m.smartstore.naver.com/KOREA_O_S/products/1'])
    assert.equal(competitorUrlError(url), 'ERP_SHOP_URL_OWN', url);
});

test('검색어는 브랜드와 핵심 상품명만 남긴다', () => {
  for (const [brand, name, expected] of [
    ['가상', '가상 콜드브루 40mL × 12팩', '가상 콜드브루'], ['가상', '세탁세제 (1L) 유아용', '가상 세탁세제 유아용'],
    ['가상', '가상 두유 2.0 200ml, 72개', '가상 두유 2.0'], ['', '키친타월 (150매 x 3개입 x 6번들)', '키친타월'], ['가상', '가상 치약 200g x 10', '가상 치약'], ['', '(1L)', '(1L)']
  ]) assert.equal(searchQuery(brand, name), expected);
});

test('금액은 공란과 0원을 구분한다', () => {
  assert.deepEqual(['', ' ', '0', '3,000', '3000원', '3,00', '-1', '1.5', 'abc', '100000001'].map(readWon),
    [null, null, 0, 3000, 3000, undefined, undefined, undefined, undefined, undefined]);
});

test('상품목록 CSV: BOM, 따옴표 안 줄바꿈, 할인가 우선, 무료와 공란 배송비', () => {
  const { error, rows } = readProducts(csv([product('11', '가상 "특대" 비누, 3개'), product('12', '무료 상품', { shipping_type:'무료', shipping_fee:null }),
    product('13', '배송비 공란', { shipping_type:'수량별', shipping_fee:null }), product('14', '할인 없음', { price:'' }),
    product('x1', '번호 오류'), product('15', '금액 오류', { list_price:'문의' }), product('16', '할인가 0', { price:0 })]));
  assert.equal(error, '');
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0].data, product('11', '가상 "특대" 비누, 3개'));
  assert.deepEqual(rows.slice(1, 4).map(row => [row.data.shipping_fee, row.data.price]), [[0, 10000], [null, 10000], [3000, 12000]]);
  assert.deepEqual(rows.slice(4).map(row => Boolean(row.error)), [true, true, true]);
  assert.match(readProducts('a,b\n1,2').error, /열이 빠졌/);
  assert.match(readProducts(csv([product('1', 'a')]).slice(0, -4)).error, /끊겼/);
  assert.match(readProducts(csv([])).error, /상품이 없/);
});

test('매입가 붙여넣기: 제목 줄, 날짜 형식, 오류 사유', () => {
  const rows = readCosts('상품번호\t매입가\t출처\t확인일\n11\t"5,000"\t가상 영수증\t2026.12.3\n12\t\t가상\t2026-12-01\n13\t0\t가상\t2026-12-01\n1.4E+10\t1\t가상\t2026-12-01\n'
    + '14\t1\t\t2026-12-01\n15\t1\t가상\t2026-02-30\n16\t1\t가상\t2026-12-25\n17\t1\t가상\n', today);
  assert.deepEqual(rows[0].data, { product_no:'11', cost:5000, cost_source:'가상 영수증', cost_on:'2026-12-03' });
  assert.deepEqual(rows.slice(1).map(row => row.error.slice(0, 6)), ['매입가가 비', '매입가는 1', '상품번호가 ', '출처를 20', '확인일을 읽', '확인일은 오', '상품번호, ']);
});
