import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const jsx = (type, props) => ({ type, props });
function load(path, modules, timers = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require: name => {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name in modules) return modules[name];
    throw new Error(`Unexpected dependency: ${name}`);
  }, setTimeout, clearTimeout, AbortController, ...timers });
  return exports;
}
function hooks() {
  const values = [], effects = [], dependencies = [];
  let cursor = 0;
  return {
    begin() { cursor = 0; },
    effects,
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in values)) values[index] = initial;
        return [values[index], value => { values[index] = typeof value === 'function' ? value(values[index]) : value; }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in values)) values[index] = { current: initial };
        return values[index];
      },
      useCallback: fn => fn,
      useMemo: fn => fn(),
      useEffect(fn, deps) {
        const index = cursor++;
        if (!dependencies[index] || deps.some((value, i) => value !== dependencies[index][i])) effects.push(fn);
        dependencies[index] = deps;
      },
    },
  };
}
function nodes(tree) {
  if (tree == null || tree === false) return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (typeof tree !== 'object') return [tree];
  return [tree, ...nodes(tree.props?.children)];
}
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
const native = {
  View: 'View', Text: 'Text', Pressable: 'Pressable', Modal: 'Modal',
  StyleSheet: { create: value => value },
  AppState: { addEventListener: () => ({ remove() {} }) },
  Alert: { alert: (_title, _message, buttons) => buttons.at(-1).onPress() },
};
async function attendance({
  serverDay = {}, timers,
  required = false,
  mode = 'qa',
  isWorkday = true,
  dayReason = '근무일',
  clockInAvailable = true,
  previewScenario = 'today',
  calendarDay = { work_date: '2026-10-09', is_workday: false, reason: '한글날' },
  result = { ok: true, writes_attendance: false, server_time: '2026-10-08T01:00:00Z' },
  locationGate = null,
  locationFailure = false,
  locationCode = 'TIMEOUT',
  locationSettings,
  locationBlocker = null,
  remoteWork = false,
  fieldWork,
  persistRecord = false,
  failedReads = [],
  lostResponse = false, confirmationDate = '2026-10-09', confirmationStatus = 'recorded',
  reduced = false, autoAnimation = true, hapticFailure = false, recordGate = null, serverFailure = false, refreshFailure = false, initialClockIn = null,
} = {}) {
  const h = hooks(), calls = [], settingsOpened = [], reports = [];
  let latestRequired = required, locationRequests = 0, permissionRequests = 0;
  let recordedIn = initialClockIn, recordedOut = null, reads = 0;
  const animations = [], pendingAnimations = [], haptics = [], appListeners = [];
  const shadeListeners = {};
  let motionListener, active = 'active', recordFinished = false, confirmations = 0;
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    stopAnimation() {}
    interpolate(config) { return { value: this, config }; }
  }
  const feedbackNative = {
    ...native, Platform: { OS: 'android' },
    Animated: { Value, View: 'AnimatedView', timing: (value, config) => ({ start(callback) {
      animations.push(config);
      const finish = (finished = true) => { if (finished) value.setValue(config.toValue); callback({ finished }); };
      if (autoAnimation) finish(); else pendingAnimations.push(finish);
    } }) },
    AccessibilityInfo: { isReduceMotionEnabled: async () => reduced, addEventListener: (_event, callback) => {
      motionListener = callback; return { remove() {} };
    } },
    AppState: { get currentState() { return active; }, addEventListener: (_event, callback) => {
      appListeners.push(callback); return { remove() {} };
    } },
  };
  const feedback = load('mobile/src/features/attendance/attendance-feedback.ts', {
    react: h.react, 'react-native': feedbackNative,
    'expo-haptics': { AndroidHaptics: { Confirm: 'confirm' }, performAndroidHapticsAsync: async type => {
      haptics.push(type); if (hapticFailure) throw Error('no motor');
    } },
  });
  const client = { rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'get_my_attendance_today' && failedReads.includes(++reads)) throw Error('offline');
    if (name === 'get_my_attendance_today' && recordFinished && refreshFailure) {
      refreshFailure = false;
      throw Error('refresh offline');
    }
    if (name === 'record_attendance_event' || name === 'qa_validate_attendance_event') {
      if (recordGate) await recordGate;
      if (serverFailure) throw Error('offline');
      recordFinished = true;
    }
    if (name === 'get_my_attendance_today') return { data: {
      work_date: recordFinished ? confirmationDate : '2026-10-09', attendance_required: latestRequired,
      is_workday: isWorkday, day_reason: dayReason,
      clock_in_available: clockInAvailable, clock_in: recordedIn, clock_out: recordedOut,
      remote_work: remoteWork, field_work: fieldWork,
      ...serverDay,
    } };
    if (name === 'get_attendance_workday_status') return { data: calendarDay };
    if (name === 'request_attendance_exception') {
      recordedIn = { status: 'exception_pending', event_at: null, requested_at: '2026-10-09T01:00:00Z' };
      return { data: { ok: true, code: 'EXCEPTION_REQUESTED' } };
    }
    if (persistRecord && name === 'record_attendance_event' && result.ok) {
      const event = { status: confirmationStatus, event_at: '2026-10-09T01:00:00Z', requested_at: null };
      if (args.p_event_type === 'clock_in') recordedIn = event;
      else recordedOut = event;
      if (lostResponse) throw Error('response lost after commit');
    }
    return { data: result };
  } };
  const api = load('mobile/src/features/attendance/attendance-api.ts', {});
  const previewState = load('mobile/src/features/qa/qa-preview-state.ts', {});
  const { AttendanceLocationError } = load('mobile/src/features/attendance/attendance-location.ts', { 'expo-location': {} });
  const card = load('mobile/src/features/attendance/attendance-card.tsx', {
    react: h.react,
    './attendance-feedback': feedback,
    './attendance-diagnostics': {
      syncAttendanceDiagnostics: (_client, owner, action, reason) => {
        if (action) reports.push({ owner, action, reason });
      },
    },
    'react-native': {
      ...feedbackNative,
      Linking: {
        openSettings: async () => { settingsOpened.push('app'); },
        sendIntent: async intent => { settingsOpened.push(intent); },
      },
      Alert: { alert: (_title, _message, buttons) => { confirmations++; buttons.at(-1).onPress(); } },
      AppState: { get currentState() { return active; }, addEventListener: (event, callback) => {
        if (event === 'change') appListeners.push(callback);
        else shadeListeners[event] = callback;
        return { remove() { if (event === 'change') appListeners.splice(appListeners.indexOf(callback), 1); } };
      } },
    },
    './attendance-api': api,
    './attendance-location': {
      AttendanceLocationError,
      getAttendanceLocationBlocker: async requestPermission => {
        if (requestPermission) {
          permissionRequests++;
          if (locationBlocker?.canRequestPermission) locationBlocker = null;
        }
        return locationBlocker && new AttendanceLocationError(
          locationBlocker.code, '가상 위치 설정 안내', locationBlocker.settings, locationBlocker.canRequestPermission,
        );
      },
      getBestAttendancePosition: async ({ onStage }) => {
        locationRequests++;
        onStage('locating');
        if (locationGate) await locationGate;
        if (locationFailure) throw new AttendanceLocationError(locationCode, '가상 위치 실패 안내', locationSettings);
        return { latitude: 1, longitude: 1, accuracy: 5 };
      },
    },
    '@/src/features/qa/qa-preview-state': previewState,
    '@/src/providers/platform-provider': { usePlatform: () => ({ client, session: { user: { id: 'worker' } } }) },
  }, timers);
  const render = () => { h.begin(); return nodes(card.AttendanceCard({ mode, previewScenario })); };
  render();
  const cleanup = h.effects.splice(0).map(effect => effect());
  await settle();
  if (timers) {
    for (const remove of cleanup) remove?.();
    render();
    for (const effect of h.effects.splice(0)) effect();
    await settle();
  }
  return {
    animations, haptics, finishAnimation: (finished = true) => pendingAnimations.shift()?.(finished),
    reduceMotion(value) { motionListener(value); },
    async background() { active = 'background'; appListeners.forEach(fn => fn('background')); await settle(); },
    confirmations: () => confirmations,
    reports, calls, render, settingsOpened, locationRequests: () => locationRequests, changeRequired(value) { latestRequired = value; },
    permissionRequests: () => permissionRequests,
    changeLocationBlocker(value) { locationBlocker = value; },
    async changeQuickLocation(value) {
      shadeListeners.blur();
      locationBlocker = value;
      shadeListeners.focus();
      await settle();
    },
    async pressSecondaryAction() {
      render().filter(node => node?.type === 'Pressable')[1].props.onPress();
      await settle();
    },
    openClockIn() { clockInAvailable = true; },
    async foreground() {
      active = 'active'; appListeners.forEach(fn => fn('active'));
      await settle();
    },
    async press() {
      const button = render().find(node => node?.type === 'Pressable');
      button.props.onPress();
      await settle();
    },
  };
}
const mutations = fixture => fixture.calls.filter(call => !['get_my_attendance_today', 'get_attendance_workday_status'].includes(call.name));

test('Korean midnight refreshes Dec 31 in foreground, or on resume if backgrounded', async () => {
  for (const background of [false, true]) {
    const serverDay = { work_date: '2026-12-31', server_time: '2026-12-31T14:59:59Z' };
    const timers = [];
    const fixture = await attendance({ mode: 'record', required: true, serverDay,
      timers: { setTimeout: (callback, ms) => timers.push({ callback, ms }) } });
    const midnight = timers.find(timer => timer.ms === 1250);
    assert.ok(midnight);
    if (background) await fixture.background();
    const reads = fixture.calls.length;
    Object.assign(serverDay, { work_date: '2027-01-01', server_time: '2026-12-31T15:00:00Z',
      is_workday: false, public_holiday_name: '신정' });
    midnight.callback();
    await settle();
    if (background) {
      assert.equal(fixture.calls.length, reads);
      await fixture.foreground();
    }
    assert.equal(fixture.calls.length, reads + 1);
    const screen = fixture.render();
    assert.ok(screen.includes('오늘은 신정입니다 🎉'));
    assert.ok(screen.includes('공휴일로 출근하지 않습니다.'));
    assert.equal(screen.find(node => node?.type === 'Pressable').props.disabled, true);
    assert.equal(mutations(fixture).length, 0);
  }
});

test('company closure and holiday work preserve server attendance and location requirements', async () => {
  const closed = await attendance({ mode: 'record', required: true, isWorkday: false, serverDay: { company_day_off: true } });
  assert.ok(closed.render().includes('오늘은 회사 휴무일입니다'));
  assert.equal(closed.render().find(node => node?.type === 'Pressable').props.disabled, true);
  const assigned = await attendance({ mode: 'record', required: true, serverDay: { holiday_work_assigned: true } });
  assert.ok(assigned.render().includes('오늘은 휴일 근무일입니다\n회사에서 눌러주세요.'));
  assert.equal(assigned.render().find(node => node?.type === 'Pressable').props.disabled, false);
});

test('QA required employee is disabled; stale eligibility is rechecked before any location/write', async () => {
  const blocked = await attendance({ required: true });
  assert.equal(blocked.render().find(node => node?.type === 'Pressable').props.disabled, true);
  await blocked.press();
  assert.equal(mutations(blocked).length, 0);
  const stale = await attendance();
  stale.changeRequired(true);
  await stale.press();
  assert.equal(mutations(stale).length, 0);
  assert.ok(stale.render().includes('QA 앱에서는 실제 근태를 기록하지 않습니다. 출퇴근 검수 권한 계정으로 확인해주세요.'));
});

test('QA clock-in and clock-out call only no-write RPC and keep local QA progression', async () => {
  const fixture = await attendance();
  await fixture.press();
  await fixture.press();
  assert.deepEqual(mutations(fixture).map(call => call.name), ['qa_validate_attendance_event', 'qa_validate_attendance_event']);
  assert.deepEqual(mutations(fixture).map(call => call.args.p_event_type), ['clock_in', 'clock_out']);
  assert.equal(mutations(fixture)[1].args.p_has_qa_clock_in, true);
  assert.ok(fixture.render().includes('검수 완료'));
});

test('missing QA capability, malformed no-write result and repeated GPS failure never fall back to real writes', async () => {
  for (const options of [
    { result: { ok: false, code: 'FORBIDDEN', writes_attendance: false } },
    { result: { ok: true, writes_attendance: true } },
    { result: { ok: true } },
    { locationFailure: true },
    { result: { ok: false, code: 'LOCATION_UNCERTAIN', writes_attendance: false } },
  ]) {
    const fixture = await attendance(options);
    await fixture.press();
    await fixture.press();
    assert.ok(mutations(fixture).every(call => call.name === 'qa_validate_attendance_event'));
    assert.equal(fixture.render().some(node => node === '관리자 확인 요청'), false);
    assert.equal(fixture.render().some(node => node === '검수 완료' || node === '다시 검수'), false);
  }
});

test('production keeps actual attendance write and repeated GPS exception request', async () => {
  const fixture = await attendance({ mode: 'record', required: true, result: { ok: true } });
  await fixture.press();
  assert.equal(mutations(fixture)[0].name, 'record_attendance_event');
  const failed = await attendance({ mode: 'record', required: true, locationFailure: true, result: { ok: true } });
  await failed.press(); await failed.press();
  const exception = failed.render().find(node => node?.type === 'Pressable' && nodes(node).includes('관리자 확인 요청'));
  assert.ok(exception);
  exception.props.onPress(); await settle();
  assert.equal(mutations(failed)[0].name, 'request_attendance_exception');
});

test('QA suppresses production forced/optional/minimum update and maintenance UI; production still renders', () => {
  for (const qa of [true, false]) {
    const h = hooks();
    let decisions = 0;
    const lifecycle = load('mobile/src/platform/update-lifecycle.tsx', {
      react: h.react, 'react-native': native, 'expo-linking': {},
      './app-variant': { isQaApp: qa }, './secure-storage': { secureSessionStorage: {} },
      './release-policy': { installedAppVersion: () => ({ version: '0.1.3', versionCode: 4 }), decidePlayUpdate: (_installed, _code, policy) => { if (policy) decisions++; return 'none'; } },
      './play-update-adapter': { getAvailablePlayVersion: async () => null },
      './config': {},
      '@/src/providers/platform-provider': { usePlatform: () => ({ config: { mobileRelease: { forceUpdate: true, minimumVersionCode: 999, maintenanceMode: true } } }) },
    });
    h.begin(); const rendered = lifecycle.UpdateLifecycle();
    assert.equal(rendered === null, qa);
    assert.equal(decisions, qa ? 0 : 1);
  }
});

test('QA skips automatic push enrollment while notification routes stay active; production enrolls', async () => {
  for (const qa of [true, false]) {
    const h = hooks(), routes = [], registrations = [];
    let listener;
    const bridge = load('mobile/src/notifications/push-notification-bridge.tsx', {
      react: h.react, 'expo-router': { useRouter: () => ({ push: path => routes.push(path) }) },
      'expo-notifications': {
        getLastNotificationResponseAsync: async () => null, clearLastNotificationResponseAsync: async () => {},
        addNotificationResponseReceivedListener: fn => { listener = fn; return { remove() {} }; },
        addPushTokenListener: () => ({ remove() {} }),
      },
      '@/src/features/notices/notice-api': { noticeDeepLinkPath: id => `/notices/${id}` },
      '@/src/features/schedules/schedule-api': { scheduleDeepLinkPath: id => `/schedules/${id}` },
      './push-registration': { registerCurrentPushDevice: async (_client, options) => registrations.push(options) },
      '@/src/platform/app-variant': { isQaApp: qa },
      '@/src/providers/platform-provider': { usePlatform: () => ({ client: {}, session: { access_token: 'fixture', user: { id: 'tester' } } }) },
    });
    h.begin(); bridge.PushNotificationBridge();
    for (const effect of h.effects.splice(0)) effect();
    await settle();
    assert.equal(registrations.length, qa ? 0 : 1);
    for (const target of ['notice', 'schedule']) {
      const response = { notification: { request: { identifier: target, content: { data: { target, [`${target}Id`]: 'fixture' } } } } };
      listener(response);
      listener(response); // OS cold/warm delivery of the same tap opens only once.
    }
    await settle();
    assert.deepEqual(routes, ['/notices/fixture', '/schedules/fixture']);
  }
});

test('Hangul Day preview shows server-matching holiday label, disables clock-in and never requests GPS', async () => {
  const fixture = await attendance({ mode: 'preview', previewScenario: 'hangul', required: false });
  const button = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.accessibilityLabel, '오늘은 출근일이 아닙니다');
  assert.ok(fixture.render().includes('한글날'));
  await fixture.press();
  assert.deepEqual(mutations(fixture), []);
  assert.equal(fixture.locationRequests(), 0);
});

test('cold notice response survives login, then opens exactly once without acknowledging', async () => {
  const h = hooks(), routes = [];
  let session = null, cleared = 0, listener;
  const response = { actionIdentifier: 'default', notification: { request: { identifier: 'notice-cold',
    content: { data: { target: 'notice', noticeId: 'notice-1' } } } } };
  const router = { push: path => routes.push(path) };
  const bridge = load('mobile/src/notifications/push-notification-bridge.tsx', {
    react: h.react, 'expo-router': { useRouter: () => router },
    'expo-notifications': {
      getLastNotificationResponseAsync: async () => response,
      clearLastNotificationResponseAsync: async () => { cleared++; },
      addNotificationResponseReceivedListener: fn => { listener = fn; return { remove() {} }; },
    },
    '@/src/features/notices/notice-api': { noticeDeepLinkPath: id => `/notices/${id}` },
    '@/src/features/schedules/schedule-api': { scheduleDeepLinkPath: id => `/schedules/${id}` },
    './push-registration': {}, '@/src/platform/app-variant': { isQaApp: true },
    '@/src/providers/platform-provider': { usePlatform: () => ({ client: null, session }) },
  });
  const render = async () => { h.begin(); bridge.PushNotificationBridge(); for (const effect of h.effects.splice(0)) effect(); await settle(); };
  await render(); assert.equal(routes.length, 0); assert.equal(cleared, 0);
  session = { user: { id: 'tester' }, access_token: 'fixture' };
  await render(); listener(response); await settle();
  assert.deepEqual(routes, ['/notices/notice-1']); assert.equal(cleared, 1);
});

test('QA today uses canonical server KST calendar instead of operator attendance exemption', async () => {
  const fixture = await attendance({ mode: 'preview', previewScenario: 'today', required: false });
  assert.deepEqual(fixture.calls.map(call => call.name).sort(),
    ['get_attendance_workday_status', 'get_my_attendance_today']);
  const button = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(button.props.disabled, true);
  assert.ok(fixture.render().includes('한글날'));
  await fixture.press();
  assert.deepEqual(mutations(fixture), []);
});

test('weekday employee preview shares the production button and confirmation flow with zero writes', async () => {
  const fixture = await attendance({ mode: 'preview', previewScenario: 'workday', required: false });
  const first = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(first.props.disabled, false);
  assert.equal(first.props.accessibilityLabel, '출근하기');
  await fixture.press();
  assert.ok(fixture.render().includes('퇴근하기'));
  await fixture.foreground();
  assert.ok(fixture.render().includes('퇴근하기'), 'same-day foreground should retain the simulated clock-in');
  await fixture.press();
  assert.ok(fixture.render().includes('✓ 오늘 근무 완료'));
  await fixture.foreground();
  assert.ok(fixture.render().includes('✓ 오늘 근무 완료'), 'same-day foreground should retain the completed simulated day');
  assert.ok(fixture.render().includes('다시 체험'));
  assert.ok(fixture.render().includes('가상 체험 · GPS 위치 검사 안 함 · 실제 근태 저장 안 함'));
  assert.ok(fixture.render().includes('가상 출퇴근 내역 · 실제 기록 아님'));
  assert.equal(fixture.render().includes('기록됨'), false, 'preview must not imply real attendance');
  assert.deepEqual(mutations(fixture), []);
  assert.equal(fixture.locationRequests(), 0);
});

test('server calendar failure in QA preview fails closed instead of faking an eligible weekday', async () => {
  const fixture = await attendance({
    mode: 'preview',
    previewScenario: 'today',
    calendarDay: { work_date: '2026-10-09', is_workday: null, reason: '한글날' },
  });
  const button = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(button.props.disabled, true);
  assert.ok(fixture.render().includes('서버 근무일 상태를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.'));
  await fixture.press();
  assert.deepEqual(mutations(fixture), []);
});

test('production ordinary employee respects Hangul Day server closure and blocks attendance', async () => {
  const fixture = await attendance({ mode: 'record', required: true, isWorkday: false, dayReason: '한글날' });
  const button = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.accessibilityLabel, '오늘은 출근일이 아닙니다');
  assert.ok(fixture.render().includes('한글날'));
  await fixture.press();
  assert.deepEqual(mutations(fixture), []);
  assert.equal(fixture.locationRequests(), 0);
});

test('production ordinary employee cannot check in before the server opens at 06:00 KST', async () => {
  const fixture = await attendance({ mode: 'record', required: true, isWorkday: true, clockInAvailable: false });
  const button = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.accessibilityLabel, '출근 전입니다');
  await fixture.press();
  assert.deepEqual(mutations(fixture), []);
});


test('production server state progresses from 06:00 opening through clock-in/out and survives foreground refresh', async () => {
  const fixture = await attendance({ mode: 'record', required: true, clockInAvailable: false, persistRecord: true, result: { ok: true } });
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, true);
  fixture.openClockIn();
  await fixture.foreground();
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, false);
  await fixture.press();
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.accessibilityLabel, '퇴근하기');
  await fixture.foreground();
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.accessibilityLabel, '퇴근하기');
  await fixture.press();
  assert.ok(fixture.render().includes('✓ 오늘 근무 완료'));
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, true);
  await fixture.foreground();
  await fixture.press();
  assert.deepEqual(mutations(fixture).map(call => [call.name, call.args.p_event_type]),
    [['record_attendance_event', 'clock_in'], ['record_attendance_event', 'clock_out']]);
});

test('denied location never writes attendance or offers an exception after repeated taps', async () => {
  for (const mode of ['record', 'qa']) {
    const fixture = await attendance({ mode, required: mode === 'record', locationFailure: true, locationCode: 'PERMISSION_DENIED', locationSettings: 'app' });
    await fixture.press(); await fixture.press();
    assert.deepEqual(mutations(fixture), []);
    assert.ok(fixture.render().includes('가상 위치 실패 안내'));
    assert.ok(fixture.render().includes('앱 위치 권한 열기'));
    assert.equal(fixture.render().includes('관리자 확인 요청'), false);
  }
});

test('disabled phone location blocks clock-in before any GPS read or exception and recovers on return', async () => {
  const off = { code: 'POSITION_UNAVAILABLE', settings: 'device' };
  const fixture = await attendance({ mode: 'record', required: true, locationBlocker: off, persistRecord: true });
  const button = fixture.render().find(node => node?.type === 'Pressable');
  assert.equal(button.props.disabled, true);
  assert.equal(button.props.accessibilityState.disabled, true);
  await fixture.press(); await fixture.press();
  assert.ok(fixture.render().includes('휴대폰 위치 설정 열기'));
  await fixture.pressSecondaryAction();
  assert.deepEqual(fixture.settingsOpened, ['android.settings.LOCATION_SOURCE_SETTINGS']);
  assert.equal(fixture.locationRequests(), 0);
  assert.deepEqual(mutations(fixture), []);
  assert.equal(fixture.render().includes('관리자 확인 요청'), false);
  await fixture.background();
  fixture.changeLocationBlocker(null);
  await fixture.foreground();
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, false);
  await fixture.changeQuickLocation(off);
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, true);
  await fixture.changeQuickLocation(null);
  await fixture.press();
  assert.deepEqual(mutations(fixture).map(call => call.name), ['record_attendance_event']);
});

test('blocked clock-in offers a separate permission action, with no automatic prompt', async () => {
  const fixture = await attendance({ mode: 'record', required: true,
    locationBlocker: { code: 'PERMISSION_DENIED', settings: 'app', canRequestPermission: true } });
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, true);
  assert.ok(fixture.render().includes('위치 권한 허용'));
  await fixture.press();
  assert.equal(fixture.permissionRequests(), 0);
  await fixture.pressSecondaryAction();
  assert.equal(fixture.permissionRequests(), 1);
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, false);
  assert.deepEqual(mutations(fixture), []);
});

test('a settings failure between rendering and tapping disables further clock-in attempts', async () => {
  const fixture = await attendance({ mode: 'record', required: true, locationFailure: true,
    locationCode: 'POSITION_UNAVAILABLE', locationSettings: 'device' });
  await fixture.press(); await fixture.press();
  assert.equal(fixture.locationRequests(), 1);
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, true);
  assert.equal(fixture.render().includes('관리자 확인 요청'), false);
  assert.deepEqual(mutations(fixture), []);
});

test('two GPS timeouts still offer administrator confirmation only while settings are usable', async () => {
  const fixture = await attendance({ mode: 'record', required: true, locationFailure: true });
  await fixture.press();
  assert.equal(fixture.render().includes('관리자 확인 요청'), false);
  await fixture.press();
  assert.ok(fixture.render().includes('관리자 확인 요청'));
  await fixture.pressSecondaryAction();
  assert.deepEqual(mutations(fixture).map(call => call.name), ['request_attendance_exception']);
  assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.accessibilityLabel, '관리자 확인 중');

  const blocked = await attendance({ mode: 'record', required: true, locationFailure: true });
  await blocked.press(); await blocked.press();
  blocked.changeLocationBlocker({ code: 'POSITION_UNAVAILABLE', settings: 'device' });
  await blocked.pressSecondaryAction();
  assert.deepEqual(mutations(blocked), []);
  assert.equal(blocked.render().includes('관리자 확인 요청'), false);
});

test('repeated outside-geofence responses never show success or an exception action', async () => {
  const fixture = await attendance({ mode: 'record', required: true, result: { ok: false, code: 'OUTSIDE_GEOFENCE' } });
  await fixture.press(); await fixture.press(); await fixture.press();
  assert.ok(fixture.render().includes('등록된 근무지에서만 출퇴근할 수 있습니다.'));
  assert.equal(fixture.render().includes('관리자 확인 요청'), false);
  assert.equal(fixture.animations.length, 0);
  assert.deepEqual(mutations(fixture).map(call => call.name), Array(3).fill('record_attendance_event'));
});

test('remote and designated field clock-in keep the server-approved location exemption', async () => {
  for (const work of [{ remoteWork: true }, { fieldWork: { site: '가상 현장', clock_in: true } }]) {
    const fixture = await attendance({ mode: 'record', required: true, locationFailure: true,
      locationBlocker: { code: 'POSITION_UNAVAILABLE', settings: 'device' }, ...work });
    assert.equal(fixture.render().find(node => node?.type === 'Pressable').props.disabled, false);
    await fixture.press();
    assert.equal(fixture.locationRequests(), 0);
    assert.equal(mutations(fixture)[0].args.p_latitude, null);
  }
});

test('SecureStore adapter restores a long session on module restart and removes all chunks on signout', async () => {
  const disk = new Map();
  const secureStore = {
    getItemAsync: async key => disk.get(key) ?? null,
    setItemAsync: async (key, value) => { disk.set(key, value); },
    deleteItemAsync: async key => { disk.delete(key); },
  };
  const freshStorage = () => load('mobile/src/platform/secure-storage.ts', { 'expo-secure-store': secureStore }).secureSessionStorage;
  const key = 'fixture-session', session = JSON.stringify({ fixture: 'x'.repeat(4000) });
  await freshStorage().setItem(key, session);
  assert.equal(await freshStorage().getItem(key), session);
  await freshStorage().setItem(key, 'refreshed-fixture');
  assert.equal(await freshStorage().getItem(key), 'refreshed-fixture');
  assert.equal(disk.size, 1, 'refresh retires old chunks');
  await freshStorage().setItem(key, session);
  await freshStorage().removeItem(key);
  assert.equal(await freshStorage().getItem(key), null);
  assert.equal(disk.size, 0, 'signout must leave no session chunk behind');
});


test('attendance requires a matching completed event for the requested workday before showing success', async () => {
  for (const options of [
    { persistRecord: false }, { refreshFailure: true }, { serverFailure: true },
    { confirmationDate: '2026-10-10' }, { confirmationStatus: 'exception_pending' },
    { result: { ok: true, work_date: '2026-10-10' } },
    { result: { ok: false, code: 'ALREADY_RECORDED' } },
    { persistRecord: false, initialClockIn: { status: 'corrected', event_at: '2026-10-09T01:00:00Z' } },
  ]) {
    const f = await attendance({ mode: 'record', required: true, persistRecord: true, result: { ok: true }, ...options });
    await f.press();
    const label = options.initialClockIn ? '퇴근' : '출근';
    assert.ok(f.render().some(n => typeof n === 'string' && n.startsWith(label + ' 기록을 확인하지 못했습니다.')));
    assert.ok(!f.render().some(n => typeof n === 'string' && n.startsWith('✓ ' + label + ' 기록을 확인했습니다.')));
    assert.equal(mutations(f).length, 1);
    assert.equal(f.haptics.length, 0);
    assert.equal(f.animations.length, 0);
  }
});

test('lost write response recovers clock-in and clock-out by reading without submitting again', async () => {
  const f = await attendance({ mode: 'record', required: true, persistRecord: true, result: { ok: true }, lostResponse: true });
  await f.press();
  assert.ok(f.render().includes('✓ 출근 기록을 확인했습니다.'));
  await f.press();
  assert.ok(f.render().includes('✓ 퇴근 기록을 확인했습니다.'));
  assert.deepEqual(mutations(f).map(call => call.args.p_event_type), ['clock_in', 'clock_out']);
  assert.equal(f.haptics.length, 0);
});

test('returning to the app replaces an unconfirmed message with the saved attendance', async () => {
  const f = await attendance({ mode: 'record', required: true, persistRecord: true, result: { ok: true }, refreshFailure: true });
  await f.press();
  await f.foreground();
  assert.ok(f.render().includes('퇴근하기'));
  assert.ok(!f.render().some(n => typeof n === 'string' && n.includes('기록을 확인하지 못했습니다.')));
  assert.equal(mutations(f).length, 1);
});

test('offline startup, preflight and repeated taps offer a read, never a location fix or a write', async () => {
  for (const failedReads of [[1, 2], [2]]) {
    const f = await attendance({ mode: 'record', required: true, failedReads });
    if (failedReads[0] === 2) await f.press();
    const retry = f.render().find(n => n.type === 'Pressable');
    assert.equal(retry.props.accessibilityLabel, '기록 다시 확인');
    assert.equal(retry.props.disabled, false);
    assert.ok(!f.render().includes('위치 설정 다시 확인'));
    retry.props.onPress(); retry.props.onPress(); await settle();
    assert.equal(f.calls.length, failedReads[0] + 1);
    if (failedReads[0] === 1) await f.press();
    assert.ok(f.render().includes('출근하기'));
    assert.equal(f.locationRequests(), 0);
    assert.deepEqual(mutations(f), []);
  }
});

test('retry after uncertain clock-in or clock-out never repeats a write, GPS or confirmation dialog', async () => {
  for (const remoteWork of [false, true]) for (const checkout of [false, true]) {
    const initialClockIn = checkout ? { status: 'corrected', event_at: '2026-10-09T00:00:00Z' } : null;
    const f = await attendance({ mode: 'record', required: true, remoteWork, initialClockIn, persistRecord: true, result: { ok: true }, refreshFailure: true });
    if (remoteWork && !checkout) assert.ok(f.render().includes('재택근무 출근을 기록해 주세요.'));
    await f.press();
    assert.ok(f.render().includes('기록 다시 확인'));
    await f.press();
    assert.ok(f.render().includes(checkout ? '✓ 오늘 근무 완료' : '퇴근하기'));
    assert.equal(mutations(f).length, 1);
    assert.equal(f.locationRequests(), remoteWork ? 0 : 1);
    assert.equal(f.confirmations(), checkout ? 1 : 0);
    assert.equal(f.haptics.length, 0);
  }
});

test('a missing event still needs a deliberate new tap after a read-only refresh', async () => {
  const f = await attendance({ mode: 'record', required: true, result: { ok: true } });
  await f.press();
  assert.ok(f.render().includes('기록 다시 확인'));
  await f.press();
  assert.equal(mutations(f).length, 1);
  assert.ok(f.render().includes('출근하기'));
  assert.equal(f.locationRequests(), 1);
});

test('invalid location gives a location-specific message without claiming success', async () => {
  const f = await attendance({ mode: 'record', required: true, result: { ok: false, code: 'INVALID_LOCATION' } });
  await f.press();
  assert.ok(f.render().includes('위치 정보를 확인할 수 없습니다. 위치 설정을 확인한 뒤 다시 시도해 주세요.'));
  assert.equal(mutations(f).length, 1);
});

test('confirmed clock-in turns edge-on once, blocks same-frame taps and clock-out until the full 420ms transition ends', async () => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const f = await attendance({ mode: 'record', required: true, persistRecord: true, result: { ok: true }, autoAnimation: false, recordGate: gate });
  const press = f.render().find(n => n.type === 'Pressable');
  press.props.onPress(); press.props.onPress(); await settle();
  assert.equal(mutations(f).length, 1); assert.equal(f.haptics.length, 0); assert.equal(f.animations.length, 0);
  release(); await settle();
  let button = f.render().find(n => n.type === 'Pressable');
  assert.equal(f.haptics.length, 1); assert.equal(f.animations.length, 1);
  assert.equal(button.props.disabled, true); assert.equal(button.props.accessibilityLabel, '출근하기');
  await f.press(); assert.equal(mutations(f).length, 1);
  f.finishAnimation();
  button = f.render().find(n => n.type === 'Pressable');
  assert.equal(button.props.accessibilityLabel, '퇴근하기'); assert.equal(button.props.disabled, true);
  assert.ok(f.render().some(n => typeof n === 'string' && n.includes('출근 완료')));
  f.finishAnimation();
  assert.equal(f.render().find(n => n.type === 'Pressable').props.disabled, false);
  assert.deepEqual(f.animations.map(a => [a.toValue, a.duration, a.useNativeDriver]), [[90,210,true],[0,210,true]]);
  await f.press();
  assert.equal(f.confirmations(), 1); assert.equal(f.haptics.length, 2); assert.equal(f.animations.length, 3);
  assert.equal(f.render().find(n => n.type === 'Pressable').props.accessibilityLabel, '퇴근하기');
  assert.equal(f.render().find(n => n.type === 'Pressable').props.disabled, true);
  f.finishAnimation();
  assert.equal(f.render().find(n => n.type === 'Pressable').props.accessibilityLabel, '✓ 오늘 근무 완료');
  assert.equal(f.animations.length, 4);
  f.finishAnimation();
  assert.ok(f.render().includes('✓ 오늘 근무 완료'));
  await f.foreground(); f.render();
  assert.equal(f.haptics.length, 2); assert.equal(f.animations.length, 4);
});

test('reduce motion uses immediate text; changing it during a turn cancels remaining motion without losing saved state', async () => {
  const reduced = await attendance({ mode: 'preview', previewScenario: 'workday', reduced: true });
  await reduced.press();
  assert.equal(reduced.animations.length, 0); assert.equal(reduced.haptics.length, 1);
  assert.equal(reduced.render().find(n => n.type === 'Pressable').props.accessibilityLabel, '퇴근하기');
  await reduced.press();
  assert.equal(reduced.animations.length, 0); assert.equal(reduced.haptics.length, 2);
  assert.ok(reduced.render().includes('✓ 오늘 근무 완료'));
  const f = await attendance({ mode: 'preview', previewScenario: 'workday', autoAnimation: false });
  await f.press(); f.reduceMotion(true);
  assert.equal(f.render().find(n => n.type === 'Pressable').props.accessibilityLabel, '퇴근하기');
  assert.equal(f.render().find(n => n.type === 'Pressable').props.disabled, false);
  f.finishAnimation(); assert.equal(f.animations.length, 1);
  await f.foreground(); assert.equal(f.haptics.length, 1);
});

test('GPS denial, server errors, already-recorded/approved responses and failed confirmation reads never signal a fresh success', async () => {
  for (const options of [
    { locationFailure: true, locationCode: 'PERMISSION_DENIED' },
    { locationFailure: true }, { serverFailure: true },
    { result: { ok: false, code: 'OUTSIDE_GEOFENCE' } },
    { result: { ok: false, code: 'ALREADY_RECORDED' } },
    { result: { ok: true, code: 'EXCEPTION_APPROVED' } }, { refreshFailure: true },
  ]) {
    const f = await attendance({ mode: 'record', required: true, persistRecord: true, result: { ok: true }, ...options });
    await f.press(); assert.equal(f.haptics.length, 0); assert.equal(f.animations.length, 0);
  }
});

test('initial restored attendance and foreground reads never animate; unsupported haptics do not change a successful result', async () => {
  const restored = await attendance({ mode: 'record', required: true, initialClockIn: { status: 'recorded', event_at: '2026-10-19T00:02:00Z' } });
  assert.equal(restored.render().find(n => n.type === 'Pressable').props.accessibilityLabel, '퇴근하기');
  await restored.foreground(); assert.equal(restored.animations.length, 0); assert.equal(restored.haptics.length, 0);
  const f = await attendance({ mode: 'preview', previewScenario: 'workday', hapticFailure: true });
  await f.press(); assert.ok(f.render().includes('퇴근하기')); assert.equal(f.haptics.length, 1);
  assert.equal(f.animations.length, 2); assert.deepEqual(mutations(f), []); assert.equal(f.locationRequests(), 0);
});

test('QA write guard suppresses feedback; safe QA validates then gives one feedback and never records attendance', async () => {
  const blocked = await attendance({ result: { ok: true, writes_attendance: true } });
  await blocked.press(); assert.equal(blocked.haptics.length, 0); assert.equal(blocked.animations.length, 0);
  const f = await attendance(); await f.press();
  assert.equal(f.haptics.length, 1); assert.equal(f.animations.length, 2);
  assert.deepEqual(mutations(f).map(c => c.name), ['qa_validate_attendance_event']);
});

test('background interrupts rotation without replay; accessibility state follows busy and disabled state', async () => {
  const f = await attendance({ mode: 'preview', previewScenario: 'workday', autoAnimation: false });
  await f.press(); let button = f.render().find(n => n.type === 'Pressable');
  assert.equal(button.props.accessibilityState.busy, true); assert.equal(button.props.accessibilityState.disabled, true);
  await f.background(); f.finishAnimation(); await f.foreground();
  button = f.render().find(n => n.type === 'Pressable');
  assert.equal(button.props.accessibilityState.busy, false); assert.equal(button.props.accessibilityLabel, '퇴근하기');
  assert.equal(f.animations.length, 1); assert.equal(f.haptics.length, 1);
});


test('native animation cancellation releases the action lock and keeps confirmed attendance text', async () => {
  const f = await attendance({ mode: 'preview', previewScenario: 'workday', autoAnimation: false });
  await f.press(); f.finishAnimation(false);
  const button = f.render().find(n => n.type === 'Pressable');
  assert.equal(button.props.disabled, false); assert.equal(button.props.accessibilityLabel, '퇴근하기');
  assert.equal(f.animations.length, 1); assert.equal(f.haptics.length, 1);
});


test('supporting attendance chips only show present events, wrap large text and preserve simulated/exception labels', async () => {
  const f = await attendance({ mode: 'preview', previewScenario: 'workday', reduced: true });
  const chips = () => f.render().filter(n => n.type === 'View' && n.props?.accessible === true);
  assert.equal(chips().length, 0, 'no placeholder clock-in/out before attendance');
  await f.press();
  assert.equal(chips().length, 1); assert.match(chips()[0].props.accessibilityLabel, /가상 출근.*실제 기록 아님/);
  assert.ok(!f.render().some(n => typeof n === 'string' && n.includes('아직 기록 없음')));
  const chipText = f.render().find(n => n.type === 'Text' && n.props?.style?.fontSize === 19 && n.props?.style?.fontWeight === '800');
  assert.equal(chipText.props.numberOfLines, undefined); assert.equal(chipText.props.allowFontScaling, undefined);
  assert.equal(chips()[0].props.style.maxWidth, '100%');
  await f.press(); assert.equal(chips().length, 2);
  assert.match(chips()[1].props.accessibilityLabel, /가상 퇴근.*실제 기록 아님/);
  const exception = await attendance({ mode: 'record', required: true, initialClockIn: { status: 'exception_pending', event_at: null, requested_at: '2026-10-19T00:02:00Z' } });
  const pendingChip = exception.render().find(n => n.type === 'View' && n.props?.accessible === true);
  assert.match(pendingChip.props.accessibilityLabel, /출근.*관리자 확인 중/);
  assert.ok(exception.render().includes('관리자 확인 중'));
});

test('only real user actions report diagnostics, without raw location or replay', async () => {
  for (const [options, reason] of [
    [{ locationFailure: true }, 'TIMEOUT'],
    [{ locationFailure: true, locationCode: 'POSITION_UNAVAILABLE', locationSettings: 'device' }, 'LOCATION_DISABLED'],
    [{ result: { ok: false, code: 'OUTSIDE_GEOFENCE' } }, 'OUTSIDE_GEOFENCE'],
    [{ failedReads: [2] }, 'READ_FAILED'],
    [{ lostResponse: true }, 'UNCONFIRMED'],
  ]) {
    const a = await attendance({ mode: 'record', required: true, ...options });
    assert.deepEqual(a.reports, []);
    await a.press();
    assert.deepEqual(a.reports, [{ owner: 'worker', action: 'clock_in', reason }]);
    assert.ok(mutations(a).length <= 1);
  }
  const retry = await attendance({ mode: 'record', required: true, failedReads: [1,2] });
  assert.deepEqual(retry.reports, []);
  await retry.press();
  assert.deepEqual(retry.reports, [{owner:'worker',action:'lookup',reason:'READ_FAILED'}]);
  assert.equal(mutations(retry).length,0);
  for (const opts of [{mode:'qa',locationFailure:true},{mode:'preview',previewScenario:'workday'},
    {mode:'record',required:true,persistRecord:true,lostResponse:true}]) {
    const a=await attendance(opts);
    await a.press();
    assert.deepEqual(a.reports,[]);
  }
});

test('diagnostics keep eight redacted failures per account, retry separately, clear after acknowledgement', async () => {
  const saved = new Map(), calls = [];
  const storage = { getItem:k=>saved.get(k), setItem:(k,v)=>saved.set(k,v), removeItem:k=>saved.delete(k) };
  const {syncAttendanceDiagnostics:sync} = load('mobile/src/features/attendance/attendance-diagnostics.ts', {
    '@/src/platform/secure-storage': {secureSessionStorage:storage},
  });
  let online = false;
  const client = { rpc(name, params) {
    calls.push({name,params});
    return {abortSignal:async()=>{ if (!online) throw Error('offline'); return {data:true}; }};
  }};
  await Promise.all(Array.from({length:10},(_,i)=>sync(client,'A','clock_in', i===9?'raw server text':'TIMEOUT')));
  assert.equal(calls.at(-1).params.p_reports.length,8);
  assert.equal(calls.at(-1).params.p_reports.at(-1).reason,'OTHER');
  assert.doesNotMatch([...saved.values()].join(''),/raw server text/);
  online=true;
  await sync(client,'B');
  assert.equal(calls.length,10);
  await sync(client,'A');
  assert.equal(calls.length,11);
  assert.ok(calls.every(c=>c.name==='report_attendance_app_failures' && c.params.p_owner==='A'));
  assert.deepEqual(Object.keys(calls.at(-1).params.p_reports[0]).sort(),['action','attempted_at','reason']);
  assert.equal(saved.size,0);
});

test('team push opens once after login and ignores invalid event references or QA',async()=>{
 for (const qa of [true,false]) {
  const h=hooks(),routes=[];
  let session=null,listener;
  const eventId='10000000-0000-4000-8000-000000000001';
  const response=id=>({actionIdentifier:'default',notification:{request:{
    identifier:id,content:{data:{target:'team',eventId:id}}}}});
  const router={push:path=>routes.push(structuredClone(path))};
  const bridge=load('mobile/src/notifications/push-notification-bridge.tsx',{
    react:h.react,'expo-router':{useRouter:()=>router},
    'expo-notifications':{
      getLastNotificationResponseAsync:async()=>response(eventId),
      clearLastNotificationResponseAsync:async()=>{},
      addNotificationResponseReceivedListener:fn=>{listener=fn;return {remove(){}}}
    },
    '@/src/features/notices/notice-api':{},'@/src/features/schedules/schedule-api':{},
    './push-registration':{},'@/src/platform/app-variant':{isQaApp:qa},
    '@/src/providers/platform-provider':{usePlatform:()=>({client:null,session})},
  });
  const render=async()=>{h.begin();bridge.PushNotificationBridge();for(const effect of h.effects.splice(0))effect();await settle()};
  await render();assert.deepEqual(routes,[]);
  session={user:{id:'worker'}};
  await render();listener(response(eventId));listener(response('../outside'));await settle();
  assert.deepEqual(routes,qa?[]:[{pathname:'/team',params:{alert:eventId}}]);
 }
});

test('location and server progress replace stale instructions during a single recording', async () => {
  let located, recorded;
  const f = await attendance({ mode: 'record', required: true, persistRecord: true,
    locationGate: new Promise(resolve => { located = resolve; }),
    recordGate: new Promise(resolve => { recorded = resolve; }) });
  await f.press();
  const button = () => f.render().find(n => n.type === 'Pressable').props;
  assert.equal(button().accessibilityLabel, '위치 확인 중');
  assert.equal(button().disabled, true);
  assert.ok(!f.render().includes('회사에서 눌러주세요.'));
  located(); await settle();
  assert.equal(button().accessibilityLabel, '기록 확인 중');
  await f.press();
  recorded(); await settle();
  assert.equal(mutations(f).length, 1);
  assert.ok(f.render().includes('퇴근하기'));
});

test('field checkout displays only server opening time, including corrected arrivals', async () => {
  const fieldWork = { site: '시험 현장', clock_in: false, clock_out: true, clock_out_opens_at: '2026-10-09T02:00:00Z' };
  const opts = { mode: 'record', required: true, persistRecord: true, fieldWork,
    initialClockIn: { status: 'corrected', event_at: '2026-10-09T00:02:00Z' } };
  const f = await attendance(opts);
  assert.ok(f.render().includes('현장 퇴근 11:00부터'));
  assert.ok(f.render().includes('관리자 보정'));
  await f.press();
  assert.equal(f.locationRequests(), 0);
  assert.equal(f.confirmations(), 1);
  assert.ok(f.render().includes('✓ 오늘 근무 완료'));
  for (const state of [f, await attendance({ ...opts, fieldWork: undefined }),
    await attendance({ ...opts, fieldWork: { ...fieldWork, clock_out_opens_at: 'invalid' } })]) {
    assert.ok(!state.render().some(t => typeof t === 'string' && t.includes('현장 퇴근 ')));
  }
});
