// 모회사 유치 현황. 권한과 입력 검증은 erp_sales_parent_* RPC가 최종 책임진다.
export const STAGES = Object.freeze([
  { key:'contact', label:'접촉', progress:'접촉 시도', confirmed:'접촉 확인' },
  { key:'material', label:'자료 발송', progress:'준비·발송 중', confirmed:'수신·회신 확인' },
  { key:'review', label:'검토·협의', progress:'협의 중', confirmed:'검토 결과 확인' },
  { key:'verbal', label:'구두 합의', progress:'합의 협의 중', confirmed:'구두 합의 확인' },
  { key:'contract', label:'계약 완료', progress:'계약서 주고받는 중', confirmed:'계약 체결 확인', final:true },
  { key:'payment', label:'주식대금 입금', progress:'입금 대기', confirmed:'입금 확인', final:true },
  { key:'register', label:'주주명부 등재', progress:'등재 절차 중', confirmed:'등재 확인', final:true }
]);
const CHANNELS = Object.freeze({ visit:'방문', phone:'전화', mail:'메일', other:'기타' });
const STATUSES = Object.freeze({ active:'진행', hold:'보류', closed:'종료' });
export const STALE_DAYS = 14;

const kstDay = value => new Date(value).toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
export const isComplete = item => STAGES.filter(s => s.final).every(s => item.stages?.[s.key]?.state === 'confirmed');

const isMember = item => item.info_source?.includes('경남경총 회원사');
const sentPost = item => isMember(item) && item.memo?.includes('[1차 등기우편 발송 완료]');
const combinedPost = item => /\[[^\]\r\n]+ 통합 발송\]/.test(item.memo);
const pendingPost = item => sentPost(item) && item.stages?.material?.state !== 'confirmed' && !(item.kind_counts?.reply > 0);
const postStatus = item => pendingPost(item) ? (item.kind_counts?.report ? '회신 미확인 · 수신 여부는 활동에서 확인' : '등기 수신·회신 미확인')
  : item.stages?.material?.state === 'confirmed' ? '자료 단계 확인됨 · 등기 수신 여부 별도 확인'
  : '회신 기록 있음 · 등기 수신 여부 별도 확인';

export function attention(item, today) {
  if (item.status !== 'active' || isComplete(item)) return [];
  const reasons = [];
  if (!item.last_contact_at) reasons.push(sentPost(item) ? '직접 대화 기록 없음' : '접촉 기록 없음');
  else {
    const days = daysBetween(kstDay(item.last_contact_at), today);
    if (days >= STALE_DAYS) reasons.push(`${days}일 접촉 없음`);
  }
  if (!String(item.next_action || '').trim()) reasons.push('다음 행동 없음');
  return reasons;
}

export function sortItems(items, today) {
  const rank = item => item.status !== 'active' ? 4 : isComplete(item) ? 3
    : pendingPost(item) && !item.last_contact_at && (!item.next_action_on || item.next_action_on > today) ? 2
    : attention(item, today).length ? 0 : 1;
  const contact = item => item.last_contact_at ? Date.parse(item.last_contact_at) : 0;
  return [...items].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? contact(a) - contact(b) : 0)
    || String(a.next_action_on || '9999').localeCompare(String(b.next_action_on || '9999'))
    || a.name.localeCompare(b.name, 'ko'));
}

const KINDS = { introduction:'소개', contact:'접촉', report:'보고', first_material:'1차 자료 발송', followup:'후속 연락', reply:'회신', meeting:'미팅', handoff:'인계' };
const JOBS = { unknown:'미확인', fulfilled:'고용 충족', shortfall:'고용 미달' };
const DUE = { late:'기한 지남', today:'오늘', planned:'예정', unknown:'미정' };
export const supportsCrm = list => list?.crm_version === 2;
const crm = () => supportsCrm(data);
const shiftDate = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
const stale = (item, today) => !item.verified_on || daysBetween(item.verified_on, today) >= 90;
const sizeLabel = item => item.employee_count == null ? '규모 미상' : `${item.employee_count.toLocaleString('ko-KR')}명`;

export function schedule(item, today) {
  if (item.status === 'closed' || (item.status === 'active' && isComplete(item))) return null;
  const dates = [item.next_action_on];
  const reminders = [];
  if (item.status === 'hold') {
    if (item.provider_end_on) {
      const alarm = shiftDate(item.provider_end_on, -30);
      const contacted = item.last_contact_at && kstDay(item.last_contact_at) >= alarm;
      if (!contacted) dates.push(alarm);
      reminders.push(`${item.provider || '타사'} ${item.provider_end_on} 만료 · ${contacted ? '재접촉 완료' : alarm + '부터 재접촉'}`);
    }
    if (item.employment_status === 'fulfilled') {
      const check = item.next_action_on || (item.verified_on && shiftDate(item.verified_on, 90));
      dates.push(check);
      reminders.push(`고용 충족 여부 재확인${check ? ' · ' + check : ' 날짜 지정 필요'}`);
    }
    if (item.recontact_condition) reminders.push(item.recontact_condition);
  }
  const on = dates.filter(Boolean).sort()[0];
  return { on, due:!on ? 'unknown' : on < today ? 'late' : on === today ? 'today' : 'planned', reminders };
}

export function matchesCompany(item, today, { size, refresh, search, role, due, untouched, mailing }) {
  if (mailing === 'members' && !isMember(item)) return false;
  if (mailing === 'sent' && !sentPost(item)) return false;
  if (mailing === 'pending' && !pendingPost(item)) return false;
  if (untouched && (item.last_contact_at || Number(item.contact_count) > 0)) return false;
  if (size === 'large' && !(item.employee_count >= 100)) return false;
  if (size === 'unknown' && item.employee_count != null) return false;
  if (refresh && !stale(item, today)) return false;
  if (due && schedule(item, today)?.due !== due) return false;
  const fields = { owner:[item.owner], referrer:[item.referrer], performer:item.salespeople || [] };
  const values = fields[role] || [item.name, item.info_source, item.counterpart, ...(item.people || []), ...Object.values(fields).flat()];
  return values.some(value => String(value || '').toLowerCase().includes((search || '').trim().toLowerCase())) || !search?.trim();
}

export function totals(items) {
  return items.reduce((sum, i) => ({
    companies:sum.companies + 1, contacts:sum.contacts + Number(i.contact_count || 0),
    people:sum.people + Number(i.contact_people || 0)
  }), { companies:0, contacts:0, people:0 });
}

const ERRORS = Object.freeze({
  ERP_FORBIDDEN:'이 기능을 사용할 권한이 없습니다.',
  ERP_REVISION_CONFLICT:'다른 화면에서 변경되었습니다. 입력은 그대로 두었습니다. 창을 닫고 새로 조회한 뒤 다시 입력해 주세요.',
  ERP_PARENT_DUPLICATE:'같은 회사 이름이나 거래처가 이미 등록되어 있습니다.',
  ERP_PARENT_EVIDENCE_REQUIRED:'확인됨은 오늘까지의 날짜와 근거 메모가 모두 필요합니다.',
  ERP_PARENT_REASON_REQUIRED:'보류·종료 사유를 입력해 주세요.',
  ERP_REQUEST_REUSE:'이 입력은 이미 다른 내용으로 저장되었습니다. 창을 닫고 기록을 확인해 주세요.',
  ERP_DOCUMENT_LINK_FORBIDDEN:'월간 용역 서류 권한이 있어야 등재할 수 있습니다.',
  ERP_PARENT_REGISTERED_LOCKED:'월간 용역 서류에 등재된 회사입니다. 완료 3단계와 연결 거래처는 되돌릴 수 없습니다.',
  ERP_PARENT_ALREADY_REGISTERED:'이미 다른 값으로 등재된 회사입니다. 창을 닫고 등재 내용을 확인해 주세요.',
  ERP_PARENT_NOT_COMPLETE:'진행 중인 회사의 계약·입금·주주명부 등재가 모두 확인돼야 등재할 수 있습니다.',
  ERP_PARENT_PARTY_REQUIRED:'먼저 정보 수정에서 기존 거래처를 연결해 주세요.',
  ERP_PARENT_PARTY_LINKED:'이 거래처는 이미 다른 월간 용역 서류 회사에 연결돼 있습니다. 거래처 정보를 확인해 주세요.',
  ERP_PARENT_CLIENT_DUPLICATE:'같은 약칭이나 법인명이 이미 등재돼 있습니다.',
  ERP_PARENT_SEQUENCE_TAKEN:'이미 쓰는 문서 순번입니다. 다른 번호를 입력해 주세요.',
  ERP_PARENT_SHARE_EXCEEDED:'기존 회사와 합친 지분이 100%를 넘습니다.',
  ERP_PARENT_START_PAST:'시작 월은 이번 달부터 선택할 수 있습니다.',
  ERP_PARENT_MONTH_LOCKED:'시작 월 이후에 확정했거나 발송이 진행된 서류가 있습니다. 그다음 달부터 선택해 주세요.',
  ERP_PARENT_REGISTER_INVALID:'등재 값을 확인해 주세요. 약칭은 20자, 법인명은 40자 이내이며 약칭에는 파일 이름에 쓸 수 없는 문자를 넣을 수 없습니다.',
  ERP_INVALID_INPUT:'입력값을 확인해 주세요. 접촉 일시는 지금 이전이어야 합니다.'
});
export const errorText = error => ERRORS[String(error?.message || '').match(/ERP_[A-Z_]+/)?.[0]]
  || '저장하지 못했습니다. 입력은 그대로 있습니다. 연결을 확인하고 다시 시도해 주세요.';

let criteria = {};
let selectedId, panelTab;
let mobileList;
const GROUPS = { all:'전체', active:'협의 진행', mail:'우편 후속', paused:'보류·종료', ready:'등재 대기', pending:'미회신' };
const ready = item => item.status === 'active' && isComplete(item);
const isShortcut = () => filter === 'ready' || filter === 'pending';
const PHASES = ['접촉','자료','협의','구두','계약','입금','명부'];

export function companyGroup(item) {
  if (item.document_company_id || item.status_note?.trim().startsWith('기존 모회사')) return null;
  if (item.status !== 'active') return 'paused';
  const advanced = STAGES.some(({ key }) => key !== 'material' && ['progress','confirmed'].includes(item.stages?.[key]?.state));
  return pendingPost(item) && !item.last_contact_at && !item.contact_count && !advanced ? 'mail' : 'active';
}
let materialDrafts;
let root = null, data = null, filter = 'active', dialog = null, dirty = false, saving = false, outdated = false;

export function hasUnsavedChanges() { return Boolean(root?.isConnected && (materialDrafts.size || (dialog?.isConnected && (dirty || saving)))); }

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children) {
    if (child == null || typeof child === 'boolean') continue;
    node.append(child);
  }
  return node;
}
const button = (label, onclick, { kind = 'button button-quiet', class:extra = '', ...attrs } = {}) =>
  el('button', { type:'button', class:`${kind} ${extra}`.trim(), text:label, onclick, ...attrs });
const shortDate = value => value ? `${Number(value.slice(5, 7))}.${Number(value.slice(8, 10))}` : '';
const dateText = value => value ? (value.slice(0, 4) === data.today.slice(0, 4) ? shortDate(value) : value) : '';

function loadStyle() {
  if (document.querySelector('link[data-parent-pipeline-style]')) return;
  document.head.append(el('link', { rel:'stylesheet', href:'/app/assets/erp-parent-pipeline.css', 'data-parent-pipeline-style':true }));
}

async function rpc(name, params) { return window.TaejangApp.rpc(name, params); }

export async function mountParentPipeline(container) {
  loadStyle();
  root = el('section', { class:'dashboard-section ppl', 'aria-label':'모회사 유치 현황' });
  const drafts = materialDrafts = new Map();
  const mountedRoot = root;
  const observer = new MutationObserver(() => {
    if (mountedRoot.isConnected) return;
    observer.disconnect();
    drafts.clear();
  });
  observer.observe(container, { childList:true });
  criteria = {};
  selectedId = null;
  mobileList = null;
  panelTab = 'activity';
  data = null; dialog = null; dirty = false; saving = false; outdated = false; filter = 'active';
  container.replaceChildren(root);
  const id = new URLSearchParams(window.location.search).get('compensation');
  await refresh();
  if (mountedRoot !== root || !root.isConnected || !id || !mayOpenAgreements()) return;
  const company = data.allItems.find(item => item.id === id.toLowerCase());
  if (company) void openAgreements(company);
  else root.prepend(el('p', { role:'alert', text:'약정 대상 회사를 찾을 수 없습니다.' }));
}

function mayOpenAgreements() {
  const app = window.TaejangApp;
  const actual = app.getActualRoles?.() ?? [...(app.roleCodes?.() || [])];
  return supportsCrm(data) && actual.includes('operations_manager') &&
    !app.getContext?.()?.role_simulation?.active && !app.getAccessContext?.()?.role_simulation?.active;
}

async function openAgreements(company) {
  if (!mayOpenAgreements()) return;
  const body = el('div', { class:'pcomp' });
  openDialog('영업자·보상 약정', body);
  const current = dialog;
  try {
    const { mountCompensation } = await import('./erp-parent-compensation.mjs');
    if (!body.isConnected) return;
    mountCompensation(body, company, {
      el, button, field, rpc, companies:data.allItems, canWrite:data.can_write, companyGroup, linkParty:openAgreementParty,
      update: (changed, busy = false) => {
        if (dialog === current) { dirty = changed; saving = busy; }
      }
    });
  } catch {
    body.replaceChildren(el('p', { role:'alert', text:'약정 화면을 열지 못했습니다.' }));
  }
}

async function refresh() {
  const target = root;
  // Retire the old controls synchronously so a late list response cannot discard a new editor.
  data = null;
  target.replaceChildren(el('p', { role:'status', text:'유치 현황을 불러오는 중…' }));
  try {
    const list = await rpc('erp_sales_parent_list', {});
    if (target !== root || !target.isConnected) return;
    if (!supportsCrm(list)) {
      criteria = {};
      if (filter === 'mail' || isShortcut()) filter = 'active';
      data = list;
    } else {
      // Discovery and party deduplication still need the full ledger.
      data = { ...list, allItems:list.items, items:list.items.filter(item => companyGroup(item) !== null) };
      if (filter === 'done') filter = 'active';
      const selected = data.items.find(item => item.id === selectedId);
      if (selected && !isShortcut() && filter !== 'all' && companyGroup(selected) !== filter) {
        filter = companyGroup(selected);
        criteria.due = '';
      }
    }
    render();
  } catch (error) {
    if (target !== root || !target.isConnected) return;
    data = null;
    target.replaceChildren(el('p', { role:'alert', class:'ppl-error', text:
      String(error?.message || '').includes('ERP_FORBIDDEN') ? ERRORS.ERP_FORBIDDEN : '유치 현황을 불러오지 못했습니다.' }),
      button('다시 시도', () => void refresh()));
  }
}

function filters() {
  const choice = (label, key, options) => {
    const control = select(key, options, criteria[key] || '');
    control.addEventListener('change', () => {
      criteria[key] = control.value;
      if (!isShortcut()) filter = 'all';
      criteria.due = '';
      updateLabel();
      renderResults();
    });
    return field(label, control);
  };
  const query = input({ type:'search', name:'search', value:criteria.search || '', placeholder:'회사·출처·이름 검색' });
  const search = () => {
    if (criteria.search === query.value) return;
    criteria.search = query.value;
    if (!isShortcut()) filter = 'all';
    criteria.due = '';
    renderResults();
  };
  query.addEventListener('input', event => { if (!event.isComposing) search(); });
  query.addEventListener('compositionend', search);
  const label = button('세부 필터', () => {
    advanced.hidden = !advanced.hidden;
    label.setAttribute('aria-expanded',String(!advanced.hidden));
  }, { 'aria-controls':'ppl-filters', 'aria-expanded':String(count() > 0) });
  function count() { return ['role','mailing','size','untouched','refresh'].filter(key => criteria[key]).length; }
  function updateLabel() { label.textContent = count() ? `세부 필터 · ${count()}개 적용` : '세부 필터'; }
  updateLabel();
  const advanced = el('div', { class:'ppl-filters', id:'ppl-filters', hidden:!count() },
    choice('검색 범위', 'role', [['','통합 검색'],['owner','영업 담당'],['referrer','소개자'],['performer','수행자']]),
    choice('명단·우편', 'mailing', [['','전체 명단'],['members','경남경총 회원사'],['sent','1차 등기 발송'],['pending','미회신 확인 필요']]),
    choice('직원 수', 'size', [['','전체 규모'],['large','100인 이상'],['unknown','규모 미상']]),
    choice('접촉 여부', 'untouched', [['','전체'],['none','미접촉 후보']]),
    choice('정보 확인', 'refresh', [['','전체 정보'],['stale','갱신 필요 · 90일 이상 또는 미확인']]));
  query.setAttribute('aria-label','검색어');
  return el('div', { class:'ppl-search' }, query, label,
    button('초기화', () => { criteria = {}; filter = 'active'; render(); root.querySelector('[name=search]').focus(); }), advanced);
}

async function findCandidates() {
  const target = root;
  try {
    const { openDiscovery } = await import('./erp-parent-discovery.mjs');
    if (target !== root || !target.isConnected || !crm() || !data.can_write || dialog) return;
    await openDiscovery(data.allItems, seed => {
      if (target === root && target.isConnected && crm() && data.can_write && !dialog) openCompany(null, seed);
    });
  } catch {
    if (target === root && target.isConnected) window.alert('후보 검색을 열지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.');
  }
}

function render() {
  const results = el('div', { class:'ppl-results' });
  root.replaceChildren(
    el('header', { class:'ppl-head' },
      crm() && el('p', { class:'ppl-summary', text:`${data.today} 기준 · 전체 ${data.items.length}곳 · 1차 등기 발송 ${data.items.filter(sentPost).length}곳` }),
      (data.can_write || mayOpenAgreements()) && el('div', { class:'ppl-actions' },
        mayOpenAgreements() && button('약정 찾기', () => openAgreements()),
        data.can_write && button('활동 기록', () => openActivity(null), { kind:'button', disabled:!data.items.length }),
        data.can_write && button('회사 추가', () => openCompany(null)),
        data.can_write && crm() && el('button', { type:'button', class:'button button-quiet', onclick:findCandidates, 'aria-label':'100인 이상 후보 찾기' },
          el('span', { class:'ppl-target', text:'100인 이상 ' }), '후보 찾기'))),
    ...(crm() ? [filters()] : []), results);
  renderResults();
}

function renderResults() {
  const conditions = { ...criteria, due:'' };
  const items = sortItems(data.items.filter(i => matchesCompany(i, data.today, conditions)), data.today);
  if (crm()) return renderWorkspace(items);
  const groups = {
    active: items.filter(i => i.status === 'active' && !isComplete(i)),
    done: items.filter(i => i.status !== 'hold' && i.status !== 'closed' && isComplete(i)),
    paused: items.filter(i => i.status !== 'active'),
    all: items
  };
  const tabs = [['active', '진행 중'], ['done', '완료'], ['paused', '보류·종료'], ['all', '전체']];
  const list = groups[filter] || groups.active;
  const sum = totals(list);
  const needs = list.filter(i => attention(i, data.today).length).length;
  root.querySelector('.ppl-results').replaceChildren(
    el('div', { class:'ppl-tabs', role:'group', 'aria-label':'상태별 보기' },
      ...tabs.map(([key, label]) => button(`${label} ${groups[key].length}`, () => {
        filter = key; renderResults();
      }, { class:'ppl-tab', 'aria-pressed':String(filter === key) }))),
    el('p', { class:'ppl-summary', role:'status', text:`회사 ${sum.companies}곳 · 접촉 ${sum.contacts}회 · 확인 필요 ${needs}곳` }),
    list.length ? el('div', { class:'ppl-board' },
      el('div', { class:'ppl-row ppl-columns', 'aria-hidden':'true' },
        el('span', { text:'회사' }),
        ...STAGES.map(s => el('span', { class:s.final ? 'ppl-final' : '', text:s.label })),
        el('span', { text:'다음 행동' })),
      ...list.map(row)) : el('p', { class:'ppl-empty', text:'표시할 회사가 없습니다.' }),
    el('p', { class:'ppl-note', text:'계약 완료·주식대금 입금·주주명부 등재는 순서와 관계없이 각각 확인하며, 셋 다 확인되면 완료입니다. 단계 변경만으로는 매출·계약 원장과 월간 용역 서류가 바뀌지 않으며, 완료 회사는 등재 버튼으로 직접 추가합니다.' }));
}

function renderWorkspace(items) {
  const groups = { active:[], mail:[], paused:[], all:items, ready:items.filter(ready), pending:items.filter(pendingPost) };
  for (const item of items) groups[companyGroup(item)].push(item);
  const candidates = filter === 'paused' && criteria.holdOnly ? groups.paused.filter(item => item.status === 'hold') : groups[filter];
  const plan = item => schedule(item, data.today);
  const list = candidates.filter(i => !criteria.due || plan(i)?.due === criteria.due);
  const priority = i => plan(i)?.on || '9999';
  list.sort((a,b) => Number(priority(b) < data.today) - Number(priority(a) < data.today)
    || (filter === 'paused' || priority(a) < data.today ? priority(a).localeCompare(priority(b)) : 0));
  const sum = totals(list);
  function update(selector) {
    renderResults();
    root.querySelector(selector)?.focus({ preventScroll:true });
  }
  const groupButton = ([key,label]) => {
    const control = button(label, () => { filter = key; criteria.due = ''; update(`[data-group="${key}"]`); },
      { kind:'ppl-group', 'data-group':key, 'aria-pressed':String(filter === key) });
    control.append(el('b', { text:groups[key].length }));
    return control;
  };
  const panel = el('aside', { class:'ppl-panel', tabindex:'-1', 'aria-label':'선택 회사' });
  const board = el('div', { class:'ppl-table' });
  function returnToList() {
    panel.classList.remove('is-detail');
    if (mobileList) {
      board.scrollTop = mobileList.top;
      for (const [node,top] of mobileList.scrolls) node.scrollTop = top;
    }
    mobileList = null;
    board.querySelector('[aria-pressed="true"]')?.focus({ preventScroll:true });
  }
  function choose(item, scroll) {
    const current = board.querySelector('[aria-pressed="true"]');
    current?.setAttribute('aria-pressed','false');
    if (selectedId !== item.id) panelTab = 'activity';
    selectedId = item.id;
    board.querySelector(`[data-company="${item.id}"]`).setAttribute('aria-pressed','true');
    const mobile = getComputedStyle(panel).getPropertyValue('--ppl-mobile').trim() === '1';
    if (!mobile || mobileList?.id !== item.id) mobileList = null;
    if (scroll && mobile) {
      const scrolls = [];
      for (let node = root.parentElement; node; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight) scrolls.push([node,node.scrollTop]);
      }
      mobileList = { id:item.id, top:board.scrollTop, scrolls };
    }
    panel.classList.toggle('is-detail', Boolean(mobileList));
    if (current?.dataset.company !== item.id) void showPanel(panel, item, returnToList);
    if (mobileList) {
      panel.focus({ preventScroll:true });
      panel.scrollIntoView({ block:'start' });
    }
  }
  board.append(el('div', { class:'ppl-line ppl-labels', 'aria-hidden':'true' },
    ...['회사명', ...PHASES, '다음 일정'].map(text => el('span', { text }))),
    ...list.map(item => workspaceRow(item, () => choose(item,true))));
  const summary = el('details', { class:'ppl-help' },
    el('summary', { text:`회사 ${sum.companies}곳 · 접촉 ${sum.contacts}회 · 접촉 상대 ${sum.people}건 · 사용법` }),
    el('p', { text:'접촉 상대는 회사별 이름·창구 기준입니다. 회사를 선택하고 더보기에서 단계를 편집하거나 다음 할 일에서 일정을 변경하세요.' }),
    el('p', { text:'계약·입금·주주명부는 순서에 관계없이 모두 확인해야 완료됩니다. 월간 용역 서류 등재는 별도입니다.' }),
    el('p', { text:'등기 발송은 담당자 수신이나 회신을 뜻하지 않습니다. 등재 대기는 협의 진행에, 종료 회사는 보류에 포함됩니다.' }));
  root.querySelector('.ppl-results').replaceChildren(
    el('div', { class:'ppl-groups', role:'group', 'aria-label':'진행 그룹' }, ...Object.entries(GROUPS).map(groupButton)),
    (filter === 'mail' || filter === 'pending' || criteria.mailing === 'pending') ?
      el('p', { class:'ppl-hint', text:'미회신은 1차 등기 발송 후 자료 확인·회신 기록이 없는 회사입니다. 우편 후속은 그중 직접 접촉이나 다른 단계 진행이 없는 진행 회사입니다.' }) : '',
    filter === 'ready' ? el('p', { class:'ppl-hint', text:'협의 진행 중 계약·입금·주주명부가 모두 확인된 회사입니다. 회사 패널에서 월간 용역 서류에 등재하세요.' }) : '',
    el('div', { class:'ppl-desk' },
      el('div', { class:'ppl-left' },
        el('div', { class:'ppl-bar' },
          el('strong', { role:'status', text:`${GROUPS[filter] || '검색 결과'} · ${list.length}곳` }),
          filter === 'paused' && button('보류 재접촉만', () => { criteria.holdOnly = !criteria.holdOnly; update('.ppl-bar .ppl-group'); },
            { kind:'ppl-group', 'aria-pressed':String(Boolean(criteria.holdOnly)) }),
          el('span', { class:'ppl-key' }, ...['confirmed','progress','none'].map((state,i) =>
            el('span', {}, marker(state), ['확인','진행','미확인'][i])))),
        el('div', { class:'ppl-due', role:'group', 'aria-label':'다음 행동 일정' },
          ...Object.entries(DUE).map(([key,label]) => button(`${label} ${candidates.filter(i => plan(i)?.due === key).length}`,
            () => { criteria.due = criteria.due === key ? '' : key; update('.ppl-period.is-' + key); },
            { kind:'ppl-period', class:'is-' + key, 'aria-pressed':String(criteria.due === key) }))),
        candidates.some(i => !plan(i)) && el('p', { class:'ppl-excluded', text:
          `일정 제외 · 등재 대기 ${candidates.filter(ready).length}곳 · 종료 ${candidates.filter(i => i.status === 'closed').length}곳` }),
        list.length ? board : el('p', { class:'ppl-empty', text:'표시할 회사가 없습니다.' }), summary),
      list.length > 0 && panel));
  if (list.length) choose(list.find(i => i.id === selectedId) || list[0],false);
  else { selectedId = null; mobileList = null; }
}

function marker(state) {
  return el('i', { class:'ppl-mark is-' + state, 'aria-hidden':'true', text:state === 'confirmed' ? '✓' : '' });
}

function recent(item) {
  if (item.last_contact_at) return [dateText(kstDay(item.last_contact_at)), item.last_salesperson, `접촉 ${item.contact_count}회`].filter(Boolean).join(' · ');
  return sentPost(item) ? (combinedPost(item) ? '1차 등기 · 통합 발송 완료' : '1차 등기우편 발송 완료') : '접촉 기록 없음';
}

function workspaceRow(item, onclick) {
  const plan = schedule(item, data.today);
  const date = plan?.on;
  const action = ready(item) ? '등재 대기' : !plan ? '종료 · 일정 제외' : item.next_action || item.status_note || '미정';
  const info = [...new Set([item.status !== 'active' && STATUSES[item.status], recent(item), sentPost(item) && postStatus(item), ...attention(item,data.today)])].filter(Boolean).join(' · ');
  return el('button', { type:'button', class:'ppl-line ppl-item', 'data-company':item.id, 'aria-label':item.name,
    'aria-pressed':'false', onclick },
    el('span', { class:'ppl-who' }, el('b', { text:item.name }), el('small', { title:info, text:info })),
    ...STAGES.map(({key,label},i) => {
      const state = item.stages?.[key]?.state || 'none';
      const title = label + ' · ' + ({ confirmed:'확인', progress:'진행' }[state] || unconfirmedLabel(item,key));
      return el('span', { class:'ppl-phase', title }, marker(state), el('small', { text:PHASES[i] }));
    }),
    el('span', { class:'ppl-when', title:[date,action].filter(Boolean).join(' · ') },
      el('b', { class:plan?.due === 'late' ? 'is-late' : '', text:date ? dateText(date) : '—' }), el('small', { text:action })));
}

const taskTypes = { general:'일반', internal:'내부 확인', confirmed:'고객 약속', tentative:'미확정' };
const taskPrefixes = { general:'[일반] ', internal:'[내부 확인] ', confirmed:'[고객 약속 확정] ', tentative:'[미확정] ' };

function taskInfo(action = '') {
  const text = action || '';
  const prefix = text.match(/^\[(일반|내부 확인|내부 재확인 추천일 · 약속 아님|고객 약속 확정|고객 확정|일정 확정|약속 확정|확정|미확정)\]\s*/)?.[0] || '';
  const type = prefix.startsWith('[일반]') ? 'general'
    : prefix.startsWith('[내부') ? 'internal'
    : prefix && !prefix.startsWith('[미확정]') ? 'confirmed'
    : /미확정|방문\s*희망|희망일|잠정/.test(text) ? 'tentative'
    : /내부.*추천|약속 아님|추천\s*일정/.test(text) ? 'internal' : 'general';
  const label = type === 'internal' ? (prefix.startsWith('[내부 확인]') ? '내부 확인' : '내부 추천')
    : type === 'confirmed' ? (prefix.includes('고객') ? '고객 약속 확정' : '확정') : taskTypes[type];
  return { type, label, prefix, action:text.slice(prefix.length) };
}

function editSchedule(item, complete = false) {
  const { party_id, name, status, status_note, counterpart, memo } = item;
  const task = taskInfo(item.next_action);
  const category = select('task_type', Object.entries(taskTypes), task.type);
  const action = area({ name:'next_action', required:true, rows:3, maxlength:500 },task.action);
  const prefix = () => category.value === task.type ? task.prefix : taskPrefixes[category.value];
  function validateAction() {
    action.setCustomValidity(!action.value.trim() ? '다음 행동을 입력하세요.' :
      (prefix() + action.value).length > 500 ? '일정 종류를 포함해 500자까지 입력할 수 있습니다.' : '');
  }
  category.addEventListener('change', validateAction);
  action.addEventListener('input', validateAction);
  const date = input({ type:'date', name:'next_action_on', value:item.next_action_on || '', required:true });
  const label = complete ? '할 일 완료' : '일정 변경';
  openDialog(`${name} · ${label}`, form(complete ? '완료 처리' : '일정 저장', complete ? [
    el('strong', { class:'is-wide', text:[item.next_action_on,item.next_action].filter(Boolean).join(' · ') }),
    el('p', { class:'ppl-hint is-wide', text:'저장된 다음 행동과 날짜를 지웁니다. 접촉 이력과 진행 단계는 바뀌지 않으며 자동 알림은 남을 수 있습니다.' })
  ] : [
    field('일정 종류', category, true),
    el('small', { class:'is-wide', text:'상대와 일정을 확정한 경우에만 고객 약속을 선택하세요.' }),
    field('다음 행동', action, true),
    field('다음 날짜', date), quickDates(date)
  ], values => rpc('erp_sales_parent_save', { p_id:item.id, p_revision:item.revision,
    p_data:{ party_id, name, status, status_note, counterpart, memo,
      next_action:complete ? '' : prefix() + values.next_action, next_action_on:complete ? null : values.next_action_on } })));
}

function nextTask(item) {
  const plan = schedule(item, data.today);
  if (!plan) return null;
  const stored = Boolean(item.next_action || item.next_action_on);
  const task = taskInfo(item.next_action);
  return el('section', { class:'ppl-todo' },
    el('div', { class:'ppl-task-head' }, el('strong', { text:'다음 할 일' }),
      stored && el('span', { class:'ppl-badge', text:task.label }),
      data.can_write && el('div', { class:'ppl-actions' },
        button(stored ? '일정 변경' : '일정 등록', () => editSchedule(item), { class:'ppl-log' }),
        stored && button('완료', () => editSchedule(item,true), { class:'ppl-log' }))),
    stored ? el('p', {}, el('b', { class:item.next_action_on && item.next_action_on < data.today ? 'is-late' : '',
      text:item.next_action_on ? dateText(item.next_action_on) : '날짜 미정' }), ' ', task.action || '행동 미정')
      : !plan.on && el('p', { text:'등록된 일정이 없습니다.' }),
    ...plan.reminders.map(text => el('small', { text:'내부 추천 · ' + text })));
}

async function showPanel(panel, selected, returnToList) {
  const back = button('목록으로', returnToList, { class:'ppl-return ppl-log' });
  const loading = el('p', { role:'status', text:'회사 정보를 불러오는 중…' });
  panel.replaceChildren(back, loading);
  panel.scrollTop = 0;
  let detail;
  try { detail = await rpc('erp_sales_parent_detail', { p_id:selected.id }); }
  catch {
    if (loading.isConnected) panel.replaceChildren(back, el('p', { role:'alert', text:'회사 정보를 불러오지 못했습니다.' }),
      button('다시 시도', () => showPanel(panel, selected, returnToList)));
    return;
  }
  if (!loading.isConnected) return;
  const item = detail.prospect;
  const phase = STAGES.find(s => item.stages?.[s.key]?.state === 'progress');
  const materials = el('div', { class:'ppl-materials' });
  const activity = el('div', { class:'ppl-activity' },
    sentPost(item) && el('p', { class:'ppl-hint', text:(combinedPost(item) ? '1차 등기 · 통합 발송 완료' : '1차 등기우편 발송 완료') + ' · ' + postStatus(item) }),
    detail.activities.length ? history(detail.activities) : el('p', { class:'ppl-empty', text:'아직 기록이 없습니다.' }));
  const info = el('div', { class:'ppl-info' },
    data.can_write && button('회사 정보 수정', () => openCompany(item), { class:'ppl-log' }),
    stale(item,data.today) && el('p', { class:'ppl-hint', text:'정보 갱신 필요' }),
    ...attention(item,data.today).map(text => el('span', { class:'ppl-badge is-warn', text })),
    companyFacts(item));
  const panes = { activity, materials, info };
  if (mayOpenAgreements()) panes.compensation = el('div', {},
    item.reward_candidate && el('p', { text:'영업비 대상(약정 전) ' + item.reward_candidate }),
    button('영업자·보상 약정', () => openAgreements(item)));
  const labels = { activity:'활동 이력', materials:'자료함', info:'회사 정보', compensation:'보상' };
  let mounted = false;
  let materialTarget;
  function revealMaterials() {
    if (!materials.isConnected || materials.hidden || !materialTarget) return;
    const archive = materials.querySelector('.pmt-history');
    const editor = materials.querySelector('.pmt-editor');
    if (!archive || !editor) return;
    archive.open = materialTarget === 'history' && Boolean(archive.querySelector('details'));
    if (materialTarget === 'editor') {
      editor.focus({ preventScroll:true });
      editor.scrollIntoView({ block:'start' });
    }
    materialTarget = null;
  }
  const tabs = el('div', { class:'ppl-switch', role:'group', 'aria-label':'회사 업무' },
    ...Object.keys(panes).map(key => button(labels[key], () => switchTab(key), { kind:'ppl-pane-tab', 'data-tab':key })));
  async function switchTab(key, target = 'history') {
    panelTab = key;
    for (const tab of tabs.children) {
      const active = tab.dataset.tab === key;
      panes[tab.dataset.tab].hidden = !active;
      tab.setAttribute('aria-pressed',String(active));
    }
    materialTarget = materials.hidden ? null : target;
    if (materials.hidden) return;
    if (mounted) return revealMaterials();
    mounted = true;
    materials.textContent = '자료를 불러오는 중…';
    try {
      const { mountMaterials } = await import('./erp-parent-materials.mjs');
      if (!materials.isConnected) return;
      materials.replaceChildren();
      await mountMaterials(materials, item, { rpc, refresh, materialDrafts, canWrite:data.can_write, today:data.today, detail, openActivity, errorText, el, button, onReady:revealMaterials });
    } catch {
      mounted = false;
      materials.replaceChildren(el('p', { role:'alert', text:'자료를 불러오지 못했습니다.' }),
        button('다시 시도', () => switchTab('materials', materialTarget)));
    }
  }
  const more = el('details', { class:'ppl-more' },
    el('summary', { text:'더보기' }),
    el('div', { class:'ppl-actions' },
      data.can_write && button('인계 기록', () => openActivity(item,'handoff')),
      data.can_write && button('정보 수정', () => openCompany(item)),
      data.can_write && button('등기 상태 기록', () => openPostal(item)),
      button('상세 보기', () => showDetail(detail))),
    data.can_write && el('strong', { text:'단계 편집' }),
    data.can_write && el('div', { class:'ppl-stage-links' }, ...STAGES.map(stage =>
      button(stage.label, () => openStage(item,stage), { 'data-stage':stage.key }))));
  const body = el('div', {},
    el('p', { class:'ppl-meta', text:[item.owner && '실무 담당 ' + item.owner, item.referrer && '소개자 ' + item.referrer,
      item.employee_count != null && sizeLabel(item)].filter(Boolean).join(' · ') }),
    nextTask(item),
    documentAction(item),
    el('div', { class:'ppl-tools' },
      data.can_write && button('+ 활동 기록', () => openActivity(item), { kind:'button', class:'ppl-log', 'aria-label':item.name + ' 활동 기록' }),
      button('자료 준비', () => switchTab('materials','editor'), { class:'ppl-log' }), more),
    tabs, ...Object.values(panes));
  panel.replaceChildren(el('div', { class:'ppl-panel-head' }, el('h3', { text:item.name }),
    el('span', { class:'ppl-badge', text:item.status !== 'active' ? STATUSES[item.status] : isComplete(item) ? '등재 대기' : phase?.label || '진행' }),
    back), body);
  void switchTab(panes[panelTab] ? panelTab : 'activity');
}

function documentAction(item) {
  if (!data.documents) return null;
  if (item.document_company_id) return button('월간 용역 서류 열기', () => openDocuments(item), { class:'ppl-log', 'aria-label':`${item.name} 월간 용역 서류 열기` });
  return data.can_write && isComplete(item) && item.status === 'active'
    && button('월간 용역 서류에 등재', () => openRegister(item), { class:'ppl-log', 'aria-label':`${item.name} 월간 용역 서류에 등재` });
}

function row(item) {
  const reasons = attention(item, data.today);
  const complete = isComplete(item);
  const overdue = item.status === 'active' && !complete && item.next_action_on && item.next_action_on < data.today;
  return el('article', { class:`ppl-row ppl-item${reasons.length ? ' is-attention' : ''}`, 'data-company':item.id, 'aria-label':item.name },
    el('div', { class:'ppl-company' },
      button(item.name, () => void openDetail(item.id), { kind:'ppl-name' }),
      sentPost(item) && el('strong', { class:'ppl-badge', text:combinedPost(item) ? '1차 등기 · 통합 발송 완료' : '1차 등기우편 발송 완료' }),
      sentPost(item) && el('small', { text:postStatus(item) }),
      el('small', { text:item.last_contact_at
        ? `접촉 ${item.contact_count}회 · 마지막 ${dateText(kstDay(item.last_contact_at))}${item.last_salesperson ? ` ${item.last_salesperson}` : ''}`
        : sentPost(item) ? '별도 접촉 활동 0회' : '접촉 0회' }),
      el('span', { class:'ppl-badges' },
        item.status !== 'active' && el('span', { class:'ppl-badge', text:STATUSES[item.status] }),
        complete && el('span', { class:'ppl-badge is-done', text:'완료' }),
        item.document_company_id && el('span', { class:'ppl-badge is-done', text:`등재됨 · ${item.document_start_month}부터` }),
        ...reasons.map(text => el('span', { class:'ppl-badge is-warn', text }))),
      documentAction(item)),
    ...STAGES.map(stage => stageCell(item, stage)),
    el('div', { class:'ppl-next' },
      el('p', { class:item.next_action ? '' : 'is-blank', text:item.next_action || (item.status === 'active' ? '다음 행동을 정해 주세요' : item.status_note) }),
      item.next_action_on && el('small', { class:overdue ? 'is-overdue' : '', text:`${dateText(item.next_action_on)}${overdue ? ' · 지남' : ''}` }),
      data.can_write && button('활동 기록', () => openActivity(item), { class:'ppl-log', 'aria-label':`${item.name} 활동 기록` })));
}

function openDocuments(item) {
  const current = data.today.slice(0, 7);
  document.dispatchEvent(new CustomEvent('taejang-open-service-documents', { detail:{ companyId:item.document_company_id,
    month:item.document_start_month > current ? item.document_start_month : current } }));
}

export function unconfirmedLabel(item, key) {
  if (key === 'contact' && item.contact_count > 0) return '기록 있음 · 확인 전';
  if (key === 'material' && sentPost(item)) return '등기 발송 · 단계 미확인';
  if (key === 'material' && item.kind_counts?.first_material > 0) return '발송 기록 · 수신 미확인';
  return '미착수';
}

function stageCell(item, stage) {
  const value = item.stages?.[stage.key];
  const state = value?.state || 'none';
  const label = state === 'confirmed' ? '확인됨' : state === 'progress' ? '진행' : unconfirmedLabel(item, stage.key);
  const description = `${item.name} ${stage.label}: ${state === 'none' ? label : stage[state]}${value?.on ? ` ${value.on}` : ''}${value?.note ? ` · ${value.note}` : ''}`;
  return el('button', { type:'button', class:`ppl-stage is-${state}${stage.final ? ' ppl-final' : ''}`, 'data-stage':stage.key,
    'aria-label':description, title:description, onclick:() => openStage(item, stage) },
    el('span', { class:'ppl-stage-name', text:stage.label }),
    el('strong', { text:`${state === 'confirmed' ? '✓ ' : state === 'progress' ? '● ' : ''}${label}` }),
    el('small', { text:value?.on ? dateText(value.on) : value?.note ? '메모' : '' }));
}

// ---- dialogs ---------------------------------------------------------------

function openDialog(title, ...children) {
  closeDialog(true);
  const heading = el('h3', { id:'ppl-dialog-title', text:title });
  dialog = el('dialog', { class:'ppl-dialog', 'aria-labelledby':'ppl-dialog-title' },
    el('div', { class:'ppl-dialog-head' }, heading, button('닫기', () => closeDialog())),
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

const field = (label, control, wide) => el('label', { class:wide ? 'ppl-field is-wide' : 'ppl-field' }, el('span', { text:label }), control);
const input = attrs => el('input', attrs);
const area = (attrs, value) => { const node = el('textarea', attrs); node.value = value || ''; return node; };
const select = (name, options, value) => {
  const node = el('select', { name }, ...options.map(([key, text]) => el('option', { value:key, text })));
  node.value = value;
  return node;
};

// The form stays open with its input until the server confirms the write.
// With review, the first submit shows a summary and only the second one saves.
function form(submitLabel, fields, save, review = null, afterRefresh = null) {
  const message = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const submit = el('button', { type:'submit', class:'button', text:review ? '입력 내용 확인' : submitLabel });
  const summary = el('div', { class:'is-wide', hidden:true });
  const back = button('입력 고치기', () => showReview(false), { hidden:true });
  const node = el('form', { class:'ppl-form' }, ...fields, summary, message, el('div', { class:'ppl-form-actions' }, back, submit));
  let reviewing = false;
  const showReview = on => {
    reviewing = on;
    for (const item of fields) item.hidden = on;
    summary.hidden = back.hidden = !on;
    submit.textContent = on ? submitLabel : '입력 내용 확인';
    message.hidden = true;
  };
  node.addEventListener('input', () => { dirty = true; node.dataset.edited = 'true'; });
  node.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    if (review && !reviewing) {
      summary.replaceChildren(...review(Object.fromEntries(new FormData(node))));
      showReview(true);
      submit.focus();
      return;
    }
    saving = true; submit.disabled = back.disabled = true; message.hidden = true;
    const target = root;
    node.inert = true;
    try {
      await save(Object.fromEntries(new FormData(node)));
      if (target !== root || !target.isConnected) return;
      saving = false;
      closeDialog(true);
      await refresh();
      if (target === root && target.isConnected && data) afterRefresh?.();
    } catch (error) {
      if (target !== root || !target.isConnected) return;
      node.inert = false;
      saving = false; submit.disabled = back.disabled = false;
      outdated ||= /ERP_REVISION_CONFLICT|ERP_REQUEST_REUSE|ERP_PARENT_ALREADY_REGISTERED/.test(String(error?.message));
      message.textContent = errorText(error);
      message.hidden = false;
    }
  });
  return node;
}

function openStage(item, stage) {
  const value = item.stages?.[stage.key] || { state:'none', on:'', note:'' };
  if (!data.can_write) return void openDetail(item.id);
  const locked = Boolean(stage.final && item.document_company_id);
  const state = select('state', [...(locked ? [] : [['none', unconfirmedLabel(item, stage.key)], ['progress', `진행 · ${stage.progress}`]]), ['confirmed', `확인됨 · ${stage.confirmed}`]], value.state);
  const on = input({ type:'date', name:'on', value:value.on || '', max:data.today });
  const note = area({ name:'note', rows:4, maxlength:1000, placeholder:'무엇으로 확인했는지 적어 주세요' }, value.note);
  const require = () => {
    const needed = state.value === 'confirmed';
    on.required = needed; note.required = needed;
    if (needed && !on.value) on.value = data.today;
  };
  state.addEventListener('change', require);
  require();
  openDialog(`${item.name} · ${stage.label}`,
    el('p', { class:'ppl-hint', text:locked ? '월간 용역 서류에 등재된 회사라 확인됨에서 되돌릴 수 없습니다. 날짜와 근거 메모는 필수이며 수정할 수 있습니다.'
      : '‘확인됨’은 오늘까지의 날짜와 근거 메모가 필수입니다. 증빙이 없으면 ‘진행’을 선택해 주세요.' }),
    form('저장', [field('상태', state), field('날짜', on), field('근거 메모', note, true)],
      values => rpc('erp_sales_parent_save_stage', { p_id:item.id, p_revision:item.revision, p_stage:stage.key,
        p_state:values.state, p_on:values.on || null, p_note:values.note })));
}

function localNow() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return now.toISOString().slice(0, 16);
}

function quickDates(control) {
  return el('div', { class:'ppl-quick' }, ...[['오늘',0],['내일',1],['1주 뒤',7],['2주 뒤',14],['30일 뒤',30],['90일 뒤',90]]
    .map(([label, offset]) => button(label, () => {
      control.value = shiftDate(data.today, offset); control.dispatchEvent(new Event('input', { bubbles:true }));
    }, { class:'ppl-log' })));
}

const internalTargets = { introduction:'소개 대상', report:'보고 대상', handoff:'인계 대상' };

export function activityDefaults(company, kind) {
  if (internalTargets[kind]) return { counterpart:'', next_action:'', next_action_on:'' };
  return { counterpart:company?.counterpart || '', next_action:company?.next_action || '', next_action_on:company?.next_action_on || '' };
}

const OUTCOMES = {
  attempt:'부재·연락 시도 → 접촉 진행', connected:'통화·면담·회신 → 접촉 확인',
  discussion:'미팅 약속·협의 → 접촉 확인, 협의 진행',
  connected_received:'대화 및 자료 수령 확인 → 접촉·자료 확인',
  meeting_received:'자료 수령 후 미팅 약속 → 접촉·자료 확인, 협의 진행',
  sent:'자료 발송 → 자료 진행', received:'담당자 수신 → 자료 확인'
};
const POSTAL = ['등기 발송','배달','담당자 수신','회신'];
const postalPrefix = status => `[등기 상태 · ${status}]`;


function performerField(item, wide = false, quick = false) {
  const person = input({ name:'salesperson', required:true, maxlength:60, autocomplete:'off', list:crm() ? undefined : 'ppl-people' });
  if (!crm()) return field('영업자 이름', person, wide);
  const owner = item.owner?.trim();
  const suggested = owner || item.last_salesperson?.trim();
  const useOwner = quick && owner && owner.length <= 60;
  if (useOwner) person.value = owner;
  return el('div', { class:wide ? 'ppl-field is-wide' : 'ppl-field' },
    field('영업자 이름 (실제 수행자)', person),
    quick ? el('small',{class:'ppl-hint',text:useOwner ? '우리 측 담당자를 기본으로 표시합니다.' : '직접 활동한 사람을 입력하세요.'}) :
      el('small',{class:'ppl-hint',text:[item.referrer && '소개자 '+item.referrer,item.reward_candidate && '영업비 대상(약정 전) '+item.reward_candidate,'수행자를 바꿔도 담당자와 보상 약정은 유지됩니다.'].filter(Boolean).join(' · ')}),
    !useOwner && suggested && suggested.length <= 60 && button((owner ? '담당자 ' : '마지막 영업자 ') + suggested + ' 선택', () => {
      person.value = suggested;
      person.dispatchEvent(new Event('input', { bubbles:true }));
      person.focus();
    }, { class:'ppl-log' }));
}

async function loadActivityCompany(body, id, renderForm) {
  const loading = el('p', { role:'status', text:'회사 정보를 불러오는 중…' });
  body.replaceChildren(loading);
  let prospect;
  try { ({ prospect } = await rpc('erp_sales_parent_detail', { p_id:id })); }
  catch {
    if (loading.isConnected) body.replaceChildren(el('p', { role:'alert', text:'회사 정보를 불러오지 못했습니다.' }),
      button('다시 시도', () => loadActivityCompany(body,id,renderForm)));
    return;
  }
  if (!loading.isConnected) return;
  if (prospect.id !== id || !companyGroup(prospect)) {
    outdated = true;
    body.replaceChildren(el('p', { role:'alert', text:'영업 대상이 변경되었습니다. 창을 닫고 다시 확인해 주세요.' }));
    return;
  }
  renderForm(prospect);
}

function openPostal(selected) {
  const body = el('div');
  openDialog(selected.name + ' · 등기 상태 기록', body);
  void loadActivityCompany(body, selected.id, item => body.replaceChildren(postalForm(item)));
}

function postalForm(item) {
  const id = crypto.randomUUID();
  const status = select('postal', [['','상태 선택'], ...POSTAL.map(value => [value,value])], '');
  status.required = true;
  const replyFields = el('fieldset', { class:'is-wide ppl-field', hidden:true, disabled:true },
    field('상대 창구',input({ name:'counterpart', maxlength:300, value:item.counterpart })),
    field('다음 행동',input({ name:'next_action', maxlength:500, value:item.next_action })),
    field('다음 날짜',input({ name:'next_action_on', type:'date', value:item.next_action_on })));
  status.addEventListener('change', () => { replyFields.hidden = replyFields.disabled = status.value !== '회신'; });
  return form('기록 저장', [
      el('p', { class:'ppl-hint is-wide', text:'자료 발송 단계에 기록합니다. 발송·배달·담당자 수신은 보고로 남기며 회신만 접촉으로 집계합니다.' }),
      field('등기 상태',status),
      field('일시',input({ type:'datetime-local', name:'at', required:true, value:localNow(), max:localNow() })),
      performerField(item,true), replyFields,
      field('확인 근거',area({ name:'note', required:true, maxlength:470, rows:3, oninput:event => {
        const control = event.currentTarget;
        control.setCustomValidity(control.value.trim() ? '' : '확인 근거를 입력해 주세요.');
      } }),true)
    ], values => {
      const reply = values.postal === '회신';
      return recordActivity(id,item,{
        ...(data.activity_results && { outcome:reply ? 'connected_received' : values.postal === '담당자 수신' ? 'received' : 'sent' }),
        kind:reply ? 'reply' : 'report', stage:'material', channel:'other',
        occurred_at:new Date(values.at).toISOString(), salesperson:values.salesperson, counterpart:reply ? values.counterpart : '',
        note:postalPrefix(values.postal) + ' ' + values.note.trim(),
        next_action:reply ? values.next_action : '', next_action_on:reply ? values.next_action_on : null
      });
    });
}

function openActivity(selected, initialKind = 'contact') {
  const company = select('company', data.items.map(i => [i.id, i.name]).sort((a, b) => a[1].localeCompare(b[1], 'ko')),
    selected?.id || selectedId || data.items[0]?.id);
  const forms = new Map();
  const body = el('div');
  function showForm(current) {
    if (!forms.has(current.id)) forms.set(current.id, activityForm(current, initialKind, company));
    body.replaceChildren(forms.get(current.id));
    (body.querySelector('[name=channel]:checked') || body.querySelector('[name=channel]')).focus();
  }
  function showCompany() {
    const id = company.value;
    if (crm() && !forms.has(id)) return void loadActivityCompany(body,id,showForm);
    showForm(data.items.find(item => item.id === id));
  }
  body.addEventListener('submit', event => {
    if ([...forms.values()].some(node => node !== event.target && node.dataset.edited) &&
        !window.confirm('다른 회사에 작성한 활동 초안이 있습니다. 현재 회사만 저장하고 다른 초안을 버릴까요?')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  body.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing || event.repeat) return;
    event.preventDefault();
    if (!saving) body.querySelector('form')?.requestSubmit();
  });
  company.addEventListener('change', showCompany);
  openDialog('활동 기록', field('회사',company,true), body);
  void showCompany();
}

async function recordActivity(id, item, values) {
  if (crm()) {
    const { prospect, activities } = await rpc('erp_sales_parent_detail', { p_id:item.id });
    // A lost response can leave a successful write on the server. Retry with the same request ID.
    if (!activities.some(a => a.id === id) && (prospect.revision !== item.revision ||
      prospect.next_action !== item.next_action || prospect.next_action_on !== item.next_action_on)) {
      throw new Error('ERP_REVISION_CONFLICT');
    }
    values.expected_revision = item.revision;
  }
  await rpc('erp_sales_parent_record_activity', { p_id:id, p_prospect_id:item.id, p_data:values });
  selectedId = item.id;
}

function activityForm(current, initialKind, company) {
  const id = crypto.randomUUID();
  const choices = (label, name, options) => el('fieldset', { class:'ppl-channels is-wide' },
    el('legend', { text:label }), ...options.map(([value,text]) => el('label', {},
      input({ type:'radio', name, value, required:true, checked:value === 'keep' }), el('span', { text }))));
  const channels = choices('활동 방법','channel', [
    ['phone','전화'],['kakao','카톡'],['meeting','미팅'],['mail','메일'],['material','자료 전달'],['other','기타']
  ]);
  const visit = input({ type:'checkbox', name:'visit' });
  const inPerson = el('label', { class:'ppl-visit is-wide', hidden:true }, visit, '직접 방문한 경우에만 방문으로 기록');
  const at = input({ type:'datetime-local', name:'at', required:true, value:localNow(), max:localNow() });
  // The minute shown in the editor can precede a schedule update made seconds ago.
  // Keep the exact timestamp stable across retries of the same request.
  let useNow = true;
  let submittedAt;
  at.addEventListener('input', () => { useNow = false; submittedAt = undefined; });
  const time = el('div', { class:'ppl-field' }, field('일시', at),
    el('div', { class:'ppl-quick' }, ...['지금','어제 같은 시각'].map((label, days) => button(label, () => {
      const now = localNow();
      at.max = now;
      at.value = shiftDate(now.slice(0,10), -days) + now.slice(10);
      at.dispatchEvent(new Event('input', { bubbles:true }));
      useNow = days === 0;
    }, { class:'ppl-log' }))));
  const counterpart = input({ name:'counterpart', maxlength:300 });
  const note = input({ name:'note', required:true, maxlength:500, pattern:'.*\\S.*', placeholder:'한 줄로 적어 주세요' });
  const confirmed = taskInfo(current.next_action).type === 'confirmed';
  const next = area({ name:'next_action', rows:3, maxlength:500, readonly:confirmed,
    placeholder:confirmed ? '확정 일정 유지' : '비우면 확인 필요로 표시됩니다' });
  const nextOn = input({ type:'date', name:'next_action_on' });
  const kind = select('kind', Object.entries(KINDS), initialKind);
  const outcome = select('outcome', [], '');
  const feedback = el('small',{class:'ppl-hint is-wide','aria-live':'polite'});
  function previewResult() {
    feedback.hidden = !outcome.value;
    feedback.textContent = outcome.value ? '진행표 반영 · ' + OUTCOMES[outcome.value] : '';
  }
  outcome.addEventListener('change',previewResult);
  function outcomes() {
    const internal = internalTargets[kind.value];
    const keys = internal ? [] : kind.value === 'first_material' ? ['sent'] :
      [...(['contact','followup'].includes(kind.value) ? ['attempt'] : []),
       'connected','discussion','connected_received','meeting_received'];
    outcome.replaceChildren(new Option('결과 미지정 · 단계 유지', ''),
      ...keys.map(key => new Option(OUTCOMES[key].split(' → ')[0],key)));
    outcome.disabled = !keys.length;
    previewResult();
  }
  kind.addEventListener('change',outcomes);
  outcomes();
  const phase = STAGES.find(s => current.stages?.[s.key]?.state === 'progress');
  const stage = select('stage', [['','단계 미지정'], ...STAGES.map(s => [s.key,s.label])], phase?.key || '');
  const recipient = field('고객사 상대 창구', counterpart);
  const schedule = choices('다음 연락','plan',[['tomorrow','내일'],['week','다음 주'],['custom','직접 선택'],['keep','기존 일정 유지']]);
  const dateField = field('다음 날짜', nextOn, true);
  if (confirmed) {
    for (const option of schedule.querySelectorAll('input:not([value="keep"])')) option.disabled = true;
    schedule.append(el('small', { class:'ppl-hint is-wide', text:'확정된 약속은 유지됩니다. 날짜나 내용은 회사의 ‘일정 변경’에서 수정하세요.' }));
  }
  const planText = el('div', { class:'ppl-fast-plan ppl-hint is-wide', 'aria-live':'polite' });
  const drafts = new Map();
  let activeDraft;
  const selectedPlan = () => schedule.querySelector(':checked').value;
  function displayPlan() {
    nextOn.required = selectedPlan() === 'custom';
    dateField.hidden = !nextOn.required;
    const keepInternal = internalTargets[kind.value] && !next.value && !nextOn.value;
    const date = keepInternal ? current.next_action_on : nextOn.value;
    const action = keepInternal ? current.next_action : next.value;
    const task = taskInfo(action);
    planText.replaceChildren(el('strong', { text:date || '날짜 미정' }),
      ...(task.type !== 'general' ? [el('span', { class:'ppl-badge', text:task.label })] : []),
      el('span', { text:task.action || '다음 행동 미정' }));
  }
  schedule.addEventListener('change', () => {
    const plan = selectedPlan();
    if (plan === 'keep') {
      const defaults = activityDefaults(current,kind.value);
      next.value = defaults.next_action;
      nextOn.value = defaults.next_action_on;
    } else if (plan !== 'custom') nextOn.value = shiftDate(data.today, plan === 'week' ? 7 : 1);
    displayPlan();
    if (plan === 'custom') nextOn.focus();
  });
  nextOn.addEventListener('input', displayPlan);
  next.addEventListener('input', displayPlan);
  function sync() {
    const target = internalTargets[kind.value];
    const key = target ? kind.value : 'external';
    if (key === activeDraft) return;
    if (activeDraft) drafts.set(activeDraft, { counterpart:counterpart.value, next_action:next.value,
      next_action_on:nextOn.value, plan:selectedPlan() });
    activeDraft = key;
    const values = drafts.get(key) || activityDefaults(current, kind.value);
    recipient.firstElementChild.textContent = target || '고객사 상대 창구';
    counterpart.value = values.counterpart;
    next.value = values.next_action;
    nextOn.value = values.next_action_on;
    schedule.querySelector('[value="' + (values.plan || 'keep') + '"]').checked = true;
    displayPlan();
  }
  kind.addEventListener('change', sync);
  sync();

  let automaticMeeting = false;
  let prefix = '';
  function validateMemo() {
    note.setCustomValidity(note.value.length + prefix.length > 500 ? '방법 표시를 포함해 500자까지 기록할 수 있습니다.' : '');
  }
  note.addEventListener('input', validateMemo);
  kind.addEventListener('change', () => { automaticMeeting = false; });
  channels.addEventListener('change', event => {
    const method = event.target.value;
    visit.checked = false;
    inPerson.hidden = !['meeting','other','material'].includes(method);
    if (automaticMeeting || (crm() && method === 'meeting' && kind.value === 'contact')) {
      automaticMeeting = method === 'meeting';
      kind.value = automaticMeeting ? 'meeting' : 'contact';
    }
    outcomes();
    prefix = ({ kakao:'[카톡] ', material:'[자료 전달] ', meeting:'[미팅] ' })[method] || '';
    validateMemo();
  });

  const person = performerField(current, false, true);
  const advanced = el('details', { class:'is-wide' },
    el('summary', { text:'고급 설정' }),
    el('div', { class:'ppl-fast-options' },
      ...(crm() ? [field('활동 유형', kind), field('관련 단계 (분류용)', stage)] : []),
      time, field('다음 행동',next),
      data.activity_results && field('활동 결과 · 진행표 자동 반영', outcome, true)));
  advanced.addEventListener('invalid', () => { advanced.open = true; }, true);
  function requestedSchedule() {
    const original = activityDefaults(current, kind.value);
    if (confirmed) return { next_action:original.next_action, next_action_on:original.next_action_on };
    // Textareas normalize CRLF and CR to LF. Keep the stored text when no edit was made.
    const unchanged = next.value === original.next_action.replace(/\r\n?/g, '\n');
    return { next_action:unchanged ? original.next_action : next.value, next_action_on:nextOn.value };
  }
  function checkSchedule() {
    const { next_action:action, next_action_on:date } = requestedSchedule();
    if (internalTargets[kind.value] && !action.trim() && !date) return;
    const saved = data.items.find(item => item.id === current.id);
    if (saved && (saved.next_action_on || '') === date && (saved.next_action || '') === action.replace(/^ +| +$/g, '')) return;
    openDialog('활동 저장 완료 · 다음 연락 확인 필요',
      el('p', { role:'alert', text:current.name + '의 활동은 저장했습니다. ' +
        (saved ? '현재 일정이 입력한 내용과 다릅니다. 이전 시각의 활동은 더 최근 일정을 바꾸지 않습니다.' : '현재 일정을 확인할 수 없습니다.') +
        ' 회사의 다음 할 일에서 일정을 확인해 주세요.' }));
  }
  const node = form('기록 저장', [
      channels, inPerson, field('한 줄 메모', note, true),
      schedule, dateField, planText, person, recipient, advanced, data.activity_results && feedback,
      el('span', { class:'ppl-hint is-wide ppl-shortcut', text:'활동 기록은 발송·수령 증빙이 아닙니다. Ctrl/⌘ + Enter로 저장' }),
      !crm() && el('datalist', { id:'ppl-people' }, ...data.salespeople.map(name => el('option', { value:name })))
    ], async values => {
      company.disabled = true;
      try {
        submittedAt ??= useNow ? new Date().toISOString() : new Date(values.at).toISOString();
        await recordActivity(id, current, {
          ...(crm() ? { kind:values.kind, stage:values.stage, outcome:values.outcome } : {}),
          channel:values.visit ? 'visit' : (CHANNELS[values.channel] ? values.channel : 'other'), occurred_at:submittedAt, salesperson:values.salesperson,
          counterpart:values.counterpart || '', note:prefix + values.note.trim(), ...requestedSchedule()
        });
      } finally { company.disabled = false; }
    }, null, checkSchedule);
  node.classList.add('ppl-fast');
  return node;
}

function companyFields(item) {
  const entry = (label, name, attrs = {}) => field(label, input({ name, maxlength:300, value:item?.[name] ?? '', ...attrs }));
  return [
    entry('실무 담당자 (서류·면담)', 'owner'), entry('소개자', 'referrer'),
    ...(data.activity_results ? [entry('영업비 대상자 (약정 전)', 'reward_candidate', {maxlength:60}),
      el('p',{class:'ppl-hint',text:'실무 담당과 별개입니다. 지급은 보상 약정에서 등록 영업자를 확인하고 승인해야 합니다.'})] : []),
    entry('직원 수 (미상은 공란)', 'employee_count', { type:'number', min:0, max:2147483647, step:1 }),
    field('고용 상태', select('employment_status', Object.entries(JOBS), item?.employment_status || 'unknown')),
    entry('타사명', 'provider'), entry('타사 만료일', 'provider_end_on', { type:'date' }),
    entry('정보 출처', 'info_source', { maxlength:1000 }), entry('정보 확인일', 'verified_on', { type:'date', max:data.today }),
    field('재접촉 조건', input({ name:'recontact_condition', maxlength:1000, value:item?.recontact_condition || '' }), true),
    el('p', { class:'ppl-hint is-wide', text:'보류 시 타사 만료 30일 전부터 재접촉을 안내합니다. 고용 충족은 다음 날짜에 재확인하며, 미지정 시 정보 확인일에서 90일 뒤로 표시합니다.' })
  ];
}

function openAgreementParty(id) {
  const item = data.allItems.find(row => row.id === id);
  if (!mayOpenAgreements() || !data.can_write || !item || item.party_id || item.document_company_id) return;
  const used = new Set(data.allItems.map(row => row.party_id));
  const options = data.parties.filter(row => !used.has(row.id));
  const party = select('party_id', [['','거래처 선택'], ...options.map(row => [row.id,row.name])], '');
  party.required = true;
  party.setAttribute('aria-label','기존 거래처 연결');
  const returnToAgreement = () => {
    const current = data?.allItems?.find(row => row.id === id);
    if (current) void openAgreements(current);
  };
  openDialog(item.name + ' · 거래처 연결',
    el('p', { class:'ppl-hint', text:options.length ? '선택한 거래처의 법인명으로 회사 이름이 바뀝니다. 기존 상태와 이력은 유지됩니다.' : '연결할 수 있는 미사용 거래처가 없습니다.' }),
    options.length > 0 && form('연결 저장', [field('기존 거래처 연결', party, true)], async ({ party_id }) => {
      const { name, status, status_note, counterpart, next_action, next_action_on, memo } = item;
      await rpc('erp_sales_parent_save', { p_id:id, p_revision:item.revision,
        p_data:{ party_id, name, status, status_note, counterpart, next_action, next_action_on, memo } });
    }, null, returnToAgreement),
    button('약정으로 돌아가기', () => { if (closeDialog()) returnToAgreement(); }));
}

function openCompany(item, seed = null) {
  const draft = item || (crm() && seed ? { name:seed.name, info_source:seed.info_source, memo:seed.memo } : null);
  const id = item?.id || crypto.randomUUID();
  const used = new Set((data.allItems || data.items).filter(i => i.id !== item?.id).map(i => i.party_id));
  // A registered client keeps its ledger link; inactive parties are not in the list.
  const party = select('party_id', item?.document_company_id ? [[item.party_id, `${item.name} (등재 후 변경 불가)`]]
    : [['', '연결 안 함 (원장에 없는 후보)'], ...data.parties.filter(p => !used.has(p.id)).map(p => [p.id, p.name])], item?.party_id || '');
  const name = input({ name:'name', required:true, maxlength:200, value:draft?.name || '' });
  const syncParty = () => {
    const match = data.parties.find(p => p.id === party.value);
    if (match) name.value = match.name;
    name.readOnly = Boolean(match);
  };
  party.addEventListener('change', syncParty);
  syncParty();
  const status = select('status', Object.entries(STATUSES), item?.status || 'active');
  const reason = input({ name:'status_note', maxlength:1000, value:item?.status_note || '' });
  const requireReason = () => { reason.required = status.value !== 'active'; };
  status.addEventListener('change', requireReason);
  requireReason();
  const nextOn = input({ type:'date', name:'next_action_on', value:item?.next_action_on || '' });
  openDialog(item ? `${item.name} 정보 수정` : '회사 추가',
    form('저장', [
      field('기존 거래처 연결', party, true), field('회사 이름', name, true), field('상태', status),
      field('보류·종료 사유', reason), field('상대 창구', input({ name:'counterpart', maxlength:300, value:item?.counterpart || '' }), true),
      field('다음 행동', input({ name:'next_action', maxlength:500, value:item?.next_action || '' }), true),
      field('다음 날짜', nextOn), quickDates(nextOn),
      ...(crm() ? companyFields(draft) : []),
      field('메모', area({ name:'memo', rows:6, maxlength:12000 }, draft?.memo), true)
    ], async values => {
      const target = root;
      const payload = crm() ? {
        ...values, employee_count:values.employee_count === '' ? null : Number(values.employee_count),
        provider_end_on:values.provider_end_on || null, verified_on:values.verified_on || null
      } : values;
      await rpc('erp_sales_parent_save', { p_id:id, p_revision:item?.revision || 0, p_data:payload });
      if (target === root && values.status !== item?.status) {
        filter = values.status !== 'active' ? 'paused' : !crm() && item && isComplete(item) ? 'done' : 'active';
        criteria = {};
      }
    }));
  if (seed && crm()) dirty = true;
}

function openRegister(item) {
  if (!item.party_id) {
    openDialog(`${item.name} · 월간 용역 서류에 등재`,
      el('p', { text:'먼저 거래처 원장의 회사와 연결해 주세요. 등재하면 세금계산서·입금 확인도 이 거래처로 이어집니다.' }),
      el('p', { class:'ppl-hint', text:'목록에 없으면 기준정보·매출 관리의 거래처에서 사업자등록번호로 먼저 등록해 주세요.' }),
      el('div', { class:'ppl-form-actions' }, button('거래처 연결하기', () => openCompany(item), { kind:'button' })));
    return;
  }
  const { next_sequence, share_total, start_month } = data.documents;
  const left = Number((100 - share_total).toFixed(3));
  const number = attrs => input({ type:'number', required:true, ...attrs });
  openDialog(`${item.name} · 월간 용역 서류에 등재`,
    form('등재 확정', [
      el('p', { class:'ppl-hint is-wide', text:`시작 월부터 공문·견적서·결과보고서 대상에 들어갑니다. 등재된 회사의 지분 합계는 ${Number(share_total)}%, 남은 지분은 ${left}%입니다.` }),
      field('약칭 (탭·파일 이름)', input({ name:'key', required:true, maxlength:20, autocomplete:'off' })),
      field('법인명 (서류 수신처)', input({ name:'name', required:true, maxlength:40, value:item.name })),
      field('지분 (%)', number({ name:'share', min:0.001, max:left, step:0.001 })),
      field('계약 인원 한도 (명)', number({ name:'cap', min:1, max:9999 })),
      field('지급일수 (일)', number({ name:'pay', min:1, max:365 })),
      field('문서 순번', number({ name:'seq', min:1, max:99, value:next_sequence })),
      field('시작 월', input({ type:'month', name:'start', required:true, min:start_month, value:start_month })),
      el('p', { class:'ppl-hint is-wide', text:`${start_month}부터 선택할 수 있습니다. 확정했거나 발송이 진행된 달에는 넣을 수 없습니다.` })
    ], values => rpc('erp_sales_parent_register_client', { p_id:item.id, p_revision:item.revision, p_data:values }),
    values => [
      el('p', { text:'등재 내용을 확인해 주세요. 이 화면에서는 등재를 취소할 수 없습니다.' }),
      el('dl', { class:'ppl-facts' }, ...[['거래처', item.name], ['약칭', values.key], ['법인명', values.name], ['지분', `${values.share}%`],
        ['인원 한도', `${values.cap}명`], ['지급일수', `${values.pay}일`], ['문서 순번', values.seq], ['시작 월', values.start]]
        .flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })])),
      el('p', { class:'ppl-hint', text:'계약·매출·수금 자료와 월간 서류는 자동으로 만들지 않습니다.' })
    ]));
}

const activityLabel = activity => [KINDS[activity.kind] || '접촉', OUTCOMES[activity.outcome] || STAGES.find(s => s.key === activity.stage)?.label].filter(Boolean).join(' · ');

export function byPerformer(activities) {
  const groups = new Map();
  for (const activity of [...activities].sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))) {
    if (!groups.has(activity.salesperson)) groups.set(activity.salesperson, []);
    groups.get(activity.salesperson).push(activity);
  }
  return groups;
}

function timelineEvent(a) {
  const note = a.note || '';
  const postal = POSTAL.find(status => note.startsWith(postalPrefix(status)));
  const tag = note.match(/^\[(카톡|자료 전달|미팅)\]/)?.[1];
  const title = postal ? '등기 · ' + postal : tag || (a.kind === 'meeting' ? '미팅' :
    [CHANNELS[a.channel] !== '기타' && CHANNELS[a.channel], a.kind !== 'contact' && KINDS[a.kind]].filter(Boolean).join(' · ') || '접촉');
  const memo = note.slice(postal ? postalPrefix(postal).length : tag ? tag.length + 2 : 0)
    .replace(/\((?:시각|시간)\s*미(?:확인|상)\)/g,'').trim();
  const time = new Date(a.occurred_at).toLocaleTimeString('ko-KR', { timeZone:'Asia/Seoul', hourCycle:'h23', hour:'2-digit', minute:'2-digit' });
  // Legacy date-only imports use noon KST as a placeholder.
  const unknown = /(?:시각|시간)\s*미(?:확인|상)/.test(note) || (time === '12:00' && !/정오|12:00|낮 12시/.test(note));
  const meta = [!unknown && time, a.salesperson, a.counterpart && '→ ' + a.counterpart].filter(Boolean).join(' · ');
  const next = [a.next_action_on,a.next_action].filter(Boolean).join(' · ');
  return el('li', { class:'ppl-event' },
    el('strong', { text:title }),
    memo && el('p', { text:memo.length > 100 ? memo.slice(0,100) + '…' : memo }),
    meta && el('small', { text:meta }),
    (memo.length > 100 || next || a.stage || a.outcome || tag || postal) && el('details', {},
      el('summary', { text:'상세' }),
      memo.length > 100 && el('p', { text:memo }),
      el('p', { text:activityLabel(a) }),
      next && el('p', { text:'당시 다음 행동 · ' + next })));
}

function history(activities) {
  const list = el('div', { class:'ppl-timeline' });
  function show(entries) {
    const days = new Map();
    for (const entry of [...entries].sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))) {
      const day = kstDay(entry.occurred_at);
      if (!days.has(day)) days.set(day, el('ul', {}));
      const event = timelineEvent(entry);
      if (!days.get(day).childElementCount) event.prepend(el('time', { datetime:day, text:day }));
      days.get(day).append(event);
    }
    list.replaceChildren(...Array.from(days.values(), events => el('section', {}, events)));
  }
  show(activities);
  if (!crm()) return list;
  const groups = byPerformer(activities);
  const who = select('performer', [['','모든 수행자'], ...Array.from(groups, ([name, entries]) =>
    [name, `${name} · ${entries.length}건 · 최근 ${activityLabel(entries[0])}`])], '');
  who.setAttribute('aria-label','수행자별 이력');
  who.addEventListener('change', () => show(groups.get(who.value) || activities));
  const explanation = el('p', { class:'ppl-hint', hidden:true, text:data.activity_results
    ? '활동은 모든 기록입니다. 접촉 횟수에서는 소개·보고·인계, 연락 시도, 자료 발송·수신만 한 기록을 뺍니다.'
    : '활동은 모든 기록입니다. 접촉 횟수에서는 소개·보고·인계를 뺍니다.' });
  const help = button('?', () => {
    explanation.hidden = !explanation.hidden;
    help.setAttribute('aria-expanded', String(!explanation.hidden));
  }, { kind:'ppl-count-help', 'aria-label':'활동 건수와 접촉 횟수 차이', 'aria-expanded':'false' });
  return el('div', {}, el('div', { class:'ppl-history-head' },
    el('strong', { text:`활동 이력 ${activities.length}건` }), help, who), explanation, list);
}

async function openDetail(id) {
  const target = root;
  const snapshot = data;
  let detail;
  try { detail = await rpc('erp_sales_parent_detail', { p_id:id }); }
  catch (error) { if (target === root && target.isConnected) window.alert(errorText(error)); return; }
  if (target !== root || !target.isConnected || snapshot !== data || dialog) return;
  showDetail(detail);
}

function companyFacts(item) {
  return el('dl', { class:'ppl-facts' },
      ...[['상태', `${STATUSES[item.status]}${item.status_note ? ` · ${item.status_note}` : ''}`],
        ['상대 창구', item.counterpart], ['다음 행동', [item.next_action_on,item.next_action].filter(Boolean).join(' · ')],
        ...(crm() ? [
          ...(sentPost(item) ? [['1차 등기우편', (combinedPost(item) ? '통합 발송 완료 · ' : '발송 완료 · ') + postStatus(item)]] : []),
          ['실무 담당', item.owner], ['소개자', item.referrer], ['영업비 대상(약정 전)',item.reward_candidate], ['직원 수', item.employee_count != null && sizeLabel(item)], ['고용 상태', item.employment_status !== 'unknown' && JOBS[item.employment_status]],
          ['타사명', item.provider], ['타사 만료일', item.provider_end_on], ['정보 출처', item.info_source], ['정보 확인일', item.verified_on],
          ['재접촉 조건', item.recontact_condition], ['접촉 상대', item.people?.join(' · ')],
          ['활동 집계', Object.entries(KINDS).filter(([key]) => item.kind_counts?.[key]).map(([key,label]) => label + ' ' + item.kind_counts[key] + '건').join(' · ')]
        ] : []),
        ['메모', item.memo]].filter(([,value]) => value).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })]));
}

function showDetail(detail) {
  const item = detail.prospect;
  openDialog(item.name,
    mayOpenAgreements() && button('영업자·보상 약정', () => openAgreements(item)),
    data.can_write && el('div', { class:'ppl-actions' },
      button('활동 기록', () => openActivity(item), { kind:'button' }), button('정보 수정', () => openCompany(item)),
      crm() && button('인계 기록', () => openActivity(item, 'handoff'))),
    companyFacts(item),
    el('h4', { text:'단계' }),
    el('ul', { class:'ppl-list' }, ...STAGES.map(stage => {
      const value = item.stages?.[stage.key];
      return el('li', {}, el('strong', { text:`${stage.label} · ${value?.state && value.state !== 'none' ? stage[value.state] : unconfirmedLabel(item, stage.key)}${value?.on ? ` · ${value.on}` : ''}` }),
        value?.note && el('p', { text:value.note }));
    })),
    detail.activities.length ? history(detail.activities)
      : el('p', { text:'아직 기록이 없습니다.' }));
}
