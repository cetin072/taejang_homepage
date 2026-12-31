(() => {
  'use strict';
  const settingsTitle = '설정';
  const worker = 'general_worker';
  const managerRoles = new Set(['super_admin', 'operations_manager', 'department_lead', 'field_lead']);
  // Promotion leads own the three operational panels below, but not the broader guidance
  // administration surface or the operations-manager payroll surface.
  const workManagementRoles = new Set([...managerRoles, 'promotion_lead']);
  const promotionWorkspaceRoles = new Set(['promotion_staff', 'promotion_lead', 'operations_manager', 'ceo']);
  const el = id => document.getElementById(id);
  const text = (tag, value, className) => { const node = document.createElement(tag); node.textContent = value; if (className) node.className = className; return node; };
  const array = value => Array.isArray(value) ? value : [];
  const routeCopy = {
    super_admin: ['대시보드', '계정 승인과 운영 현황'],
    ceo: ['대시보드', '홍보 승인과 주요 현황'],
    operations_manager: ['대시보드', '오늘 처리할 업무'],
    department_lead: ['대시보드', '부서 직원과 업무 현황'],
    field_lead: ['대시보드', '오늘의 현장 업무'],
    promotion_lead: ['대시보드', '출근부와 홍보 업무'],
    promotion_staff: ['대시보드', '홍보 글 작성과 보완 요청']
  };
  const topbarCopy = {
    super_admin: '시스템 관리',
    ceo: '대표이사',
    operations_manager: '운영총괄',
    department_lead: '부서팀장',
    field_lead: '현장반장',
    promotion_lead: '운영팀장',
    promotion_staff: '홍보직원'
  };
  const DASHBOARD_CARD_KEYS = Object.freeze({
    '홍보 검토 대기':'promotion.review.pending',
    '홍보자료 작성':'promotion.write',
    '보완 요청받은 글':'promotion.revision',
    '중요 홍보 승인':'promotion.operations.review',
    '홍보 상신 검토':'promotion.ceo.review',
    '계정 승인 확인':'account.approval',
    '신입 가입 승인':'account.signup-requests',
    '근태·급여관리':'payroll.manage',
    '직원관리 요청':'employee.change-requests',
    '팀 직원 관리':'employee.team',
    '오늘 출근부':'attendance.view',
    '공지 등록':'notice.manage',
    '공지 관리':'notice.manage'
  });

  function featureUnavailable(key, label) {
    const health = window.TaejangFeatureHealth;
    if (!health?.hasFailed?.(key)) return false;
    health.showFailure?.(label);
    return true;
  }
  function openPanel(id, view = null) {
    if (featureUnavailable('app-workspace-surface', '관리 화면')) return;
    document.dispatchEvent(new CustomEvent('taejang-open-app-panel', { detail: { id, view } }));
  }
  function openPromotion(mode = 'review') {
    if (featureUnavailable('phase-c-workspace-v2', '홍보 업무 기능')) return;
    const open = window.TaejangPromotionWorkspaceV2Api?.openPromotion;
    if (typeof open === 'function') return open(mode);
    window.TaejangFeatureHealth?.showFailure?.('홍보 업무 기능');
  }
  function openEmployee(view = 'existing') {
    if (featureUnavailable('employee-management', '직원 관리 기능')) return;
    const api = window.TaejangEmployeeManagement?.openEmployeeManagement;
    if (api) return api(view);
    window.TaejangFeatureHealth?.showFailure?.('직원 관리 기능');
  }
  function openSignupApproval() {
    if (featureUnavailable('phase-c-account-approval', '가입 승인 기능')) return;
    const api = window.TaejangAccountApproval?.openAccountApproval;
    if (api) return api();
    window.TaejangFeatureHealth?.showFailure?.('가입 승인 기능');
  }
  function openPromotionWrite() {
    closeSidebar();
    return openPromotion('write');
  }
  function openSentPromotion() {
    closeSidebar();
    const api = window.TaejangIssue207Ux?.openSent;
    if (typeof api === 'function') return api();
    window.TaejangFeatureHealth?.showFailure?.('보낸 글 기능');
  }
  function openExistingPromotion() {
    closeSidebar();
    const api = window.TaejangPublicationAdmin?.openPublicationAdmin;
    if (typeof api === 'function') return api();
    window.TaejangFeatureHealth?.showFailure?.('기존 글 관리 기능');
  }
  function openAttendance() {
    closeSidebar();
    const api = window.TaejangAttendanceAdmin?.openAttendance;
    if (typeof api === 'function') return api();
    window.TaejangFeatureHealth?.showFailure?.('출근부 기능');
  }
  function openAttendanceCorrection(_address, employee) {
    closeSidebar();
    const api = window.TaejangAttendanceIntegrity?.openCorrectionScreen;
    if (typeof api === 'function') return api(employee?.number);
    window.TaejangFeatureHealth?.showFailure?.('근태 보정 기능');
  }
  function button(label, action) { const node = text('button', label, 'button button-quiet'); node.type = 'button'; node.addEventListener('click', action); return node; }
  function closeSidebar() {
    el('desktop-app-shell')?.classList.remove('sidebar-open');
    const toggle = el('sidebar-toggle');
    toggle?.setAttribute('aria-expanded', 'false');
    toggle?.setAttribute('aria-label', '메뉴 열기');
  }
  function card(title, body, { value, action, state } = {}) {
    const node = document.createElement('article'); node.className = 'dashboard-card';
    node.dataset.dashboardCardKey = DASHBOARD_CARD_KEYS[title] || `dashboard.${title}`;
    if (state) node.dataset.state = state;
    const failed = state === 'error' || state === 'forbidden';
    const pending = value && value !== '0건';
    if (pending) node.dataset.pending = '1';
    node.append(text('span', failed ? '확인 필요' : pending ? '처리 대기' : value ? '대기 없음' : '바로가기', 'status-label'), text('h3', title));
    if (value) node.append(text('p', value, 'dashboard-value'));
    node.append(text('p', body)); if (action) node.append(button(action.label, action.run)); return node;
  }
  function classifyFailure(error) {
    const status = Number(error?.status || error?.statusCode || error?.response?.status || 0);
    const code = String(error?.code || '').toLowerCase();
    if (status === 401 || status === 403 || code === '42501' || code.includes('forbidden') || code.includes('permission')) return 'forbidden';
    return 'error';
  }
  function settledState(result) {
    return result.status === 'fulfilled'
      ? { status: 'success', value: array(result.value), error: null }
      : { status: classifyFailure(result.reason), value: [], error: result.reason };
  }
  function failedState(error) {
    return { status: classifyFailure(error), value: [], error };
  }
  function successState(value) {
    return { status: 'success', value, error: null };
  }
  function failureCopy(kind, subject) {
    return kind === 'forbidden'
      ? `${subject}을 볼 권한을 확인할 수 없습니다. 다시 로그인하거나 관리자에게 문의해 주세요.`
      : `${subject}을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.`;
  }
  function setDashboardTopbar(route) {
    const title = el('desktop-page-title');
    if (title) title.textContent = activeView ? (window.TaejangPlatformNavigationRegistry?.byKey(activeView)?.roleLabels?.[route] || window.TaejangPlatformNavigationRegistry?.byKey(activeView)?.label || '업무 접근 안내') : (topbarCopy[route] || '업무');
    const label = el('desktop-role-label');
    if (label) { label.textContent = ''; label.hidden = true; }
  }
  function goDashboard() {
    closeSidebar();
    const route = window.TaejangApp?.getRoute?.();
    if (route) setDashboardTopbar(route);
    const workspace = document.querySelector('.app-workspace');
    if (workspace) {
      workspace.scrollTop = 0;
      workspace.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    }
    document.dispatchEvent(new CustomEvent('taejang-dashboard-refresh'));
    return dashboardRender;
  }
  function renderBusinessPlanning() {
    closeSidebar();
    const main = el('dashboard-main');
    if (!main) return;
    const route = window.TaejangApp?.getRoute?.();
    if (route) setDashboardTopbar(route);
    const intro = document.createElement('header'); intro.className = 'dashboard-intro';
    intro.append(text('p', '홍보팀 · 점검중', 'eyebrow'), text('h2', '신규 사업 기획'), text('p', '신규 사업 기획 기능은 아직 연결 전입니다. 현재는 다른 실제 업무 메뉴를 이용해 주세요.'));
    intro.append(button('대시보드로', goDashboard));
    main.replaceChildren(intro);
  }
  function markMenuNode(node, item) {
    const registryItem = item.key
      ? window.TaejangPlatformNavigationRegistry?.byKey?.(item.key)
      : window.TaejangPlatformNavigationRegistry?.itemForLabel?.(item.label);
    const menuKey = item.key || registryItem?.key;
    if (menuKey) node.dataset.menuKey = menuKey;
    node.dataset.masterMenuItem = '1';
    const capabilities = registryItem?.capabilities || [];
    if (capabilities.length) {
      node.dataset.capabilityAny = capabilities.join('|');
    }
    if (item.dataKey === 'employee-management') node.dataset.employeeManagementNav = '1';
    if (item.dataKey === 'employee-new') node.dataset.employeeNewNav = '1';
    if (item.dataKey === 'account-approval') node.dataset.phaseCAccountApprovalNav = '1';
    if (item.dataKey === 'payroll-mvp') node.dataset.payrollMvpNav = '1';
    if (item.dataKey === 'promotion-write') {
      node.dataset.promotionWriteNav = '1';
      node.dataset.phaseCV2Nav = 'write';
    }
    if (item.dataKey === 'promotion-returned') {
      node.dataset.promotionReturnedNav = '1';
      node.dataset.phaseCV2Nav = 'revision';
    }
  }
  function makeOfficialChannelLinks() {
    const channels = window.TaejangOfficialChannels?.list || [];
    return channels.map(channel => {
      const link = document.createElement('a');
      link.href = channel.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = channel.label;
      link.className = 'app-nav-item app-nav-official-channel';
      link.dataset.officialChannelLink = channel.id;
      link.dataset.channel = channel.id;
      link.dataset.menuKey = `public.${channel.id}`;
      link.setAttribute('aria-label', `${channel.label} 새 탭에서 열기`);
      return link;
    });
  }

  function masterMenuItems() {
    const registry = window.TaejangPlatformNavigationRegistry;
    return [
      { key:'logistics.manage', label:'물류 관리', run:async () => {
        await import('/app/assets/logistics.js');
        return window.TaejangLogistics.open();
      } },
      { key: 'dashboard', label: '대시보드', run: goDashboard, current: true },
      { key:'erp.updates', label:'ERP 업데이트', run:async () => {
        const updates = await import('/app/assets/erp-update-center.mjs');
        await updates.mountUpdateCenter(el('dashboard-main'));
      } },
      { key:'employee.support_assignments', label:'근로지원인 매칭', run:() => {
        if (featureUnavailable('employee-management', '근로지원인 매칭')) return;
        window.TaejangEmployeeManagement?.openSupportWorkspace();
      } },
      { key:'daily_work.manage', label:'일일 업무일지', run:async () => {
        const daily = await import('/app/assets/daily-work-log.mjs');
        window.TaejangDailyWork = daily;
        daily.mountDailyWork(el('dashboard-main'));
      } },
      {
        key: 'employee.manage', label: '직원 관리',
        run: () => openEmployee('existing'),
        dataKey: 'employee-management'
      },
      {
        key: 'employee.organization', label: '조직도',
        run: () => {
          if (featureUnavailable('employee-organization', '조직도')) return;
          const root = text('section', '', 'dashboard-section employee-organization');
          el('dashboard-main').replaceChildren(root);
          return window.TaejangEmployeeOrganization.open(root, () => openView('dashboard', 'push'), '대시보드로');
        }
      },
      {
        key: 'leave.manage', label: '연차 관리',
        run: (_address, employee) => { if (!featureUnavailable('employee-leave', '연차 관리 기능')) window.TaejangEmployeeLeave?.open(employee?.id); }
      },
      {
        key: 'employee.new', label: '신규 직원 등록',
        run: () => openEmployee('new'),
        dataKey: 'employee-new'
      },
      {
        key: 'account.approval', label: '가입 승인',
        run: openSignupApproval,
        dataKey: 'account-approval'
      },
      {
        key: 'promotion.write',
        label: '홍보 글 작성',
        run: openPromotionWrite,
        dataKey: 'promotion-write'
      },
      {
        key: 'promotion.revision',
        label: '보완 요청받은 글',
        run: () => openPromotion('revision'),
        dataKey: 'promotion-returned'
      },
      {
        key: 'promotion.sent',
        label: '보낸 글',
        run: openSentPromotion
      },
      {
        key: 'promotion.review',
        label: '홍보 검토',
        run: () => openPromotion('review')
      },
      {
        key: 'promotion.publication',
        label: '발행 관리',
        run: () => openPromotion('publication')
      },
      {
        key: 'promotion.existing',
        label: '공개 홍보글 관리',
        run: openExistingPromotion
      },
      {
        key: 'notice.manage',
        label: '공지 관리',
        run: () => openPanel('notice-admin-panel', 'manage')
      },
      {
        key: 'strategy.sites',
        label: '자동화 사이트 현황',
        run: async () => {
          const sites = await import('/app/assets/site-dashboard.mjs');
          return sites.mount(el('dashboard-main'), window.TaejangApp);
        }
      },
      {
        key: 'strategy.equity',
        label: '주주·지분 관리',
        run: () => window.TaejangMonthlyClientDocumentsLoader?.({ equityOnly: true })
      },
      {
        key: 'strategy.reports',
        label: '내 전략보고',
        run: async () => {
          const reports = await import('/app/assets/strategy-reports.mjs');
          window.TaejangStrategyReports = reports;
          return reports.mountStrategyReports(el('dashboard-main'));
        }
      },
      {
        key: 'daily_briefing.manage',
        label: '일일 브리핑',
        run: async () => {
          const briefing = await import('/app/assets/daily-briefing.mjs');
          window.TaejangDailyBriefing = briefing;
          return briefing.mountDailyBriefing(el('dashboard-main'));
        }
      },
      {
        key: 'crm.parent_pipeline',
        label: '모회사 유치 현황',
        run: async () => {
          const pipeline = await import('/app/assets/erp-parent-pipeline.mjs');
          window.TaejangParentPipeline = pipeline;
          return pipeline.mountParentPipeline(el('dashboard-main'));
        }
      },
      {
        key: 'erp_sales.manage',
        label: '기준정보·매출 관리',
        run: () => window.TaejangErpSalesLoader?.()
      },
      {
        key: 'erp_sales.quotation',
        label: '공용 견적서',
        run: async () => {
          const {mountGeneralQuotation} = await import('/app/assets/general-quotation.mjs');
          mountGeneralQuotation(el('dashboard-main'));
        }
      },
      {
        key: 'erp_sales.contracts',
        label: '계약·월 매출',
        run: () => window.TaejangErpSalesLoader?.('contracts')
      },
      {
        key: 'monthly_client_documents.manage',
        label: '용역 서류',
        run: address => {
          const params = new URL(address, location.origin).searchParams;
          return window.TaejangMonthlyClientDocumentsLoader?.({
            companyId: params.get('serviceCompany'), month: params.get('serviceMonth')
          });
        }
      },
      {
        key: 'attendance.view',
        label: '출근부',
        run: openAttendance
      },
      {
        key: 'attendance.correct',
        label: '근태 보정',
        run: openAttendanceCorrection
      },
      {
        key: 'payroll.manage',
        label: '근태·급여관리',
        run: () => window.TaejangMonthEndPayrollLoader?.(true)
      },
      {
        key: 'payslip.issue',
        label: '급여명세서',
        run: () => window.TaejangMonthEndPayrollLoader?.(false)
      },
    ].filter(item => {
      // Never expose an unregistered action if the registry fails to load.
      if (item.key === 'dashboard') return true;
      return registry?.availableToAccount(registry.byKey(item.key), window.TaejangApp);
    });
  }

  let activeView = null, openingView = false, pendingView = null, activeViewAddress = null, dashboardRender = null;
  function syncSettingsActionAvailability() {
    const action = document.querySelector('[data-platform-settings-action]');
    if (action) action.disabled = openingView;
  }
  const viewMenuKey = key => window.TaejangPlatformNavigationRegistry?.byKey(key)?.authorityKey || key;
  function viewUrl(key, serviceDocument) {
    const url = new URL(location.href);
    url.searchParams.set('view', key);
    url.searchParams.delete('compensation');
    url.searchParams.delete('serviceCompany');
    url.searchParams.delete('serviceMonth');
    url.searchParams.delete('billingStep');
    if (serviceDocument && (key === 'monthly_client_documents.manage'||key === 'erp_sales.contracts')) {
      if(key==='erp_sales.contracts')url.searchParams.set('billingStep',serviceDocument.step);
      url.searchParams.set('serviceCompany', serviceDocument.companyId);
      url.searchParams.set('serviceMonth', serviceDocument.month);
    }
    return url.pathname + url.search + url.hash;
  }
  // Capture populated values before editing. Replaced editors retire their changes.
  let originals = new WeakMap();
  const edited = new Set();
  function resetEdits() {
    originals = new WeakMap();
    edited.clear();
  }
  function fieldValue(field) {
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked;
    if (field.multiple && field.selectedOptions) return JSON.stringify(Array.from(field.selectedOptions, option => option.value));
    return field.value;
  }
  const queryControls = [
    'input[type="search"]', 'form[role~="search"]', '.employee-filters', '.employee-field-audit-filters',
    '.org-filters', '.attendance-toolbar', '.attendance-ledger-controls', '.attendance-correction-toolbar',
    '.platform-settings-role-select'
  ].join(',');
  function editable(field) {
    return activeView && field.matches?.('input, select, textarea') && !field.closest(queryControls)
      && (document.querySelector('.app-workspace') || el('dashboard-main'))?.contains(field);
  }
  function rememberField({ target }) {
    if (editable(target) && !originals.has(target)) originals.set(target, fieldValue(target));
  }
  function recordEdit({ target }) {
    if (!editable(target)) return;
    if (!originals.has(target)) {
      originals.set(target, ['checkbox', 'radio'].includes(target.type) ? target.defaultChecked : target.defaultValue);
    }
    edited.add(target);
  }
  function hasFieldChanges(scope) {
    for (const field of edited) {
      if (!field.isConnected) { edited.delete(field); continue; }
      if (scope && !scope.contains(field)) continue;
      if (!field.closest('dialog:not([open])') && originals.get(field) !== fieldValue(field)) return true;
    }
    return false;
  }
  function currentViewDirty() {
    if (activeView === 'settings' && window.TaejangPlatformUiSettings?.hasUnsavedChanges?.()) return true;
    if(window.TaejangEmployeeCalendar?.hasUnsavedChanges?.())return true;
    if(activeView === 'strategy.equity')return window.MonthlyClientDocuments?.equityDirty?.() ?? false;
    if(activeView === 'monthly_client_documents.manage')return window.MonthlyClientDocuments?.hasUnsavedChanges?.() ?? hasFieldChanges();
    if(activeView === 'payroll.manage')return window.TaejangMonthEndPayroll?.hasUnsavedChanges?.() ?? hasFieldChanges();
    if(activeView === 'crm.parent_pipeline')return window.TaejangParentPipeline?.hasUnsavedChanges?.() ?? false;
    if(activeView === 'daily_work.manage')return window.TaejangDailyWork?.dailyWorkDirty?.() ?? hasFieldChanges();
    if(activeView === 'daily_briefing.manage')return window.TaejangDailyBriefing?.briefingDirty?.() ?? hasFieldChanges();
    if(activeView === 'strategy.reports')return window.TaejangStrategyReports?.strategyReportsDirty?.() ?? hasFieldChanges();
    if(activeView === 'logistics.manage')return window.TaejangLogistics?.hasUnsavedChanges?.() ?? hasFieldChanges();
    return activeView === 'erp_sales.manage' || activeView === 'erp_sales.contracts'
      ? (window.TaejangErpSales?.hasUnsavedChanges?.() ?? hasFieldChanges()) : hasFieldChanges();
  }
  function mayLeaveView() {
    if (window.confirm('저장하지 않은 입력이 있을 수 있습니다. 현재 화면을 떠날까요?')) return true;
    if (activeViewAddress && currentAddress() !== activeViewAddress) {
      history.pushState({taejangMenuView:true}, '', activeViewAddress);
    }
    return false;
  }
  const sidebarKey = key => window.TaejangPlatformNavigationRegistry?.byKey?.(key)?.sidebarParent || key;
  function canOpenEmployeeAction(key) {
    if (key === 'account.approval' && !window.TaejangApp.can?.('employee.onboard')) return false;
    const allowed = roleAllows({ key }, window.TaejangApp.getRoute());
    return window.TaejangMenuAuthority?.allowed(key, allowed) ?? allowed;
  }

  // A delegated action does not grant access to the personnel directory.
  function appendLimitedEmployeeActions(intro) {
    if (canOpenEmployeeAction('employee.manage')) return;
    const actions = (window.TaejangPlatformNavigationRegistry?.items?.() || [])
      .filter(item => item.sidebarParent === 'employee.manage' && canOpenEmployeeAction(item.key));
    if (!actions.length) return;
    const group = text('section', '', 'employee-toolbar');
    group.append(text('h2', '직원 관리'));
    for (const item of actions) {
      group.append(button(item.label, () => openView(item.key, 'push')));
    }
    intro.after(group);
  }

  function selectView(key, title) {
    if (!key || el('erp-manual')?.dataset.view !== key) closeManual();
    const search = el('menu-search');
    if (search?.value) {
      search.value = '';
      search.dispatchEvent(new Event('input'));
    }
    const settings = document.querySelector('[data-platform-settings-action]');
    if (key === 'settings') settings?.setAttribute('aria-current', 'page');
    else settings?.removeAttribute('aria-current');
    document.querySelectorAll('#app-nav [data-menu-key]').forEach(node => {
      if (node.dataset.menuKey === sidebarKey(key)) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    });
    if (el('desktop-page-title')) el('desktop-page-title').textContent = title;
  }
  function focusView() {
    const title = el('desktop-page-title');
    if (title) {
      title.tabIndex = -1;
      title.focus?.();
    }
    if (!title || document.activeElement !== title) el('dashboard-main')?.focus?.();
  }
  function currentAddress() { return location.pathname + location.search + location.hash; }
  async function openView(key, historyMode = 'none', serviceDocument, employee) {
    closeManual();
    if (!window.TaejangApp?.getRoute?.()) return;
    const address = historyMode === 'push' ? viewUrl(key, serviceDocument) : currentAddress();
    if (openingView) {
      // The most recent click or history move wins. Do not start overlapping
      // feature renders, since they share the same workspace surface.
      pendingView = { key, historyMode, serviceDocument, address, employee };
      return;
    }
    await navigateView({ key, historyMode, serviceDocument, address, employee });
  }
  function roleAllows(item, role) {
    const registry = window.TaejangPlatformNavigationRegistry;
    return item?.key === 'dashboard' || Boolean(item && registry?.roleAllows(registry.byKey(item.key), role, window.TaejangApp));
  }
  function showAccessNotice(message, retry) {
    const notice = text('section', '', 'dashboard-section');
    notice.setAttribute('role', 'status');
    notice.append(text('h2', message));
    const actions = text('div', '', 'quick-links');
    if (retry) {
      const retryButton = button('다시 시도', retry);
      retryButton.classList.remove('button-quiet');
      actions.append(retryButton);
    }
    actions.append(button('대시보드로', () => openView('dashboard', 'push')));
    notice.append(actions);
    el('dashboard-main').replaceChildren(notice);
  }
  const accessUnavailable = '일시적으로 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  function clearCompensationLink() {
    const url = new URL(location.href);
    if (!url.searchParams.has('compensation')) return;
    url.searchParams.delete('compensation');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  function showRevokedView(key) {
    clearCompensationLink();
    if (key === 'payroll.manage' || key === 'payslip.issue') window.TaejangMonthEndPayroll?.close();
    activeView = null;
    activeViewAddress = null;
    resetEdits();
    window.TaejangAppWorkspaceSurface?.showDashboard?.();
    selectView(null, '업무 접근 안내');
    if (window.TaejangMenuAuthority?.getSnapshot?.()?.unavailable) {
      showAccessNotice(accessUnavailable, () => openView(key));
    } else {
      showAccessNotice('이 메뉴의 접근 권한이 변경되었습니다.');
    }
  }
  async function navigateView({ key, historyMode, serviceDocument, address, employee }) {
    const leaveBilling = key==='erp_sales.contracts' && !serviceDocument && historyMode==='push'
      && new URL(activeViewAddress||location.href,location.origin).searchParams.has('billingStep');
    const leaveCompensation = historyMode === 'push' && key === activeView
      && new URL(activeViewAddress || location.href, location.origin).searchParams.has('compensation');
    if (!leaveBilling && !leaveCompensation && key === activeView && (!serviceDocument && historyMode !== 'pop' || address === activeViewAddress)) {
      closeSidebar();
      focusView();
      if (historyMode === 'push' && activeViewAddress && currentAddress() !== activeViewAddress) {
        history.pushState({taejangMenuView:true}, '', activeViewAddress);
      }
      return;
    }
    const dirtyAtStart = currentViewDirty();
    if (dirtyAtStart && !mayLeaveView()) return;
    const settings = key === 'settings';
    const item = settings
      ? { label: settingsTitle, run: () => { document.dispatchEvent(new CustomEvent('taejang-open-platform-settings')); } }
      : masterMenuItems().find(candidate => candidate.key === key && candidate.run);
    const registryItem = window.TaejangPlatformNavigationRegistry?.byKey(key);
    const role = window.TaejangApp.getRoute();
    const app = window.TaejangApp;
    const checkRole = () => roleAllows(item, role);
    const progress = el('menu-loading-status');
    let committed = false;
    openingView = true;
    syncSettingsActionAvailability();
    try {
      if (progress) progress.textContent = '화면을 여는 중…';
      const allowed = settings ? canOpenSettings() : item && (window.TaejangMenuAuthority
        ? await window.TaejangMenuAuthority.beforeOpen(viewMenuKey(key), checkRole(), checkRole) : checkRole());
      if (pendingView || app !== window.TaejangApp || role !== app.getRoute()) return;
      // The previous form remains interactive during the authority request.
      if (!dirtyAtStart && currentViewDirty() && !mayLeaveView()) return;
      if (historyMode === 'push' && currentAddress() !== address) history.pushState({taejangMenuView:true}, '', address);
      if (!allowed) clearCompensationLink();
      if (activeView === 'settings') window.TaejangPlatformUiSettings?.leaveSettings?.();
      if (activeView === 'payroll.manage' || activeView === 'payslip.issue') window.TaejangMonthEndPayroll?.close();
      closeSidebar();
      const main = el('dashboard-main');
      // Retire the previous view before showing/selecting the next. In
      // particular, an ignored/cancelled click must never reset this surface.
      main.replaceChildren();
      window.TaejangAppWorkspaceSurface?.showDashboard?.();
      resetEdits();
      // A denied URL is not a mounted view. Never suppress its first allowed click.
      activeView = allowed ? key : null;
      activeViewAddress = allowed ? address : null;
      committed = true;
      const title = allowed ? (registryItem?.roleLabels?.[role] || registryItem?.label || item.label) : '업무 접근 안내';
      selectView(activeView, title);
      if (!allowed) {
        showAccessNotice(item ? '이 화면에 접근할 권한이 없습니다.' : '찾을 수 없는 업무 주소입니다.');
      } else {
        await item.run(address, employee);
        if (app !== window.TaejangApp) return;
        if (activeView === key) selectView(key, title);
        else if (!activeView) showRevokedView(key);
      }
    } catch {
      if (app !== window.TaejangApp) return;
      if (!pendingView || committed) {
        activeView = null;
        activeViewAddress = null;
        resetEdits();
        window.TaejangAppWorkspaceSurface?.showDashboard?.();
        selectView(null, '업무 접근 안내');
        showAccessNotice(committed ? '화면을 불러오지 못했습니다.' : accessUnavailable,
          () => openView(key, historyMode, serviceDocument));
      }
    } finally {
      if (committed && !pendingView && app === window.TaejangApp) focusView();
      if (progress) progress.textContent = '';
      openingView = false;
      syncSettingsActionAvailability();
      const next = pendingView;
      pendingView = null;
      if (next) await navigateView(next);
    }
  }
  for (const event of ['focusin', 'pointerdown', 'beforeinput']) document.addEventListener(event, rememberField, true);
  for (const event of ['input', 'change']) document.addEventListener(event, recordEdit, true);
  document.addEventListener('reset', event => {
    queueMicrotask(() => {
      if (event.defaultPrevented) return;
      for (const field of event.target.elements) {
        edited.delete(field);
        originals.delete(field);
      }
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    if (event.target === el('desktop-page-title') || event.target === el('dashboard-main')) {
      const menu = document.querySelector('#app-nav [aria-current="page"]');
      const toggle = el('sidebar-toggle');
      const target = toggle?.getClientRects().length ? toggle : menu?.getClientRects().length ? menu : el('menu-search');
      target?.focus();
    } else if (event.target.closest?.('#app-sidebar') && el('desktop-app-shell')?.classList.contains('sidebar-open')) {
      closeSidebar();
      el('sidebar-toggle')?.focus();
    }
  });
  window.addEventListener('beforeunload', event => { if (currentViewDirty()) { event.preventDefault(); event.returnValue = ''; } });
  document.addEventListener('taejang-open-service-sales', event => {
    const {companyId,month,step}=event.detail||{};
    if(![4,5].includes(step)||typeof companyId!=='string'||!/^[a-z0-9-]{1,80}$/.test(companyId)||
      typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return;
    void openView('erp_sales.contracts','push',{companyId,month,step});
  });
  document.addEventListener('taejang-open-service-documents', event => {
    const { companyId, month } = event.detail || {};
    if (typeof companyId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(companyId)
        || typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    void openView('monthly_client_documents.manage', 'push', { companyId, month });
  });
  document.addEventListener('taejang-open-payroll', () => void openView('payroll.manage', 'push'));
  window.addEventListener('popstate', () => openView(new URL(location.href).searchParams.get('view') || 'dashboard', 'pop'));

  function bindCompactMenu(shell) {
    const sidebar = el('app-sidebar'), nav = el('app-nav'), search = el('menu-search');
    if (!sidebar || !nav || !search || !window.matchMedia) return;
    const desktop = window.matchMedia('(min-width:901px)');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'sidebar-size';
    toggle.setAttribute('aria-controls', 'app-nav');
    sidebar.insertBefore(toggle, sidebar.querySelector('.menu-search'));

    function setCompact(compact) {
      shell.classList.toggle('menu-compact', compact);
      toggle.setAttribute('aria-expanded', String(!compact));
      toggle.title = compact ? '전체 메뉴 펼치기' : '카테고리만 보기';
      toggle.setAttribute('aria-label', toggle.title);
      toggle.textContent = desktop.matches ? (compact ? '»' : '«') : (compact ? '전체 메뉴' : '카테고리만 보기');
      if (compact) {
        sidebar.scrollTop = 0;
        const home = nav.querySelector('[data-menu-key=dashboard]');
        if (home) home.title = home.textContent.trim();
        const current = nav.querySelector('[aria-current=page]')?.dataset.navSection;
        nav.querySelectorAll('[data-section-key]').forEach(group => {
          group.classList.toggle('current-category', group.dataset.sectionKey === current);
        });
      }
    }
    setCompact(false);
    desktop.addEventListener('change', () => setCompact(false));
    toggle.addEventListener('click', () => setCompact(!shell.classList.contains('menu-compact')));
    search.addEventListener('input', () => setCompact(false));
    nav.addEventListener('click', event => {
      if (event.target.closest('[data-menu-key]')) setCompact(false);
      const group = event.target.closest('[data-nav-section-toggle]');
      if (!group || !shell.classList.contains('menu-compact')) return;
      setCompact(false);
      // An already open section should stay open. Closed ones use the existing handler.
      if (group.getAttribute('aria-expanded') !== 'false') event.stopPropagation();
      group.focus({preventScroll:true});
      group.scrollIntoView({block:'center'});
    }, true);
    const edit = new MutationObserver(() => {
      toggle.hidden = nav.dataset.layoutEditing === '1';
      if (toggle.hidden) setCompact(false);
    });
    edit.observe(nav, {attributes:true, attributeFilter:['data-layout-editing']});
  }

  function bindMenuSearch() {
    const input = el('menu-search');
    const nav = el('app-nav');
    if (!input || !nav) return;
    const normalize = value => value.replace(/[\s·]+/g, '').toLowerCase();
    function filter() {
      const query = normalize(input.value);
      const sections = new Set();
      let count = 0, folded = false, result;
      for (const link of nav.querySelectorAll('[data-menu-key]')) {
        const section = link.dataset.navSection;
        const collapsed = link.dataset.sectionCollapsed === '1';
        const available = (!link.hidden || collapsed) && !link.dataset.capabilityDenied
          && link.dataset.roleHidden !== '1' && link.dataset.navSuppressed !== '1';
        const match = available && normalize(link.textContent).includes(query);
        link.classList.toggle('menu-filtered', Boolean(query && !match));
        if (match) {
          count++;
          result = link;
          sections.add(section);
          folded ||= collapsed;
        }
      }
      for (const group of nav.querySelectorAll('[data-nav-section-toggle]')) {
        group.classList.toggle('menu-filtered', Boolean(query && !sections.has(group.dataset.sectionKey)));
      }
      const single = query && count === 1 && !folded && result.dataset.dashboardView === '1' && !result.hidden
        && result.getAttribute('aria-disabled') !== 'true' && result.getClientRects().length;
      el('menu-search-status').textContent = !query ? '' : !count ? '일치하는 메뉴가 없습니다.'
        : folded ? '접힌 항목을 펼쳐 확인하세요.' : single ? 'Enter로 열기' : '검색 결과 ' + count + '개';
      return single ? result : null;
    }
    input.addEventListener('input', filter);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing && !event.repeat) {
        event.preventDefault();
        filter()?.click();
      }
      if (event.key === 'Escape' && input.value) {
        event.preventDefault();
        event.stopPropagation();
        input.value = '';
        filter();
      }
    });
    // Use only existing links. Never change visibility permissions or saved collapse state.
    new MutationObserver(() => { if (input.value) filter(); }).observe(nav, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'data-section-collapsed', 'data-role-hidden', 'data-capability-denied']
    });
  }

  function menu(_route) {
    const nav = el('app-nav');
    const focusedKey = nav.contains?.(document.activeElement) && document.activeElement?.dataset?.menuKey;
    nav.replaceChildren();

    masterMenuItems().forEach(item => {
      if (sidebarKey(item.key) !== item.key) return;
      const authority = window.TaejangMenuAuthority;
      if (authority?.allowed(viewMenuKey(item.key), true) === false) return;
      const delegated = authority?.delegated(viewMenuKey(item.key));
      // Deny stale capability contexts and role previews before rendering payroll links.
      if (!delegated && item.key === 'payroll.manage' && (_route !== 'operations_manager' || window.TaejangApp?.can?.('payroll.manage') !== true)) return;
      if (item.key === 'payslip.issue' && (_route !== 'promotion_lead' || window.TaejangApp?.can?.('payslip.issue') !== true)) return;
      const registry = window.TaejangPlatformNavigationRegistry;
      const registryItem = item.key ? registry?.byKey?.(item.key) : null;
      if (!delegated && registryItem && registry?.visibleForRole?.(registryItem, _route) === false) return;
      const label = registryItem?.roleLabels?.[_route] || registryItem?.label || item.label;
      const node = document.createElement('a');
      if (item.href) {
        node.href = item.href;
        node.textContent = label;
        if (item.newTab) {
          node.target = '_blank';
          node.rel = 'noopener noreferrer';
        }
      } else {
        node.href = viewUrl(item.key);
        node.dataset.dashboardView = '1';
        node.textContent = label;
        node.addEventListener('click', event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault(); event.stopImmediatePropagation(); openView(item.key, 'push');
        });
      }
      markMenuNode(node, item);
      if (item.key === sidebarKey(activeView)) node.setAttribute('aria-current', 'page');
      nav.append(node);
    });

    nav.append(...makeOfficialChannelLinks());
    if (focusedKey) {
      const restored = Array.from(nav.children).find(node => node.dataset.menuKey === focusedKey);
      (restored || el('menu-search'))?.focus?.({preventScroll:true});
    }
  }

  async function dashboardData(route) {
    const app = window.TaejangApp;
    let pending = successState([]);
    let promotion = successState(null);
    if (route === 'super_admin') {
      try { pending = successState(array(await app.rpc('list_pending_profiles'))); }
      catch (error) { pending = failedState(error); }
    }
    if (promotionWorkspaceRoles.has(route)) {
      try { promotion = successState(await app.rpc('get_my_promotion_workspace')); }
      catch (error) { promotion = failedState(error); }
    }
    return { pending, promotion };
  }
  // Planning dates only. The tax agent confirms applicability and any extensions.
  function appendTaxReminders(main) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
    const year = Number(today.slice(0, 4));
    const rows = [];
    function add(month, day, lead, title, action, internal = false) {
      const date = new Date(Date.UTC(year, month - 1, day));
      if (!internal) {
        while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
      }
      const left = (date.getTime() - Date.parse(today)) / 86400000;
      if (left < 0 || left > lead) return;
      const when = internal ? '사내 점검' : '예상 기한';
      const stage = left === 0 ? '오늘 확인' : left <= 3 ? 'D-' + left : '준비';
      const label = (date.getUTCMonth() + 1) + '/' + date.getUTCDate();
      rows.push({ left, heading: stage + ' · ' + title, body: when + ' ' + label + ' · ' + action });
    }

    if (today.slice(5) >= '12-15') {
      rows.push({ left: 99, heading: '연말정산 준비', body: '세무사와 간소화자료 제출 대상자, 필요한 기간과 전달일을 정하세요.' });
    }
    add(1, 31, 30, '연말정산 자료', '세무사가 요청한 대상자별 자료와 전달 여부를 확인하세요.', true);
    const febEnd = new Date(Date.UTC(year, 2, 0)).getUTCDate();
    add(2, febEnd, febEnd - 1, '연말정산 결과', '자료 제출 여부와 별개로 정산 대상자의 환급·추가납부액을 급여대장과 명세서에서 대조하세요.', true);
    add(3, 10, 10, '근로소득 지급명세서', '세무사에게 전년도 지급명세서 제출 여부를 확인하세요.');
    for (const month of [1, 4, 7, 10]) {
      const interim = month === 4 || month === 10;
      add(month, 25, 21, interim ? '부가세 예정신고·고지' : '부가세 확정신고',
        interim ? '예정신고 대상인지 고지서를 받아 납부하는지 세무사와 확인하세요.' :
          '매출·매입 증빙을 세무사에게 전달하고 신고 결과와 납부액을 확인하세요.');
    }
    add(3, 31, 33, '법인세 신고·납부', '결산 자료를 전달하고 예상 세액과 납부 자금을 확인하세요.');
    add(4, 30, 21, '법인지방소득세', '사업장별 신고와 납부 여부를 확인하세요.');
    add(8, 31, 21, '법인세 중간예납', '세무사와 중간예납 대상 여부와 금액을 확인하세요.');
    if (!rows.length) return;

    const section = text('section', '', 'management-attention-cards');
    section.setAttribute('aria-label', '세무 일정');
    const panel = text('article', '', 'dashboard-card');
    panel.append(text('h3', '세무 일정'));
    for (const row of rows.sort((a, b) => a.left - b.left)) {
      panel.append(text('strong', row.heading), text('p', row.body));
    }
    panel.append(text('small', '12월 결산 기준 · 공휴일과 기한 연장은 세무사 안내를 확인하세요.'));
    section.append(panel);
    main.append(section);
  }

  async function render() {
    const app = window.TaejangApp;
    const route = app?.getRoute?.();
    if (!route || (route === worker && !window.TaejangMenuAuthority?.hasDelegatedMenus())) return;
    const main = el('dashboard-main');
    const loading = text('p', '현재 정보를 불러오고 있습니다.', 'message');
    main.replaceChildren(loading);
    const { pending, promotion } = await dashboardData(route);
    // A different menu or a newer dashboard refresh owns the workspace now.
    if (loading.parentNode !== main || main !== el('dashboard-main')
      || app !== window.TaejangApp || route !== app.getRoute()) return;
    const [heading, copy] = routeCopy[route] || ['대시보드', '현재 사용할 수 있는 업무 정보를 확인하세요.'];
    setDashboardTopbar(route);
    main.replaceChildren();
    const intro = document.createElement('header'); intro.className = 'dashboard-intro dashboard-home-heading';
    intro.append(text('p', new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' }).format(new Date()).replace(/ ([월화수목금토일])$/, ' ($1)'), 'eyebrow'), text('h2', heading), text('p', copy));
    main.append(intro);
    appendLimitedEmployeeActions(intro);
    if (window.TaejangPlatformNavigationRegistry?.roleAllows(
      window.TaejangPlatformNavigationRegistry.byKey('erp.updates'),route,app)) {
      import('/app/assets/erp-update-center.mjs').then(mod=>mod.mountUpdateSummary(intro)).catch(()=>{});
    }
    if (["operations_manager","department_lead","promotion_lead","logistics_lead","field_lead","worker_support_lead"].includes(route)) {
      import("/app/assets/team-desk.mjs").then(mod => mod.mountDesk(intro)).catch(() => {
        if (intro.isConnected) intro.append(text("p","업무 현황을 불러오지 못했습니다.","message"));
      });
    }
    if (route === 'operations_manager' && !app.getAccessContext?.()?.role_simulation?.active) {
      appendTaxReminders(main);
    }
    // Optional personal reader has its own failure boundary; operations remain usable.
    const personal = document.createElement('section');
    main.append(personal);
    try { (window.TaejangEmployeeCalendar || window.TaejangPersonalWorklog)?.mount(personal); }
    catch { personal.replaceChildren(text('p', '개인 캘린더를 다시 확인해 주세요.', 'message')); }
    const grid = document.createElement('section'); grid.className = 'dashboard-grid'; grid.setAttribute('aria-label', '현재 업무 요약');

    if (['operations_manager', 'ceo', 'promotion_lead'].includes(route)) {
      const title = route === 'operations_manager' ? '중요 홍보 승인' : route === 'ceo' ? '홍보 상신 검토' : '홍보 검토 대기';
      const items = promotion.value?.review_items;
      if (promotion.status === 'success' && Array.isArray(items)) {
        grid.append(card(title, items.length ? '새로 올라온 글이 있습니다.' : '현재 검토 대기 안건이 없습니다.', {
          value: `${items.length}건`,
          action: { label: '홍보 검토 열기', run: () => openView('promotion.review', 'push') }
        }));
      } else {
        grid.append(card(title, '검토 건수를 확인하지 못했습니다.', {
          state: promotion.status === 'success' ? 'error' : promotion.status,
          action: { label: '홍보 검토 열기', run: () => openView('promotion.review', 'push') }
        }));
      }
    }
    if (route === 'promotion_lead') {
      grid.append(card('홍보자료 작성', '홍보 글을 작성합니다.', { action: { label: '홍보 작성 열기', run: () => openView('promotion.write', 'push') } }));
    }
    if (route === 'promotion_staff') {
      if (promotion.status === 'success' && Array.isArray(promotion.value?.my_items)) {
        const mine = array(promotion.value?.my_items);
        const revisionCount = mine.filter(item => item.lifecycle === 'needs_revision').length;
        grid.append(card(
          '보완 요청받은 글',
          revisionCount ? '운영팀장 검토에서 돌아온 글이 있습니다. 내용을 확인하고 수정한 뒤 다시 승인 요청하세요.' : '현재 보완 요청받은 글이 없습니다.',
          {
            value: `${revisionCount}건`,
            action: { label: '보완 글 확인', run: () => openView('promotion.revision', 'push') }
          }
        ));
      } else {
        grid.append(card('보완 요청받은 글', failureCopy(promotion.status, '보완 요청받은 글 정보'), { state: promotion.status === 'success' ? 'error' : promotion.status, action: { label: '다시 불러오기', run: goDashboard } }));
      }
      grid.append(card('홍보자료 작성', '태장 소식을 작성해 운영팀장에게 승인 요청합니다.', { action: { label: '새 태장 소식 작성', run: () => openView('promotion.write', 'push') } }));
    }
    if (route === 'super_admin') {
      if (pending.status === 'success') {
        grid.append(card('계정 승인 확인', pending.value.length ? '보호된 계정 승인 화면에서 확인하세요.' : '현재 승인 대기 항목이 없습니다.', { value: pending.value.length ? `${pending.value.length}건` : undefined, action: { label: '계정 승인 열기', run: () => { window.location.href = '../staff/?admin=1'; } } }));
      } else {
        grid.append(card('계정 승인 확인', failureCopy(pending.status, '승인 대기 정보'), { state: pending.status, action: { label: '다시 불러오기', run: goDashboard } }));
      }
    }

    main.append(grid);
  }
  function ensureHomepageAction() {
    const actions = document.querySelector('.app-user-actions');
    if (!actions || actions.querySelector('[data-homepage-action]')) return;
    const link = document.createElement('a');
    link.href = '../index.html'; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.className = 'button button-quiet'; link.textContent = '홈페이지'; link.dataset.homepageAction = '1';
    actions.insertBefore(link, el('desktop-logout-button'));
  }

  function canOpenSettings() {
    const app = window.TaejangApp;
    return app?.hasCapabilityContract?.()
      ? app.can?.('platform.navigation.manage') === true
      : app?.getRoute?.() === 'operations_manager';
  }
  function manualMenus() {
    const role = window.TaejangApp.getRoute();
    const menus = [];
    for (const item of masterMenuItems()) {
      const key = item.key;
      if (key === 'account.approval' && !window.TaejangApp.can?.('employee.onboard')) continue;
      const fallback = roleAllows(item, role);
      if (!(window.TaejangMenuAuthority?.allowed(viewMenuKey(key), fallback) ?? fallback)) continue;
      const entry = window.TaejangPlatformNavigationRegistry?.byKey(key);
      menus.push({ key, label: entry?.roleLabels?.[role] || entry?.label || item.label });
    }
    if (canOpenSettings()) menus.push({ key: 'settings', label: settingsTitle });
    return menus;
  }
  function closeManual() {
    if (el('erp-manual')?.open) el('erp-manual').close();
  }
  async function openManual() {
    const dialog = el('erp-manual');
    dialog.dataset.view = activeView || '';
    const search = el('erp-manual-search');
    dialog.onclose = () => {
      if (dialog.open) return;
      search.oninput = null;
      search.value = '';
      el('erp-manual-results').replaceChildren();
    };
    search.value = '';
    el('erp-manual-results').replaceChildren();
    el('erp-manual-status').textContent = '매뉴얼을 불러오는 중…';
    dialog.showModal();
    try {
      const { showManual } = await import('/app/assets/erp-manual.mjs');
      if (dialog.open) showManual(dialog, manualMenus(), activeView, key => openView(key, 'push'));
    } catch {
      el('erp-manual-status').textContent = '매뉴얼을 불러오지 못했습니다. 닫고 다시 열어 주세요.';
    }
  }
  function ensureSettingsAction() {
    const actions = document.querySelector('.app-user-actions');
    if (!actions) return;
    const current = actions.querySelector('[data-platform-settings-action]');
    const allowed = canOpenSettings();
    if (!allowed) {
      current?.remove();
      return;
    }
    if (current) return;
    const node = document.createElement('button');
    node.type = 'button';
    node.disabled = openingView;
    node.className = 'button button-quiet';
    node.textContent = settingsTitle;
    node.dataset.platformSettingsAction = '1';
    node.addEventListener('click', () => openView('settings', 'push'));
    actions.insertBefore(node, actions.querySelector('[data-homepage-action]') || el('desktop-logout-button'));
  }
  function bindBrandToDashboard() {
    document.querySelectorAll('.staff-brand, .app-logo').forEach(brand => {
      brand.href = viewUrl('dashboard'); brand.setAttribute('aria-label', '업무 대시보드로 이동');
      if (brand.dataset.dashboardBrandBound) return;
      brand.dataset.dashboardBrandBound = '1';
      brand.addEventListener('click', event => { event.preventDefault(); openView('dashboard', 'push'); });
    });
  }
  async function setup(event) {
    closeManual();
    el('worker-menu-status')?.remove();
    const route = event.detail.route; if (route === worker && !window.TaejangMenuAuthority?.hasDelegatedMenus()) return;
    el('desktop-app-shell').hidden = false;
    if (route === worker) {
      el('general-worker-board').hidden = true;
      document.body.classList.remove('general-worker-mode');
      document.body.classList.add('desktop-app-mode');
    }
    setDashboardTopbar(route);
    el('desktop-user-label').textContent = `${window.TaejangApp.getContext().display_name || '사용자'} · ${event.detail.label}`;
    menu(route);
    bindBrandToDashboard(); ensureHomepageAction(); ensureSettingsAction();
    const shell = el('desktop-app-shell');
    if (!shell.dataset.ready) {
      shell.dataset.ready = 'true';
      const toggle = el('sidebar-toggle'); toggle.addEventListener('click', () => { const open = shell.classList.toggle('sidebar-open'); toggle.setAttribute('aria-expanded', String(open)); toggle.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기'); });
      bindMenuSearch();
      el('erp-manual-open')?.addEventListener('click', openManual);
      window.addEventListener('pagehide', closeManual);
      bindCompactMenu(shell);
      el('sidebar-close')?.addEventListener('click', () => { closeSidebar(); toggle.focus(); });
      el('desktop-logout-button').addEventListener('click', () => el('logout-button').click());
    }
    activeView = null; activeViewAddress = null; resetEdits();
    // Allow all feature ready handlers and their microtasks to finish before restoring a deep link.
    await new Promise(resolve => window.setTimeout(resolve, 0));
    await openView(new URL(location.href).searchParams.get('view') || 'dashboard');
  }
  function refreshNavigation() {
    closeManual();
    const authority = window.TaejangMenuAuthority;
    const route = window.TaejangApp?.getRoute?.();
    if (!route) return;
    const previousView = activeView;
    if (activeView === 'settings') {
      if (!canOpenSettings()) showRevokedView(activeView);
    } else if (activeView) {
      const item = masterMenuItems().find(candidate => candidate.key === activeView);
      const allowed = roleAllows(item, route);
      if (!(authority?.allowed(viewMenuKey(activeView), allowed) ?? allowed)) showRevokedView(activeView);
    }
    if (route !== worker) menu(route);
    else if (authority?.hasDelegatedMenus()) {
      if (el('desktop-app-shell')?.hidden) void setup({ detail: { route, label: '허용된 업무' } });
      else menu(route);
    } else {
      el('app-nav')?.replaceChildren();
      if (el('desktop-app-shell')) el('desktop-app-shell').hidden = true;
      const board = el('general-worker-board');
      if (board) {
        board.hidden = false;
        // The administrator's access notice is inside the now hidden shell.
        if (previousView && !activeView) {
          const message = authority?.getSnapshot?.()?.unavailable ? accessUnavailable : '접근 권한을 다시 확인해 주세요.';
          const status = text('p', message, 'message error');
          status.id = 'worker-menu-status';
          status.setAttribute('role', 'status');
          el(status.id)?.remove();
          board.prepend(status);
        }
      }
      document.body.classList.add('general-worker-mode');
      document.body.classList.remove('desktop-app-mode');
    }
  }
  // Let each feature clear its own in-memory state before detaching its panel.
  document.addEventListener('taejang-menu-authority-changed', () => queueMicrotask(refreshNavigation));
  document.addEventListener('taejang-capabilities-ready', () => {
    if (el('desktop-app-shell')?.dataset.ready) queueMicrotask(refreshNavigation);
  });
  document.addEventListener('taejang-app-ready', setup);
  document.addEventListener('taejang-dashboard-refresh', () => {
    if (window.TaejangEmployeeCalendar?.hasUnsavedChanges?.()) return;
    dashboardRender = render();
  });
  function returnToDashboard() {
    // Employee home can temporarily cover a mounted dashboard. Refresh it
    // without duplicating history, but route a real view change normally.
    if (activeView === 'dashboard' && !openingView) return goDashboard();
    return openView('dashboard', 'push');
  }
  window.TaejangDashboard = { hasFieldChanges, render, dashboardData, classifyFailure, returnToDashboard, canOpenEmployeeAction, openMenu: key => openView(key, 'push'),
    // Only pass identifiers in memory. The destination applies its own roster permissions.
    openForEmployee: (key, id, number) => openView(key, 'push', undefined, { id, number }) };
})();
