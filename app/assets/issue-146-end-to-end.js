(() => {
  'use strict';

  // Retry the same selected file at the same non-upsert key, including lost responses.
  const uploadPaths = new WeakMap();

  const SESSION_KEY = 'taejang-staff-session-v1';
  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const main = () => document.getElementById('dashboard-main');
  const arr = value => Array.isArray(value) ? value : [];
  const PAGE_LABELS = {
    about: '태장 소개', business: '하는 일', workplace: '우리의 일터',
    archive: '소식·기록', activities: '활동', partnership: '협력·문의', greeting: '대표 인사말',
    why_minhwa: '왜 민화인가', location: '오시는 길', community_esg: '지역사회공헌·ESG', resources: '자료 안내'
  };

  let cachedConfig = null;
  let navSyncQueued = false;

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

  function friendly(error, fallback = '처리하지 못했습니다.') {
    return app()?.friendlyError?.(error) || error?.message || fallback;
  }

  function closeSidebar() {
    document.getElementById('desktop-app-shell')?.classList.remove('sidebar-open');
    document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
  }

  function setPageTitle(value) {
    const title = document.getElementById('desktop-page-title');
    if (title) title.textContent = value;
  }

  function showLoading(copy) {
    const target = main();
    if (!target) return null;
    target.replaceChildren(el('p', copy, 'message'));
    return target;
  }

  function promptReason(copy, defaultValue = '') {
    const value = window.prompt(copy, defaultValue);
    return value === null ? null : value.trim();
  }

  function injectStyles() {
    if (document.querySelector('style[data-issue-146-end-to-end]')) return;
    const style = document.createElement('style');
    style.dataset.issue146EndToEnd = '1';
    style.textContent = `
      .issue146-shell{display:grid;gap:20px}.issue146-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
      .issue146-card{display:grid;gap:10px;padding:16px;border:1px solid var(--app-border);border-radius:14px;background:#fff}
      .issue146-card h3,.issue146-card p{margin:0}.issue146-muted{color:var(--app-muted);font-size:.92rem}
      .issue146-section{display:grid;gap:14px}.issue146-form{display:grid;gap:12px;padding:18px;border:1px solid var(--app-border);border-radius:14px;background:#fff}

      .issue146-form textarea{min-height:150px;resize:vertical}.issue146-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
      .issue146-preview{width:100%;height:560px;border:1px solid var(--app-border);border-radius:12px;background:#fff}.issue146-preview.mobile{width:390px;max-width:100%;margin-inline:auto;height:680px}
      .issue146-compare{display:grid;grid-template-columns:1fr 1fr;gap:12px}.issue146-compare>div{padding:14px;border:1px solid var(--app-border);border-radius:12px;background:#fafcfb;white-space:pre-wrap}
      .issue146-checkboxes{display:flex;flex-wrap:wrap;gap:8px}.issue146-checkboxes label{display:flex;align-items:center;gap:5px;padding:6px 8px;border:1px solid var(--app-border);border-radius:8px;font-weight:700}.issue146-checkboxes input{width:auto;min-height:0}
      .issue146-badge{display:inline-flex;width:fit-content;padding:4px 8px;border-radius:999px;background:#eef4ef;color:#315a3f;font-size:.8rem;font-weight:800}
      @media(max-width:760px){.issue146-grid,.issue146-row,.issue146-compare{grid-template-columns:1fr}.issue146-preview{height:460px}}
    `;
    document.head.append(style);
  }

  // -------------------------------------------------------------------------
  // Global Employee registration: add a true "unassigned" option without
  // replacing the existing employee-management module.
  // -------------------------------------------------------------------------
  function labelControl(form, labelText) {
    return [...form.querySelectorAll('label')].find(label => label.querySelector(':scope > span')?.textContent.trim() === labelText)?.querySelector('input,select,textarea') || null;
  }

  function enhanceEmployeeForms(root = document) {
    root.querySelectorAll?.('.employee-form').forEach(form => {
      const submit = form.querySelector('button[type="submit"]');
      if (!submit || submit.textContent.trim() !== '직원 등록') return;
      if (!['operations_manager', 'promotion_lead'].includes(route())) return;
      const department = labelControl(form, '부서');
      if (!department || department.querySelector('option[value="__unassigned__"]')) return;
      const option = document.createElement('option');
      option.value = '__unassigned__';
      option.textContent = '미배정 · 부서 추후 지정';
      department.prepend(option);
      const help = el('small', '입사 시 부서가 확정되지 않았다면 “미배정”으로 등록할 수 있습니다.', 'field-help');
      department.closest('label')?.append(help);
    });
  }

  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.classList.contains('employee-form')) return;
    const submit = form.querySelector('button[type="submit"]');
    if (!submit || submit.textContent.trim() !== '직원 등록') return;
    const department = labelControl(form, '부서');
    if (!department || department.value !== '__unassigned__') return;
    if (!['operations_manager', 'promotion_lead'].includes(route())) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    submit.disabled = true;
    try {
      const name = labelControl(form, '이름');
      const hired = labelControl(form, '입사일');
      const position = labelControl(form, '직책');
      const attendance = labelControl(form, '근태 대상');
      await app().rpc('create_employee', {
        p_full_name: name?.value?.trim() || '',
        p_hired_on: hired?.value || null,
        p_department_id: null,
        p_position_id: position?.value || null,
        p_attendance_required: !!attendance?.checked
      });
      await window.TaejangEmployeeManagement?.openEmployeeManagement?.('existing');
    } catch (error) {
      window.alert(friendly(error, '미배정 직원을 등록하지 못했습니다.'));
      submit.disabled = false;
    }
  }, true);

  // -------------------------------------------------------------------------
  // Promotion unpublished archive and operations restore.
  // -------------------------------------------------------------------------
  async function openPromotionArchive() {
    closeSidebar();
    const currentRoute = route();
    if (!['promotion_lead', 'operations_manager'].includes(currentRoute)) return;
    setPageTitle(currentRoute === 'operations_manager' ? '홍보글 휴지통' : '홍보글 삭제');
    const target = showLoading('홍보글 삭제 목록을 불러오고 있습니다.');
    if (!target) return;

    try {
      const [candidates, archived] = await Promise.all([
        app().rpc('get_unpublished_promotion_archive_candidates'),
        currentRoute === 'operations_manager' ? app().rpc('get_promotion_archive_admin') : Promise.resolve([])
      ]);
      const shell = el('section', null, 'issue146-shell');
      const intro = el('header', null, 'dashboard-intro');
      intro.append(
        el('p', '홍보 콘텐츠 안전관리', 'eyebrow'),
        el('h2', currentRoute === 'operations_manager' ? '삭제·복원·영구삭제' : '공개 전 글은 삭제할 수 있습니다'),
        el('p', currentRoute === 'operations_manager'
          ? '삭제는 원문·수정이력·감사기록을 남겨 복원할 수 있습니다. 영구삭제는 휴지통의 글에만 가능하며 복원할 수 없습니다.'
          : '아직 한 번도 공개되지 않은 글만 삭제할 수 있습니다. 공개된 글은 “공개 홍보글 관리”에서 운영총괄이 삭제할 수 있습니다.')
      );
      shell.append(intro);

      const pendingSection = el('section', null, 'issue146-section');
      pendingSection.append(el('h2', `공개 전 글 · ${arr(candidates).length}건`));
      const pendingGrid = el('div', null, 'issue146-grid');
      if (!arr(candidates).length) pendingGrid.append(el('p', '현재 삭제할 공개 전 글이 없습니다.', 'message'));
      arr(candidates).forEach(item => {
        const card = el('article', null, 'issue146-card app-authoring-inline');
        card.append(el('span', item.lifecycle || '미발행', 'issue146-badge'), el('h3', item.title || '제목 없음'));
        card.append(el('p', `${item.owner_name || '작성자 미확인'} · ${item.content_type || '홍보글'}`, 'issue146-muted'));
        const actions = el('div', null, 'quick-links');
        actions.append(button('삭제', async () => {
          const reason = promptReason('삭제 사유를 입력해 주세요.');
          if (!reason) return;
          if (!window.confirm(currentRoute === 'operations_manager'
            ? '이 글을 삭제하시겠습니까? 원문과 이력은 남고 복원할 수 있습니다.'
            : '공개 전 글을 삭제할까요? 원문과 이력은 남으며 운영총괄이 휴지통에서 복원할 수 있습니다.')) return;
          try {
            if (currentRoute === 'operations_manager') {
              await app().rpc('archive_promotion_content', {
                p_content_id: item.content_id,
                p_confirm_title: item.title || '',
                p_reason: reason
              });
            } else {
              await app().rpc('archive_unpublished_promotion_content', { p_content_id: item.content_id, p_reason: reason });
            }
            await openPromotionArchive();
          } catch (error) { window.alert(friendly(error, '홍보글을 삭제하지 못했습니다.')); }
        }));
        card.append(actions);
        pendingGrid.append(card);
      });
      pendingSection.append(pendingGrid);
      shell.append(pendingSection);

      if (currentRoute === 'operations_manager') {
        const archiveSection = el('section', null, 'issue146-section');
        archiveSection.append(el('h2', `휴지통의 홍보글 · ${arr(archived).length}건`));
        const archiveGrid = el('div', null, 'issue146-grid');
        if (!arr(archived).length) archiveGrid.append(el('p', '휴지통의 홍보글이 없습니다.', 'message'));
        arr(archived).forEach(item => {
          const card = el('article', null, 'issue146-card app-authoring-inline');
          card.append(el('span', item.archive_kind === 'published' ? '공개 이력 있음' : '미발행', 'issue146-badge'), el('h3', item.title || '제목 없음'));
          card.append(el('p', ['published', 'hidden'].includes(item.previous_lifecycle)
            ? '복원 후: 숨김 상태 · 다시 공개하려면 별도 공개 처리가 필요합니다.'
            : `복원 후: ${item.previous_lifecycle || '이전 상태 확인 필요'}`, 'issue146-muted'));
          const actions = el('div', null, 'quick-links');
          actions.append(button('복원', async () => {
            const reason = promptReason('복원 사유를 입력해 주세요.');
            if (!reason) return;
            try {
              await app().rpc('restore_promotion_content', { p_content_id: item.content_id, p_reason: reason });
              await openPromotionArchive();
            } catch (error) { window.alert(friendly(error, '홍보글을 복원하지 못했습니다.')); }
          }));
          actions.append(button('영구삭제', async () => {
            const expectedTitle = item.title || '';
            const confirmedTitle = window.prompt('영구삭제할 글의 제목을 정확히 입력해 주세요.', '')?.trim();
            if (confirmedTitle === undefined || confirmedTitle === null) return;
            if (confirmedTitle !== expectedTitle) {
              window.alert('제목이 일치하지 않습니다.');
              return;
            }
            const confirmation = window.prompt('복원할 수 없습니다. 계속하려면 “영구삭제”를 입력해 주세요.', '')?.trim();
            if (confirmation !== '영구삭제') return;
            const reason = promptReason('영구삭제 사유를 입력해 주세요.');
            if (!reason) return;
            if (!window.confirm('정말 영구삭제하시겠습니까? 이 작업은 복원할 수 없습니다.')) return;
            try {
              const mediaPaths = arr(await app().rpc('get_archived_promotion_media_paths', {
                p_content_id: item.content_id
              }));
              await deletePromotionMediaObjects(mediaPaths);
              await app().rpc('permanently_delete_archived_promotion_content', {
                p_content_id: item.content_id,
                p_confirm_title: expectedTitle,
                p_confirmation: confirmation,
                p_reason: reason
              });
              await openPromotionArchive();
            } catch (error) { window.alert(friendly(error, '홍보글을 영구삭제하지 못했습니다.')); }
          }, true));
          card.append(actions);
          archiveGrid.append(card);
        });
        archiveSection.append(archiveGrid);
        shell.append(archiveSection);
      }
      target.replaceChildren(shell);
    } catch (error) {
      target.replaceChildren(el('p', friendly(error, '홍보글 삭제 목록을 불러오지 못했습니다.'), 'message error'));
    }
  }

  // -------------------------------------------------------------------------
  // Operations-manager recoveries and account <-> Employee administration.
  // -------------------------------------------------------------------------
  let safetySequence = 0;
  const employeeSafetyAllowed = () => window.TaejangMenuAuthority?.allowed('employee.manage', route() === 'operations_manager') ?? (route() === 'operations_manager');
  document.addEventListener('taejang-menu-authority-changed', () => {
    if (employeeSafetyAllowed()) return;
    ++safetySequence;
    document.querySelector('[data-employee-safety]')?.replaceChildren(el('p', '직원 관리 권한이 회수되었거나 확인되지 않습니다.', 'message'));
  });
  const statusNames = { active:'활성', inactive:'비활성', suspended:'정지', departed:'퇴사', deleted:'삭제', pending:'가입 승인 대기' };

  function departureTarget(data, target) {
    const employee = arr(data?.employees).find(e => e.id === target.employeeId);
    const profile = arr(data?.profiles).find(p => p.id === target.profileId);
    return employee && profile && !employee.archived && employee.employment_status === 'departed'
      && employee.linked_profile_id === profile.id && profile.linked_employee_uuid === employee.id
      ? { employee, profile } : null;
  }

  // Keep selections only for the lifetime of this panel and its own post-save read.
  // Never persist identity data, reasons or write requests in browser storage.
  const accountEdits = new WeakMap();

  // All writes on this page replace the same view. Only a confirmed save may reload it.
  function accountAction(label, prepare, quiet = false) {
    const owner = app();
    const current = () => save.isConnected && owner === app() && employeeSafetyAllowed();
    const save = button(label, async () => {
      if (!current() || save.disabled) return;
      const request = prepare();
      if (!request || !current()) return;
      const { name, args, departure } = request;
      const panel = save.closest('[data-employee-safety]');
      const controls = panel.querySelectorAll('button:enabled, select:enabled, input:enabled');
      controls.forEach(node => { node.disabled = true; });
      save.setAttribute('aria-busy', 'true');
      try {
        if (departure) {
          const latest = departureTarget(await owner.rpc('get_operations_account_management'), departure);
          if (!current()) return;
          if (latest?.profile.account_status !== 'active') {
            window.alert('퇴사 기록 또는 연결 계정이 달라졌습니다. 직원 목록에서 다시 확인해 주세요.');
            return;
          }
        }
        const result = await owner.rpc(name, args);
        if (!current()) return;
        if (result?.ok !== true) {
          window.alert(result?.ok === false ? label + ' 요청이 거절됐습니다. 변경 권한과 선택한 내용을 확인해 주세요.'
            : '저장 결과를 확인할 수 없습니다. 다시 저장하기 전에 계정 정보를 확인해 주세요.');
          return;
        }
        const pending = new Map();
        for (const control of controls) {
          const edit = accountEdits.get(control);
          if (control !== save && edit?.values) pending.set(edit.key, edit);
        }
        await openOperationsSafety(departure, { pending, focus: accountEdits.get(save)?.key });
      } catch (error) {
        if (current()) window.alert(friendly(error, '저장 결과를 확인하지 못했습니다. 다시 저장하기 전에 계정 정보를 확인해 주세요.'));
      } finally {
        if (current()) {
          save.removeAttribute('aria-busy');
          controls.forEach(node => { node.disabled = false; });
          save.focus({ preventScroll: true });
        }
      }
    }, quiet);
    return save;
  }

  function accountStatusButton(profile, select, departure = null) {
    return accountAction(departure ? '퇴사 상태로 변경' : '계정 상태 저장', () => {
      const next = departure ? 'departed' : select.value;
      if (next === profile.account_status) return window.alert('현재 계정 상태와 같습니다.');
      const who = departure ? departure.label : profile.display_name;
      const warning = next === 'departed' ? '\nERP·출근앱 접근이 차단되고 기존 로그인 세션이 종료됩니다.' : '';
      const reason = promptReason(`${who} · ${statusNames[profile.account_status]} → ${statusNames[next]}${warning}\n변경 사유를 입력해 주세요.`);
      if (reason) return { name: 'change_account_status', departure, args: {
        p_target_profile_id: profile.id, p_new_status: next, p_reason_summary: reason
      } };
    }, !departure);
  }

  function organizationSelect(label, items, id, optional = false) {
    const select = document.createElement('select');
    select.setAttribute('aria-label', label);
    if (optional) select.append(new Option('미배정', ''));
    for (const item of items) select.append(new Option(item.name, item.id));
    select.value = id || '';
    if (select.selectedIndex < 0) {
      // A retired option must not silently change to the first active entry.
      const missing = new Option(id ? '기존 ' + label + ' 확인 필요' : label + ' 선택', id || '');
      missing.disabled = true;
      select.prepend(missing);
      select.selectedIndex = 0;
    }
    return select;
  }

  async function openOperationsSafety(departure = null, refresh = null) {
    closeSidebar();
    if (!employeeSafetyAllowed()) return;
    const sequence = ++safetySequence;
    const owner = app();
    setPageTitle(departure ? '퇴사자 계정 관리' : '직원 휴지통·계정 연결');
    const target = showLoading('계정 정보를 불러오고 있습니다.');
    if (!target) return;
    const loading = target.firstElementChild;
    loading.dataset.employeeSafety = '1';
    const current = () => loading.isConnected && sequence === safetySequence && owner === app() && employeeSafetyAllowed();
    const back = button('← 직원 목록', () => window.TaejangEmployeeManagement.openEmployeeManagement(), true);
    try {
      const [archivedEmployees, accountData] = await Promise.all([
        departure ? [] : owner.rpc('get_archived_employee_management'),
        owner.rpc('get_operations_account_management')
      ]);
      if (!current()) return;
      if (!Array.isArray(accountData?.employees) || !Array.isArray(accountData?.profiles)) {
        throw new Error('계정 목록을 확인할 수 없습니다.');
      }
      const shell = el('section', null, 'issue146-shell');
      shell.dataset.employeeSafety = '1';
      if (departure) {
        const match = departureTarget(accountData, departure);
        const card = el('article', null, 'issue146-card app-authoring-inline');
        shell.append(back, card);
        if (match) {
          const {employee, profile} = match;
          const label = employee.full_name + ' · ' + employee.employee_id;
          card.append(el('h2', label), el('p', '인사 기록 · 퇴사'),
            el('p', '연결 계정 · ' + profile.display_name),
            el('strong', '계정 상태 · ' + (statusNames[profile.account_status] || '확인 필요')));
          if (profile.account_status === 'active') {
            card.append(el('p', '퇴사 상태로 변경하면 ERP·출근앱 접근이 차단되고 기존 로그인 세션이 종료됩니다.'),
              accountStatusButton(profile, null, { ...departure, label }));
          }
        } else {
          card.append(el('p', '퇴사 기록과 연결 계정을 확인할 수 없습니다. 직원 목록에서 다시 확인해 주세요.', 'message error'));
        }
        target.replaceChildren(shell);
        back.focus();
        return;
      }
      const pending = new Map(refresh?.pending);
      let focus;
      function track(save, identity, fields) {
        const key = JSON.stringify(identity);
        if (refresh?.focus === key) focus = save;
        const read = () => fields.map(field => field.type === 'checkbox' ? field.checked : field.value);
        const initial = JSON.stringify(read());
        const edit = { key, initial };
        accountEdits.set(save, edit);
        const label = save.textContent;
        const update = () => {
          const values = read();
          edit.values = JSON.stringify(values) === initial ? null : values;
          save.textContent = edit.values ? label + ' · 미저장' : label;
          if (edit.values) save.setAttribute('aria-description', '저장하지 않은 선택이 있습니다.');
          else save.removeAttribute('aria-description');
        };
        save.setAttribute('aria-label', label);
        fields.forEach(field => field.addEventListener('change', update));

        // Discard the whole group if the server changed it or an option disappeared.
        const draft = pending.get(key);
        if (draft && draft.initial === initial && fields.every((field, i) =>
          !field.disabled && (field.type === 'checkbox' ||
            Array.from(field.options).some(option => !option.disabled && option.value === draft.values[i])))) {
          fields.forEach((field, i) => {
            if (field.type === 'checkbox') field.checked = draft.values[i];
            else field.value = draft.values[i];
          });
          pending.delete(key);
          update();
        }
        return save;
      }

      const canManageRoles = accountData?.can_manage_roles ?? (route() === 'operations_manager');
      const intro = el('header', null, 'dashboard-intro');
      intro.append(
        el('p', '직원 관리', 'eyebrow'),
        el('h2', '직원 휴지통·계정 연결'),
        el('p', '직원 삭제 복원, 계정 연결·해제, 상태·소속·직책을 관리합니다. 운영 역할 변경과 메뉴 권한 재위임은 운영총괄의 별도 권한입니다.')
      );
      shell.append(intro);

      const recovery = el('section', null, 'issue146-section');
      recovery.append(el('h2', `직원 휴지통 · ${arr(archivedEmployees).length}명`));
      const recoveryGrid = el('div', null, 'issue146-grid');
      if (!arr(archivedEmployees).length) recoveryGrid.append(el('p', '현재 복원할 직원이 없습니다.', 'message'));
      arr(archivedEmployees).forEach(employee => {
        const card = el('article', null, 'issue146-card app-authoring-inline');
        card.append(el('span', employee.employee_id, 'issue146-badge'), el('h3', employee.full_name));
        card.append(el('p', `${employee.department_name || '미배정'} · ${employee.position_name || ''}`, 'issue146-muted'));
        if (employee.archive_reason) card.append(el('p', `삭제 사유: ${employee.archive_reason}`));
        card.append(accountAction('직원 복원', () => {
          const reason = promptReason('복원 사유를 입력해 주세요.');
          if (!reason) return;
          if (!window.confirm(`${employee.full_name} 직원을 복원하시겠습니까?`)) return;
          return { name: 'restore_employee', args: { p_employee_uuid: employee.id, p_reason: reason } };
        }));
        recoveryGrid.append(card);
      });
      recovery.append(recoveryGrid);
      shell.append(recovery);

      const profiles = arr(accountData?.profiles);
      const employees = arr(accountData?.employees);
      const departments = arr(accountData?.departments);
      const positions = arr(accountData?.positions);
      const roleOptions = arr(accountData?.roles).filter(roleItem => !roleItem.technical);
      const unlinkedProfiles = profiles.filter(profile => !profile.linked_employee_uuid && ['pending', 'active', 'suspended'].includes(profile.account_status));

      const linksSection = el('section', null, 'issue146-section');
      linksSection.append(el('h2', '직원 ↔ 로그인 계정 연결'));
      const linkGrid = el('div', null, 'issue146-grid');
      employees.filter(employee => !employee.archived).forEach(employee => {
        const card = el('article', null, 'issue146-card app-authoring-inline');
        card.append(el('span', employee.employee_id, 'issue146-badge'), el('h3', employee.full_name));
        card.append(el('p', `${employee.department_name || '미배정'} · ${employee.position_name || ''}`, 'issue146-muted'));
        if (employee.linked_profile_id) {
          const linked = profiles.find(profile => profile.id === employee.linked_profile_id);
          card.append(el('p', `연결 계정: ${linked?.display_name || linked?.work_email || employee.linked_profile_id}`));
          card.append(accountAction('계정 연결 해제', () => {
            const reason = promptReason('연결 해제 사유를 입력해 주세요.');
            if (!reason) return;
            return { name: 'unlink_employee_account', args: { p_employee_uuid: employee.id, p_reason: reason } };
          }, true));
        } else {
          const select = document.createElement('select');
          const empty = document.createElement('option'); empty.value = ''; empty.textContent = '연결할 계정 선택'; select.append(empty);
          unlinkedProfiles.forEach(profile => {
            const option = document.createElement('option'); option.value = profile.id;
            option.textContent = `${profile.display_name || '이름 없음'}${profile.work_email ? ` · ${profile.work_email}` : ''} · ${profile.account_status}`;
            select.append(option);
          });
          const link = accountAction('이 계정과 연결', () => {
            if (!select.value) { window.alert('연결할 계정을 선택해 주세요.'); return; }
            const reason = promptReason('계정 연결 사유를 입력해 주세요.', '직원 계정 연결');
            if (!reason) return;
            return { name: 'link_employee_account', args: { p_employee_uuid: employee.id, p_profile_id: select.value, p_reason: reason } };
          });
          card.append(select, track(link, ['link', employee.id, employee.employment_status], [select]));
        }
        linkGrid.append(card);
      });
      linksSection.append(linkGrid);
      shell.append(linksSection);

      const accounts = el('section', null, 'issue146-section');
      accounts.append(el('h2', '계정 상태·소속·직책·운영 역할'));
      const accountGrid = el('div', null, 'issue146-grid');
      profiles.forEach(profile => {
        const card = el('article', null, 'issue146-card app-authoring-inline');
        card.append(el('span', statusNames[profile.account_status] || '확인 필요', 'issue146-badge'), el('h3', profile.display_name || '이름 없음'));
        if (profile.work_email) card.append(el('p', profile.work_email, 'issue146-muted'));

        const status = document.createElement('select');
        status.setAttribute('aria-label', '계정 상태');
        const choices = ['active', 'suspended', 'departed', 'deleted'];
        if (!choices.includes(profile.account_status)) {
          const current = new Option(statusNames[profile.account_status] || '상태 확인 필요', profile.account_status);
          current.disabled = true;
          status.append(current);
          status.disabled = profile.account_status !== 'inactive';
        }
        for (const value of choices) status.append(new Option(statusNames[value], value));
        status.value = profile.account_status;

        const department = organizationSelect('부서', departments, profile.department_id, true);
        const position = organizationSelect('직책', positions, profile.position_id);

        const roles = el('div', null, 'issue146-checkboxes');
        (canManageRoles ? roleOptions : []).forEach(roleItem => {
          const label = document.createElement('label');
          const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.value = roleItem.code; checkbox.checked = arr(profile.roles).includes(roleItem.code);
          label.append(checkbox, document.createTextNode(roleItem.name || roleItem.code)); roles.append(label);
        });
        const technicalRoles = arr(profile.roles).filter(code => code === 'super_admin');
        if (technicalRoles.length) card.append(el('p', '기술 최고관리자 역할은 이 화면에서 변경하지 않습니다.', 'issue146-muted'));

        const actions = el('div', null, 'quick-links');
        const account = [profile.id, profile.linked_employee_uuid, profile.account_status];
        if (!status.disabled) actions.append(track(accountStatusButton(profile, status), ['status', ...account], [status]));
        const saveOrg = accountAction('소속·직책 저장', () => {
          if (!department.selectedOptions[0] || department.selectedOptions[0].disabled || !position.value || position.selectedOptions[0].disabled) {
            window.alert('부서와 직책을 확인하고 직접 선택해 주세요.');
            return;
          }
          const reason = promptReason(`${profile.display_name} · ${department.selectedOptions[0].text} · ${position.selectedOptions[0].text}\n소속·직책 변경 사유를 입력해 주세요.`);
          if (reason) return { name: 'assign_profile_organization', args: {
            p_target_profile_id: profile.id, p_department_id: department.value || null,
            p_position_id: position.value, p_reason_summary: reason
          } };
        }, true);
        actions.append(track(saveOrg, ['org', ...account], [department, position]));
        if (canManageRoles) {
          const options = [...roles.querySelectorAll('input')].sort((a,b) => a.value.localeCompare(b.value));
          const saveRoles = accountAction('운영 역할 저장', () => {
            const reason = promptReason(`${profile.display_name} · 역할 변경 사유를 입력해 주세요.`);
            if (reason) return { name: 'set_profile_roles', args: {
              p_target_profile_id: profile.id, p_role_codes: [...roles.querySelectorAll('input:checked')].map(node => node.value),
              p_reason_summary: reason
            } };
          });
          actions.append(track(saveRoles, ['roles', ...account, options.map(option => option.value)], options));
        }
        card.append(el('p', '계정 상태', 'issue146-muted'), status, el('p', '부서 · 직책', 'issue146-muted'), department, position);
        if (canManageRoles) card.append(el('p', '일반 운영 역할', 'issue146-muted'), roles);
        card.append(actions);
        accountGrid.append(card);
      });
      accounts.append(accountGrid);
      shell.append(accounts);
      target.replaceChildren(shell);
      focus?.focus();
      if (pending.size) window.alert('계정 정보나 선택지가 달라져 미저장 항목 ' + pending.size + '건을 복원하지 못했습니다. 최신 정보를 확인해 주세요.');
    } catch (error) {
      if (!current()) return;
      const message = refresh ? '저장은 완료됐지만 목록을 다시 불러오지 못했습니다.'
        : friendly(error, '복원·계정 정보를 불러오지 못했습니다.');
      const retry = button('목록 다시 불러오기', () => {
        if (retry.isConnected && owner === app() && employeeSafetyAllowed()) openOperationsSafety(departure, refresh);
      });
      const panel = el('section', null, 'issue146-shell');
      panel.dataset.employeeSafety = '1';
      panel.append(el('p', message, 'message error'), retry, back);
      target.replaceChildren(panel);
    }
  }

  // -------------------------------------------------------------------------
  // Canonical safe homepage slot workflow.
  // -------------------------------------------------------------------------
  function session() {
    const live = app()?.getSession?.();
    if (live?.access_token) return live;
    for (const storage of [localStorage, sessionStorage]) {
      try {
        const stored = JSON.parse(storage.getItem(SESSION_KEY) || '{}');
        if (stored.access_token) return stored;
      } catch {}
    }
    return {};
  }

  async function config() {
    if (cachedConfig) return cachedConfig;
    const response = await fetch('/.netlify/functions/staff-config', { cache: 'no-store' });
    if (!response.ok) throw new Error('사진 저장 설정을 불러오지 못했습니다.');
    cachedConfig = await response.json();
    return cachedConfig;
  }

  function jwtSubject(token) {
    try {
      const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
      const padded = part.padEnd(Math.ceil(part.length / 4) * 4, '=');
      return JSON.parse(atob(padded)).sub || null;
    } catch { return null; }
  }

  async function deletePromotionMediaObjects(paths) {
    const targets = arr(paths).filter(Boolean).map(String);
    if (!targets.length) return;
    const auth = session();
    if (!auth.access_token) throw new Error('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.');
    const cfg = await config();
    let response;
    try {
      response = await fetch(`${cfg.url}/storage/v1/object/promotion-media`, {
        method: 'DELETE',
        headers: {
          apikey: cfg.publishableKey,
          Authorization: `Bearer ${auth.access_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ prefixes: targets })
      });
    } catch (error) {
      console.warn('[promotion-media-delete]', { stage: 'storage-delete', status: 0, message: error?.message || null });
      throw new Error('원본 사진 삭제 중 네트워크 문제가 발생했습니다. 글은 아직 영구삭제하지 않았습니다.');
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      console.warn('[promotion-media-delete]', {
        stage: 'storage-delete',
        status: response.status,
        code: payload?.errorCode || payload?.code || payload?.error || null,
        message: payload?.message || null
      });
      throw new Error('원본 사진을 삭제하지 못했습니다. 글은 아직 영구삭제하지 않았습니다.');
    }
  }

  async function uploadHomepageImage(file) {
    const optimizer = await import('./photo-optimizer.mjs');
    const optimized = await optimizer.optimizeForUpload(file);
    const auth = session();
    const userId = jwtSubject(auth.access_token || '');
    if (!auth.access_token || !userId) throw new Error('로그인 정보를 다시 확인해 주세요.');
    const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' })[optimized.type];
    let savedPath = uploadPaths.get(file);
    if (savedPath?.owner !== userId) {
      savedPath = { owner: userId, path: `${userId}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${extension}` };
      uploadPaths.set(file, savedPath);
    }
    const path = savedPath.path;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const cfg = await config();
    const response = await fetch(`${cfg.url}/storage/v1/object/promotion-media/${encodedPath}`, {
      method: 'POST',
      headers: { apikey: cfg.publishableKey, Authorization: `Bearer ${auth.access_token}`, 'Content-Type': optimized.type, 'x-upsert': 'false' },
      body: optimized
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.message || payload?.error || '사진을 업로드하지 못했습니다.');
    }
    return `${cfg.url}/storage/v1/object/public/promotion-media/${encodedPath}`;
  }

  function previewSetText(target, value) {
    target.hidden = !value.trim();
    target.replaceChildren();
    String(value || '').split(/\r?\n/).forEach((part, index) => {
      if (index) target.append(document.createElement('br'));
      target.append(document.createTextNode(part));
    });
  }

  async function openHomepageSlots(selectedSlotKey = null) {
    closeSidebar();
    const currentRoute = route();
    if (!['promotion_lead', 'operations_manager'].includes(currentRoute)) return;
    setPageTitle('홈페이지 내용 관리');
    const target = showLoading('홈페이지 안전 편집 항목을 불러오고 있습니다.');
    if (!target) return;

    try {
      const [slots, requests] = await Promise.all([
        app().rpc('get_homepage_content_slots'),
        app().rpc('get_homepage_change_requests')
      ]);
      // These sections no longer exist. Preserve their history without offering new edits.
      const retired = new Set(['business.development.title', 'community_esg.current.title', 'community_esg.current.body']);
      const slotList = arr(slots).filter(slot =>
        slot.page_key !== 'home' && !slot.slot_key.startsWith('home.') && !retired.has(slot.slot_key));
      const shell = el('section', null, 'issue146-shell');
      const intro = el('header', null, 'dashboard-intro');
      intro.append(
        el('p', '공개 홈페이지 안전 편집', 'eyebrow'),
        el('h2', '현재 공개본과 비교한 뒤 수정합니다'),
        el('p', currentRoute === 'operations_manager'
          ? '운영팀장 요청을 승인하면 즉시 공개 슬롯에 반영됩니다. 운영총괄은 필요할 때 같은 안전 슬롯을 직접 수정할 수도 있습니다.'
          : '편집 영역에서 글과 사진을 수정할 수 있습니다.')
      );
      shell.append(intro);

      const form = el('section', null, 'issue146-form app-authoring');
      form.append(el('h2', '수정 초안'));
      const pageSelect = document.createElement('select');
      const pageKeys = [...new Set(slotList.map(slot => slot.page_key))];
      pageKeys.forEach(key => { const option = document.createElement('option'); option.value = key; option.textContent = `${PAGE_LABELS[key] || key}${key === 'resources' ? ' · noindex' : ''}`; pageSelect.append(option); });
      const slotSelect = document.createElement('select');
      const currentBox = el('div', '현재 공개 내용을 읽는 중입니다.', 'issue146-card');
      const proposedBox = el('div', '수정 초안을 입력하면 여기에 표시됩니다.', 'issue146-card');
      const compare = el('div', null, 'issue146-compare');
      const currentWrap = el('div'); currentWrap.append(el('strong', '변경 전'), currentBox);
      const proposedWrap = el('div'); proposedWrap.append(el('strong', '변경 후'), proposedBox);
      compare.append(currentWrap, proposedWrap);
      const textArea = document.createElement('textarea'); textArea.rows = 7;
      const file = document.createElement('input'); file.type = 'file'; file.accept = 'image/jpeg,image/png,image/webp,image/gif';
      const imageAlt = document.createElement('input'); imageAlt.type = 'text'; imageAlt.maxLength = 300; imageAlt.placeholder = '사진을 설명하는 대체텍스트';
      const imageStatus = el('p', '', 'issue146-muted');
      const reason = document.createElement('textarea'); reason.rows = 3; reason.maxLength = 1000; reason.placeholder = '수정 이유';
      const preview = document.createElement('iframe'); preview.className = 'issue146-preview'; preview.title = '홈페이지 수정 미리보기';
      const previewActions = el('div', null, 'quick-links');
      let uploadedImageUrl = null;
      let currentValue = '';
      let currentImageAlt = '';
      let activeSlot = null;
      let previewNode = null;
      let previewOriginal = null;
      let selection = 0;
      let draftMode = true;
      let resetButton = null;

      const slotsForPage = () => slotList.filter(slot => slot.page_key === pageSelect.value);
      const refreshSlotSelect = () => {
        slotSelect.replaceChildren();
        slotsForPage().forEach(slot => {
          const option = document.createElement('option'); option.value = slot.slot_key; option.textContent = slot.label; slotSelect.append(option);
        });
        if (selectedSlotKey && slotsForPage().some(slot => slot.slot_key === selectedSlotKey)) slotSelect.value = selectedSlotKey;
        refreshActiveSlot();
      };
      const hasTarget = () => previewNode && previewNode.ownerDocument === preview.contentDocument;
      const applyDraftToFrame = () => {
        if (!hasTarget()) return;
        if (activeSlot.slot_kind === 'text') {
          previewSetText(previewNode, draftMode ? textArea.value || currentValue : currentValue);
          return;
        }
        const useDraft = draftMode && uploadedImageUrl;
        for (const [name, value] of Object.entries(previewOriginal)) {
          if (useDraft || !value) previewNode.removeAttribute(name);
          else previewNode.setAttribute(name, value);
        }
        previewNode.src = useDraft || currentValue;
        previewNode.alt = useDraft ? imageAlt.value || currentImageAlt : currentImageAlt;
      };
      const readCurrentFromFrame = () => {
        if (!activeSlot) return;
        const doc = preview.contentDocument;
        const nodes = doc?.querySelectorAll(`[data-erp-slot="${CSS.escape(activeSlot.slot_key)}"]`);
        const node = nodes?.length === 1 && nodes[0];
        if (!node || (activeSlot.slot_kind === 'image') !== (node.tagName === 'IMG')) {
          previewNode = null;
          textArea.hidden = file.hidden = imageAlt.hidden = imageStatus.hidden = true;
          currentBox.textContent = '대상 요소를 찾지 못했습니다. 이 항목은 개발 검수가 필요합니다.';
          return;
        }
        if (activeSlot.slot_kind === 'text') {
          currentValue = activeSlot.live_value || (node.innerText || node.textContent || '').trim();
          textArea.value = currentValue;
          currentBox.textContent = currentValue || '(빈 문구)';
          proposedBox.textContent = textArea.value || '(빈 문구)';
        } else {
          // The public iframe loads its live override asynchronously; use the
          // authenticated slot snapshot as the source of current applied data.
          currentValue = activeSlot.live_value || node.getAttribute('src') || '';
          currentImageAlt = activeSlot.live_image_alt || node.getAttribute('alt') || '';
          previewOriginal = {
            sizes: !activeSlot.live_value && node.getAttribute('sizes'),
            srcset: !activeSlot.live_value && node.getAttribute('srcset')
          };
          currentBox.textContent = `${currentValue}\n대체텍스트: ${currentImageAlt || '(없음)'}`;
          proposedBox.textContent = uploadedImageUrl ? `${uploadedImageUrl}\n대체텍스트: ${imageAlt.value}` : '새 사진을 선택해 주세요.';
        }
        // The authenticated snapshot owns this one field even if the public feed arrives later.
        node.dataset.erpPreview = '';
        previewNode = node;
        textArea.hidden = activeSlot.slot_kind !== 'text';
        file.hidden = activeSlot.slot_kind !== 'image';
        imageAlt.hidden = activeSlot.slot_kind !== 'image';
        imageStatus.hidden = activeSlot.slot_kind !== 'image';
        file.disabled = false;
        applyDraftToFrame();
      };
      const refreshActiveSlot = () => {
        selection++;
        previewNode = null;
        draftMode = true;
        currentValue = currentImageAlt = textArea.value = imageAlt.value = file.value = reason.value = '';
        textArea.hidden = file.hidden = imageAlt.hidden = imageStatus.hidden = true;
        retryUpload.hidden = true;
        currentBox.textContent = '현재 공개 내용을 읽는 중입니다.';
        proposedBox.textContent = '';
        activeSlot = slotList.find(slot => slot.slot_key === slotSelect.value) || slotsForPage()[0] || null;
        if (resetButton) resetButton.hidden = !activeSlot?.live_value;
        if (!activeSlot) return;
        uploadedImageUrl = null;
        imageStatus.textContent = '';
        preview.src = `../${activeSlot.public_path}`;
      };

      pageSelect.addEventListener('change', () => { selectedSlotKey = null; refreshSlotSelect(); });
      slotSelect.addEventListener('change', refreshActiveSlot);
      textArea.addEventListener('input', () => { proposedBox.textContent = textArea.value || '(빈 문구)'; draftMode = true; applyDraftToFrame(); });
      imageAlt.addEventListener('input', () => { if (uploadedImageUrl) { proposedBox.textContent = `${uploadedImageUrl}\n대체텍스트: ${imageAlt.value}`; draftMode = true; applyDraftToFrame(); } });
      const retryUpload = button('사진 다시 시도', () => uploadSelected());
      retryUpload.hidden = true;
      async function uploadSelected() {
        retryUpload.hidden = true;
        const selected = file.files?.[0]; if (!selected) return;
        const started = selection;
        uploadedImageUrl = null;
        applyDraftToFrame();
        proposedBox.textContent = '';
        imageStatus.textContent = '사진 업로드 중'; file.disabled = true;
        try {
          const url = await uploadHomepageImage(selected);
          if (selection !== started) return;
          uploadedImageUrl = url;
          imageAlt.value = selected.name.replace(/\.[^.]+$/, '');
          imageStatus.textContent = '사진 업로드 완료'; file.value = '';
          proposedBox.textContent = `${uploadedImageUrl}\n대체텍스트: ${imageAlt.value}`;
          draftMode = true; applyDraftToFrame();
        } catch (error) {
          if (selection !== started) return;
          imageStatus.textContent = friendly(error, '사진 업로드 실패');
          retryUpload.hidden = false;
        } finally {
          if (selection === started && hasTarget()) file.disabled = false;
        }
      }
      file.addEventListener('change', uploadSelected);
      preview.addEventListener('load', readCurrentFromFrame);
      previewActions.append(
        button('PC Preview', () => preview.classList.remove('mobile'), true),
        button('Mobile Preview', () => preview.classList.add('mobile'), true),
        button('현재 공개본 보기', () => { draftMode = false; applyDraftToFrame(); }, true),
        button('수정 초안 보기', () => { draftMode = true; applyDraftToFrame(); }, true)
      );

      const row = el('div', null, 'issue146-row');
      const pageLabel = document.createElement('label'); pageLabel.append(el('span', '페이지'), pageSelect);
      const slotLabel = document.createElement('label'); slotLabel.append(el('span', '수정 항목'), slotSelect);
      row.append(pageLabel, slotLabel);
      form.append(row, previewActions, preview, compare, textArea, file, imageAlt, imageStatus, retryUpload, reason);
      const validateDraft = () => {
        if (!hasTarget()) return window.alert('편집할 위치를 확인한 후 다시 시도해 주세요.');
        if (activeSlot.slot_kind === 'text' && !textArea.value.trim()) return window.alert('새 문구를 입력해 주세요.');
        if (activeSlot.slot_kind === 'image' && (!uploadedImageUrl || !imageAlt.value.trim())) return window.alert('새 사진과 사진 설명을 준비해 주세요.');
        return true;
      };
      const formActions = el('div', null, 'quick-links');
      formActions.append(button(currentRoute === 'operations_manager' ? '승인 요청으로 저장' : '운영총괄에게 상신', async () => {
        if (!validateDraft()) return;
        if (!reason.value.trim()) { window.alert('수정 이유를 적어주세요.'); return; }
        try {
          await app().rpc('create_homepage_slot_change_request', {
            p_slot_key: activeSlot.slot_key,
            p_current_summary: currentValue || null,
            p_proposed_text: activeSlot.slot_kind === 'text' ? textArea.value.trim() : null,
            p_proposed_image_url: activeSlot.slot_kind === 'image' ? uploadedImageUrl : null,
            p_image_alt: activeSlot.slot_kind === 'image' ? imageAlt.value.trim() : null,
            p_reason: reason.value.trim()
          });
          await openHomepageSlots(activeSlot.slot_key);
        } catch (error) { window.alert(friendly(error, '홈페이지 수정 요청을 저장하지 못했습니다.')); }
      }));
      if (currentRoute === 'operations_manager') formActions.append(button('운영총괄 직접 반영', async () => {
        if (!validateDraft()) return;
        const directReason = reason.value.trim() || promptReason('직접 반영 사유를 입력해 주세요.');
        if (!directReason) return;
        if (!window.confirm('승인 요청 없이 이 안전 슬롯에 직접 반영하시겠습니까?')) return;
        try {
          await app().rpc('save_homepage_slot_override', {
            p_slot_key: activeSlot.slot_key,
            p_text_value: activeSlot.slot_kind === 'text' ? textArea.value.trim() : null,
            p_image_url: activeSlot.slot_kind === 'image' ? uploadedImageUrl : null,
            p_image_alt: activeSlot.slot_kind === 'image' ? imageAlt.value.trim() : null,
            p_reason: directReason
          });
          await openHomepageSlots(activeSlot.slot_key);
        } catch (error) { window.alert(friendly(error, '홈페이지에 직접 반영하지 못했습니다.')); }
      }));
      if (currentRoute === 'operations_manager') {
        resetButton = button('기본 홈페이지 내용으로 되돌리기', async () => {
          if (!activeSlot?.live_value) return;
          if (!window.confirm('현재 적용한 수정값을 해제하고 기존 공개 홈페이지 기본값으로 되돌릴까요?')) return;
          const resetReason = promptReason('기본값으로 되돌리는 사유를 입력해 주세요.');
          if (!resetReason) return;
          resetButton.disabled = true;
          try {
            await app().rpc('delete_homepage_slot_override', {
              p_slot_key: activeSlot.slot_key, p_reason: resetReason
            });
            await openHomepageSlots(activeSlot.slot_key);
          } catch (error) {
            window.alert(friendly(error, '홈페이지 기본값 복구에 실패했습니다.'));
            resetButton.disabled = false;
          }
        }, true);
        resetButton.hidden = true;
        formActions.append(resetButton);
      }
      form.append(formActions);
      shell.append(form);

      const requestsSection = el('section', null, 'issue146-section');
      requestsSection.append(el('h2', `수정 요청 · ${arr(requests).length}건`));
      const requestGrid = el('div', null, 'issue146-grid');
      if (!arr(requests).length) requestGrid.append(el('p', '현재 수정 요청이 없습니다.', 'message'));
      arr(requests).forEach(request => {
        const card = el('article', null, 'issue146-card app-authoring-inline');
        card.append(el('span', request.status, 'issue146-badge'), el('h3', request.slot_label || `${request.page_key} · ${request.section_key}`));
        if (request.current_summary) card.append(el('p', `변경 전: ${request.current_summary}`));
        if (request.proposed_text) card.append(el('p', `변경 후: ${request.proposed_text}`));
        if (request.reason) card.append(el('p', `사유: ${request.reason}`, 'issue146-muted'));
        if (request.applied_at) card.append(el('p', `공개 반영: ${new Date(request.applied_at).toLocaleString('ko-KR')}`, 'issue146-muted'));
        const actions = el('div', null, 'quick-links');
        if (request.public_path) {
          const link = document.createElement('a'); link.href = `../${request.public_path}`; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.className = 'button button-quiet'; link.textContent = '현재 공개 페이지'; actions.append(link);
        }
        if (currentRoute === 'operations_manager' && request.status === 'pending'
            && request.page_key !== 'home' && !request.slot_key?.startsWith('home.')) {
          actions.append(button('승인하고 공개 반영', async () => {
            if (!window.confirm('승인과 동시에 공개 홈페이지 슬롯에 반영됩니다. 진행하시겠습니까?')) return;
            try { await app().rpc('review_homepage_change_request', { p_request_id: request.id, p_action: 'approve', p_comment: null }); await openHomepageSlots(request.slot_key); }
            catch (error) { window.alert(friendly(error, '승인하지 못했습니다.')); }
          }));
          actions.append(button('보완 요청', async () => {
            const comment = promptReason('보완할 내용을 적어주세요.'); if (!comment) return;
            try { await app().rpc('review_homepage_change_request', { p_request_id: request.id, p_action: 'changes_requested', p_comment: comment }); await openHomepageSlots(request.slot_key); }
            catch (error) { window.alert(friendly(error, '보완 요청을 저장하지 못했습니다.')); }
          }, true));
          actions.append(button('반려', async () => {
            const comment = promptReason('반려 이유를 적어주세요.'); if (!comment) return;
            try { await app().rpc('review_homepage_change_request', { p_request_id: request.id, p_action: 'reject', p_comment: comment }); await openHomepageSlots(request.slot_key); }
            catch (error) { window.alert(friendly(error, '반려하지 못했습니다.')); }
          }, true));
        }
        card.append(actions); requestGrid.append(card);
      });
      requestsSection.append(requestGrid); shell.append(requestsSection);
      target.replaceChildren(shell);

      if (selectedSlotKey) {
        const selected = slotList.find(slot => slot.slot_key === selectedSlotKey);
        if (selected) pageSelect.value = selected.page_key;
      }
      refreshSlotSelect();
    } catch (error) {
      target.replaceChildren(el('p', friendly(error, '홈페이지 편집 정보를 불러오지 못했습니다.'), 'message error'));
    }
  }

  // -------------------------------------------------------------------------
  // Sidebar integration is intentionally centralized in dashboard-shell.
  // This compatibility hook now enhances employee forms only.
  // -------------------------------------------------------------------------
  function syncNavigation() {
    enhanceEmployeeForms(document);
  }

  function scheduleNavSync() {
    if (navSyncQueued) return;
    navSyncQueued = true;
    queueMicrotask(() => { navSyncQueued = false; syncNavigation(); });
  }

  injectStyles();
  document.addEventListener('taejang-app-ready', scheduleNavSync);
  document.addEventListener('taejang-dashboard-refresh', scheduleNavSync);
  const dashboardMain = document.getElementById('dashboard-main');
  if (dashboardMain) {
    new MutationObserver(() => scheduleNavSync()).observe(dashboardMain, { childList: true, subtree: true });
  }
  scheduleNavSync();

  window.TaejangIssue146 = {
    openHomepageSlots,
    openPromotionArchive,
    openOperationsSafety
  };
})();
