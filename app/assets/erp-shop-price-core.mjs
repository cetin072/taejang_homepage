// 쇼핑몰 가격 계산과 입력 해석. 화면과 테스트가 같은 함수를 쓰며, 서버는 기준 경쟁사와 마진만 다시 계산한다.
// 기준: docs/planning/SHOP_PRICE_V1.md
export const FEE_BASE = 100000;     // 수수료율은 0.001% 단위 정수다. 5728 = 5.728%
export const FEE_DEFAULT = 5728;
export const FRESH_DAYS = 14;
const OWN_STORE = 'korea_o_s';
const MAX_WON = 100000000;

export const VERDICTS = Object.freeze({ loss:'손실', lower:'인하 가능', keep:'유지', hold:'보류' });
export const productUrl = no => `https://smartstore.naver.com/${OWN_STORE}/products/${no}`;
export const searchUrl = query => 'https://search.shopping.naver.com/search/all?query=' + encodeURIComponent(query);
// 수량별·조건부 무료처럼 주문에 따라 달라지는 배송비는 1개 주문 기준으로만 비교한다.
export const conditionalShipping = item => Boolean(item.shipping_type) && !['무료','유료'].includes(item.shipping_type);

// 마진을 1/100000원 단위 정수로 돌려준다. 반올림 없이 0과 비교하기 위해서다.
export const marginUnits = (price, { cost, extra_cost:extra = 0, fee_rate:fee = FEE_DEFAULT }) =>
  price * (FEE_BASE - fee) - (cost + extra) * FEE_BASE;

export function marginText(units) {
  if (units == null) return '—';
  const won = Math.round(units / FEE_BASE);
  if (!won && units) return units > 0 ? '1원 미만' : '-1원 미만';
  return won.toLocaleString('ko-KR') + '원';
}

export const kstDay = value => new Date(value).toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
const dayNumber = day => Date.parse(day + 'T00:00:00Z') / 86400000;
export const isFresh = (competitor, today) => dayNumber(today) - dayNumber(kstDay(competitor.checked_at)) < FRESH_DAYS;

const total = row => row.price + row.shipping_fee;
export function basisOf(competitors, today) {
  return (competitors || []).filter(row => row.same_pack && isFresh(row, today))
    .sort((a, b) => total(a) - total(b) || a.price - b.price
      || Date.parse(b.checked_at) - Date.parse(a.checked_at) || (a.id < b.id ? -1 : 1))[0] || null;
}

export function judge(item, today) {
  const selling = item.sale_status === '판매중';
  const single = selling && !item.has_options;
  const margin = item.cost == null || item.has_options ? null : marginUnits(item.price, item);
  const basis = basisOf(item.competitors, today);
  const base = { margin, basis, losing:selling && margin !== null && margin <= 0,
    noCost:single && item.cost == null, needsCheck:single && !basis };
  const result = (verdict, reason, price, shipping_fee) => ({ ...base, verdict, reason,
    target:price === undefined ? null : { price, shipping_fee, margin:marginUnits(price, item) } });

  if (!selling) return result('hold', `판매 상태가 ‘${item.sale_status || '미확인'}’입니다.`);
  if (item.has_options) return result('hold', '옵션마다 매입가가 달라 한 가격으로 판단할 수 없습니다.');
  if (item.shipping_check) return result('hold', '배송 규칙을 따로 확인해야 하는 상품입니다.');
  if (item.cost == null) return result('hold', '매입가가 없습니다.');

  if (margin <= 0) {
    const price = Math.ceil(item.cost * 115 / 1000) * 10;
    return marginUnits(price, item) > 0
      ? result('loss', '팔아도 남지 않습니다. 매입가의 1.15배로 올리는 가격입니다.', price, item.shipping_fee)
      : result('hold', '매입가의 1.15배로 올려도 남지 않습니다. 추가비용과 수수료를 확인하세요.');
  }
  if (!basis) {
    return result('keep', item.competitors?.some(row => row.same_pack)
      ? `경쟁가를 확인한 지 ${FRESH_DAYS}일이 지났습니다. 다시 조사하세요.` : '같은 구성으로 확인한 경쟁가가 없습니다. 조사하세요.');
  }
  if (item.shipping_fee == null) return result('hold', '우리 배송비를 몰라 총액을 비교할 수 없습니다.');
  const now = total(item);
  if (item.price < basis.price && now < total(basis)) return result('keep', '표시가와 배송비 포함 총액이 모두 경쟁사보다 쌉니다.');

  const price = Math.min(item.price, Math.floor((basis.price - 50) / 10) * 10);
  if (marginUnits(price, item) <= 0) return result('keep', '경쟁가보다 낮추면 남지 않아 지금 가격을 유지합니다.');
  if (price + basis.shipping_fee <= now) {
    return result('lower', '표시가를 경쟁사보다 50원 이상 낮추고 배송비를 경쟁사와 같게 맞춥니다.', price, basis.shipping_fee);
  }
  // 경쟁 배송비를 따르면 총액이 늘 때는 지금 배송비를 유지한 안만 본다.
  return total(basis) - (price + item.shipping_fee) >= 50
    ? result('lower', '표시가만 낮추고 지금 배송비를 유지합니다.', price, item.shipping_fee)
    : result('keep', '총액을 더 낮출 수 없어 지금 가격을 유지합니다.');
}

// 네이버쇼핑 검색어: 브랜드와 핵심 상품명만 남기고 용량·수량·괄호를 뺀다.
const UNIT = 'ml|mL|㎖|l|L|ℓ|리터|kg|KG|㎏|g|G|mg|cm|mm|m|개입|개|입|팩|병|포|봉지|봉|매입|매|롤|박스|box|BOX|세트|정|캡슐|캔|장|켤레|종|번들|묶음|T|P|p|ea|EA';
export function searchQuery(brand, name) {
  const core = String(name || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(new RegExp(`[x×X*]?\\s*\\d+(?:[.,]\\d+)?\\s*(?:${UNIT})(?=$|[^A-Za-z가-힣])`, 'g'), ' ')
    .replace(/[x×X*]\s*\d+(?=\s|$)/g, ' ').replace(/(^|\s)[x×X*+,/·-]+(?=\s|$)/g, ' ').replace(/[,\s]+/g, ' ').trim();
  const first = String(brand || '').trim();
  return (first && !core.toLowerCase().includes(first.toLowerCase()) ? `${first} ${core}` : core).trim() || String(name || '').trim();
}

// 빈 문자열이면 비교할 수 있는 상품 주소다. 서버의 private.shop_price_url_error와 같은 규칙이다.
export function competitorUrlError(value) {
  const url = String(value || '').trim();
  const match = url.length <= 2000
    && /^https?:\/\/(?:m\.)?smartstore\.naver\.com\/([a-z0-9_-]+)\/products\/[0-9]+(?:[/?#][^\s<>"\\]*)?$/i.exec(url);
  if (!match || ['main','inflow'].includes(match[1].toLowerCase())) return 'ERP_SHOP_URL_INVALID';
  return match[1].toLowerCase() === OWN_STORE ? 'ERP_SHOP_URL_OWN' : '';
}

// 따옴표 안의 구분자와 줄바꿈을 값으로 읽는다. CSV와 표 붙여넣기가 함께 쓴다.
export function parseCells(text, separator) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], value = '', quoted = false;
  const endRow = () => {
    row.push(value);
    if (row.some(cell => cell.trim())) rows.push(row.map(cell => cell.trim()));
    row = [];
    value = '';
  };
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (quoted) {
      if (char !== '"') value += char;
      else if (source[at + 1] === '"') { value += '"'; at++; }
      else quoted = false;
    } else if (char === '"' && !value) quoted = true;
    else if (char === separator) { row.push(value); value = ''; }
    else if (char === '\n') endRow();
    else if (char !== '\r') value += char;
  }
  if (value || row.length) endRow();
  return { rows, broken:quoted };
}

// 공란은 null, 읽을 수 없는 값은 undefined다. 0원과 공란을 섞지 않는다.
export function readWon(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)원?$/.test(text)) return undefined;
  const won = Number(text.replace(/[,원]/g, ''));
  return won <= MAX_WON ? won : undefined;
}

export function readDay(value) {
  const match = String(value || '').trim().match(/^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})\.?$/);
  if (!match) return null;
  const text = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text) ? text : null;
}

const COLUMNS = Object.freeze({ product_no:'상품번호(스마트스토어)', name:'상품명', sale_status:'판매상태', display_status:'전시상태',
  list_price:'판매가', discount:'할인가', options:'옵션', shipping_type:'배송비유형', shipping:'기본배송비', maker:'제조사명', brand:'브랜드명' });

export function readProducts(text) {
  const { rows, broken } = parseCells(text, ',');
  const header = rows.shift() || [];
  const missing = Object.values(COLUMNS).filter(label => !header.includes(label));
  if (missing.length) return { error:'스마트스토어 상품목록 파일이 아니거나 열이 빠졌습니다: ' + missing.slice(0, 3).join(', '), rows:[] };
  if (broken) return { error:'파일이 중간에 끊겼습니다. 다시 내려받아 주세요.', rows:[] };
  if (!rows.length) return { error:'파일에 상품이 없습니다.', rows:[] };
  return { error:'', rows:rows.map((cells, index) => {
    const get = key => cells[header.indexOf(COLUMNS[key])] ?? '';
    const label = { number:index + 1, product_no:get('product_no'), name:get('name') || '(이름 없음)' };
    const list = readWon(get('list_price')), discount = readWon(get('discount')), shipping = readWon(get('shipping'));
    const type = get('shipping_type');
    const error = cells.length !== header.length ? '열 개수가 제목 줄과 다릅니다.'
      : !/^[0-9]{1,20}$/.test(label.product_no) ? '상품번호가 숫자가 아닙니다.'
      : !get('name') ? '상품명이 비어 있습니다.' : !get('sale_status') ? '판매상태가 비어 있습니다.'
      : !list ? '판매가가 비어 있거나 숫자가 아닙니다.' : discount === undefined || discount === 0 ? '할인가를 읽을 수 없습니다.'
      : shipping === undefined ? '배송비를 읽을 수 없습니다.'
      : !['Y','N'].includes(get('options')) ? '옵션 여부를 읽을 수 없습니다.' : '';
    return error ? { ...label, error } : { ...label, data:{ product_no:label.product_no, name:get('name'), brand:get('brand') || get('maker'),
      sale_status:get('sale_status'), display_status:get('display_status'), list_price:list, price:discount ?? list,
      shipping_type:type, shipping_fee:type === '무료' ? 0 : shipping, has_options:get('options') === 'Y' } };
  }) };
}

export function readCosts(text, today) {
  const { rows } = parseCells(text, '\t');
  if (rows[0]?.[0]?.replace(/\s/g, '').startsWith('상품번호')) rows.shift();
  return rows.map((cells, index) => {
    const [product_no = '', price = '', source = '', day = ''] = cells;
    const cost = readWon(price), cost_on = readDay(day);
    const error = cells.length < 4 || cells.slice(4).some(Boolean) ? '상품번호, 매입가, 출처, 확인일 4열이어야 합니다.'
      : !/^[0-9]{1,20}$/.test(product_no) ? '상품번호가 숫자가 아닙니다. 표에서 숫자 전체가 보이게 한 뒤 복사하세요.'
      : cost === null ? '매입가가 비어 있습니다.' : !cost ? '매입가는 1원 이상의 숫자여야 합니다.'
      : !source || source.length > 200 ? '출처를 200자 안으로 적어 주세요.'
      : !cost_on ? '확인일을 읽을 수 없습니다. 2026-01-31처럼 적어 주세요.'
      : cost_on > today ? '확인일은 오늘까지만 넣을 수 있습니다.' : '';
    return { number:index + 1, product_no, name:product_no || '(번호 없음)',
      ...(error ? { error } : { data:{ product_no, cost, cost_source:source, cost_on } }) };
  });
}
