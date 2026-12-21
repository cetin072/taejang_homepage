(() => {
  'use strict';

  const CARD_ORDER = {
    operations_manager: ['근태·급여관리', '가입 승인', '직원관리 요청', '중요 홍보 승인'],
    promotion_lead: ['팀 직원 관리', '홍보 검토 대기', '홍보자료 작성'],
    department_lead: ['팀 직원 관리'],
    field_lead: [],
    ceo: ['홍보 상신 검토'],
    super_admin: ['계정 승인 확인'],
    promotion_staff: ['보완 요청받은 글', '홍보자료 작성']
  };

  const OPERATIONS_DASHBOARD_HIDDEN = new Set(['오늘 출근부']);
  const PRIORITY_CARD_KEYS = Object.freeze({
    '근태·급여관리':'payroll.manage',
    '가입 승인':'account.approval',
    '신입 가입 승인':'account.approval',
    '직원관리 요청':'employee.manage',
    '팀 직원 관리':'employee.manage',
    '중요 홍보 승인':'promotion.review',
    '홍보 검토 대기':'promotion.review',
    '홍보자료 작성':'promotion.write',
    '보완 요청받은 글':'promotion.revision',
    '홍보 상신 검토':'promotion.review',
    '오늘 출근부':'attendance.view',
    '공지 등록':'notice.manage',
    '공지 관리':'notice.manage'
  });
  const DEFAULT_CARD_KEY_ORDER = Object.freeze({
    operations_manager: ['payroll.manage','account.approval','employee.manage','promotion.review'],
    promotion_lead: ['employee.manage','promotion.review','promotion.write','attendance.view'],
    department_lead: ['employee.manage','attendance.view'],
    field_lead: ['attendance.view'],
    ceo: ['promotion.review'],
    super_admin: ['account.approval'],
    promotion_staff: ['promotion.revision','promotion.write']
  });
  const rendering = new WeakSet();
  let scheduled = false;
  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const main = () => document.getElementById('dashboard-main');
  const el = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value !== undefined && value !== null) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  const button = (label, handler) => {
    const node = el('button', label, 'button button-quiet');
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  };

  function card(title, body, value, action) {
    const node = el('article', null, 'dashboard-card');
    node.dataset.priorityDashboardCard = title;
    node.dataset.dashboardCardKey = PRIORITY_CARD_KEYS[title] || `dashboard.${title}`;
    const pending = title === '직원관리 요청' && Boolean(value);
    if (pending) node.dataset.pending = '1';
    node.append(el('span', pending ? '처리 대기' : title === '근태·급여관리' ? '월말 업무' : '바로가기', 'status-label'), el('h3', title));
    if (value) node.append(el('p', value, 'dashboard-value'));
    node.append(el('p', body));
    if (action) node.append(button(action.label, action.run));
    return node;
  }

  function titleOf(node) { return node.querySelector('h3')?.textContent?.trim() || ''; }
  function normalizeCardKey(value) {
    return window.TaejangPlatformUiSettings?.normalizeDashboardKey?.(value) || value || '';
  }
  function cardKey(node) {
    const title = node.dataset?.priorityDashboardCard || titleOf(node);
    const raw = node.dataset?.dashboardCardKey
      || (node.dataset?.attendanceCard ? 'attendance.view' : null)
      || (node.dataset?.phaseCAccountApprovalCard ? 'account.approval' : null)
      || PRIORITY_CARD_KEYS[title]
      || title;
    const key = normalizeCardKey(raw);
    if (key) node.dataset.dashboardCardKey = key;
    return key || '';
  }

  function navigationNodeForKey(key) {
    return [...document.querySelectorAll('#app-nav [data-menu-key]')]
      .find(node => node.dataset.menuKey === key) || null;
  }

  function cardAllowed(item, node) {
    const registry = window.TaejangPlatformNavigationRegistry;
    if (!item?.section || item.public || !registry.availableToAccount(item, app())) return false;
    const allowed = registry.roleAllows(item, route(), app());
    const authority = window.TaejangMenuAuthority;
    if (!(authority?.allowed(item.authorityKey || item.key, allowed) ?? allowed)) return false;
    // A missing link while the sidebar loads is not a denial. A collapsed
    // category also keeps its shortcuts. Explicit display restrictions win.
    return !node?.dataset.capabilityDenied && node?.dataset.roleHidden !== '1' && node?.dataset.navSuppressed !== '1';
  }

  function availableCardItems() {
    const registry = window.TaejangPlatformNavigationRegistry;
    if (!registry?.items) return [];
    const links = new Map([...document.querySelectorAll('#app-nav [data-menu-key]')].map(node => [node.dataset.menuKey, node]));
    return registry.items().filter(item => cardAllowed(item, links.get(item.key)));
  }

  function openNavigationKey(key) {
    const node = navigationNodeForKey(key);
    if (!node || !cardAllowed(window.TaejangPlatformNavigationRegistry?.byKey(key), node)) return;
    if (node.dataset.dashboardView === '1') {
      node.click();
      return;
    }
    if (node.tagName === 'A') {
      if (node.target === '_blank') window.open(node.href, '_blank', 'noopener,noreferrer');
      else window.location.href = node.href;
      return;
    }
    node.click();
  }

  function shortcutCard(item) {
    const node = card(
      item.label,
      `${item.label} 기능을 대시보드에서 바로 엽니다.`,
      undefined,
      { label: `${item.label} 열기`, run: () => openNavigationKey(item.key) }
    );
    node.dataset.dashboardCardKey = item.key;
    node.dataset.dashboardShortcutCard = '1';
    const status = node.querySelector('.status-label');
    if (status) status.textContent = '바로가기';
    return node;
  }

  function addCardByKey(key, targetGrid = null) {
    const grid = targetGrid || main()?.querySelector('.dashboard-grid');
    if (!grid) return null;
    const normalized = normalizeCardKey(key);
    const existing = [...grid.children].find(node => cardKey(node) === normalized);
    if (existing) return existing;
    const item = window.TaejangPlatformNavigationRegistry?.byKey(normalized);
    if (!cardAllowed(item, navigationNodeForKey(normalized))) return null;
    const node = shortcutCard(item);
    grid.append(node);
    return node;
  }

  function mergeSavedOrder(saved, master) {
    const result = [...new Set((saved || []).filter(key => master.includes(key)))];
    master.forEach(key => {
      if (result.includes(key)) return;
      const masterIndex = master.indexOf(key);
      const previous = [...master.slice(0, masterIndex)].reverse().find(item => result.includes(item));
      const next = master.slice(masterIndex + 1).find(item => result.includes(item));
      if (previous) result.splice(result.indexOf(previous) + 1, 0, key);
      else if (next) result.splice(result.indexOf(next), 0, key);
      else result.push(key);
    });
    return result;
  }

  function defaultCardKeyOrder(currentRoute, visibleKeys = []) {
    const defaults = DEFAULT_CARD_KEY_ORDER[currentRoute] || [];
    return [...defaults.filter(key => visibleKeys.includes(key)), ...visibleKeys.filter(key => !defaults.includes(key))];
  }

  function removeLowPriorityOperationsCards(currentRoute, grid) {
    if (currentRoute !== 'operations_manager') return;
    const settings = window.TaejangPlatformUiSettings;
    const customized = Boolean(settings?.isDashboardCustomized?.());
    const selected = new Set(settings?.getDashboardOrder?.() || []);
    [...grid.children].forEach(node => {
      if (!OPERATIONS_DASHBOARD_HIDDEN.has(titleOf(node))) return;
      if (customized && selected.has(cardKey(node))) return;
      node.remove();
    });
  }

  function canAddSummaryCard(currentRoute, grid, key) {
    const settings = window.TaejangPlatformUiSettings;
    if (window.TaejangMenuAuthority?.allowed(key, true) === false) return false;
    if (!grid.isConnected || grid.dataset.layoutEditing === '1' || settings?.isDashboardEditing?.()) return false;
    return currentRoute !== 'operations_manager' || !settings?.isDashboardCustomized?.()
      || (settings.getDashboardOrder?.() || []).map(normalizeCardKey).includes(key);
  }

  function addPayrollCard(currentRoute, grid) {
    if (currentRoute !== 'operations_manager' || !canAddSummaryCard(currentRoute, grid, 'payroll.manage')
      || [...grid.children].some(node => cardKey(node) === 'payroll.manage')) return;
    grid.append(card(
      '근태·급여관리',
      '초안 작성, 세무 회신 대조, 직원 명세서 교부를 진행합니다.',
      undefined,
      {
        label: '근태·급여관리 열기',
        run: () => document.dispatchEvent(new CustomEvent('taejang-open-payroll'))
      }
    ));
  }

  const checkedEmployeeCards = new WeakSet();

  async function openEmployeeRequests() {
    await window.TaejangDashboard.openMenu('employee.manage');
    const review = main()?.querySelector('[data-employee-requests]');
    if (!review) return;
    review.open = true;
    review.querySelector('summary').focus({ preventScroll: true });
    review.scrollIntoView({ block: 'center' });
  }

  async function addEmployeeCard(currentRoute, grid) {
    if (!['operations_manager', 'promotion_lead', 'department_lead'].includes(currentRoute)
      || !canAddSummaryCard(currentRoute, grid, 'employee.manage')) return;
    if (checkedEmployeeCards.has(grid) || [...grid.children].some(node => cardKey(node) === 'employee.manage')) return;
    try {
      const context = await app().rpc('get_employee_management_context');
      if (!Array.isArray(context?.change_requests)) throw new Error('Invalid employee request list');
      const requests = context.change_requests;
      const contacts = context.self_service_contact_requests ?? [];
      if (!Array.isArray(contacts)) throw new Error('Invalid contact request list');
      const count = requests.length + (currentRoute === 'operations_manager' ? contacts.length : 0);
      if (currentRoute === 'operations_manager' && !count) { checkedEmployeeCards.add(grid); return; }
      const title = currentRoute === 'operations_manager' ? '직원관리 요청' : '팀 직원 관리';
      const body = currentRoute === 'operations_manager'
        ? `등록·수정 ${requests.length}건 · 연락처 변경 ${contacts.length}건`
        : (requests.length ? '내가 보낸 직원 등록·수정 요청 상태를 확인하세요.' : '우리 팀 직원정보와 필요한 변경 요청을 관리합니다.');
      const value = count ? `${count}건` : undefined;
      if (route() !== currentRoute || !canAddSummaryCard(currentRoute, grid, 'employee.manage')) return;
      grid.append(card(title, body, value, {
        label: count ? '요청 목록 보기' : '팀 직원 관리 열기',
        run: count ? openEmployeeRequests : () => window.TaejangDashboard.openMenu('employee.manage')
      }));
    } catch {
      if (route() !== currentRoute || !canAddSummaryCard(currentRoute, grid, 'employee.manage')) return;
      const warning = card(currentRoute === 'operations_manager' ? '직원관리 요청' : '팀 직원 관리', '요청 건수를 불러오지 못했습니다.', null, {
        label: '다시 조회',
        run: () => {
          warning.remove();
          scheduleSync(0);
        }
      });
      warning.dataset.state = 'error';
      warning.querySelector('.status-label').textContent = '조회 실패';
      warning.querySelector('button').setAttribute('aria-label', '직원관리 요청 다시 조회');
      warning.querySelector('p').setAttribute('role', 'status');
      grid.append(warning);
    }
  }

  function syncCustomizedOperationsCards(currentRoute, grid) {
    const settings = window.TaejangPlatformUiSettings;
    if (currentRoute !== 'operations_manager' || !settings?.isDashboardCustomized?.()) return;
    if (grid.dataset.layoutEditing === '1' || settings?.isDashboardEditing?.()) return;
    const allowedKeys = new Set(availableCardItems().map(item => item.key));
    const requested = [...new Set((settings.getDashboardOrder?.() || []).map(normalizeCardKey))];
    const selected = requested.filter(key => allowedKeys.has(key));
    // Fail open on presentation only: a transient capability/sidebar settle must
    // never turn a previously useful dashboard into an empty screen. Server-side
    // authorization still protects every destination.
    if (requested.length && !selected.length) return;
    const seen = new Set();
    [...grid.children].forEach(node => {
      const key = cardKey(node);
      if (!selected.includes(key) || seen.has(key)) {
        node.remove();
        return;
      }
      seen.add(key);
    });
    selected.forEach(key => {
      if (!seen.has(key)) {
        const node = addCardByKey(key, grid);
        if (node) seen.add(key);
      }
    });
  }

  function reorderCards(currentRoute, grid) {
    if (grid.dataset.layoutEditing === '1' || window.TaejangPlatformUiSettings?.isDashboardEditing?.()) return;
    const settings = window.TaejangPlatformUiSettings;
    const personal = settings?.getDashboardOrder?.() || [];
    const children = [...grid.children];
    const visibleKeys = children.map(cardKey);
    const master = defaultCardKeyOrder(currentRoute, visibleKeys);
    const customized = currentRoute === 'operations_manager' && Boolean(settings?.isDashboardCustomized?.());
    const order = customized ? personal : (personal.length ? mergeSavedOrder(personal, master) : master);
    const desired = [...children].sort((a, b) => {
      if (!customized && !personal.length) {
        const rank = node => node.dataset.pending === '1' ? 2 : node.dataset.state === 'error' ? 1 : 0;
        const priority = rank(b) - rank(a);
        if (priority) return priority;
      }
      const ai = order.indexOf(cardKey(a));
      const bi = order.indexOf(cardKey(b));
      const ap = ai < 0 ? 9000 : ai;
      const bp = bi < 0 ? 9000 : bi;
      return ap - bp || children.indexOf(a) - children.indexOf(b);
    });
    if (!desired.some((node, index) => children[index] !== node)) return;
    const fragment = document.createDocumentFragment();
    desired.forEach(node => fragment.append(node));
    grid.append(fragment);
  }

  // Mirror only the visible waiting cards, after personal ordering and permission filters.
  function showPendingLinks(target, grid) {
    const heading = target.querySelector('.dashboard-home-heading');
    if (!heading) return;
    const items = [...grid.children]
      .filter(node => node.dataset.pending === '1' && !node.hidden && node.getClientRects().length)
      .map(node => ({
        key: PRIORITY_CARD_KEYS[titleOf(node)] || cardKey(node),
        label: titleOf(node),
        value: node.querySelector('.dashboard-value')?.textContent || ''
      }))
      .filter(({key}) => {
        const link = navigationNodeForKey(key);
        return link && !link.dataset.capabilityDenied && link.dataset.roleHidden !== '1' && link.dataset.navSuppressed !== '1';
      });
    let links = target.querySelector('.dashboard-pending-links');
    if (!items.length) { links?.remove(); return; }
    const signature = JSON.stringify(items);
    if (links?.dataset.items === signature) return;
    if (!links) {
      links = el('nav', null, 'dashboard-pending-links');
      links.setAttribute('aria-label', '대기 업무 바로가기');
      heading.append(links);
    }
    links.dataset.items = signature;
    links.replaceChildren(el('strong', '처리 대기'), ...items.map(({key, label, value}) => {
      const link = button(label, key === 'employee.manage' ? openEmployeeRequests : () => window.TaejangDashboard.openMenu(key));
      link.append(el('b', value));
      return link;
    }));
  }

  async function sync() {
    scheduled = false;
    const currentRoute = route();
    const target = main();
    const grid = target?.querySelector('.dashboard-grid');
    const heading = target?.querySelector('.dashboard-intro h2')?.textContent || '';
    const specialDashboard = currentRoute === 'field_lead' || currentRoute === 'ceo';
    if (!currentRoute || !grid || rendering.has(grid) || (!heading.includes('대시보드') && !specialDashboard)) return;
    if (grid.dataset.layoutEditing === '1' || window.TaejangPlatformUiSettings?.isDashboardEditing?.()) return;
    window.TaejangManagementAttention?.mount(target);
    // Keep a slow request on a retired dashboard from blocking the new one.
    rendering.add(grid);
    try {
      removeLowPriorityOperationsCards(currentRoute, grid);
      addPayrollCard(currentRoute, grid);
      await addEmployeeCard(currentRoute, grid);
      if (grid.isConnected) {
        removeLowPriorityOperationsCards(currentRoute, grid);
        syncCustomizedOperationsCards(currentRoute, grid);
        reorderCards(currentRoute, grid);
        showPendingLinks(target, grid);
      }
    } finally { rendering.delete(grid); }
  }

  function scheduleSync(delay = 40) {
    if (scheduled) return;
    scheduled = true;
    setTimeout(sync, delay);
  }

  function bindObserver() {
    const target = main();
    if (!target || target.dataset.priorityCardsObserved) return;
    target.dataset.priorityCardsObserved = '1';
    new MutationObserver(() => scheduleSync()).observe(target, { childList: true, subtree: true });
  }

  document.addEventListener('taejang-app-ready', () => setTimeout(() => { bindObserver(); scheduleSync(); }, 260));
  function refreshCardAccess() {
    const grid = main()?.querySelector('.dashboard-grid');
    if (!grid) return;
    for (const node of grid.querySelectorAll('[data-priority-dashboard-card]')) {
      const key = cardKey(node);
      const item = window.TaejangPlatformNavigationRegistry?.byKey(key);
      if (node.dataset.dashboardShortcutCard === '1') {
        if (!cardAllowed(item, navigationNodeForKey(key))) node.remove();
      } else if (window.TaejangMenuAuthority?.allowed(key, true) === false) node.remove();
    }
    scheduleSync();
  }
  document.addEventListener('taejang-menu-authority-changed', refreshCardAccess);
  document.addEventListener('taejang-capabilities-ready', refreshCardAccess);
  document.addEventListener('taejang-dashboard-refresh', () => setTimeout(scheduleSync, 260));

  const start = () => bindObserver();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.TaejangDashboardPriorityCards = {
    sync,
    CARD_ORDER,
    DEFAULT_CARD_KEY_ORDER,
    defaultCardKeyOrder,
    OPERATIONS_DASHBOARD_HIDDEN,
    availableCardItems,
    addCardByKey
  };
})();
