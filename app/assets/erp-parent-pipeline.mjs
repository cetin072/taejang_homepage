// 모회사 유치 현황. 권한과 입력 검증은 erp_sales_parent_* RPC가 최종 책임진다.
import { SIDES, STATES, agreedNote, negotiationView, openLink, openRecord, openSettle, sortTopics } from './erp-parent-topics.mjs';
import { openAgents, openAssign, peopleSection } from './erp-parent-agents.mjs';
import { CALLS, callStopped, retryScheduled, stopCondition, calledToday, callOnly, callRank, callStatus, callTally, contactLine, manualWorkGroup, needsCall, phoneParts, recordBox, rosterFacts } from './erp-parent-quick.mjs';
import { GRADES, emptyFilter, gradeLabel, leadFacts, levyText, mountLeads, recheckField, scaleText } from './erp-parent-leads.mjs';

// now는 배지에 쓰는 진행 중 표현이다.
export const STAGES = Object.freeze([
  { key:'contact', label:'접촉', now:'연락 시도', progress:'연락 시도', confirmed:'담당자와 대화함' },
  { key:'review', label:'제안·협의', now:'협의 중', progress:'자료 발송, 조건 협의', confirmed:'인원·지분·금액 합의' },
  { key:'verbal', label:'구두 확정', now:'상대 검토 중', progress:'상대 내부 검토 중', confirmed:'참여하겠다고 답함' },
  { key:'contract', label:'계약', now:'작성 중', progress:'초안 발송 → 조율 → 최종안', confirmed:'양측 날인', final:true },
  { key:'payment', label:'출자금', now:'입금 대기', progress:'입금 대기', confirmed:'입금 확인', final:true },
  { key:'register', label:'주주명부', now:'서류 준비', progress:'법무사 서류 준비', confirmed:'등재 확인', final:true },
  { key:'inclusion', label:'산입 시작', now:'공단 등록 중', progress:'공단 등록 중', confirmed:'첫 산입월 확인' }
]);
const STEPS = Object.freeze({
  contract:{ state:'progress', options:[['draft','초안 발송'],['negotiating','문구 조율'],['final','최종안 합의']] },
  payment:{ state:'confirmed', options:[['first','1차 입금 · 증자분 남음'],['full','전액 입금']] }
});
const stepLabel = (key, step) => STEPS[key]?.options.find(([value]) => value === step)?.[1] || '';
const LATE = ['verbal','contract','payment','register','inclusion'];
const moved = value => ['progress','confirmed'].includes(value?.state);

// 자료 발송·수신은 제안·협의의 진행 근거다. 수신만으로 조건 합의를 확인으로 보지 않는다.
export function stageValue(item, key) {
  const value = item.stages?.[key];
  if (key === 'review' && !value && moved(item.stages?.material)) {
    return { state:'progress', on:item.stages.material.on, note:'', derived:true };
  }
  return value || { state:'none', on:'', note:'' };
}
const CHANNELS = Object.freeze({ visit:'방문', phone:'전화', mail:'메일', other:'기타' });
const STATUSES = Object.freeze({ active:'협의 중', hold:'보류', closed:'종료' });
export const STALE_DAYS = 14;

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Seoul' });
const timeFormat = new Intl.DateTimeFormat('ko-KR', { timeZone:'Asia/Seoul', hourCycle:'h23', hour:'2-digit', minute:'2-digit' });
const kstDay = value => dayFormat.format(new Date(value));
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
export const isComplete = item => STAGES.filter(s => s.final).every(s => item.stages?.[s.key]?.state === 'confirmed');

const isMember = item => item.info_source?.includes('경남경총 회원사');
const sentPost = item => isMember(item) && item.memo?.includes('[1차 등기우편 발송 완료]');
const combinedPost = item => /\[[^\]\r\n]+ 통합 발송\]/.test(item.memo);
const talked = item => Boolean(item.last_contact_at || item.contact_count > 0) || LATE.some(key => moved(item.stages?.[key]));
const pendingPost = item => sentPost(item) && !talked(item) && item.stages?.material?.state !== 'confirmed' && !(item.kind_counts?.reply > 0);
const postStatus = item => pendingPost(item) ? (item.kind_counts?.report ? '회신 미확인 · 수신 여부는 활동에서 확인' : '등기 수신·회신 미확인')
  : item.stages?.material?.state === 'confirmed' ? '자료 단계 확인됨 · 등기 수신 여부 별도 확인'
  : '회신 기록 있음 · 등기 수신 여부 별도 확인';

const postNote = item => sentPost(item) && !talked(item) ? postStatus(item) : '';
export const shareLeft = item => item.stages?.payment?.state === 'confirmed' && item.stages.payment.step === 'first';
// 산입 단계가 있는 서버에서는 산입 확인, 증자분 입금, 월간 서류 등재까지 끝나야 유치 완료다.
// 등재 여부는 월간 서류 권한과 관계없이 회사 행의 document_company_id로 판단한다.
export const isFinished = item => isComplete(item) && (!item.stage_model
  || (item.stages?.inclusion?.state === 'confirmed' && !shareLeft(item) && Boolean(item.document_company_id)));

export function attention(item, today) {
  if (item.status !== 'active' || isFinished(item)) return [];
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
  const rank = item => item.status !== 'active' ? 4 : isFinished(item) ? 3
    : (companyGroup(item) === 'mail' || pendingPost(item) && !item.last_contact_at) && (!item.next_action_on || item.next_action_on > today) ? 2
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
  if (item.status === 'closed' || (item.status === 'active' && isFinished(item))) return null;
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

export function matchesCompany(item, today, { size, refresh, search, role, due, untouched, mailing }, leadAddress) {
  if (mailing === 'members' && !isMember(item)) return false;
  if (mailing === 'sent' && !sentPost(item)) return false;
  if (mailing === 'pending' && !pendingPost(item)) return false;
  if (untouched && (item.last_contact_at || Number(item.contact_count) > 0)) return false;
  if (size === 'large' && !(item.employee_count >= 100)) return false;
  if (size === 'unknown' && item.employee_count != null) return false;
  if (refresh && !stale(item, today)) return false;
  if (due && schedule(item, today)?.due !== due) return false;
  // 연결한 영업자와 거래처 원장 담당은 실무 담당이나 활동 기록이 없어도 찾을 수 있다.
  const agents = role => (item.agents || []).filter(agent => !role || agent.role === role).map(agent => agent.name);
  const fields = { owner:[item.owner, ...agents()], referrer:[item.referrer, ...agents('referral')], performer:item.salespeople || [] };
  const values = fields[role] || [item.name, item.phone, item.phone?.replace(/\D/g,''), item.info_source, item.counterpart, ...(item.people || []), ...Object.values(fields).flat()];
  const term = (search || '').trim().toLowerCase();
  if (!term || values.some(value => String(value || '').toLowerCase().includes(term))) return true;
  // 연결된 발굴 주소를 우선하고, 이전 후보는 저장된 명단 메모의 주소만 검색한다.
  // 영업자 역할을 선택한 경우에는 다른 검색 대상이 섞이지 않는다.
  const address = leadAddress?.trim() || rosterFacts(item.memo || '').address;
  const compact = value => value.toLowerCase().replace(/\s+/g, '');
  return !fields[role] && compact(address).includes(compact(term));
}

// 같은 사람이 단독 기록과 묶음 기록에 함께 있으면 한 번만 표시한다.
export const uniquePeople = people => [...new Set((people || []).flatMap(name => name.split(' / ')).map(name => name.trim()).filter(Boolean))];

export function totals(items) {
  return items.reduce((sum, i) => ({
    companies:sum.companies + 1, contacts:sum.contacts + Number(i.contact_count || 0),
    people:sum.people + (i.people ? uniquePeople(i.people).length : Number(i.contact_people || 0))
  }), { companies:0, contacts:0, people:0 });
}

const ERRORS = Object.freeze({
  ERP_FORBIDDEN:'이 기능을 사용할 권한이 없습니다.',
  ERP_REVISION_CONFLICT:'다른 화면에서 변경되었습니다. 입력은 그대로 두었습니다. 창을 닫고 새로 조회한 뒤 다시 입력해 주세요.',
  ERP_PARENT_DUPLICATE:'같은 회사 이름이나 거래처가 이미 등록되어 있습니다.',
  ERP_PARENT_EVIDENCE_REQUIRED:'확인됨은 오늘까지의 날짜와 근거 메모가 모두 필요합니다.',
  ERP_PARENT_SAME_OWNER:'현재 담당자와 다른 이름을 입력해 주세요.',
  ERP_PARENT_REASON_REQUIRED:'보류·종료 사유를 입력해 주세요.',
  ERP_PARENT_RECHECK_REQUIRED:'고용 충족 확인을 재확인 필요로 변경하는 데 동의해 주세요.',
  ERP_REQUEST_REUSE:'이 입력은 이미 다른 내용으로 저장되었습니다. 창을 닫고 기록을 확인해 주세요.',
  ERP_DOCUMENT_LINK_FORBIDDEN:'월간 용역 서류 권한이 있어야 등재할 수 있습니다.',
  ERP_PARENT_REGISTERED_LOCKED:'월간 용역 서류에 등재된 회사입니다. 완료 3단계와 연결 거래처는 되돌릴 수 없습니다.',
  ERP_PARENT_ALREADY_REGISTERED:'이미 다른 값으로 등재된 회사입니다. 창을 닫고 등재 내용을 확인해 주세요.',
  ERP_PARENT_NOT_COMPLETE:'진행 중인 회사의 계약·출자금·주주명부가 모두 확인돼야 등재할 수 있습니다.',
  ERP_PARENT_PARTY_REQUIRED:'먼저 회사 정보의 ‘기본 정보 수정’에서 기존 거래처를 연결해 주세요.',
  ERP_PARENT_PARTY_LINKED:'이 거래처는 이미 다른 월간 용역 서류 회사에 연결돼 있습니다. 거래처 정보를 확인해 주세요.',
  ERP_PARENT_CLIENT_DUPLICATE:'같은 약칭이나 법인명이 이미 등재돼 있습니다.',
  ERP_PARENT_SEQUENCE_TAKEN:'이미 쓰는 문서 순번입니다. 다른 번호를 입력해 주세요.',
  ERP_PARENT_SHARE_EXCEEDED:'기존 회사와 합친 지분이 100%를 넘습니다.',
  ERP_PARENT_START_PAST:'시작 월은 이번 달부터 선택할 수 있습니다.',
  ERP_PARENT_MONTH_LOCKED:'시작 월 이후에 확정했거나 발송이 진행된 서류가 있습니다. 그다음 달부터 선택해 주세요.',
  ERP_PARENT_REGISTER_INVALID:'등재 값을 확인해 주세요. 약칭은 20자, 법인명은 40자 이내이며 약칭에는 파일 이름에 쓸 수 없는 문자를 넣을 수 없습니다.',
  ERP_PARENT_TOPIC_DUPLICATE:'같은 이름의 안건이 이미 있습니다. 그 안건에 이어서 기록해 주세요.',
  ERP_PARENT_CONCLUSION_REQUIRED:'합의로 정리하려면 결론 한 줄이 필요합니다.',
  ERP_PARENT_TOPIC_UNCHANGED:'바뀐 내용이 없습니다. 상태나 차례, 문구를 바꾼 뒤 저장해 주세요.',
  ERP_PARENT_QUICK_UNDONE:'이미 되돌린 기록입니다. 버튼을 다시 눌러 주세요.',
  ERP_PARENT_QUICK_LOCKED:'그 뒤에 회사 내용이 바뀌어 이 기록은 고칠 수 없습니다. 새로 조회한 뒤 새로 기록해 주세요.',
  ERP_PARENT_QUICK_PROMISED:'고객과 확정한 약속이 있습니다. 다음 할 일에서 날짜를 바꿔 주세요.',
  ERP_PARENT_QUICK_DATE:'다시 전화할 날은 오늘부터 고를 수 있습니다.',
  ERP_PARENT_QUICK_LONG:'메모가 너무 깁니다. 새로 기록해 주세요.',
  ERP_PARENT_AGENT:'활동 중인 등록 영업자를 선택해 주세요.',
  ERP_PARENT_AGENT_EXISTS:'같은 이름의 등록 영업자가 있습니다. 새로 만들지 말고 목록에서 선택해 주세요.',
  ERP_PARENT_ASSIGNMENT_DUPLICATE:'이미 같은 역할로 연결된 영업자입니다.',
  ERP_PARENT_ASSIGNMENT_DATE:'종료일은 시작일부터 오늘까지 선택할 수 있습니다.',
  ERP_PARENT_ASSIGNMENT_ENDED:'이미 다른 날짜로 종료한 연결입니다. 창을 닫고 확인해 주세요.',
  ERP_PARENT_ACCESS_TARGET:'지정할 수 없는 계정입니다. 활동 중인 직원 계정인지 확인해 주세요.',
  ERP_PARENT_LEAD_LINKED:'이미 후보로 등록한 회사입니다. 후보 관리에서 확인해 주세요.',
  ERP_PARENT_LEAD_EXCLUDED:'제외한 회사입니다. ‘다시 볼 곳으로’를 누른 뒤 등록해 주세요.',
  ERP_PARENT_LEAD_SIMILAR:'그 사이 비슷한 후보가 등록됐습니다. 창을 닫고 다시 눌러 확인해 주세요.',
  ERP_PARENT_LEAD_VALUE:'명단의 값을 저장할 수 없습니다. 지역·숫자·글자 수를 확인해 주세요.',
  ERP_PARENT_LEAD_REPEATED:'파일 안에 같은 회사가 두 번 있습니다. 한 줄만 남겨 주세요.',
  ERP_INVALID_INPUT:'입력값을 확인해 주세요. 접촉 일시는 지금 이전이어야 합니다.'
});
export const errorText = error => ERRORS[String(error?.message || '').match(/ERP_[A-Z_]+/)?.[0]]
  || '저장하지 못했습니다. 입력은 그대로 있습니다. 연결을 확인하고 다시 시도해 주세요.';

let criteria = {};
let selectedId, panelTab, peopleOpen;
let mobileList;
const GROUPS = { active:'협의 진행', mail:'우편 후속', paused:'보류·종료', all:'전체' };
const ready = item => item.status === 'active' && isComplete(item) && !item.document_company_id;
// 새 단계가 없는 서버에서는 저장할 수 없는 산입 칸을 숨긴다.
const stageModel = () => data?.stage_model === 7;
// 안건과 영업자 연결이 없는 서버에서는 이전 화면 그대로 쓴다.
const topicsOn = () => crm() && data.topics === true;
// 바로 기록이 없는 서버에서는 이전 회사 화면을 그대로 쓴다.
const quickOn = () => topicsOn() && data.quick === true;
// 발굴 명단이 없는 서버에서는 탭과 중요도를 보이지 않는다.
const leadsOn = () => crm() && Boolean(data.leads);
const leadOf = item => data.leads?.[item.id];
let view = 'prospects', leadState = null;
const groupLabel = key => key === 'work' ? '오늘의 영업' : key === 'mail' && quickOn() ? '전화 돌리기' : GROUPS[key];
// held는 처리한 행이 사라지거나 순서가 튀지 않게 잡아 둔 목록 순서, stayed는 방금 저장하고 머무는 회사다.
let quickDrafts, phoneDrafts, shown = [], held = null, stayed = null, moreOpen = null, quickBusy = false;
const stages = () => stageModel() ? STAGES : STAGES.filter(stage => stage.key !== 'inclusion');

// 관심을 보이지 않은 전화는 접촉 단계만 바꾸므로 아직 협의 전으로 본다.
export function isCold(item) {
  const calls = callOnly(item);
  return (calls || !item.last_contact_at && !item.contact_count) && item.stages?.material?.state !== 'confirmed'
    && !(item.kind_counts?.reply > 0) && !STAGES.some(({ key }) => (key !== 'contact' || !calls) && moved(item.stages?.[key]));
}

const isCallWork = item => manualWorkGroup(item) ? manualWorkGroup(item) === 'mail' : isCold(item);

export function companyGroup(item) {
  if (item.status_note?.trim().startsWith('기존 모회사')) return null;
  // 이 화면에서 등재한 회사는 산입과 증자분 입금까지 확인할 때까지 남긴다. 그 밖의 연결은 기존 모회사다.
  if (item.document_company_id && !(item.stage_model && item.document_company_id === 'parent-' + item.id && !isFinished(item))) return null;
  if (item.status !== 'active') return 'paused';
  if (manualWorkGroup(item)) return manualWorkGroup(item);
  // 발굴 명단에서 등록한 회사도 첫 통화 전까지는 전화 목록에 둔다.
  return (sentPost(item) || item.info_source?.includes('발굴 명단')) && isCold(item) ? 'mail' : 'active';
}
let materialDrafts;
let scriptWindow = null;
let callHistory = [];
let root = null, data = null, filter = 'active', dialog = null, dirty = false, saving = false, outdated = false;

export function hasUnsavedChanges() { return Boolean(root?.isConnected && (scriptWindow?.dirty() || materialDrafts.size || phoneDrafts?.size || quickBusy || [...quickDrafts.values()].some(draft => draft.note.trim() || draft.edited) || (dialog?.isConnected && (dirty || saving)))); }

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

let pendingPanel, pendingRows;
function stopObservers() {
  pendingPanel?.disconnect();
  pendingRows?.disconnect();
  pendingPanel = pendingRows = null;
}
export async function mountParentPipeline(container) {
  loadStyle();
  root = el('section', { class:'dashboard-section ppl', 'aria-label':'모회사 유치 현황' });
  stopObservers();
  const drafts = materialDrafts = new Map();
  callHistory = [];
  const notes = quickDrafts = new Map();
  const numbers = phoneDrafts = new Map();
  held = stayed = moreOpen = null;
  const mountedRoot = root;
  const observer = new MutationObserver(() => {
    if (mountedRoot.isConnected) return;
    observer.disconnect();
    if (mountedRoot === root) stopObservers();
    drafts.clear();
    notes.clear();
    numbers.clear();
  });
  observer.observe(container, { childList:true });
  criteria = {};
  selectedId = null;
  mobileList = null;
  panelTab = null;
  view = new URLSearchParams(location.search).get('national') === '1' ? 'national' : 'prospects';
  leadState = { filter:emptyFilter(), national:{ page:1 }, changed:false };
  data = null; dialog = null; dirty = false; saving = false; outdated = false; filter = 'active';
  // 관리 메뉴는 바깥을 누르거나 Esc로 닫는다.
  const closeMenu = target => { const menu = root.querySelector('.ppl-menu[open]'); if (menu && !menu.contains(target)) menu.open = false; };
  root.addEventListener('click', event => closeMenu(event.target));
  root.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(null); });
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

async function showAccess() {
  const { openAccess } = await import('./erp-parent-access.mjs');
  if (root?.isConnected && data) void openAccess({ ...formUi(), errorText });
}

function rememberMobileList(id, board) {
  const scrolls = [];
  for (let node = root.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight) scrolls.push([node,node.scrollTop]);
  }
  mobileList = { id, top:board?.scrollTop || 0, scrolls };
}

// 목록 위에 겹쳐 띄워 오른쪽 회사 화면의 번호·메모·결과 버튼을 가리지 않는다. 좁은 화면에서는 아래쪽 창으로 뜬다.
// 목록을 다시 그려도 읽던 자리가 남도록 root 바깥에 둔다.
function placeScript(node) {
  const panel = root?.querySelector('.ppl-panel');
  const list = root?.querySelector('.ppl-left');
  // 검색 결과가 없을 때도 남아 있는 목록에서 좁은 화면 여부를 읽는다.
  if (!list) return;
  const sheet = getComputedStyle(list).getPropertyValue('--ppl-mobile').trim() === '1';
  const box = list.getBoundingClientRect();
  node.classList.toggle('is-sheet', sheet);
  // 아래쪽 창이 메모와 결과 버튼을 덮지 않게 그만큼 더 밀어 올릴 수 있다.
  root.classList.toggle('has-sheet', sheet);
  // 큰 화면에서 통화하던 중 폭을 줄여도 선택 회사와 작성 중인 내용을 그대로 둔다.
  if (sheet && panel && !panel.classList.contains('is-detail')) {
    rememberMobileList(selectedId, list.querySelector('.ppl-table'));
    panel.classList.add('is-detail');
    revealCallControls();
  }
  node.style.left = sheet ? '' : box.left + 'px';
  node.style.width = sheet ? '' : box.width + 'px';
}

function revealCallControls() {
  if (!root.classList.contains('has-sheet')) return;
  const panel = root.querySelector('.ppl-panel');
  const target = panel?.querySelector('.ppl-saved ~ .ppl-main') || panel?.querySelector('.ppl-now-results');
  target?.scrollIntoView({ block:'end', behavior:'instant' });
}

async function showScript() {
  if (scriptWindow?.node.isConnected) { scriptWindow.node.querySelector('h3').focus(); void scriptWindow.refresh(); return; }
  const target = root;
  try {
    const { openScript } = await import('./erp-parent-script.mjs');
    if (target !== root || !target.isConnected || scriptWindow?.node.isConnected) return;
    scriptWindow = openScript(target.parentElement, { el, button, rpc, errorText, place:placeScript,
      company:() => (data?.allItems || data?.items)?.find(row => row.id === selectedId),
      onclose:() => {
        root?.classList.remove('has-sheet');
        root?.querySelector('.ppl-script-open')?.focus({ preventScroll:true });
      } });
    revealCallControls();
  } catch { toast('스크립트 창을 열지 못했습니다'); }
}

function toast(text, action) {
  const node = el('div', { class:'ppl-toast', role:'status', 'aria-live':'polite' });
  root.querySelector(':scope > .ppl-toast')?.remove();
  root.append(node);
  // A live region announces text only when it changes after insertion.
  setTimeout(() => { node.textContent = text; if (action) node.append(' ', action); }, 50);
  setTimeout(() => node.remove(), action ? 9000 : 5000);
}

async function refresh() {
  const target = root;
  // Hold the page height and list position while the ledger reloads.
  const boardTop = target.querySelector('.ppl-table')?.scrollTop || 0;
  target.style.minHeight = target.offsetHeight + 'px';
  // Retire the old controls synchronously so a late list response cannot discard a new editor.
  data = null;
  target.replaceChildren(el('p', { role:'status', text:'유치 현황을 불러오는 중…' }));
  try {
    const list = await rpc('erp_sales_parent_list', {});
    if (target !== root || !target.isConnected) return;
    if (!supportsCrm(list)) {
      criteria = {};
      if (['mail','work'].includes(filter)) filter = 'active';
      data = list;
    } else {
      // Party deduplication and the agent view still need the full ledger.
      data = { ...list, allItems:list.items, items:list.items.filter(item => companyGroup(item) !== null) };
      if (filter === 'done' || filter === 'work' && !quickOn()) filter = 'active';
      const selected = data.items.find(item => item.id === selectedId);
      // 전화 돌리기와 전체에서는 저장 뒤에도 보던 목록에 머문다.
      if (selected && !['all','mail','work'].includes(filter) && companyGroup(selected) !== filter) {
        filter = companyGroup(selected);
        criteria.due = '';
      }
    }
    render(true);
    const board = target.querySelector('.ppl-table');
    if (board) board.scrollTop = boardTop;
    if (!target.querySelector('.ppl-panel')) target.style.minHeight = '';
  } catch (error) {
    if (target !== root || !target.isConnected) return;
    target.style.minHeight = '';
    data = null;
    target.replaceChildren(el('p', { role:'alert', class:'ppl-error', text:
      String(error?.message || '').includes('ERP_FORBIDDEN') ? ERRORS.ERP_FORBIDDEN : '유치 현황을 불러오지 못했습니다.' }),
      button('다시 시도', () => void refresh()));
  }
}

// 전화 돌리기 안에서는 검색·필터가 통화 목록에만 적용된다.
const widen = () => { if (!['mail','work'].includes(filter)) filter = 'all'; };

function filters() {
  const choice = (label, key, options) => {
    const control = select(key, options, criteria[key] || '');
    control.addEventListener('change', () => {
      criteria[key] = control.value;
      widen();
      criteria.due = '';
      updateLabel();
      renderResults();
    });
    return field(label, control);
  };
  const query = input({ type:'search', name:'search', value:criteria.search || '', placeholder:matchMedia('(max-width:480px)').matches ? '회사·주소 검색' : '회사·주소·영업자·출처 검색', 'aria-description':'회사명, 주소, 전화번호, 영업자, 출처 검색' });
  const search = () => {
    if (criteria.search === query.value) return;
    criteria.search = query.value;
    widen();
    criteria.due = '';
    renderResults(false, true);
  };
  query.addEventListener('input', event => { if (!event.isComposing) search(); });
  query.addEventListener('compositionend', search);
  const label = button('세부 필터', () => {
    advanced.hidden = !advanced.hidden;
    label.setAttribute('aria-expanded',String(!advanced.hidden));
  }, { 'aria-controls':'ppl-filters', 'aria-expanded':String(count() > 0) });
  function count() { return ['grade','role','mailing','size','untouched','refresh'].filter(key => criteria[key]).length; }
  function updateLabel() { label.textContent = count() ? `세부 필터 · ${count()}개 적용` : '세부 필터'; }
  updateLabel();
  const advanced = el('div', { class:'ppl-filters', id:'ppl-filters', hidden:!count() },
    leadsOn() && choice('중요도', 'grade', [['','전체'],...Object.entries(GRADES).slice(0,3).map(([key,[label,hint]]) => [key,`${label} · ${hint}`]),['levy','1~3순위 · 부담금 근거 있음'],['none','4순위 · 근거 없음']]),
    choice('검색 범위', 'role', [['','통합 검색'],['owner',topicsOn() ? '영업 담당 · 연결한 영업자' : '영업 담당'],['referrer','소개자'],['performer','수행자']]),
    choice('명단·우편', 'mailing', [['','전체 명단'],['members','경남경총 회원사'],['sent','1차 등기 발송'],['pending','미회신 확인 필요']]),
    choice('직원 수', 'size', [['','전체 규모'],['large','100인 이상'],['unknown','규모 미상']]),
    choice('접촉 여부', 'untouched', [['','전체'],['none','미접촉 후보']]),
    choice('정보 확인', 'refresh', [['','전체 정보'],['stale','갱신 필요 · 90일 이상 또는 미확인']]));
  query.setAttribute('aria-label','검색어');
  return el('div', { class:'ppl-search' }, query, label,
    button('초기화', () => { criteria = {}; if (!['mail','work'].includes(filter)) filter = 'active'; render(); root.querySelector('[name=search]').focus(); }), advanced);
}

// keep는 저장 뒤 다시 그릴 때만 쓴다. 조건에서 빠진 회사도 오른쪽에 그대로 둔다.
function viewTabs() {
  const tab = (key, label) => button(label, () => void showView(key), { class:'ppl-tab', 'data-view':key, 'aria-pressed':String(view === key) });
  return el('div', { class:'ppl-tabs pld-views', role:'group', 'aria-label':'모회사 유치 보기' }, tab('prospects', '후보 관리'), tab('leads', '발굴 명단'), tab('national', '전국 기업 DB'));
}

async function showView(key) {
  if (key === view) return;
  if (key !== 'prospects' && scriptWindow?.node.isConnected && !scriptWindow.close()) return;
  view = key;
  if (key === 'prospects' && leadState.changed) { leadState.changed = false; await refresh(); }
  else render();
  root?.querySelector(`[data-view=${key}]`)?.focus({ preventScroll:true });
}

function renderLeads() {
  stopObservers();
  const body = el('div', { class:'pld' });
  root.style.minHeight = '';
  root.replaceChildren(body);
  mountLeads(body, leadState, { ...formUi(), mailed:sentPost, quick:quickOn(), tabs:viewTabs(), closeDialog, hold:(changed, busy) => { dirty = changed; saving = busy; }, errorText, toast, keepPhone:(id, phone) => phoneDrafts.set(id, phone), openCompany:async id => {
    view = 'prospects';
    leadState.changed = false;
    await refresh();
    const item = data?.allItems.find(company => company.id === id);
    if (item) goToCompany(item);
  } });
}

async function renderNational() {
  stopObservers();
  const host = el('div', { class:'pld pnt' });
  root.style.minHeight = '';
  root.replaceChildren(host);
  try {
    const { mountNational } = await import('./erp-parent-national.mjs');
    if (!host.isConnected) return;
    mountNational(host, leadState.national, { ...formUi(), tabs:viewTabs(), errorText,
      findLead:name => {
        leadState.filter = { place:'all', region:'', kind:'', page:1, search:name };
        void showView('leads');
      } });
  } catch {
    host.replaceChildren(viewTabs(), el('p', { role:'alert', text:'전국 기업 DB 화면을 열지 못했습니다.' }), button('다시 조회', renderNational));
  }
}

function render(keep = false) {
  if (view === 'national' && leadsOn()) return void renderNational();
  if (view === 'leads' && leadsOn()) return renderLeads();
  view = 'prospects';
  const results = el('div', { class:'ppl-results' });
  root.replaceChildren(
    el('header', { class:'ppl-head' + (leadsOn() ? ' has-views' : '') },
      leadsOn() && viewTabs(),
      crm() && el('p', { class:'ppl-summary', text:`${data.today} 기준 · 전체 ${data.items.length}곳 · 1차 등기 발송 ${data.items.filter(sentPost).length}곳` }),
      el('div', { class:'ppl-actions' },
        crm() && button('1분 제안 계산', () => void showEstimate()),
        data.can_write && !quickOn() && button('활동 기록', () => openActivity(null), { kind:'button', disabled:!data.items.length }),
        data.can_write && button('회사 추가', () => openCompany(null)),
        adminMenu())),
    ...(crm() ? [filters()] : []), results);
  renderResults(keep);
}

// 가끔 쓰는 관리 기능은 매일 쓰는 버튼과 섞지 않는다.
function adminMenu() {
  const entries = [
    topicsOn() ? button('영업자 현황', () => showAgents()) : mayOpenAgreements() && button('약정 찾기', () => openAgreements()),
    data.access_manager && button('볼 사람 지정', () => void showAccess())
  ].filter(Boolean);
  if (!entries.length) return null;
  const menu = el('details', { class:'ppl-menu' }, el('summary', { text:'관리' }),
    el('div', { onclick:() => { menu.open = false; } }, ...entries));
  return menu;
}

async function showEstimate(item) {
  const target = root;
  try {
    const { openEstimate } = await import('./erp-parent-estimate.mjs');
    if (target === root && target.isConnected && data && !dialog) {
      openEstimate(item, { el, field, input, select, openDialog, today:data.today });
      // 상대에게 보여 주는 창이므로 뒤의 다른 회사 이름이 비치지 않게 한다.
      dialog.classList.add('is-cover');
    }
  } catch { toast('제안 계산을 열지 못했습니다'); }
}

function renderResults(keep = false, searching = false) {
  stopObservers();
  const conditions = { ...criteria, due:'' };
  // 고용을 채웠다고 확인한 후보는 부담금 기록이 있어도 우선순위에 넣지 않는다.
  const graded = i => { const grade = gradeOf(i); return criteria.grade === 'none' ? !(grade < 4) && i.employment_status !== 'fulfilled' : criteria.grade === 'levy' ? grade < 4 : String(grade) === criteria.grade; };
  const items = sortItems(data.items.filter(i => matchesCompany(i, data.today, conditions, leadOf(i)?.address) && (!criteria.grade || graded(i))), data.today);
  if (crm()) return renderWorkspace(items, keep, searching);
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
    list.length ? el('div', { class:'ppl-board', style:'--ppl-stages:' + stages().length },
      el('div', { class:'ppl-row ppl-columns', 'aria-hidden':'true' },
        el('span', { text:'회사' }),
        ...stages().map(s => el('span', { class:s.final ? 'ppl-final' : '', text:s.label })),
        el('span', { text:'다음 행동' })),
      ...list.map(row)) : el('p', { class:'ppl-empty', text:'표시할 회사가 없습니다.' }),
    el('p', { class:'ppl-note', text:'계약·출자금·주주명부는 순서와 관계없이 각각 확인하며, 셋 다 확인되면 완료입니다. 단계 변경만으로는 매출·계약 원장과 월간 용역 서류가 바뀌지 않으며, 완료 회사는 등재 버튼으로 직접 추가합니다.' }));
}

const WORK = { late:'기한 지남', today:'오늘 일정', ours:'우리 차례', call:'전화할 곳' };

// One actionable reason per company. A scheduled follow-up takes precedence
// over a general call or an open topic. Hold reminders are internal checks.
export function salesToday(item, today) {
  const group = companyGroup(item);
  const plan = group && schedule(item, today);
  if (!plan || plan.due === 'planned') return null;
  const review = item.status === 'hold';
  const callback = item.next_action === '다시 전화';
  if (plan.on) {
    if (!review && callback && !needsCall(item,today)) return null;
    const suggested = plan.on !== item.next_action_on;
    const task = suggested ? '내부 재확인' : taskInfo(item.next_action).action || '일정 확인';
    return { key:plan.due, on:plan.on, action:review ? '보류 검토 · ' + task : task };
  }
  if (review) return null;
  if (item.topics?.ours > 0) return { key:'ours', action:'협의 안건 ' + item.topics.ours + '건 확인' };
  if (group === 'mail' && !item.topics?.waiting && needsCall(item,today))
    return { key:'call', action:item.calls?.count ? '다시 전화' : '첫 전화' };
  return null;
}

function todayRow(item, work, onselect) {
  return el('div', { class:'ppl-line ppl-item ppl-work', role:'group', 'data-company':item.id, 'aria-label':item.name,
    onclick:event => onselect(event.detail > 0) },
    el('button', { type:'button', class:'ppl-who ppl-pick', 'aria-label':item.name, 'aria-pressed':'false',
      'aria-describedby':'task-' + item.id },
      el('b', { text:item.name }), el('small', { text:item.status === 'hold' ? '보류' : groupLabel(companyGroup(item)) })),
    el('span', {}, el('b', { class:work.key === 'late' ? 'is-late' : '', text:WORK[work.key] }),
      work.on && el('small', { text:dateText(work.on) })),
    el('span', { class:'ppl-work-action', id:'task-' + item.id, text:work.action }));
}

function renderWorkspace(items, keep, searching) {
  const groups = { active:[], mail:[], paused:[], all:items };
  for (const item of items) groups[companyGroup(item)].push(item);
  const daily = filter === 'work';
  const tasks = new Map();
  if (quickOn()) groups.work = items.filter(item => {
    const task = salesToday(item,data.today);
    if (task) tasks.set(item.id,task);
    return Boolean(task);
  });
  const waiting = filter === 'active' ? groups.active.filter(ready) : [];
  if (!waiting.length) criteria.ready = false;
  const candidates = filter === 'paused' && criteria.holdOnly ? groups.paused.filter(item => item.status === 'hold')
    : criteria.ready ? waiting : groups[filter];
  const plan = item => schedule(item, data.today);
  let list = candidates.filter(i => !criteria.due || (daily ? tasks.get(i.id).key : plan(i)?.due) === criteria.due);
  const priority = i => plan(i)?.on || '9999';
  if (daily) {
    const keys = Object.keys(WORK);
    list.sort((a,b) => keys.indexOf(tasks.get(a.id).key) - keys.indexOf(tasks.get(b.id).key)
      || priority(a).localeCompare(priority(b)) || (leadsOn() ? byGrade(a,b) : 0));
  } else list.sort((a,b) => Number(priority(b) < data.today) - Number(priority(a) < data.today)
    || (filter === 'paused' || priority(a) < data.today ? priority(a).localeCompare(priority(b)) : 0));
  const callList = quickOn() && filter === 'mail';
  const followUps = {
    due:['오늘 걸 곳', i => companyGroup(i) === 'mail' && needsCall(i,data.today)],
    planned:['재전화 예정', retryScheduled],
    stopped:['전화 중단', callStopped]
  };
  if (leadsOn() && criteria.ranked && !daily && !callList) list.sort(byGrade);
  const tally = callList && callTally(data.items, item => companyGroup(item) === 'mail', data.today);
  if (callList) {
    // 오늘 전화한 회사는 결과가 무엇이든 하루 동안 목록에 둔다.
    list.push(...items.filter(item => calledToday(item) && !list.includes(item)));
    list.sort((a,b) => callRank(a,data.today) - callRank(b,data.today) || (leadsOn() ? byGrade(a,b) : 0));
    // 결과는 마지막 통화 기준, 후속 조치는 검색 범위 전체에서 현재 방침 기준으로 나눈다.
    const byResult = key => list.filter(item => key === 'new' ? !item.calls?.count : item.calls?.last?.result === key);
    tally.followUps = Object.entries(followUps).map(([key,[label,match]]) => [key,label,items.filter(match).length]);
    tally.results = [['new','아직 안 함'],...Object.entries(CALLS)].map(([key,text]) => [key,text,byResult(key).length]);
    if (followUps[criteria.call]) {
      list = items.filter(followUps[criteria.call][1]);
      if (criteria.call === 'planned') list.sort((a,b) => a.next_action_on.localeCompare(b.next_action_on));
    } else if (criteria.call) list = byResult(criteria.call);
  }
  const view = JSON.stringify([filter,criteria]);
  if (!daily && quickOn() && held?.view === view && (callList || keep === 'quick')) {
    const current = new Map(list.map(item => [item.id,item]));
    if (!criteria.call) for (const item of items) if (calledToday(item) || item.id === stayed) current.set(item.id,item);
    const old = new Set(held.ids);
    list = [...held.ids.map(id => current.get(id)).filter(Boolean), ...list.filter(item => !old.has(item.id))];
  }
  if (held?.view !== view) callHistory = [];
  held = { view, ids:list.map(item => item.id) };
  shown = list;
  const dropped = keep && selectedId && !list.some(item => item.id === selectedId)
    && data.allItems.find(item => item.id === selectedId);
  const sum = totals(list);
  function update(selector) {
    renderResults();
    root.querySelector(selector)?.focus({ preventScroll:true });
  }
  const groupButton = ([key]) => {
    const control = button(groupLabel(key), () => { filter = key; criteria.due = ''; criteria.call = ''; criteria.ready = false; held = null; update(`[data-group="${key}"]`); },
      { kind:'ppl-group', 'data-group':key, 'aria-pressed':String(filter === key) });
    control.append(el('b', { text:groups[key].length }));
    return control;
  };
  const panel = el('aside', { class:'ppl-panel', tabindex:'-1', 'aria-label':'선택 회사' });
  const board = el('div', { class:'ppl-table', style:'--ppl-stages:' + stages().length });
  function returnToList() {
    // 좁은 화면에서는 스크립트 창이 목록을 덮으므로 함께 닫는다.
    if (mobileList && scriptWindow?.node.isConnected && !scriptWindow.close()) return;
    panel.classList.remove('is-detail');
    if (mobileList) {
      board.scrollTop = mobileList.top;
      for (const [node,top] of mobileList.scrolls) node.scrollTop = top;
    }
    mobileList = null;
    (board.querySelector('[aria-pressed="true"]') || root.querySelector('.ppl-dropped button'))?.focus({ preventScroll:true });
  }
  function choose(item, scroll, pointed = false) {
    const current = board.querySelector('.is-selected');
    const previous = current?.dataset.company;
    current?.classList.remove('is-selected');
    current?.querySelector('.ppl-pick').setAttribute('aria-pressed','false');
    if (callList && scroll && selectedId && selectedId !== item.id) callHistory.push(selectedId);
    if (selectedId !== item.id) panelTab = stayed = moreOpen = null;
    selectedId = item.id;
    const chosen = board.querySelector(`[data-company="${item.id}"]`);
    chosen?.classList.add('is-selected');
    chosen?.querySelector('.ppl-pick').setAttribute('aria-pressed','true');
    // 키보드로는 남은 목록을 모두 지나지 않고 고른 회사의 업무 영역으로 바로 간다.
    board.querySelector('.ppl-skip')?.remove();
    chosen?.querySelector('.ppl-pick').after(button('선택한 회사로 이동', event => {
      event.stopPropagation();
      (panel.querySelector('.ppl-now textarea') || panel.querySelector('.ppl-pane-tab[aria-pressed=true]') || panel).focus();
    }, { class:'ppl-log ppl-skip' }));
    const mobile = getComputedStyle(panel).getPropertyValue('--ppl-mobile').trim() === '1';
    if (!mobile || mobileList?.id !== item.id) mobileList = null;
    if (mobile && (scroll || (!mobileList && scriptWindow?.node.isConnected))) rememberMobileList(item.id, board);
    panel.classList.toggle('is-detail', Boolean(mobileList));
    // Do not fetch the auto-selected company behind a mobile list. On a
    // wider layout the same selection becomes visible without another click.
    pendingPanel?.disconnect();
    if (mobile && !mobileList && !scroll && quickOn() && !scriptWindow?.node.isConnected) {
      if (panel.childElementCount) panel.replaceChildren();
      const observer = new ResizeObserver(() => {
        if (!panel.isConnected || panel.childElementCount) return observer.disconnect();
        if (panel.clientWidth) { observer.disconnect(); choose(item, false); }
      });
      pendingPanel = observer;
      observer.observe(panel);
      root.style.minHeight = '';
      return;
    }
    if (previous !== item.id || !panel.childElementCount) void showPanel(panel, item, returnToList, searching && !scroll).finally(() => {
      if (panel.isConnected && root) root.style.minHeight = '';
    });
    if (mobileList) {
      panel.focus({ preventScroll:true });
      panel.scrollIntoView({ block:'start' });
    } else if (pointed) panel.querySelector('.ppl-now textarea')?.focus({ preventScroll:true });
  }
  const headings = daily ? ['회사명','우선순위','할 일'] : callList
    ? ['회사명','전화번호','통화 결과','다음 일정'] : ['회사명', ...stages().map(s => s.label), '다음 일정'];
  const layout = daily ? ' ppl-work' : callList ? ' ppl-callrow' : '';
  board.append(el('div', { class:'ppl-line ppl-labels' + layout, 'aria-hidden':'true' },
    ...headings.map(text => el('span', { text }))));
  function makeRow(item) {
    const pick = pointed => choose(item,true,pointed);
    if (daily) return todayRow(item,tasks.get(item.id),pick);
    if (callList) return callRow(item,pick);
    return workspaceRow(item,pick,stage => { choose(item,false); openStage(item,stage); });
  }
  // Filter, rank and count the entire ledger. Only defer the offscreen DOM.
  // Include the prior selection so saving and returning preserve its position.
  // Keep the previous server’s complete stage grid. Progressive loading is
  // for the current sales workspace and lists with at least two batches.
  const batch = quickOn() && list.length >= 64 ? 32 : list.length;
  let rendered = 0;
  const moreRows = button('회사 더 보기', () => appendRows(true), { class:'ppl-log' });
  function appendRows(focus = false) {
    const end = rendered ? rendered + batch : Math.max(batch, list.findIndex(i => i.id === selectedId) + 12);
    const rows = list.slice(rendered, end).map(makeRow);
    rendered += rows.length;
    board.append(...rows);
    if (rendered < list.length) {
      moreRows.textContent = '회사 더 보기 · ' + rendered + ' / ' + list.length;
      board.append(moreRows);
    } else {
      pendingRows?.disconnect();
      moreRows.remove();
    }
    if (focus) rows[0]?.querySelector('.ppl-pick')?.focus();
  }
  appendRows();
  if (rendered < list.length && 'IntersectionObserver' in window) {
    pendingRows = new IntersectionObserver(entries => {
      if (moreRows.isConnected && entries.at(-1).isIntersecting) appendRows(document.activeElement === moreRows);
    }, { rootMargin:'400px' });
    pendingRows.observe(moreRows);
  }
  const summary = el('details', { class:'ppl-help' },
    el('summary', { text:`회사 ${sum.companies}곳 · 접촉 ${sum.contacts}회 · 접촉 상대 ${sum.people}건 · 사용법` }),
    el('p', { text:'접촉 상대는 회사별 이름·창구 기준입니다. 표의 동그라미나 회사 창의 진행 단계를 누르면 단계를 바로 바꾸고, 다음 할 일에서 일정을 변경할 수 있습니다.' }),
    el('p', { text:'계약·출자금·주주명부는 순서에 관계없이 모두 확인하면 월간 용역 서류에 등재할 수 있습니다. 등재·산입 확인·증자분 입금까지 모두 끝나면 유치 완료로 목록에서 빠집니다.' }),
    el('p', { text:groupLabel('mail') + '에는 1차 등기를 보냈거나 발굴 명단에서 등록했고 아직 협의 전인 회사가 모입니다. 등기 발송은 담당자 수신이나 회신을 뜻하지 않습니다. 종료 회사는 보류에 포함됩니다.' }));
  root.querySelector('.ppl-results').replaceChildren(
    el('div', { class:'ppl-groups', role:'group', 'aria-label':'진행 그룹' }, quickOn() && groupButton(['work']), ...Object.entries(GROUPS).map(groupButton)),
    criteria.mailing === 'pending' ?
      el('p', { class:'ppl-hint', text:'미회신은 1차 등기 발송 후 직접 접촉·자료 확인·회신 기록이 없고 구두 확정 이후 단계도 시작하지 않은 회사입니다.' }) : '',
    criteria.ready ? el('p', { class:'ppl-hint', text:'계약·출자금·주주명부가 모두 확인됐지만 아직 등재하지 않은 회사입니다. 회사 패널에서 월간 용역 서류에 등재하세요.' }) : '',
    el('div', { class:'ppl-desk' },
      el('div', { class:'ppl-left' },
        el('div', { class:daily ? 'ppl-bar ppl-daily-bar' : 'ppl-bar' },
          el('strong', { role:'status', text:`${groupLabel(filter) || '검색 결과'} · ${callList && !criteria.call ? candidates.length : list.length}곳` }),
          waiting.length > 0 && button(`등재 대기 ${waiting.length}곳`, () => { criteria.ready = !criteria.ready; held = null; update('[data-ready-only]'); },
            { kind:'ppl-group', 'data-ready-only':'', 'aria-pressed':String(Boolean(criteria.ready)) }),
          filter === 'paused' && button('보류 재접촉만', () => { criteria.holdOnly = !criteria.holdOnly; update('.ppl-bar .ppl-group'); },
            { kind:'ppl-group', 'aria-pressed':String(Boolean(criteria.holdOnly)) }),
          leadsOn() && !daily && !callList && button('중요도 순', () => { criteria.ranked = !criteria.ranked; update('[data-ranked]'); },
            { kind:'ppl-group', 'data-ranked':'', 'aria-pressed':String(Boolean(criteria.ranked)) }),
          daily ? el('span', { class:'ppl-key', text:data.today }) : callList ? el('span', { class:'ppl-tally' }, '오늘 ', el('b', { text:tally.total + '통' }), ` · 통화 ${tally.talked} · 부재 ${tally.absent}`,
            tally.wrong > 0 && ` · 번호 오류 ${tally.wrong}`, ' · 남은 ', el('b', { text:tally.left + '곳' })) :
          el('span', { class:'ppl-key' }, ...['confirmed','progress','none'].map((state,i) =>
            el('span', {}, marker(state), ['확인','진행','미확인'][i])))),
        callList && el('div', { class:'ppl-follow-filter', role:'group', 'aria-label':'전화 후속 조치' },
          ...tally.followUps.map(([key,text,count]) => button(text+' '+count, () => {
            criteria.call = criteria.call === key ? '' : key;
            held = null;
            update('[data-call="'+key+'"]');
          }, { kind:'ppl-period', 'data-call':key, 'aria-pressed':String(criteria.call === key) }))),
        callList ? el('div', { class:'ppl-call-filter', role:'group', 'aria-label':'통화 결과' },
          ...tally.results.map(([key,text,count]) => button(`${text} ${count}`,
            () => { criteria.call = criteria.call === key ? '' : key; update(`[data-call="${key}"]`); },
            { kind:'ppl-period', 'data-call':key, 'aria-pressed':String(criteria.call === key) }))) :
        el('div', { class:'ppl-due', role:'group', 'aria-label':'다음 행동 일정' },
          ...Object.entries(daily ? WORK : DUE).map(([key,label]) => button(`${label} ${candidates.filter(i => (daily ? tasks.get(i.id).key : plan(i)?.due) === key).length}`,
            () => { criteria.due = criteria.due === key ? '' : key; update('.ppl-period.is-' + key); },
            { kind:'ppl-period', class:'is-' + key, 'aria-pressed':String(criteria.due === key) }))),
        !callList && candidates.some(i => !plan(i)) && el('p', { class:'ppl-excluded', text:
          ['일정 제외', !stageModel() && `등재 대기 ${candidates.filter(i => i.status === 'active' && isFinished(i)).length}곳`,
            `종료 ${candidates.filter(i => i.status === 'closed').length}곳`].filter(Boolean).join(' · ') }),
        dropped && el('p', { class:'ppl-hint ppl-dropped' }, dropped.name + ' · '
          + (companyGroup(dropped) ? '저장 후 현재 목록 조건에서 빠졌습니다. ' : '유치가 끝나 목록에서 빠졌습니다. '),
          button('회사 열기', () => choose(dropped,true), { class:'ppl-log' })),
        list.length ? board : el('p', { class:'ppl-empty', text:daily
          ? !items.length || criteria.search ? '오늘의 영업에 일치하는 회사가 없습니다.'
            : criteria.due ? WORK[criteria.due] + '에 해당하는 회사가 없습니다.' : '오늘 처리할 업무가 없습니다.'
          : '표시할 회사가 없습니다.' }),
        !list.length && ['mail','work'].includes(filter) && ['search','grade','role','mailing','size','untouched','refresh'].some(key => criteria[key]?.trim()) && button('전체에서 찾기', () => { filter = 'all'; criteria.due = criteria.call = ''; renderResults(); }, { class:'ppl-log' }),
        callList && el('p', { class:'ppl-hint', text:'통화가 돼도 관심이 확인되기 전까지 전화 돌리기에 남습니다. 오늘 전화한 회사는 하루 동안 이 목록에 함께 보입니다.' }), summary),
      (list.length > 0 || dropped) && panel));
  if (dropped) choose(dropped,false);
  else if (list.length) choose(list.find(i => i.id === selectedId) || list[0],false);
  else { selectedId = null; mobileList = null; scriptWindow?.syncCompany(); }
}

function marker(state) {
  return el('i', { class:'ppl-mark is-' + state, 'aria-hidden':'true', text:state === 'confirmed' ? '✓' : '' });
}

function recent(item) {
  if (item.last_contact_at) return [dateText(kstDay(item.last_contact_at)), item.last_salesperson, !topicsOn() && `접촉 ${item.contact_count}회`].filter(Boolean).join(' · ');
  return sentPost(item) ? (combinedPost(item) ? '1차 등기 · 통합 발송 완료' : '1차 등기우편 발송 완료') : '접촉 기록 없음';
}

const stateLabel = (item, stage, value) => stepLabel(stage.key, value.step)
  || ({ confirmed:stage.confirmed, progress:stage.progress }[value.state] || unconfirmedLabel(item,stage.key));

function workspaceRow(item, onselect, onstage) {
  const plan = schedule(item, data.today);
  const date = plan?.on;
  const action = item.next_action || (ready(item) ? '등재 대기' : plan && isComplete(item) && shareLeft(item) ? '증자분 입금 확인' : !plan ? (item.status === 'active' ? '유치 완료' : '종료 · 일정 제외') : item.status_note || (item.status === 'active' ? '일정 정하기' : '미정'));
  // 좁은 칸에서도 차례와 접촉 횟수는 잘리지 않게 앞줄에 따로 둔다.
  const counts = topicsOn() && [item.topics?.ours > 0 && `우리 차례 ${item.topics.ours}`, item.contact_count > 0 && `접촉 ${item.contact_count}회`].filter(Boolean).join(' · ');
  const info = [...new Set([item.status !== 'active' && STATUSES[item.status], recent(item), postNote(item), shareLeft(item) && '증자분 남음', ...attention(item,data.today)])].filter(Boolean).join(' · ');
  // 행 전체는 선택 영역이고, 단계 동그라미는 각각 별도 버튼이다.
  return el('div', { class:'ppl-line ppl-item', role:'group', 'data-company':item.id, 'aria-label':item.name,
    onclick:event => { if (!event.target.closest('.ppl-phase')) onselect(event.detail > 0); } },
    el('button', { type:'button', class:'ppl-who ppl-pick', 'aria-label':item.name, 'aria-pressed':'false' },
      el('b', { text:item.name }), gradeMark(item), counts && el('small', { class:'ppl-count', text:counts }), el('small', { title:info, text:info })),
    // 좁은 화면에서는 7칸 대신 현재 단계 하나만 보여 준다.
    el('span', { class:'ppl-stage-now' }, el('span', { class:'ppl-badge', text:progressBadge(item) })),
    ...stages().map(stage => {
      const value = stageValue(item,stage.key);
      const title = stage.label + ' · ' + ({ confirmed:'확인 · ', progress:'진행 · ' }[value.state] || '') + stateLabel(item,stage,value);
      return el('button', { type:'button', class:'ppl-phase', 'data-stage':stage.key, title,
        'aria-label':item.name + ' ' + title + (data.can_write ? ' · 단계 변경' : ' · 근거 보기'), onclick:() => onstage(stage) },
        marker(value.state), el('small', { text:stage.label }));
    }),
    el('span', { class:'ppl-when', title:[date,action].filter(Boolean).join(' · ') },
      el('b', { class:plan?.due === 'late' ? 'is-late' : '', text:date ? dateText(date) : '—' }), el('small', { text:action })));
}

function callRow(item, onselect) {
  const plan = schedule(item, data.today);
  const status = callStatus(item, dateText, kstDay);
  if (callStopped(item)) status.detail = '전화 중단';
  const note = [item.status !== 'active' && STATUSES[item.status], item.employee_count != null && sizeLabel(item),
    item.counterpart || rosterFacts(item.memo).person].filter(Boolean).join(' · ');
  return el('div', { class:'ppl-line ppl-item ppl-callrow', role:'group', 'data-company':item.id, 'aria-label':item.name,
    onclick:event => onselect(event.detail > 0) },
    el('button', { type:'button', class:'ppl-who ppl-pick', 'aria-label':item.name, 'aria-pressed':'false' },
      el('b', { text:item.name }), gradeMark(item), el('small', { title:note, text:note })),
    el('span', { class:'ppl-tel', title:item.phone, text:phoneParts(item.phone).map(part => part.text).join('\n') || '번호 없음' }),
    el('span', { class:'ppl-called' + (status.today ? ' is-done' : '') }, el('b', { text:status.text }), status.detail && el('small', { text:status.detail })),
    el('span', { class:'ppl-when', title:item.next_action },
      el('b', { class:plan?.due === 'late' ? 'is-late' : '', text:plan?.on ? dateText(plan.on) : '—' }), el('small', { text:item.next_action })));
}

// 목록을 다시 받지 않고 서버가 돌려준 회사 행만 바꾼다.
function mergeRow(row) {
  data.allItems = data.allItems.map(item => item.id === row.id ? row : item);
  data.items = data.allItems.filter(item => companyGroup(item) !== null);
}

function repaint(id) {
  const top = root.querySelector('.ppl-table')?.scrollTop || 0;
  if (selectedId !== id) panelTab = moreOpen = null;
  if (mobileList) mobileList.id = id;
  selectedId = id;
  root.style.minHeight = root.offsetHeight + 'px';
  renderResults('quick');
  const board = root.querySelector('.ppl-table');
  if (!board) return;
  board.scrollTop = top;
  const line = board.querySelector('.is-selected');
  if (line) {
    const box = board.getBoundingClientRect(), row = line.getBoundingClientRect();
    const head = board.querySelector('.ppl-labels').offsetHeight;
    // 고른 행이 보이는 범위를 벗어났을 때만 목록을 움직인다.
    if (row.top < box.top + head || row.bottom > box.bottom) board.scrollTop += row.top - box.top - head - row.height;
  }
  const panel = root.querySelector('.ppl-panel');
  if (panel?.classList.contains('is-detail')) {
    panel.scrollIntoView({ block:'start' });
    // 아래쪽 스크립트 창에 저장 안내와 다음 회사 버튼이 가리지 않게 올린다.
    revealCallControls();
  } else panel?.querySelector('.ppl-now textarea')?.focus({ preventScroll:true });
}

// 저장하는 동안 화면을 잠가 연타와 회사 전환을 막는다.
async function quickRpc(name, params, done) {
  const target = root;
  quickBusy = target.inert = true;
  let row;
  try { row = await rpc(name, params); }
  finally { quickBusy = target.inert = false; }
  if (target !== root || !target.isConnected || !data) return;
  mergeRow(row);
  done(row);
}

function nextCompany(item, cold) {
  const at = shown.findIndex(row => row.id === item.id);
  const rest = cold ? [...shown.slice(at + 1), ...shown.slice(0, Math.max(at, 0))] : shown.slice(at + 1);
  const now = id => data.items.find(row => row.id === id);
  return rest.map(row => now(row.id)).find(row => row && (filter === 'work' ? row.id !== item.id : !cold || isCallWork(row) && needsCall(row, data.today))) || null;
}

const noteStageOptions = () => [['','일반 메모'], ...stages().map(({key,label}) => [key,label])];
function defaultNoteStage(item) {
  if (isCallWork(item)) return '';
  return [...stages()].reverse().find(stage => moved(stageValue(item,stage.key)))?.key || '';
}

function rememberAppend(draft, note) {
  draft.sent.note = [draft.sent.note, note].filter(Boolean).join('\n');
  Object.assign(draft, { note:'', noteRequest:null, added:true });
}

function quickBox(item) {
  if (!quickDrafts.has(item.id)) quickDrafts.set(item.id, { note:'', counterpart:item.counterpart });
  const draft = quickDrafts.get(item.id);
  // 이어 적던 메모가 남아 있으면 다른 회사에 다녀와도 그 기록에 이어 쓴다.
  const saved = draft.savedId && draft.savedId === item.quick?.id && (stayed === item.id || draft.note) ? item.quick : null;
  if (!saved) draft.savedId = null;
  const cold = isCallWork(item);
  if (!saved && !draft.edited) draft.counterpart = item.counterpart;
  const memoOnly = !saved && callStopped(item) && cold;
  if (memoOnly && !('work_group' in item)) {
    const next = nextCompany(item,true);
    return el('div', { class:'ppl-now' }, next && button('다음 회사 →', () => repaint(next.id), { class:'ppl-log' }));
  }
  // A late detail response may have replaced the list revision while the
  // user was typing. Do not pair an old contact with that newer revision.
  function checkedContact(value) {
    const latest = currentRow(item).counterpart || '';
    if (!draft.edited) return latest;
    if (latest !== (draft.contactBase ?? item.counterpart ?? '') && latest !== value)
      throw new Error('ERP_REVISION_CONFLICT');
    return value;
  }
  function moveTo(next, back = false) {
    if (quickBusy || !next || item.id !== selectedId) return;
    if (!back && filter === 'mail') callHistory.push(item.id);
    stayed = null;
    repaint(next.id);
  }
  const forward = filter === 'mail' && !saved && !memoOnly && cold ? nextCompany(item, true) : null;
  const box = recordBox(item, draft, { cold, saved, memoOnly, review:item.status !== 'active' || (filter === 'work' && cold && !item.phone), next:saved ? nextCompany(item, draft.cold) : memoOnly && nextCompany(item, true) }, { el, button, select, forward, noteStages:noteStageOptions(), noteStage:defaultNoteStage(item), today:data.today, shiftDate, errorText,
    reload:() => void refresh(), again:() => { stayed = null; draft.savedId = null; repaint(item.id); }, go:next => moveTo(next),
    save:(row, id, values, advance) => quickRpc('erp_sales_parent_quick_record', { p_id:id, p_prospect_id:row.id, p_revision:currentRow(row).revision,
      p_data:cold ? { ...values, counterpart:checkedContact(values.counterpart) } : values }, () => {
      quickDrafts.set(row.id, { note:'', counterpart:'', method:draft.method, savedId:id, cold, sent:values });
      stayed = row.id;
      if (advance && forward) moveTo(forward);
      else repaint(row.id);
    }),
    saveContact:counterpart => saveContact(item, { counterpart:checkedContact(counterpart) }),
    memo:'work_group' in item && ((row, id, note, stage) => quickRpc('erp_sales_parent_memo_save', { p_id:id, p_prospect_id:row.id, p_revision:currentRow(row).revision, p_note:note, p_stage:stage }, () => {
      Object.assign(draft, { note:'', memoRequest:null, memoStage:undefined });
      repaint(row.id);
      toast('메모를 저장했습니다');
    })),
    append:(row, id, note) => quickRpc('erp_sales_parent_quick_note', { p_id:draft.savedId, p_request:id, p_note:note }, () => {
      rememberAppend(draft, note);
      stayed = row.id;
      repaint(row.id);
    }),
    undo:(row, id) => quickRpc('erp_sales_parent_quick_undo', { p_id:id }, () => {
      // 적었던 메모는 버튼만 다시 누르면 되도록 되살린다.
      const note = [draft.sent?.note, draft.note].filter(Boolean).join('\n');
      quickDrafts.set(row.id, { note, counterpart:draft.sent?.counterpart ?? row.counterpart, edited:Boolean(draft.sent?.counterpart), method:draft.method });
      stayed = null;
      repaint(row.id);
      toast('되돌렸습니다');
    }) });
  if (filter === 'mail') {
    const available = new Set(shown.map(row => row.id));
    while (callHistory.length && (!available.has(callHistory.at(-1)) || callHistory.at(-1) === item.id)) callHistory.pop();
    const previous = shown.find(row => row.id === callHistory.at(-1));
    const nav = el('div', { class:'ppl-call-nav' },
      button('이전 회사', () => { callHistory.pop(); moveTo(previous, true); }, { class:'ppl-log', disabled:!previous }),
      forward && button('건너뛰기', () => moveTo(forward), { class:'ppl-log', title:'저장하지 않고 이동합니다. 입력 내용은 이 화면에서만 유지됩니다.' }));
    box.append(nav);
  }
  const after = draft.passed && !saved && nextCompany(item, draft.cold);
  if (after) box.append(button('다음 회사 →', () => { draft.passed = false; moveTo(after); }, { class:'ppl-log' }));
  return box;
}
const currentRow = item => data.allItems.find(row => row.id === item.id) || item;

// All saved activity notes are already returned by the detail RPC. Render them
// in the main panel, not only in the collapsed activity tab.
function memoRecord(a, topicTitle) {
  const { method, title, memo, time } = eventParts(a);
  const what = CALLS[a.call_result] || method || title;
  const stage = a.stage && (a.kind === 'handoff' || !a.call_result) ? stageName(a.stage) : '';
  return el('article', { class:memo.length > 60 ? 'ppl-recent is-long' : 'ppl-recent' }, el('p', {},
    el('span', { class:'ppl-byline' }, el('b', { text:[dateText(kstDay(a.occurred_at)), time].filter(Boolean).join(' ') }),
    ` · ${a.salesperson || '담당자'}${a.side === 'them' && a.counterpart ? ' · 상대 ' + a.counterpart : ''} · ${[what,topicTitle || stage].filter(Boolean).join(' · ')}`), memo && memo !== what ? memo : ''));
}

function memoHistory(item, showHistory, activities, topics = []) {
  const titles = new Map((topics || []).map(t => [t.id,t.title]));
  const record = a => memoRecord(a,titles.get(a.topic_id));
  const entries = activities ?? (item.recent ? [item.recent] : []);
  const single = entries.length === 1 && record(entries[0]);
  if (single) {
    single.append(button('이력 자세히 보기', showHistory, { kind:'ppl-link' }));
    return el('section', { class:'ppl-memo-history', 'aria-label':'누적 업무 메모' }, el('div', { class:'ppl-memo-single', tabindex:'0' }, single));
  }
  const section = el('section', { class:'ppl-memo-history', 'aria-label':'누적 업무 메모' });
  if (!entries.length) return section;
  const list = el('div', { class:'ppl-memo-list', tabindex:'0', 'aria-label':'최근순으로 저장된 메모' });
  const more = button('이전 메모 더 보기', () => append(true), { class:'ppl-log' });
  let shown = 0;
  function append(clicked = false) {
    const batch = entries.slice(shown, shown + 24).map(record);
    shown += batch.length;
    list.append(...batch);
    if (shown < entries.length) {
      more.textContent = '이전 메모 더 보기 · ' + (entries.length - shown) + '건 남음';
      list.append(more);
    } else more.remove();
    if (clicked) {
      batch[0].tabIndex = -1;
      batch[0].focus({ preventScroll:true });
      list.scrollTop += batch[0].getBoundingClientRect().top - list.getBoundingClientRect().top;
    }
  }
  append();
  if (shown < entries.length) list.addEventListener('scroll', () => {
    if (shown < entries.length && document.activeElement !== more &&
        list.scrollTop + list.clientHeight >= list.scrollHeight - 80) append();
  });
  section.append(el('div', { class:'ppl-memo-head' }, el('strong', { text:'업무 메모 ' + entries.length + '건' }),
    button('이력 자세히 보기', showHistory, { kind:'ppl-link' })), list);
  return section;
}

const stepRow = item => el('div', { class:'ppl-steps', role:'group', 'aria-label':'진행 단계' }, ...stages().map(stage => {
  const value = stageValue(item,stage.key);
  const title = stage.label + ' · ' + stateLabel(item,stage,value);
  return el('button', { type:'button', class:'is-' + value.state, 'data-step':stage.key, title,
    'aria-label':title + (data.can_write ? ' · 단계 변경' : ' · 근거 보기'), onclick:() => openStage(item,stage) },
    marker(value.state), el('span', { text:stage.label }));
}));

let stepsOpen;
function coldSteps(item) {
  const node = el('details', { class:'ppl-cold-steps', open:stepsOpen === item.id, ontoggle:() => {
    if (node.isConnected) stepsOpen = node.open ? item.id : null;
  } }, el('summary', { text:'진행 단계' }), stepRow(item));
  return node;
}

// 전화 업무와 누적 메모를 우선한다. 기존 단계 증빙은 상세에 보존한다.
function situation(item, showHistory) {
  const cold = isCallWork(item);
  const mailed = sentPost(item) && (combinedPost(item) ? '1차 등기 보냄 (통합 발송)' : '1차 등기 보냄');
  const { count = 0 } = item.calls || {};
  const turns = [['ours','우리 차례'],['waiting','답 기다림']].filter(([key]) => item.topics?.[key] > 0);
  return el('section', { class:'ppl-state', 'aria-label':'현재 상황' },
    item.status !== 'active' && el('div', { class:'ppl-revisit' },
      el('div', {}, el('strong', { text:STATUSES[item.status] + ' 사유' }), ' · ' + (item.status_note || '미등록'),
        el('p', { class:'ppl-meta', text:'실무 담당 · ' + (item.owner || '미지정') })),
      data.can_write && 'work_group' in item && !item.document_company_id && !isExisting(item) &&
        el('div', { class:'ppl-actions' },
          button('담당자 인계', () => openGroupChange(currentRow(item),'transfer'), { class:'ppl-log' }),
          button('영업 재개', () => openGroupChange(currentRow(item),'resume'), { class:'ppl-log' }))),
    item.status === 'active' && manualWorkGroup(item) && item.status_note &&
      el('p', { class:'ppl-meta', text:'이전 사유 · ' + item.status_note }),
    cold ? el('p', { class:'ppl-cold' }, el('strong', { text:manualWorkGroup(item) === 'mail' ? `전화 ${count}회 · 전화 돌리기` : count ? `전화 ${count}회 · 아직 협의 전` : '아직 접촉 안 함' }), mailed && el('span', { text:mailed }))
      : stepRow(item),
    cold && !item.recent && data.can_write && el('p', { class:'ppl-guide', text:'담당자 연결부터' }),
    !cold && el('button', { type:'button', class:'ppl-turns', onclick:() => openNegotiation(item.id) },
      turns.length ? el('span', {}, ...turns.map(([key,label]) => el('b', { class:'is-' + key, text:`${label} ${item.topics[key]}` }))) : el('span', { text:'협의 내용' }),
      el('span', { text:'보기 ›' })),
    memoHistory(item, showHistory),
    callStopped(item) && el('strong', { class:'ppl-stop', text:'전화 중단 · 오늘 걸 곳에서 제외' }),
    (item.next_action || item.next_action_on || item.status === 'hold' || companyGroup(item) === 'active') && nextTask(item),
    ready(item) && documentAction(item));
}

function progressBadge(item) {
  if (item.status !== 'active') return STATUSES[item.status];
  const stage = [...stages()].reverse().find(({ key }) => moved(stageValue(item,key)));
  if (!stage) return '시작 전';
  if (stage.key !== 'inclusion' && isComplete(item)) return ready(item) ? '등재 대기' : '산입 대기';
  if (stage.key === 'inclusion' && ready(item) && item.stages.inclusion.state === 'confirmed') return '등재 대기';
  const value = stageValue(item,stage.key);
  const detail = stepLabel(stage.key,value.step) || (value.state === 'progress' ? stage.now : stage.key === 'verbal' ? '' : '확인');
  return [stage.label,detail].filter(Boolean).join(' · ');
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
  const suggested = !item.next_action_on && schedule(item, data.today)?.on;
  const choices = item.status === 'hold' ? ['고용 충족 여부 재확인','재접촉 가능 여부 확인'] : ['제안 메일 수신 확인','검토 결과 문의','방문 일정 조율'];
  const presets = !item.next_action && !item.next_action_on && el('div', { class:'ppl-quick is-wide' },
    ...choices.map(label => button(label, () => {
      if (action.value.trim() && !choices.includes(action.value)) { action.focus(); return; }
      action.value = label;
      action.dispatchEvent(new Event('input', { bubbles:true }));
      date.focus();
    }, { class:'ppl-log' })));
  const label = complete ? '일정 지우기' : item.next_action || item.next_action_on ? '일정 변경' : '일정 등록';
  openDialog(`${name} · ${label}`, form(complete ? '일정 지우기' : '일정 저장', complete ? [
    el('strong', { class:'is-wide', text:[item.next_action_on,item.next_action].filter(Boolean).join(' · ') }),
    el('p', { class:'ppl-hint is-wide', text:'저장된 다음 행동과 날짜를 지웁니다. 접촉 이력과 진행 단계는 바뀌지 않으며 자동 알림은 남을 수 있습니다.' })
  ] : [
    field('일정 종류', category, true),
    el('small', { class:'is-wide', text:'상대와 일정을 확정한 경우에만 고객 약속을 선택하세요.' }),
    ...(presets ? [presets] : []),
    field('다음 행동', action, true),
    ...(suggested ? [el('small', { class:'is-wide', text:'내부 추천일 ' + suggested + ' · 고객과 확정한 약속이 아닙니다.' })] : []),
    field('다음 날짜', date), quickDates(date)
  ], values => rpc('erp_sales_parent_save', { p_id:item.id, p_revision:item.revision,
    p_data:{ party_id, name, status, status_note, counterpart, memo,
      next_action:complete ? '' : prefix() + values.next_action, next_action_on:complete ? null : values.next_action_on } })));
}

// 회사 정보 저장은 통화 이력을 추가하지 않는다. 이미 잡힌 다른 업무나 약속도 보존한다.
function followUp(item, stop) {
  const draft = quickDrafts.get(item.id);
  if (draft?.note.trim() || draft?.edited) {
    toast('작성 중인 메모나 담당자 정보를 먼저 저장해 주세요.');
    return;
  }
  const { party_id, name, status, status_note, counterpart, memo, next_action, next_action_on } = item;
  const scheduled = next_action === '다시 전화';
  const other = !scheduled && Boolean(next_action || next_action_on);
  const condition = stopCondition(item, stop);
  const title = stop ? '전화 중단' : callStopped(item) ? '재전화 재개' : '재전화 예약';
  const date = input({ name:'on', type:'date', min:data.today, required:true,
    value:scheduled && next_action_on >= data.today ? next_action_on : '' });
  const fields = [el('p', { class:'ppl-hint is-wide', text:'통화 횟수와 이전 기록은 유지됩니다. 회사의 영업 단계는 바뀌지 않습니다.' })];
  if (!stop && other) {
    openDialog(name+' · '+title, el('p', { text:'기존 일정을 먼저 확인하세요. 다음 할 일에서 변경할 수 있습니다.' }),
      el('strong', { text:[next_action_on,next_action].filter(Boolean).join(' · ') }));
    return;
  }
  if (stop) {
    fields.push(el('strong', { class:'is-wide', text:'오늘 걸 곳에서 제외하고 전화 연결을 끕니다. 안내 직원의 답변만으로 고용 충족 처리하지 않습니다.' }),
      el('p', { class:'is-wide', text:scheduled ? '기존 재전화 예약도 해제합니다.' : other ? '기존 업무는 유지합니다. '+[next_action_on,next_action].filter(Boolean).join(' · ') : '재전화 예약으로 다시 시작할 수 있습니다.' }));
  } else {
    if (callStopped(item)) fields.push(el('strong', { class:'is-wide', text:'거절 또는 전화 중단 이력이 있습니다. 재연락이 가능한지 확인한 뒤 예약하세요.' }));
    fields.push(field('다시 전화할 날짜', date),quickDates(date));
  }
  openDialog(name+' · '+title, form(stop ? '전화 중단 적용' : '재전화 날짜 저장', fields, async values => {
    await rpc('erp_sales_parent_save', { p_id:item.id, p_revision:item.revision,
      p_data:{ party_id, name, status, status_note, counterpart, memo, recontact_condition:condition,
        next_action:stop ? (other ? next_action : '') : '다시 전화',
        next_action_on:stop ? (other ? next_action_on : null) : values.on } });
    quickDrafts.delete(item.id);
    held = stayed = null;
    return stop ? '전화 중단 목록에 넣었습니다' : values.on+' 재전화 예정으로 저장했습니다';
  }));
}

function followControls(item) {
  if (!data.can_write || !item.calls?.count || item.status !== 'active' || item.employment_status === 'fulfilled' || isFinished(item)) return null;
  return el('div', { class:'ppl-follow', role:'group', 'aria-label':'통화 횟수 변경 없이 후속 조치' },
    el('span', { text:'후속 조치' }),
    button(callStopped(item) ? '재전화 재개' : retryScheduled(item) ? '재전화 날짜 변경' : '재전화 예약',
      () => followUp(currentRow(item),false), { class:'ppl-log' }),
    !callStopped(item) && button('전화 중단', () => followUp(currentRow(item),true), { class:'ppl-log' }));
}

function nextTask(item) {
  const plan = schedule(item, data.today);
  if (!plan) return null;
  const stored = Boolean(item.next_action || item.next_action_on);
  const task = taskInfo(item.next_action);
  const suggested = plan.on && !item.next_action_on;
  const date = (stored || suggested) && el('b', { class:(item.next_action_on || plan.on) < data.today ? 'is-late' : '',
    text:item.next_action_on ? dateText(item.next_action_on) : suggested ? '내부 추천 ' + dateText(plan.on) : '날짜 미정' });
  const text = stored ? task.action || '행동 미정' : plan.reminders[0] || '등록된 일정이 없습니다.';
  // 한 줄로 두고, 긴 내용과 내부 추천은 펼쳐서 본다.
  return el('section', { class:'ppl-todo' },
    el('details', {}, el('summary', { title:text }, el('strong', { text:'다음 할 일' }), date,
      stored && task.type !== 'general' && el('span', { class:'ppl-badge', text:task.label }), el('span', { class:'ppl-one', text })),
      el('p', { text }), ...plan.reminders.map(reminder => el('small', { text:'내부 추천 · ' + reminder }))),
    data.can_write && el('div', { class:'ppl-actions' },
      button(stored ? (item.next_action_on ? '변경' : '날짜 지정') : '일정 등록', () => editSchedule(item), { kind:'ppl-link', 'aria-label':stored ? '일정 변경' : '일정 등록' }),
      stored && button('지우기', () => editSchedule(item,true), { kind:'ppl-link', 'aria-label':'일정 지우기' })));
}

async function showPanel(panel, selected, returnToList, searching = false) {
  const back = button('목록으로', returnToList, { class:'ppl-return ppl-log' });
  const loading = el('p', { role:'status', text:'회사 정보를 불러오는 중…' });
  const head = item => el('div', { class:'ppl-panel-head' }, el('h3', { text:item.name }),
    el('span', { class:'ppl-badges' }, el('span', { class:'ppl-badge', text:quick && isCallWork(item) && item.status === 'active' ? (manualWorkGroup(item) === 'mail' ? '전화 돌리기' : item.calls?.count ? '협의 전' : '접촉 전') : progressBadge(item) }),
      shareLeft(item) && !progressBadge(item).includes('증자분') && el('span', { class:'ppl-badge is-warn', text:'증자분 남음' })),
    quick && data.can_write && 'work_group' in item && !item.document_company_id && !isExisting(item) &&
      button('분류 변경', () => openGroupChange(currentRow(item)), { kind:'ppl-link', class:'ppl-group-edit' }),
    quick && item.status === 'active' && !item.document_company_id && !isExisting(item) &&
      (data.can_write && 'work_group' in item
        ? button(item.owner ? '인계 · ' + item.owner : '담당자 인계', () => openGroupChange(currentRow(item),'transfer'),
          { kind:'ppl-link', class:'ppl-owner', 'aria-label':'담당자 인계', title:item.owner ? item.owner + ' · 담당자 인계' : '담당자 인계' })
        : item.owner && el('span', { class:'ppl-meta', text:'담당 ' + item.owner })),
    back);
  const quick = quickOn();
  const slot = quick && el('div', {}, loading);
  const overview = quick && el('div', {});
  const detailBox = quick && el('details', { class:'ppl-everything', open:moreOpen === selected.id, ontoggle:() => {
    if (detailBox.isConnected) moreOpen = detailBox.open ? selected.id : null;
  } }, el('summary', { text:'자세히 보기' }), slot);
  const showHistory = () => {
    panelTab = 'activity';
    detailBox.open = true;
    detailBox.querySelector('[data-tab=activity]')?.click();
    detailBox.scrollIntoView({ block:'start' });
  };
  const drawOverview = item => overview.replaceChildren(head(item),
    contactLine(item, { el, button, sizeLabel, canWrite:data.can_write, errorText, drafts:phoneDrafts, savePhone:phone => saveContact(item, { phone }), reload:() => void refresh(), script:() => void showScript() }), situation(item, showHistory));
  // 위쪽 화면은 목록의 회사 행으로 바로 그리고, 상세를 받은 뒤에도 입력 중인 칸은 다시 만들지 않는다.
  if (quick) {
    drawOverview(selected);
    panel.replaceChildren(...[overview, data.can_write && quickBox(selected), followControls(selected),
      data.can_write && leadsOn() && !isExisting(selected) && selected.employment_status !== 'fulfilled'
        && button('이미 고용을 채운 회사예요', () => openFulfilled(currentRow(selected)), { class:'ppl-log pld-full' }), detailBox].filter(Boolean));
  } else panel.replaceChildren(back, loading);
  panel.scrollTop = 0;
  void scriptWindow?.refresh();
  // Keep list filtering immediate. Only the last automatic selection needs history.
  if (searching) {
    await new Promise(resolve => setTimeout(resolve, 180));
    if (!loading.isConnected) return;
  }
  let detail;
  try { detail = await rpc('erp_sales_parent_detail', { p_id:selected.id }); }
  catch {
    if (loading.isConnected) {
      if (quick) overview.querySelector('.ppl-memo-history')?.append(el('p', { class:'ppl-error', role:'alert', text:'이전 메모를 불러오지 못했습니다.' }),
        button('메모 다시 조회', () => void showPanel(panel, currentRow(selected), returnToList), { class:'ppl-log' }));
      (slot || panel).replaceChildren(...(quick ? [] : [back]), el('p', { role:'alert', text:'회사 정보를 불러오지 못했습니다.' }),
        button('다시 시도', () => showPanel(panel, selected, returnToList)));
    }
    return;
  }
  if (!loading.isConnected) return;
  const item = detail.prospect;
  if (quick && item.revision !== currentRow(selected).revision) {
    mergeRow(item);
    drawOverview(item);
    scriptWindow?.syncCompany();
  }
  if (quick) {
    // 상세 메모가 늦게 늘어나도 스크립트 위에 저장 안내와 다음 버튼을 유지한다.
    const next = root.classList.contains('has-sheet') && panel.querySelector('.ppl-saved ~ .ppl-main');
    const visible = next && next.getBoundingClientRect().top >= 0;
    overview.querySelector('.ppl-memo-history')?.replaceWith(memoHistory(item, showHistory, detail.activities, detail.topics));
    const turns = overview.querySelector('.ppl-turns');
    if (turns && data.can_write && item.status === 'active' && companyGroup(item) === 'active' && topicsOn()) {
      const topics = sortTopics(detail.topics).filter(t => t.status === 'open');
      const choices = topics.map(t => [t.id, topics.length === 1 ? t.title : STATES[t.state] + ' · ' + t.title]);
      if (topics.length > 1) choices.unshift(['choose','협의 안건 선택']);
      const picker = select('feedback_topic', [...choices, ['', '+ 새 안건']], choices[0]?.[0] || '');
      picker.setAttribute('aria-label','기록할 협의 안건');
      const write = button('협의 기록', () => {
        const topic = topics.find(t => t.id === picker.value);
        const draft = quickDrafts.get(item.id);
        const carry = draft && !draft.savedId && draft.note.trim() ? draft : null;
        openRecord(item, detail, topic, topic?.state === 'waiting' ? 'them' : 'us', {
          ...formUi(), promised:taskInfo(item.next_action).type === 'confirmed',
          draftNote:carry?.note, onRecorded:() => {
            if (carry) Object.assign(carry, { note:'', memoRequest:null, memoStage:undefined });
          }
        });
      }, { class:'ppl-log' });
      const checkChoice = () => { write.disabled = picker.value === 'choose'; };
      picker.addEventListener('change', checkChoice);
      checkChoice();
      const bar = el('div', { class:'ppl-feedback' });
      turns.replaceWith(bar);
      bar.append(turns,picker,write);
    }
    if (visible && next.getBoundingClientRect().bottom > scriptWindow.node.getBoundingClientRect().top) {
      next.scrollIntoView({ block:'end', behavior:'instant' });
    }
  }
  const open = companyGroup(item) !== null;
  const materials = el('div', { class:'ppl-materials' });
  const activity = el('div', { class:'ppl-activity' },
    postNote(item) && el('p', { class:'ppl-hint', text:(combinedPost(item) ? '1차 등기 · 통합 발송 완료' : '1차 등기우편 발송 완료') + ' · ' + postNote(item) }),
    !detail.activities.length && el('p', { class:'ppl-empty', text:'아직 기록이 없습니다.' }));
  // Keep filters and the full timeline local to this company's current detail response.
  let timeline;
  function revealActivity() {
    if (timeline || activity.hidden || !detail.activities.length || (quick && !detailBox.open)) return;
    timeline = history(detail);
    activity.append(timeline);
  }
  if (quick) detailBox.addEventListener('toggle', revealActivity);
  const info = el('div', { class:'ppl-info' },
    data.can_write && open && button('기본 정보 수정', () => openCompany(item), { class:'ppl-log' }),
    stale(item,data.today) && el('p', { class:'ppl-hint', text:'정보 갱신 필요' }),
    ...attention(item,data.today).map(text => el('span', { class:'ppl-badge is-warn', text })),
    companyFacts(item));
  const negotiation = topicsOn() && el('div', {}, negotiationView(detail, topicUi(detail, { history:() => switchTab('activity') })));
  const panes = { ...(negotiation && { topics:negotiation }), activity, materials, info };
  const labels = { topics:'협의', activity:'활동 이력', materials:'자료함', info:'회사 정보' };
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
    revealActivity();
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
      data.can_write && button('등기 상태 기록', () => openPostal(item)),
      mayOpenAgreements() && button('영업자·보상 약정', () => openAgreements(item)),
      button('단계별 근거', () => openDialog(item.name + ' · 단계별 근거', evidence(item)))));
  const body = el('div', {},
    topicsOn() ? null : el('p', { class:'ppl-meta', text:[item.owner && '실무 담당 ' + item.owner, item.referrer && '소개자 ' + item.referrer,
      item.employee_count != null && sizeLabel(item)].filter(Boolean).join(' · ') }),
    !(quick && (item.next_action || item.next_action_on)) && nextTask(item),
    topicsOn() && peopleSection(detail, agentUi(item)),
    !(quick && ready(item)) && documentAction(item),
    open && el('div', { class:'ppl-tools' },
      data.can_write && button(quick ? '지난·다른 사람 활동 기록' : '+ 활동 기록', () => openActivity(item), { ...(!quick && { kind:'button' }), class:'ppl-log',
        'aria-label':item.name + (quick ? ' 지난·다른 사람 활동 기록' : ' 활동 기록') }),
      button('자료 준비', () => switchTab('materials','editor'), { class:'ppl-log' }),
      crm() && button('제안 계산', () => void showEstimate(item), { class:'ppl-log' }), more),
    // 유치가 끝난 직후에도 약정은 여기서 연다.
    !open && mayOpenAgreements() && button('영업자·보상 약정', () => openAgreements(item), { class:'ppl-log' }),
    // 좁은 목록에는 7칸이 없다. 위에 단계 줄이 없는 화면은 여기에서 바꾼다. 첫 화면의 기록 칸은 밀지 않는다.
    (!quick || isCallWork(item)) && open && coldSteps(item),
    tabs, ...Object.values(panes));
  if (quick) slot.replaceChildren(body);
  else panel.replaceChildren(head(item), body);
  // 조건을 맞추는 동안에는 협의를, 그 뒤에는 활동 이력을 먼저 보여 준다.
  const negotiating = panes.topics && !(quick && isCallWork(item)) && (stageValue(item,'verbal').state !== 'confirmed' || item.topics.ours + item.topics.waiting > 0);
  void switchTab(panes[panelTab] ? panelTab : negotiating ? 'topics' : 'activity');
}

// 협의·영업자 모듈이 이 화면의 입력창과 저장 규칙을 그대로 쓰게 한다.
const formUi = after => ({ el, button, field, input, area, select, form, segments, performerField, quickDates, localNow,
  // 크게 보기나 회사 창에서 연 입력창은 닫거나 저장하면 그 창으로 돌아간다.
  openDialog:(...content) => { openDialog(...content); dialog.returnTo = after; },
  rpc, sendActivity, parts:eventParts, canWrite:data.can_write, today:data.today, after, nested:formUi });

function topicUi(detail, { wide = false, history:showHistory } = {}) {
  const item = detail.prospect;
  const open = run => run(formUi(wide ? () => openNegotiation(item.id) : null));
  const review = STAGES.find(stage => stage.key === 'review');
  return { ...formUi(), wide, actions:{
    record:(topic, side) => open(ui => openRecord(item, detail, topic, side, { ...ui, promised:taskInfo(item.next_action).type === 'confirmed' })),
    settle:(topic, target) => open(ui => openSettle(item, topic, target, ui)),
    enlarge:() => openNegotiation(item.id),
    history:showHistory,
    confirmReview:data.can_write && stageValue(item,'review').state !== 'confirmed'
      && (() => openStage(item, review, agreedNote(sortTopics(detail.topics))))
  } };
}

async function openNegotiation(id) {
  const body = el('div', {}, el('p', { role:'status', text:'협의를 불러오는 중…' }));
  openDialog('협의 정리', body);
  dialog.classList.add('is-large');
  try {
    const detail = await rpc('erp_sales_parent_detail', { p_id:id });
    if (!body.isConnected) return;
    dialog.querySelector('h3').textContent = detail.prospect.name + ' · 협의';
    body.replaceChildren(negotiationView(detail, topicUi(detail, { wide:true, history:() => { closeDialog(true); root.querySelector('[data-tab=activity]')?.click(); } })));
  } catch {
    if (body.isConnected) body.replaceChildren(el('p', { role:'alert', text:'협의를 불러오지 못했습니다.' }), button('다시 시도', () => openNegotiation(id)));
  }
}

const gradeOf = item => item.employment_status === 'fulfilled' ? undefined : leadOf(item)?.grade || undefined;
const byGrade = (a, b) => (gradeOf(a) || 9) - (gradeOf(b) || 9) || (leadOf(b)?.scale || 0) - (leadOf(a)?.scale || 0);
const gradeMark = item => item.employment_status === 'fulfilled' && leadsOn() ? el('span', { class:'pld-mark', text:'고용 충족' }) : gradeOf(item) < 4 && el('span', { class:'pld-mark is-' + gradeOf(item), title:levyText(leadOf(item)), text:`${gradeLabel(leadOf(item))} · ${scaleText(leadOf(item))}` });
const isExisting = item => companyGroup(item) === null;
const EXISTING = '기존 모회사 · 관리 중';

// 지정받은 사람은 영업자를 보기만 한다. 등록과 연결은 운영총괄이 한다.
const mayLinkAgents = () => data.can_write && !data.limited;

function agentUi(item) {
  const existing = isExisting(item);
  return { ...formUi(), canWrite:mayLinkAgents(), existing, expanded:existing || peopleOpen === item.id, ontoggle:on => { if (!existing) peopleOpen = on ? item.id : null; },
    openAgent:showAgents, openAssign:preset => openAssign(item, preset, { ...formUi(existing ? () => openDetail(item.id) : null), existing }) };
}

function showAgents(selected) {
  void openAgents(selected, { ...formUi(), canWrite:mayLinkAgents(), limited:data.limited, items:data.allItems, groupOf:companyGroup, dateText,
    stageText:item => isExisting(item) ? EXISTING : progressBadge(item),
    openCompany:goToCompany, openAgreements:mayOpenAgreements() && openAgreements, reopen:showAgents });
}

function goToCompany(item) {
  closeDialog(true);
  // 기존 모회사는 유치 목록에 없으므로 회사 창으로 연다.
  if (isExisting(item)) return void openDetail(item.id);
  criteria = {};
  filter = companyGroup(item);
  selectedId = item.id;
  panelTab = null;
  render();
  const line = root.querySelector(`[data-company="${item.id}"]`);
  line?.scrollIntoView({ block:'nearest' });
  line?.querySelector('.ppl-pick').click();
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
      postNote(item) && el('small', { text:postNote(item) }),
      el('small', { text:item.last_contact_at
        ? `접촉 ${item.contact_count}회 · 마지막 ${dateText(kstDay(item.last_contact_at))}${item.last_salesperson ? ` ${item.last_salesperson}` : ''}`
        : sentPost(item) ? '별도 접촉 활동 0회' : '접촉 0회' }),
      el('span', { class:'ppl-badges' },
        item.status !== 'active' && el('span', { class:'ppl-badge', text:STATUSES[item.status] }),
        complete && el('span', { class:'ppl-badge is-done', text:'완료' }),
        item.document_company_id && el('span', { class:'ppl-badge is-done', text:`등재됨 · ${item.document_start_month}부터` }),
        ...reasons.map(text => el('span', { class:'ppl-badge is-warn', text }))),
      documentAction(item)),
    ...stages().map(stage => stageCell(item, stage)),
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
  return '시작 전';
}

function stageCell(item, stage) {
  const value = stageValue(item,stage.key);
  const state = value.state;
  const label = state === 'confirmed' ? '확인됨' : state === 'progress' ? '진행' : unconfirmedLabel(item, stage.key);
  const description = `${item.name} ${stage.label}: ${stateLabel(item,stage,value)}${value?.on ? ` ${value.on}` : ''}${value?.note ? ` · ${value.note}` : ''}`;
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
  dialog.addEventListener('cancel', event => {
    // 파일 고르기를 취소한 것도 여기로 올라온다. 그때는 창을 그대로 둔다.
    if (event.target !== event.currentTarget) return;
    event.preventDefault(); closeDialog(); });
  root.append(dialog);
  dirty = false;
  dialog.showModal();
}

function closeDialog(force = false) {
  if (!dialog) return true;
  if (!force && (saving || (dirty && !window.confirm('저장하지 않은 입력이 있습니다. 창을 닫을까요?')))) return false;
  const back = dialog.returnTo;
  dialog.close();
  dialog.remove();
  dialog = null;
  dirty = false;
  // After a conflict the list behind the dialog is old; reload it once closed.
  if (outdated && !force) { outdated = false; void refresh(); }
  else if (!force) back?.();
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
      const result = await save(Object.fromEntries(new FormData(node)));
      if (target !== root || !target.isConnected) return;
      saving = false;
      closeDialog(true);
      await refresh();
      if (target === root && target.isConnected && data) {
        const gone = crm() && root.querySelector('.ppl-dropped') && ' · 현재 목록에서는 빠졌습니다';
        toast((typeof result === 'string' ? result : '저장했습니다') + (gone || ''));
        afterRefresh?.();
      }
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

function segments(label, name, options, value) {
  return el('fieldset', { class:'ppl-channels ppl-segments is-wide', style:'--ppl-options:' + options.length },
    el('legend', { text:label }), ...options.map(([key,text,hint]) => el('label', {},
      input({ type:'radio', name, value:key, required:true, checked:key === value }),
      el('span', {}, el('b', { text }), hint && el('small', { text:hint })))));
}

function stageFeedback(item, stage) {
  if (!closeDialog()) return;
  if (!quickDrafts.has(item.id)) quickDrafts.set(item.id,{ note:'', counterpart:item.counterpart });
  const draft = quickDrafts.get(item.id);
  draft.memoStage = stage.key;
  // Start a new independent feedback entry, keeping any typed text.
  draft.savedId = null;
  stayed = null;
  repaint(item.id);
  const editor = root.querySelector('.ppl-now textarea');
  editor?.focus({preventScroll:true});
  editor?.scrollIntoView({block:'nearest'});
}

function openStage(item, stage, agreed = null) {
  const value = stageValue(item,stage.key);
  const receipt = stage.key === 'review' && moved(item.stages?.material) && item.stages.material;
  const basis = receipt && el('p', { class:'ppl-hint', text:'자료 ' + (receipt.state === 'confirmed' ? '수신·회신 확인' : '발송 기록')
    + (receipt.on ? ' · ' + receipt.on : '') + (receipt.note ? ' · ' + receipt.note : '') });
  const title = item.name + ' · ' + stage.label;
  if (!data.can_write) {
    openDialog(title, el('p', {}, el('strong', { text:stateLabel(item,stage,value) }), value.on ? ' · ' + value.on : ''),
      value.note && el('p', { class:'ppl-evidence-note', text:value.note }), basis);
    return;
  }
  const locked = Boolean(stage.final && item.document_company_id);
  const states = segments('상태', 'state', [
    ...(locked ? [] : [['none','미확인',value.state === 'none' ? unconfirmedLabel(item,stage.key) : '시작 전'], ['progress','진행',stage.progress]]),
    ['confirmed','확인',stage.confirmed]], value.state);
  const detail = stageModel() && STEPS[stage.key];
  const steps = detail && segments('세부 상태', 'step', detail.options, value.step);
  const on = input({ type:'date', name:'on', value:value.on || '', max:data.today });
  const note = area({ name:'note', rows:4, maxlength:1000,
    placeholder:stage.key === 'inclusion' ? '첫 산입월과 확인한 근거를 적어 주세요' : '무엇으로 확인했는지 적어 주세요' }, value.note);
  const previous = el('p', { class:'ppl-hint is-wide', text:'이전 근거 · ' + [value.on,value.note].filter(Boolean).join(' · ') });
  const task = taskInfo(item.next_action);
  const promised = task.type === 'confirmed';
  const stored = Boolean(item.next_action || item.next_action_on);
  const todo = stored && el('div', { class:'ppl-stage-task is-wide' },
    el('p', {}, el('strong', { text:'저장된 할 일' }), ' ' + [item.next_action_on,task.action].filter(Boolean).join(' · ')),
    promised ? el('p', { class:'ppl-hint', text:'고객과 확정한 약속이라 그대로 유지합니다. 끝났다면 다음 할 일에서 일정을 지우세요.' })
      : segments('이 할 일은', 'task', [['keep','유지'],['done','일정 지우기']], 'keep'));
  // 저장된 상태 그대로인 입력과 바꾼 상태의 입력을 따로 둔다. 이전 근거가 새 상태의 근거로 저장되지 않는다.
  const drafts = { same:{ on:on.value, note:note.value }, changed:{ on:'', note:'' } };
  let bucket = 'same';
  let dated = false;
  on.addEventListener('input', () => { dated = true; });
  function sync() {
    const state = states.querySelector(':checked').value;
    const needed = state === 'confirmed';
    on.required = note.required = needed;
    if (steps) steps.hidden = steps.disabled = state !== detail.state;
    const step = steps && !steps.disabled ? steps.querySelector(':checked')?.value : '';
    // 비어 있던 구분을 채우는 것은 같은 상태의 보완이므로 근거를 유지한다.
    const next = state === value.state && (!value.step || step === value.step) ? 'same' : 'changed';
    if (next !== bucket) {
      drafts[bucket] = { on:on.value, note:note.value };
      bucket = next;
      on.value = drafts[bucket].on;
      note.value = drafts[bucket].note;
    }
    if (bucket === 'changed' && !dated) on.value = state === 'none' ? '' : data.today;
    if (needed && !on.value) on.value = data.today;
    previous.hidden = bucket === 'same' || !(value.note || value.on);
    if (todo) {
      todo.hidden = !needed;
      for (const control of todo.querySelectorAll('input')) control.disabled = !needed;
    }
  }
  if (steps) steps.addEventListener('change', sync);
  states.addEventListener('change', sync);
  sync();
  let completing = false;
  openDialog(title,
    el('p', { class:'ppl-hint', text:locked ? '월간 용역 서류에 등재된 회사라 확인에서 되돌릴 수 없습니다. 날짜와 근거 메모는 필수이며 수정할 수 있습니다.'
      : '확인은 오늘까지의 날짜와 근거 메모가 필요합니다. 증빙이 없으면 진행을 선택해 주세요.' }),
    basis,
    quickOn() && 'work_group' in item && !isExisting(item) && button('이 단계 피드백 기록', () => stageFeedback(item,stage), { class:'ppl-log ppl-stage-feedback' }),
    form('저장', [states, ...(steps ? [steps] : []), field('날짜', on), previous, field('근거 메모', note, true), todo].filter(Boolean),
      async values => {
        const saved = await rpc('erp_sales_parent_save_stage', { p_id:item.id, p_revision:item.revision, p_stage:stage.key,
          p_state:values.state, p_on:values.on || null, p_note:values.note, ...(stageModel() && { p_step:values.step || '' }) });
        selectedId = item.id;
        completing = values.task === 'done';
        if (completing) {
          const { party_id, name, status, status_note, counterpart, memo } = saved;
          // 단계는 이미 저장됐다. 실패는 새로 조회한 결과로 판단해 아래에서 알린다.
          try {
            await rpc('erp_sales_parent_save', { p_id:item.id, p_revision:saved.revision,
              p_data:{ party_id, name, status, status_note, counterpart, memo, next_action:'', next_action_on:null } });
          } catch { /* reported after refresh */ }
        }
        return ['저장했습니다', item.name, stateText(saved,stage.key)].join(' · ');
      }, null, () => {
        const current = (data.allItems || data.items).find(row => row.id === item.id);
        if (completing && (!current || current.next_action || current.next_action_on)) {
          openDialog('단계 저장 완료 · 할 일 확인 필요', el('p', { role:'alert', text:item.name + '의 ' + stage.label + ' 단계는 저장했습니다. '
            + (current ? '할 일 일정은 지우지 못해 그대로 남아 있습니다. 다음 할 일에서 ‘지우기’를 다시 눌러 주세요.' : '할 일 일정을 지웠는지는 확인하지 못했습니다.') }));
          return;
        }
        // 좁은 화면은 목록 동그라미가 숨어 있으므로 회사 화면의 단계 버튼으로 돌아간다.
        ([...root.querySelectorAll(`[data-company="${item.id}"] [data-stage="${stage.key}"], .ppl-panel [data-step="${stage.key}"]`)].find(node => node.offsetParent)
          || root.querySelector('.ppl-dropped button'))?.focus({ preventScroll:true });
      }));
  if (agreed) {
    // 합의한 안건은 근거 초안으로만 넣는다. 확인은 사람이 저장한다.
    states.querySelector('[value=confirmed]').checked = true;
    sync();
    note.value = agreed;
    dirty = true;
  }
}

// 저장 안내와 미리보기는 서버가 가진 상태를 같은 표현으로 읽는다.
function stateText(item, key) {
  const material = key === 'material';
  const value = material ? item.stages?.material || { state:'none' } : stageValue(item,key);
  return [material ? '자료 수신' : STAGES.find(s => s.key === key).label,
    stepLabel(key,value.step) || { none:'미확인', progress:'진행', confirmed:'확인' }[value.state]].join(' · ');
}

function evidence(item) {
  const received = item.stages?.material;
  const rows = stages().map(stage => {
    const value = stageValue(item,stage.key);
    return [stage.label, value, stateLabel(item,stage,value)];
  });
  if (moved(received)) rows.splice(1,0,['자료 발송·수신', received, received.state === 'confirmed' ? '수신·회신 확인' : '발송·준비 기록']);
  return el('ul', { class:'ppl-list' }, ...rows.map(([label,value,text]) => el('li', {},
    el('strong', { text:[label,text,value.on].filter(Boolean).join(' · ') }),
    value.derived ? el('p', { text:'자료 발송·수신 기록을 근거로 진행으로 표시합니다.' }) : value.note && el('p', { text:value.note }))));
}

function localNow() {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return now.toISOString().slice(0, 16);
}

function quickDates(control) {
  return el('div', { class:'ppl-quick' }, ...[['오늘',0],['내일',1],['3일 뒤',3],['1주 뒤',7],['2주 뒤',14],['30일 뒤',30],['90일 뒤',90]]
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
  notice:'일반 안내 발송 → 진행표와 접촉 횟수 유지',
  attempt:'부재·연락 시도 → 접촉 진행', connected:'통화·면담·회신 → 접촉 확인',
  discussion:'미팅 약속·협의 → 접촉 확인, 제안·협의 진행',
  connected_received:'대화 및 자료 수령 확인 → 접촉 확인, 자료 수신 기록',
  meeting_received:'자료 수령 후 미팅 약속 → 접촉 확인, 자료 수신 기록, 제안·협의 진행',
  sent:'자료 발송 → 제안·협의 진행', received:'담당자 수신 → 자료 수신 기록',
  verbal_confirmed:'구두 참여 확정 → 접촉·구두 확정 확인',
  contract_draft:'계약서 초안 발송 → 계약 진행 · 초안 발송',
  contract_negotiating:'계약 문구 조율 → 접촉 확인, 계약 진행 · 문구 조율',
  contract_final:'계약 최종안 합의 → 접촉 확인, 계약 진행 · 최종안 합의',
  payment_requested:'출자금 입금 요청 → 출자금 진행',
  register_prep:'법무사·명부 서류 준비 → 주주명부 진행',
  inclusion_filed:'공단 등록 신청 → 산입 시작 진행'
};
const outcomeName = key => OUTCOMES[key]?.split(' → ')[0] || '';
const OUTCOME_STAGE = { attempt:'contact', connected:'contact', discussion:'review', connected_received:'material',
  meeting_received:'review', sent:'material', received:'material', verbal_confirmed:'verbal', contract_draft:'contract',
  contract_negotiating:'contract', contract_final:'contract', payment_requested:'payment', register_prep:'register', inclusion_filed:'inclusion' };
// 결과별로 서버가 올리는 단계. 확인된 단계나 더 최근 상태는 서버가 유지한다.
const EFFECTS = { attempt:[['contact','progress']], connected:[['contact','confirmed']],
  discussion:[['contact','confirmed'],['review','progress']], connected_received:[['contact','confirmed'],['material','confirmed']],
  meeting_received:[['contact','confirmed'],['material','confirmed'],['review','progress']],
  sent:[['review','progress']], received:[['material','confirmed']], verbal_confirmed:[['contact','confirmed'],['verbal','confirmed']],
  contract_draft:[['contract','progress','draft']], contract_negotiating:[['contact','confirmed'],['contract','progress','negotiating']],
  contract_final:[['contact','confirmed'],['contract','progress','final']], payment_requested:[['payment','progress']],
  register_prep:[['register','progress']], inclusion_filed:[['inclusion','progress']] };
const effectValue = (item, key) => (key === 'material' ? item.stages?.material : stageValue(item,key)) || { state:'none' };
export function resultText(item, outcome) {
  const reached = [], kept = [];
  for (const [key,state,step] of EFFECTS[outcome] || []) {
    const value = effectValue(item,key);
    (value.state === state && (!step || value.step === step) ? reached : kept).push(stateText(item,key));
  }
  return [...reached, kept.length && `단계는 최신 상태(${kept.join(', ')}) 유지`].filter(Boolean).join(' · ')
    || (outcome === 'notice' ? '일반 안내 발송 · 진행표 유지' : '');
}
const ONE_WAY = ['attempt','notice','sent','received','contract_draft','payment_requested','register_prep','inclusion_filed'];
const LATE_OUTCOMES = Object.keys(OUTCOME_STAGE).filter(key => LATE.includes(OUTCOME_STAGE[key]));
// 3일 뒤가 주말이면 다음 월요일로 옮긴다.
export function replyDay(today) {
  const day = shiftDate(today, 3);
  return shiftDate(day, { 6:2, 0:1 }[new Date(Date.parse(day)).getUTCDay()] || 0);
}
const REPLY = '계약서 회신 확인';
const POSTAL = ['등기 발송','배달','담당자 수신','회신'];
const postalPrefix = status => `[등기 상태 · ${status}]`;


function performerField(item, wide = false, quick = false) {
  const person = input({ name:'salesperson', required:true, maxlength:60, autocomplete:'off', list:crm() ? undefined : 'ppl-people' });
  if (!crm()) return field('활동한 사람 (실제 수행자)', person, wide);
  const owner = item.owner?.trim();
  const suggested = owner || item.last_salesperson?.trim();
  const useOwner = quick && owner && owner.length <= 60;
  if (useOwner) person.value = owner;
  return el('div', { class:wide ? 'ppl-field is-wide' : 'ppl-field' },
    field('활동한 사람 (실제 수행자)', person),
    quick ? el('small',{class:'ppl-hint',text:useOwner ? '우리 측 담당자를 기본으로 표시합니다.' : '직접 활동한 사람을 입력하세요.'}) :
      el('small',{class:'ppl-hint',text:[item.referrer && '소개자 '+item.referrer,item.reward_candidate && '영업비 대상(약정 전) '+item.reward_candidate,'수행자를 바꿔도 담당자와 보상 약정은 유지됩니다.'].filter(Boolean).join(' · ')}),
    !useOwner && suggested && suggested.length <= 60 && button((owner ? '담당자 ' : '마지막 수행자 ') + suggested + ' 선택', () => {
      person.value = suggested;
      person.dispatchEvent(new Event('input', { bubbles:true }));
      person.focus();
    }, { class:'ppl-log' }));
}

async function loadActivityCompany(body, id, renderForm) {
  const loading = el('p', { role:'status', text:'회사 정보를 불러오는 중…' });
  body.replaceChildren(loading);
  let detail;
  try { detail = await rpc('erp_sales_parent_detail', { p_id:id }); }
  catch {
    if (loading.isConnected) body.replaceChildren(el('p', { role:'alert', text:'회사 정보를 불러오지 못했습니다.' }),
      button('다시 시도', () => loadActivityCompany(body,id,renderForm)));
    return;
  }
  if (!loading.isConnected) return;
  const { prospect } = detail;
  if (prospect.id !== id || !companyGroup(prospect)) {
    outdated = true;
    body.replaceChildren(el('p', { role:'alert', text:'영업 대상이 변경되었습니다. 창을 닫고 다시 확인해 주세요.' }));
    return;
  }
  renderForm(prospect, detail);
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
      el('p', { class:'ppl-hint is-wide', text:'자료 발송·수신 근거로 기록합니다. 발송·배달·담당자 수신은 보고로 남기며 회신만 접촉으로 집계합니다.' }),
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
  function showForm(current, detail) {
    if (!forms.has(current.id)) forms.set(current.id, activityForm(current, initialKind, company, detail?.topics));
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

// 저장된 회사 행을 돌려준다. 안내 문구는 부른 쪽에서 만든다.
async function sendActivity(id, item, values) {
  if (crm()) {
    const { prospect, activities } = await rpc('erp_sales_parent_detail', { p_id:item.id });
    // A lost response can leave a successful write on the server. Retry with the same request ID.
    if (!activities.some(a => a.id === id) && (prospect.revision !== item.revision ||
      prospect.next_action !== item.next_action || prospect.next_action_on !== item.next_action_on)) {
      throw new Error('ERP_REVISION_CONFLICT');
    }
    values.expected_revision = item.revision;
  }
  const saved = await rpc('erp_sales_parent_record_activity', { p_id:id, p_prospect_id:item.id, p_data:values });
  selectedId = item.id;
  return saved;
}

async function recordActivity(id, item, values) {
  const saved = await sendActivity(id, item, values);
  return ['저장했습니다', item.name, resultText(saved,values.outcome)].filter(Boolean).join(' · ');
}

function activityForm(current, initialKind, company, topics) {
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
      previewResult();
    }, { class:'ppl-log' }))));
  const counterpart = input({ name:'counterpart', maxlength:300 });
  const note = input({ name:'note', required:true, maxlength:500, pattern:'.*\\S.*', placeholder:'한 줄로 적어 주세요' });
  const confirmed = taskInfo(current.next_action).type === 'confirmed';
  const next = area({ name:'next_action', rows:2, maxlength:500, readonly:confirmed,
    placeholder:confirmed ? '확정 일정 유지' : '비우면 확인 필요로 표시됩니다' });
  const nextOn = input({ type:'date', name:'next_action_on' });
  const kind = select('kind', Object.entries(KINDS), initialKind);
  const outcome = select('outcome', [], '');
  const stage = select('stage', [['','단계 미지정'],['material','자료 발송·수신'], ...stages().map(s => [s.key,s.label])], '');
  const feedback = el('small',{class:'ppl-hint is-wide','aria-live':'polite'});
  const needsResult = el('small', { class:'ppl-hint is-wide ppl-need', hidden:true,
    text:'메일·자료 전달은 보내기만 했는지 실제로 대화했는지에 따라 접촉 횟수와 진행표가 달라져 결과를 꼭 골라야 합니다. 보내기만 했다면 ‘일반 안내 발송’이나 발송 항목을, 답을 받았다면 ‘통화·면담·회신’을 고르세요.' });
  function requireResult() {
    const method = channels.querySelector(':checked')?.value;
    outcome.required = stageModel() && !outcome.disabled && ['mail','material'].includes(method);
    outcome.options[0].text = outcome.required ? '결과를 선택하세요 (필수)' : '선택 안 함 · 진행표 유지';
    needsResult.hidden = !outcome.required || Boolean(outcome.value);
  }
  function previewResult() {
    requireResult();
    feedback.hidden = !outcome.value;
    if (!outcome.value) { feedback.textContent = ''; return; }
    const kept = [], changes = [], uncertain = [];
    for (const [key,state,step] of EFFECTS[outcome.value] || []) {
      const value = effectValue(current,key);
      if (value.state === state && (!step || value.step === step)) continue;
      if (value.state === 'confirmed' || (value.on && value.on > at.value.slice(0,10))) kept.push(stateText(current,key));
      else if (!useNow && current.stages?.[key]) uncertain.push(stateText(current,key));
      else if (step && value.step) changes.push(stateText(current,key) + ' → ' + stepLabel(key,step));
    }
    feedback.textContent = ['진행표 반영 · ' + OUTCOMES[outcome.value],
      kept.length && `현재 상태(${kept.join(', ')})가 앞서 있어 그대로 유지됩니다`,
      uncertain.length && `지난 시각의 활동이라 더 최근 상태(${uncertain.join(', ')})가 유지될 수 있습니다`,
      changes.length && `현재 상태가 바뀝니다: ${changes.join(', ')}`].filter(Boolean).join('. ');
  }
  at.addEventListener('input', previewResult);
  outcome.addEventListener('change', () => {
    stage.value = OUTCOME_STAGE[outcome.value] || '';
    previewResult();
    suggestReply();
  });
  function outcomes() {
    const internal = internalTargets[kind.value];
    const previous = outcome.value;
    const contact = ['contact','followup'].includes(kind.value);
    const talk = internal ? [] : kind.value === 'first_material' ? ['sent'] :
      [...(contact ? ['attempt'] : []), 'connected','discussion','connected_received','meeting_received'];
    const sends = !internal && contact && stageModel() ? ['notice','sent'] : [];
    const late = internal || kind.value === 'first_material' || !stageModel() ? [] : LATE_OUTCOMES;
    const group = (label, keys) => el('optgroup', { label }, ...keys.map(key => new Option(outcomeName(key),key)));
    outcome.replaceChildren(new Option('선택 안 함 · 진행표 유지', ''), ...(sends.length ? [group('보내기만 함',sends)] : []),
      ...(talk.length ? [group('연락·협의',talk)] : []),
      ...(late.length ? [group('참여 확정 이후',late)] : []));
    outcome.disabled = !talk.length;
    outcome.value = [...sends,...talk,...late].includes(previous) ? previous : '';
    if (outcome.value !== previous) outcome.dispatchEvent(new Event('change'));
    else previewResult();
  }
  const recipient = field('고객사 상대 창구', counterpart);
  const schedule = choices('다음 연락','plan',[['tomorrow','내일'],['week','다음 주'],['custom','직접 선택'],['keep','기존 일정 유지']]);
  const dateField = field('다음 날짜', nextOn, true);
  const actionField = field('다음 행동', next, true);
  if (confirmed) {
    for (const option of schedule.querySelectorAll('input:not([value="keep"])')) option.disabled = true;
    schedule.append(el('small', { class:'ppl-hint is-wide', text:'확정된 약속은 유지됩니다. 날짜나 내용은 회사의 ‘일정 변경’에서 수정하세요.' }));
  }
  let advanced;
  // 계약서를 보낸 뒤 회신 확인을 잊지 않도록 제안한다. 저장된 일정이나 직접 입력은 바꾸지 않는다.
  let suggested = '';
  const suggestion = el('small', { class:'ppl-hint is-wide', hidden:true, 'aria-live':'polite',
    text:'계약서 회신 확인 일정을 제안했습니다. 날짜와 내용을 바꿀 수 있고, 필요 없으면 ‘기존 일정 유지’를 선택하세요.' });
  function setPlan(value, action, date) {
    schedule.querySelector('[value="' + value + '"]').checked = true;
    next.value = action;
    nextOn.value = date;
    displayPlan();
  }
  function suggestReply() {
    const wanted = outcome.value === 'contract_draft';
    if (wanted && !suggested && !current.next_action && !current.next_action_on
      && !next.value && !nextOn.value && selectedPlan() === 'keep') {
      suggested = replyDay(data.today);
      setPlan('custom', REPLY, suggested);
    } else if (!wanted && suggested) {
      if (selectedPlan() === 'custom' && next.value === REPLY && nextOn.value === suggested) setPlan('keep','','');
      suggested = '';
    }
    suggestion.hidden = !suggested;
  }
  const planText = el('div', { class:'ppl-fast-plan ppl-hint is-wide', 'aria-live':'polite' });
  const drafts = new Map();
  let activeDraft;
  const selectedPlan = () => schedule.querySelector(':checked').value;
  function displayPlan() {
    nextOn.required = selectedPlan() === 'custom';
    dateField.hidden = !nextOn.required;
    actionField.hidden = selectedPlan() === 'keep' && !advanced?.open;
    const keepInternal = internalTargets[kind.value] && !next.value && !nextOn.value;
    planText.hidden = selectedPlan() === 'custom';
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
  kind.addEventListener('change', outcomes);
  outcomes();

  const topic = topicsOn() && topics?.length > 0 && select('topic_id', [['','연결 안 함'],
    ...sortTopics(topics).map(t => [t.id, `${t.title} · ${STATES[t.state]}`])], '');
  const side = topic && select('side', [], '');
  const sideField = topic && field('방향', side);
  function sides() {
    // 보고·인계는 내부 메모로, 보내기만 한 결과는 우리 쪽 기록으로만 남긴다.
    const allowed = internalTargets[kind.value] ? ['internal'] : ONE_WAY.includes(outcome.value) ? ['us'] : ['them','us'];
    const previous = side.value;
    side.replaceChildren(new Option('방향 선택',''), ...allowed.map(key => new Option(SIDES[key],key)));
    side.value = allowed.length === 1 ? allowed[0] : allowed.includes(previous) ? previous : '';
    sideField.hidden = side.disabled = !topic.value;
    side.required = Boolean(topic.value);
  }
  if (topic) {
    for (const control of [topic,kind,outcome]) control.addEventListener('change', sides);
    sides();
  }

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
  advanced = el('details', { class:'is-wide', ontoggle:() => displayPlan() },
    el('summary', { text:'고급 설정' }),
    el('div', { class:'ppl-fast-options' },
      ...(crm() ? [field('활동 유형', kind), field('관련 단계 (분류용)', stage)] : []),
      time));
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
      data.activity_results && field('이번 결과 · 진행표 자동 반영', outcome, true), data.activity_results && needsResult, data.activity_results && feedback,
      topic && field('협의 안건 연결 (선택)', topic), sideField,
      schedule, dateField, actionField, suggestion, planText, person, recipient, advanced,
      el('span', { class:'ppl-hint is-wide ppl-shortcut', text:'활동 기록은 발송·수령 증빙이 아닙니다. Ctrl/⌘ + Enter로 저장' }),
      !crm() && el('datalist', { id:'ppl-people' }, ...data.salespeople.map(name => el('option', { value:name })))
    ], async values => {
      company.disabled = true;
      try {
        submittedAt ??= useNow ? new Date().toISOString() : new Date(values.at).toISOString();
        return await recordActivity(id, current, {
          ...(crm() ? { kind:values.kind, stage:values.stage, outcome:values.outcome } : {}),
          ...(values.topic_id && { topic_id:values.topic_id, side:values.side }),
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
    ...(data.activity_results && !data.limited ? [entry('영업비 대상자 (약정 전)', 'reward_candidate', {maxlength:60}),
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

// 회사 정보 전체를 열지 않고 한 칸만 바꾼다. 서버는 기본 칸이 빠지면 지우므로 함께 보낸다.
async function saveContact(item, change) {
  const editingPhone = 'phone' in change;
  const target = root;
  const draft = quickDrafts.get(item.id);
  // 번호를 바꾸면 방금 기록에 메모를 더할 수 없으므로, 이어 적던 메모를 먼저 붙인다.
  const saved = Boolean(draft?.savedId);
  const note = saved ? draft.note.trim() : '';
  let locked = false;
  // 바로 기록처럼 저장하는 동안 화면을 잠근다.
  quickBusy = target.inert = true;
  try {
    if (note) {
      if (draft.noteRequest?.key !== JSON.stringify(note)) draft.noteRequest = { key:JSON.stringify(note), id:crypto.randomUUID() };
      try {
        mergeRow(await rpc('erp_sales_parent_quick_note', { p_id:draft.savedId, p_request:draft.noteRequest.id, p_note:note }));
        rememberAppend(draft, note);
        const written = target.querySelector('.ppl-now textarea');
        if (written) written.value = '';
      } catch (error) {
        // 잠긴 기록에는 더 못 붙인다. 메모는 칸에 남기고 번호는 저장한다.
        if (!/ERP_PARENT_QUICK_LOCKED/.test(error?.message)) throw error;
        locked = true;
      }
    }
    const { party_id, name, status, status_note, counterpart, next_action, next_action_on, memo, revision } = currentRow(item);
    await rpc('erp_sales_parent_save', { p_id:item.id, p_revision:revision,
      p_data:{ party_id, name, status, status_note, counterpart, next_action, next_action_on, memo, ...change } });
  } finally { quickBusy = target.inert = false; }
  if (editingPhone) phoneDrafts.delete(item.id);
  else draft.edited = false;
  if (locked) draft.savedId = null;
  if (target !== root || !target.isConnected) return;
  // 되돌리기는 끝나지만 ‘다음 회사’는 남긴다.
  if (saved && stayed === item.id) draft.passed = true;
  await refresh();
  if (target === root && target.isConnected && data) toast((editingPhone ? '전화번호를 저장했습니다' : '담당자를 저장했습니다') + (locked ? ' · 메모는 칸에 남겨 두었습니다' : ''));
}

// 전화해 보니 이미 고용을 채운 곳. 보류로 옮기고 재확인일에 다시 알린다.
function openFulfilled(item) {
  const draft = quickDrafts.get(item.id);
  if (draft?.note.trim() || draft?.edited || phoneDrafts.has(item.id)) {
    toast('고용 충족 처리 전에 작성 중인 메모와 연락처를 먼저 저장해 주세요.');
    return;
  }
  const note = input({ name:'note', maxlength:300, value:'', placeholder:'예: 총무팀 통화, 의무 5명·고용 7명' });
  const recheck = recheckField({ el, input, field, button }, data.today);
  recheck.date.required = true;
  openDialog(item.name + ' · 고용 충족', form('고용 충족으로 정리', [
    el('p', { class:'ppl-hint is-wide', text:'보류로 옮기고, 재확인일이 되면 보류 목록의 일정에 다시 알립니다. 통화 횟수에는 넣지 않습니다.' }),
    field('확인 내용 (선택)', note, true), recheck.node], async values => {
    const { party_id, name, counterpart, memo, revision } = currentRow(item);
    await rpc('erp_sales_parent_save', { p_id:item.id, p_revision:revision, p_data:{ party_id, name, counterpart, memo, status:'hold',
      status_note:['고용 충족 확인', values.note.trim()].filter(Boolean).join(' · '), employment_status:'fulfilled', verified_on:data.today,
      next_action:'고용 충족 여부 재확인', next_action_on:values.recheck } });
    quickDrafts.delete(item.id);
    return item.name + ' · 고용 충족으로 정리하고 보류로 옮겼습니다';
  }));
}

function openGroupChange(item, mode = 'group') {
  const draft = quickDrafts.get(item.id);
  if (draft?.note.trim() || draft?.edited || phoneDrafts.has(item.id)) {
    toast('작성 중인 메모나 연락처를 먼저 저장해 주세요.');
    return;
  }
  const current = item.status === 'active' ? companyGroup(item) : item.status;
  const initial = item.status === 'active' ? manualWorkGroup(item) || 'auto' : item.status;
  const labels = { mail:'전화 돌리기', active:'협의 진행', auto:'자동 분류', hold:'보류', closed:'종료' };
  const resume = mode === 'resume';
  const transfer = mode === 'transfer';
  const group = select('group', resume ? [['','재개할 분류 선택'],['mail',labels.mail],['active',labels.active]] : Object.entries(labels), resume ? '' : initial);
  group.required = resume;
  const request = crypto.randomUUID();
  const owner = input({ name:'owner', maxlength:60, required:transfer, placeholder:transfer ? '새 담당자 이름' : '비우면 현재 담당 유지' });
  const note = area({ name:'transfer_note', maxlength:300, rows:3, placeholder:'상대와 나눈 내용과 이어서 할 일' });
  const noteField = field('인계 내용',note,true);
  const syncOwner = () => {
    const needed = transfer || Boolean(owner.value.trim());
    noteField.hidden = note.disabled = !needed;
    note.required = needed;
    owner.setCustomValidity(needed && owner.value.trim() === (item.owner || '') ? '새 담당자 이름을 입력하세요.' : '');
  };
  owner.addEventListener('input',syncOwner);
  syncOwner();
  const reason = input({ name:'reason', maxlength:1000, value:item.status_note || '' });
  const reasonField = field('보류·종료 사유', reason, true);
  const recheck = input({ name:'recheck', type:'checkbox' });
  const recheckField = el('label', { class:'ppl-recheck is-wide' }, recheck,
    '고용 충족 여부를 다시 확인하는 조건으로 영업을 재개합니다.');
  const sync = () => {
    const pausing = ['hold','closed'].includes(group.value);
    reasonField.hidden = !pausing;
    reason.required = pausing;
    reason.disabled = !pausing;
    recheckField.hidden = !(item.employment_status === 'fulfilled' && !pausing);
    recheck.required = !recheckField.hidden;
    recheck.disabled = recheckField.hidden;
  };
  group.addEventListener('change', sync);
  sync();
  const task = taskInfo(item.next_action);
  const plan = schedule(item,data.today);
  const date = item.next_action_on || (plan?.on ? '내부 추천 ' + plan.on : '날짜 미정');
  const caption = resume ? '영업 재개' : transfer ? '담당자 인계' : '분류 변경';
  const context = el('div', { class:'ppl-recap is-wide' },
    el('strong', { text:labels[current] + ' · 실무 담당 ' + (item.owner || '미지정') }),
    item.status_note && el('p', { text:(item.status === 'active' ? '이전 사유' : '사유') + ' · ' + item.status_note }),
    el('p', { text:[task.type === 'general' ? '다음 할 일' : task.label, date, task.action].filter(Boolean).join(' · ') }),
    callStopped(item) && el('strong', { class:'ppl-stop', text:'전화 중단 유지 · 재전화는 후속 조치에서 별도로 재개하세요.' }));
  openDialog(item.name + ' · ' + caption, form(resume ? '영업 재개' : transfer ? '인계 저장' : '분류 저장', [
    context,
    ...(!transfer ? [field('이동할 분류', group, true), reasonField, recheckField] : []),
    ...(transfer || resume ? [field(transfer ? '새 실무 담당자' : '새 실무 담당자 (선택)',owner,true), noteField] : []),
    el('p', { class:'ppl-hint is-wide', text:transfer ? '회사 분류와 일정을 유지합니다. ERP 접근 권한과 고객사 연락처는 바뀌지 않습니다.'
      : '통화 횟수·메모·진행 단계와 기존 일정은 유지됩니다. 재개 후 다음 할 일에서 일정을 확인하세요.' })
  ], async values => {
    const to = values.owner?.trim();
    const row = to ? await rpc('erp_sales_parent_handoff', { p_id:request, p_prospect_id:item.id, p_revision:item.revision,
      p_group:resume ? values.group : '', p_recheck:values.recheck === 'on', p_owner:to, p_note:values.transfer_note.trim() })
      : await rpc('erp_sales_parent_set_group', { p_id:item.id, p_revision:item.revision,
        p_group:values.group, p_reason:values.reason || '', p_recheck:values.recheck === 'on' });
    if (transfer) return item.name + ' · ' + to + '에게 인계했습니다';
    // Open the chosen queue immediately, even if it was previously filtered.
    filter = companyGroup(row);
    criteria = {};
    held = stayed = moreOpen = null;
    panelTab = null;
    selectedId = row.id;
    if (resume) return labels[filter] + ' 재개' + (to ? ' · ' + to + '에게 인계했습니다' : '했습니다');
    return '분류를 변경했습니다 · ' + labels[row.status === 'active' ? filter : row.status];
  }));
}

function openCompany(item) {
  const id = item?.id || crypto.randomUUID();
  const used = new Set((data.allItems || data.items).filter(i => i.id !== item?.id).map(i => i.party_id));
  // A registered client keeps its ledger link; inactive parties are not in the list.
  const party = select('party_id', item?.document_company_id ? [[item.party_id, `${item.name} (등재 후 변경 불가)`]]
    : [['', '연결 안 함 (원장에 없는 후보)'], ...data.parties.filter(p => !used.has(p.id)).map(p => [p.id, p.name])], item?.party_id || '');
  const name = input({ name:'name', required:true, maxlength:200, value:item?.name || '' });
  const syncParty = () => {
    const match = data.parties.find(p => p.id === party.value);
    if (match) name.value = match.name;
    name.readOnly = Boolean(match || (data.limited && item?.party_id));
  };
  party.addEventListener('change', syncParty);
  syncParty();
  const status = select('status', Object.entries(STATUSES), item?.status || 'active');
  const reason = input({ name:'status_note', maxlength:1000, value:item?.status_note || '' });
  const requireReason = () => { reason.required = status.value !== 'active'; };
  status.addEventListener('change', requireReason);
  requireReason();
  const nextOn = input({ type:'date', name:'next_action_on', value:item?.next_action_on || '' });
  const rest = el('details', { class:'ppl-more-fields is-wide', open:Boolean(item) }, el('summary', { text:'추가 정보' }),
    el('div', { class:'ppl-form' },
      !data.limited && field('기존 거래처 연결', party, true), field('상태', status), field('보류·종료 사유', reason),
      field('다음 행동', input({ name:'next_action', maxlength:500, value:item?.next_action || '' }), true),
      field('다음 날짜', nextOn), quickDates(nextOn),
      ...(crm() ? companyFields(item) : [])));
  // 접힌 칸의 필수값이 비면 펼쳐서 보여 준다.
  rest.addEventListener('invalid', () => { rest.open = true; }, true);
  openDialog(item ? `${item.name} 정보 수정` : '회사 추가',
    form('저장', [
      field('회사 이름', name, true),
      quickOn() && field('대표 전화번호', input({ name:'phone', type:'tel', maxlength:100, value:item?.phone || '' })),
      field('상대 창구', input({ name:'counterpart', maxlength:300, value:item?.counterpart || '' })),
      field('회사 기본 메모', area({ name:'memo', rows:item ? 6 : 3, maxlength:12000 }, item?.memo), true), rest
    ].filter(Boolean), async values => {
      const target = root;
      const payload = crm() ? {
        ...values, employee_count:values.employee_count === '' ? null : Number(values.employee_count),
        provider_end_on:values.provider_end_on || null, verified_on:values.verified_on || null
      } : values;
      await rpc('erp_sales_parent_save', { p_id:id, p_revision:item?.revision || 0, p_data:payload });
      // 이 창에서 번호를 고쳤으면 첫 화면에 적던 번호는 버린다.
      if ('phone' in values && values.phone !== (item?.phone || '')) phoneDrafts.delete(id);
      // 새로 넣은 회사를 바로 보여 준다. 고르던 회사의 그룹으로 되돌아가지 않는다.
      if (!item) selectedId = id;
      if (target === root && values.status !== item?.status) {
        filter = values.status !== 'active' ? 'paused' : !crm() && item && isComplete(item) ? 'done' : 'active';
        criteria = {};
      }
    }));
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

const stageName = key => key === 'material' ? '자료 발송·수신' : STAGES.find(s => s.key === key)?.label;
// 관련 단계는 분류일 뿐이므로 완료로 읽히지 않게 구분한다.
const activityLabel = activity => [KINDS[activity.kind] || '접촉', outcomeName(activity.outcome)
  || (activity.stage && '관련 단계 ' + stageName(activity.stage))].filter(Boolean).join(' · ');

export function byPerformer(activities) {
  const groups = new Map();
  for (const activity of [...activities].sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))) {
    if (!groups.has(activity.salesperson)) groups.set(activity.salesperson, []);
    groups.get(activity.salesperson).push(activity);
  }
  return groups;
}

function eventParts(a) {
  const note = a.note || '';
  const postal = POSTAL.find(status => note.startsWith(postalPrefix(status)));
  const tag = note.match(/^\[(카톡|자료 전달|미팅|메모)\]/)?.[1];
  const title = postal ? '등기 · ' + postal : tag || (a.kind === 'meeting' ? '미팅' :
    [CHANNELS[a.channel] !== '기타' && CHANNELS[a.channel], a.kind !== 'contact' && KINDS[a.kind]].filter(Boolean).join(' · ') || '접촉');
  const memo = note.slice(postal ? postalPrefix(postal).length : tag ? tag.length + 2 : 0)
    .replace(/\((?:시각|시간)\s*미(?:확인|상)\)/g,'').trim();
  const time = timeFormat.format(new Date(a.occurred_at));
  // Legacy date-only imports use noon KST as a placeholder.
  const unknown = /(?:시각|시간)\s*미(?:확인|상)/.test(note) || (time === '12:00' && !/정오|12:00|낮 12시/.test(note));
  const method = tag || (CHANNELS[a.channel] !== '기타' ? CHANNELS[a.channel] : a.kind === 'meeting' ? '미팅' : '');
  return { postal, method, title:a.side === 'internal' ? '내부 메모' : title, memo, time:unknown ? '' : time };
}

function timelineEvent(a, link) {
  const { postal, title, memo, time } = eventParts(a);
  // 상대가 한 말은 상대에서 우리로 온 방향으로 적는다.
  const received = a.side ? a.side === 'them' : a.kind === 'reply';
  const meta = [time, received ? `${a.counterpart || '상대'} → ${a.salesperson}` : a.salesperson,
    !received && a.counterpart && '→ ' + a.counterpart].filter(Boolean).join(' · ');
  const next = [a.next_action_on,a.next_action].filter(Boolean).join(' · ');
  return el('li', { class:'ppl-event' },
    el('strong', { text:title }),
    memo && memo !== CALLS[a.call_result] && el('p', { text:memo }),
    meta && el('small', { text:meta }),
    link && link(a),
    // 안건 이름표가 있으면 뜻이 겹치는 일반 결과 줄은 줄인다.
    a.call_result && el('small', { class:'ppl-result', text:'결과 · ' + CALLS[a.call_result] }),
    !postal && !a.call_result && (a.outcome || a.stage) && !(a.topic_id && ['','notice','discussion'].includes(a.outcome)) && el('small', { class:'ppl-result',
      text:a.outcome ? '결과 · ' + (OUTCOMES[a.outcome] || a.outcome) : '관련 단계 · ' + stageName(a.stage) }),
    next && el('details', {}, el('summary', { text:'당시 일정' }),
      el('p', { text:'당시 다음 행동 · ' + next })));
}

function history({ activities, prospect, topics }, back) {
  const link = topicsOn() && (a => {
    const topic = topics.find(t => t.id === a.topic_id);
    const label = topic ? `안건 · ${topic.title} · ${SIDES[a.side]}` : '안건 연결';
    if (!data.can_write) return topic && el('span', { class:'ppl-topic is-linked', text:label });
    return button(label, () => openLink(prospect, a, topics, formUi(back)), { kind:'ppl-topic', class:topic ? 'is-linked' : '',
      'aria-label':topic ? label + ' · 연결 변경' : label });
  });
  const list = el('div', { class:'ppl-timeline' });
  function show(entries) {
    const days = new Map();
    for (const entry of [...entries].sort((a,b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))) {
      const day = kstDay(entry.occurred_at);
      if (!days.has(day)) days.set(day, el('ul', {}));
      const event = timelineEvent(entry, link);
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
  const loose = topicsOn() && activities.some(a => a.topic_id) && input({ type:'checkbox', name:'loose' });
  const filterEntries = () => {
    const entries = (groups.get(who.value) || activities).filter(a => !loose?.checked || !a.topic_id);
    show(entries);
    if (!entries.length) list.append(el('p', { class:'ppl-hint', text:'조건에 맞는 기록이 없습니다.' }));
  };
  for (const control of [who, loose]) if (control) control.addEventListener('change', filterEntries);
  const explanation = el('p', { class:'ppl-hint', hidden:true, text:data.activity_results
    ? '활동은 모든 기록입니다. 접촉 횟수에서는 소개·보고·인계와 내부 메모, 연락 시도, 메일·카톡으로 보내기만 한 우리 답변, 안내·자료·계약서 발송과 입금 요청, 서류 준비·등록 신청을 뺍니다. 전화·카톡·미팅·기타에서 결과를 고르지 않은 기록은 접촉으로 셉니다.'
    : '활동은 모든 기록입니다. 접촉 횟수에서는 소개·보고·인계를 뺍니다.' });
  const help = button('?', () => {
    explanation.hidden = !explanation.hidden;
    help.setAttribute('aria-expanded', String(!explanation.hidden));
  }, { kind:'ppl-count-help', 'aria-label':'활동 건수와 접촉 횟수 차이', 'aria-expanded':'false' });
  return el('div', {}, el('div', { class:'ppl-history-head' },
    el('strong', { text:`활동 이력 ${activities.length}건` }), help, who),
    loose && el('label', { class:'ppl-loose' }, loose, ' 안건 없는 기록만'), explanation, list);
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
      ...[...(crm() && isExisting(item) ? [['상태', EXISTING], ['상태 메모', item.status_note]]
        : [['상태', `${STATUSES[item.status]}${item.status_note ? ` · ${item.status_note}` : ''}`]]),
        ['대표 전화번호', item.phone], ['상대 창구', item.counterpart], ['다음 행동', [item.next_action_on,item.next_action].filter(Boolean).join(' · ')],
        ...(crm() ? [
          ...(sentPost(item) ? [['1차 등기우편', [combinedPost(item) ? '통합 발송 완료' : '발송 완료', postNote(item)].filter(Boolean).join(' · ')]] : []),
          ['실무 담당', item.owner], ['소개자', item.referrer], ['영업비 대상(약정 전)',item.reward_candidate], ['직원 수', item.employee_count != null && sizeLabel(item)], ['고용 상태', item.employment_status !== 'unknown' && JOBS[item.employment_status]],
          ['타사명', item.provider], ['타사 만료일', item.provider_end_on], ['정보 출처', item.info_source], ['정보 확인일', item.verified_on],
          ['재접촉 조건', item.recontact_condition], ['접촉 상대', uniquePeople(item.people).join(' · ')],
          ['접촉 횟수', item.contact_count > 0 && item.contact_count + '회'],
          ['활동 종류별', Object.entries(KINDS).filter(([key]) => item.kind_counts?.[key]).map(([key,label]) => (key === 'contact' ? '일반 연락' : label) + ' ' + item.kind_counts[key] + '건').join(' · ')]
        ] : []),
        ...(leadOf(item) ? leadFacts(leadOf(item)).filter(([term]) => !['직원 수','주소'].includes(term) && (term !== '중요도' || gradeOf(item))).map(([term,value]) => [term === '명단 출처' ? term : '발굴 명단 · ' + term, value]) : []),
        ['메모', item.memo]].filter(([,value]) => value).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })]));
}

// 기존 모회사는 유치 단계 대신 관리 기록만 남긴다. 유치 집계와 필터에는 들어가지 않는다.
function openManagement(item) {
  const id = crypto.randomUUID();
  const selected = selectedId;
  let edited = false, submittedAt;
  const at = input({ type:'datetime-local', name:'at', required:true, value:localNow(), max:localNow(),
    oninput:() => { edited = true; submittedAt = undefined; } });
  const note = area({ name:'note', rows:4, maxlength:500, required:true });
  note.addEventListener('input', () => note.setCustomValidity(note.value.trim() ? '' : '내용을 입력해 주세요.'));
  const { openDialog:open, after } = formUi(() => openDetail(item.id));
  open(item.name + ' · 관리 기록', el('p', { class:'ppl-hint', text:'계약 뒤 관리 내용을 남깁니다. 유치 단계와 유치 현황 집계는 바뀌지 않습니다.' }),
    form('기록 저장', [segments('방법', 'channel', Object.entries(CHANNELS), 'phone'),
      segments('구분', 'outcome', [['','주고받음','접촉 횟수에 포함'],['notice','보내기만 함','접촉 횟수에서 제외']], ''),
      field('내용', note, true), performerField(item, false, true), field('상대 실무자', input({ name:'counterpart', maxlength:300, value:item.counterpart })),
      field('일시', at)], async values => {
      submittedAt ??= edited ? new Date(values.at).toISOString() : new Date().toISOString();
      await sendActivity(id, item, { kind:'followup', stage:'', channel:values.channel, outcome:values.outcome, occurred_at:submittedAt,
        salesperson:values.salesperson, counterpart:values.counterpart, note:values.note.trim(),
        next_action:item.next_action, next_action_on:item.next_action_on });
      selectedId = selected;
      return `저장했습니다 · ${item.name} · 관리 기록`;
    }, null, after));
  note.focus();
}

function showDetail(detail) {
  const item = detail.prospect;
  const existing = crm() && isExisting(item);
  openDialog(item.name, existing && el('span', { class:'ppl-badge is-done', text:EXISTING }),
    topicsOn() && peopleSection(detail, agentUi(item)),
    (mayOpenAgreements() || data.can_write) && el('div', { class:'ppl-actions ppl-detail-actions' },
      data.can_write && (existing ? data.activity_results && button('관리 기록', () => openManagement(item), { kind:'button' })
        : button('활동 기록', () => openActivity(item), { kind:'button' })),
      data.can_write && button('정보 수정', () => openCompany(item)),
      data.can_write && crm() && !existing && button('인계 기록', () => openActivity(item, 'handoff')),
      mayOpenAgreements() && button('영업자·보상 약정', () => openAgreements(item))),
    companyFacts(item),
    ...(!existing ? [el('h4', { text:'단계' }), evidence(item)]
      : Object.values(item.stages || {}).some(moved) ? [el('details', {}, el('summary', { text:'유치 당시 단계 근거' }), evidence(item))] : []),
    detail.activities.length ? history(detail, existing ? () => openDetail(item.id) : null)
      : el('p', { text:'아직 기록이 없습니다.' }));
}
