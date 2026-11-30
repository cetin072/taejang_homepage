const tags = {
  parent_company: '모회사·참여기업', product_customer: '상품 고객', service_customer: '용역 고객',
  prospect: '잠재고객', partner: '협력기업·기관'
};
const channels = { phone: '전화', visit: '방문', kakao: '카카오톡', email: '이메일' };
const relationships = { customer: '고객', supplier: '공급처', sales_contact: '영업 관계' };
const kst = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
});
let active;
export const customerManagementDirty = () => Boolean(active?.root.isConnected && active.dirty);

const node = (tag, content, className) => {
  const el = document.createElement(tag);
  if (content != null) el.textContent = content;
  if (className) el.className = className;
  return el;
};
const button = (caption, action, primary = false) => {
  const el = node('button', caption, primary ? 'button' : 'button button-quiet');
  el.type = 'button';
  if (action) el.addEventListener('click', action);
  return el;
};
function field(caption, control) {
  const label = node('label');
  label.append(node('span', caption), control);
  return label;
}
function input(type, name, value = '', attributes = {}) {
  const el = Object.assign(node('input'), { type, name, value }, attributes);
  return el;
}
function select(name, options, value = '') {
  const el = Object.assign(node('select'), { name });
  for (const [key, label] of options) el.add(new Option(label, key));
  el.value = value;
  return el;
}
function rows(list, render, empty) {
  const container = node('ul', null, 'crm-list');
  for (const item of list) container.append(render(item));
  return list.length ? container : node('p', empty, 'crm-muted');
}
function message(error) {
  const detail = String(error?.message || error || '');
  if (/CRM_REVISION_CONFLICT/.test(detail)) return '다른 화면에서 수정한 내용이 있습니다. 현재 입력을 보존했습니다. 닫고 상세 화면을 새로고침해 최신 내용을 확인해 주세요.';
  if (/CRM_REQUEST_CONFLICT/.test(detail)) return '이 요청의 이전 입력이 이미 저장되었습니다. 닫고 상세 화면을 새로고침해 연락 기록을 확인해 주세요.';
  if (/CRM_PARTY_NOT_FOUND|CRM_CONTACT_NOT_FOUND/.test(detail)) return '고객 또는 담당자의 현재 상태를 확인해 주세요.';
  if (/CRM_INVALID_INPUT|22007|22008|23514/.test(detail)) return '입력 내용과 날짜를 확인해 주세요. 연락 일시는 현재보다 앞서야 하고 다음 연락일은 연락일 이후여야 합니다.';
  if (/PGRST202|Could not find the function/.test(detail)) return '이 환경에 고객관리 데이터 기능이 아직 연결되지 않았습니다.';
  return '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

function canView(app) {
  return window.TaejangApp === app && app.hasCapabilityContract?.()
    && app.getActualRoles?.().includes('operations_manager') && app.getEffectiveRoles?.().includes('operations_manager')
    && !app.getAccessContext?.()?.role_simulation?.active && app.can?.('erp_sales.read') === true
    && window.TaejangMenuAuthority?.allowed('erp_sales.manage', true) !== false;
}
function deny(state) {
  state.dirty = false;
  state.root.replaceChildren(node('p', '고객관리 화면에 접근할 권한이 없습니다.', 'message'));
}

for (const event of ['taejang-capabilities-ready', 'taejang-menu-authority-changed', 'taejang-app-ready']) {
  document.addEventListener(event, () => {
    if (!active?.root.isConnected) active = null;
    else if (!canView(active.app)) deny(active);
  });
}

export async function mountCustomerManagement(target) {
  if (!document.querySelector('link[data-erp-customer-management]')) {
    const style = Object.assign(node('link'), { rel: 'stylesheet', href: new URL('./erp-customer-management.css', import.meta.url).href });
    style.dataset.erpCustomerManagement = '';
    document.head.append(style);
  }

  const app = window.TaejangApp;
  const root = node('section', null, 'app-authoring crm-workspace');
  const body = node('div', null, 'crm-body');
  const notice = node('p', '', 'crm-status');
  notice.setAttribute('role', 'status');
  root.append(notice, body);
  target.replaceChildren(root);
  const state = { root, app, dirty: false };
  active = state;
  let search = '', filter = 'all', listItems = [], selection = null, revision = 0;

  const allowed = () => root.isConnected && canView(app);
  const denied = () => deny(state);
  function authFailure(error) {
    return !allowed() || /ERP_FORBIDDEN|42501/.test(String(error?.message || error || ''));
  }
  async function rpc(name, args) {
    if (!allowed()) throw new Error('ERP_FORBIDDEN');
    const result = await app.rpc(name, args);
    if (!allowed()) throw new Error('ERP_FORBIDDEN');
    return result;
  }
  function status(text = '', error = false) {
    notice.textContent = text;
    notice.classList.toggle('error', error);
  }
  async function loadList(append = false) {
    const request = ++revision;
    const offset = append ? listItems.length : 0;
    if (!append) listItems = [];
    status('고객 목록을 불러오고 있습니다.');
    try {
      const result = await rpc('erp_sales_customer_list', { p_search: search, p_filter: filter, p_offset: offset });
      if (request !== revision) return;
      listItems = append ? listItems.concat(result.items) : result.items;
      const focused = body.querySelector(':focus')?.name;
      renderList(result.has_more);
      if (focused === 'search' || focused === 'filter') body.querySelector('[name=' + focused + ']')?.focus();
      status();
    } catch (error) {
      if (request !== revision || !root.isConnected) return;
      if (authFailure(error)) return denied();
      status(message(error), true);
    }
  }
  function renderList(hasMore = false) {
    const form = node('form', null, 'crm-search');
    const query = input('search', 'search', search, { maxLength: 200, placeholder: '거래처 이름 또는 담당자' });
    const category = select('filter', [['all', '전체 거래처'], ...Object.entries(tags), ['follow_up', '후속 연락 대상']], filter);
    const submit = button('검색', null, true);
    submit.type = 'submit';
    form.append(field('고객 검색', query), field('고객 분류', category), submit);
    const apply = () => {
      search = query.value.trim();
      filter = category.value;
      void loadList();
    };
    form.addEventListener('submit', event => { event.preventDefault(); apply(); });
    category.addEventListener('change', apply);

    const list = rows(listItems, item => {
      const row = node('li', null, 'crm-row');
      const title = button(item.name, () => { void loadDetail(item.id); });
      const details = [(item.kind === 'company' ? '기업' : '개인'), ...(item.tags || []).map(key => tags[key]),
        ...(!item.active ? ['비활성'] : [])].join(' · ');
      const meta = node('div');
      meta.append(node('p', details, 'crm-muted'));
      if (item.last_contact_at) meta.append(node('p', '최근 연락 ' + kst.format(new Date(item.last_contact_at)).slice(0, 10), 'crm-muted'));
      if (item.next_contact_on) meta.append(node('p', '다음 연락 ' + item.next_contact_on));
      row.append(title, meta);
      return row;
    }, listItems.length ? '' : '검색 조건에 맞는 거래처가 없습니다.');
    body.classList.remove('crm-detail');
    body.replaceChildren(form, list);
    if (hasMore) body.append(button('고객 더 보기', event => {
      event.currentTarget.disabled = true;
      void loadList(true).finally(() => { if (event.target.isConnected) event.target.disabled = false; });
    }));
  }
  function backToList() {
    selection = null;
    renderList();
    void loadList();
    body.querySelector('input')?.focus();
  }
  async function loadDetail(id, append = false, saved = '') {
    const request = ++revision;
    const offset = append ? selection.activities.length : 0;
    status('고객 상세를 불러오고 있습니다.');
    try {
      const result = await rpc('erp_sales_customer_detail', { p_party_id: id, p_offset: offset });
      if (request !== revision) return;
      if (append) result.activities = selection.activities.concat(result.activities);
      selection = result;
      renderDetail(!append && !saved);
      status(saved);
    } catch (error) {
      if (request !== revision || !root.isConnected) return;
      if (authFailure(error)) return denied();
      status(message(error) + (saved ? ' 저장 결과를 다시 조회해 주세요.' : ''), true);
    }
  }
  function panel(heading, action, actionLabel) {
    const section = node('section', null, 'crm-panel');
    const header = node('div', null, 'crm-heading');
    header.append(node('h3', heading));
    if (action) header.append(button(actionLabel, action));
    section.append(header);
    return section;
  }
  function renderDetail(focusHeading) {
    const { party, contacts, activities, has_more_activities: more, can_write: canWrite } = selection;
    const top = node('div', null, 'crm-heading');
    const heading = node('h2', party.name);
    heading.tabIndex = -1;
    const detailActions = node('div', null, 'crm-actions');
    detailActions.append(button('새로고침', () => { void loadDetail(party.id); }), button('고객 목록', backToList));
    top.append(heading, detailActions);
    const profile = panel('고객 정보', canWrite && editProfile, '분류 수정');
    const identity = [party.kind === 'company' ? '기업' : '개인', ...(party.relationships || []).map(key => relationships[key]),
      ...(!party.active ? ['비활성'] : [])].join(' · ');
    profile.append(node('p', identity, 'crm-muted'));
    if (party.business_number) profile.append(node('p', '사업자등록번호 ' + party.business_number));
    profile.append(node('p', '고객 분류 · ' + (party.tags.map(key => tags[key]).join(' · ') || '미분류')));
    if (party.contact_name || party.phone) {
      profile.append(node('p', '원장 연락처 · ' + [party.contact_name, party.phone].filter(Boolean).join(' · ')));
    }
    profile.append(node('p', '다음 연락 · ' + (party.next_contact_on || '예정 없음')));
    const people = panel('연락 담당자', canWrite && (() => editContact()), '담당자 추가');
    people.append(rows(contacts, contact => {
      const row = node('li', null, 'crm-row');
      const item = node('div');
      item.append(node('strong', contact.name));
      const detail = [contact.department, contact.job_title, contact.phone, contact.email, ...(!contact.active ? ['비활성'] : [])].filter(Boolean);
      if (detail.length) item.append(node('p', detail.join(' · '), 'crm-muted'));
      row.append(item);
      if (canWrite) {
        const edit = button('수정', () => editContact(contact));
        edit.setAttribute('aria-label', contact.name + ' 수정');
        row.append(edit);
      }
      return row;
    }, '등록된 연락 담당자가 없습니다.'));
    const timeline = panel('연락 이력', canWrite && recordActivity, '연락 기록 추가');
    timeline.append(rows(activities, activity => {
      const row = node('li', null, 'crm-activity');
      row.append(node('strong', [channels[activity.channel], activity.contact_name].filter(Boolean).join(' · ')));
      row.append(node('p', [kst.format(new Date(activity.occurred_at)), activity.recorded_by].filter(Boolean).join(' · '), 'crm-muted'));
      row.append(node('p', activity.note, 'crm-note'));
      if (activity.next_contact_on) row.append(node('p', '다음 연락 ' + activity.next_contact_on, 'crm-muted'));
      return row;
    }, '아직 연락 기록이 없습니다.'));
    if (more) timeline.append(button('연락 이력 더 보기', event => {
      event.currentTarget.disabled = true;
      void loadDetail(party.id, true).finally(() => { if (event.target.isConnected) event.target.disabled = false; });
    }));
    body.classList.add('crm-detail');
    body.replaceChildren(top, profile, people, timeline);
    if (focusHeading) heading.focus();
  }

  function editor(title, fields, save) {
    const dialog = node('dialog', null, 'crm-dialog');
    dialog.setAttribute('aria-label', title);
    const form = node('form', null, 'crm-editor');
    const errorBox = node('p', '', 'crm-status error');
    errorBox.setAttribute('role', 'alert');
    const controls = node('fieldset', null, 'crm-fields');
    controls.append(...fields);
    const actions = node('div', null, 'crm-actions');
    const submit = button('저장', null, true);
    submit.type = 'submit';
    let saving = false;
    const close = () => {
      if (!saving && (!state.dirty || window.confirm('저장하지 않은 입력을 닫을까요?'))) dialog.close();
    };
    const cancel = button('닫기', close);
    actions.append(cancel, submit);
    form.append(node('h3', title), controls, errorBox, actions);
    dialog.append(form);
    root.append(dialog);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => { state.dirty = false; dialog.remove(); });
    form.addEventListener('input', () => { state.dirty = true; });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (saving) return;
      const data = new FormData(form);
      saving = true;
      controls.disabled = submit.disabled = cancel.disabled = true;
      errorBox.textContent = '';
      try {
        await save(data);
        state.dirty = false;
        if (!dialog.isConnected) return;
        dialog.close();
        await loadDetail(selection.party.id, false, '저장했습니다.');
      } catch (error) {
        if (authFailure(error)) return denied();
        errorBox.textContent = message(error);
      } finally {
        saving = false;
        controls.disabled = submit.disabled = cancel.disabled = false;
      }
    });
    dialog.showModal();
  }
  function editProfile() {
    const { party } = selection;
    editor('고객 분류 수정', Object.entries(tags).map(([key, caption]) =>
      field(caption, input('checkbox', key, key, { checked: party.tags.includes(key) }))),
    data => rpc('erp_sales_customer_save_profile', {
      p_party_id: party.id, p_tags: Object.keys(tags).filter(key => data.has(key)), p_revision: party.revision
    }));
  }
  function editContact(contact = {}) {
    const id = contact.id || crypto.randomUUID();
    const partyId = selection.party.id;
    editor(contact.id ? '담당자 수정' : '담당자 추가', [
      field('이름', input('text', 'name', contact.name, { required: true, maxLength: 100 })),
      field('부서', input('text', 'department', contact.department, { maxLength: 100 })),
      field('직책', input('text', 'job_title', contact.job_title, { maxLength: 100 })),
      field('업무 전화', input('tel', 'phone', contact.phone, { maxLength: 40 })),
      field('업무 이메일', input('email', 'email', contact.email, { maxLength: 254 })),
      ...(contact.id ? [field('활성 담당자', input('checkbox', 'active', '1', { checked: contact.active }))] : [])
    ], data => rpc('erp_sales_customer_save_contact', {
      p_party_id: partyId, p_id: id, p_revision: contact.revision || 0,
      p_name: data.get('name'), p_department: data.get('department'), p_job_title: data.get('job_title'),
      p_phone: data.get('phone'), p_email: data.get('email'), p_active: !contact.id || data.has('active')
    }));
  }
  function recordActivity() {
    const id = crypto.randomUUID();
    const { party, contacts } = selection;
    const now = kst.format(new Date()).replace(' ', 'T');
    const note = Object.assign(node('textarea'), { name: 'note', required: true, rows: 4, maxLength: 2000 });
    editor('연락 기록 추가', [
      field('연락 수단', select('channel', Object.entries(channels), 'phone')),
      field('연락 담당자', select('contact', [['', '선택 안 함'], ...contacts.filter(c => c.active).map(c => [c.id, c.name])])),
      field('연락 일시 (한국시간)', input('datetime-local', 'occurred', now, { required: true, max: now })),
      field('다음 연락일', input('date', 'next', '', { ariaDescription: '최신 연락의 날짜가 고객 목록의 다음 연락일로 표시됩니다.' })),
      field('연락 내용', note)
    ], data => rpc('erp_sales_customer_record_activity', {
      p_party_id: party.id, p_id: id, p_contact_id: data.get('contact') || null, p_channel: data.get('channel'),
      p_occurred_at: data.get('occurred') + ':00+09:00', p_note: data.get('note'), p_next_contact_on: data.get('next') || null
    }));
  }

  if (!allowed()) return denied();
  renderList();
  await loadList();
}
