'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadNavigationContract } = require('./helpers/navigation-contract');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('app/assets/ux-followup-polish.js');
const surface = read('app/assets/app-workspace-surface.js');
const appUi = read('app/assets/app-ui.js');
const dashboardShell = read('app/assets/dashboard-shell.js');
const officialChannelConfig = read('app/assets/official-channel-config.js');
const shellCss = read('app/assets/dashboard-shell.css');
const roleSimulation = read('app/assets/phase-c-role-simulation.js');
const roleNavigation = read('app/assets/role-navigation-priority.js');
const navigationStability = read('app/assets/navigation-visual-stability.js');
const accountApproval = read('app/assets/phase-c-account-approval.js');

function syntaxCheck(file) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
}

function datasetKey(attribute) {
  return attribute.replace(/^data-/, '').replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

class EventHub {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatchEvent(event) {
    event.target = event.target || this;
    event.currentTarget = this;
    event.__stopped = false;
    event.stopImmediatePropagation = () => { event.__stopped = true; };
    for (const listener of [...(this.listeners.get(event.type) || [])]) {
      listener(event);
      if (event.__stopped) break;
    }
    return true;
  }
}

class FakeElement extends EventHub {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.dataset = {};
    this.children = [];
    this.src = '';
    this.href = '';
    this.rel = '';
    this.className = '';
    this.textContent = '';
    this.async = true;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceWith() {}
}

class FakeDocument extends EventHub {
  constructor() {
    super();
    this.nodes = [];
    this.head = {
      append: node => {
        this.nodes.push(node);
        if (node.tagName === 'SCRIPT') setTimeout(() => node.dispatchEvent({ type: 'load' }), 1);
      }
    };
  }
  createElement(tag) { return new FakeElement(tag); }
  querySelector(selector) {
    const match = selector.match(/^(script|link)\[data-([a-z0-9-]+)\]$/i);
    if (!match) return null;
    const tag = match[1].toUpperCase();
    const key = datasetKey(`data-${match[2]}`);
    return this.nodes.find(node => node.tagName === tag && Object.hasOwn(node.dataset, key)) || null;
  }
  getElementById() { return null; }
}

class FakeCustomEvent {
  constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('app feature modules load deterministically before the first app-ready event is released', () => {
  syntaxCheck('app/assets/app-ui.js');
  assert.match(appUi, /const FEATURE_MODULES = \[/);
  assert.match(appUi, /Promise\.all\(/);
  assert.match(appUi, /FEATURE_MODULES\.map\(\(\[source, key\]\) => loadScriptOnce\(source, key\)\)/);
  assert.match(appUi, /document\.addEventListener\('taejang-app-ready',[\s\S]*event\.stopImmediatePropagation\(\)/);
  assert.match(appUi, /featureModulesReady\.then\([\s\S]*document\.dispatchEvent\(new CustomEvent\('taejang-app-ready'/);
  assert.match(appUi, /window\.TaejangFeatureModulesReady = featureModulesReady/);
  assert.ok(appUi.indexOf("assets/phase-c-account-approval.js") < appUi.indexOf("assets/employee-management.js"));
  assert.ok(appUi.indexOf("assets/employee-management.js") < appUi.indexOf("assets/role-navigation-priority.js"));
  assert.ok(appUi.indexOf("assets/role-navigation-priority.js") < appUi.indexOf("assets/ux-followup-polish.js"));
  assert.ok(appUi.indexOf("assets/issue-207-promotion-information-ux.js") < appUi.indexOf("assets/navigation-visual-stability.js"));
});

test('an early app-ready event is held until all dynamically loaded feature modules register', async () => {
  const document = new FakeDocument();
  const window = new EventHub();
  const sandbox = {
    window,
    document,
    CustomEvent: FakeCustomEvent,
    Promise,
    setTimeout,
    clearTimeout,
    console
  };
  vm.runInNewContext(appUi, sandbox, { filename: 'app-ui.js' });

  let delivered = 0;
  let deliveredDetail = null;
  document.addEventListener('taejang-app-ready', event => {
    delivered += 1;
    deliveredDetail = event.detail;
  });

  document.dispatchEvent(new FakeCustomEvent('taejang-app-ready', { detail: { route: 'operations_manager', label: '운영총괄' } }));
  assert.equal(delivered, 0, 'ready must not escape while feature scripts are still loading');

  await window.TaejangFeatureModulesReady;
  await tick();

  assert.equal(delivered, 1, 'ready must be replayed exactly once after feature modules load');
  assert.equal(deliveredDetail.route, 'operations_manager');
  const editors = () => document.nodes.filter(node => node.src === 'assets/promotion-visual-editor.js');
  assert.equal(editors().length, 0, 'dashboard is ready without the article editor');
  const first = window.TaejangLoadArticleEditor();
  const second = window.TaejangLoadArticleEditor();
  assert.equal(editors().length, 1, 'concurrent editor opens reuse the same request');
  window.TaejangArticleEditor = { mount() {} };
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  const loadedScripts = document.nodes.filter(node => node.tagName === 'SCRIPT');
  assert.ok(loadedScripts.length >= 20, 'all feature modules should have been scheduled before replay');
  assert.ok(loadedScripts.every(node => node.dataset.loaded === '1'));
});

test('feature module requests begin together while app-ready remains gated', async () => {
  const document = new FakeDocument();
  const window = new EventHub();
  vm.runInNewContext(appUi, { window, document, CustomEvent: FakeCustomEvent, Promise, setTimeout, clearTimeout, console }, { filename: 'app-ui.js' });

  const requested = document.nodes.filter(node => node.tagName === 'SCRIPT');
  assert.ok(requested.length >= 20, 'all module requests should be appended before the first response resolves');
  assert.equal(requested.filter(node => node.dataset.loaded === '1').length, 0);
  await window.TaejangFeatureModulesReady;
  assert.ok(requested.every(node => node.dataset.loaded === '1'));
});

test('workspace surface guard parses and loads before feature modules', () => {
  syntaxCheck('app/assets/app-workspace-surface.js');
  assert.match(appUi, /assets\/app-workspace-surface\.js/);
  assert.ok(appUi.indexOf("assets/app-workspace-surface.js") < appUi.indexOf("assets/attendance-admin.js"));
  assert.ok(appUi.indexOf("assets/app-workspace-surface.js") < appUi.indexOf("assets/employee-management.js"));
});

test('follow-up UX module parses and loads after role navigation', () => {
  syntaxCheck('app/assets/ux-followup-polish.js');
  assert.match(appUi, /assets\/ux-followup-polish\.js/);
  assert.ok(appUi.indexOf("assets/ux-followup-polish.js") > appUi.indexOf("assets/role-navigation-priority.js"));
  assert.ok(appUi.indexOf("assets/ux-followup-polish.js") > appUi.indexOf("assets/dashboard-priority-cards.js"));
});

test('mobile follow-up polish cannot continuously observe or reorder the navigation tree', () => {
  assert.doesNotMatch(source, /MutationObserver/);
  assert.doesNotMatch(source, /ROLE_ORDER/);
  assert.doesNotMatch(source, /ROLE_SECTIONS/);
  assert.doesNotMatch(source, /\.reorder\?\.\(/);
  assert.match(source, /let scheduled = false/);
  assert.match(source, /if \(scheduled\) return/);
  assert.match(source, /setTimeout\(apply, 0\)/);
});

test('role navigation uses one bounded child-list observer and idempotent reorder instead of feedback loops', () => {
  assert.match(roleNavigation, /let composing = false/);
  assert.match(roleNavigation, /if \(scheduled \|\| composing\) return/);
  assert.match(roleNavigation, /new MutationObserver/);
  assert.match(roleNavigation, /observe\(nav, \{ childList: true, subtree: false \}\)/);
  assert.match(roleNavigation, /const changed = desired\.length !== current\.length/);
  assert.match(roleNavigation, /if \(changed\)/);
  assert.doesNotMatch(roleNavigation, /\[0, 120, 360, 850\]\.forEach/);
  assert.match(roleNavigation, /taejang-navigation-changed/);
  assert.match(roleNavigation, /navigationSettled = '1'/);
  assert.match(navigationStability, /INITIAL_SETTLE_MS = 190/);
  assert.match(navigationStability, /style\.visibility = 'hidden'/);
  assert.match(navigationStability, /taejang-navigation-stable/);
});

test('account approval does not poll the whole app DOM after login or menu clicks', () => {
  syntaxCheck('app/assets/phase-c-account-approval.js');
  assert.doesNotMatch(accountApproval, /MutationObserver/);
  assert.doesNotMatch(accountApproval, /syncNavigation/);
  assert.match(accountApproval, /document\.addEventListener\('taejang-app-ready', \(\) => setTimeout\(syncDashboard, 120\)\)/);
  assert.match(accountApproval, /document\.addEventListener\('taejang-dashboard-refresh', \(\) => setTimeout\(syncDashboard, 160\)\)/);
  assert.match(accountApproval, /window\.TaejangAccountApproval = \{ openAccountApproval, syncDashboard \}/);
});

test('employee management uses canonical sidebar labels and capability-driven existing/new actions', () => {
  assert.match(dashboardShell, /dataKey: 'employee-management'/);
  assert.match(dashboardShell, /dataKey: 'employee-new'/);
  assert.match(dashboardShell, /label: '직원 관리'/);
  assert.match(dashboardShell, /label: '신규 직원 등록'/);
  const {registry,plain}=loadNavigationContract();
  assert.deepEqual(plain(registry.byKey('employee.manage').capabilities), ['employee.view_all','employee.view_scoped']);
  assert.deepEqual(plain(registry.byKey('employee.new').capabilities), ['employee.create','employee.request_change']);
  assert.match(dashboardShell, /openEmployee\('new'\)/);
  assert.match(source, /\.employee-view-tabs \{ display:none !important; \}/);
});

test('master sidebar keeps signup approval and recovery inside the shared people section', () => {
  const { registry, order } = loadNavigationContract();
  for (const label of ['직원 관리', '신규 직원 등록', '직원앱 가입 승인']) assert.ok(order.includes(label));
  assert.ok(order.indexOf('직원앱 가입 승인') > order.indexOf('신규 직원 등록'));
  assert.equal(order.includes('복구·계정 관리'), false);
  assert.equal(order.includes('작업 매뉴얼'), false);
  for (const key of ['employee.manage', 'employee.new', 'account.approval']) {
    assert.equal(registry.sectionForItem(registry.byKey(key)).key, 'people-attendance');
  }
});

test('manager shell shows one logout header while general worker keeps the legacy header', () => {
  assert.match(shellCss, /\.staff-shell > \.staff-header\s*\{\s*display:\s*none;/);
  assert.match(shellCss, /\.general-worker-mode \.staff-shell > \.staff-header\s*\{\s*display:\s*flex;/);
  assert.match(shellCss, /\.environment-label\s*\{\s*display:\s*none !important;/);
});

test('mobile employee screen experience remains available normally but never covers an open sidebar', () => {
  assert.match(roleSimulation, /\.role-simulation-switcher\s*\{[\s\S]*position:\s*fixed;/);
  assert.match(shellCss, /\.desktop-app-shell\.sidebar-open \.role-simulation-switcher\s*\{\s*display:\s*none;/);
  assert.match(roleSimulation, /직원 화면 체험/);
  assert.match(roleSimulation, /직원 화면 미리보기/);
  assert.match(roleSimulation, /dataset\.personaLauncher/);
  assert.doesNotMatch(roleSimulation, /홍보직원 보기|운영팀장 보기|운영총괄 복귀/);
});

test('unfinished manager manual is absent from the base shell instead of removed by a later module', () => {
  assert.doesNotMatch(dashboardShell, /label:\s*'작업 매뉴얼'/);
  assert.doesNotMatch(roleNavigation, /HIDDEN_NAV_ITEMS/);
  assert.equal(fs.existsSync(path.join(root, 'app/assets/work-guide-worker.js')), true);
  assert.match(dashboardShell, /TaejangOfficialChannels\?\.list/);
  assert.match(officialChannelConfig, /label:\s*'공식 유튜브'/);
  assert.match(officialChannelConfig, /https:\/\/youtube\.com\/@taejangofficial/);
});

test('admin panels mount inside the app workspace before they can open', () => {
  for (const id of ['schedule-admin-panel', 'notice-admin-panel', 'guidance-admin-panel']) {
    assert.ok(surface.includes(`'${id}'`), `missing workspace panel ${id}`);
  }
  assert.match(surface, /document\.querySelector\('\.app-workspace'\)/);
  assert.match(surface, /workspace\.append\(panel\)/);
  assert.match(surface, /panel\.classList\.add\('app-workspace-panel'\)/);
  assert.match(surface, /document\.addEventListener\('taejang-open-app-panel'/);
  assert.match(surface, /document\.addEventListener\('taejang-open-employee-management', showDashboard/);
  assert.match(surface, /document\.addEventListener\('taejang-open-promotion-workspace', showDashboard/);
});

test('notice authoring keeps a short default form and moves optional fields into details once', () => {
  assert.match(source, /form\?\.dataset\.noticeEditorOwner === 'notice-admin'/);
  assert.match(read('app/index.html'), /data-notice-editor-owner="notice-admin"/);
  assert.match(source, /상세 설정 · 필요할 때만/);
  assert.match(source, /제목·중요도·게시 시작·대상·내용만 먼저 적으세요/);
  for (const id of [
    'notice-publish-end-date', 'notice-effective-start', 'notice-location',
    'notice-related-schedule', 'notice-requires-ack', 'notice-materials',
    'notice-link-url', 'notice-reason'
  ]) assert.ok(source.includes(`'${id}'`), `missing advanced notice field ${id}`);
  assert.match(source, /form\.dataset\.progressiveDisclosure/);
  assert.match(source, /reason\.value = '공지 작성·수정'/);
  assert.match(source, /form\.addEventListener\('reset',[\s\S]*seedReason/);
});
