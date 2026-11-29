// Single approved Git-hook request. Root changes/restores the production branch
// through Netlify UI; this controller has no settings API or API-token permission.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STRATEGY_RELEASE as fixed, authorizeStrategyController, strategyBaseline,
  strategyWindow, requestStrategyBuild } from './strategy-release-20261129.mjs';

export const CONTROLLER_FILES = Object.freeze([
  '.github/workflows/strategy-release-candidate-checks.yml', '.github/workflows/strategy-report-release.yml',
  'deployment/strategy-release-20261129.json', 'docs/operations/STRATEGY_RELEASE_20261129.md',
  'scripts/scheduled-netlify-release.mjs', 'scripts/strategy-release-20261129.mjs',
  'scripts/strategy-release-controller-20261129.mjs', 'scripts/test-manifest.mjs',
  'tests/strategy-release-20261129.test.mjs', 'tests/strategy-release-controller-20261129.test.mjs',
]);
export const REQUIRED_WORKFLOWS = Object.freeze([
  { path: 'strategy-release-candidate-checks.yml', event: 'push' },
  { path: 'phase1a-supabase-integration.yml', event: 'workflow_dispatch' },
]);

export function candidateChecks(result, sha) {
  if (!Array.isArray(result?.workflow_runs) || !Number.isSafeInteger(result.total_count) || result.total_count < 0
    || result.total_count > result.workflow_runs.length
    || result.workflow_runs.length >= 100) throw new Error('STRATEGY_CI_INCOMPLETE');
  for (const required of REQUIRED_WORKFLOWS) {
    const matching = result.workflow_runs.filter(run => run.path === '.github/workflows/' + required.path
      && run.event === required.event && run.head_sha === sha && run.head_branch === fixed.branch).sort((a, b) => b.id - a.id);
    if (matching[0]?.status !== 'completed' || matching[0].conclusion !== 'success') throw new Error('STRATEGY_CI_NOT_READY');
  }
}

export async function releaseStrategy({ manifest, env, api, snapshot, changes, isAncestor,
  post, now = () => new Date() }) {
  const run = await api('/actions/runs/' + env.GITHUB_RUN_ID);
  const history = await api('/actions/workflows/' + fixed.workflow + '/runs?event=workflow_dispatch&per_page=100');
  authorizeStrategyController(env, manifest, run, history, now());
  if (!(await isAncestor(fixed.main_checkpoint_sha, env.GITHUB_SHA))
    || !(await isAncestor(manifest.candidate_sha, env.GITHUB_SHA))
    || !(await isAncestor(fixed.previous_commit_ref, manifest.candidate_sha))) throw new Error('STRATEGY_GRAPH_INVALID');
  const mainChanges = await changes(fixed.main_checkpoint_sha, env.GITHUB_SHA);
  if (!mainChanges.length || mainChanges.some(path => !CONTROLLER_FILES.includes(path))) throw new Error('STRATEGY_MAIN_SCOPE_CHANGED');
  // There is no new migration, DB function, permission or secret in this candidate.
  if ((await changes(fixed.previous_commit_ref, manifest.candidate_sha)).some(path => path.startsWith('supabase/'))) {
    throw new Error('STRATEGY_DB_CHANGE_UNAUTHORIZED');
  }
  const pr = await api('/pulls/' + manifest.candidate_pr);
  if (pr.head?.sha !== manifest.candidate_sha || pr.head?.ref !== fixed.branch
    || pr.head?.repo?.full_name !== fixed.repository || pr.base?.ref !== 'main') throw new Error('STRATEGY_CANDIDATE_PR_CHANGED');
  candidateChecks(await api('/actions/runs?head_sha=' + manifest.candidate_sha + '&per_page=100'), manifest.candidate_sha);
  const validateLive = async () => {
    if ((await api('/git/ref/heads/main')).object?.sha !== env.GITHUB_SHA) throw new Error('STRATEGY_MAIN_MOVED');
    if ((await api('/git/ref/heads/' + fixed.branch)).object?.sha !== manifest.candidate_sha) throw new Error('STRATEGY_SOURCE_CHANGED');
    strategyBaseline(await snapshot());
    strategyWindow(now());
  };
  await validateLive();
  if (env.RELEASE_ACTION === 'dry-run') return { status: 'DRY_RUN_READY', candidate_sha: manifest.candidate_sha,
    controller_sha: env.GITHUB_SHA, branch: fixed.branch, expires_at: fixed.expires_at,
    production_branch_verification: 'Root must confirm in Netlify UI; actual build requires Production context.' };
  // Repeat live source/publication checks immediately before the only POST.
  await validateLive();
  const payload = { version: 1, release_kind: fixed.kind, repository: fixed.repository, site_id: fixed.site_id,
    branch: fixed.branch, source_sha: manifest.candidate_sha, controller_sha: env.GITHUB_SHA,
    previous_deploy_id: fixed.previous_deploy_id, previous_commit_ref: fixed.previous_commit_ref,
    run_id: String(run.id), issued_at: now().toISOString() };
  return post(payload);
}

async function cli() {
  const manifest = JSON.parse(readFileSync(fixed.manifest_path, 'utf8'));
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (git('rev-parse', 'HEAD') !== process.env.GITHUB_SHA) throw new Error('STRATEGY_CHECKOUT_MISMATCH');
  const api = async route => {
    const response = await fetch('https://api.github.com/repos/' + fixed.repository + route, {
      headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json' },
      cache: 'no-store', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error('STRATEGY_GITHUB_READ_FAILED');
    return response.json();
  };
  const result = await releaseStrategy({ manifest, env: process.env, api,
    snapshot: async () => {
      const response = await fetch('https://api.netlify.com/api/v1/sites/' + fixed.site_id,
        { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error('STRATEGY_NETLIFY_READ_FAILED');
      return response.json();
    },
    isAncestor: (a, b) => { try { git('merge-base', '--is-ancestor', a, b); return true; } catch { return false; } },
    changes: (a, b) => git('diff', '--name-only', a, b).split(/\r?\n/).filter(Boolean),
    post: payload => requestStrategyBuild(manifest, payload, process.env.NETLIFY_PRODUCTION_BUILD_HOOK),
  });
  console.log(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await cli(); } catch (error) {
    console.error(/^STRATEGY_[A-Z_]+$/.test(error.message || '') ? error.message : 'STRATEGY_RELEASE_FAILED');
    process.exitCode = 1;
  }
}
