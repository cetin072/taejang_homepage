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

export function attention(item, today) {
  if (item.status !== 'active' || isComplete(item)) return [];
  const reasons = [];
  if (!item.last_contact_at) reasons.push('접촉 기록 없음');
  else {
    const days = daysBetween(kstDay(item.last_contact_at), today);
    if (days >= STALE_DAYS) reasons.push(`${days}일 접촉 없음`);
  }
  if (!String(item.next_action || '').trim()) reasons.push('다음 행동 없음');
  return reasons;
}

export function sortItems(items, today) {
  const rank = item => item.status !== 'active' ? 3 : isComplete(item) ? 2 : attention(item, today).length ? 0 : 1;
  const contact = item => item.last_contact_at ? Date.parse(item.last_contact_at) : 0;
  return [...items].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? contact(a) - contact(b) : 0)
    || String(a.next_action_on || '9999').localeCompare(String(b.next_action_on || '9999'))
    || a.name.localeCompare(b.name, 'ko'));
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

let root = null, data = null, filter = 'active', dialog = null, dirty = false, saving = false, outdated = false;

export function hasUnsavedChanges() { return Boolean(root?.isConnected && dialog?.isConnected && (dirty || saving)); }

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter(child => child !== null && child !== undefined && child !== false));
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
  root = el('section', { class:'dashboard-section ppl', 'aria-labelledby':'ppl-title' });
  data = null; dialog = null; dirty = false; saving = false; outdated = false; filter = 'active';
  container.replaceChildren(root);
  await refresh();
}

async function refresh() {
  const target = root;
  if (!data) target.replaceChildren(el('p', { role:'status', text:'유치 현황을 불러오는 중…' }));
  try {
    const next = await rpc('erp_sales_parent_list', {});
    if (target !== root || !target.isConnected) return;
    data = next;
    render();
  } catch (error) {
    if (target !== root || !target.isConnected) return;
    data = null;
    target.replaceChildren(el('p', { role:'alert', class:'ppl-error', text:
      String(error?.message || '').includes('ERP_FORBIDDEN') ? ERRORS.ERP_FORBIDDEN : '유치 현황을 불러오지 못했습니다.' }),
      button('다시 시도', () => void refresh()));
  }
}

function render() {
  const items = sortItems(data.items, data.today);
  const groups = {
    active: items.filter(i => i.status === 'active' && !isComplete(i)),
    done: items.filter(i => i.status !== 'hold' && i.status !== 'closed' && isComplete(i)),
    paused: items.filter(i => i.status !== 'active'),
    all: items
  };
  const needs = items.filter(i => attention(i, data.today).length).length;
  const tabs = [['active', '진행 중'], ['done', '완료'], ['paused', '보류·종료'], ['all', '전체']];
  const list = groups[filter];
  root.replaceChildren(
    el('header', { class:'ppl-head' },
      el('div', {},
        el('h2', { id:'ppl-title', text:'모회사 유치 현황' }),
        el('p', { class:'ppl-summary', text:`확인 필요 ${needs}곳 · 14일 이상 접촉이 없거나 다음 행동이 없는 회사를 먼저 보여 줍니다.` })),
      data.can_write && el('div', { class:'ppl-actions' },
        button('활동 기록', () => openActivity(null), { kind:'button', disabled:!data.items.length }),
        button('회사 추가', () => openCompany(null)))),
    el('div', { class:'ppl-tabs', role:'group', 'aria-label':'상태별 보기' },
      ...tabs.map(([key, label]) => button(`${label} ${groups[key].length}`, () => { filter = key; render(); },
        { class:'ppl-tab', 'aria-pressed':String(filter === key) }))),
    list.length ? el('div', { class:'ppl-board' },
      el('div', { class:'ppl-row ppl-columns', 'aria-hidden':'true' },
        el('span', { text:'회사' }),
        ...STAGES.map(s => el('span', { class:s.final ? 'ppl-final' : '', text:s.label })),
        el('span', { text:'다음 행동' })),
      ...list.map(row)) : el('p', { class:'ppl-empty', text:'표시할 회사가 없습니다.' }),
    el('p', { class:'ppl-note', text:'계약 완료·주식대금 입금·주주명부 등재는 순서와 관계없이 각각 확인하며, 셋 다 확인되면 완료입니다. 단계 변경만으로는 매출·계약 원장과 월간 용역 서류가 바뀌지 않으며, 완료 회사는 등재 버튼으로 직접 추가합니다.' }));
}

function row(item) {
  const reasons = attention(item, data.today);
  const complete = isComplete(item);
  const overdue = item.status === 'active' && !complete && item.next_action_on && item.next_action_on < data.today;
  return el('article', { class:`ppl-row ppl-item${reasons.length ? ' is-attention' : ''}`, 'data-company':item.id, 'aria-label':item.name },
    el('div', { class:'ppl-company' },
      button(item.name, () => void openDetail(item.id), { kind:'ppl-name' }),
      el('small', { text:item.last_contact_at
        ? `접촉 ${item.contact_count}회 · 마지막 ${dateText(kstDay(item.last_contact_at))}${item.last_salesperson ? ` ${item.last_salesperson}` : ''}`
        : '접촉 0회' }),
      el('span', { class:'ppl-badges' },
        item.status !== 'active' && el('span', { class:'ppl-badge', text:STATUSES[item.status] }),
        complete && el('span', { class:'ppl-badge is-done', text:'완료' }),
        item.document_company_id && el('span', { class:'ppl-badge is-done', text:`등재됨 · ${item.document_start_month}부터` }),
        ...reasons.map(text => el('span', { class:'ppl-badge is-warn', text }))),
      data.documents && (item.document_company_id
        ? button('월간 용역 서류 열기', () => openDocuments(item), { class:'ppl-log', 'aria-label':`${item.name} 월간 용역 서류 열기` })
        : data.can_write && complete && item.status === 'active'
          && button('월간 용역 서류에 등재', () => openRegister(item), { class:'ppl-log', 'aria-label':`${item.name} 월간 용역 서류에 등재` }))),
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

function stageCell(item, stage) {
  const value = item.stages?.[stage.key];
  const state = value?.state || 'none';
  const label = state === 'confirmed' ? '확인됨' : state === 'progress' ? '진행' : '미착수';
  const description = `${item.name} ${stage.label}: ${state === 'none' ? '미착수' : stage[state]}${value?.on ? ` ${value.on}` : ''}${value?.note ? ` · ${value.note}` : ''}`;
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
function form(submitLabel, fields, save, review = null) {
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
  node.addEventListener('input', () => { dirty = true; });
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
    try {
      await save(Object.fromEntries(new FormData(node)));
      saving = false;
      if (target !== root || !target.isConnected) return;
      closeDialog(true);
      await refresh();
    } catch (error) {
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
  const state = select('state', [...(locked ? [] : [['none', '미착수'], ['progress', `진행 · ${stage.progress}`]]), ['confirmed', `확인됨 · ${stage.confirmed}`]], value.state);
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
    el('p', { class:'ppl-hint', text:locked ? '월간 용역 서류에 등재된 회사라 확인됨에서 되돌릴 수 없습니다. 날짜와 근거는 고칠 수 있습니다.'
      : '증빙이 없는 완료 보고는 ‘진행’으로 두고 메모에 남겨 주세요.' }),
    form('저장', [field('상태', state), field('날짜', on), field('근거 메모', note, true)],
      values => rpc('erp_sales_parent_save_stage', { p_id:item.id, p_revision:item.revision, p_stage:stage.key,
        p_state:values.state, p_on:values.on || null, p_note:values.note })));
}

function localNow() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return now.toISOString().slice(0, 16);
}

function openActivity(selected) {
  const id = crypto.randomUUID();
  const company = select('company', data.items.map(i => [i.id, i.name]).sort((a, b) => a[1].localeCompare(b[1], 'ko')),
    selected?.id || data.items[0]?.id);
  const channels = el('fieldset', { class:'ppl-channels is-wide' }, el('legend', { text:'방법' }),
    ...Object.entries(CHANNELS).map(([key, text]) => el('label', {},
      input({ type:'radio', name:'channel', value:key, required:true, checked:key === 'phone' }), el('span', { text }))));
  const at = input({ type:'datetime-local', name:'at', required:true, value:localNow(), max:localNow() });
  const person = input({ name:'salesperson', required:true, maxlength:60, list:'ppl-people', autocomplete:'off' });
  const counterpart = input({ name:'counterpart', maxlength:300 });
  const note = input({ name:'note', required:true, maxlength:500, placeholder:'한 줄로 적어 주세요' });
  const next = input({ name:'next_action', maxlength:500, placeholder:'비우면 확인 필요로 표시됩니다' });
  const nextOn = input({ type:'date', name:'next_action_on' });
  const previous = el('p', { class:'ppl-hint is-wide' });
  let current;
  const sync = () => {
    current = data.items.find(i => i.id === company.value);
    counterpart.value = current?.counterpart || '';
    previous.replaceChildren(current?.next_action ? el('span', { text:`이전 다음 행동: ${current.next_action}` }) : '',
      current?.next_action ? button('그대로 사용', () => {
        next.value = current.next_action; nextOn.value = current.next_action_on || ''; dirty = true;
      }, { class:'ppl-log' }) : '');
  };
  company.addEventListener('change', sync);
  sync();
  const inDays = days => () => {
    const day = new Date(`${data.today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + days);
    nextOn.value = day.toISOString().slice(0, 10); dirty = true;
  };
  openDialog('활동 기록',
    form('기록 저장', [
      field('회사', company, true), channels, field('일시', at), field('영업자 이름', person),
      field('상대 창구', counterpart, true), field('한 줄 메모', note, true), field('다음 행동', next, true), previous,
      field('다음 날짜', nextOn),
      el('div', { class:'ppl-quick' }, button('1주 뒤', inDays(7), { class:'ppl-log' }), button('2주 뒤', inDays(14), { class:'ppl-log' })),
      el('datalist', { id:'ppl-people' }, ...data.salespeople.map(name => el('option', { value:name })))
    ], values => rpc('erp_sales_parent_record_activity', { p_id:id, p_prospect_id:values.company, p_data:{
      channel:values.channel, occurred_at:new Date(values.at).toISOString(), salesperson:values.salesperson,
      counterpart:values.counterpart, note:values.note, next_action:values.next_action, next_action_on:values.next_action_on
    } })));
  person.focus();
}

function openCompany(item) {
  const id = item?.id || crypto.randomUUID();
  const used = new Set(data.items.filter(i => i.id !== item?.id).map(i => i.party_id));
  // A registered client keeps its ledger link; inactive parties are not in the list.
  const party = select('party_id', item?.document_company_id ? [[item.party_id, `${item.name} (등재 후 변경 불가)`]]
    : [['', '연결 안 함 (원장에 없는 후보)'], ...data.parties.filter(p => !used.has(p.id)).map(p => [p.id, p.name])], item?.party_id || '');
  const name = input({ name:'name', required:true, maxlength:200, value:item?.name || '' });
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
  openDialog(item ? `${item.name} 정보 수정` : '회사 추가',
    form('저장', [
      field('기존 거래처 연결', party, true), field('회사 이름', name, true), field('상태', status),
      field('보류·종료 사유', reason), field('상대 창구', input({ name:'counterpart', maxlength:300, value:item?.counterpart || '' }), true),
      field('다음 행동', input({ name:'next_action', maxlength:500, value:item?.next_action || '' }), true),
      field('다음 날짜', input({ type:'date', name:'next_action_on', value:item?.next_action_on || '' })),
      field('메모', area({ name:'memo', rows:6, maxlength:12000 }, item?.memo), true)
    ], values => rpc('erp_sales_parent_save', { p_id:id, p_revision:item?.revision || 0, p_data:values })));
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
      el('p', { text:'아래 내용으로 등재합니다. 등재한 회사는 이 화면에서 취소할 수 없습니다.' }),
      el('dl', { class:'ppl-facts' }, ...[['거래처', item.name], ['약칭', values.key], ['법인명', values.name], ['지분', `${values.share}%`],
        ['인원 한도', `${values.cap}명`], ['지급일수', `${values.pay}일`], ['문서 순번', values.seq], ['시작 월', values.start]]
        .flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })])),
      el('p', { class:'ppl-hint', text:'계약·매출·수금 자료와 월간 서류는 자동으로 만들지 않습니다.' })
    ]));
}

async function openDetail(id) {
  const target = root;
  let detail;
  try { detail = await rpc('erp_sales_parent_detail', { p_id:id }); }
  catch (error) { if (target === root && target.isConnected) window.alert(errorText(error)); return; }
  if (target !== root || !target.isConnected) return;
  const item = detail.prospect;
  const when = value => new Date(value).toLocaleString('ko-KR', { timeZone:'Asia/Seoul', dateStyle:'medium', timeStyle:'short' });
  openDialog(item.name,
    data.can_write && el('div', { class:'ppl-actions' },
      button('활동 기록', () => openActivity(item), { kind:'button' }), button('정보 수정', () => openCompany(item))),
    el('dl', { class:'ppl-facts' },
      ...[['상태', `${STATUSES[item.status]}${item.status_note ? ` · ${item.status_note}` : ''}`],
        ['상대 창구', item.counterpart], ['다음 행동', `${item.next_action}${item.next_action_on ? ` (${item.next_action_on})` : ''}`],
        ['메모', item.memo]].flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value || '-' })])),
    el('h4', { text:'단계' }),
    el('ul', { class:'ppl-list' }, ...STAGES.map(stage => {
      const value = item.stages?.[stage.key];
      return el('li', {}, el('strong', { text:`${stage.label} · ${value?.state && value.state !== 'none' ? stage[value.state] : '미착수'}${value?.on ? ` · ${value.on}` : ''}` }),
        value?.note && el('p', { text:value.note }));
    })),
    el('h4', { text:`활동 기록 ${detail.activities.length}건` }),
    detail.activities.length ? el('ul', { class:'ppl-list' }, ...detail.activities.map(a => el('li', {},
      el('strong', { text:`${when(a.occurred_at)} · ${CHANNELS[a.channel]} · ${a.salesperson}${a.counterpart ? ` → ${a.counterpart}` : ''}` }),
      el('p', { text:a.note }),
      a.next_action && el('small', { text:`다음 행동: ${a.next_action}${a.next_action_on ? ` (${a.next_action_on})` : ''}` }))))
      : el('p', { text:'아직 기록이 없습니다.' }));
}
