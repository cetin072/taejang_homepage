(() => {
  'use strict';

  const ALLOWED_ROUTES = new Set(['operations_manager', 'promotion_lead', 'department_lead']);
  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const allowedRoute = (menu = activeEmployeeMenu) => window.TaejangMenuAuthority?.allowed(menu,
    ALLOWED_ROUTES.has(route())) ?? ALLOWED_ROUTES.has(route());
  const main = () => document.getElementById('dashboard-main');
  const arr = value => Array.isArray(value) ? value : [];
  let cachedConfig = null;
  let currentContext = null;
  let activeEmployeeView = 'existing';
  let activeEmployeeMenu = 'employee.manage';
  let selectedEmployeeId = null;
  let renderedListContext = null;
  const editedProfileControls = new WeakMap();
  const listState = { search: '', employment: 'active', account: '', photo: '', sort: 'position' };
  let loadSequence = 0;
  const photoUrls = new Set();
  const displayPhotoRequests = new Map();
  let employeePhotoConversions = Promise.resolve();

  function clearEmployeeContext() {
    ++loadSequence;
    currentContext = null;
    selectedEmployeeId = null;
    renderedListContext = null;
    for (const url of photoUrls) URL.revokeObjectURL(url);
    photoUrls.clear();
    displayPhotoRequests.clear();
  }

  const el = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value !== undefined && value !== null) node.textContent = value;
    if (className) node.className = className;
    return node;
  };

  const button = (label, handler, quiet = false) => {
    const node = el('button', label, `button${quiet ? ' button-quiet' : ''}`);
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  };

  function closeSidebar() {
    document.getElementById('desktop-app-shell')?.classList.remove('sidebar-open');
    document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
  }

  function field(label, control, help) {
    const wrap = document.createElement('label');
    control.setAttribute('aria-label', label);

    if (control.type === 'checkbox') {
      wrap.className = 'app-check-field';
      wrap.append(control, el('span', label));
      if (help) wrap.append(el('small', help, 'field-help'));
    } else {
      wrap.append(el('span', label));
      if (help) wrap.append(el('small', help, 'field-help'));
      wrap.append(control);
    }
    return wrap;
  }

  function input(type = 'text', value = '') {
    const node = document.createElement('input');
    node.type = type;
    node.value = value ?? '';
    return node;
  }

  function select(items, value = '') {
    const node = document.createElement('select');
    arr(items).forEach(item => {
      const option = document.createElement('option');
      option.value = item.id ?? item.value;
      option.textContent = item.name ?? item.label;
      node.append(option);
    });
    if (value) node.value = value;
    return node;
  }


  // Use the same active session as app RPCs. Production login lives in
  // localStorage; isolated preview sessions can live in sessionStorage.
  // Reading sessionStorage alone previously sent 'Bearer undefined' to Storage.
  async function employeeStorageRequest(url, options) {
    const client = app();
    const send = () => {
      const token = client?.getSession?.()?.access_token;
      if (typeof token !== 'string' || !token.trim()) {
        throw new Error('로그인 상태를 확인할 수 없습니다. 다시 로그인한 후 사진을 저장해 주세요.');
      }
      return fetch(url, {
        ...options,
        headers: { ...options.headers, Authorization: 'Bearer ' + token }
      });
    };
    let response = await send();
    if (response.status === 401 && typeof client?.refreshSession === 'function'
      && await client.refreshSession()) response = await send();
    return response;
  }

  function config() {
    cachedConfig ??= fetch('/.netlify/functions/staff-config', { cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error('사진 저장 설정을 불러오지 못했습니다.');
        return response.json();
      })
      .catch(error => { cachedConfig = null; throw error; });
    return cachedConfig;
  }

  const encodedPhotoPath = path => path.split('/').map(encodeURIComponent).join('/');
  const displayPhotoPath = path => path + '.display-v1.jpg';
  const optimizeEmployeePhoto = async file => (await import('./photo-optimizer.mjs')).optimizeEmployeeDisplay(file);

  function storePhoto(cfg, path, file) {
    return employeeStorageRequest(`${cfg.url}/storage/v1/object/employee-private-media/${encodedPhotoPath(path)}`, {
      method: 'POST',
      headers: { apikey: cfg.publishableKey, 'Content-Type': file.type, 'x-upsert': 'false' },
      body: file
    });
  }

  async function uploadEmployeePhoto(employee, photoType, file) {
    if (!file) return null;
    const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[file.type];
    if (!ext) throw new Error('JPG, PNG, WEBP 사진만 올릴 수 있습니다.');
    if (file.size > 8 * 1024 * 1024) throw new Error('사진은 8MB 이하로 올려주세요.');
    const path = `${employee.id}/${photoType}/${crypto.randomUUID()}.${ext}`;
    const display = photoType === 'profile' ? await optimizeEmployeePhoto(file) : null;
    const cfg = await config();
    if (display) await requirePhotoStored(await storePhoto(cfg, displayPhotoPath(path), display));
    await requirePhotoStored(await storePhoto(cfg, path, file));
    return path;
  }

  async function requirePhotoStored(response) {
    if (response.ok) return;
    if (response.status === 401) throw new Error('로그인이 만료됐습니다. 다시 로그인한 후 사진을 저장해 주세요.');
    if (response.status === 403) throw new Error('이 사진을 저장할 권한이 없습니다.');
    const payload = await response.json().catch(() => null);
    if (/Invalid Compact JWS|JWT/i.test(payload?.message || '')) {
      throw new Error('사진 인증을 확인하지 못했습니다. 다시 로그인한 후 시도해 주세요.');
    }
    throw new Error(payload?.message || '사진을 저장하지 못했습니다.');
  }

  function readPhoto(cfg, path) {
    // Apply the same Storage access policy to originals and display copies.
    return employeeStorageRequest(`${cfg.url}/storage/v1/object/authenticated/employee-private-media/${encodedPhotoPath(path)}`, {
      method: 'GET', cache: 'no-store',
      headers: { apikey: cfg.publishableKey }
    });
  }

  async function loadDisplayPhoto(path, isCurrent) {
    const cfg = await config();
    if (!isCurrent()) return null;
    const displayPath = displayPhotoPath(path);
    const response = await readPhoto(cfg, displayPath);
    if (response.ok) return response.blob();
    const missing = response.status === 404 || response.status === 400 &&
      await response.json().then(data => data.error === 'not_found' || /^object not found$/i.test(data.message)).catch(() => false);
    if (!missing || !isCurrent()) return null;

    // Convert pre-existing photos once, serially. Only the resulting JPEG is rendered.
    const conversion = employeePhotoConversions.then(async () => {
      if (!isCurrent()) return null;
      const original = await readPhoto(cfg, path);
      if (!original.ok || !isCurrent()) return null;
      const display = await optimizeEmployeePhoto(await original.blob());
      if (!isCurrent()) return null;
      await storePhoto(cfg, displayPath, display).catch(() => null);
      return display;
    });
    employeePhotoConversions = conversion.catch(() => {});
    return conversion;
  }

  async function setAvatar(image, path, wrap) {
    const sequence = loadSequence;
    const isCurrent = () => sequence === loadSequence && allowedRoute() && main()?.querySelector('.employee-management');
    let request = displayPhotoRequests.get(path);
    if (!request || request.sequence !== sequence) {
      const task = loadDisplayPhoto(path, isCurrent).catch(() => null);
      request = { sequence, task };
      displayPhotoRequests.set(path, request);
      void task.then(() => {
        if (displayPhotoRequests.get(path)?.task === task) displayPhotoRequests.delete(path);
      });
    }
    const file = await request.task;
    if (!file || !isCurrent() || !wrap.isConnected) return;
    const url = URL.createObjectURL(file);
    photoUrls.add(url);
    const release = () => { URL.revokeObjectURL(url); photoUrls.delete(url); };
    image.addEventListener('load', release, { once: true });
    image.addEventListener('error', release, { once: true });
    wrap.replaceChildren(image);
    image.src = url;
  }

  function statusLabel(status) {
    return ({ active: '재직', leave: '휴직', departed: '퇴사' })[status] || status;
  }

  function requestLabel(type) {
    return ({ new_employee: '신규 직원 등록', employee_update: '직원정보 수정', contact_update: '연락처 변경', id_photo_update: '증명사진 변경' })[type] || type;
  }

  function optionName(items, id) {
    return arr(items).find(item => item.id === id)?.name || '';
  }

  // Roles are read for this employee only, through the server's employee scope.
  function roleSummaryPanel(context, employee) {
    const panel = el('div', null, 'employee-role-summary');
    panel.dataset.employeeRoleSummary = '1';
    const status = el('p', '시스템 역할 확인 중…', 'help');
    status.setAttribute('role', 'status'); panel.append(status);
    app().rpc('get_employee_role_context', { p_employee_uuid: employee.id }).then(info => {
      if (!panel.isConnected || !allowedRoute()) return;
      if (!info?.ok) throw new Error('ROLE_CONTEXT_UNAVAILABLE');
      const recommended = arr(info.recommendations).find(item => item.position_id === employee.position_id);
      status.textContent = info.profile_id
        ? `실제 시스템 역할: ${arr(info.role_names).join(' · ') || '없음'}`
        : '연결된 로그인 계정이 없습니다. 직책을 바꿔도 ERP 권한은 생기지 않습니다.';
      if (info.profile_id && recommended && !arr(info.active_role_codes).includes(recommended.role_code)) {
        panel.append(el('p', `직책에 해당하는 ${recommended.role_name} 역할이 없습니다. 직책과 접속 권한을 함께 확인해 주세요.`, 'employee-role-warning'));
      }
      if (info.profile_id && (info.profile_position_id !== employee.position_id || info.profile_department_id !== employee.department_id)) {
        panel.append(el('p', '직원정보와 로그인 계정의 소속·직책이 다릅니다.', 'employee-role-warning'));
      }
      panel.append(el('p', '직책은 인사정보이고, 실제 시스템 역할이 업무 접근 범위를 결정합니다. 겸직 역할은 자동 삭제하지 않습니다.', 'help'));
    }).catch(() => { if (panel.isConnected) status.textContent = '시스템 역할을 확인하지 못했습니다. 기존 직책만으로 접속 권한을 판단하지 마세요.'; });
    return panel;
  }

  function roleEditControls(employee, position, department, employment) {
    const panel = el('div', null, 'employee-role-summary');
    const status = el('p', '실제 시스템 역할을 불러오는 중입니다.', 'help'); status.setAttribute('role', 'status');
    const apply = input('checkbox'); apply.disabled = true;
    const choice = field('추천 역할을 확인하고 소속·직책과 함께 적용', apply); choice.hidden = true;
    const summary = el('p', '', 'help'); panel.append(status, choice, summary);
    let info = null;
    let loading = true;
    let stale = false;
    function update() {
      apply.checked = false;
      if (!info) return;
      const recommended = arr(info.recommendations).find(item => item.position_id === position.value);
      status.textContent = `현재 역할: ${arr(info.role_names).join(' · ') || '없음'}`;
      const departing = employment.value === 'departed';
      const eligible = !stale && !departing && Boolean(info.profile_id && info.can_manage && recommended);
      apply.disabled = !eligible; choice.hidden = !eligible;
      summary.textContent = stale ? '직원정보가 변경되었습니다. 취소한 뒤 직원 목록을 다시 불러와 최신 정보로 수정해 주세요.'
        : departing ? '퇴사 처리 시 추천 역할은 적용되지 않습니다.'
        : !info.profile_id ? '연결 계정이 없어 직원정보만 저장합니다.'
        : !info.can_manage ? '직원정보만 저장합니다. 권한 변경은 운영총괄에게 확인을 요청해 주세요. 요청이 자동 전송되지는 않습니다.'
        : !recommended ? '이 직책은 자동 역할 추천 대상이 아닙니다. 권한 재위임이 필요한 역할은 기존 운영 역할 관리에서 별도로 확인합니다.'
        : `추천: ${recommended.role_name}. 선택하면 로그인 계정의 소속·직책도 함께 맞춥니다. 기존 겸직 역할은 모두 유지하며, 선택하지 않으면 직원정보만 저장합니다.`;
    }
    const ready = app().rpc('get_employee_role_context', { p_employee_uuid: employee.id }).then(result => {
      if (!result?.ok) throw new Error('ROLE_CONTEXT_UNAVAILABLE');
      info = result;
      const keys = ['full_name', 'hired_on', 'department_id', 'position_id', 'employment_status', 'departed_on', 'attendance_required'];
      stale = !info.employee_basic || keys.some(key => (employee[key] ?? null) !== (info.employee_basic[key] ?? null))
        || Boolean(employee.updated_at && employee.updated_at !== info.employee_updated_at);
      update();
    }).catch(() => { status.textContent = '역할 조회 실패: 이번 저장은 직원정보만 변경합니다. 시스템 역할은 변경하지 않습니다.'; }).finally(() => { loading = false; });
    for (const control of [position, department, employment]) control.addEventListener('change', update);
    return { panel, ready, get loading() { return loading; }, get stale() { return stale; }, get info() { return info; }, get apply() { return apply.checked && !choice.hidden && employment.value !== 'departed'; } };
  }

  const payBanks = {
    '011':'농협', '012':'지역농협', '034':'광주', '039':'경남', '004':'국민', '003':'기업', '031':'아이엠',
    '032':'부산','002':'산업','007':'수협','088':'신한','089':'케이뱅크','071':'우체국','037':'전북',
    '023':'SC제일','035':'제주','020':'우리','081':'하나','027':'한국씨티','054':'홍콩','045':'새마을금고',
    '048':'신협','055':'도이치','050':'저축','060':'뱅크오브아메리카','061':'BNP파리바','057':'JP모간',
    '090':'카카오뱅크','092':'토스뱅크','062':'중국공상','064':'산림조합','067':'중국건설','063':'중국', '030':'수협중앙회'
  };

  function canManagePayAccount(context) {
    const access = app()?.getAccessContext?.();
    return !!access?.id && access.account_status === 'active' && context.access_level === 'operations_manager' && !context.registration_only
      && route() === 'operations_manager' && allowedRoute('employee.manage')
      && app().can?.('payroll.manage') === true && !access?.role_simulation?.active
      && window.TaejangMenuAuthority?.allowed('payroll.manage', true) !== false;
  }

  function payFields() {
    const bank = select([{id:'', name:'은행 선택'}, ...Object.entries(payBanks).map(([id,label]) =>
      ({id, name:label+' · '+id}))]);
    const number = input();
    number.inputMode = 'numeric';
    number.autocomplete = 'off';
    number.placeholder = '하이픈 없이 입력';
    number.maxLength = 24;
    const grid = el('div', null, 'employee-form-grid app-compact-fields');
    grid.append(field('급여 은행',bank), field('급여 계좌번호',number));
    function read() {
      const digits = number.value.replace(/[ -]/g,'');
      if (!bank.value || !/^\d{8,16}$/.test(digits) || /^0+$/.test(digits)) return null;
      return {p_bank:bank.value,p_number:digits};
    }
    return {grid,bank,number,read};
  }

  function payAccountPanel(context,employee) {
    if (!canManagePayAccount(context)) return null;
    const owner = app(), actor = owner.getAccessContext?.()?.id;
    const fold = el('details',null,'employee-pay-account');
    const title = el('summary','급여계좌');
    const body = el('div',null,'employee-form');
    const message = el('p', '', 'help');
    message.setAttribute('role','status');
    fold.append(title,body,message);
    let generation = 0, timer;
    const rpc = args => owner.rpc('employee_pay_account',{p_employee_uuid:employee.id,...args});
    const current = id => generation === id && fold.isConnected && fold.open && owner === app()
      && owner.getAccessContext?.()?.id === actor && canManagePayAccount(context);
    function reset() {
      clearTimeout(timer);
      generation++;
      body.replaceChildren();
      message.textContent = '';
    }
    function show(item) {
      reset();
      const id = generation;
      const registered = item.revision > 0;
      const masked = registered ? payBanks[item.bank]+' · •••• '+item.last_four : '미등록';
      const line = el('strong',masked);
      const actions = el('div',null,'quick-links');
      body.append(line,actions);
      if (registered) {
        const reveal = button('전체 번호 보기', async () => {
          if (!current(id)) return;
          const hide = () => {
            clearTimeout(timer);
            line.textContent = masked;
            reveal.textContent = '전체 번호 보기';
            message.textContent = '';
          };
          if (line.textContent !== masked) return hide();
          reveal.disabled = true;
          try {
            const result = await rpc({p_action:'reveal',p_revision:item.revision});
            if (!current(id)) return;
            if (!result?.number) throw Error();
            line.textContent = payBanks[item.bank]+' · '+result.number;
            message.textContent = '조회 이력을 남겼습니다. 30초 뒤 번호를 가립니다.';
            reveal.textContent = '번호 숨기기';
            timer = setTimeout(hide,30000);
          } catch {
            if (current(id)) message.textContent = '조회하지 못했습니다. 급여계좌를 다시 열어 확인하세요.';
          } finally { reveal.disabled = false; }
        },true);
        actions.append(reveal);
      }
      actions.append(button(registered ? '계좌 변경' : '계좌 등록', () => {
        if (!current(id)) return;
        reset();
        const editId = generation;
        const fields = payFields();
        fields.bank.value = item.bank || '';
        const form = el('form',null,'employee-form');
        const save = button('계좌 저장',()=>{});
        save.type = 'submit';
        const cancel = button('취소',()=>show(item),true);
        const buttons = el('div',null,'quick-links');
        buttons.append(save,cancel);
        form.append(fields.grid,buttons);
        body.append(form);
        fields.bank.focus();
        form.addEventListener('submit',async event => {
          event.preventDefault();
          if (!current(editId) || save.disabled) return;
          const data = fields.read();
          if (!data) { message.textContent = '은행과 계좌번호 숫자 8~16자리를 확인하세요.'; return; }
          if (registered && !window.confirm(employee.full_name+' 님의 기존 급여계좌를 변경하시겠습니까?')) return;
          const controls = [save,cancel,fields.bank,fields.number];
          controls.forEach(n=>n.disabled=true);
          try {
            const result = await rpc({p_action:'save',p_revision:item.revision,...data});
            if (!current(editId)) return;
            if (!(result?.revision > item.revision)) throw Error();
            show(result);
            message.textContent = '급여계좌를 저장했습니다.';
          } catch {
            if (!current(editId)) return;
            message.textContent = '저장 여부를 확인해 주세요. 입력은 유지했습니다.';
            controls.forEach(n=>n.disabled=false);
          }
        });
      },true));
    }
    fold.addEventListener('toggle',async () => {
      reset();
      const id = generation;
      if (!current(id)) return;
      message.textContent = '급여계좌 확인 중…';
      try {
        const item = await rpc({p_action:'summary'});
        if (!Number.isInteger(item?.revision)) throw Error();
        if (current(id)) show(item);
      } catch {
        if (current(id)) message.textContent = '급여계좌를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.';
      }
    });
    return fold;
  }

  function makeEmployeeForm(context, employee = null, teamRequest = false) {
    const form = el('form', null, 'employee-form app-compact-container app-authoring');
    const leadDirectEdit = Boolean(employee && context.access_level === 'promotion_lead_global'
      && employee.can_edit_basic && employee.updated_at);
    const name = input('text', employee?.full_name || ''); name.required = true; name.maxLength = 80;
    const hired = input('date', employee?.hired_on || ''); hired.required = true;
    const departments = employee ? arr(context.departments) : arr(context.departments).filter(dept =>
      !/테스트|시험|test/i.test(dept.name || '') && !/(^|_)test(_|$)/i.test(dept.code || ''));
    const assignedDepartment = employee?.department_id ?? (teamRequest ? context.department_id : null);
    const currentDepartment = employee?.department_id && !departments.some(dept => dept.id === employee.department_id)
      ? [{id:employee.department_id,name:employee.department_name || '현재 부서'}] : [];
    const units = arr(employee?.org_units);
    const department = select([{id:'',name:units.length ? '주부서 미지정' : '미배정'}, ...departments, ...currentDepartment], assignedDepartment || '');
    if (!department.value) department.value = '';
    if (units.length) {
      for (const option of department.options) {
        if (option.value === assignedDepartment) continue;
        option.disabled = !option.value || !units.some(unit => unit === option.text || unit === option.text+'팀');
      }
    }
    const worksites = arr(context.worksites);
    const worksite = !employee && worksites.length
      ? select([{id:'',name:'미배정'}, ...worksites], worksites.find(site => site.name === '창원 본사')?.id)
      : null;
    const positionItems = !employee && teamRequest ? arr(context.new_employee_positions) : arr(context.positions);
    const initialPosition = employee ? employee.position_id : positionItems.find(p => p.code === 'general_worker')?.id;
    const position = select(window.TaejangEmployeeViews.orderedPositions(positionItems));
    if (!initialPosition || !positionItems.some(p => p.id === initialPosition)) {
      position.prepend(new Option(employee ? '기존 직책 확인 필요' : '직책 선택', ''));
    }
    position.value = positionItems.some(p => p.id === initialPosition) ? initialPosition : '';
    position.required = true;
    const assistant = input('checkbox');
    assistant.checked = !!employee?.concurrent_work_assistant;
    const canSetAssistant = employee ? context.access_level === 'operations_manager' && typeof employee.concurrent_work_assistant === 'boolean' : !!worksite;
    const assistantField = field('근로지원인 겸임', assistant, '겸임만으로 주직책이 바뀌거나 앱 권한이 추가되지 않습니다.');
    const syncAssistant = () => {
      const primary = positionItems.find(item => item.id === position.value);
      assistantField.hidden = !primary || primary.code === 'work_assistant' || primary.name === '근로지원인';
    };
    position.addEventListener('change', syncAssistant);
    syncAssistant();
    const status = select([
      { id: 'active', name: '재직' }, { id: 'leave', name: '휴직' }, { id: 'departed', name: '퇴사' }
    ], employee?.employment_status || 'active');
    const departed = input('date', employee?.departed_on || '');
    const departureDateHelp = '재직상태를 퇴사로 변경하면 퇴사일을 입력해 주세요.';
    const attendance = input('checkbox'); attendance.checked = employee ? !!employee.attendance_required : true;
    if (teamRequest && !leadDirectEdit) department.disabled = true;
    if (!employee) { status.value = 'active'; status.disabled = true; departed.disabled = true; }
    if (leadDirectEdit) { status.disabled = true; departed.disabled = true; }
    if (!positionItems.length) position.disabled = true;

    const grid = el('div', null, 'employee-form-grid app-compact-fields');
    const departureDateField = field('퇴사일', departed, !status.disabled ? departureDateHelp : null);
    const departureDateHint = departureDateField.querySelector('.field-help');
    if (departureDateHint) {
      departureDateHint.id = 'employee-departure-date-help';
      departed.setAttribute('aria-describedby', departureDateHint.id);
    }
    grid.append(
      field('이름', name),
      field('입사일', hired),
      field('부서', department, units.length ? '조직도 배치 · ' + units.join(' · ') : null),
      field('직책', position, !employee && teamRequest ? '본인 직책보다 낮은 직책만 요청할 수 있습니다.' : null),
      ...(canSetAssistant ? [assistantField] : []),
      ...(worksite ? [field('근무지', worksite)] : []),
      field('재직상태', status),
      departureDateField,
      field('근태 대상', attendance, '체크하면 출퇴근 관리 대상입니다.')
    );
    const actions = el('div', null, 'quick-links');
    const submit = button(employee ? (leadDirectEdit || !teamRequest ? '직원정보 저장' : '수정 요청 보내기') : (teamRequest ? '등록 요청 보내기' : '직원 등록'), () => {});
    submit.type = 'submit';
    if (!positionItems.length) submit.disabled = true;
    actions.append(submit);
    const roleEdit = employee && !teamRequest ? roleEditControls(employee, position, department, status) : null;
    const defaultLabel = submit.textContent;
    const departureHelp = el('p', '', 'employee-protected-note');
    departureHelp.setAttribute('role', 'status');
    const syncDepartureDate = () => {
      departed.required = !status.disabled && status.value === 'departed';
      departureHelp.hidden = !departed.required;
      submit.textContent = !departed.required ? defaultLabel : teamRequest ? '퇴사 요청 보내기' : '퇴사 처리 저장';
      if (!departed.required) return;
      const when = teamRequest ? '운영총괄이 요청을 승인하면' : '퇴사를 저장하면';
      departureHelp.textContent = employee.full_name + ' 님의 ' + (teamRequest ? '퇴사 요청입니다. ' : '퇴사 처리입니다. ')
        + when + ' 연결 계정의 ERP·출근앱 접근과 기존 로그인 세션이 즉시 종료됩니다.';
    };
    status.addEventListener('change', syncDepartureDate);
    syncDepartureDate();
    form.append(grid);
    const pay = !employee && !teamRequest && canManagePayAccount(context) ? payFields() : null;
    const payActor = pay && app().getAccessContext()?.id;
    if (pay) form.append(el('strong','급여계좌 (선택)'), pay.grid,
      el('p','계좌가 없으면 두 칸을 비워 두고 등록 후 직원 상세에서 입력하세요.','help'));
    if (units.length && !department.disabled && !teamRequest) {
      const choices = departments.filter(d => units.some(unit => unit === d.name || unit === d.name + '팀'));
      const panel = el('div',null,'employee-org-choices');
      for (const choice of choices) {
        panel.append(button(choice.name + ' 주부서로 선택', () => {
          department.value = choice.id;
          department.dispatchEvent(new Event('change',{bubbles:true}));
          department.focus();
        },true));
      }
      panel.append(el('p',choices.length
        ? '배치된 부서 중 주부서를 선택해 저장하세요. 부서 이동은 조직도에서 진행하세요.'
        : '조직도와 일치하는 인사 부서가 없습니다. 조직도 배치는 그대로 표시됩니다.', 'help'));
      form.append(panel);
    }
    if (roleEdit) {
      form.append(roleEdit.panel);
      const placementHint = el('p', '조직도를 다시 열면 직원 관리에서 저장한 최신 직책이 표시됩니다. 기존 부서 배치와 겸직은 유지됩니다.', 'help');
      const syncPlacementHint = () => {
        placementHint.hidden = status.value === 'departed' ||
          (department.value === (employee.department_id || '') && position.value === employee.position_id);
      };
      for (const control of [department, position, status]) control.addEventListener('change', syncPlacementHint);
      syncPlacementHint();
      form.append(placementHint);
    }
    const saveProblem = el('p', '', 'message error');
    saveProblem.setAttribute('role', 'alert');
    saveProblem.hidden = true;
    form.append(departureHelp, saveProblem, actions);
    if (!employee && teamRequest && !positionItems.length) {
      return el('p', '현재 권한으로 등록 요청할 수 있는 하위 직책이 없습니다.', 'message error');
    }

    let remote = null;
    let address, remoteEnabled;
    let remoteLoading = false, remoteToggled = false;
    const updateSubmitAvailability = () => {
      submit.disabled = !positionItems.length || Boolean(roleEdit?.loading || roleEdit?.stale || remoteLoading);
    };
    if (employee && context.access_level === 'operations_manager') {
      address = input('text'); address.maxLength = 200; address.autocomplete = 'street-address'; address.disabled = true;
      remoteEnabled = input('checkbox'); remoteEnabled.disabled = true;
      grid.append(field('주소', address, '비우고 저장하면 주소가 삭제됩니다.'),
        field('재택근무자', remoteEnabled, '재택근무 설정을 변경해 저장하면 위치 확인 없이 출퇴근합니다.'));
      const loading = el('p', '주소 정보를 불러오는 중입니다.', 'help'); form.append(loading);
      remoteLoading = true;
      window.TaejangEmployeeRemoteWork.load(employee).then(value => {
        remote = value; address.value = value.address || ''; remoteEnabled.checked = !!value.approved;
        address.disabled = remoteEnabled.disabled = false; loading.remove();
      }).catch(() => { loading.textContent = '주소 정보를 불러오지 못했습니다. 주소를 수정하려면 다시 열어주세요.'; })
        .finally(() => { remoteLoading = false; updateSubmitAvailability(); });
      address.addEventListener('input', () => { if (!address.value.trim()) remoteEnabled.checked = false; });
      remoteEnabled.addEventListener('change', () => { remoteToggled = true; });
    }
    if (roleEdit) roleEdit.ready.then(updateSubmitAvailability);
    updateSubmitAvailability();

    let saved = false;
    let createdId;
    let submitting = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submitting || remoteLoading || roleEdit?.loading || roleEdit?.stale) return;
      submitting = true;
      saveProblem.hidden = true;
      const owner = app();
      const current = () => form.isConnected && app() === owner && allowedRoute();
      let responseProblem = '';
      const controls = [...form.querySelectorAll('input,select,button')];
      const disabled = controls.map(control => control.disabled);
      controls.forEach(control => { control.disabled = true; });
      try {
        if (roleEdit) await roleEdit.ready;
        if (!current()) return;
        if (!saved && departed.required && !departed.value) {
          throw new Error('DEPARTED_ON_REQUIRED');
        }
        const core = {
          full_name: name.value.trim(), hired_on: hired.value, department_id: department.value || null,
          position_id: position.value, employment_status: status.value,
          departed_on: status.value === 'departed' ? departed.value || null : null,
          attendance_required: attendance.checked
        };
        const concurrent = canSetAssistant && !assistantField.hidden && assistant.checked;
        const assistantChanged = employee && canSetAssistant && concurrent !== !!employee.concurrent_work_assistant;
        const assistantArgs = concurrent ? { p_concurrent_work_assistant: true } : {};
        const remoteChanged = remote && (address.value.trim() !== (remote.address || '')
          || remoteEnabled.checked !== Boolean(remote.approved) || (remote.approved && !remote.remote_work && remoteToggled));
        const remoteArgs = (remote || assistantChanged) && {
          p_employee_uuid: employee.id, p_values: assistantChanged ? { ...core, concurrent_work_assistant: concurrent } : core,
          p_revision: remote?.revision || null,
          p_address: address.value.trim(), p_enabled: remoteEnabled.checked, p_update_remote: Boolean(remoteChanged)
        };
        let result;
        if (!saved && roleEdit?.apply) {
          const recommended = arr(roleEdit.info.recommendations).find(item => item.position_id === position.value);
          if (!window.confirm(`직책: ${optionName(context.positions, position.value)}\n부서: ${optionName(context.departments, department.value)}\n추천 역할: ${recommended.role_name}\n기존 겸직 역할은 모두 유지합니다. 함께 저장하시겠습니까?`)) return;
          const roleContext = {
            expected_updated_at: roleEdit.info.employee_updated_at, expected_profile_id: roleEdit.info.profile_id,
            expected_profile_updated_at: roleEdit.info.profile_updated_at, expected_role_codes: roleEdit.info.role_codes
          };
          result = remoteChanged || assistantChanged
            ? await app().rpc('update_employee_basic_with_remote', { ...remoteArgs, p_role_context: roleContext })
            : await app().rpc('update_employee_core_with_role', {
              p_employee_uuid: employee.id,
              ...Object.fromEntries(Object.entries({ ...roleContext, ...core }).map(([key, value]) => ['p_' + key, value])),
              p_reason: '직원 기본정보에서 직책·추천 역할 확인 후 저장', p_apply_recommended_role: true
            });
        } else if (!saved && !employee && !teamRequest) {
          const normalize = text => String(text || '').replace(/\s+/g, '').toLocaleLowerCase('ko-KR');
          const matches = arr(context.employees).filter(person =>
            normalize(person.full_name) === normalize(name.value) && person.hired_on === hired.value);
          if (matches.length && !window.confirm('이름과 입사일이 같은 직원이 있습니다. 기존 사번을 연결하려면 취소하세요. 다른 사람으로 확인한 경우에만 새 사번을 발급할까요?')) return;
          const args = {
            p_full_name: name.value.trim(), p_hired_on: hired.value, p_department_id: department.value || null,
            p_position_id: position.value, p_attendance_required: attendance.checked
          };
          const withPay = pay && (pay.bank.value || pay.number.value.trim());
          if (withPay && (payActor !== owner.getAccessContext?.()?.id || !canManagePayAccount(context) || !pay.read())) {
            responseProblem = '급여 은행과 계좌번호 숫자 8~16자리를 확인하세요.';
            throw Error('PAY_ACCOUNT_INVALID');
          }
          result = withPay
            ? await app().rpc('create_employee_with_pay_account', {
              ...args, ...assistantArgs, p_worksite_id: worksite?.value || null, ...pay.read()
            })
            : worksite
            ? await app().rpc('create_employee_at_worksite', {
              ...args, ...assistantArgs, p_worksite_id: worksite.value || null, p_registration_only: Boolean(context.registration_only)
            })
            : await app().rpc(context.registration_only ? 'create_employee_from_registration' : 'create_employee', args);
        } else if (!saved && !employee && teamRequest) {
          const changes = { full_name: name.value.trim(), hired_on: hired.value, position_id: position.value, attendance_required: attendance.checked };
          result = worksite
            ? await app().rpc('request_employee_at_worksite', { p_requested_changes: changes, ...assistantArgs, p_worksite_id: worksite.value || null })
            : await app().rpc('submit_employee_change_request', {
              p_request_type: 'new_employee', p_employee_uuid: null, p_requested_changes: changes
            });
        } else if (!saved && employee && leadDirectEdit) {
          result = await app().rpc('update_employee_field_audit_basic', {
            p_employee_uuid: employee.id,
            p_expected_updated_at: employee.updated_at,
            p_full_name: name.value.trim(),
            p_hired_on: hired.value,
            p_department_id: department.value || null,
            p_position_id: position.value,
            p_attendance_required: attendance.checked
          });
        } else if (!saved && employee && !teamRequest) {
          result = remoteArgs
            ? await app().rpc('update_employee_basic_with_remote', remoteArgs)
            : await app().rpc('update_employee_core', {
              p_employee_uuid: employee.id,
              ...Object.fromEntries(Object.entries(core).map(([key, value]) => ['p_' + key, value])),
              p_reason: '직원 기본 인사정보 수정'
            });
        } else if (!saved) {
          result = await app().rpc('submit_employee_change_request', {
            p_request_type: 'employee_update', p_employee_uuid: employee.id,
            p_requested_changes: core
          });
        }
        // Never refresh another employee's newly opened editor with this response.
        if (!current()) return;
        if (!saved && result?.ok !== true) {
          const request = teamRequest && !leadDirectEdit;
          const rejected = request ? '요청이 접수되지 않았습니다.' : '직원 정보를 저장하지 못했습니다.';
          responseProblem = result?.ok === false
            ? rejected + ' 입력한 내용은 유지했습니다. 내용을 확인한 후 다시 시도해 주세요.'
            : (request ? '요청 접수' : '저장') + ' 여부를 확인할 수 없습니다. 다시 보내기 전에 최신 정보를 확인해 주세요.';
          throw new Error(result?.code || 'EMPLOYEE_SAVE_UNCONFIRMED');
        }
        if (!saved && !employee && !teamRequest) createdId = result.employee_uuid;
        saved = true;
        if (pay) pay.number.value = '';
        if (context.registration_only) {
          if (await refreshEmployeeManagement(undefined, current)) {
            main()?.querySelector('.employee-management')?.prepend(el('p', '직원을 등록했습니다. 다음 직원을 등록할 수 있습니다.', 'message'));
          }
          return;
        }
        if (!employee) { activeEmployeeView = 'existing'; selectedEmployeeId = null; }
        const refreshed = await refreshEmployeeManagement(undefined, current);
        if (refreshed && createdId) {
          const person = arr(currentContext.employees).find(item => item.id === createdId);
          const intro = main().querySelector('.employee-toolbar');
          if (intro && person) {
            const done = el('section', null, 'dashboard-section employee-created');
            const status = el('strong', person.full_name + ' · ' + person.employee_id + ' 등록 완료');
            status.setAttribute('role', 'status');
            done.append(status, el('p', person.attendance_required
              ? '인사카드에서 근무시간과 근무지를 확인하세요. 입사일부터 미확정 출근부에 반영되며, 이미 확정한 날짜는 재개방 후 확인하세요.'
              : '근태 제외로 등록했습니다. 근태 대상 여부는 인사카드에서 변경할 수 있습니다.', 'help'));
            const actions = el('div', null, 'quick-links');
            actions.append(button(person.attendance_required ? '근무시간 확인' : '인사카드 열기', () => {
              selectedEmployeeId = person.id;
              renderEmployeeManagement(currentContext);
              const work = main().querySelector('.employee-section-work');
              if (work && person.attendance_required) {
                work.open = true;
                work.querySelector('summary')?.focus();
              }
            }));
            appendEmployeeLinks(actions, person);
            done.append(actions);
            intro.after(done);
            actions.querySelector('button').focus();
          } else if (intro) {
            intro.after(el('p','등록은 완료됐지만 현재 목록에서 직원을 확인할 수 없습니다. 다시 등록하지 말고 사번을 확인하세요.','message'));
          }
        }
        if (refreshed && employee && teamRequest && !leadDirectEdit && selectedEmployeeId === employee.id) {
          const records = main()?.querySelector('[data-employee-section="records"]');
          if (records) {
            records.open = true;
            records.querySelector('summary')?.focus();
          }
        }
      } catch (error) {
        if (!current()) return;
        const roleError = /EMPLOYEE_(?:ROLE_CONTEXT|ACCOUNT_CONTEXT|ACCOUNT_LINK)_CHANGED/.test(error?.message || '')
          ? '다른 곳에서 직원 또는 계정 정보가 바뀌었습니다. 입력은 유지했습니다. 변경 내용을 따로 보관한 뒤 취소하고 다시 열어 최신 정보를 확인해 주세요.'
          : /EMPLOYEE_ROLE_UPDATE_FORBIDDEN|POSITION_ROLE_REQUIRES_SEPARATE_REVIEW/.test(error?.message || '')
            ? '이 역할은 여기서 함께 저장할 수 없습니다. 권한 있는 운영총괄이 기존 운영 역할 관리에서 확인해야 합니다.' : null;
        const editError = error?.message === 'DEPARTED_ON_REQUIRED' ? departureDateHelp : roleError;
        const departureError = /EMPLOYEE_DEPARTURE_ACCOUNT_BLOCK_FAILED|MENU_AUTHORITY_PROTECTED_ACCOUNT/.test(error?.message || '')
          ? '연결 계정을 차단할 수 없어 퇴사 처리를 저장하지 못했습니다. 운영총괄에서 계정 권한을 확인해 주세요.' : null;
        const forbidden = error?.status === 403 || /FORBIDDEN|OUT_OF_SCOPE/.test(error?.message || '');
        if (!saved && (responseProblem || forbidden)) {
          saveProblem.textContent = editError || departureError || (forbidden
            ? '처리 권한이 없습니다. 입력한 내용은 유지했습니다. 운영총괄에게 권한을 확인해 주세요.'
            : responseProblem);
          saveProblem.hidden = false;
          actions.scrollIntoView({ block: 'nearest' });
          return;
        }
        window.alert(saved ? '저장은 처리됐으나 최신 정보를 불러오지 못했습니다. 다시 불러오기를 눌러 확인해 주세요.' : editError || departureError || app().friendlyError?.(error) || error.message || '직원정보를 저장하지 못했습니다.');
        controls.forEach((control, index) => { control.disabled = saved ? true : disabled[index]; });
        submit.disabled = false;
        if (saved) submit.textContent = '최신 정보 다시 불러오기';
      } finally {
        submitting = false;
        if (!saved) controls.forEach((control, index) => { control.disabled = disabled[index]; });
      }
    });
    return form;
  }

  function normalizeResidentNumber(value) {
    return String(value || '').replace(/[^0-9]/g, '');
  }

  function residentNumberChecksumValid(value) {
    const digits = normalizeResidentNumber(value);
    if (!/^\d{13}$/.test(digits) || !/[1-4]/.test(digits[6])) return false;
    const century = ['1','2'].includes(digits[6]) ? 1900 : 2000;
    const year = century + Number(digits.slice(0,2));
    const month = Number(digits.slice(2,4));
    const day = Number(digits.slice(4,6));
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return false;
    const weights = [2,3,4,5,6,7,8,9,2,3,4,5];
    const sum = weights.reduce((total, weight, index) => total + Number(digits[index]) * weight, 0);
    return ((11 - (sum % 11)) % 10) === Number(digits[12]);
  }

  function parseResidentBulkPaste(text, employees) {
    const employeeMap = new Map();
    arr(employees).forEach(employee => {
      const name = String(employee.full_name || '').trim();
      if (!employeeMap.has(name)) employeeMap.set(name, []);
      employeeMap.get(name).push(employee);
    });

    const rows = [];
    const errors = [];
    const skipped = [];
    const seen = new Map();

    String(text || '').split(/\r?\n/).forEach((rawLine, index) => {
      const line = rawLine.trim();
      if (!line) return;
      const cells = rawLine.split('\t');
      const name = String(cells[0] || '').trim();
      const rawResident = String(cells[1] || '').trim();
      if (!name || /성명/.test(name) && /주민등록번호/.test(rawResident)) return;
      if (cells.length < 2 || !rawResident) {
        errors.push(`${index + 1}행: 이름과 주민등록번호 2개 열이 필요합니다.`);
        return;
      }

      const resident = normalizeResidentNumber(rawResident);
      if (resident.length < 13 && /^\d{2}[.\/-]\d{2}[.\/-]\d{2}$/.test(rawResident)) {
        skipped.push(`${name}: 생년월일만 있어 주민번호 등록 제외`);
        return;
      }
      if (!residentNumberChecksumValid(resident)) {
        errors.push(`${name}: 주민등록번호 형식 또는 체크섬을 확인해 주세요.`);
        return;
      }

      if (seen.has(name)) {
        if (seen.get(name) === resident) return;
        errors.push(`${name}: 붙여넣기 안에 서로 다른 주민번호가 중복되어 있습니다.`);
        return;
      }
      seen.set(name, resident);

      const matches = employeeMap.get(name) || [];
      if (!matches.length) {
        skipped.push(`${name}: 현재 직원 DB 미등록으로 제외`);
        return;
      }
      if (matches.length > 1) {
        errors.push(`${name}: 동명이인이 있어 개별 등록이 필요합니다.`);
        return;
      }
      if (matches[0].resident_number_registered) {
        skipped.push(`${name}: 이미 암호화 등록됨`);
        return;
      }

      rows.push({ employee_uuid: matches[0].id, resident_number: resident });
    });

    return { rows, errors, skipped };
  }

  function bulkResidentImportPanel(context) {
    if (!context.can_manage_sensitive_identity) return null;
    const section = el('section', null, 'dashboard-section');
    const box = el('div', null, 'employee-sensitive-bulk app-authoring');
    const textarea = document.createElement('textarea');
    textarea.autocomplete = 'off';
    textarea.spellcheck = false;
    textarea.placeholder = '엑셀에서 성명 + 주민등록번호 두 열을 복사해 그대로 붙여넣으세요.\n예: 홍길동<TAB>000000-0000000';
    textarea.setAttribute('aria-label', '주민등록번호 일괄등록 붙여넣기');
    const message = el('p', '', 'message');
    const submit = button('검증 후 일괄 암호화 저장', async () => {
      message.textContent = '';
      const parsed = parseResidentBulkPaste(textarea.value, context.employees);
      if (parsed.errors.length) {
        message.classList.add('error');
        message.textContent = `저장하지 않았습니다.\n${parsed.errors.join('\n')}`;
        parsed.rows.length = 0;
        return;
      }
      if (!parsed.rows.length) {
        message.classList.remove('error');
        message.textContent = parsed.skipped.length ? parsed.skipped.join('\n') : '등록할 새 직원이 없습니다.';
        return;
      }
      const skippedNotice = parsed.skipped.length ? `\n제외 ${parsed.skipped.length}건: ${parsed.skipped.join(' / ')}` : '';
      if (!window.confirm(`${parsed.rows.length}명의 주민등록번호를 Vault에 암호화 저장합니다.${skippedNotice}\n계속할까요?`)) {
        parsed.rows.length = 0;
        return;
      }

      submit.disabled = true;
      try {
        const result = await app().rpc('bulk_set_employee_resident_registration_numbers', { p_rows: parsed.rows });
        textarea.value = '';
        parsed.rows.length = 0;
        message.classList.remove('error');
        message.textContent = `${Number(result.saved_count || 0)}명 암호화 등록이 완료됐습니다.`;
        window.alert(`${Number(result.saved_count || 0)}명 암호화 등록 완료${parsed.skipped.length ? `\n제외 ${parsed.skipped.length}건: ${parsed.skipped.join(' / ')}` : ''}`);
        await refreshEmployeeManagement();
      } catch (error) {
        textarea.value = '';
        parsed.rows.length = 0;
        message.classList.add('error');
        message.textContent = app().friendlyError?.(error) || error.message || '일괄 등록에 실패했습니다. 전체 저장은 취소됐습니다.';
      } finally {
        submit.disabled = false;
      }
    });
    box.append(
      el('h2', '주민등록번호 일괄 암호화 등록'),
      el('p', '엑셀의 성명·주민등록번호 두 열을 복사해 붙여넣습니다. 생년월일-only·DB 미등록·동일 중복행은 제외하고, 체크섬 오류·동명이인·번호 충돌이 있으면 전체 저장을 취소합니다. 원문은 저장 후 화면에 남기지 않습니다.', 'help'),
      textarea,
      submit,
      message
    );
    section.append(box);
    return section;
  }

  function nationalPensionAgeLabel(status) {
    return ({
      identity_missing: '주민번호 미등록',
      under18_opt_out_confirmed: '18세 미만 · 제외신청 확인',
      under18_opt_out_available: '18세 미만 · 제외신청 가능',
      compulsory_age_range: '의무가입 연령대',
      voluntary_continuation_confirmed: '60세 이상 · 임의계속가입 확인',
      non_compulsory_60_plus: '60세 이상 · 의무가입 비대상'
    })[status] || status || '확인 필요';
  }

  function employmentInsuranceAgeLabel(status) {
    return ({
      identity_missing: '주민번호 미등록',
      standard_age_range: '일반 연령대',
      continuous_before_65_confirmed: '65세 전 피보험 연속 확인',
      employed_after_65_excluded: '65세 이후 신규고용 · 적용 제외 확인',
      continuity_review_required: '65세 이후 · 연속가입 확인 필요'
    })[status] || status || '확인 필요';
  }

  // Separate capability: single-employee RRN registration/view, never payroll.
  // Full number exists only in a short-lived DOM text node after explicit reveal.
  function residentNumberPanel(context, employee) {
    if (!context.can_manage_resident_number
      || employee.can_manage_resident_number_for_employee !== true
      || (employee.protected && context.access_level !== 'operations_manager')) return null;
    const wrap = el('section', null, 'employee-resident-number-controls');
    const registered = Boolean(employee.resident_number_registered);
    const message = el('p', '', 'help'); message.setAttribute('role','status');
    wrap.append(el('p', registered ? '주민번호 암호화 등록됨' : '주민번호 미등록', 'help'));
    if (context.access_level !== 'operations_manager') {
      const form = el('form', null, 'employee-resident-register-form app-authoring');
      const number = input('password');
      number.maxLength = 14;
      number.autocomplete = 'off';
      number.inputMode = 'numeric';
      number.placeholder = '000000-0000000';
      number.setAttribute('aria-label', '직원 주민등록번호 등록');
      const submit = button(registered ? '주민번호 정정 저장' : '주민번호 등록', () => {});
      submit.type = 'submit';
      form.append(field('주민등록번호', number, '개별 지원사업 및 고용 행정 확인용입니다. 번호는 Vault에 암호화 저장됩니다.'), submit);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!number.value.trim()) return;
        if (registered && !window.confirm('기존 주민번호를 새 번호로 교체하시겠습니까?')) return;
        submit.disabled = true;
        const value = number.value.trim();
        number.value = '';
        try {
          const result = await app().rpc('set_employee_resident_registration_number', {
            p_employee_uuid:employee.id, p_resident_number:value
          });
          if (!result?.ok) throw new Error(result?.code || '저장 오류');
          await refreshEmployeeManagement();
        } catch(error) {
          message.textContent = app().friendlyError?.(error) || error.message || '주민번호를 저장하지 못했습니다.';
          message.classList.add('error');
          submit.disabled = false;
        }
      });
      wrap.append(form);
    }

    const purpose = select([
      {id:'support_program',name:'지원사업 서류 확인'},
      {id:'employee_administration',name:'입사·인사정보 대조'}
    ],'support_program');
    const reveal = button('주민번호 조회', async () => {
      if (!window.confirm('업무상 필요한 직원 한 명의 주민번호만 일시적으로 표시합니다. 조회 이력이 기록됩니다. 계속하시겠습니까?')) return;
      reveal.disabled = true;
      const fold = wrap.closest('.employee-profile-fold');
      let cancelled = false, shown, hideButton, timer;
      const hide = () => {
        if (cancelled) return;
        cancelled = true;
        clearTimeout(timer);
        fold?.removeEventListener('toggle', onFold);
        if (shown) { shown.textContent = ''; shown.remove(); }
        hideButton?.remove();
        message.textContent = '';
        reveal.disabled = false;
      };
      const onFold = () => { if (!fold.open) hide(); };
      fold?.addEventListener('toggle', onFold);
      try {
        const result = await app().rpc('get_employee_resident_registration_number', {
          p_employee_uuid:employee.id, p_purpose:purpose.value
        });
        if (cancelled || !wrap.isConnected || (fold && !fold.open)) { hide(); return; }
        if (!result?.ok) throw new Error(result?.code || '저장된 주민번호를 찾지 못했습니다.');
        const digits = String(result.resident_number || '');
        if (!/^[0-9]{13}$/.test(digits)) throw new Error('주민번호 형식이 올바르지 않습니다.');
        shown = el('output', digits.slice(0,6)+'-'+digits.slice(6), 'employee-resident-reveal');
        shown.setAttribute('aria-label','열람한 직원 주민등록번호');
        hideButton = button('번호 숨기기',hide,true);
        wrap.append(shown,hideButton);
        timer = window.setTimeout(hide,30000);
        message.textContent='30초 후 자동으로 숨겨집니다.';
      } catch(error) {
        if (cancelled) return;
        hide();
        message.textContent=app().friendlyError?.(error) || error.message || '주민번호를 확인하지 못했습니다.';
        message.classList.add('error');
      }
    }, true);
    const row = el('div',null,'quick-links app-authoring-inline');
    row.append(field('조회 사유',purpose),reveal);
    wrap.append(row,message);
    return wrap;
  }

  function sensitiveIdentityPanel(context, employee) {
    if (!context.can_manage_sensitive_identity) return null;
    const form = el('form', null, 'employee-form app-authoring');
    form.dataset.sensitiveIdentityForm = '1';

    const registered = !!employee.resident_number_registered;
    const intro = el('p',
      registered
        ? '주민등록번호는 암호화 보관 중이며 원문은 화면에 다시 표시하지 않습니다.'
        : '주민등록번호 원문은 저장 후 화면에 다시 표시되지 않고 암호화 보관됩니다.',
      'help'
    );

    const rrn = input('password');
    rrn.placeholder = '000000-0000000';
    rrn.inputMode = 'numeric';
    rrn.autocomplete = 'off';
    rrn.maxLength = 14;
    rrn.setAttribute('aria-label', '주민등록번호');

    const saveRrn = button(registered ? '주민번호 변경 저장' : '주민번호 암호화 저장', () => {});
    saveRrn.type = 'submit';

    const under18 = input('checkbox');
    under18.checked = !!employee.national_pension_under18_opt_out_confirmed;
    const npsOver60 = select([
      { id: 'none', name: '별도 예외 없음' },
      { id: 'voluntary_continuation_confirmed', name: '60세 이후 임의계속가입 확인' }
    ], employee.national_pension_over60_exception || 'none');
    const employmentOver65 = select([
      { id: 'unknown', name: '65세 이후 연속가입 여부 미확인' },
      { id: 'continuous_before_65_confirmed', name: '65세 전 피보험자격 연속 확인' },
      { id: 'employed_after_65_excluded', name: '65세 이후 신규고용 · 적용 제외 확인' }
    ], employee.employment_insurance_over65_status || 'unknown');

    const flagSave = button('연령 예외사항 저장', async () => {
      flagSave.disabled = true;
      try {
        await app().rpc('set_employee_age_insurance_flags', {
          p_employee_uuid: employee.id,
          p_national_pension_under18_opt_out_confirmed: under18.checked,
          p_national_pension_over60_exception: npsOver60.value,
          p_employment_insurance_over65_status: employmentOver65.value
        });
        await refreshEmployeeManagement();
      } catch (error) {
        window.alert(app().friendlyError?.(error) || error.message || '연령 예외사항을 저장하지 못했습니다.');
        flagSave.disabled = false;
      }
    }, true);
    if (!registered) flagSave.disabled = true;

    const grid = el('div', null, 'employee-form-grid app-form-grid');
    grid.append(
      field('주민등록번호', rrn, '공식 4대보험 행정과 연령 판정에만 사용합니다. 원문은 Vault에 암호화됩니다.'),
      field('국민연금 18세 미만', under18, '본인 제외 신청이 확인된 경우에만 체크합니다.'),
      field('국민연금 60세 이후', npsOver60, '임의계속가입이 공식 확인된 경우에만 예외로 등록합니다.'),
      field('고용보험 65세 이후', employmentOver65, '65세 이후 신규고용 여부와 65세 전 피보험 연속 여부를 확인해 등록합니다.')
    );

    const actions = el('div', null, 'quick-links');
    actions.append(saveRrn, flagSave);
    form.append(intro, grid, actions);

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!rrn.value.trim()) {
        window.alert('주민등록번호를 입력해 주세요.');
        return;
      }
      saveRrn.disabled = true;
      try {
        await app().rpc('set_employee_resident_registration_number', {
          p_employee_uuid: employee.id,
          p_resident_number: rrn.value.trim()
        });
        rrn.value = '';
        await refreshEmployeeManagement();
      } catch (error) {
        rrn.value = '';
        window.alert(app().friendlyError?.(error) || error.message || '주민등록번호를 저장하지 못했습니다.');
        saveRrn.disabled = false;
      }
    });

    return form;
  }

  function seoulCurrentMonth() {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(new Date());
    const year = parts.find(part => part.type === 'year')?.value;
    const month = parts.find(part => part.type === 'month')?.value;
    return year && month ? `${year}-${month}` : '';
  }

  function insuranceToggleSelect() {
    return select([
      { id: '', name: '선택 필요' },
      { id: 'on', name: 'ON · 공제함' },
      { id: 'off', name: 'OFF · 공제 안 함' }
    ]);
  }

  function setInsuranceToggle(control, value) {
    control.value = value === true ? 'on' : value === false ? 'off' : '';
  }

  function insuranceRateLabel(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '요율 확인 필요';
    return `${(number * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}%`;
  }

  function insuranceDeductionPanel(employee) {
    const form = el('form', null, 'employee-form app-authoring');
    form.dataset.insuranceDeductionForm = '1';

    const month = input('month', seoulCurrentMonth());
    const pension = insuranceToggleSelect();
    const health = insuranceToggleSelect();
    const employment = insuranceToggleSelect();
    const note = input('text');
    note.maxLength = 500;
    note.placeholder = '예: 노무사 확인';

    const rateSummary = el('p', '요율 불러오는 중', 'help');
    const ageWarning = el('p', '', 'help');
    const message = el('p', '', 'help');

    const controls = [pension, health, employment, note];
    const setBusy = busy => {
      controls.forEach(control => { control.disabled = busy; });
      month.disabled = busy;
    };

    const loadSettings = async () => {
      if (!month.value) return;
      setBusy(true);
      message.textContent = '현재 설정을 불러오는 중입니다.';
      try {
        const settings = await app().rpc('get_employee_insurance_deduction_settings', {
          p_employee_uuid: employee.id,
          p_payroll_month: `${month.value}-01`
        });
        setInsuranceToggle(pension, settings?.national_pension_on);
        setInsuranceToggle(health, settings?.health_insurance_on);
        setInsuranceToggle(employment, settings?.employment_insurance_on);
        note.value = settings?.note || '';

        const rates = settings?.rates || {};
        rateSummary.textContent = [
          `국민연금 ${insuranceRateLabel(rates.national_pension)}`,
          `건강보험 ${insuranceRateLabel(rates.health_insurance)}`,
          '장기요양 건강보험 연동',
          `고용보험 ${insuranceRateLabel(rates.employment_insurance)}`,
          '산재보험 근로자 공제 없음'
        ].join(' · ');

        const warnings = [];
        if (settings?.national_pension_age_warning) warnings.push('국민연금 연령 기준 확인');
        if (settings?.employment_insurance_age_warning) warnings.push('고용보험 65세 이상 확인');
        ageWarning.textContent = warnings.length
          ? `${warnings.join(' · ')} — 노무사 안내에 따라 아래 ON/OFF만 선택하면 됩니다.`
          : '연령 자동경고가 있어도 최종 급여 공제 여부는 노무사 안내에 따라 ON/OFF로 저장합니다.';

        message.textContent = settings?.profile_status === 'missing'
          ? '기존 보험설정이 없습니다. 세 항목을 선택해 새로 저장하세요.'
          : '현재 적용값을 표시했습니다.';
      } catch (error) {
        message.textContent = app().friendlyError?.(error) || error.message || '보험 공제 설정을 불러오지 못했습니다.';
      } finally {
        setBusy(false);
      }
    };

    const save = button('보험 공제 설정 저장', async () => {
      if (!month.value || !pension.value || !health.value || !employment.value) {
        window.alert('적용월과 국민연금·건강보험·고용보험 ON/OFF를 모두 선택해 주세요.');
        return;
      }
      save.disabled = true;
      setBusy(true);
      try {
        await app().rpc('set_employee_insurance_deduction_settings', {
          p_employee_uuid: employee.id,
          p_payroll_month: `${month.value}-01`,
          p_national_pension_on: pension.value === 'on',
          p_health_insurance_on: health.value === 'on',
          p_employment_insurance_on: employment.value === 'on',
          p_note: note.value.trim() || null
        });
        window.alert(`${month.value}부터 보험 공제 ON/OFF를 저장했습니다. 다음 급여 계산부터 바로 반영됩니다.`);
        await loadSettings();
      } catch (error) {
        window.alert(app().friendlyError?.(error) || error.message || '보험 공제 설정을 저장하지 못했습니다.');
      } finally {
        setBusy(false);
        save.disabled = false;
      }
    });

    month.addEventListener('change', loadSettings);

    const grid = el('div', null, 'employee-form-grid app-form-grid');
    grid.append(
      field('적용 시작월', month, '이 월부터 이후 급여에 적용됩니다. 다음 변경월 전까지 유지됩니다.'),
      field('국민연금', pension, '노무사 안내대로 공제함/공제 안 함만 선택합니다.'),
      field('건강보험', health, 'OFF면 장기요양보험도 자동으로 0원 처리됩니다.'),
      field('고용보험', employment, '노무사 안내대로 공제함/공제 안 함만 선택합니다.'),
      field('메모', note, '선택사항입니다. 예: 노무사 확인')
    );

    const actions = el('div', null, 'quick-links');
    actions.append(save);
    form.append(
      el('h3', '4대보험 급여공제 ON/OFF'),
      el('p', '법적 자격을 운영팀장이 판단하는 화면이 아닙니다. 노무사가 알려준 적용 여부를 그대로 입력합니다.', 'help'),
      rateSummary,
      ageWarning,
      grid,
      el('p', '산재보험은 회사 부담 항목이라 근로자 급여에서 공제하지 않습니다.', 'help'),
      actions,
      message
    );
    loadSettings();
    return form;
  }

  function photoPicker(employee, photoType, context) {
    const wrap = el('div', null, 'employee-photo-actions');
    const file = input('file'); file.accept = 'image/jpeg,image/png,image/webp';
    const label = photoType === 'profile' ? '업무용 사진 변경' : '증명사진 변경';
    const action = button(label, () => file.click(), true);
    const message = el('p', '', 'help'); message.setAttribute('role', 'status');
    wrap.append(action, file, message);
    file.addEventListener('change', async () => {
      const selected = file.files?.[0]; if (!selected) return;
      wrap.querySelector('[data-photo-retry]')?.remove();
      action.disabled = true; action.textContent = '사진 저장 중'; message.textContent = '';
      message.classList.remove('error');
      let registered = false;
      let path = null;
      const direct = photoType === 'profile' || context.access_level === 'operations_manager';
      const verifyStoredPhoto = latest => {
        const stored = arr(latest.employees).find(item => item.id === employee.id);
        const confirmed = direct ? stored?.[photoType === 'profile' ? 'profile_photo_path' : 'id_photo_path'] === path
          : arr(latest.change_requests).some(request => request.employee_uuid === employee.id && request.request_type === 'id_photo_update' && request.status === 'pending' && request.requested_changes?.id_photo_path === path);
        if (!confirmed) throw new Error('사진 저장 결과를 재조회에서 확인하지 못했습니다.');
      };
      const showSuccess = () => {
        const notice = el('p', direct ? '사진 등록 완료 · 저장 결과를 다시 확인했습니다.' : '증명사진 변경 요청 완료 · 승인 후 반영됩니다.', 'message');
        notice.setAttribute('role', 'status'); main().querySelector('.employee-management')?.prepend(notice);
      };
      try {
        path = await uploadEmployeePhoto(employee, photoType, selected);
        if (photoType === 'profile' || context.access_level === 'operations_manager') {
          await app().rpc('set_employee_photo', { p_employee_uuid: employee.id, p_photo_type: photoType, p_storage_path: path });
        } else {
          await app().rpc('submit_employee_change_request', { p_request_type: 'id_photo_update', p_employee_uuid: employee.id, p_requested_changes: { id_photo_path: path } });
        }
        registered = true;
        if (await refreshEmployeeManagement(verifyStoredPhoto)) showSuccess();
      } catch (error) {
        message.textContent = registered ? '저장 요청은 처리됐으나 등록 결과를 확인하지 못했습니다. 최신 정보를 다시 불러와 확인해 주세요.' : error.message || '사진을 저장하지 못했습니다.';
        message.classList.add('error');
        action.disabled = false; action.textContent = label;
        if (registered) {
          action.disabled = true;
          const retry = button('최신 정보 다시 불러오기', async () => {
            retry.disabled = true;
            try { if (await refreshEmployeeManagement(verifyStoredPhoto)) showSuccess(); }
            catch { retry.disabled = false; message.textContent = '등록 결과를 아직 확인하지 못했습니다. 다시 불러와 확인해 주세요.'; }
          }, true); wrap.append(retry);
        } else {
          const retry = button('사진 저장 재시도', () => file.dispatchEvent(new Event('change')), true);
          retry.dataset.photoRetry = '1'; wrap.append(retry);
        }
      }
    });
    return wrap;
  }

  function requestSummary(context, request) {
    const changes = request.requested_changes || {};
    const bits = [];
    if (request.proposed_phone) bits.push(`연락처: ${request.proposed_phone}`);
    if (changes.full_name) bits.push(`이름: ${changes.full_name}`);
    if (changes.hired_on) bits.push(`입사일: ${changes.hired_on}`);
    if (changes.department_id) bits.push(`부서: ${optionName(context.departments, changes.department_id) || changes.department_id}`);
    if (changes.concurrent_work_assistant) bits.push('근로지원인 겸임');
    if (changes.worksite_id) bits.push(`근무지: ${optionName(context.worksites, changes.worksite_id) || '지정됨'}`);
    if (changes.position_id) bits.push(`직책: ${optionName(context.positions, changes.position_id) || changes.position_id}`);
    if (changes.employment_status) bits.push(`재직: ${statusLabel(changes.employment_status)}`);
    if (changes.attendance_required !== undefined) bits.push(`근태대상: ${changes.attendance_required ? '예' : '아니오'}`);
    if (changes.id_photo_path) bits.push('증명사진 변경 포함');
    return bits.join(' · ') || '변경내용 확인';
  }

  function reviewRequestCard(context, request) {
    const card = el('article', null, 'dashboard-card');
    const status = el('span', '승인 대기', 'status-label');
    status.setAttribute('role', 'status');
    card.append(status, el('h3', requestLabel(request.request_type)), el('p', requestSummary(context, request)));
    const actions = el('div', null, 'quick-links');
    const act = async action => {
      const owner = app();
      const current = () => card.isConnected && app() === owner && allowedRoute();
      if (!current() || actions.hasAttribute('aria-busy')) return;
      let comment = '';
      if (action !== 'approve') comment = window.prompt(action === 'changes_requested' ? '보완할 내용을 적어주세요.' : '반려 이유를 적어주세요.', '') || '';
      if (action !== 'approve' && !comment.trim()) return;
      const label = { approve: '승인', changes_requested: '보완 요청', reject: '반려' }[action];
      const controls = actions.querySelectorAll('button:enabled');
      actions.setAttribute('aria-busy', 'true');
      controls.forEach(control => { control.disabled = true; });
      status.textContent = label + ' 중…';
      try {
        const result = await owner.rpc(
          request.kind === 'employee_contact' ? 'review_employee_contact_change_request' : 'review_employee_change_request',
          { p_request_id: request.id, p_action: action, p_comment: comment.trim() || null }
        );
        if (result?.ok !== true) throw new Error('EMPLOYEE_REVIEW_UNCONFIRMED');
      } catch (error) {
        if (current()) {
          status.textContent = '승인 대기';
          controls.forEach(control => { control.disabled = false; });
          window.alert(owner.friendlyError?.(error) || '처리 결과를 확인하지 못했습니다. 요청 상태를 확인해 주세요.');
        }
        return;
      } finally {
        actions.removeAttribute('aria-busy');
      }
      if (!current()) return;
      // A confirmed decision must never be resubmitted to retry a failed list read.
      status.textContent = label + ' 완료';
      actions.replaceChildren();
      try {
        if (await refreshEmployeeManagement(undefined, current)) return;
      } catch {
        if (current()) status.textContent = label + ' 완료 · 목록 조회 실패';
      }
      if (current()) actions.append(button('목록 다시 조회', () => openEmployeeManagement(), true));
    };
    actions.append(button('승인', () => act('approve')), button('보완 요청', () => act('changes_requested'), true), button('반려', () => act('reject'), true));
    card.append(actions); return card;
  }


  function passwordResetPanel(employee) {
    const wrap=el('div',null,'employee-reset-panel');
    const feedback=el('p','초기화 가능 여부 확인 중…','help');feedback.setAttribute('role','status');wrap.append(feedback);
    if(!app()?.can?.('employee.password_reset')) {feedback.textContent='초기화 권한이 없습니다.';return wrap;}
    (async()=>{
      try {
        const opt=await app().rpc('employee_password_reset_option',{p_employee_uuid:employee.id});
        if(!wrap.isConnected)return;
        if(!opt?.ok){feedback.textContent='보호 계정 또는 연결 확인이 필요한 직원은 초기화할 수 없습니다.';return;}
        let reauthForm=null;
        const showReauthentication=()=>{
          if(reauthForm || !wrap.isConnected)return;
          const form=el('form',null,'app-authoring');reauthForm=form;
          form.append(el('p','직원 화면을 나가지 않고 현재 로그인 계정을 확인합니다.'));
          const label=el('label','내 로그인 비밀번호');
          const password=document.createElement('input');password.type='password';
          password.autocomplete='current-password';password.required=true;
          label.append(password);form.append(label);
          const verify=el('button','본인 확인 후 계속','button');verify.type='submit';
          const cancel=button('취소',()=>{password.value='';form.remove();reauthForm=null;open.disabled=false;},true);
          const status=el('p','','help');status.setAttribute('role','status');
          form.append(verify,cancel,status);wrap.append(form);open.disabled=true;
          form.addEventListener('submit',async event=>{
            event.preventDefault();if(verify.disabled)return;
            verify.disabled=true;cancel.disabled=true;
            let value=password.value;password.value='';
            try {
              if(typeof app()?.reauthenticate!=='function')throw Error('본인 확인 기능을 불러오지 못했습니다. 화면을 새로고침해주세요.');
              await app().reauthenticate(value);value='';
              if(!form.isConnected || window.TaejangMenuAuthority?.allowed('employee.manage',true)===false)return;
              form.remove();reauthForm=null;open.disabled=false;
              feedback.textContent='본인 확인을 마쳤습니다. 대상 직원을 확인하고 초기화를 진행하세요.';
              open.click();
            }catch(error){status.textContent=error.message||'본인 확인을 완료하지 못했습니다.';}
            finally{value='';verify.disabled=false;cancel.disabled=false;}
          });password.focus();
        };
        const open=button('비밀번호 초기화',()=>{
          if(open.disabled)return;
          const dialog=el('dialog',null,'employee-reset-confirm');
          dialog.setAttribute('aria-label','비밀번호 초기화 확인');
          dialog.append(el('h3',employee.full_name+' 직원의 비밀번호를 초기화하시겠습니까?'),
            el('p','기존 비밀번호는 사용할 수 없게 됩니다.'),
            el('p','직원 본인의 요청을 확인했다면 계속 진행하세요.'));
          const cancel=button('취소',()=>dialog.close(),true);
          const confirm=button('초기화',async()=>{
            if(open.disabled)return;
            open.disabled=true;dialog.close();feedback.textContent='초기화 중…';
            let sent=false;
            try {
              const cfg=await config(),base=new URL(cfg.url);
              const local=/^(localhost|127\.0\.0\.1)$/.test(base.hostname);
              if(location.origin!=='https://taejang.co.kr'&&!local)throw Error('Preview에서는 운영 계정을 초기화할 수 없습니다.');
              if(!local&&(base.protocol!=='https:'||!base.hostname.endsWith('.supabase.co')))throw Error('서버 설정을 확인하세요.');
              const client=app(),session=client?.getSession?.();
              let token=session?.access_token;
              if(!token)throw Error('다시 로그인하세요.');
              const send=credential=>fetch(base.origin+'/functions/v1/employee-password-reset',{
                method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(30000),
                headers:{apikey:cfg.publishableKey,Authorization:'Bearer '+credential,'Content-Type':'application/json'},
                body:JSON.stringify({employee_uuid:employee.id,request_confirmed:true})
              });
              sent=true;
              let response=await send(token),result=await response.json();
              // LOGIN_REQUIRED is returned before reservation or Admin mutation.
              // Renew an expired session once; never replay an uncertain reset.
              if(response.status===401&&result.code==='LOGIN_REQUIRED'
                &&client.getSession?.()?.access_token===token&&typeof client.refreshSession==='function'){
                sent=false;
                if(await client.refreshSession()){
                  const fresh=client.getSession?.();
                  if(fresh?.access_token&&(!session.user?.id||fresh.user?.id===session.user.id)){
                    token=fresh.access_token;sent=true;
                    response=await send(token);result=await response.json();
                  }
                }
              }
              if(!response.ok||!result.ok) {
                const messages={RESET_NOT_READY:'운영 초기화 기능과 본인 변경 경로 준비 후 사용할 수 있습니다.',
                  SELF_CHANGE_NOT_READY:'직원 본인 비밀번호 변경 경로가 아직 준비되지 않았습니다.',
                  REAUTH_REQUIRED:'본인 확인 시간이 지났습니다. 이 화면에서 내 로그인 비밀번호를 확인하면 계속할 수 있습니다.',
                  LOGIN_REQUIRED:'다시 로그인한 뒤 진행하세요.',
                  RATE_LIMITED:'요청이 많습니다. 잠시 후 다시 시도하세요.',
                  POLICY_REJECTED:'서버 비밀번호 보안정책에서 거부했습니다. 운영총괄에게 문의하세요.',
                  RESULT_UNKNOWN:'처리 결과 확인이 필요합니다. 다시 실행하지 말고 운영총괄에게 문의하세요.',
                  REQUEST_PENDING:'이전 요청 결과 확인이 필요합니다. 중복 실행하지 마세요.'};
                // Only explicit non-mutation responses allow another attempt.
                if(['RESET_NOT_READY','SELF_CHANGE_NOT_READY','REAUTH_REQUIRED','LOGIN_REQUIRED','RATE_LIMITED',
                  'POLICY_REJECTED','INVALID_INPUT','FORBIDDEN','PROTECTED_ACCOUNT','TARGET_CHANGED',
                  'AUTH_UNAVAILABLE','RESERVATION_FAILED','ORIGIN_FORBIDDEN'].includes(result.code))sent=false;
                const failure=Error(messages[result.code]||'초기화가 차단되었습니다. 계정 연결·권한·상태를 다시 확인하세요.');
                failure.code=result.code;throw failure;
              }
              if(!/^\d{16}$/.test(result.temporary_password))throw Error('처리 결과 확인이 필요합니다. 재실행하지 마세요.');
              feedback.textContent='초기화 완료';
              const resultPanel=el('div');
              const secret=el('output',result.temporary_password);secret.setAttribute('aria-label','일회 표시 임시 비밀번호');
              result.temporary_password='';
              const copy=button('비밀번호 복사',async()=>{
                if(!secret.textContent)return;
                try {await navigator.clipboard.writeText(secret.textContent);copy.textContent='복사 완료';}
                catch {feedback.textContent='복사하지 못했습니다. 표시된 비밀번호를 직원에게 직접 전달하세요.';}
              },true);
              let timer;
              const clear=()=>{
                secret.textContent='';copy.disabled=true;clearTimeout(timer);
                window.removeEventListener('pagehide',clear);document.removeEventListener('visibilitychange',onVisibility);
                resultPanel.replaceChildren(el('p','임시 비밀번호를 숨겼습니다. 직원 본인 변경 페이지에서 새 비밀번호로 변경하도록 안내하세요.'));
              };
              const onVisibility=()=>{if(document.hidden)clear();};
              const hide=button('전달 완료 · 비밀번호 지우기',clear,true);
              resultPanel.append(secret,copy,el('p','한 번만 표시되며 60초 후 숨겨집니다. 직원에게 직접 전달하세요.'),
                el('p','본인 변경: https://taejang.co.kr/staff/change-password.html'),hide);
              if(wrap.isConnected)wrap.append(resultPanel);else clear();
              timer=setTimeout(clear,60000);window.addEventListener('pagehide',clear);
              document.addEventListener('visibilitychange',onVisibility);
            } catch(error) {
              feedback.textContent=sent?'처리 결과를 확인하지 못했습니다. 다시 실행하지 말고 운영총괄에게 문의하세요.':error.message;
              open.disabled=sent;
              if(!sent&&error.code==='REAUTH_REQUIRED')showReauthentication();
            }
          });
          const actions=el('div',null,'quick-links');actions.append(cancel,confirm);dialog.append(actions);
          dialog.addEventListener('close',()=>{dialog.remove();open.focus();},{once:true});
          wrap.append(dialog);dialog.showModal();cancel.focus();
        },true);
        feedback.textContent='';
        wrap.append(open);
      } catch {feedback.textContent='초기화 서비스가 준비되지 않았습니다.';}
    })();
    return wrap;
  }

  function disabilityPanel(context, employee) {
    const canView = () => (route() === 'operations_manager' && context.access_level === 'operations_manager')
      || (route() === 'promotion_lead' && ['promotion_lead_global', 'operations_manager'].includes(context.access_level)
        && context.can_manage_resident_number && employee.can_manage_resident_number_for_employee === true
        && !employee.protected);
    if (!canView()) return null;
    const details = el('details', null, 'employee-profile-section employee-profile-fold employee-disability-section');
    const body = el('div', null, 'employee-profile-fold-body');
    details.append(el('summary', '장애정보 등록·수정'), body);
    let generation = 0;
    details.addEventListener('toggle', async () => {
      const request = ++generation;
      body.replaceChildren();
      if (!details.open) return;
      const visible = () => details.open && details.isConnected && request === generation
        && canView() && allowedRoute('employee.manage');
      const feedback = el('p', '장애정보를 불러오는 중입니다.', 'help');
      feedback.setAttribute('role', 'status');
      body.append(feedback);
      let info;
      try {
        info = await app().rpc('get_employee_disability_info', {p_employee_uuid: employee.id});
      } catch {
        if (visible()) feedback.textContent = '장애정보를 조회할 수 없습니다. 권한을 확인하고 다시 열어 주세요.';
        return;
      }
      if (!visible()) return;
      const form = el('form', null, 'employee-form employee-disability-form app-authoring');
      const status = el('fieldset', null, 'employee-disability-choice');
      status.append(el('legend', '장애 여부'));
      const statusLabel = value => value === true ? '장애인' : '비장애인';
      const radios = [true,false].map(value => {
        const option = el('input');
        option.type = 'radio';
        option.name = 'employee-disability-status';
        option.value = String(value);
        option.required = true;
        option.checked = info.is_disabled === value;
        const label = el('label');
        label.append(option, el('span', statusLabel(value)));
        status.append(label);
        return option;
      });
      feedback.textContent = info.is_disabled === true ? '등록된 장애정보입니다.'
        : info.is_disabled === false ? '비장애인으로 등록되어 있습니다.' : '장애 여부가 미등록 상태입니다.';
      const degree = select([{id:'',name:'장애 정도 선택'}, {id:'severe',name:'중증'}, {id:'mild',name:'경증'}], info.degree);
      const type = select([{id:'',name:'장애 유형 선택'}, ...info.types.map(name => ({id:name,name}))], info.disability_type);
      const save = button('장애정보 저장', () => {});
      save.type = 'submit';
      const fields = el('div', null, 'employee-form-grid');
      fields.append(field('장애 정도', degree), field('장애 유형', type));
      const showDetails = () => {
        const needsDetails = radios[0].checked;
        fields.hidden = !needsDetails;
        degree.required = type.required = needsDetails;
        degree.disabled = type.disabled = !needsDetails;
      };
      status.addEventListener('change', showDetails);
      showDetails();
      const actions = el('div', null, 'quick-links');
      actions.append(feedback, save);
      form.append(status, fields, actions);
      body.append(form);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (save.disabled || !visible()) return;
        const isDisabled = radios[0].checked;
        save.disabled = status.disabled = degree.disabled = type.disabled = true;
        feedback.textContent = '저장 중입니다.';
        try {
          const saved = await app().rpc('save_employee_disability_status', {
            p_employee_uuid: employee.id, p_is_disabled: isDisabled, p_degree: isDisabled ? degree.value : null,
            p_disability_type: isDisabled ? type.value : null, p_expected_revision: info.revision
          });
          if (!visible()) return;
          info.revision = saved.revision;
          degree.value = saved.degree ?? '';
          type.value = saved.disability_type ?? '';
          feedback.textContent = '장애정보를 저장했습니다.';
        } catch (error) {
          if (visible()) feedback.textContent = error?.code === '40001'
            ? '최신 정보가 바뀌었습니다. 이 항목을 닫았다 다시 열어 확인해 주세요.'
            : '장애정보를 저장하지 못했습니다. 입력을 확인하고 다시 시도해 주세요.';
        } finally {
          save.disabled = status.disabled = false;
          showDetails();
        }
      });
    });
    return details;
  }

  function welfarePanel(context, employee) {
    const canView = () => (route() === 'operations_manager' && context.access_level === 'operations_manager')
      || (route() === 'promotion_lead' && ['promotion_lead_global', 'operations_manager'].includes(context.access_level)
        && context.can_manage_resident_number && employee.can_manage_resident_number_for_employee === true
        && !employee.protected);
    if (!canView()) return null;
    const details = el('details', null, 'employee-profile-section employee-profile-fold employee-welfare-section');
    const body = el('div', null, 'employee-profile-fold-body');
    details.append(el('summary', '복지 자격 보기'), body);
    let generation = 0;
    details.addEventListener('toggle', async () => {
      const request = ++generation;
      body.replaceChildren();
      if (!details.open) return;
      const visible = () => details.open && details.isConnected && request === generation
        && canView() && allowedRoute('employee.manage');
      const feedback = el('p', '복지 자격을 불러오는 중입니다.', 'help');
      feedback.setAttribute('role', 'status');
      body.append(feedback);
      let info;
      try {
        info = await app().rpc('get_employee_welfare_info', {p_employee_uuid: employee.id});
      } catch {
        if (visible()) feedback.textContent = '복지 자격을 조회할 수 없습니다. 권한을 확인하고 다시 열어 주세요.';
        return;
      }
      if (!visible()) return;
      feedback.textContent = info.revision ? '등록된 복지 자격입니다.' : '등록된 복지 자격이 없습니다.';
      const form = el('form', null, 'employee-form employee-disability-form app-authoring');
      const options = [{id:'',name:'미확인'}, {id:'yes',name:'해당'}, {id:'no',name:'비해당'}];
      const value = status => status === true ? 'yes' : status === false ? 'no' : '';
      const basicRecipient = select(options, value(info.basic_recipient));
      const nearPoverty = select(options, value(info.near_poverty));
      const save = button('복지 자격 저장', () => {});
      save.type = 'submit';
      const fields = el('div', null, 'employee-form-grid');
      fields.append(field('기초생활수급자', basicRecipient), field('차상위계층', nearPoverty));
      const actions = el('div', null, 'quick-links');
      actions.append(feedback, save);
      form.append(fields, actions);
      body.append(form);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (save.disabled || !visible()) return;
        save.disabled = basicRecipient.disabled = nearPoverty.disabled = true;
        feedback.textContent = '저장 중입니다.';
        try {
          const saved = await app().rpc('save_employee_welfare_info', {
            p_employee_uuid: employee.id, p_basic_recipient: basicRecipient.value === '' ? null : basicRecipient.value === 'yes',
            p_near_poverty: nearPoverty.value === '' ? null : nearPoverty.value === 'yes', p_expected_revision: info.revision
          });
          if (!visible()) return;
          info.revision = saved.revision;
          feedback.textContent = '복지 자격을 저장했습니다.';
        } catch (error) {
          if (visible()) feedback.textContent = error?.code === '40001'
            ? '최신 정보가 바뀌었습니다. 이 항목을 닫았다 다시 열어 확인해 주세요.'
            : '복지 자격을 저장하지 못했습니다. 입력을 확인하고 다시 시도해 주세요.';
        } finally {
          save.disabled = basicRecipient.disabled = nearPoverty.disabled = false;
        }
      });
    });
    return details;
  }

  function appendEmployeeLinks(actions, employee) {
    const dashboard = window.TaejangDashboard;
    if (!dashboard?.canOpenEmployeeAction || employee.employment_status !== 'active') return;
    if (!employee.linked_profile && dashboard.canOpenEmployeeAction('account.approval')) {
      actions.append(button('가입 신청 확인', () => dashboard.openMenu('account.approval'), true));
    }
    if (!dashboard.openForEmployee) return;
    const link = (key, label) => {
      if (dashboard.canOpenEmployeeAction(key)) actions.append(button(label,
        () => dashboard.openForEmployee(key, employee.id, employee.employee_id), true));
    };
    link('leave.manage', '연차 등록·현황');
    if (employee.attendance_required && employee.employee_id) link('attendance.correct', '근태 보정');
  }

  function closeEmployeeProfile() {
    const target = main();
    const dialog = target?.querySelector('dialog.erp-employee-review[open]');
    if (!dialog) return;
    const edits = editedProfileControls.get(dialog);
    if (edits && [...edits].some(control => dialog.contains(control))
      && !window.confirm('저장하지 않은 직원 정보가 있을 수 있습니다. 직원 목록으로 돌아갈까요?')) return;
    const previous = selectedEmployeeId;
    selectedEmployeeId = null;
    dialog.close(); dialog.remove();
    if (dialog.dataset.workChanged) {
      // The server resolves actual shift membership and effective dates.
      const list = target.querySelector('.employee-management');
      refreshEmployeeManagement(undefined, () => list?.isConnected && !selectedEmployeeId).catch(() => {
        if (list?.isConnected && !selectedEmployeeId) list.prepend(el('p','근무시간은 저장됐습니다. 근무반을 확인하려면 직원 목록을 다시 열어 주세요.','message'));
      });
      return;
    }
    // Native dialogs return focus to the opener when the list is unchanged.
    if (renderedListContext === currentContext && target.contains(document.activeElement)) return;
    if (renderedListContext !== currentContext) {
      const workspace = target.closest('.app-workspace');
      const scroll = workspace?.scrollTop ?? window.scrollY;
      renderEmployeeManagement(currentContext);
      if (workspace?.scrollHeight > workspace?.clientHeight) workspace.scrollTop = scroll;
      else window.scrollTo(window.scrollX, scroll);
    }
    const row = [...target.querySelectorAll('[data-employee-id]')].find(node => node.dataset.employeeId === previous);
    (row || target.querySelector('.employee-filters input'))?.focus({ preventScroll:true });
  }

  // This dialog uses the restricted, minimal assignment RPCs. It never reads
  // disability grades or creates leave requests on a support worker's behalf.
  const canSupportAssignments = () => {
    if (app()?.getAccessContext?.()?.role_simulation?.active) return false;
    const legacy = route() === 'operations_manager' && allowedRoute('employee.manage');
    return window.TaejangMenuAuthority?.allowed('employee.support_assignments', legacy) ?? legacy;
  };

  function openSupportWorkspace() {
    const target = main();
    if (!target || !canSupportAssignments()) return;
    clearEmployeeContext();
    const shell = el('section', null, 'employee-management dashboard-section');
    shell.dataset.employeeSupportWorkspace='1';
    shell.append(el('h2','근로지원인 매칭'),el('p','직원별 담당 근로지원인을 등록·수정합니다. 인사·급여 상세 정보는 이 화면에 표시하지 않습니다.'),
      button('근로지원인 매칭 열기',openSupportAssignments));
    target.replaceChildren(shell);
    openSupportAssignments();
  }

  function openSupportAssignments() {
    if (!canSupportAssignments()) return;
    const target = main()?.querySelector('.employee-management');
    if (!target || target.querySelector('.employee-support-dialog')) return;
    const dialog = el('dialog', null, 'erp-record-review employee-support-dialog');
    dialog.setAttribute('aria-label','근로지원인 매칭');
    const card = el('div',null,'employee-profile app-authoring');
    const title = el('h2','근로지원인 매칭');
    const status = el('p','불러오는 중…','message');
    status.setAttribute('role','status');
    const content = el('div');
    const drafts=new Map();
    const mayClose=()=>!drafts.size||window.confirm('저장하지 않은 매칭 변경을 취소할까요?');
    const close = button('닫기',()=>{if(mayClose())dialog.close();},true);
    let saving = false;
    const owner=app(), ownerRoute=route(), ownerId=owner?.getAccessContext?.()?.id;
    const live=()=>dialog.isConnected && dialog.open && app()===owner && route()===ownerRoute
      && owner?.getAccessContext?.()?.id===ownerId && canSupportAssignments();
    const events=new AbortController();
    const dispose=()=>{dialog.close();dialog.remove();events.abort();observer.disconnect();};
    const observer=new MutationObserver(()=>{if(!live())dispose();});
    observer.observe(main(),{childList:true,subtree:true});
    for(const event of ['taejang-app-ready','taejang-menu-authority-changed','taejang-capabilities-changed'])
      document.addEventListener(event,()=>{if(!live())dispose();},{signal:events.signal});
    document.getElementById('logout-button')?.addEventListener('click',dispose,{signal:events.signal});
    window.addEventListener('pagehide',dispose,{signal:events.signal});
    dialog.addEventListener('cancel',event=>{if(saving||!mayClose())event.preventDefault();});
    dialog.addEventListener('close',()=>{dialog.remove();events.abort();observer.disconnect();},{once:true});
    card.append(title,el('p','장애인 근로자별 담당 근로지원인을 지정합니다. 근로지원인 한 명당 최대 3명까지 연결할 수 있습니다. 변경은 오늘부터 적용됩니다.','help'),
      status, content, close);
    dialog.append(card);target.append(dialog);dialog.showModal();
    const errors = {
      SUPPORT_ASSIGNMENT_FORBIDDEN:'근로지원인 매칭 관리 권한을 확인해 주세요.',
      SUPPORT_ASSIGNMENT_LIMIT:'이미 3명이 연결된 근로지원인입니다.',
      SUPPORT_ASSIGNMENT_STALE:'다른 관리자가 변경했습니다. 최신 연결 정보를 다시 불러와 주세요.',
      SUPPORT_ASSIGNMENT_INVALID:'등록된 재직 직원과 근로지원인 직책·겸임 설정을 확인해 주세요.'
    };
    const showError=err=>{
      if(live()){
        status.textContent=errors[err?.message] || '연결 정보를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
        status.className='message error';
      }
    };
    function render(data, message = '') {
      if (!live()) return;
      const workers=arr(data.workers), assistants=arr(data.assistants);
      status.className='message';status.textContent=message || '연결 '+workers.filter(w=>w.assistant_id && assistants.some(a=>a.id===w.assistant_id)).length+'명 / 대상 '+workers.length+'명';
      const summary=el('section',null,'dashboard-section');
      summary.append(el('h3','근로지원인별 담당 현황'));
      if(!assistants.length)summary.append(el('p','재직 중인 근로지원인 또는 근로지원인 겸임 직원이 없습니다.','help'));
      for(const a of assistants){
        const assigned=workers.filter(w=>w.assistant_id===a.id);
        summary.append(el('p',a.name+(a.concurrent?' (겸임)':'')+' · '+assigned.length+'/3명 — '+(assigned.map(w=>w.name+' ('+w.shift+')').join(', ')||'미배정')));
      }
      const search=input('search');search.placeholder='직원 이름 또는 근무반';
      const list=el('div',null,'employee-support-list');
      const unassigned=w=>!w.assistant_id||!assistants.some(a=>a.id===w.assistant_id);
      let onlyUnassigned=false;
      const missing=button('미연결 '+workers.filter(unassigned).length+'명',()=>{
        onlyUnassigned=!onlyUnassigned;
        missing.setAttribute('aria-pressed',String(onlyUnassigned));
        renderRows();
      },true);
      missing.setAttribute('aria-pressed','false');
      const renderRows=()=>{
        list.replaceChildren();
        const query=search.value.trim();
        const filtered=workers.filter(w=>(!onlyUnassigned||unassigned(w))&&(!query||(w.name+' '+w.shift).includes(query)));
        if(!filtered.length)list.append(el('p','표시할 대상 직원이 없습니다.','help'));
        for(const w of filtered){
          const items=[{id:'',name:'연결 없음'},...assistants.filter(a=>a.id!==w.id).map(a=>({
            id:a.id,name:a.name+(a.concurrent?' (겸임)':'')+' · '+workers.filter(v=>v.assistant_id===a.id).length+'/3명'
          }))];
          if(w.assistant_id && !items.some(a=>a.id===w.assistant_id))
            items.push({id:w.assistant_id,name:(w.assistant_name||'이전 담당자')+' (현재 배정 불가)'});
          const picker=select(items,drafts.get(w.id)??w.assistant_id??'');
          const row=el('section',null,'dashboard-section employee-support-row');
          const save=button('저장',async()=>{
            if(!live()||saving||picker.value===(w.assistant_id||''))return;
            saving=true;close.disabled=true;search.disabled=true;
            const controls=[...content.querySelectorAll('button,select')];controls.forEach(c=>c.disabled=true);
            try{
              const next=await app().rpc('save_employee_support_assignment',{
                p_worker_id:w.id,p_assistant_id:picker.value||null,p_expected_assistant_id:w.assistant_id||null});
              drafts.delete(w.id);
              if(live())render(next,w.name+' 담당 근로지원인을 저장했습니다.');
            }catch(err){showError(err);if(live()){controls.forEach(c=>c.disabled=false);for(const r of list.querySelectorAll('.employee-support-row'))r.querySelector('select').dispatchEvent(new Event('change'));}}
            finally{saving=false;close.disabled=false;search.disabled=false;}
          });
          picker.addEventListener('change',()=>{
            save.disabled=picker.value===(w.assistant_id||'');
            if(save.disabled)drafts.delete(w.id);else drafts.set(w.id,picker.value);
          });
          save.disabled=picker.value===(w.assistant_id||'');
          row.append(el('h4',w.name+' · '+w.shift),field(w.name+' 담당 근로지원인',picker),save);
          list.append(row);
        }
      };
      search.oninput=renderRows;
      const actions=el('div',null,'quick-links');
      actions.append(missing,button('최신 정보 불러오기',()=>{if(mayClose()){drafts.clear();load();}},true));
      content.replaceChildren(summary,actions,field('대상 직원 검색',search),list,
        el('p','승인 연차·반차는 데일리 브리핑의 근무 현황에 연결됩니다. 지원인의 실제 휴무와 출근 여부는 따로 확인하며, 연차나 급여가 자동 변경되지는 않습니다.','help'));
      renderRows();
    }
    async function load(){
      if(saving||!live())return;
      status.textContent='불러오는 중…';
      try{render(await app().rpc('get_employee_support_assignments'));}
      catch(error){showError(error);}
    }
    load();
  }

  async function loadLifecycleChecks(month) {
    const owner = app();
    const allowed = () => owner.can?.('payroll.manage') === true
      && window.TaejangMenuAuthority?.allowed('payroll.manage', true) !== false;
    if (!allowed()) return null;
    const result = await owner.rpc('payroll_month_end_checks', { p_month: month + '-01' });
    if (!allowed()) return null;
    if (result?.month !== month + '-01' || !result.staff_through?.startsWith(month + '-')
        || ![result.missing_leave, result.missing_deductions, result.monthly_holds].every(rows =>
          Array.isArray(rows) && rows.every(row => row?.employee_id))) throw Error('MONTH_CHECK_FAILED');
    return result;
  }

  function getViews() {
    if (!window.TaejangEmployeeViews) throw new Error('직원관리 화면 파일을 불러오지 못했습니다. 새로고침해 주세요.');
    const owner = app();
    const uid = owner.getAccessContext?.()?.id;
    const canCheckLifecycle = () => {
      const access = owner.getAccessContext?.();
      return owner === app() && uid && access?.id === uid && access.account_status === 'active'
        && !access.role_simulation?.active && route() === 'operations_manager' && allowedRoute('employee.manage');
    };
    return window.TaejangEmployeeViews.create({
      el, button, input, select, field, setAvatar, statusLabel, listState, loadLifecycleChecks, canCheckLifecycle,
      selectEmployee: (id, section) => { selectedEmployeeId = id; renderEmployeeManagement(currentContext, section); },
      backToList: closeEmployeeProfile,
      makeEmployeeForm, payAccountPanel, roleSummaryPanel, photoPicker, disabilityPanel, welfarePanel, sensitiveIdentityPanel, residentNumberPanel, insuranceDeductionPanel, passwordResetPanel,
      nationalPensionAgeLabel, employmentInsuranceAgeLabel, requestLabel, requestSummary,
      saveEmployeeAppCheck: async (employee, values) => {
        const result = await app().rpc('update_employee_field_audit', {
          p_employee_uuid:employee.id,p_identity_verified:values.verified,
          p_app_install_status:values.status,p_note:values.note || ''
        });
        if(!result?.ok) throw new Error(result?.code || '현장 확인 저장 실패');
        await refreshEmployeeManagement();
      }
    });
  }

  function employeeViewTitle() {
    if (activeEmployeeView === 'organization') return '조직도';
    return activeEmployeeView === 'new' ? '신규 직원 등록' : '직원 관리';
  }

  function renderEmployeeManagement(context, initialSection) {
    if (!allowedRoute()) return;
    const target = main(); if (!target) return;
    const views = getViews();
    const shell = el('section', null, 'employee-management');
    const isOps = context.access_level === 'operations_manager';
    const isGlobalPromotionLead = context.access_level === 'promotion_lead_global';
    if (selectedEmployeeId && activeEmployeeView === 'existing') {
      const employee = arr(context.employees).find(item => item.id === selectedEmployeeId);
      if (employee) {
        const existing = target.querySelector('.employee-management');
        let dialog = existing?.querySelector('dialog.erp-employee-review[open]');
        const previous = dialog?.querySelector('[data-employee-profile]');
        const expanded = previous?.dataset.employeeProfile === employee.id
          ? [...previous.querySelectorAll('[data-employee-section][open]')].map(node => node.dataset.employeeSection)
          : initialSection ? [initialSection] : [];
        if (!existing) return;
        if (!dialog) {
          dialog = el('dialog', null, 'erp-record-review erp-employee-review');
          dialog.addEventListener('employee-work-terms-saved', () => { dialog.dataset.workChanged = '1'; });
          dialog.addEventListener('cancel', event => { event.preventDefault(); closeEmployeeProfile(); });
          for (const event of ['input', 'change']) dialog.addEventListener(event, e => { editedProfileControls.get(dialog).add(e.target); });
          existing.append(dialog);
        }
        const profile = views.employeeProfile(context, employee, new Set(expanded));
        if (isOps || isGlobalPromotionLead) {
          const actions = el('div', null, 'quick-links employee-linked-actions');
          appendEmployeeLinks(actions, employee);
          if (actions.childElementCount) profile.querySelector('.employee-profile-head').after(actions);
        }
        const heading = profile.querySelector('[data-employee-heading]');
        heading.id = 'employee-review-title';
        dialog.setAttribute('aria-labelledby', heading.id);
        dialog.replaceChildren(profile);
        editedProfileControls.set(dialog, new Set());
        if (!dialog.open) dialog.showModal();
        const summary = initialSection && profile.querySelector('[data-employee-section][open] > summary');
        if (summary) summary.focus();
        else heading.focus({ preventScroll:true });
        return;
      }
      selectedEmployeeId = null;
    }
    const intro = el('header', null, 'employee-toolbar');
    const viewTitle = employeeViewTitle();
    intro.append(el('h2', viewTitle));
    const desktopTitle = document.getElementById('desktop-page-title');
    if (desktopTitle) desktopTitle.textContent = viewTitle;
    const changeView = (view) => {
      if (window.TaejangDashboard?.openMenu && (view === 'organization' || activeEmployeeView === 'organization')) {
        return window.TaejangDashboard.openMenu(view === 'organization' ? 'employee.organization' : 'employee.manage');
      }
      activeEmployeeView = view;
      selectedEmployeeId = null;
      renderEmployeeManagement(currentContext);
      (target.querySelector('[data-employee-organization-heading]') || target.querySelector('.employee-toolbar button'))?.focus();
    };
    if (activeEmployeeView === 'organization') {
      const chart = el('section', null, 'dashboard-section employee-organization');
      shell.append(chart);
      target.replaceChildren(shell);
      if (!window.TaejangEmployeeOrganization) {
        chart.append(el('p', '조직도 화면을 불러오지 못했습니다. 새로고침해 주세요.', 'message error'));
        return;
      }
      return window.TaejangEmployeeOrganization.open(chart, () => {
        if (window.TaejangDashboard?.openMenu || currentContext) changeView('existing');
        else openEmployeeManagement('existing');
      });
    }
    if (!context.registration_only && activeEmployeeView !== 'new') {
      intro.append(button('조직도 보기', () => changeView('organization'), true));
      if (window.TaejangDashboard?.canOpenEmployeeAction?.('account.approval')) {
        intro.append(button('직원앱 가입 승인', () => window.TaejangDashboard.openMenu('account.approval'), true));
      }
      if(canSupportAssignments())intro.append(button('근로지원인 매칭',openSupportAssignments,true));
    }
    if (!context.registration_only && (activeEmployeeView === 'new'
        || (window.TaejangDashboard?.canOpenEmployeeAction?.('employee.new') ?? allowedRoute('employee.new')))) {
      intro.append(button(activeEmployeeView === 'new' ? '← 직원 목록' : '+ 직원 등록',
        () => changeView(activeEmployeeView === 'new' ? 'existing' : 'new'), true));
    }
    shell.append(intro);
    if (activeEmployeeView === 'new') {
      const createSection = el('section', null, 'dashboard-section');
      createSection.append(el('h2', isOps || isGlobalPromotionLead ? '신규 직원 등록' : '신규 직원 등록 요청'));
      createSection.append(el('p', isOps || isGlobalPromotionLead
        ? '신규 직원을 직원 마스터에 등록합니다. 직원번호는 서버가 발급하며 변경할 수 없습니다.'
        : '운영총괄 승인 후 직원 마스터에 등록됩니다. 본인과 같거나 높은 직책은 선택할 수 없습니다.', 'help'));
      createSection.append(makeEmployeeForm(context, null, !(isOps || isGlobalPromotionLead)));
      shell.append(createSection); target.replaceChildren(shell); return;
    }
    shell.append(views.employeeList(context));
    renderedListContext = context;
    if (context.can_manage_sensitive_identity) {
      const bulk = el('details'); bulk.append(el('summary', '일괄 작업'));
      bulk.addEventListener('toggle', () => {
        if (bulk.open && !bulk.querySelector('section')) {
          const panel = bulkResidentImportPanel(context); if (panel) bulk.append(panel);
        }
      }); shell.append(bulk);
    }
    const requests = isOps ? [...arr(context.change_requests), ...arr(context.self_service_contact_requests)] : arr(context.change_requests);
    if (requests.length) {
      const review = el('details');
      review.dataset.employeeRequests = '1';
      review.append(el('summary', isOps ? '팀장·직원 요청 · ' + requests.length + '건' : '내 요청 상태 · ' + requests.length + '건'));
      const grid = el('div', null, 'employee-request-grid');
      requests.forEach(request => {
        if (isOps) grid.append(reviewRequestCard(context, request));
        else {
          const card = el('article', null, 'dashboard-card');
          card.append(el('span', request.status === 'pending' ? '처리 대기' : '보완 필요', 'status-label'), el('h3', requestLabel(request.request_type)), el('p', requestSummary(context, request)));
          if (request.decision_comment) card.append(el('p', '운영총괄 의견: ' + request.decision_comment));
          grid.append(card);
        }
      }); review.append(grid); shell.append(review);
    }
    if (isOps && typeof window.TaejangIssue146?.openOperationsSafety === 'function') {
      const safety = el('details'); safety.append(el('summary', '직원 휴지통·계정 연결 도구'));
      safety.append(button('직원 휴지통·계정 연결', () => window.TaejangIssue146.openOperationsSafety(), true)); shell.append(safety);
    }
    target.replaceChildren(shell);
  }

  async function refreshEmployeeManagement(verify, isCurrent) {
    const sequence = ++loadSequence;
    const context = await loadEmployeeContext();
    if (sequence !== loadSequence || !allowedRoute() || !main()?.querySelector('.employee-management')) return false;
    if (isCurrent && !isCurrent()) return false;
    if (verify) verify(context);
    currentContext = context; renderEmployeeManagement(context); return true;
  }

  async function openEmployeeManagement(view = 'existing') {
    closeSidebar();
    const menu = view === 'new' ? 'employee.new' : 'employee.manage';
    if (!allowedRoute(menu)) return;
    activeEmployeeMenu = menu;
    clearEmployeeContext();
    activeEmployeeView = ['existing', 'new', 'organization'].includes(view) ? view : 'existing'; selectedEmployeeId = null;
    const sequence = ++loadSequence;
    const target = main(); if (!target) return;
    document.getElementById('desktop-page-title').textContent = employeeViewTitle();
    const loading = el('p', '직원 정보를 불러오고 있습니다.', 'message'); target.replaceChildren(loading);
    loading.dataset.employeeLoading = '1';
    try {
      if (activeEmployeeView === 'organization') return await renderEmployeeManagement({});
      const context = await loadEmployeeContext();
      if (sequence !== loadSequence || !loading.isConnected || !allowedRoute()) return;
      currentContext = context; renderEmployeeManagement(context);
    } catch (error) {
      if (sequence !== loadSequence || !loading.isConnected) return;
      const message = el('p', app().friendlyError?.(error) || error.message || '직원 정보를 불러오지 못했습니다.', 'message error');
      target.replaceChildren(message, button('다시 불러오기', () => openEmployeeManagement(activeEmployeeView), true));
    }
  }

  function syncNavigation() {
    // Compatibility no-op. Sidebar ownership belongs to dashboard-shell.
  }
  async function loadEmployeeContext() {
    const registrationOnly = activeEmployeeMenu === 'employee.new'
      && window.TaejangMenuAuthority?.delegated?.('employee.new');
    const context = await app().rpc(registrationOnly ? 'get_employee_registration_context' : 'get_employee_management_context');
    if (!Array.isArray(context?.employees)) return context;
    // Payroll uses the same account name to identify the Google Play review account.
    const employees = context.employees.filter(employee => !/^\[PLAY-REVIEW\]/i.test(employee.full_name?.trim() || ''));
    return { ...context, employees };
  }
  for (const event of ['taejang-menu-authority-changed', 'taejang-capabilities-ready', 'taejang-capabilities-changed', 'taejang-app-ready']) {
    document.addEventListener(event, () => {
      main()?.querySelector('.employee-lifecycle input')?.dispatchEvent(new Event('input'));
      const account = main()?.querySelector('.employee-pay-account');
      if (account) {
        account.open = false;
        if (!currentContext || !canManagePayAccount(currentContext)) account.remove();
      }
    });
  }
  document.addEventListener('taejang-menu-authority-changed', () => {
    if (main()?.querySelector('[data-employee-support-workspace]')) return;
    if (window.TaejangMenuAuthority?.allowed(activeEmployeeMenu, true) !== false) return;
    clearEmployeeContext();
    const target = main();
    if (target?.querySelector('.employee-management,[data-employee-loading]')) {
      target.replaceChildren(el('p', '직원 관리 권한이 회수되었거나 확인되지 않습니다.', 'message'));
    }
  });

  document.addEventListener('taejang-open-employee-management', event => openEmployeeManagement(event.detail?.view || 'existing'));

  window.TaejangEmployeeManagement = { openEmployeeManagement, openSupportWorkspace, uploadEmployeePhoto };
})();
