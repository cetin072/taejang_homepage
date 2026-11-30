import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRequire } from 'node:module';
import vm from 'node:vm';

async function text(path) {
  return readFile(new URL(`../${path}`, import.meta.url), 'utf8');
}

test('mobile remote push dependencies and project id are explicit', async () => {
  const pkg = JSON.parse(await text('mobile/package.json'));
  const env = await text('mobile/.env.example');
  assert.equal(pkg.dependencies['expo-device'], '57.0.2');
  assert.equal(pkg.dependencies['expo-crypto'], '57.0.4');
  assert.match(env, /EXPO_PUBLIC_EAS_PROJECT_ID=/);
  assert.doesNotMatch(env, /EXPO_PUSH_ACCESS_TOKEN|SERVICE_ROLE|PRIVATE_KEY/i);
});

test('mobile push registration requires physical device, project id, permission, and guarded RPC', async () => {
  const source = await text('mobile/src/notifications/push-registration.ts');
  assert.match(source, /Device\.isDevice/);
  assert.match(source, /EXPO_PUBLIC_EAS_PROJECT_ID/);
  assert.match(source, /getExpoPushTokenAsync\(\{\s*projectId:/);
  assert.match(source, /register_my_notification_device/);
  assert.match(source, /disable_my_notification_device/);
  assert.match(source, /Crypto\.randomUUID\(\)/);
  assert.doesNotMatch(source, /console\.(?:log|info|debug).*token/i);
});

test('notification response opens the exact notice route on cold and warm start', async () => {
  const bridge = await text('mobile/src/notifications/push-notification-bridge.tsx');
  assert.match(bridge, /getLastNotificationResponseAsync/);
  assert.match(bridge, /addNotificationResponseReceivedListener/);
  assert.match(bridge, /noticeDeepLinkPath/);
  assert.match(bridge, /target.*notice/s);
  assert.match(bridge, /clearLastNotificationResponseAsync/);
});

test('signout best-effort disables device before ending auth session', async () => {
  const provider = await text('mobile/src/providers/platform-provider.tsx');
  const disableIndex = provider.indexOf('disableCurrentPushDevice(client)');
  const signOutIndex = provider.indexOf('client.auth.signOut()');
  assert.ok(disableIndex >= 0 && signOutIndex > disableIndex);
  assert.match(provider, /Signing out must still work if the device-disable request is offline/);
});

test('push infrastructure remains available without a technical setup card on the first home', async () => {
  const home = await text('mobile/app/index.tsx');
  const native = await text('mobile/src/notifications/native-notifications.ts');
  assert.doesNotMatch(home, /registerCurrentPushDevice|중요공지 알림 준비|알림 권한 준비/);
  assert.match(native, /remotePushTokenRegistrationImplemented:\s*true/);
});

test('attendance prompt requests permission only in context and respects a device-wide seven-day cooldown', async () => {
  const { attendanceNotificationAction } = await loadTs('mobile/src/notifications/attendance-notification-policy.ts');
  const now = Date.UTC(2026, 10, 30);
  const week = 7 * 24 * 60 * 60 * 1000;
  const defaultInput = { granted: false, canAskAgain: true, channelBlocked: false, lastPromptAt: null, now };
  assert.equal(attendanceNotificationAction(defaultInput), 'request');
  assert.equal(attendanceNotificationAction({ ...defaultInput, canAskAgain: false }), 'settings');
  assert.equal(attendanceNotificationAction({ ...defaultInput, granted: true }), null);
  assert.equal(attendanceNotificationAction({ ...defaultInput, granted: true, channelBlocked: true }), 'settings');
  assert.equal(attendanceNotificationAction({ ...defaultInput, lastPromptAt: String(now - week + 1) }), null);
  assert.equal(attendanceNotificationAction({ ...defaultInput, lastPromptAt: String(now - week) }), 'request');
  assert.equal(attendanceNotificationAction({ ...defaultInput, lastPromptAt: 'invalid' }), 'request');

  const home = await text('mobile/app/index.tsx');
  const prompt = await text('mobile/src/notifications/attendance-notification-prompt.tsx');
  assert.ok(home.indexOf('<AttendanceNotificationPrompt') > home.indexOf("account_status !== 'active'"));
  assert.match(home, /!isQaApp \? <AttendanceNotificationPrompt/);
  assert.match(prompt, /useFocusEffect/);
  assert.match(prompt, /pushDeviceConfiguration\(\).status !== 'ready'/);
  assert.match(prompt, /getNotificationChannelAsync/);
  assert.match(prompt, /text: '나중에', style: 'cancel'/);
  assert.match(prompt, /Linking.openSettings\(\)/);
  assert.match(prompt, /requestPermission: false/);
});

const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
async function loadTs(path, modules = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(await text(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { ...globals, exports, require: name => {
    assert.ok(name in modules, `Unexpected dependency: ${name}`);
    return modules[name];
  } });
  return exports;
}

async function simulateAttendanceHome({ granted = false, canAskAgain = true, blocked = false, last = null } = {}) {
  const alerts = [];
  const registration = [];
  const appState = { currentState: 'active', addEventListener: (_event, listener) => {
    appState.listener = listener;
    return { remove() {} };
  } };
  const session = { user: { id: 'qa-account' } };
  let launch;
  let settingsOpened = 0;
  const { AttendanceNotificationPrompt } = await loadTs('mobile/src/notifications/attendance-notification-prompt.tsx', {
    'expo-router': { useFocusEffect: run => run() },
    'expo-notifications': {
      getPermissionsAsync: async () => ({ granted, canAskAgain }),
      getNotificationChannelAsync: async () => ({ importance: blocked ? 0 : 4 }),
      AndroidImportance: { NONE: 0 },
    },
    react: { useCallback: fn => fn, useRef: current => ({ current }) },
    'react-native': {
      Alert: { alert: (...args) => alerts.push(args) },
      AppState: appState,
      Linking: { openSettings: async () => { settingsOpened++; } },
      Platform: { OS: 'android' },
    },
    '@/src/platform/secure-storage': { secureSessionStorage: {
      getItem: async () => last, setItem: async (_key, value) => { last = value; },
    } },
    '@/src/providers/platform-provider': { usePlatform: () => ({
      session, client: { auth: { getSession: async () => ({ data: { session } }) } },
    }) },
    './attendance-notification-policy': await loadTs('mobile/src/notifications/attendance-notification-policy.ts'),
    './native-notifications': { nativeNotificationFoundation: { channelId: 'test' } },
    './push-registration': {
      pushDeviceConfiguration: () => ({ status: 'ready' }),
      registerCurrentPushDevice: async (_client, { requestPermission }) => {
        registration.push(requestPermission);
        return { status: requestPermission ? 'permission_required' : 'registered' };
      },
    },
  }, { setTimeout: run => { launch = run; }, clearTimeout() {} });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  AttendanceNotificationPrompt();
  launch();
  await settle();
  return { alerts, registration, appState, settle, settingsOpened: () => settingsOpened, allow: () => {
    granted = true;
    blocked = false;
  } };
}

test('attendance home does not request Android permission until the user taps enable', async () => {
  const sim = await simulateAttendanceHome();
  assert.equal(sim.alerts.length, 1);
  assert.deepEqual(sim.registration, []);
  sim.alerts[0][2][1].onPress();
  await sim.settle();
  assert.deepEqual(sim.registration, [true]);
  sim.appState.listener('active');
  await sim.settle();
  assert.equal(sim.alerts.length, 1);
});

test('attendance home opens Settings for a blocked channel and registers after returning with permission', async () => {
  const sim = await simulateAttendanceHome({ granted: true, blocked: true });
  sim.alerts[0][2][1].onPress();
  await sim.settle();
  assert.equal(sim.settingsOpened(), 1);
  assert.deepEqual(sim.registration, []);
  sim.allow();
  sim.appState.listener('active');
  await sim.settle();
  assert.deepEqual(sim.registration, [false]);
  assert.equal(sim.alerts.length, 1);
});

test('attendance home keeps the dialog closed if already enabled or recently dismissed', async () => {
  for (const options of [{ granted: true }, { last: String(Date.now() - 60_000) }]) {
    const sim = await simulateAttendanceHome(options);
    assert.equal(sim.alerts.length, 0);
    assert.deepEqual(sim.registration, []);
  }
});
