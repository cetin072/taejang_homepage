import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

async function loadForegroundWatcher() {
  const source = await read('mobile/src/platform/auth-foreground.ts');
  return import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString('base64')}`);
}

function appStateMock(currentState) {
  let notify;
  return {
    currentState,
    addEventListener(event, listener) {
      assert.equal(event, 'change');
      notify = listener;
      return { remove() { notify = undefined; } };
    },
    emit(state) { notify?.(state); },
  };
}

test('cold boot starts auto refresh without forced token rotation; real resume still refreshes', async () => {
  const { watchAuthForeground } = await loadForegroundWatcher();
  for (const initial of ['active', null]) {
    const source = appStateMock(initial);
    const calls = [];
    const subscription = watchAuthForeground(source, {
      start: () => calls.push('start'),
      stop: () => calls.push('stop'),
      refresh: () => calls.push('force refresh'),
    });
    source.emit('active');
    source.emit('active');
    assert.deepEqual(calls, ['start']);
    source.emit('background');
    source.emit('background');
    source.emit('active');
    assert.deepEqual(calls, ['start', 'stop', 'start', 'force refresh']);
    subscription.remove();
    source.emit('background');
    assert.equal(calls.length, 4);
  }
});

test('Expo plugin installs one Gradle R8 setting and switches only the default release preset', async () => {
  const app = JSON.parse(await read('mobile/app.json'));
  assert.ok(app.expo.plugins.includes('./plugins/with-release-r8'));
  const module = { exports: {} };
  const withMod = key => (config, transform) => ({ ...config, [key]: transform({ modResults: config[key] }).modResults });
  runInNewContext(await read('mobile/plugins/with-release-r8.js'), {
    module,
    require(name) {
      assert.equal(name, '@expo/config-plugins');
      return { withGradleProperties: withMod('props'), withAppBuildGradle: withMod('gradle') };
    },
  });
  const key = 'android.enableMinifyInReleaseBuilds';
  const input = {
    props: [{ type: 'property', key, value: 'false' }, { type: 'property', key: 'android.useAndroidX', value: 'true' }],
    gradle: { contents: `def enabled = findProperty('${key}')\n release { minifyEnabled enabled; proguardFiles getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro" }` },
  };
  const result = module.exports(input);
  assert.equal(result.props.filter(property => property.key === key).length, 1);
  assert.equal(result.props.find(property => property.key === key).value, 'true');
  assert.equal(result.props.find(property => property.key === 'android.useAndroidX').value, 'true');
  assert.match(result.gradle.contents, /getDefaultProguardFile\("proguard-android-optimize\.txt"\), "proguard-rules\.pro"/);
  assert.throws(() => module.exports({ ...input, gradle: { contents: 'unknown template' } }), /R8 configuration changed/);
});
