// 바로물류 영업. 권한과 입력 검증은 baro_seller_* RPC가 최종 책임진다.
import { ui } from './erp-parent-pipeline.mjs';
import { KINDS, STAGES, readSheet, urlOk } from './erp-baro-import.mjs';

const { el, button, field, input, area, select, segments, marker, shiftDate } = ui;
const ORDER = Object.keys(STAGES);
const STATUSES = Object.freeze({ active:'진행', hold:'보류', excluded:'제외·거절' });
const CHANNELS = Object.freeze({ talktalk:'톡톡', email:'이메일', instagram:'인스타', phone:'전화', kakao:'카카오', other:'기타' });
const DIRECTIONS = Object.freeze({ out:'보낸 활동', in:'받은 활동' });
const GROUPS = Object.freeze({ due:'오늘 연락할 곳', reply:'답장 온 곳', fresh:'새로 찾은 곳', active:'진행 중', paused:'보류·제외', all:'전체' });
const ERRORS = Object.freeze({
  ERP_FORBIDDEN:'이 기능을 사용할 권한이 없습니다.',
  ERP_NOT_FOUND:'스토어를 찾을 수 없습니다. 창을 닫고 새로 조회해 주세요.',
  ERP_REVISION_CONFLICT:'다른 화면에서 변경되었습니다. 입력은 그대로 두었습니다. 창을 닫고 새로 조회한 뒤 다시 입력해 주세요.',
  ERP_REQUEST_REUSE:'이 입력은 이미 다른 내용으로 저장되었습니다. 창을 닫고 기록을 확인해 주세요.',
  ERP_BARO_DUPLICATE:'이미 등록된 스토어입니다. 목록에서 스토어명이나 주소로 찾아 주세요.',
  ERP_BARO_URL_INVALID:'주소는 http 또는 https로 시작하는 웹 주소만 넣을 수 있습니다.',
  ERP_BARO_STORE_UNKNOWN:'스토어를 구분할 수 없는 네이버 주소입니다. 스토어 첫 화면 주소를 넣어 주세요.',
  ERP_BARO_REASON_REQUIRED:'보류나 제외·거절 사유를 입력해 주세요.',
  ERP_BARO_IMPORT_INVALID:'오류가 있는 행이 있어 아무것도 저장하지 않았습니다. 미리보기를 다시 확인해 주세요.',
  ERP_INVALID_INPUT:'입력값을 확인해 주세요. 활동 날짜와 확인일은 오늘까지만 넣을 수 있습니다.'
});
const errorText = error => ERRORS[String(error?.message || error || '').match(/ERP_[A-Z_]+/)?.[0]]
  || '처리하지 못했습니다. 입력은 그대로 있습니다. 연결을 확인하고 다시 시도해 주세요.';

const contactable = item => item.status === 'active' && !item.opt_out;
export const inGroup = (item, group, today) => ({
  due:contactable(item) && Boolean(item.next_on) && item.next_on <= today,
  reply:contactable(item) && item.stage === 'reply',
  fresh:contactable(item) && item.stage === 'candidate',
  active:item.status === 'active', paused:item.status !== 'active', all:true
})[group];

export function matches(item, { search = '', kind, priority, stage, verified } = {}) {
  if ((kind && item.kind !== kind) || (priority && item.priority !== priority) || (stage && item.stage !== stage)
    || (verified && item.verified !== (verified === 'yes'))) return false;
  const words = search.trim().toLowerCase();
  return !words || [item.name, item.store_url, item.products, item.fit_reason, item.pitch, item.memo, KINDS[item.kind]]
    .some(value => String(value || '').toLowerCase().includes(words));
}

export const sortSellers = (items, today) => [...items].sort((a, b) =>
  Number(inGroup(b, 'due', today)) - Number(inGroup(a, 'due', today))
  || (contactable(a) && a.next_on || '9999').localeCompare(contactable(b) && b.next_on || '9999')
  || a.priority.localeCompare(b.priority) || a.name.localeCompare(b.name, 'ko'));

let root = null, data = null, group = 'active', criteria = {}, selectedId = null, panelTab = 'activity', mobileList = null;
let dialog = null, dirty = false, saving = false, outdated = false;

export function hasUnsavedChanges() { return Boolean(root?.isConnected && dialog?.isConnected && (dirty || saving)); }

const rpc = (name, params) => window.TaejangApp.rpc(name, params);
const dateText = value => value.slice(0, 4) === data.today.slice(0, 4) ? `${Number(value.slice(5, 7))}.${Number(value.slice(8, 10))}` : value;
const link = (label, href, name, kind = 'button button-quiet ppl-log') => href && urlOk(href) ? el('a', { class:kind, href, target:'_blank',
  rel:'noopener noreferrer', text:label, 'aria-label':`${name} ${label} (새 창)` }) : null;
const stop = text => el('p', { class:'brs-stop is-wide', role:'note', text });

export async function mountBaroSellers(container) {
  ui.loadStyle();
  if (!document.querySelector('link[data-baro-sellers-style]')) {
    document.head.append(el('link', { rel:'stylesheet', href:'/app/assets/erp-baro-sellers.css', 'data-baro-sellers-style':true }));
  }
  root = el('section', { class:'dashboard-section ppl brs', 'aria-label':'바로물류 영업' });
  data = null; group = 'active'; criteria = {}; selectedId = null; panelTab = 'activity'; mobileList = null;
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
  target.replaceChildren(el('p', { role:'status', text:'영업 목록을 불러오는 중…' }));
  try {
    const list = await rpc('baro_seller_list', {});
    if (target !== root || !target.isConnected) return;
    data = list;
    render(true);
    const board = target.querySelector('.ppl-table');
    if (board) board.scrollTop = top;
  } catch (error) {
    if (target !== root || !target.isConnected) return;
    data = null;
    target.replaceChildren(el('p', { role:'alert', class:'ppl-error', text:String(error?.message || '').includes('ERP_FORBIDDEN')
      ? ERRORS.ERP_FORBIDDEN : '영업 목록을 불러오지 못했습니다.' }), button('다시 시도', () => void refresh()));
  }
  target.style.minHeight = '';
}

function render(keep = false) {
  root.replaceChildren(
    el('header', { class:'ppl-head' },
      el('p', { class:'ppl-summary', text:`${data.today} 기준 · 전체 ${data.items.length}곳 · 연락 전에 상대의 사전 동의를 확인하세요.` }),
      el('div', { class:'ppl-actions' },
        button('스토어 추가', () => openSeller(null), { kind:'button' }), button('시트에서 가져오기', openImport))),
    filters(), el('div', { class:'ppl-results' }));
  renderResults(keep);
}

function filters() {
  const count = () => ['kind','priority','stage','verified'].filter(key => criteria[key]).length;
  const choice = (label, key, options) => {
    const control = select(key, options, criteria[key] || '');
    control.addEventListener('change', () => { criteria[key] = control.value; updateLabel(); renderResults(); });
    return field(label, control);
  };
  const query = input({ type:'search', name:'search', value:criteria.search || '', placeholder:'스토어·상품·메모 검색', 'aria-label':'검색어' });
  const search = () => { if (criteria.search !== query.value) { criteria.search = query.value; renderResults(); } };
  query.addEventListener('input', event => { if (!event.isComposing) search(); });
  query.addEventListener('compositionend', search);
  const toggle = button('세부 필터', () => {
    advanced.hidden = !advanced.hidden;
    toggle.setAttribute('aria-expanded', String(!advanced.hidden));
  }, { 'aria-controls':'brs-filters', 'aria-expanded':String(count() > 0) });
  function updateLabel() { toggle.textContent = count() ? `세부 필터 · ${count()}개 적용` : '세부 필터'; }
  const advanced = el('div', { class:'ppl-filters', id:'brs-filters', hidden:!count() },
    choice('유형', 'kind', [['','전체 유형'], ...Object.entries(KINDS)]),
    choice('우선순위', 'priority', [['','전체'],['A','A'],['B','B'],['C','C']]),
    choice('단계', 'stage', [['','전체 단계'], ...Object.entries(STAGES)]),
    choice('확인 상태', 'verified', [['','전체'],['yes','확인됨'],['no','확인 필요']]));
  updateLabel();
  return el('div', { class:'ppl-search' }, query, toggle,
    button('초기화', () => { criteria = {}; group = 'active'; render(); root.querySelector('[name=search]').focus(); }), advanced);
}

// keep는 저장 뒤 다시 그릴 때만 쓴다. 조건에서 빠진 스토어도 오른쪽에 그대로 둔다.
function renderResults(keep = false) {
  const found = data.items.filter(item => matches(item, criteria));
  const inside = key => found.filter(item => inGroup(item, key, data.today));
  const list = sortSellers(inside(group), data.today);
  const dropped = keep && selectedId && !list.some(item => item.id === selectedId) && data.items.find(item => item.id === selectedId);
  const panel = el('aside', { class:'ppl-panel', tabindex:'-1', 'aria-label':'선택 스토어' });
  const board = el('div', { class:'ppl-table', style:'--ppl-stages:' + ORDER.length });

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
    const changed = panel.dataset.seller !== item.id;
    const current = board.querySelector('.is-selected');
    current?.classList.remove('is-selected');
    current?.querySelector('.ppl-pick').setAttribute('aria-pressed', 'false');
    if (selectedId !== item.id) panelTab = 'activity';
    selectedId = panel.dataset.seller = item.id;
    const chosen = board.querySelector(`[data-seller="${item.id}"]`);
    chosen?.classList.add('is-selected');
    chosen?.querySelector('.ppl-pick').setAttribute('aria-pressed', 'true');
    const mobile = getComputedStyle(panel).getPropertyValue('--ppl-mobile').trim() === '1';
    if (!mobile || mobileList?.id !== item.id) mobileList = null;
    if (scroll && mobile) {
      const scrolls = [];
      for (let node = root.parentElement; node; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight) scrolls.push([node, node.scrollTop]);
      }
      mobileList = { id:item.id, top:board.scrollTop, scrolls };
    }
    panel.classList.toggle('is-detail', Boolean(mobileList));
    if (changed) void showPanel(panel, item, returnToList);
    if (mobileList) {
      panel.focus({ preventScroll:true });
      panel.scrollIntoView({ block:'start' });
    }
  }

  board.append(el('div', { class:'ppl-line ppl-labels', 'aria-hidden':'true' },
    ...['스토어명', ...Object.values(STAGES), '다음 연락일'].map(text => el('span', { text }))),
  ...list.map(item => row(item, () => choose(item, true), key => { choose(item, false); openStage(item, key); })));

  const groupButton = ([key, label]) => {
    const control = button(label, () => {
      group = key;
      renderResults();
      root.querySelector(`[data-group="${key}"]`).focus({ preventScroll:true });
    }, { kind:'ppl-group', 'data-group':key, 'aria-pressed':String(group === key) });
    control.append(el('b', { text:inside(key).length }));
    return control;
  };
  root.querySelector('.ppl-results').replaceChildren(
    el('div', { class:'ppl-groups', role:'group', 'aria-label':'요약과 목록 구분' }, ...Object.entries(GROUPS).map(groupButton)),
    el('div', { class:'ppl-desk' },
      el('div', { class:'ppl-left' },
        el('div', { class:'ppl-bar' },
          el('strong', { role:'status', text:`${GROUPS[group]} · ${list.length}곳` }),
          el('span', { class:'ppl-key' }, ...[['confirmed','지난 단계'],['progress','현재'],['none','남음']].map(([state, text]) =>
            el('span', {}, marker(state), text)))),
        dropped && el('p', { class:'ppl-hint ppl-dropped' }, dropped.name + ' · 저장 후 현재 목록 조건에서 빠졌습니다. ',
          button('스토어 정보 보기', () => choose(dropped, true), { class:'ppl-log' })),
        list.length ? board : el('p', { class:'ppl-empty', text:data.items.length ? '표시할 스토어가 없습니다.'
          : '아직 등록한 스토어가 없습니다. 스토어를 추가하거나 시트에서 가져오세요.' }),
        el('details', { class:'ppl-help' }, el('summary', { text:'사용법' }),
          el('p', { text:'표의 동그라미나 스토어 창의 진행 단계를 누르면 단계를 바로 바꾸고, 보류나 제외·거절도 같은 창에서 정합니다. 오늘 연락할 곳에는 다음 연락일이 오늘이거나 지난 스토어가 나옵니다.' }),
          el('p', { text:'수신거부·보류·제외 스토어는 오늘 연락할 곳, 답장 온 곳, 새로 찾은 곳에서 빠집니다. 이 화면은 메시지를 보내지 않습니다.' }))),
      (list.length > 0 || dropped) && panel));
  if (dropped) choose(dropped, false);
  else if (list.length) choose(list.find(item => item.id === selectedId) || list[0], false);
  else { selectedId = null; mobileList = null; }
}

function stageState(item, key) {
  const at = ORDER.indexOf(item.stage), index = ORDER.indexOf(key);
  if (index > at) return 'none';
  return index < at || index === ORDER.length - 1 ? 'confirmed' : 'progress';
}
const verifiedText = item => item.verified ? '확인됨' : '확인 필요';
const dueClass = item => !item.next_on || !contactable(item) ? '' : item.next_on < data.today ? 'is-late' : item.next_on === data.today ? 'is-today' : '';

function row(item, onselect, onstage) {
  const info = [item.status !== 'active' && STATUSES[item.status], item.priority, KINDS[item.kind], verifiedText(item)].filter(Boolean).join(' · ');
  // 행 전체는 선택 영역이고, 단계 동그라미와 링크는 각각 따로 누른다.
  return el('div', { class:'ppl-line ppl-item', role:'group', 'data-seller':item.id, 'aria-label':item.name,
    onclick:event => { if (!event.target.closest('.ppl-phase,a')) onselect(); } },
  el('button', { type:'button', class:'ppl-who ppl-pick', 'aria-pressed':'false',
    'aria-label':[item.name, info, item.opt_out && '수신거부'].filter(Boolean).join(' · ') },
  el('span', { class:'brs-name' }, el('b', { text:item.name, title:item.name }), item.opt_out && el('span', { class:'ppl-badge is-warn', text:'수신거부' })),
  el('small', { title:info, text:info })),
  // 좁은 화면에서는 7칸 대신 현재 단계 하나만 보여 준다.
  el('span', { class:'ppl-stage-now' }, el('span', { class:'ppl-badge', text:STAGES[item.stage] })),
  ...ORDER.map(key => {
    const state = stageState(item, key);
    const title = `${STAGES[key]} · ${item.stage === key ? '현재 단계' : state === 'confirmed' ? '지난 단계' : '남은 단계'}`;
    return el('button', { type:'button', class:'ppl-phase', 'data-stage':key, title, 'aria-label':`${item.name} ${title} · 단계 변경`,
      onclick:() => onstage(key) }, marker(state), el('small', { text:STAGES[key] }));
  }),
  el('div', { class:'ppl-when' }, el('b', { class:dueClass(item), text:item.next_on ? dateText(item.next_on) : '—' }),
    el('div', { class:'brs-links' }, link('스토어', item.store_url, item.name, 'brs-link'), link('문의', item.inquiry_url, item.name, 'brs-link'))));
}

const stepRow = item => el('div', { class:'ppl-steps', role:'group', 'aria-label':'진행 단계' }, ...ORDER.map(key => {
  const state = stageState(item, key);
  return el('button', { type:'button', class:'is-' + state, 'data-step':key,
    'aria-label':`${STAGES[key]} · ${item.stage === key ? '현재 단계' : state === 'confirmed' ? '지난 단계' : '남은 단계'} · 단계 변경`,
    onclick:() => openStage(item, key) }, marker(state), el('span', { text:STAGES[key] }));
}));

async function showPanel(panel, selected, returnToList) {
  const back = button('목록으로', returnToList, { class:'ppl-return ppl-log' });
  const loading = el('p', { role:'status', text:'스토어 정보를 불러오는 중…' });
  panel.replaceChildren(back, loading);
  panel.scrollTop = 0;
  let detail;
  try { detail = await rpc('baro_seller_detail', { p_id:selected.id }); }
  catch {
    if (loading.isConnected) panel.replaceChildren(back, el('p', { role:'alert', text:'스토어 정보를 불러오지 못했습니다.' }),
      button('다시 시도', () => showPanel(panel, selected, returnToList)));
    return;
  }
  if (!loading.isConnected) return;
  const item = detail.seller;
  const panes = { activity:history(detail.activities), info:facts(item) };
  const labels = { activity:`활동 이력 ${detail.activities.length}`, info:'스토어 정보' };
  const tabs = el('div', { class:'ppl-switch', role:'group', 'aria-label':'스토어 업무' },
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
  panel.replaceChildren(...[
    el('div', { class:'ppl-panel-head' }, el('h3', { text:item.name }),
      el('span', { class:'ppl-badges' }, item.status !== 'active' && el('span', { class:'ppl-badge is-warn', text:STATUSES[item.status] }),
        el('span', { class:'ppl-badge', text:STAGES[item.stage] })), back),
    el('p', { class:'ppl-meta', text:[`우선순위 ${item.priority}`, KINDS[item.kind],
      verifiedText(item) + (item.verified_on ? ` (${item.verified_on})` : '')].join(' · ') }),
    item.opt_out && stop('수신거부한 스토어입니다. 연락하지 마세요.'),
    item.status !== 'active' && el('p', { class:'ppl-hint', text:`${STATUSES[item.status]} 사유 · ${item.status_note}` }),
    stepRow(item),
    el('section', { class:'ppl-todo' },
      el('details', {}, el('summary', { title:item.pitch }, el('strong', { text:'다음 연락' }),
        el('b', { class:dueClass(item), text:item.next_on ? dateText(item.next_on) : '날짜 미정' }), el('span', { class:'ppl-one', text:item.pitch })),
      el('p', { text:item.pitch || '제안 포인트가 아직 없습니다.' })),
      el('div', { class:'ppl-actions' }, button(item.next_on ? '날짜 변경' : '날짜 정하기', () => openNext(item), { kind:'ppl-link' }))),
    el('div', { class:'ppl-tools brs-tools' },
      button('+ 활동 기록', () => openActivity(item), { kind:'button', class:'ppl-log', 'aria-label':item.name + ' 활동 기록' }),
      link('스토어 열기', item.store_url, item.name), link('문의 페이지 열기', item.inquiry_url, item.name),
      button('정보 수정', () => openSeller(item), { class:'ppl-log' })),
    tabs, ...Object.values(panes)].filter(Boolean));
}

function facts(item) {
  const address = value => urlOk(value) ? el('a', { href:value, target:'_blank', rel:'noopener noreferrer', text:value }) : value;
  const rows = [['제안 포인트', item.pitch], ['주요 상품', item.products], ['맞는 이유', item.fit_reason],
    ['스토어 주소', item.store_url && address(item.store_url)],
    ...item.evidence_urls.map((value, index) => ['근거 주소' + (item.evidence_urls.length > 1 ? ` ${index + 1}` : ''), address(value)]),
    ['문의 경로', item.inquiry_label], ['문의 주소', item.inquiry_url && address(item.inquiry_url)],
    ['확인 상태', verifiedText(item)], ['확인일', item.verified_on], ['메모', item.memo]].filter(([, value]) => value);
  return el('dl', { class:'ppl-facts' }, ...rows.flatMap(([term, value]) => [el('dt', { text:term }), el('dd', {}, value)]));
}

function history(activities) {
  if (!activities.length) return el('p', { class:'ppl-empty', text:'아직 기록이 없습니다.' });
  const days = new Map();
  for (const entry of activities) days.set(entry.occurred_on, [...(days.get(entry.occurred_on) || []), entry]);
  return el('div', { class:'ppl-timeline' }, ...Array.from(days, ([day, entries]) => el('section', {}, el('ul', {},
    ...entries.map((entry, index) => el('li', { class:'ppl-event' },
      index === 0 && el('time', { datetime:day, text:day }),
      el('strong', { text:`${CHANNELS[entry.channel]} · ${DIRECTIONS[entry.direction]}` }),
      el('p', { text:entry.content }),
      entry.result && el('small', { class:'ppl-result', text:'결과 · ' + entry.result }),
      el('small', { text:'기록 · ' + entry.recorded_by })))))));
}

// ---- dialogs ---------------------------------------------------------------

function openDialog(title, ...children) {
  closeDialog(true);
  dialog = el('dialog', { class:'ppl-dialog', 'aria-labelledby':'brs-dialog-title' },
    el('div', { class:'ppl-dialog-head' }, el('h3', { id:'brs-dialog-title', text:title }), button('닫기', () => closeDialog())),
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

// The form stays open with its input until the server confirms the write.
function form(label, fields, save, focusAfter) {
  const message = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const submit = el('button', { type:'submit', class:'button', text:label });
  const node = el('form', { class:'ppl-form' }, ...fields, message, el('div', { class:'ppl-form-actions' }, submit));
  node.addEventListener('input', () => { dirty = true; });
  node.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    const target = root;
    const values = Object.fromEntries(new FormData(node));
    saving = true; message.hidden = true; node.inert = true;
    try {
      const text = await save(values);
      if (target !== root || !target.isConnected) return;
      saving = false; outdated = false;
      closeDialog(true);
      await refresh();
      if (target !== root || !target.isConnected || !data) return;
      toast(text + (root.querySelector('.ppl-dropped') ? ' · 현재 목록에서는 빠졌습니다' : ''));
      // 휴대폰 상세에서는 목록이 숨겨져 있으므로 보이는 곳으로 돌아간다.
      [root.querySelector(`[data-seller="${selectedId}"] ${focusAfter}`), root.querySelector('.ppl-dropped button'), root.querySelector('.ppl-panel')]
        .find(node => node?.checkVisibility())?.focus({ preventScroll:true });
    } catch (error) {
      if (target !== root || !target.isConnected) return;
      saving = false; node.inert = false;
      outdated ||= /ERP_REVISION_CONFLICT|ERP_REQUEST_REUSE|ERP_NOT_FOUND/.test(String(error?.message));
      message.textContent = errorText(error);
      message.hidden = false;
      submit.focus();
    }
  });
  return node;
}

const quickDates = control => el('div', { class:'ppl-quick' }, ...[['오늘',0],['내일',1],['3일 뒤',3],['1주 뒤',7],['2주 뒤',14],['30일 뒤',30]]
  .map(([label, offset]) => button(label, () => {
    control.value = shiftDate(data.today, offset);
    control.dispatchEvent(new Event('input', { bubbles:true }));
  }, { class:'ppl-log' })));

const FIELDS = ['name','kind','priority','store_url','products','fit_reason','evidence_urls','inquiry_label','inquiry_url',
  'pitch','verified','verified_on','next_on','opt_out','memo'];
const saveSeller = (item, changes) => rpc('baro_seller_save', { p_id:item.id, p_revision:item.revision,
  p_data:{ ...Object.fromEntries(FIELDS.map(key => [key, item[key]])), ...changes } });

function openNext(item) {
  const on = input({ type:'date', name:'next_on', value:item.next_on });
  openDialog(`${item.name} · 다음 연락일`,
    item.opt_out && stop('수신거부한 스토어라 날짜를 정해도 연락할 곳에 나오지 않습니다.'),
    form('저장', [field('다음 연락일 (비우면 미정)', on), quickDates(on)], async values => {
      await saveSeller(item, { next_on:values.next_on || null });
      return `저장했습니다 · ${item.name}`;
    }, '.ppl-pick'));
}

function openStage(item, key) {
  const stages = segments('단계', 'stage', Object.entries(STAGES), key);
  stages.style.setProperty('--ppl-options', 4);
  const states = segments('상태', 'status', [['active','진행'],['hold','보류','나중에 다시 연락'],['excluded','제외·거절','더 제안하지 않음']], item.status);
  const reason = input({ name:'reason', maxlength:1000, value:item.status_note });
  const reasonField = field('보류·제외 사유', reason, true);
  function sync() {
    reason.required = states.querySelector(':checked').value !== 'active';
    reasonField.hidden = !reason.required;
  }
  states.addEventListener('change', sync);
  sync();
  openDialog(`${item.name} · 단계`,
    el('p', { class:'ppl-hint', text:`저장된 단계는 ${STAGES[item.stage]}, 상태는 ${STATUSES[item.status]}입니다.` }),
    form('저장', [stages, states, reasonField], async values => {
      await rpc('baro_seller_save_stage', { p_id:item.id, p_revision:item.revision, p_stage:values.stage, p_status:values.status, p_reason:values.reason });
      return ['저장했습니다', item.name, STAGES[values.stage], values.status !== 'active' && STATUSES[values.status]].filter(Boolean).join(' · ');
    }, `[data-stage="${key}"]`));
}

const choices = (label, name, options, value) => el('fieldset', { class:'ppl-channels is-wide' }, el('legend', { text:label }),
  ...options.map(([key, text]) => el('label', {}, input({ type:'radio', name, value:key, required:true, checked:key === value }), el('span', { text }))));
const check = (name, text, checked) => el('label', { class:'brs-check is-wide' }, input({ type:'checkbox', name, value:'yes', checked }), el('span', { text }));

function openActivity(item) {
  const id = crypto.randomUUID();
  const later = item.next_on && item.next_on > data.today;
  const plan = choices('다음 연락', 'plan', [['3','3일 뒤'],['7','1주 뒤'],['custom','직접 선택'],
    later ? ['keep',`${dateText(item.next_on)} 유지`] : ['none','정하지 않음']], later ? 'keep' : item.next_on ? '' : 'none');
  const on = input({ type:'date', name:'next_on' });
  const onField = field('다음 연락일', on, true);
  const refused = check('opt_out', '상대가 연락을 원하지 않음 · 수신거부로 표시', false);
  function sync() {
    plan.disabled = refused.querySelector('input').checked;
    on.required = !plan.disabled && plan.querySelector(':checked')?.value === 'custom';
    onField.hidden = !on.required;
  }
  plan.addEventListener('change', sync);
  refused.addEventListener('change', sync);
  sync();
  const node = form('기록 저장', [
    choices('경로', 'channel', Object.entries(CHANNELS)),
    item.opt_out && stop('수신거부한 스토어입니다. 연락하지 말고, 이미 있었던 일만 기록하세요.'),
    segments('구분', 'direction', [['out','보낸 활동','접촉 단계까지 올림'],['in','받은 활동','답장 단계까지 올림']]),
    field('날짜', input({ type:'date', name:'occurred_on', required:true, max:data.today, value:data.today })),
    field('결과 (선택)', input({ name:'result', maxlength:500, placeholder:'예: 견적 요청' })),
    field('내용', area({ name:'content', required:true, rows:3, maxlength:2000 }), true),
    ...(item.opt_out ? [] : [plan, onField, refused]),
    el('p', { class:'ppl-hint is-wide', text:'기록만 남기며 메시지는 보내지 않습니다. 이미 앞선 단계는 그대로 둡니다. 개인 연락처는 적지 마세요.' })
  ], async values => {
    const next = { custom:values.next_on, keep:item.next_on, 3:shiftDate(data.today, 3), 7:shiftDate(data.today, 7) }[values.plan] || null;
    const saved = await rpc('baro_seller_record_activity', { p_id:id, p_seller_id:item.id, p_revision:item.revision, p_data:{
      occurred_on:values.occurred_on, channel:values.channel, direction:values.direction, content:values.content, result:values.result,
      next_on:next, opt_out:Boolean(values.opt_out) } });
    return `저장했습니다 · ${item.name} · ${STAGES[saved.stage]}`;
  }, '.ppl-pick');
  node.classList.add('ppl-fast');
  openDialog(`${item.name} · 활동 기록`, node);
}

function urlInput(name, value) {
  const node = input({ type:'url', name, value, maxlength:2000, placeholder:'https://' });
  node.addEventListener('input', () => node.setCustomValidity(!node.value.trim() || urlOk(node.value.trim()) ? '' : ERRORS.ERP_BARO_URL_INVALID));
  return node;
}

function openSeller(item) {
  const id = item?.id || crypto.randomUUID();
  const on = input({ type:'date', name:'next_on', value:item?.next_on });
  const evidence = area({ name:'evidence_urls', rows:3, placeholder:'한 줄에 하나씩' }, item?.evidence_urls.join('\n'));
  const addresses = () => evidence.value.split(/\s+/).filter(Boolean);
  evidence.addEventListener('input', () => evidence.setCustomValidity(addresses().length > 20 ? '근거 주소는 20개까지 넣을 수 있습니다.'
    : addresses().every(urlOk) ? '' : ERRORS.ERP_BARO_URL_INVALID));
  openDialog(item ? `${item.name} · 정보 수정` : '스토어 추가', form('저장', [
    field('스토어명', input({ name:'name', required:true, maxlength:200, pattern:'.*\\S.*', value:item?.name })),
    field('스토어 주소', urlInput('store_url', item?.store_url)),
    field('유형', select('kind', Object.entries(KINDS), item?.kind || 'other')),
    field('우선순위', select('priority', [['A','A'],['B','B'],['C','C']], item?.priority || 'B')),
    field('확인 상태', select('verified', [['no','확인 필요'],['yes','확인됨']], item?.verified ? 'yes' : 'no')),
    field('확인일', input({ type:'date', name:'verified_on', max:data.today, value:item?.verified_on })),
    field('주요 상품', input({ name:'products', maxlength:1000, value:item?.products }), true),
    field('맞는 이유', area({ name:'fit_reason', rows:3, maxlength:4000 }, item?.fit_reason), true),
    field('제안 포인트', area({ name:'pitch', rows:2, maxlength:2000 }, item?.pitch), true),
    field('근거 주소', evidence, true),
    field('문의 경로 종류', input({ name:'inquiry_label', maxlength:100, placeholder:'예: 톡톡, 자사몰 문의', value:item?.inquiry_label })),
    field('문의 페이지 주소', urlInput('inquiry_url', item?.inquiry_url)),
    field('다음 연락일', on), quickDates(on),
    check('opt_out', '수신거부 · 연락할 곳에서 뺌', item?.opt_out),
    field('메모 (개인 이메일·휴대전화 번호는 적지 마세요)', area({ name:'memo', rows:4, maxlength:12000 }, item?.memo), true)
  ], async values => {
    await saveSeller({ id, revision:item?.revision || 0 }, { ...values, evidence_urls:addresses(), verified:values.verified === 'yes',
      verified_on:values.verified_on || null, next_on:values.next_on || null, opt_out:Boolean(values.opt_out) });
    selectedId = id;
    return `저장했습니다 · ${values.name.trim()}`;
  }, '.ppl-pick'));
}

function openImport() {
  const pasted = area({ name:'rows', rows:7, required:true, spellcheck:'false', placeholder:'번호부터 확인일까지 복사해 붙여넣으세요' });
  const result = el('div', { class:'is-wide' });
  const message = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const preview = el('button', { type:'submit', class:'button button-quiet', text:'미리보기' });
  const save = button('저장', commit, { kind:'button', disabled:true });
  let ready = null, version = 0;
  const fail = text => { message.textContent = text; message.hidden = false; };
  function reset() {
    ready = null; version++;
    save.disabled = true; save.textContent = '저장';
    message.hidden = true;
    result.replaceChildren();
  }
  pasted.addEventListener('input', () => { dirty = Boolean(pasted.value.trim()); reset(); });
  const node = el('form', { class:'ppl-form' },
    el('p', { class:'ppl-hint is-wide', text:'시트의 14열(번호~확인일)을 그대로 복사하세요. 제목 줄은 있어도 됩니다. 이미 있는 스토어는 건너뛰고 덮어쓰지 않습니다.' }),
    field('붙여넣기', pasted, true), result, message, el('div', { class:'ppl-form-actions' }, preview, save));
  node.addEventListener('submit', async event => {
    event.preventDefault();
    reset();
    const current = version;
    const rows = readSheet(pasted.value);
    if (!rows.length) return fail('가져올 행이 없습니다.');
    if (rows.length > 200) return fail('한 번에 200건까지 가져올 수 있습니다.');
    const valid = rows.filter(entry => entry.data);
    preview.disabled = true;
    try {
      const checked = valid.length ? await rpc('baro_seller_import', { p_rows:valid.map(entry => entry.data), p_commit:false }) : { rows:[] };
      if (current !== version || !node.isConnected) return;
      checked.rows.forEach(({ status, error }, index) => Object.assign(valid[index], { status }, error && { error:errorText(error) }));
      showRows(rows);
      if (rows.every(entry => ['new','duplicate'].includes(entry.status)) && rows.some(entry => entry.status === 'new')) {
        ready = valid.map(entry => entry.data);
        save.disabled = false;
        save.textContent = `신규 ${rows.filter(entry => entry.status === 'new').length}건 저장`;
      }
    } catch (error) {
      if (current === version && node.isConnected) fail(errorText(error));
    } finally { preview.disabled = false; }
  });
  function showRows(rows) {
    const labels = { new:'신규', duplicate:'중복', error:'오류' };
    const status = entry => entry.status || 'error';
    const count = key => rows.filter(entry => status(entry) === key).length;
    result.replaceChildren(
      el('p', { role:'status' }, el('strong', { text:Object.entries(labels).map(([key, label]) => `${label} ${count(key)}건`).join(' · ') })),
      el('p', { class:'ppl-hint', text:count('error') ? '오류를 고쳐 다시 붙여넣어야 저장할 수 있습니다. 일부만 저장하지 않습니다.'
        : count('new') ? '신규만 등록합니다. 하나라도 실패하면 전부 취소합니다.' : '새로 등록할 스토어가 없습니다.' }),
      el('ul', { class:'ppl-list brs-preview', tabindex:'0', 'aria-label':'가져올 행' }, ...rows.map(entry => el('li', {},
        el('span', { class:'ppl-badge ' + ({ new:'is-done', error:'is-warn' }[status(entry)] || ''), text:labels[status(entry)] }),
        el('span', { text:`${entry.number}. ${entry.name}` }), entry.error && el('small', { text:entry.error })))));
  }
  async function commit() {
    if (!ready || saving) return;
    const target = root;
    saving = true; node.inert = true; message.hidden = true;
    try {
      const saved = await rpc('baro_seller_import', { p_rows:ready, p_commit:true });
      if (target !== root || !target.isConnected) return;
      saving = false;
      closeDialog(true);
      group = 'fresh'; criteria = {}; selectedId = null;
      await refresh();
      if (target !== root || !target.isConnected || !data) return;
      toast(`${saved.created}건 등록 · 중복 ${saved.duplicates}건 건너뜀`);
      root.querySelector('[data-group=fresh]').focus({ preventScroll:true });
    } catch (error) {
      if (target !== root || !target.isConnected) return;
      saving = false; node.inert = false;
      fail(errorText(error));
    }
  }
  openDialog('시트에서 가져오기', node);
  pasted.focus();
}
