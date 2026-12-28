'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const workspace = read('app/assets/phase-c-workspace-v2.js');
const migration = read('supabase/migrations/20261006065444_promotion_lead_authoring_flow.sql');
const browserGate = read('tests/browser/promotion-authoring-upload-gate.html');
const browserRunner = read('scripts/run-promotion-browser-gate.mjs');

test('promotion authoring uses explicit disclosure choice instead of guessing from ordinary numbers', () => {
  assert.match(workspace, /중요 금액·수치 포함/);
  assert.match(workspace, /\['no', '아니오'\]/);
  assert.match(workspace, /existingItem\?\.number_or_amount \|\| 'no'/);
  assert.match(workspace, /p_number_or_amount: formState\.numberOrAmount\.value/);
  assert.doesNotMatch(workspace, /function containsNumbers|containsNumbers\(body\)/);
});

test('promotion authoring reads the live app session before browser-storage fallbacks and can refresh it', () => {
  assert.match(workspace, /app\(\)\?\.getSession\?\.\(\)/);
  assert.match(workspace, /storedSession\(window\.localStorage\)/);
  assert.match(workspace, /storedSession\(window\.sessionStorage\)/);
  assert.match(workspace, /app\(\)\?\.refreshSession/);
  assert.match(workspace, /tokenExpiresSoon/);
  assert.match(workspace, /response\.status === 401/);
  assert.match(workspace, /response\.status === 403 && payload\?\.error === 'FORBIDDEN'/);
});

test('promotion photo upload reports safe diagnostics without changing the storage contract', () => {
  assert.match(workspace, /uploadUserId/);
  assert.match(workspace, /auth\?\.user\?\.id \|\| auth\?\.user_id \|\| jwtSubject/);
  assert.match(workspace, /storage\/v1\/object\/promotion-media/);
  assert.match(workspace, /storage\/v1\/object\/public\/promotion-media/);
  assert.match(workspace, /\[promotion-media-upload\]/);
  assert.match(workspace, /status === 401/);
  assert.match(workspace, /status === 403/);
  assert.match(workspace, /status === 413/);
  assert.match(workspace, /status >= 500/);
  assert.match(workspace, /NETWORK_ERROR/);
  assert.doesNotMatch(workspace, /console\.(?:log|warn)\([^\n]*(?:access_token|Authorization)/);
});

test('promotion lead submission requires operations approval and forbids self review', () => {
  assert.match(migration, /current_user_has_role\('promotion_lead'\)/);
  assert.match(migration, /return public\.private_submit_promotion_revision_pre148\(p_content_id\)/);
  assert.match(migration, /greatest\([\s\S]*'operations'::public\.promotion_review_stage/);
  assert.match(migration, /lifecycle = 'review_pending'/);
  assert.match(migration, /values \([\s\S]*revision_row\.id,[\s\S]*'operations',[\s\S]*actor_id/);
  assert.match(migration, /PROMOTION_SELF_REVIEW_FORBIDDEN/);
  assert.match(migration, /pending_stage = 'operations'/);
  assert.match(migration, /decided_by_profile_id,[\s\S]*actor_id/);
  assert.match(migration, /운영총괄 승인으로 작성자 자체검토 없이 lead 검토 충족/);
  assert.doesNotMatch(migration, /lead_stage_auto_satisfied|운영팀장 직접 작성: lead 수동 검토 단계 자동 충족/);
});

test('browser gate exercises a real File object through upload, save and submit', () => {
  assert.match(browserGate, /new File\(/);
  assert.match(browserGate, /new DataTransfer\(/);
  assert.match(browserGate, /storageCalls/);
  assert.match(browserGate, /p_public_media/);
  assert.match(browserGate, /p_hero_image_url/);
  assert.match(browserGate, /p_number_or_amount === 'no'/);
  assert.match(browserGate, /저장 후 운영총괄 승인 요청/);
  assert.match(browserGate, /사진 저장 권한/);
  assert.match(browserRunner, /promotion-authoring-upload-gate\.html/);
});


test('lead and operations V2 link importer explains YouTube metadata limits without dropping Blog body support', () => {
  assert.match(workspace, /fetchExternalMeta\(requestedUrl, false, metaController\)/);
  assert.match(workspace, /metadata\.site_name === 'YouTube'/);
  assert.match(workspace, /유튜브 영상 제목·썸네일을 가져왔습니다/);
  assert.match(workspace, /영상 본문은 직접 작성해 주세요/);
  assert.match(workspace, /!externalSource && !body\.value\.trim/);
  assert.match(workspace, /if \(metadata\.title && !title\.value\.trim\(\) && titleRevision === initialTitleRevision\) title\.value = metadata\.title/);
  assert.doesNotMatch(workspace, /state\.heroImage = metadata\.image/);
  assert.match(workspace, /원문 썸네일은 참고용/);
});

test('metadata response body can remain pending after the authenticated retry has been sent', async () => {
  const vm = require('node:vm');
  const metaSource = workspace.slice(workspace.indexOf('  async function fetchExternalMeta('), workspace.indexOf('  function summaryFromBody('));
  const handlerStart = workspace.indexOf("async () => {", workspace.indexOf("const metaButton = button('링크에서"));
  const handlerEnd = workspace.indexOf('    }, true);', handlerStart);
  const handlerSource = workspace.slice(handlerStart, handlerEnd) + '}';
  let releaseBody;
  const delayedBody = new Promise(resolve => { releaseBody = resolve; });
  let calls = 0, refreshes = 0;
  const title = { value: '' }, body = { value: '' }, metaButton = { disabled: false };
  const context = vm.createContext({
    authenticatedSession: async () => ({ access_token: 'original-fixture-token' }),
    refreshAuthSession: async () => { refreshes++; return { access_token: 'refreshed-fixture-token' }; },
    fetch: async (_url, options) => {
      calls++;
      assert.equal(options.headers.Authorization, calls === 1 ? 'Bearer original-fixture-token' : 'Bearer refreshed-fixture-token');
      return calls === 1
        ? { status: 403, ok: false, json: async () => ({ error: 'FORBIDDEN' }) }
        : { status: 200, ok: true, json: () => delayedBody };
    },
    AbortController, setTimeout, clearTimeout, autoTimer: null, metaController: null, titleRevision: 0, bodyRevision: 0,
    officialBlogKey: () => '', importGeneration: 0, form: { isConnected: true },
    external: { value: 'https://example.test/article' }, title, body, metaButton,
    linkToolsSource: () => null,
    metaStatus: { textContent: '', dataset: {} }, metaPreview: { replaceChildren() {}, append() {} },
    el: () => ({ append() {} }), renderLivePreview() {}, window: { alert() { throw Error('unexpected alert'); } }
  });
  vm.runInContext(metaSource, context);
  const handler = vm.runInContext('(' + handlerSource + ')', context);
  const helper = browserGate.slice(browserGate.indexOf('    async function importLinkMetadata('), browserGate.indexOf("    window.addEventListener('load'"));
  let run, finished = false;
  metaButton.click = () => { run = handler(); };
  context.buttonByText = () => metaButton;
  context.assert = (condition, message) => assert.ok(condition, message);
  context.wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  vm.runInContext(helper, context);
  const ready = context.importLinkMetadata().then(() => { finished = true; });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(calls, 2);
  assert.equal(refreshes, 1);
  assert.equal(title.value, '', 'the old fixed-100ms assertion runs before response-body completion');
  assert.equal(metaButton.disabled, true);
  assert.equal(finished, false, 'readiness waits for the UI handler, not request count');
  releaseBody({ title: '태장 링크 테스트', article_text: '링크에서 가져온 본문' });
  await run;
  await ready;
  assert.equal(metaButton.disabled, false);
  assert.equal(title.value, '태장 링크 테스트');
  assert.equal(body.value, '링크에서 가져온 본문');
  metaButton.click = () => { metaButton.disabled = true; };
  await assert.rejects(context.importLinkMetadata(20), /링크 메타 처리 완료 시간 초과/);
});
