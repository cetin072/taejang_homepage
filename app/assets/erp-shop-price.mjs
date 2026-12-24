// 쇼핑몰 가격. 권한과 입력 검증은 shop_price_* RPC가 최종 책임지고, 계산은 erp-shop-price-core.mjs 한곳에서 한다.
import { el, button, field, input, area, select, segments, loadStyle } from './erp-parent-pipeline.mjs';
import { FEE_BASE, VERDICTS, competitorUrlError, conditionalShipping, isFresh, judge, kstDay, marginText, marginUnits,
  productUrl, readCosts, readProducts, searchQuery, searchUrl } from './erp-shop-price-core.mjs';

const GROUPS = Object.freeze({ all:'전체 상품', losing:'손실 상품', lower:'내릴 수 있는 상품', noCost:'매입가 없음', needsCheck:'경쟁가 확인 필요' });
const URL_ERRORS = Object.freeze({
  ERP_SHOP_URL_INVALID:'스마트스토어 상품 주소만 넣을 수 있습니다. 예: smartstore.naver.com/스토어/products/번호. 브랜드스토어·공식몰·다른 쇼핑몰은 비교하지 않습니다.',
  ERP_SHOP_URL_OWN:'우리 스토어 주소는 경쟁사로 넣을 수 없습니다.'
});
const ERRORS = Object.freeze({ ...URL_ERRORS,
  ERP_FORBIDDEN:'이 기능을 사용할 권한이 없습니다.',
  ERP_NOT_FOUND:'상품이나 경쟁가를 찾을 수 없습니다. 창을 닫고 새로 조회해 주세요.',
  ERP_REVISION_CONFLICT:'다른 화면에서 변경되었습니다. 입력은 그대로 두었습니다. 창을 닫고 새로 조회한 뒤 다시 입력해 주세요.',
  ERP_REQUEST_REUSE:'이 입력은 이미 다른 내용으로 저장되었습니다. 창을 닫고 이력을 확인해 주세요.',
  ERP_SHOP_COST_BASIS:'매입가, 출처, 확인일은 함께 적거나 함께 비워 주세요.',
  ERP_SHOP_CORRECT_LATEST:'마지막 반영 기록만 정정할 수 있습니다. 창을 닫고 이력을 확인해 주세요.',
  ERP_SHOP_DUPLICATE_ROW:'같은 상품번호가 두 번 들어 있습니다.',
  ERP_SHOP_UNKNOWN_PRODUCT:'등록되지 않은 상품번호입니다. 상품목록을 먼저 가져오세요.',
  ERP_SHOP_IMPORT_INVALID:'오류가 있는 행이 있어 아무것도 저장하지 않았습니다. 다시 확인해 주세요.',
  ERP_SHOP_PREVIEW_STALE:'미리보기 뒤에 자료가 바뀌어 아무것도 저장하지 않았습니다. 다시 확인해 주세요.',
  ERP_INVALID_INPUT:'입력값을 확인해 주세요. 금액은 원 단위 숫자이고 날짜는 오늘까지만 넣을 수 있습니다.'
});
const errorText = error => ERRORS[String(error?.message || error || '').match(/ERP_[A-Z_]+/)?.[0]]
  || '처리하지 못했습니다. 입력은 그대로 있습니다. 연결을 확인하고 다시 시도해 주세요.';

const won = value => value == null ? '없음' : value.toLocaleString('ko-KR') + '원';
const shipText = value => value == null ? '배송비 미상' : value ? '배송 ' + value.toLocaleString('ko-KR') : '무료배송';
const priceText = row => won(row.price) + ' · ' + shipText(row.shipping_fee);
const percent = rate => Number((rate / (FEE_BASE / 100)).toFixed(3)) + '%';
const localTime = value => new Date(new Date(value).getTime() + 9 * 3600000).toISOString().slice(0, 16);
const query = item => item.search_query || searchQuery(item.brand, item.name);

export function matches(item, { search = '', brand, verdict, status } = {}) {
  if ((brand && item.brand !== brand) || (verdict && item.judged.verdict !== verdict) || (status && item.sale_status !== status)) return false;
  const words = search.trim().toLowerCase();
  return !words || [item.name, item.product_no, item.brand, item.memo].some(value => String(value || '').toLowerCase().includes(words));
}
export const inGroup = ({ judged }, group) => group === 'all' || (group === 'lower' ? judged.verdict === 'lower' : judged[group]);
const RANK = Object.keys(VERDICTS);
export const sortProducts = items => [...items].sort((a, b) => Number(b.judged.losing) - Number(a.judged.losing)
  || RANK.indexOf(a.judged.verdict) - RANK.indexOf(b.judged.verdict)
  || (a.judged.margin ?? Infinity) - (b.judged.margin ?? Infinity) || a.name.localeCompare(b.name, 'ko'));

let root = null, data = null, group = 'all', criteria = {}, selectedId = null, panelTab = 'basis', mobileList = null;
let dialog = null, dirty = false, saving = false, outdated = false;

export function hasUnsavedChanges() { return Boolean(root?.isConnected && dialog?.isConnected && (dirty || saving)); }

const rpc = (name, params) => window.TaejangApp.rpc(name, params);
const link = (label, href, name, attrs = {}) => el('a', { href, target:'_blank', rel:'noopener noreferrer', text:label,
  'aria-label':`${name} ${label} (새 창)`, ...attrs });

export async function mountShopPrice(container) {
  loadStyle();
  if (!document.querySelector('link[data-shop-price-style]')) {
    document.head.append(el('link', { rel:'stylesheet', href:'/app/assets/erp-shop-price.css', 'data-shop-price-style':true }));
  }
  root = el('section', { class:'dashboard-section ppl shp', 'aria-label':'쇼핑몰 가격' });
  data = null; group = 'all'; criteria = {}; selectedId = null; panelTab = 'basis'; mobileList = null;
  dialog = null; dirty = false; saving = false; outdated = false;
  container.replaceChildren(root);
  await refresh();
}

function toast(text) {
  const node = el('div', { class:'ppl-toast', role:'status', 'aria-live':'polite' });
  root.querySelector(':scope > .ppl-toast')?.remove();
  root.append(node);
  // A live region announces text only when it changes after insertion.
  setTimeout(() => { node.textContent = text; }, 50);
  setTimeout(() => node.remove(), 5000);
}

async function refresh() {
  const target = root;
  const top = target.querySelector('.ppl-table')?.scrollTop || 0;
  target.style.minHeight = target.offsetHeight + 'px';
  data = null;
  target.replaceChildren(el('p', { role:'status', text:'상품 가격을 불러오는 중…' }));
  try {
    const list = await rpc('shop_price_list', {});
    if (target !== root || !target.isConnected) return;
    data = { ...list, items:list.items.map(item => ({ ...item, judged:judge(item, list.today) })) };
    render(true);
    const board = target.querySelector('.ppl-table');
    if (board) board.scrollTop = top;
  } catch (error) {
    if (target !== root || !target.isConnected) return;
    data = null;
    target.replaceChildren(el('p', { role:'alert', class:'ppl-error', text:String(error?.message || '').includes('ERP_FORBIDDEN')
      ? ERRORS.ERP_FORBIDDEN : '상품 가격을 불러오지 못했습니다.' }), button('다시 시도', () => void refresh()));
  }
  target.style.minHeight = '';
}

function render(keep = false) {
  root.replaceChildren(
    el('header', { class:'ppl-head' },
      el('p', { class:'ppl-summary', text:`${data.today} 기준 · 상품 ${data.items.length}개`
        + (data.listed_at ? ` · 상품목록 ${kstDay(data.listed_at)} 가져옴` : '')
        + ' · 판단과 기록만 합니다. 네이버 가격은 스마트스토어에서 직접 고쳐 주세요.' }),
      el('div', { class:'ppl-actions' },
        button('상품목록 가져오기', importProducts, { kind:data.items.length ? undefined : 'button' }),
        button('매입가 붙여넣기', importCosts, { disabled:!data.items.length }))),
    filters(), el('div', { class:'ppl-results' }));
  renderResults(keep);
}

function filters() {
  const count = () => ['brand','verdict','status'].filter(key => criteria[key]).length;
  const values = key => [...new Set(data.items.map(item => item[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko')).map(value => [value, value]);
  const choice = (label, key, options) => {
    const control = select(key, options, criteria[key] || '');
    control.addEventListener('change', () => { criteria[key] = control.value; updateLabel(); renderResults(); });
    return field(label, control);
  };
  const box = input({ type:'search', name:'search', value:criteria.search || '', placeholder:'상품명·상품번호 검색', 'aria-label':'검색어' });
  const search = () => { if (criteria.search !== box.value) { criteria.search = box.value; renderResults(); } };
  box.addEventListener('input', event => { if (!event.isComposing) search(); });
  box.addEventListener('compositionend', search);
  const toggle = button('세부 필터', () => {
    advanced.hidden = !advanced.hidden;
    toggle.setAttribute('aria-expanded', String(!advanced.hidden));
  }, { 'aria-controls':'shp-filters', 'aria-expanded':String(count() > 0) });
  function updateLabel() { toggle.textContent = count() ? `세부 필터 · ${count()}개 적용` : '세부 필터'; }
  const advanced = el('div', { class:'ppl-filters', id:'shp-filters', hidden:!count() },
    choice('브랜드', 'brand', [['','전체 브랜드'], ...values('brand')]),
    choice('판정', 'verdict', [['','전체 판정'], ...Object.entries(VERDICTS)]),
    choice('판매상태', 'status', [['','전체 상태'], ...values('sale_status')]));
  updateLabel();
  return el('div', { class:'ppl-search' }, box, toggle,
    button('초기화', () => { criteria = {}; group = 'all'; render(); root.querySelector('[name=search]').focus(); }), advanced);
}

// keep는 저장 뒤 다시 그릴 때만 쓴다. 조건에서 빠진 상품도 오른쪽에 그대로 둔다.
function renderResults(keep = false) {
  const found = data.items.filter(item => matches(item, criteria));
  const list = sortProducts(found.filter(item => inGroup(item, group)));
  const dropped = keep && selectedId && !list.some(item => item.product_no === selectedId) && data.items.find(item => item.product_no === selectedId);
  const panel = el('aside', { class:'ppl-panel', tabindex:'-1', 'aria-label':'선택 상품' });
  const board = el('div', { class:'ppl-table' });

  function returnToList() {
    panel.classList.remove('is-detail');
    if (mobileList) {
      board.scrollTop = mobileList.top;
      for (const [node, top] of mobileList.scrolls) node.scrollTop = top;
    }
    mobileList = null;
    (board.querySelector('[aria-pressed="true"]') || root.querySelector('.ppl-dropped button'))?.focus({ preventScroll:true });
  }
  function choose(item, scroll) {
    const changed = panel.dataset.product !== item.product_no;
    const current = board.querySelector('.is-selected');
    current?.classList.remove('is-selected');
    current?.querySelector('.ppl-pick').setAttribute('aria-pressed', 'false');
    if (selectedId !== item.product_no) panelTab = 'basis';
    selectedId = panel.dataset.product = item.product_no;
    const chosen = board.querySelector(`[data-product="${item.product_no}"]`);
    chosen?.classList.add('is-selected');
    chosen?.querySelector('.ppl-pick').setAttribute('aria-pressed', 'true');
    const mobile = getComputedStyle(panel).getPropertyValue('--ppl-mobile').trim() === '1';
    if (!mobile || mobileList?.id !== item.product_no) mobileList = null;
    if (scroll && mobile) {
      const scrolls = [];
      for (let node = root.parentElement; node; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight) scrolls.push([node, node.scrollTop]);
      }
      mobileList = { id:item.product_no, top:board.scrollTop, scrolls };
    }
    panel.classList.toggle('is-detail', Boolean(mobileList));
    if (changed) void showPanel(panel, item, returnToList);
    if (mobileList) {
      panel.focus({ preventScroll:true });
      panel.scrollIntoView({ block:'start' });
    }
  }

  board.append(el('div', { class:'ppl-line ppl-labels', 'aria-hidden':'true' },
    ...['상품', '현재가', '매입가', '마진', '기준 경쟁가', '권장가', '판정'].map(text => el('span', { text }))),
  ...list.map(item => row(item, () => choose(item, true))));

  const groupButton = ([key, label]) => {
    const control = button(label, () => {
      group = key;
      renderResults();
      root.querySelector(`[data-group="${key}"]`).focus({ preventScroll:true });
    }, { kind:'ppl-group', 'data-group':key, 'aria-pressed':String(group === key) });
    control.append(el('b', { text:found.filter(item => inGroup(item, key)).length }));
    return control;
  };
  root.querySelector('.ppl-results').replaceChildren(
    el('div', { class:'ppl-groups', role:'group', 'aria-label':'요약과 목록 구분' }, ...Object.entries(GROUPS).map(groupButton)),
    el('div', { class:'ppl-desk' },
      el('div', { class:'ppl-left' },
        el('div', { class:'ppl-bar' }, el('strong', { role:'status', text:`${GROUPS[group]} · ${list.length}개` })),
        dropped && el('p', { class:'ppl-hint ppl-dropped' }, dropped.name + ' · 저장 후 현재 목록 조건에서 빠졌습니다. ',
          button('상품 정보 보기', () => choose(dropped, true), { class:'ppl-log' })),
        list.length ? board : el('p', { class:'ppl-empty', text:data.items.length ? '표시할 상품이 없습니다.'
          : '아직 등록한 상품이 없습니다. 스마트스토어에서 내려받은 상품목록을 가져오세요.' }),
        el('details', { class:'ppl-help' }, el('summary', { text:'사용법과 판정 기준' }),
          el('p', { text:'마진은 표시가에서 수수료·매입가·추가비용을 뺀 금액이며 배송비 수입은 넣지 않습니다. 손실은 마진이 0원 이하인 판매 중 상품입니다.' }),
          el('p', { text:'경쟁가는 같은 구성으로 확인한 지 14일이 안 된 것만 비교합니다. 남는 상품의 가격을 올리라고 권하지는 않습니다.' }),
          el('p', { text:'네이버에서 가격을 고친 뒤 ‘네이버에 반영함’을 남기면 현재가와 이력이 갱신됩니다. 수량별·조건부 배송비는 1개 주문 기준입니다.' }))),
      (list.length > 0 || dropped) && panel));
  if (dropped) choose(dropped, false);
  else if (list.length) choose(list.find(item => item.product_no === selectedId) || list[0], false);
  else { selectedId = null; mobileList = null; }
}

const verdictBadge = item => el('span', { class:'ppl-badge ' + ({ loss:'is-warn', keep:'is-done', lower:'is-lower' }[item.judged.verdict] || ''),
  text:VERDICTS[item.judged.verdict] });
const checkedText = item => {
  const latest = item.competitors.map(c => kstDay(c.checked_at)).sort().at(-1);
  return latest ? latest.slice(2).replaceAll('-', '.') + ' 확인' : '경쟁가 없음';
};

function row(item, onselect) {
  const { judged } = item;
  const info = [item.product_no, item.sale_status, !item.in_list && '이번 목록에 없음', item.has_options && '옵션'].filter(Boolean).join(' · ');
  const cell = (label, value, note, extra = '') => el('span', { class:('shp-cell ' + extra).trim() },
    el('i', { class:'shp-label', text:label }), el('b', { text:value }), note && el('small', { text:note, title:note }));
  const price = (label, value) => value ? cell(label, value.price.toLocaleString('ko-KR'), shipText(value.shipping_fee)) : cell(label, '—');
  // 행 전체는 선택 영역이고 바깥 링크는 따로 누른다.
  return el('div', { class:'ppl-line ppl-item', role:'group', 'data-product':item.product_no, 'aria-label':item.name,
    onclick:event => { if (!event.target.closest('a')) onselect(); } },
  el('div', { class:'ppl-who' },
    el('button', { type:'button', class:'ppl-pick', 'aria-pressed':'false', 'aria-label':`${item.name} · ${VERDICTS[judged.verdict]} · 자세히 보기` },
      el('b', { text:item.name, title:item.name }), el('small', { text:info, title:info })),
    el('span', { class:'shp-links' }, link('상품 페이지', productUrl(item.product_no), item.name), link('네이버쇼핑', searchUrl(query(item)), item.name))),
  price('현재가', item),
  cell('매입가', item.cost == null ? '없음' : item.cost.toLocaleString('ko-KR'), '', item.cost == null ? 'is-blank' : ''),
  cell('마진', marginText(judged.margin).replace(/원$/, ''), '', judged.losing ? 'is-late' : ''),
  price('기준 경쟁가', judged.basis), price('권장가', judged.target),
  el('span', { class:'shp-cell' }, verdictBadge(item), el('small', { text:checkedText(item) })));
}

const facts = rows => el('dl', { class:'ppl-facts' }, ...rows.filter(Boolean).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', {}, value)]));

async function showPanel(panel, selected, returnToList) {
  const back = button('목록으로', returnToList, { class:'ppl-return ppl-log' });
  const loading = el('p', { role:'status', text:'상품 정보를 불러오는 중…' });
  panel.replaceChildren(back, loading);
  panel.scrollTop = 0;
  let detail;
  try { detail = await rpc('shop_price_detail', { p_product_no:selected.product_no }); }
  catch {
    if (loading.isConnected) panel.replaceChildren(back, el('p', { role:'alert', text:'상품 정보를 불러오지 못했습니다.' }),
      button('다시 시도', () => showPanel(panel, selected, returnToList)));
    return;
  }
  if (!loading.isConnected) return;
  const item = { ...detail.product, judged:judge(detail.product, data.today) };
  const panes = { basis:basisPane(item), competitors:competitorsPane(item), history:historyPane(item, detail.events) };
  const labels = { basis:'계산 근거', competitors:`경쟁가 ${item.competitors.length}`, history:`이력 ${detail.events.length}` };
  const tabs = el('div', { class:'ppl-switch', role:'group', 'aria-label':'상품 정보' },
    ...Object.keys(panes).map(key => button(labels[key], () => show(key), { kind:'ppl-pane-tab', 'data-tab':key })));
  function show(key) {
    panelTab = key;
    for (const tab of tabs.children) {
      const active = tab.dataset.tab === key;
      panes[tab.dataset.tab].hidden = !active;
      tab.setAttribute('aria-pressed', String(active));
    }
  }
  show(panelTab);
  const { judged } = item;
  panel.replaceChildren(
    el('div', { class:'ppl-panel-head' }, el('h3', { text:item.name }), el('span', { class:'ppl-badges' }, verdictBadge(item)), back),
    el('p', { class:'ppl-meta', text:[item.product_no, item.brand, item.sale_status, item.display_status].filter(Boolean).join(' · ') }),
    !item.in_list ? el('p', { class:'ppl-hint', text:'마지막으로 가져온 상품목록에 없는 상품입니다. 삭제하지 않고 남겨 두었습니다.' }) : '',
    el('section', { class:'ppl-todo' },
      el('strong', { text:judged.target ? '권장 가격' : '판단' }),
      judged.target ? el('p', {}, el('b', { text:priceText(judged.target) }), '예상 마진 ' + marginText(judged.target.margin)) : '',
      el('small', { text:judged.reason }),
      conditionalShipping(item) ? el('small', { text:`배송비가 ‘${item.shipping_type}’이라 1개 주문 기준입니다.` }) : ''),
    el('div', { class:'ppl-tools shp-tools' },
      button('네이버에 반영함', () => openApplied(item), { kind:'button', class:'ppl-log' }),
      button('매입가·설정 수정', () => openEdit(item), { class:'ppl-log' }),
      link('상품 페이지', productUrl(item.product_no), item.name, { class:'button button-quiet ppl-log' }),
      link('네이버쇼핑 검색', searchUrl(query(item)), item.name, { class:'button button-quiet ppl-log' })),
    tabs, ...Object.values(panes));
}

function basisPane(item) {
  const { judged } = item;
  const fee = item.price * item.fee_rate / FEE_BASE;
  return el('div', {}, facts([
    ['표시가', priceText(item) + (item.shipping_type ? ` (${item.shipping_type})` : '')],
    item.list_price > item.price && ['할인 전', won(item.list_price)],
    ['수수료', `−${Math.round(fee).toLocaleString('ko-KR')}원 (${percent(item.fee_rate)})`],
    ['매입가', item.cost == null ? '없음' : `−${won(item.cost)} · ${item.cost_source} · ${item.cost_on} 확인`],
    item.extra_cost > 0 && ['추가비용', '−' + won(item.extra_cost)],
    ['현재 마진', judged.margin == null ? '계산할 수 없음' : marginText(judged.margin) + ' (배송비 수입 제외)'],
    ['기준 경쟁사', judged.basis ? `${judged.basis.store_name} · ${priceText(judged.basis)} · ${kstDay(judged.basis.checked_at)} 확인` : '없음'],
    judged.target && ['권장가', `${priceText(judged.target)} · 예상 마진 ${marginText(judged.target.margin)}`],
    ['검색어', query(item)], item.shipping_check && ['배송 규칙', '따로 확인'], item.memo && ['메모', item.memo]]));
}

function competitorsPane(item) {
  const list = item.competitors.map(row => el('li', {},
    el('div', { class:'ppl-task-head' }, el('strong', { text:row.store_name }),
      row.id === item.judged.basis?.id && el('span', { class:'ppl-badge is-done', text:'기준' }),
      !row.same_pack && el('span', { class:'ppl-badge', text:'구성 미확인' }),
      !isFresh(row, data.today) && el('span', { class:'ppl-badge is-warn', text:'다시 확인' }),
      el('div', { class:'ppl-actions' }, link('열기', row.url, row.store_name, { class:'button button-quiet ppl-log' }),
        button('수정', () => openCompetitor(item, row), { class:'ppl-log', 'aria-label':row.store_name + ' 경쟁가 수정' }))),
    el('p', { text:priceText(row) }),
    el('small', { text:[kstDay(row.checked_at) + ' 확인', row.memo].filter(Boolean).join(' · ') })));
  return el('div', {}, button('+ 경쟁가 추가', () => openCompetitor(item), { class:'ppl-log' }),
    list.length ? el('ul', { class:'ppl-list shp-rivals' }, ...list) : el('p', { class:'ppl-empty', text:'아직 적은 경쟁가가 없습니다.' }));
}

const KINDS = Object.freeze({ applied:'네이버에 반영함', edit:'매입가·설정 수정', competitor:'경쟁가', import:'상품목록 가져오기' });
const FIELDS = Object.freeze({ price:['표시가', won], shipping_fee:['배송비', won], cost:['매입가', won], cost_source:['출처'], cost_on:['확인일'],
  extra_cost:['추가비용', won], fee_rate:['수수료율', percent], shipping_check:['배송 규칙 따로 확인', value => value ? '예' : '아니오'],
  search_query:['검색어'], memo:['메모'], name:['상품명'], brand:['브랜드'], sale_status:['판매상태'], display_status:['전시상태'],
  list_price:['할인 전 판매가', won], shipping_type:['배송비유형'], has_options:['옵션', value => value ? '있음' : '없음'],
  store_name:['스토어'], url:['주소'], same_pack:['같은 구성', value => value ? '확인' : '미확인'], checked_at:['확인', value => localTime(value).replace('T', ' ')] });
function changes(before, after) {
  return Object.keys(FIELDS).filter(key => (before && key in before) || (after && key in after)).map(key => {
    const [label, format = String] = FIELDS[key];
    const text = value => value === null || value === undefined || value === '' ? '없음' : format(value);
    const [from, to] = [before?.[key], after?.[key]];
    if (before && after) return JSON.stringify(from) === JSON.stringify(to) ? '' : `${label} ${text(from)} → ${text(to)}`;
    return to === '' || from === '' ? '' : `${label} ${text(after ? to : from)}`;
  }).filter(Boolean);
}

function historyPane(item, events) {
  if (!events.length) return el('p', { class:'ppl-empty', text:'아직 기록이 없습니다.' });
  const latest = events.find(event => event.kind === 'applied');
  const days = new Map();
  for (const event of events) days.set(kstDay(event.recorded_at), [...(days.get(kstDay(event.recorded_at)) || []), event]);
  const entry = (event, day) => {
    const { detail } = event;
    const title = detail.corrects ? '반영 기록 정정' : event.kind === 'competitor'
      ? '경쟁가 ' + (!event.before ? '추가' : !event.after ? '삭제' : '수정') : event.kind === 'import' && !event.before ? '상품 처음 등록' : KINDS[event.kind];
    const applied = event.kind === 'applied';
    return el('li', { class:'ppl-event' }, day && el('time', { datetime:day, text:day }), el('strong', { text:title }),
      event.kind === 'competitor' && event.after && el('p', { text:event.after.store_name }),
      applied ? el('p', { text:`${priceText(event.before)} → ${priceText(event.after)}` })
        : event.kind === 'import' && !event.before ? el('p', { text:priceText(event.after) })
          : el('p', { text:changes(event.before, event.after).join('\n') }),
      event.reason && el('p', { text:'사유 · ' + event.reason }),
      applied && el('small', { class:'ppl-result', text:'예상 마진 ' + marginText(detail.margin == null ? null : Math.round(detail.margin * FEE_BASE)) }),
      applied && el('small', { text:[`네이버 저장일 ${event.occurred_on}`, '매입가 ' + won(detail.cost), detail.extra_cost > 0 && '추가비용 ' + won(detail.extra_cost),
        '수수료 ' + percent(detail.fee_rate), detail.basis ? `기준 ${detail.basis.store_name} ${priceText(detail.basis)}` : '기준 경쟁사 없음'].filter(Boolean).join(' · ') }),
      el('small', { text:'기록 · ' + event.recorded_by }),
      event === latest && button('이 기록 정정', () => openApplied(item, event), { class:'ppl-log' }));
  };
  return el('div', { class:'ppl-timeline' }, ...Array.from(days, ([day, list]) =>
    el('section', {}, el('ul', {}, ...list.map((event, index) => entry(event, index === 0 && day))))));
}

// ---- dialogs ---------------------------------------------------------------

function openDialog(title, ...children) {
  closeDialog(true);
  dialog = el('dialog', { class:'ppl-dialog', 'aria-labelledby':'shp-dialog-title' },
    el('div', { class:'ppl-dialog-head' }, el('h3', { id:'shp-dialog-title', text:title }), button('닫기', () => closeDialog())),
    ...children);
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
  root.append(dialog);
  dirty = false;
  dialog.showModal();
}

function closeDialog(force = false) {
  if (!dialog) return true;
  if (!force && (saving || (dirty && !window.confirm('저장하지 않은 입력이 있습니다. 창을 닫을까요?')))) return false;
  dialog.close();
  dialog.remove();
  dialog = null;
  dirty = false;
  // After a conflict the list behind the dialog is old; reload it once closed.
  if (outdated && !force) { outdated = false; void refresh(); }
  return true;
}

// 서버가 저장을 확인할 때까지 창과 입력을 그대로 둔다.
function form(label, fields, save, extra = null) {
  const message = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const submit = el('button', { type:'submit', class:'button', text:label });
  const node = el('form', { class:'ppl-form' }, ...fields, message, el('div', { class:'ppl-form-actions' }, extra, submit));
  node.addEventListener('input', () => { dirty = true; });
  const run = async work => {
    if (saving) return;
    const target = root;
    saving = true; node.inert = true; message.hidden = true;
    try {
      const done = await work();
      if (target !== root || !target.isConnected) return;
      saving = false;
      node.inert = false;
      if (!done) return;
      closeDialog(true);
      await refresh();
      if (target === root && target.isConnected && data) toast(done);
    } catch (error) {
      if (target !== root || !target.isConnected) return;
      saving = false;
      node.inert = false;
      outdated ||= /ERP_REVISION_CONFLICT|ERP_REQUEST_REUSE|ERP_NOT_FOUND|ERP_SHOP_CORRECT_LATEST/.test(String(error?.message));
      message.textContent = errorText(error);
      message.hidden = false;
      submit.focus();
    }
  };
  node.addEventListener('submit', event => { event.preventDefault(); void run(() => save(Object.fromEntries(new FormData(node)))); });
  return Object.assign(node, { run, submit });
}

const money = (name, value, attrs = {}) => input({ type:'number', name, inputmode:'numeric', min:0, max:100000000, step:1,
  value:value == null ? '' : String(value), ...attrs });
const day = (name, value, attrs = {}) => input({ type:'date', name, value:value || '', max:data.today, ...attrs });
const amount = value => value === '' ? null : Number(value);

function openEdit(item) {
  const cost = money('cost', item.cost, { min:1 });
  const source = input({ name:'cost_source', maxlength:200, value:item.cost_source, placeholder:'예: 매장 영수증, 도매 단가표' });
  const on = day('cost_on', item.cost_on);
  const sync = () => { source.required = on.required = Boolean(cost.value); };
  cost.addEventListener('input', () => { if (cost.value && !on.value) on.value = data.today; sync(); });
  sync();
  openDialog(item.name + ' · 매입가·설정', form('저장', [
    field('매입가 (판매 1단위, 원)', cost), field('매입가 확인일', on), field('매입가 출처', source, true),
    field('추가비용 (포장 등, 원)', money('extra_cost', item.extra_cost, { required:true })),
    field('수수료율 (%)', input({ type:'number', name:'fee', required:true, min:0, max:50, step:0.001, value:item.fee_rate / 1000 })),
    field('네이버쇼핑 검색어', input({ name:'search_query', maxlength:200, value:item.search_query, placeholder:searchQuery(item.brand, item.name) }), true),
    segments('배송 규칙', 'shipping_check', [['no','보통','가격 권장에 사용'],['yes','따로 확인','권장하지 않고 보류']], item.shipping_check ? 'yes' : 'no'),
    field('메모', area({ name:'memo', rows:4, maxlength:4000 }, item.memo), true)
  ], async values => {
    const { fee, shipping_check, cost:price, extra_cost, ...rest } = values;
    await rpc('shop_price_save', { p_product_no:item.product_no, p_revision:item.revision, p_data:{ ...rest, cost:amount(price),
      extra_cost:amount(extra_cost), fee_rate:Math.round(Number(fee) * 1000), shipping_check:shipping_check === 'yes' } });
    return '저장했습니다 · ' + item.name;
  }));
}

function openCompetitor(item, competitor = null) {
  const id = competitor?.id || crypto.randomUUID();
  const url = input({ type:'url', name:'url', required:true, maxlength:2000, value:competitor?.url || '', placeholder:'https://smartstore.naver.com/…/products/…' });
  url.addEventListener('input', () => url.setCustomValidity(url.value ? URL_ERRORS[competitorUrlError(url.value)] || '' : ''));
  const at = input({ type:'datetime-local', name:'checked_at', required:true, value:localTime(competitor?.checked_at || Date.now()), max:localTime(Date.now() + 60000) });
  const remove = competitor && button('삭제', () => {
    if (window.confirm(`${competitor.store_name} 경쟁가를 지울까요? 지운 값은 이력에 남습니다.`)) void node.run(async () => {
      await rpc('shop_price_save_competitor', { p_product_no:item.product_no, p_revision:item.revision, p_id:id, p_data:null });
      return '경쟁가를 지웠습니다 · ' + competitor.store_name;
    });
  });
  const node = form('저장', [
    field('스토어명', input({ name:'store_name', required:true, maxlength:200, value:competitor?.store_name || '' }), true),
    field('상품 주소', url, true),
    field('표시가 (할인 후, 원)', money('price', competitor?.price, { required:true, min:1 })),
    field('배송비 (무료면 0, 원)', money('shipping_fee', competitor?.shipping_fee, { required:true })),
    segments('우리 상품과 구성', 'same_pack', [['yes','같은 구성','용량·수량까지 확인'],['no','미확인·다름','비교에 쓰지 않음']], competitor ? (competitor.same_pack ? 'yes' : 'no') : undefined),
    field('확인일시', at),
    el('div', { class:'ppl-quick' }, button('지금 확인함', () => { at.value = localTime(Date.now()); dirty = true; })),
    field('메모', area({ name:'memo', rows:2, maxlength:1000 }, competitor?.memo), true)
  ], async values => {
    await rpc('shop_price_save_competitor', { p_product_no:item.product_no, p_revision:item.revision, p_id:id, p_data:{ ...values,
      url:values.url.trim(), price:amount(values.price), shipping_fee:amount(values.shipping_fee), same_pack:values.same_pack === 'yes',
      checked_at:values.checked_at + ':00+09:00' } });
    panelTab = 'competitors';
    return '경쟁가를 저장했습니다 · ' + values.store_name;
  }, remove);
  openDialog(item.name + (competitor ? ' · 경쟁가 수정' : ' · 경쟁가 추가'), node);
}

function openApplied(item, corrects = null) {
  const id = crypto.randomUUID();
  const start = corrects?.after || item.judged.target || item;
  const price = money('price', start.price, { required:true, min:1 });
  const fee = money('shipping_fee', start.shipping_fee, { required:true });
  const expected = el('p', { class:'ppl-hint is-wide', role:'status' });
  const sync = () => {
    const units = price.value && item.cost != null && !item.has_options ? marginUnits(Number(price.value), item) : null;
    expected.textContent = '예상 마진 ' + (units == null ? '계산할 수 없음 (매입가 없음 또는 옵션 상품)' : marginText(units) + (units <= 0 ? ' · 팔아도 남지 않는 가격입니다' : ''));
  };
  price.addEventListener('input', sync);
  sync();
  openDialog(item.name + (corrects ? ' · 반영 기록 정정' : ' · 네이버에 반영함'),
    el('p', { class:'ppl-hint', text:corrects ? '이전 기록은 그대로 남고, 올바른 값을 새 기록으로 더합니다.'
      : '스마트스토어에서 가격을 먼저 저장한 뒤 실제 저장한 값을 적어 주세요. 이 기록이 네이버 가격을 바꾸지는 않습니다.' }),
    form('기록 저장', [
      el('p', { class:'is-wide' }, '현재 기록 · ' + priceText(item)),
      field('저장한 표시가 (할인 후, 원)', price), field('저장한 배송비 (원)', fee), expected,
      field('네이버 저장일', day('applied_on', corrects?.occurred_on || data.today, { required:true })),
      field(corrects ? '정정 사유' : '사유', input({ name:'reason', required:true, maxlength:500, autocomplete:'off',
        value:corrects ? '' : { loss:'손실 해소', lower:'경쟁가에 맞춰 인하' }[item.judged.verdict] || '' }))
    ], async values => {
      await rpc('shop_price_record_applied', { p_id:id, p_product_no:item.product_no, p_revision:item.revision, p_data:{ ...values,
        price:amount(values.price), shipping_fee:amount(values.shipping_fee), corrects:corrects?.id || null } });
      panelTab = 'history';
      return '반영 기록을 남겼습니다 · ' + item.name;
    }));
}

// ---- import ----------------------------------------------------------------

const SHOWN = 200;
// 읽기 → 서버 미리보기 → 저장. 입력을 바꾸면 미리보기를 버린다.
function openImport({ title, hint, control, read, name, describe }) {
  let ready = null;
  const preview = el('div', { class:'is-wide' });
  const node = form('미리보기', [el('p', { class:'ppl-hint is-wide', text:hint }), control, preview], async () => {
    if (ready) {
      const { rows, token, saved } = ready;
      try { await rpc(name, { p_rows:rows, p_token:token }); }
      catch (error) {
        if (/ERP_SHOP_(PREVIEW_STALE|IMPORT_INVALID)/.test(String(error?.message))) reset();
        throw error;
      }
      return saved;
    }
    const { error, rows } = await read();
    if (error || !rows.length) { preview.replaceChildren(el('p', { class:'ppl-error', role:'alert', text:error || '읽을 내용이 없습니다.' })); return ''; }
    const valid = rows.filter(row => row.data);
    const result = valid.length ? await rpc(name, { p_rows:valid.map(row => row.data) }) : { rows:[] };
    valid.forEach((row, index) => Object.assign(row, result.rows[index]));
    const list = rows.map(row => row.error ? { ...row, status:'error', error:ERRORS[row.error] || row.error } : row);
    const labels = { error:'오류', changed:'변경', new:'신규', same:'동일' };
    const of = status => list.filter(row => row.status === status);
    const counts = Object.keys(labels).reverse().map(key => `${labels[key]} ${of(key).length}`).join(' · ')
      + (result.missing ? ` · 이번 목록에 없음 ${result.missing}` : '');
    const shown = ['error','changed','new'].flatMap(of);
    const work = of('changed').length + of('new').length;
    preview.replaceChildren(el('p', { role:'status' }, el('strong', { text:`총 ${list.length}건 · ${counts}` })),
      of('error').length ? el('p', { class:'ppl-error', text:'오류를 고친 뒤 다시 확인해 주세요. 오류가 있으면 아무것도 저장하지 않습니다.' }) : '',
      shown.length ? el('ul', { class:'ppl-list shp-preview', tabindex:'0', 'aria-label':'가져올 내용' }, ...shown.slice(0, SHOWN).map(row => el('li', {},
        el('span', { class:'ppl-badge ' + ({ error:'is-warn', changed:'is-lower' }[row.status] || ''), text:labels[row.status] }),
        el('strong', { text:row.name }), el('small', { class:row.status === 'error' ? 'is-late' : '', text:row.error ? `${row.number}번째 · ${row.error}` : describe(row) })))) : '',
      shown.length > SHOWN ? el('p', { class:'ppl-hint', text:`외 ${shown.length - SHOWN}건` }) : '');
    if (!of('error').length) {
      ready = { rows:valid.map(row => row.data), token:result.token, saved:`저장했습니다 · ${counts}` };
      node.submit.textContent = work ? `${list.length}건 모두 저장` : '확인한 목록으로 저장';
    }
    return '';
  });
  function reset() {
    ready = null;
    node.submit.textContent = '미리보기';
    preview.replaceChildren();
  }
  node.addEventListener('input', reset);
  node.addEventListener('change', reset);
  openDialog(title, node);
}

function importProducts() {
  const file = input({ type:'file', name:'file', required:true, accept:'.csv,text/csv' });
  openImport({ title:'상품목록 가져오기', control:field('상품목록 CSV 파일', file, true), name:'shop_price_import',
    hint:'스마트스토어센터 상품 조회/수정에서 내려받은 CSV를 고르세요. 매입가·경쟁가·메모는 바뀌지 않고, 파일에 없는 상품은 지우지 않습니다.',
    read:async () => readProducts(await file.files[0].text()),
    describe:row => row.status === 'new' ? priceText(row.data)
      : [...changes(row.before, Object.fromEntries(Object.keys(row.before).map(key => [key, row.data[key]]))),
        row.applied && `${row.applied.on}에 반영했다고 적은 ${priceText(row.applied)}와 다릅니다. 파일이 최신인지 확인하세요.`].filter(Boolean).join(' · ') });
}

function importCosts() {
  const text = area({ name:'rows', rows:7, required:true, spellcheck:'false', placeholder:'상품번호\t매입가\t출처\t확인일' });
  openImport({ title:'매입가 붙여넣기', control:field('표에서 복사한 내용', text, true), name:'shop_price_import_costs',
    hint:'상품번호, 매입가, 출처, 확인일 4열을 표에서 복사해 붙여넣으세요. 매입가는 판매 1단위 기준입니다.',
    read:async () => ({ rows:readCosts(text.value, data.today) }),
    describe:row => row.status === 'new' ? `${won(row.data.cost)} · ${row.data.cost_source} · ${row.data.cost_on}` : changes(row.before, row.data).join(' · ') });
}
