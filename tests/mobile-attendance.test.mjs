import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';

async function text(path) {
  return readFile(new URL(`../${path}`, import.meta.url), 'utf8');
}

test('mobile attendance pins Expo Location and requests foreground use only', async () => {
  const pkg = JSON.parse(await text('mobile/package.json'));
  const app = JSON.parse(await text('mobile/app.json'));
  assert.equal(pkg.dependencies['expo-location'], '57.0.24');
  const plugin = app.expo.plugins.find(item => Array.isArray(item) && item[0] === 'expo-location');
  assert.ok(plugin, 'expo-location config plugin must be present');
  assert.equal(plugin[1].isAndroidBackgroundLocationEnabled, false);
  assert.equal(plugin[1].isAndroidForegroundServiceEnabled, false);
});

test('native attendance location improves accuracy without client-side geofence rules', async () => {
  const location = await text('mobile/src/features/attendance/attendance-location.ts');
  assert.match(location, /requestForegroundPermissionsAsync/);
  assert.match(location, /watchPositionAsync/);
  assert.match(location, /Accuracy\.Highest/);
  assert.match(location, /MAX_ACCEPTABLE_ACCURACY_M = 80/);
  assert.match(location, /FINAL_TIMEOUT_MS = 14000/);
  assert.doesNotMatch(location, /background|startLocationUpdatesAsync|startGeofencingAsync/i);
  assert.doesNotMatch(location, /60\s*\*|radius|haversine|taejang_main/i);
});

const locationSource = ts.transpileModule(await text('mobile/src/features/attendance/attendance-location.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function locationFixture(overrides = {}) {
  const exports = {};
  const timers = new Map();
  const now = 1796100000000;
  const sdk = {
    Accuracy: { High: 4, Highest: 5 },
    getForegroundPermissionsAsync: async () => ({ granted: true, android: { accuracy: 'fine' } }),
    hasServicesEnabledAsync: async () => true,
    ...overrides,
  };
  vm.runInNewContext(locationSource, {
    exports, require: () => sdk, Date: { now: () => now },
    setTimeout: (callback, ms) => { timers.set(ms, callback); return ms; },
    clearTimeout: ms => timers.delete(ms),
  });
  return {
    acquire: exports.getBestAttendancePosition,
    blocker: exports.getAttendanceLocationBlocker,
    runTimer: ms => timers.get(ms)?.(),
    sample: (accuracy, timestamp = now) => ({ coords: { latitude: 35, longitude: 128, accuracy }, timestamp }),
  };
}

test('native attendance recovers a failed subscription using one fresh location request', async () => {
  let retried = 0;
  const fixture = locationFixture({
    watchPositionAsync: async () => { throw Error('watch unavailable'); },
    getCurrentPositionAsync: async options => {
      retried++;
      assert.equal(options.mayShowUserSettingsDialog, false);
      assert.equal(options.timeInterval, 0);
      return fixture.sample(24);
    },
  });
  assert.equal((await fixture.acquire()).accuracy, 24);
  assert.equal(retried, 1);
});

test('native attendance keeps waiting after a slow watch and ignores stale or missing accuracy', async () => {
  let emit;
  let removed = 0;
  let retried = 0;
  const watched = Promise.withResolvers();
  const fixture = locationFixture({
    watchPositionAsync: async (_, callback) => { emit = callback; watched.resolve(); return { remove: () => removed++ }; },
    getCurrentPositionAsync: async () => { retried++; return fixture.sample(15, 0); },
  });
  const result = fixture.acquire();
  await watched.promise;
  emit(fixture.sample(null));
  emit(fixture.sample(125));
  fixture.runTimer(6000);
  await new Promise(resolve => setImmediate(resolve));
  emit(fixture.sample(33));
  assert.equal((await result).accuracy, 33);
  assert.equal(retried, 1);
  assert.equal(removed, 1);
});

test('native attendance distinguishes unavailable providers from a bounded timeout', async () => {
  const rejected = locationFixture({
    watchPositionAsync: async () => { throw Error('watch unavailable'); },
    getCurrentPositionAsync: async () => { throw Error('lookup unavailable'); },
  });
  await assert.rejects(rejected.acquire(), { code: 'POSITION_UNAVAILABLE' });

  const watched = Promise.withResolvers();
  const hanging = locationFixture({
    watchPositionAsync: () => { watched.resolve(); return new Promise(() => {}); },
    getCurrentPositionAsync: () => new Promise(() => {}),
  });
  const timeout = assert.rejects(hanging.acquire(), { code: 'TIMEOUT' });
  await watched.promise;
  hanging.runTimer(6000);
  hanging.runTimer(14000);
  await timeout;
});

test('native attendance guides disabled services, denied permissions and approximate permissions separately', async () => {
  const disabled = locationFixture({ hasServicesEnabledAsync: async () => false });
  await assert.rejects(disabled.acquire(), { code: 'POSITION_UNAVAILABLE', settings: 'device' });
  const denied = locationFixture({ getForegroundPermissionsAsync: async () => ({ granted: false, canAskAgain: false }) });
  await assert.rejects(denied.acquire(), { code: 'PERMISSION_DENIED', settings: 'app' });
  const approximate = locationFixture({ getForegroundPermissionsAsync: async () => ({ granted: true, android: { accuracy: 'coarse' } }) });
  await assert.rejects(approximate.acquire(), { code: 'LOCATION_UNCERTAIN', settings: 'app' });
});

test('checking clock-in settings does not request permission or read coordinates', async () => {
  let prompts = 0;
  let granted = false;
  const fixture = locationFixture({
    getForegroundPermissionsAsync: async () => ({ granted, canAskAgain: true }),
    requestForegroundPermissionsAsync: async () => {
      prompts++;
      granted = true;
      return { granted };
    },
  });
  assert.equal((await fixture.blocker()).canRequestPermission, true);
  await assert.rejects(fixture.acquire({ requestPermission: false }), { code: 'PERMISSION_DENIED' });
  assert.equal(prompts, 0);
  assert.equal(await fixture.blocker(true), null);
  assert.equal(await fixture.blocker(), null);
  assert.equal(prompts, 1);
});

test('mobile attendance reuses existing server RPC contracts', async () => {
  const api = await text('mobile/src/features/attendance/attendance-api.ts');
  assert.match(api, /get_my_attendance_today/);
  assert.match(api, /record_attendance_event/);
  assert.match(api, /request_attendance_exception/);
  assert.match(api, /qa_validate_attendance_event/);
  assert.match(api, /holiday_work_assigned/);
  assert.match(api, /server_time/);
  assert.match(api, /clock_in_available/);
  assert.match(api, /clock_in_available_at/);
  assert.doesNotMatch(api, /attendance_events|attendance_locations|service_role/i);
});

test('holiday and pre-06:00 states disable the single attendance action before GPS', async () => {
  const card = await text('mobile/src/features/attendance/attendance-card.tsx');
  const serverCheck = card.indexOf('const latest = await loadMyAttendanceToday(client)');
  const locationCheck = card.indexOf('await getBestAttendancePosition(');
  assert.ok(serverCheck >= 0 && locationCheck > serverCheck, 'server action state must be rechecked before GPS');
  assert.match(card, /today\?\.is_workday === false/);
  assert.match(card, /title = '오늘은 출근일이 아닙니다'/);
  assert.match(card, /today\?\.clock_in_available === false/);
  assert.match(card, /title = '출근 전입니다'/);
  assert.match(card, /오전 6시부터 출근할 수 있습니다/);
  assert.match(card, /holiday_work_assigned/);
  assert.match(card, /휴일근무일입니다 · 회사에서 눌러주세요/);
  assert.match(card, /setTimeout\(\(\) => void refresh\(\), waitMs \+ 250\)/);
  assert.doesNotMatch(card, /오전 11시부터|11시부터 퇴근/);
});

test('employee attendance UX preserves hard geofence failure and conservative exceptions', async () => {
  const card = await text('mobile/src/features/attendance/attendance-card.tsx');
  assert.match(card, /OUTSIDE_GEOFENCE/);
  assert.match(card, /LOCATION_UNCERTAIN/);
  assert.match(card, /CLOCK_IN_REQUIRED/);
  assert.match(card, /CLOCK_IN_TOO_EARLY/);
  assert.match(card, /PERMISSION_DENIED/);
  assert.match(card, /attempts\.current\[eventType\] < 2/);
  assert.match(card, /관리자 확인 요청/);
  assert.match(card, /Alert\.alert/);
  assert.match(card, /정말 퇴근하시겠습니까/);
  assert.match(card, /text: '취소'/);
  assert.match(card, /text: qaMode \? '검수 계속' : '퇴근하기'/);

  const permissionBranch = card.match(/if \(error\.code === 'PERMISSION_DENIED'\)[\s\S]*?\} else \{/i)?.[0] || '';
  assert.doesNotMatch(permissionBranch, /allowException/);
});

test('employee attendance shows server-authoritative exception and correction results on foreground refresh', async () => {
  const card = await text('mobile/src/features/attendance/attendance-card.tsx');

  assert.match(card, /AppState\.addEventListener\('change'/);
  assert.match(card, /nextState === 'active'/);
  assert.match(card, /exception_pending/);
  assert.match(card, /exception_approved/);
  assert.match(card, /exception_rejected/);
  assert.match(card, /correction_invalidated/);
  assert.match(card, /오늘 출퇴근/);
  assert.match(card, /관리자 보정 확인 필요/);
  assert.match(card, /action = null;/);
});

test('employee mobile home always keeps one attendance block before notice even for non-attendance roles', async () => {
  const home = await text('mobile/app/index.tsx');
  const attendance = home.indexOf('<AttendanceCard');
  const notices = home.indexOf('<NoticeHomeAction');
  assert.ok(attendance >= 0 && notices > attendance, 'attendance must precede notices');
  assert.doesNotMatch(home, /canRecordAttendance\s*\?\s*<AttendanceCard/);
  assert.match(home, /<AttendanceCard[\s\S]*?minHeight=\{actionHeight\}/);
});
