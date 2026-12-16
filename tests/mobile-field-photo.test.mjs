import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../mobile/'+path, import.meta.url), 'utf8');
const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const code = ts.transpileModule(read('src/features/team/photo.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const name = '00000000-0000-4000-8000-000000000001.jpg';
const encoded = 'cache/ImageManipulator/'+name;
const captured = 'cache/FieldPhoto/'+name;

function fixture({ capture = name, fail = false, cancel = false } = {}) {
  const removed = [], reads = [], actions = [];
  // Synthetic encoder output with an APP1 segment followed by scan data.
  let bytes = Uint8Array.from([255,216,255,225,0,6,71,80,83,0,255,218,...Array(40).fill(0),255,217]);
  class File {
    constructor(...parts) { this.uri=parts.join('/'); this.name=this.uri.split('/').at(-1); }
    get size() { return bytes.length; }
    get exists() { return true; }
    bytes() { return bytes; }
    write(data) { bytes=data; }
    base64() { return Buffer.from(bytes).toString('base64'); }
    delete() { removed.push(this.uri); }
  }
  const modules = {
    expo: { requireOptionalNativeModule: () => ({capture: async () => {actions.push('capture'); return capture;}}) },
    'expo-file-system': { File, Paths:{cache:'cache'} },
    'expo-image-picker': { launchImageLibraryAsync: async options => {
      actions.push('album'); assert.equal(options.exif,false);
      return { canceled:cancel, assets:[{uri:'original.jpg'}] };
    } },
    'expo-image-manipulator': { SaveFormat:{JPEG:'jpeg'}, ImageManipulator:{manipulate(source){
      reads.push(source);
      return {resize(){}, release(){}, async renderAsync(){
        if (fail) throw Error('decode failed');
        return {width:960,height:540,release(){}, saveAsync: async ()=>({uri:encoded})};
      }};
    }} },
  };
  const api = {};
  vm.runInNewContext(code, { exports:api, require:k=>modules[k] });
  return { select:api.selectPhoto, removed, reads, actions };
}

test('selected and captured photos are re-encoded without metadata and only temporary files are removed', async () => {
  for (const camera of [true,false]) {
    const f=fixture();
    const bytes = Buffer.from(await f.select(camera),'base64');
    assert.equal(bytes.includes('GPS'),false);
    assert.deepEqual(f.actions,[camera?'capture':'album']);
    assert.deepEqual(f.reads,[camera?captured:'original.jpg']);
    assert.deepEqual(f.removed,camera?[encoded,captured]:[encoded]);
  }
});

test('cancel, decode failure and foreign capture paths never send a replacement', async () => {
  const cancelled=fixture({capture:null,cancel:true});
  assert.equal(await cancelled.select(true),null);
  assert.equal(await cancelled.select(false),null);
  assert.deepEqual(cancelled.reads,[]);
  const bad=fixture({fail:true});
  await assert.rejects(bad.select(true));
  assert.deepEqual(bad.removed,[captured]);
  const foreign=fixture({capture:'../original.jpg'});
  await assert.rejects(foreign.select(true));
  assert.deepEqual(foreign.reads,[]);
  assert.deepEqual(foreign.removed,[]);
});

test('Android capture delegates to the camera with a scoped output URI and no added permission', () => {
  const base='modules/taejang-field-photo/android/src/main/';
  const gradle=read('modules/taejang-field-photo/android/build.gradle');
  assert.match(gradle,/defaultConfig\s*\{[^}]*versionName\s+'[^']+'/);
  const manifest=read(base+'AndroidManifest.xml');
  assert.doesNotMatch(manifest,/uses-permission/);
  assert.match(manifest,/android:exported="false"/);
  assert.match(read(base+'res/xml/field_photo_paths.xml'),/path="FieldPhoto\/"/);
  const picker=JSON.parse(read('app.json')).expo.plugins.find(p=>p[0]==='expo-image-picker')[1];
  assert.equal(picker.cameraPermission,false);
  assert.equal(picker.microphonePermission,false);
});
