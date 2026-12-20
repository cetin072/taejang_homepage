import test from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGY_RELEASE as fixed, OWNER_RELEASE } from '../scripts/strategy-release-20261129.mjs';
import { releaseStrategy, candidateChecks, REQUIRED_WORKFLOWS, CONTROLLER_FILES } from '../scripts/strategy-release-controller-20261129.mjs';

const sha = 'a'.repeat(40), main = 'b'.repeat(40);
const manifest = { ...fixed, candidate_sha: sha, candidate_pr: 123 };
const env = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: fixed.repository,
  GITHUB_SHA: main, EXPECTED_MAIN_SHA: main, GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '1234',
  RELEASE_ACTION: 'deploy-once', RELEASE_CONFIRMATION: fixed.kind };
const run = { id: 1234, event: 'workflow_dispatch', head_branch: 'main', head_sha: main, run_attempt: 1, status: 'in_progress', conclusion: null,
  path: '.github/workflows/' + fixed.workflow, display_title: 'Strategy release | deploy-once', created_at: '2026-11-29T06:50:00Z' };
const checks = { total_count: REQUIRED_WORKFLOWS.length, workflow_runs: REQUIRED_WORKFLOWS.map((required, i) => ({
  id: i + 1, path: '.github/workflows/' + required.path, event: required.event, head_sha: sha, head_branch: fixed.branch,
  status: 'completed', conclusion: 'success',
})) };
const snapshot = { id: fixed.site_id, published_deploy: { id: fixed.previous_deploy_id, commit_ref: fixed.previous_commit_ref,
  state: 'ready', context: 'production', published_at: '2026-11-27T17:39:45Z' } };
function fixture({ action = 'deploy-once', override = {} } = {}) {
  const calls = { posts: 0, payload: null, reads: 0 };
  const options = { manifest, env: { ...env, RELEASE_ACTION: action }, now: () => new Date('2026-11-29T07:00:00Z'),
    isAncestor: async () => true,
    changes: async (a) => a === fixed.main_checkpoint_sha ? CONTROLLER_FILES : ['app/assets/strategy-reports.mjs'],
    snapshot: async () => snapshot,
    api: async route => {
      calls.reads++;
      if (route === '/actions/runs/1234') return { ...run, display_title: 'Strategy release | ' + action };
      if (route.startsWith('/actions/workflows/')) return { total_count: 1, workflow_runs: [run] };
      if (route.startsWith('/actions/runs?')) return checks;
      if (route.startsWith('/pulls/')) return { head: { sha, ref: fixed.branch, repo: { full_name: fixed.repository } }, base: { ref: 'main' } };
      if (route === '/git/ref/heads/main') return { object: { sha: main } };
      if (route === '/git/ref/heads/' + fixed.branch) return { object: { sha } };
      throw new Error('unknown route');
    },
    post: async payload => { calls.posts++; calls.payload = payload; return { status: 'PUBLISHED', candidate_sha: sha }; },
    ...override,
  };
  return { options, calls };
}

test('read-only dry-run verifies real prerequisites without a hook or any POST', async () => {
  const { options, calls } = fixture({ action: 'dry-run' });
  assert.equal(options.env.NETLIFY_PRODUCTION_BUILD_HOOK, undefined);
  assert.equal((await releaseStrategy(options)).status, 'DRY_RUN_READY');
  assert.equal(calls.posts, 0);
  assert.ok(calls.reads >= 6);
});

test('approved live run sends one fixed source payload only after graph, CI and current baseline checks', async () => {
  const { options, calls } = fixture();
  assert.equal((await releaseStrategy(options)).status, 'PUBLISHED');
  assert.equal(calls.posts, 1);
  assert.equal(calls.payload.source_sha, sha);
  assert.equal(calls.payload.controller_sha, main);
  assert.equal(calls.payload.branch, fixed.branch);
  assert.equal(calls.payload.previous_deploy_id, fixed.previous_deploy_id);
});

test('missing candidate ancestry, unrelated main product change and any DB change block before POST', async () => {
  for (const override of [
    { isAncestor: async () => false },
    { changes: async () => ['app/assets/unrelated-product.js'] },
    { changes: async a => a === fixed.main_checkpoint_sha ? CONTROLLER_FILES : ['supabase/migrations/unsafe.sql'] },
    { snapshot: async () => ({ ...snapshot, published_deploy: { ...snapshot.published_deploy, id: 'other' } }) },
  ]) {
    const { options, calls } = fixture({ override });
    await assert.rejects(releaseStrategy(options), /STRATEGY_(GRAPH_INVALID|MAIN_SCOPE_CHANGED|DB_CHANGE_UNAUTHORIZED|PUBLICATION_CHANGED)/);
    assert.equal(calls.posts, 0);
  }
});

test('actual main or candidate branch movement on the final refresh prevents the request', async () => {
  for (const watched of ['/git/ref/heads/main', '/git/ref/heads/' + fixed.branch]) {
    const { options, calls } = fixture();
    const original = options.api;
    let hits = 0;
    options.api = async route => route === watched && ++hits === 2 ? { object: { sha: 'c'.repeat(40) } } : original(route);
    await assert.rejects(releaseStrategy(options), /STRATEGY_(MAIN_MOVED|SOURCE_CHANGED)/);
    assert.equal(calls.posts, 0);
  }
});

test('every required workflow must pass for this exact candidate; later failure overrides earlier success', () => {
  candidateChecks(checks, sha);
  assert.throws(() => candidateChecks({ ...checks, workflow_runs: checks.workflow_runs.slice(1) }, sha), /STRATEGY_CI_INCOMPLETE/);
  assert.throws(() => candidateChecks(checks, 'c'.repeat(40)), /STRATEGY_CI_NOT_READY/);
  assert.throws(() => candidateChecks({ total_count: 1, workflow_runs: [checks.workflow_runs[0]] }, sha), /STRATEGY_CI_NOT_READY/);
  for (const patch of [{ event: 'pull_request' }, { head_branch: 'main' }, { path: '.github/workflows/other.yml' }]) {
    assert.throws(() => candidateChecks({ ...checks, workflow_runs: [{ ...checks.workflow_runs[0], ...patch }, checks.workflow_runs[1]] }, sha), /STRATEGY_CI_NOT_READY/);
  }
  assert.throws(() => candidateChecks({ total_count: checks.total_count + 1, workflow_runs: [...checks.workflow_runs,
    { ...checks.workflow_runs[0], id: 999, conclusion: 'failure' }] }, sha), /STRATEGY_CI_NOT_READY/);
});

test('owner-only controller locks product changes to the published baseline and the strategy API', async () => {
  const { options, calls } = fixture({ action: 'dry-run' });
  const owner = OWNER_RELEASE;
  options.release = owner;
  options.manifest = { ...owner, candidate_sha: sha, candidate_pr: 123 };
  options.env.RELEASE_CONFIRMATION = owner.kind;
  options.now = () => new Date('2026-11-29T13:10:00Z');
  options.snapshot = async () => ({ ...snapshot, published_deploy: { ...snapshot.published_deploy,
    id: owner.previous_deploy_id, commit_ref: owner.previous_commit_ref } });
  const changed = files => async base => base === owner.main_checkpoint_sha ? [owner.manifest_path] : files;
  options.changes = changed(['netlify/functions/strategy-reports.mjs']);
  assert.equal((await releaseStrategy(options)).status, 'DRY_RUN_READY');
  for (const files of [['netlify/functions/strategy-reports.mjs', 'netlify/functions/account.mjs'], ['app/assets/strategy-reports.mjs']]) {
    options.changes = changed(files);
    await assert.rejects(releaseStrategy(options), /STRATEGY_CANDIDATE_SCOPE_CHANGED/);
  }
  assert.equal(calls.posts, 0);
});
