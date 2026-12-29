const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadNavigationContract } = require('./helpers/navigation-contract.js');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app/assets/dashboard-shell.js'), 'utf8');
const navigationRegistry = fs.readFileSync(path.join(root, 'app/assets/platform-navigation-registry.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app/assets/app.js'), 'utf8');

test('only real operations managers can retain a single prospect UUID on an explicit compensation link', () => {
  const code = appSource.slice(appSource.indexOf('  function entrySearch('), appSource.indexOf('  async function renderEntry('));
  const entrySearch = vm.runInNewContext(code + '\nentrySearch', { URLSearchParams });
  const id = 'dfae1e90-2742-428b-8857-9acecb2f5b9a';
  const ops = 'operations_manager';
  for (const view of ['crm.parent_pipeline', 'erp_sales.manage']) {
    const base = '?view=' + view;
    const link = base + '&compensation=' + id;
    assert.equal(entrySearch(link + '&handoff=secret&next=external', null, ops), link);
    assert.equal(entrySearch(link, null, ops, true), base);
    assert.equal(entrySearch(link, null, 'super_admin'), base);
    assert.equal(entrySearch(link + '&compensation=' + id, null, ops), base);
    assert.equal(entrySearch(link + '&view=dashboard', null, ops), base);
    assert.equal(entrySearch(link + '%26extra', null, ops), base);
    assert.equal(entrySearch('?compensation=' + id, view, ops), base);
  }
  assert.equal(entrySearch('?view=erp_sales.contracts&compensation=' + id, null, ops), '?view=erp_sales.contracts');
});
const appIndex = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
const staffCss = fs.readFileSync(path.join(root, 'staff/assets/staff.css'), 'utf8');
const staffIndex = fs.readFileSync(path.join(root, 'staff/index.html'), 'utf8');
const dashboardCss = fs.readFileSync(path.join(root, 'app/assets/dashboard-shell.css'), 'utf8');
const accentCss = fs.readFileSync(path.join(root, 'app/assets/dashboard-accent-theme.css'), 'utf8');
const appUi = fs.readFileSync(path.join(root, 'app/assets/app-ui.js'), 'utf8');
const navPriority = fs.readFileSync(path.join(root, 'app/assets/role-navigation-priority.js'), 'utf8');
const dashboardPriority = fs.readFileSync(path.join(root, 'app/assets/dashboard-priority-cards.js'), 'utf8');
const officialChannels = fs.readFileSync(path.join(root, 'app/assets/official-channel-links.js'), 'utf8');
const officialChannelConfig = fs.readFileSync(path.join(root, 'app/assets/official-channel-config.js'), 'utf8');
const accountApproval = fs.readFileSync(path.join(root, 'app/assets/phase-c-account-approval.js'), 'utf8');
const signupRejection = fs.readFileSync(path.join(root, 'supabase/migrations/20260904121000_signup_rejection_soft_delete.sql'), 'utf8');
const attendanceAdmin = fs.readFileSync(path.join(root, 'app/assets/attendance-admin.js'), 'utf8');
const operationsWriter = fs.readFileSync(path.join(root, 'app/assets/operations-promotion-writer.js'), 'utf8');

class Hub {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatchEvent(event) {
    for (const listener of [...(this.listeners.get(event.type) || [])]) listener(event);
    return true;
  }
}
class Classes {
  constructor() { this.values = new Set(); }
  add(...values) { values.forEach(value => this.values.add(value)); }
  remove(...values) { values.forEach(value => this.values.delete(value)); }
  toggle(value) { if (this.values.has(value)) { this.values.delete(value); return false; } this.values.add(value); return true; }
}
function datasetKey(attribute) { return attribute.replace(/^data-/, '').replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()); }
class Element extends Hub {
  constructor(tag, id = null) { super(); this.tagName = tag.toUpperCase(); this.id = id; this.children = []; this.dataset = {}; this.attributes = {}; this.classList = new Classes(); this.className = ''; this.textContent = ''; this.hidden = false; this.parentNode = null; }
  append(...children) { for (const child of children) { if (child == null) continue; this.children.push(child); if (typeof child === 'object') child.parentNode = this; } }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  insertBefore(child, reference) { const index = this.children.indexOf(reference); if (index < 0) this.append(child); else { this.children.splice(index, 0, child); child.parentNode = this; } }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  querySelector(selector) { if (/^\[data-[a-z0-9-]+\]$/.test(selector)) { const key = datasetKey(selector.slice(1, -1)); return this.walk().find(node => node.dataset && Object.hasOwn(node.dataset, key)) || null; } return null; }
  *walk() { for (const child of this.children) { if (typeof child !== 'object') continue; yield child; yield* child.walk(); } }
  get childElementCount() { return this.children.filter(child => typeof child === 'object').length; }
  click() { this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopImmediatePropagation() {} }); }
}
class Document extends Hub {
  constructor() { super(); this.byId = new Map(); }
  make(tag, id) { const element = new Element(tag, id); if (id) this.byId.set(id, element); return element; }
  createElement(tag) { return new Element(tag); }
  getElementById(id) { return this.byId.get(id) || null; }
  querySelector(selector) { if (selector === '.app-user-actions') return this.getElementById('app-user-actions'); return null; }
  querySelectorAll(selector) { if (selector === '.staff-brand, .app-logo') return []; return []; }
}
class FakeCustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } }
function menuLabel(item) { return item.textContent; }
function menuLabels(nav) { return nav.children.map(menuLabel); }
function findMenu(nav, label) { return nav.children.find(item => menuLabel(item) === label); }
const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));

async function makeDashboard(route) {
  const document = new Document();
  const shell = document.make('section', 'desktop-app-shell');
  const nav = document.make('nav', 'app-nav');
  const actions = document.make('div', 'app-user-actions');
  const logout = document.make('button', 'desktop-logout-button'); actions.append(logout);
  document.make('button', 'logout-button'); document.make('button', 'sidebar-toggle');
  document.make('p', 'desktop-role-label'); document.make('h1', 'desktop-page-title'); document.make('span', 'desktop-user-label');
  const main = document.make('main', 'dashboard-main');
  const openedPanels = []; const openedPanelDetails = []; const promotionModes = []; const employeeViews = []; let approvalOpens = 0;
  document.addEventListener('taejang-open-app-panel', event => { openedPanels.push(event.detail.id); openedPanelDetails.push(event.detail); main.hidden = true; });
  document.addEventListener('taejang-dashboard-refresh', () => { main.hidden = false; });
  document.addEventListener('taejang-open-promotion-workspace', event => promotionModes.push(event.detail.mode));
  document.addEventListener('taejang-open-employee-management', event => employeeViews.push(event.detail?.view || 'existing'));
  document.addEventListener('taejang-open-account-approval', () => { approvalOpens += 1; });
  const window = {
    addEventListener() {}, setTimeout, fetch: async () => { throw new Error('Unexpected fixture fetch'); },
    TaejangApp: { hasCapabilityContract: () => true, can: () => true, getRoute: () => route, getContext: () => ({ display_name: 'QA 사용자', can_view_org_chart: route !== 'external_guide', can_view_sites: route === 'operations_manager', can_manage_shop_prices: route === 'operations_manager' }), rpc: async name => name === 'get_my_promotion_workspace' ? { review_items: [], my_items: [] } : [] },
    TaejangPromotionWorkspaceV2Api: { openPromotion: mode => promotionModes.push(mode) },
    TaejangEmployeeOrganization: { open: () => employeeViews.push('organization') },
    TaejangEmployeeManagement: { openEmployeeManagement: view => employeeViews.push(view || 'existing') },
    TaejangAccountApproval: { openAccountApproval: () => { approvalOpens += 1; } },
    TaejangFeatureHealth: { hasFailed: () => false, showFailure() {} },
    location: { href: '' }
  };
  const sandbox = { location: {href:'https://fixture.test/app/'}, URL, history: {pushState(){}}, window, document, CustomEvent: FakeCustomEvent, Intl, Date, Set, Array, Promise, console };
  vm.runInNewContext(navigationRegistry, sandbox, { filename: 'platform-navigation-registry.js' });
  vm.runInNewContext(officialChannelConfig, sandbox, { filename: 'official-channel-config.js' });
  vm.runInNewContext(source, sandbox, { filename: 'dashboard-shell.js' });
  document.dispatchEvent(new FakeCustomEvent('taejang-app-ready', { detail: { route, label: route } }));
  await nextTurn();
  return { document, shell, nav, main, openedPanels, openedPanelDetails, promotionModes, employeeViews, getApprovalOpens: () => approvalOpens, window };
}

function assertOrdered(text, labels) {
  let previous = -1;
  for (const label of labels) {
    const index = text.indexOf(`'${label}'`, previous + 1);
    assert.ok(index > previous, `${label} should appear after the previous role menu entry`);
    previous = index;
  }
}

test('quiet buttons retain a contrasting text color on hover, press and keyboard focus', () => {
  assert.match(staffCss, /\.button-quiet:hover, \.button-quiet:active, \.button-quiet:focus-visible\s*\{[^}]*color:\s*var\(--brand-dark\)/s);
});

test('sidebar has explicit readable default, active, hover and checking colors', () => {
  assert.match(dashboardCss, /--sidebar-text:\s*#f6f4ea/);
  assert.match(dashboardCss, /--sidebar-active-bg:\s*#e7efe9/);
  assert.match(dashboardCss, /\.app-nav > \.app-nav-checking\s*\{[^}]*color:\s*var\(--sidebar-muted\)/s);
  assert.match(dashboardCss, /\.app-nav > button\[aria-current="page"\][\s\S]*color:\s*var\(--sidebar-active-text\)/);
});

test('desktop platform owns one viewport so sidebar and page scroll do not fight at the bottom', () => {
  assert.match(appSource, /classList\.toggle\('desktop-app-mode', route\.code !== 'general_worker'\)/);
  assert.match(dashboardCss, /body\.desktop-app-mode\s*\{[\s\S]*overflow:\s*hidden/);
  assert.match(dashboardCss, /body\.desktop-app-mode \.desktop-app-shell[\s\S]*height:\s*100dvh/);
  assert.match(dashboardCss, /body\.desktop-app-mode \.app-sidebar[\s\S]*position:\s*relative[\s\S]*overflow-y:\s*auto/);
  assert.match(dashboardCss, /body\.desktop-app-mode \.app-workspace[\s\S]*overflow-y:\s*auto/);
});

test('workspace theme keeps flat controls and a scoped palette without replacing accordion structure', () => {
  assert.match(accentCss, /@media screen\s*\{\s*#desktop-app-shell/);
  assert.match(accentCss, /--app-brand:\s*#285494/);
  assert.match(accentCss, /--erp-control-radius:\s*8px/);
  assert.match(accentCss, /\.app-nav > :is\(a,button\) \{ border-radius:var\(--erp-control-radius\)/);
  assert.match(accentCss, /\.app-nav > \[aria-current="page"\] \{[\s\S]*box-shadow:inset 3px/);
  assert.doesNotMatch(accentCss, /:root|linear-gradient|dashboard-card:nth-child/);
  assert.doesNotMatch(accentCss, /content:\s*attr\(data-section-label\)/);
  assert.match(dashboardCss, /\.app-nav > \.app-nav-section-toggle/);
  assert.match(dashboardCss, /\.app-nav-section-title/);
  assert.match(accentCss, /data-section-key="official_channels"/);
  assert.doesNotMatch(accentCss, /\.app-nav-channel-group\s*\{/);
  assert.doesNotMatch(accentCss, /\.app-nav-group-label\s*\{/);
  assert.match(accentCss, /app-nav-official-channel\[data-channel="blog"\]/);
  assert.match(accentCss, /app-nav-official-channel\[data-channel="youtube"\]/);
});

test('dashboard hierarchy shows brand in sidebar, role in topbar and dashboard once in body', async () => {
  assert.match(source, /promotion_lead:\s*\['대시보드', '출근부와 홍보 업무/);
  assert.match(source, /label\.textContent = ''; label\.hidden = true/);
  const qa = await makeDashboard('promotion_lead');
  findMenu(qa.nav, '대시보드').click(); await nextTurn(); await nextTurn();
  assert.equal(qa.main.hidden, false);
  assert.equal(qa.document.getElementById('desktop-page-title').textContent, '대시보드');
  assert.equal(qa.document.getElementById('desktop-role-label').hidden, true);
  assert.equal(qa.document.getElementById('desktop-role-label').textContent, '');
});

test('menu access follows the registry for each role with no capability or a single grant', () => {
  const { registry } = loadNavigationContract();
  const roles = ['general_worker', 'super_admin', 'ceo', 'operations_manager', 'department_lead', 'field_lead', 'promotion_lead', 'promotion_staff'];
  const grants = new Set([null, ...registry.items().flatMap(item => item.capabilities || [])]);
  for (const grant of grants) {
    const app = { getContext: () => ({ can_view_org_chart: true, can_manage_shop_prices: true }), hasCapabilityContract: () => true, can: code => code === grant };
    for (const item of registry.items().filter(item => !item.public && item.key !== 'platform.settings')) {
      for (const role of roles) {
        const expected = item.key !== 'strategy.sites' && (!item.visibleRoles || item.visibleRoles.includes(role))
          && (!item.capabilities?.length || item.capabilities.includes(grant));
        assert.equal(registry.roleAllows(item, role, app), expected, [item.key, role, grant].join(' / '));
      }
    }
  }
  assert.equal(registry.roleAllows(registry.byKey('employee.organization'), 'operations_manager', {}), false);
  assert.equal(registry.roleAllows(registry.byKey('payroll.manage'), 'operations_manager', { can: () => true }), false);
});

test('promotion sidebar visibility follows role work while retaining capabilities and one canonical destination per item', async () => {
  const promotion = await makeDashboard('promotion_staff');
  const lead = await makeDashboard('promotion_lead');
  const operations = await makeDashboard('operations_manager');
  const ceo = await makeDashboard('ceo');

  const visible = qa => new Set(menuLabels(qa.nav));
  assert.ok(visible(operations).has('자동화 사이트 현황'));
  for (const qa of [ceo, promotion, lead]) assert.ok(!visible(qa).has('자동화 사이트 현황'));
  for (const qa of [promotion, lead, operations, ceo]) {
    for (const node of qa.nav.children) {
      const item = qa.window.TaejangPlatformNavigationRegistry.byKey(node.dataset.menuKey);
      assert.equal(node.dataset.capabilityAny || '', (item?.capabilities || []).join('|'), node.dataset.menuKey);
    }
    const keys = qa.nav.children.map(item => item.dataset.menuKey).filter(Boolean);
    assert.equal(keys.length, new Set(keys).size, 'a role has no duplicated canonical menu key');
  }
  const actualKeys = new Set([promotion, lead, operations, ceo]
    .flatMap(qa => qa.nav.children.map(item => item.dataset.menuKey).filter(Boolean)));
  const expectedKeys = [...lead.window.TaejangPlatformNavigationRegistry.items()]
    .filter(item => !['platform.settings', 'employee.new', 'employee.support_assignments', 'account.approval'].includes(item.key) && item.visibleRoles?.length !== 0)
    .map(item => item.key)
    .sort();
  assert.deepEqual([...actualKeys].sort(), expectedKeys, 'every top-level business-navigation leaf has a live sidebar destination');
  for (const label of ['홍보 글 작성', '보완 요청받은 글', '보낸 글']) assert.ok(visible(promotion).has(label));
  for (const label of ['승인 검토', '발행 관리', '공개 글 관리']) assert.ok(!visible(promotion).has(label));
  for (const label of ['홍보 글 작성', '보낸 글', '승인 검토', '발행 관리', '공개 글 관리']) assert.ok(visible(lead).has(label));
  for (const label of ['보완 요청받은 글']) assert.ok(!visible(lead).has(label));
  for (const label of ['홍보 글 작성', '보낸 글', '승인 검토', '발행 현황', '공개 글 관리']) assert.ok(visible(operations).has(label));
  for (const label of ['보완 요청받은 글']) assert.ok(!visible(operations).has(label));
  assert.ok(visible(ceo).has('승인 검토'));
  assert.ok(!visible(ceo).has('발행 관리'));

  assert.equal(menuLabels(promotion.nav).filter(label => label.startsWith('공지')).join(','), '공지 관리');
  assert.deepEqual(menuLabels(lead.nav).filter(label => /급여/.test(label)), ['급여명세서'], 'lead has only the issued payslip menu even with stale payroll.manage');
  assert.ok(!findMenu(lead.nav, '급여 관리'));
  assert.equal(menuLabels(operations.nav).filter(label => label.startsWith('외부 급여초안')).join(','), '');

  findMenu(promotion.nav, '홍보 글 작성').click(); await nextTurn();
  findMenu(promotion.nav, '보완 요청받은 글').click(); await nextTurn();
  assert.deepEqual(promotion.promotionModes, ['write', 'revision']);
  findMenu(lead.nav, '승인 검토').click(); await nextTurn();
  findMenu(lead.nav, '발행 관리').click(); await nextTurn();
  assert.deepEqual(lead.promotionModes, ['review', 'publication']);
  findMenu(operations.nav, '홍보 글 작성').click(); await nextTurn();
  findMenu(operations.nav, '발행 현황').click(); await nextTurn();
  assert.deepEqual(operations.promotionModes, ['write', 'publication']);

  for (const [label, panel] of new Map([
    ['공지 관리','notice-admin-panel']
  ])) {
    findMenu(operations.nav, label).click(); await nextTurn();
    assert.equal(operations.openedPanels.at(-1), panel);
    findMenu(operations.nav, '대시보드').click(); await nextTurn(); await nextTurn();
    assert.equal(operations.main.hidden, false);
  }
});

test('role navigation visibility is independent from capability grants and user menu order', () => {
  assert.match(navigationRegistry, /visibleRoles:\['promotion_staff','promotion_lead','operations_manager'\]/);
  assert.match(navigationRegistry, /visibleRoles:\['promotion_staff'\]/);
  assert.match(navigationRegistry, /visibleRoles:\['promotion_lead','operations_manager'\]/);
  assert.match(navigationRegistry, /capabilities:\['promotion\.write','promotion\.edit_any_unpublished'\]/);
  assert.doesNotMatch(navigationRegistry, /key:'promotion\.publication'[^\n]*promotion\.queue_publication/);
  assert.match(fs.readFileSync(path.join(root, 'app/assets/phase-c-workspace-v2.js'), 'utf8'), /can\('promotion\.queue_publication'/);
  const menu = source.slice(source.indexOf('function menu('), source.indexOf('async function dashboardData'));
  assert.match(menu, /visibleForRole[\s\S]*nav\.append\(node\)/);
  assert.doesNotMatch(menu, /getSidebarPreference|menuOrder/);
});

test('platform Settings is a top-right utility instead of a sidebar row', async () => {
  assert.doesNotMatch(source.slice(source.indexOf('function masterMenuItems'), source.indexOf('function menu')), /label: '설정'/);
  assert.match(source, /function ensureSettingsAction\(\)/);
  assert.match(source, /platform\.navigation\.manage/);
  assert.match(source, /data-platform-settings-action/);
});

test('operations mobile menu actions close the sidebar and dispatch one destination action', async () => {
  const operations = await makeDashboard('operations_manager');
  operations.shell.classList.add('sidebar-open');
  findMenu(operations.nav, '직원 관리').click(); await nextTurn();
  assert.equal(operations.shell.classList.values.has('sidebar-open'), false);
  assert.deepEqual(operations.employeeViews, ['existing']);

  operations.shell.classList.add('sidebar-open');
  assert.ok(!findMenu(operations.nav, '신규 직원 등록'));
  assert.ok(!findMenu(operations.nav, '근로지원인 매칭'));
  await operations.window.TaejangDashboard.openMenu('employee.new');
  assert.equal(operations.shell.classList.values.has('sidebar-open'), false);
  assert.deepEqual(operations.employeeViews, ['existing', 'new']);
  operations.shell.classList.add('sidebar-open');
  findMenu(operations.nav, '조직도').click(); await nextTurn();
  assert.equal(operations.shell.classList.values.has('sidebar-open'), false);
  assert.deepEqual(operations.employeeViews, ['existing', 'new', 'organization']);

  operations.shell.classList.add('sidebar-open');
  assert.ok(!findMenu(operations.nav, '직원앱 가입 승인'));
  await operations.window.TaejangDashboard.openMenu('account.approval');
  assert.equal(operations.shell.classList.values.has('sidebar-open'), false);
  assert.equal(operations.getApprovalOpens(), 1);
});

test('central navigation derives one order and the seven work categories from the canonical registry', () => {
  const { registry, navigation, plain, order, sections } = loadNavigationContract();
  assert.deepEqual(sections.map(section => section.label), [
    '전략·경영관리', '고객·영업관리', '매출·정산관리', '용역 관리',
    '인사·근태관리', '업무·일정관리', '홍보·홈페이지', '공식 채널'
  ]);
  assert.deepEqual(sections.map(section => section.key), plain(registry.sections()).map(section => section.key));
  for (const [role, roleOrder] of Object.entries(navigation.ROLE_ORDER)) {
    assert.deepEqual(plain(roleOrder), order, `${role}: default ordering must share the registry`);
    assert.deepEqual(plain(navigation.ROLE_SECTIONS[role]), sections, `${role}: categories must share the registry`);
  }
  assert.equal(order[0], '대시보드');
  assert.ok(!order.includes('설정'));
  assert.ok(!order.includes('홍보글 관리·복구'));
  const inSection = key => plain(registry.items()).filter(item => registry.sectionForItem(item)?.key === key).map(item => item.key);
  assert.deepEqual(inSection('sales-settlement'), ['erp_sales.manage', 'erp_sales.quotation', 'logistics.manage', 'shop.prices']);
  assert.deepEqual(inSection('people-attendance'), [
    'employee.manage', 'employee.support_assignments', 'employee.organization', 'employee.new', 'account.approval', 'attendance.view', 'attendance.correct',
    'leave.manage', 'payroll.manage', 'payslip.issue'
  ]);
  assert.deepEqual(inSection('work-schedule'), ['erp.updates', 'daily_work.manage', 'notice.manage', 'daily_briefing.manage']);
  assert.deepEqual(inSection('strategy'), ['strategy.sites', 'strategy.reports', 'strategy.equity']);
  assert.deepEqual(inSection('crm'), ['crm.parent_pipeline']);
});

test('menu regrouping preserves every active canonical destination and restricted role contract', () => {
  const { registry, plain } = loadNavigationContract();
  const expectedKeys = [
    'dashboard', 'erp.updates', 'daily_work.manage', 'strategy.sites', 'strategy.reports', 'strategy.equity', 'crm.parent_pipeline', 'erp_sales.manage', 'erp_sales.quotation',
    'logistics.manage', 'shop.prices', 'erp_sales.contracts', 'monthly_client_documents.manage', 'employee.manage', 'employee.support_assignments', 'employee.organization',
    'employee.new', 'account.approval', 'attendance.view', 'attendance.correct', 'leave.manage',
    'payroll.manage', 'payslip.issue', 'notice.manage', 'daily_briefing.manage', 'promotion.write',
    'promotion.review', 'promotion.revision', 'promotion.sent', 'promotion.publication', 'promotion.existing',
    'platform.settings', 'public.homepage', 'public.blog', 'public.youtube', 'public.baromulryu'
  ];
  assert.deepEqual(plain(registry.items()).map(item => item.key).sort(), expectedKeys.sort());
  const equity = registry.byKey('strategy.equity');
  assert.equal(equity.label, '주주·지분 관리');
  assert.equal(equity.authorityKey, 'monthly_client_documents.manage');
  assert.deepEqual(plain(equity.capabilities), ['monthly_client_documents.manage']);
  assert.deepEqual(plain(equity.visibleRoles), ['operations_manager']);
  assert.deepEqual(plain(registry.byKey('strategy.reports').visibleRoles), ['operations_manager']);
  assert.deepEqual(plain(registry.byKey('erp_sales.manage').visibleRoles), ['operations_manager']);
  assert.deepEqual(plain(registry.byKey('crm.parent_pipeline').visibleRoles), ['operations_manager']);
  assert.equal(registry.byKey('crm.parent_pipeline').authorityKey, undefined, '매출·정산 결정과 분리한다');
  assert.deepEqual(plain(registry.byKey('payroll.manage').visibleRoles), ['operations_manager']);
  assert.deepEqual(plain(registry.byKey('logistics.manage').visibleRoles), ['department_lead', 'promotion_lead', 'operations_manager', 'ceo']);
  // Department leads share one role code, so only the server's seat decision opens the price menu.
  const shop = (role, allowed, simulated = false) => registry.roleAllows(registry.byKey('shop.prices'), role,
    { getContext:() => ({ can_manage_shop_prices:allowed, role_simulation:{ active:simulated } }) });
  assert.equal(shop('operations_manager', true), true);
  assert.equal(shop('department_lead', true), true);
  assert.equal(shop('department_lead', false), false);
  assert.equal(shop('department_lead', undefined), false);
  assert.equal(shop('operations_manager', true, true), false);
  assert.equal(shop('promotion_lead', true), false);
  assert.equal(shop('promotion_staff', true), false);
  assert.deepEqual(plain(registry.byKey('employee.support_assignments').visibleRoles), ['operations_manager']);
  assert.deepEqual(plain(registry.byKey('employee.support_assignments').capabilities), []);
  assert.equal(registry.visibleForRole('erp.updates','promotion_lead'), true);
  assert.equal(registry.visibleForRole('erp.updates','general_worker'), false);
  assert.equal(registry.byKey('promotion.publication').roleLabels.operations_manager, '발행 현황');
  assert.equal(registry.byKey('platform.settings').locked, true);
  assert.ok(plain(registry.items()).filter(item => item.public).every(item => item.locked));
});

test('legacy personal category preferences migrate once without losing ordering or hiding expanded work', () => {
  const { registry, plain } = loadNavigationContract();
  const order = registry.normalizeSectionOrder([
    'homepage', 'promotion', 'payroll', 'employee-account', 'logistics', 'sales',
    'work-reports', 'operations', 'services', 'support', 'unknown', 'homepage'
  ]);
  assert.deepEqual(plain(order), [
    'promotion-homepage', 'people-attendance', 'sales-settlement', 'strategy', 'work-schedule', 'services'
  ]);
  assert.deepEqual(plain(registry.normalizeSectionOrder(order)), plain(order), 'save/reload is idempotent');
  const partial = registry.normalizeCollapsedSections(['sales', 'payroll', 'promotion', 'work-reports', 'support']);
  assert.deepEqual(plain(partial).sort(), ['strategy'], 'an expanded old child keeps its merged category expanded');
  const complete = registry.normalizeCollapsedSections([
    'sales', 'logistics', 'employee-account', 'payroll', 'promotion', 'homepage',
    'work-reports', 'operations', 'services', 'support', 'official_channels'
  ]);
  assert.deepEqual(plain(complete).sort(), [
    'sales-settlement', 'people-attendance', 'promotion-homepage', 'work-schedule',
    'strategy', 'services', 'official_channels'
  ].sort());
  assert.deepEqual(plain(registry.normalizeCollapsedSections(complete)), plain(complete), 'new collapsed keys survive later loads');
  assert.deepEqual(plain(registry.normalizeCollapsedSections(['sales-settlement', 'payroll', 'bogus'])), ['sales-settlement']);
});

test('official channels use the same canonical accordion hierarchy as other sidebar categories', () => {
  assert.match(source, /TaejangOfficialChannels\?\.list/);
  assertOrdered(officialChannelConfig, ['homepage', 'blog', 'youtube', 'baromulryu']);
  assert.match(officialChannelConfig, /id: 'baromulryu', label: '바로물류', href: 'https:\/\/baromulryu\.pages\.dev\//);
  assert.ok(officialChannelConfig.indexOf("label: '홈페이지'") < officialChannelConfig.indexOf("label: '공식 블로그'"));
  assert.ok(officialChannelConfig.indexOf("label: '공식 블로그'") < officialChannelConfig.indexOf("label: '공식 유튜브'"));
  assert.match(officialChannelConfig, /https:\/\/youtube\.com\/@taejangofficial/);
  assert.match(source, /function makeOfficialChannelLinks\(\)/);
  assert.match(source, /dataset\.menuKey = `public\.\$\{channel\.id\}`/);
  assert.match(source, /nav\.append\(\.\.\.makeOfficialChannelLinks\(\)\)/);
  assert.doesNotMatch(source, /makeOfficialChannelGroup/);
  assert.doesNotMatch(officialChannels, /ALLOWED_ROLES/);
  assert.match(officialChannels, /taejang-official-channels-ready/);
  assert.match(officialChannels, /:scope > \[data-official-channel-link\]/);
  assert.doesNotMatch(officialChannels, /function makeGroup|app-nav-channel-group/);
  assert.match(officialChannelConfig, /taejang-official-channels-ready/);
  assert.match(officialChannels, /target = '_blank'/);
  assert.match(officialChannels, /rel = 'noopener noreferrer'/);
});

test('signup pending copy is neutral and rejection becomes a blocked audited account state', () => {
  const pendingStart = staffIndex.indexOf('id="pending-panel"');
  const pendingEnd = staffIndex.indexOf('id="blocked-panel"');
  const pendingCopy = staffIndex.slice(pendingStart, pendingEnd);
  assert.match(pendingCopy, /관리자 확인 후 승인됩니다\./);
  assert.doesNotMatch(pendingCopy, /운영총괄/);
  assert.match(accountApproval, /reject_employee_signup_request/);
  assert.match(accountApproval, /employee\.onboard/);
  assert.match(accountApproval, /가입 거절/);
  assert.match(accountApproval, /거절 사유/);
  assert.match(signupRejection, /current_user_has_role\('operations_manager'\)/);
  assert.match(signupRejection, /account_status\s*=\s*'deleted'/);
  assert.match(signupRejection, /'pending',\s*\n\s*'deleted'/);
  assert.match(signupRejection, /account_signup_rejected/);
  assert.match(signupRejection, /revoke all on function public\.record_pending_decision/);
});

test('official channel config is Core-static while visual navigation polish remains Branch-only', () => {
  assert.match(appIndex, /assets\/official-channel-config\.js/);
  assert.doesNotMatch(appUi, /assets\/official-channel-config\.js/);
  assert.doesNotMatch(appUi, /assets\/official-channel-links\.js/);
  assert.ok(appUi.indexOf("assets/dashboard-priority-cards.js") > appUi.indexOf("assets/role-navigation-priority.js"));
  assert.match(appUi, /loadStyleOnce\('assets\/dashboard-accent-theme\.css'/);
  assert.doesNotMatch(navPriority, /rpc\(/);
  assert.doesNotMatch(officialChannels, /rpc\(/);
});

test('dashboard removes low-priority manual and preparing cards', () => {
  assert.doesNotMatch(source, /grid\.append\(card\([^\n]*작업 매뉴얼/);
  assert.doesNotMatch(source, /근로자지원 특이사항/);
  assert.doesNotMatch(source, /준비 중/);
  assert.doesNotMatch(source, /빠른 이동/);
  assert.doesNotMatch(source, /get_my_work_guide_list/);
});

test('operations dashboard is approval-focused and hides routine lookup cards', () => {
  assertOrdered(dashboardPriority, ['가입 승인', '직원관리 요청', '중요 홍보 승인']);
  assert.match(dashboardPriority, /OPERATIONS_DASHBOARD_HIDDEN = new Set\(\['오늘 출근부'\]\)/);
  assert.match(dashboardPriority, /currentRoute === 'operations_manager' && !count/);
  assert.match(dashboardPriority, /get_employee_management_context/);
  assert.doesNotMatch(dashboardPriority, /get_homepage_change_requests/);
  assert.doesNotMatch(source, /TaejangIssue146\?\.openHomepageSlots/);
  assert.doesNotMatch(dashboardPriority, /TaejangDashboard\.openMenu\('homepage\.content'\)/);
  assert.match(dashboardPriority, /TaejangDashboard\.openMenu\('employee\.manage'\)/);
  assert.doesNotMatch(dashboardPriority, /TaejangHomepageContent\?\.open/);
});

test('checking business planning is clearly marked, remains last and keeps role in topbar', () => {
  assert.match(source, /홍보팀 · 점검중/);
  assert.match(source, /기능은 아직 연결 전/);
  assert.match(source, /renderBusinessPlanning\(\)[\s\S]*setDashboardTopbar\(route\)/);
  assert.match(navPriority, /CHECKING = new Set\(\['신규 사업 기획'\]\)/);
});

test('optional authoring remains capability-driven but do not own sidebar DOM', () => {
  assert.doesNotMatch(appUi, /operations-promotion-writer\.js/);
  assert.doesNotMatch(source, /TaejangOperationsPromotionWriter/);
  assert.match(operationsWriter, /hasCapabilityContract/);
  assert.match(operationsWriter, /promotion\.edit_any_unpublished/);
  assert.doesNotMatch(operationsWriter, /new MutationObserver\(addNavigation\)/);
  const {registry,plain}=loadNavigationContract();
  assert.deepEqual(plain(registry.byKey('promotion.write').capabilities), ['promotion.write','promotion.edit_any_unpublished']);
  assert.ok(!registry.byKey('homepage.direct'));
  assert.ok(!registry.byKey('homepage.content'));
});

test('attendance navigation is capability-driven with legacy role fallback only', () => {
  assert.match(attendanceAdmin, /attendance\.admin_view/);
  assert.match(attendanceAdmin, /hasCapabilityContract/);
  assert.match(attendanceAdmin, /'출근부'/);
});


test('ERP update catalog separates read status from action completion by staff role', async () => {
  const {erpUpdates,updateRoles}=await import('../app/assets/erp-updates.mjs');
  const {entriesForRole,receiptState,pendingCounts}=await import('../app/assets/erp-update-center.mjs');
  const {registry}=loadNavigationContract();
  assert.equal(new Set(erpUpdates.map(u=>u.key)).size,erpUpdates.length);
  for(const update of erpUpdates){
    assert.match(update.key,/^[0-9]{8}-[a-z0-9-]{1,64}$/);
    assert.ok(update.roles.every(role=>updateRoles.includes(role)));
    assert.ok(registry.byKey(update.menu));
    assert.match(update.date,/^\d{4}-\d{2}-\d{2}$/);
  }
  const lead=entriesForRole(['promotion_lead']);
  const staff=entriesForRole(['promotion_staff']);
  const manager=entriesForRole(['operations_manager'],true);
  const matching=lead.find(u=>u.key==='20261221-support-matching');
  assert.ok(matching?.action);
  assert.ok(!staff.includes(matching));
  assert.ok(manager.includes(matching));
  const before=pendingCounts(lead,[]);
  const receipt={key:matching.key,acknowledged_at:'2026-12-21T00:00:00Z'};
  assert.equal(receiptState(matching,receipt),'조치 필요');
  assert.deepEqual(pendingCounts(lead,[receipt]),{unread:before.unread-1,action:before.action});
  const done={...receipt,completed_at:'2026-12-21T00:01:00Z'};
  assert.deepEqual(pendingCounts(lead,[done]),{unread:before.unread-1,action:before.action-1});
});
