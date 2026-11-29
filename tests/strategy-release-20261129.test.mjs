import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STRATEGY_RELEASE as fixed, OWNER_RELEASE, strategyManifest, strategyBaseline, guardStrategyRelease,
  authorizeStrategyController, requestStrategyBuild } from '../scripts/strategy-release-20261129.mjs';
import { guard } from '../scripts/scheduled-netlify-release.mjs';

const config = JSON.parse(readFileSync(new URL('../deployment/release-policy.json', import.meta.url)));
const sha = 'a'.repeat(40), main = 'b'.repeat(40), at = new Date('2026-11-29T07:00:00Z');
const manifest = { ...fixed, candidate_sha: sha, candidate_pr: 123 };
const payload = { version: 1, release_kind: fixed.kind, repository: fixed.repository, site_id: fixed.site_id,
  branch: fixed.branch, source_sha: sha, controller_sha: main, previous_deploy_id: fixed.previous_deploy_id,
  previous_commit_ref: fixed.previous_commit_ref, run_id: '1234', issued_at: '2026-11-29T06:59:00Z' };
const env = { CONTEXT: 'production', BRANCH: fixed.branch, SITE_ID: fixed.site_id, COMMIT_REF: sha,
  INCOMING_HOOK_TITLE: '48-hour approved main', INCOMING_HOOK_BODY: JSON.stringify(payload) };
const run = { id: 1234, event: 'workflow_dispatch', head_branch: 'main', head_sha: main, run_attempt: 1, status: 'in_progress', conclusion: null,
  path: '.github/workflows/' + fixed.workflow, display_title: 'Strategy release | deploy-once', created_at: payload.issued_at };
const event = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: fixed.repository,
  GITHUB_SHA: main, EXPECTED_MAIN_SHA: main, GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '1234',
  RELEASE_ACTION: 'deploy-once', RELEASE_CONFIRMATION: fixed.kind };
const snapshot = { id: fixed.site_id, published_deploy: { id: fixed.previous_deploy_id, commit_ref: fixed.previous_commit_ref,
  state: 'ready', context: 'production', branch: 'main', published_at: '2026-11-27T17:39:45Z' } };
function getter({ currentMain = main, branchSha = sha, approved = manifest, currentRun = run, published = snapshot } = {}) {
  return async url => ({ ok: true, json: async () => {
    if (url.includes('api.netlify.com')) return published;
    if (url.includes('raw.githubusercontent.com')) return approved;
    if (url.endsWith('/git/ref/heads/main')) return { object: { sha: currentMain } };
    if (url.includes('/git/ref/heads/release/')) return { object: { sha: branchSha } };
    if (url.includes('/actions/runs/')) return currentRun;
    throw new Error('unexpected fixture route');
  } });
}

test('fixed manifest and actual baseline cannot be changed by dispatch inputs', () => {
  assert.equal(strategyManifest(manifest), manifest);
  assert.equal(strategyBaseline(snapshot), snapshot.published_deploy);
  for (const field of ['site_id', 'repository', 'branch', 'previous_deploy_id', 'previous_commit_ref', 'expires_at']) {
    assert.throws(() => strategyManifest({ ...manifest, [field]: 'other' }), /STRATEGY_MANIFEST_INVALID/);
  }
  assert.throws(() => strategyManifest({ ...manifest, candidate_sha: 'main' }), /STRATEGY_MANIFEST_INVALID/);
  assert.throws(() => strategyBaseline({ ...snapshot, published_deploy: { ...snapshot.published_deploy, context: 'branch-deploy' } }), /STRATEGY_PUBLICATION_CHANGED/);
});

test('one-off guard requires actual Production context, exact branch/site/SHA, fresh payload and fixed deadline', async () => {
  assert.equal((await guardStrategyRelease(config, env, { now: at, fetcher: getter() })).source_sha, sha);
  for (const patch of [{ CONTEXT: 'branch-deploy' }, { CONTEXT: 'deploy-preview' }, { BRANCH: 'main' },
    { SITE_ID: 'other' }, { COMMIT_REF: 'c'.repeat(40) }, { INCOMING_HOOK_TITLE: 'other' }]) {
    await assert.rejects(guardStrategyRelease(config, { ...env, ...patch }, { now: at, fetcher: getter() }), /STRATEGY_HOOK_INVALID/);
  }
  for (const patch of [{ issued_at: '2026-11-29T06:00:00Z' }, { issued_at: '2026-11-29T07:01:00Z' },
    { previous_deploy_id: 'other' }, { repository: 'other/repo' }, { run_id: '../other' }]) {
    await assert.rejects(guardStrategyRelease(config, { ...env, INCOMING_HOOK_BODY: JSON.stringify({ ...payload, ...patch }) },
      { now: at, fetcher: getter() }), /STRATEGY_HOOK_INVALID/);
  }
  await assert.rejects(guardStrategyRelease(config, env, { now: new Date(fixed.expires_at), fetcher: getter() }), /STRATEGY_RELEASE_EXPIRED/);
  assert.equal(await guardStrategyRelease(config, { CONTEXT: 'deploy-preview' }, { now: at, fetcher: getter() }), null);
});

test('live main, candidate branch, fixed manifest, actual workflow run and publication all fail closed', async () => {
  for (const fixture of [{ currentMain: 'c'.repeat(40) }, { branchSha: 'c'.repeat(40) },
    { approved: { ...manifest, candidate_sha: 'c'.repeat(40) } }, { currentRun: { ...run, head_sha: 'c'.repeat(40) } },
    { currentRun: { ...run, run_attempt: 2 } }, { currentRun: { ...run, status: 'completed', conclusion: 'cancelled' } },
    { currentRun: { ...run, display_title: 'Strategy release | dry-run' } },
    { published: { ...snapshot, published_deploy: { ...snapshot.published_deploy, id: 'new' } } }]) {
    await assert.rejects(guardStrategyRelease(config, env, { now: at, fetcher: getter(fixture) }), /STRATEGY_(MAIN_MOVED|SOURCE_CHANGED|RUN_INVALID|PUBLICATION_CHANGED)/);
  }
  let reads = 0;
  const original = getter();
  await assert.rejects(guardStrategyRelease(config, env, { now: at, fetcher: async url => {
    if (url.endsWith('/git/ref/heads/main') && ++reads === 2) return { ok: true, json: async () => ({ object: { sha: 'c'.repeat(40) } }) };
    return original(url);
  } }), /STRATEGY_MAIN_MOVED/);
});

test('existing guard routes only the recognized release and records its real source branch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'strategy-release-'));
  try {
    const marker = join(dir, 'production.json');
    const result = await guard({ ...config, marker_path: marker }, env, { now: at, fetcher: getter() });
    assert.equal(result.status, 'STRATEGY_PRODUCTION_ALLOWED');
    assert.equal(JSON.parse(readFileSync(marker)).source_branch, fixed.branch);
    assert.equal(JSON.parse(readFileSync(marker)).source_main_sha, sha);
    assert.equal((await guard(config, { CONTEXT: 'deploy-preview' }, { now: at, fetcher: getter() })).status, 'PREVIEW_ALLOWED');
    await assert.rejects(guard(config, { CONTEXT: 'production', BRANCH: 'main' }, { now: at, fetcher: getter() }), /SCHEDULED_HOOK_REQUIRED/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('controller pins main/run/attempt and allows dry reads without spending the one deploy request', () => {
  const history = { total_count: 1, workflow_runs: [run] };
  authorizeStrategyController(event, manifest, run, history, at);
  for (const patch of [{ GITHUB_REF: 'refs/heads/other' }, { EXPECTED_MAIN_SHA: sha }, { GITHUB_RUN_ATTEMPT: '2' },
    { RELEASE_CONFIRMATION: 'yes' }, { RELEASE_ACTION: 'unknown' }]) {
    assert.throws(() => authorizeStrategyController({ ...event, ...patch }, manifest, run, history, at), /STRATEGY_CONTROLLER_UNAUTHORIZED/);
  }
  const prior = { ...run, id: 1233, created_at: '2026-11-29T06:30:00Z' };
  assert.throws(() => authorizeStrategyController(event, manifest, run, { total_count: 2, workflow_runs: [run, prior] }, at), /STRATEGY_REQUEST_ALREADY_USED/);
  authorizeStrategyController(event, manifest, run, { total_count: 2, workflow_runs: [run,
    { ...prior, display_title: 'Strategy release | dry-run' }] }, at);
  authorizeStrategyController({ ...event, RELEASE_ACTION: 'dry-run' }, manifest,
    { ...run, display_title: 'Strategy release | dry-run' }, history, at);
  assert.throws(() => authorizeStrategyController(event, manifest, run, { total_count: 101, workflow_runs: [run] }, at), /STRATEGY_RUN_HISTORY_INCOMPLETE/);
  for (const total_count of [undefined, -1, 1.5]) {
    assert.throws(() => authorizeStrategyController(event, manifest, run, { total_count, workflow_runs: [run] }, at), /STRATEGY_RUN_HISTORY_INCOMPLETE/);
  }
});

test('one ambiguous hook POST is observed, never retried, and branch deploys cannot count as publication', async () => {
  let posts = 0, reads = 0;
  const result = await requestStrategyBuild(manifest, payload, 'https://api.netlify.com/build_hooks/' + 'a'.repeat(24), {
    attempts: 3, wait: async () => {}, fetcher: async (url, options) => {
      if (options?.method === 'POST') {
        posts++;
        assert.equal(new URL(url).searchParams.get('trigger_branch'), fixed.branch);
        assert.equal(JSON.parse(options.body).source_sha, sha);
        throw new Error('ambiguous network timeout');
      }
      reads++;
      return { ok: true, json: async () => reads === 1 ? snapshot : { ...snapshot, published_deploy: {
        ...snapshot.published_deploy, id: 'new', branch: fixed.branch, commit_ref: sha } } };
    },
  });
  assert.equal(result.status, 'PUBLISHED');
  assert.equal(posts, 1);
  let failedPosts = 0;
  await assert.rejects(requestStrategyBuild(manifest, payload, 'https://api.netlify.com/build_hooks/' + 'a'.repeat(24), {
    attempts: 2, wait: async () => {}, fetcher: async (url, options) => {
      if (options?.method === 'POST') { failedPosts++; return { ok: false }; }
      return { ok: true, json: async () => snapshot };
    },
  }), /STRATEGY_ACK_OR_PUBLICATION_FAILED/);
  assert.equal(failedPosts, 1);
  await assert.rejects(requestStrategyBuild(manifest, payload, 'https://api.netlify.com/build_hooks/' + 'a'.repeat(24), {
    attempts: 1, wait: async () => {}, fetcher: async (url, options) => options?.method === 'POST' ? { ok: true } : {
      ok: true, json: async () => ({ ...snapshot, published_deploy: { ...snapshot.published_deploy,
        id: 'new', branch: fixed.branch, context: 'branch-deploy', commit_ref: sha } }),
    },
  }), /STRATEGY_PUBLICATION_CHANGED/);
});

test('owner-only hook accepts its new baseline and does not reopen the previous release', async () => {
  const owner = OWNER_RELEASE, now = new Date('2026-11-29T13:10:00Z');
  const current = { ...payload, release_kind: owner.kind, previous_deploy_id: owner.previous_deploy_id,
    previous_commit_ref: owner.previous_commit_ref, issued_at: now.toISOString() };
  const published = { ...snapshot, published_deploy: { ...snapshot.published_deploy,
    id: owner.previous_deploy_id, commit_ref: owner.previous_commit_ref } };
  const ownerEnv = { ...env, INCOMING_HOOK_BODY: JSON.stringify(current) };
  const approved = { ...owner, candidate_sha: sha, candidate_pr: 123 };
  assert.equal(await guardStrategyRelease(config, ownerEnv, { now, fetcher: getter({ approved, published }) }).then(result => result.release_kind), owner.kind);
  await assert.rejects(guardStrategyRelease(config, ownerEnv, { now, fetcher: getter({ approved }) }), /STRATEGY_PUBLICATION_CHANGED/);
  await assert.rejects(guardStrategyRelease(config, env, { now, fetcher: getter() }), /STRATEGY_RELEASE_EXPIRED/);
});
