import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const requireMobile = createRequire(new URL('../mobile/package.json', import.meta.url));
const ts = requireMobile('typescript');
const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function load(path, require) {
  const exports = {};
  const code = ts.transpileModule(source(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require });
  return exports;
}

const registry = load('mobile/src/features/common/employee-feature-registry.ts', () => { throw new Error('unexpected registry dependency'); });
const qaState = load('mobile/src/features/qa/qa-preview-state.ts', () => { throw new Error('unexpected QA state dependency'); });
const jsx = (type, props) => ({ type, props });
const native = Object.fromEntries(['View', 'Text', 'Pressable', 'ScrollView', 'Image', 'KeyboardAvoidingView', 'TextInput'].map(name => [name, name]));
native.Platform = { OS: 'android' };
native.StyleSheet = { create: styles => styles };
native.useWindowDimensions = () => ({ width: 360, height: 800 });
const brand = load('mobile/src/features/common/brand-loading-view.tsx', name => {
  if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
  if (name === 'react-native') return native;
  if (name === 'expo-status-bar') return { StatusBar: 'StatusBar' };
  if (name.endsWith('.png')) return name;
  throw new Error(`unexpected brand dependency: ${name}`);
});

function renderHome(access, phase = 'ready', qa = false, persona = 'operations_lead', signedIn = true) {
  const home = load('mobile/app/index.tsx', name => {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === 'react') return {
      useState: initial => [initial === null ? access : initial === 'operations_lead' ? persona : initial, () => {}],
      useMemo: fn => fn(), useCallback: fn => fn, useEffect: () => {},
    };
    if (name === 'react-native') return native;
    if (name === 'expo-router') return { useRouter: () => ({ push: () => {} }) };
    if (name === 'react-native-safe-area-context') return { useSafeAreaInsets: () => ({ top: 24, bottom: 24 }) };
    if (name === 'expo-status-bar') return { StatusBar: 'StatusBar' };
    if (name.endsWith('platform-provider')) return { usePlatform: () => ({ phase, client: {}, session: signedIn ? { user: { id: 'fixture' } } : null }) };
    if (name.endsWith('team-home')) return { TeamHome: 'TeamHome' };
    if (name.endsWith('employee-feature-registry')) return registry;
    if (name.endsWith('qa-preview-state')) return qaState;
    if (name.endsWith('qa-preview-controls')) return { QaPreviewControls: 'QaPreviewControls' };
    if (name.endsWith('brand-loading-view')) return brand;
    if (name === '@/src/notifications/attendance-notification-prompt') return { AttendanceNotificationPrompt: 'AttendanceNotificationPrompt' };
    if (name.endsWith('attendance-card')) return { AttendanceCard: 'AttendanceCard' };
    if (name.endsWith('employee-bottom-tabs')) return { EmployeeBottomTabs: 'EmployeeBottomTabs' };
    if (name.endsWith('notice-home-action')) return { NoticeHomeAction: 'NoticeHomeAction' };
    if (name.endsWith('official-channels-footer')) return { OfficialChannelsFooter: 'OfficialChannelsFooter' };
    if (name.endsWith('policy-links')) return { PolicyLinks: 'PolicyLinks' };
    if (name.endsWith('app-variant')) return { isQaApp: qa, appVariantLabel: () => qa ? '태장 QA' : '태장' };
    if (name.endsWith('friendly-error')) return { friendlyError: (_error, fallback) => fallback };
    if (name === 'expo-linking' || name === '@react-native-community/datetimepicker') return {};
    throw new Error(`unexpected home dependency (hidden features must not load): ${name}`);
  });
  const visit = node => {
    if (node == null || node === false) return [];
    if (Array.isArray(node)) return node.flatMap(visit);
    if (typeof node !== 'object') return [node];
    if (typeof node.type === 'function') return visit(node.type(node.props));
    return [node, ...visit(node.props?.children)];
  };
  return visit(home.default());
}

test('rendered employee home mounts attendance, notice, remaining leave and eligible work-platform entry', () => {
  for (const capabilities of [[], ['unrelated.read'], ['promotion.write'], ['promotion.review_lead'], ['employee.view_all']]) {
    const nodes = renderHome({ account_status: 'active', capabilities });
    const cards = nodes.filter(node => ['AttendanceCard', 'NoticeHomeAction', 'LeaveHomeAction'].includes(node?.type));
    assert.deepEqual(cards.map(node => node.type), ['AttendanceCard', 'NoticeHomeAction']);
    assert.equal(nodes.filter(node => node?.type === 'EmployeeBottomTabs').length,1);
    assert.equal(nodes.some(node => node?.type === 'LeaveHomeAction'),false);
    const platform = nodes.filter(node => node?.props?.accessibilityLabel === '플랫폼 바로가기');
    assert.equal(platform.length, capabilities.some(code => ['promotion.write', 'promotion.review_lead', 'employee.view_all'].includes(code)) ? 1 : 0);
    assert.equal(nodes.filter(node => node?.type === 'OfficialChannelsFooter').length, 1);
    assert.equal(nodes.filter(node => node?.props?.accessibilityLabel === '설정').length, 1);
  }
});

test('registry uses server capabilities, ignores role names and keeps promotion implementation available', () => {
  const roleOnly = registry.resolveEmployeeAppFeatures({ account_status: 'active', actual_roles: [{ code: 'operations_manager' }] });
  assert.equal(roleOnly.get('work-platform.open').state, 'disabled');
  assert.equal(registry.canUsePromotionAuthoring({ account_status: 'active', capabilities: ['promotion.write'] }), true);
  assert.equal(registry.canUsePromotionAuthoring({ account_status: 'pending', capabilities: ['promotion.write'] }), false);
});

test('connection and first access load render only the same proportional logo with no visible text', () => {
  const app = JSON.parse(source('mobile/app.json')).expo;
  const splash = app.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')[1];
  for (const phase of ['loading', 'ready']) {
    const nodes = renderHome(null, phase);
    const image = nodes.find(node => node?.type === 'Image');
    assert.ok(image.props.source.endsWith(splash.image.replace('./', '/')));
    assert.equal(image.props.resizeMode, 'contain');
    assert.equal(image.props.style.width, splash.imageWidth);
    assert.equal(image.props.style.height, splash.imageWidth);
    assert.equal(nodes.find(node => node?.type === 'View').props.style.backgroundColor, splash.backgroundColor);
    assert.equal(nodes.some(node => node?.type === 'Text'), false);
    assert.equal(nodes.some(node => node?.type === 'ActivityIndicator'), false);
  }
});

test('QA defaults to operations team lead and previews the actual employee attendance card', () => {
  for (const capabilities of [[], ['attendance.qa_validate'], ['employee.view_all']]) {
    const rendered = renderHome({ account_status: 'active', capabilities }, 'ready', true);
    const card = rendered.find(node => node?.type === 'AttendanceCard');
    const toolbar = rendered.find(node => node?.type === 'QaPreviewControls');
    const platform = rendered.find(node => node?.props?.accessibilityLabel === '플랫폼 바로가기');
    assert.equal(rendered.find(node => node?.type === 'EmployeeBottomTabs')?.props.preview, true, 'QA preview shows a separate demo entry without fetching real leave');
    assert.equal(card.props.mode, 'preview');
    assert.equal(card.props.previewScenario, 'today');
    assert.equal(toolbar.props.persona, 'operations_lead');
    assert.equal(toolbar.props.inspection, 'preview');
    assert.equal(Boolean(platform), true);
    assert.equal(platform.props.disabled, !capabilities.includes('employee.view_all'));
  }
});

test('QA general employee perspective hides work platform without changing account capabilities', () => {
  const access = { account_status: 'active', capabilities: ['employee.view_all'] };
  const staff = renderHome(access, 'ready', true, 'employee');
  assert.equal(staff.some(node => node?.props?.accessibilityLabel === '플랫폼 바로가기'), false);
  assert.equal(staff.find(node => node?.type === 'AttendanceCard').props.mode, 'preview');
  assert.equal(staff.find(node => node?.type === 'NoticeHomeAction')?.type, 'NoticeHomeAction');
  const production = renderHome(access);
  assert.equal(production.find(node => node?.type === 'AttendanceCard').props.mode, 'record');
  assert.equal(production.some(node => node?.type === 'QaPreviewControls'), false);
});


test('staff and QA operations lead mount the same notice section without attendance sizing', () => {
  const access = { account_status: 'active', capabilities: ['employee.view_all'] };
  const staff = renderHome(access).find(node => node?.type === 'NoticeHomeAction');
  const qa = renderHome(access, 'ready', true, 'operations_lead').find(node => node?.type === 'NoticeHomeAction');
  assert.deepEqual({ ...qa.props }, { ...staff.props });
  assert.equal(staff.props.minHeight, undefined);
});

test('notification onboarding only mounts on the active production employee home', () => {
  const hasPrompt = nodes => nodes.some(node => node?.type === 'AttendanceNotificationPrompt');
  const active = { account_status: 'active', capabilities: [] };
  assert.equal(hasPrompt(renderHome(active)), true);
  assert.equal(hasPrompt(renderHome(active, 'ready', true)), false);
  assert.equal(hasPrompt(renderHome({ ...active, account_status: 'pending' })), false);
  assert.equal(hasPrompt(renderHome(null, 'loading')), false);
});

test('only the active actor in a real management role can request team counts', () => {
  const hasTeam = (access, qa = false) => renderHome(access, 'ready', qa).some(n => n?.type === 'TeamHome');
  const actor = { id: 'fixture', account_status: 'active', actual_roles: [{ code: 'department_lead' }] };
  assert.equal(hasTeam(actor), true);
  assert.equal(hasTeam(actor, true), false);
  assert.equal(hasTeam({ ...actor, role_simulation: { active: true } }), false);
  assert.equal(hasTeam({ ...actor, id: 'other' }), false);
  assert.equal(hasTeam({ ...actor, account_status: 'pending' }), false);
  assert.equal(hasTeam({ ...actor, actual_roles: [{ code: 'general_worker' }], capabilities: ['employee.view_all'] }), false);
});

test('team entry shows only fresh counts and discards late replies after background or blur', async () => {
  let summary, focus, stateChanged, removed = false;
  const routes = [], requests = [];
  const { TeamHome } = load('mobile/src/features/team/team-home.tsx', name => {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === 'react') return { useCallback: fn => fn, useState: () => [summary, next => { summary = next; }] };
    if (name === 'react-native') return { ...native, AppState: {
      currentState: 'active', addEventListener: (_, fn) => { stateChanged = fn; return { remove() { removed = true; } }; },
    } };
    if (name === 'expo-router') return { useRouter: () => ({ push: route => routes.push(route) }), useFocusEffect: fn => { focus = fn; } };
    if (name === './desk') return {
      loadInbox: () => new Promise((resolve, reject) => requests.push(Object.assign(resolve, { reject }))),
    };
    throw new Error('unexpected team home dependency: ' + name);
  });
  const render = () => TeamHome({ client: {} });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(render(), null);
  const cleanup = focus();
  stateChanged('background');
  stateChanged('active');
  stateChanged('active');
  assert.equal(requests.length, 2);
  requests[1]({ action: 3, late: 1, purchases: 1, fresh: 2, today: 1, title: 'private-task' });
  await settle();
  requests[0]({ action: 99, late: 2 });
  await settle();
  const button = render();
  assert.match(button.props.accessibilityLabel, /처리할 일 3건.*기한 초과 1건/);
  assert.match(button.props.accessibilityLabel,/구매 승인 1건.*인수 대기 2건.*오늘 마감 1건/);
  assert.doesNotMatch(JSON.stringify(button), /private-task/);
  button.props.onPress();
  assert.deepEqual(routes, ['/team']);
  stateChanged('background');
  assert.equal(render(), null);
  stateChanged('active');
  requests[2](null);
  await settle();
  assert.equal(render(), null);
  stateChanged('background');
  stateChanged('active');
  requests[3].reject(Error('offline'));
  await settle();
  const retry = render();
  assert.match(retry.props.accessibilityLabel, /건수를 확인하지 못했습니다/);
  assert.doesNotMatch(JSON.stringify(retry), /처리할 일|private-task/);
  retry.props.onPress();
  assert.deepEqual(routes, ['/team', '/team']);
  stateChanged('background');
  stateChanged('active');
  cleanup();
  requests[4]({ action: 7, late: 4 });
  await settle();
  assert.equal(removed, true);
  assert.equal(render(), null);
});

test('staff attendance shortcut requires current account and attendance capability outside simulation and demo', () => {
  const actor = { id: 'fixture', account_status: 'active', capabilities: ['attendance.admin_view'] };
  const visible = (access, qa = false) => renderHome(access, 'ready', qa)
    .some(n => n?.props?.accessibilityLabel === '직원 근태 현황');
  assert.equal(visible(actor), true);
  assert.equal(visible({ ...actor, id: 'other' }), false);
  assert.equal(visible({ ...actor, capabilities: [], actual_roles: [{ code: 'operations_manager' }] }), false);
  assert.equal(visible({ ...actor, role_simulation: { active: true } }), false);
  assert.equal(visible(actor, true), false);
});

test('large type puts the password toggle below the secure input and keeps empty login disabled', () => {
  const original = native.useWindowDimensions;
  try {
    for (const fontScale of [1, 2]) {
      native.useWindowDimensions = () => ({ width: 320, height: 640, fontScale });
      const nodes = renderHome(null, 'ready', false, 'operations_lead', false);
      const toggle = nodes.find(n => n?.props?.accessibilityLabel === '비밀번호 보기');
      assert.equal(toggle.props.accessibilityRole, 'button');
      assert.ok(toggle.props.style.minHeight >= 48 && toggle.props.style.minWidth >= 48);
      const row = nodes.find(n => n?.type === 'View' && Array.isArray(n.props.children) && n.props.children.includes(toggle));
      assert.equal(Object.assign({}, ...row.props.style).flexDirection, fontScale === 2 ? 'column' : 'row');
      assert.ok(nodes.some(n => n?.type === 'TextInput' && n.props.secureTextEntry));
      assert.ok(nodes.some(n => n?.type === 'Pressable' && n.props.disabled && n.props.accessibilityState?.disabled));
      const email = nodes.find(n => n?.type === 'TextInput' && n.props.accessibilityLabel === '이메일');
      if (fontScale === 2) assert.equal(email.props.placeholder, '이메일 입력');
    }
  } finally {
    native.useWindowDimensions = original;
  }
});
