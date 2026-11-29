// One approved strategy-report release. Reuses the existing Git build hook;
// no credentials, settings mutation, upload, rollback, or automatic POST retry.
export const STRATEGY_RELEASE = Object.freeze({
  kind: 'taejang-strategy-once-20261129',
  repository: 'cetin072/taejang_homepage',
  site_id: '9caa5a1a-f86d-4a9f-aed4-f560e1c2101f',
  branch: 'release/strategy-reports-20261129',
  previous_deploy_id: '6b09c040e2f6ad17ca1cf3da',
  previous_commit_ref: '3a986656e3f8cfe29035449cb5948fc0addac650',
  main_checkpoint_sha: '378e7008969900d26f0622803dcb45e220a3c092',
  starts_at: '2026-11-29T06:00:00.000Z',
  expires_at: '2026-11-29T09:00:00.000Z',
  workflow: 'strategy-report-release.yml',
  manifest_path: 'deployment/strategy-release-20261129.json',
});
const SHA = /^[a-f0-9]{40}$/;
const HOOK_TITLE = '48-hour approved main';
const fail = code => { throw new Error(code); };

export function strategyWindow(at) {
  const time = new Date(at).getTime();
  if (!Number.isFinite(time) || time < Date.parse(STRATEGY_RELEASE.starts_at)
    || time >= Date.parse(STRATEGY_RELEASE.expires_at)) fail('STRATEGY_RELEASE_EXPIRED');
}
export function strategyManifest(manifest) {
  for (const key of ['kind', 'repository', 'site_id', 'branch', 'previous_deploy_id',
    'previous_commit_ref', 'main_checkpoint_sha', 'starts_at', 'expires_at']) {
    if (manifest?.[key] !== STRATEGY_RELEASE[key]) fail('STRATEGY_MANIFEST_INVALID');
  }
  if (!SHA.test(manifest.candidate_sha || '') || !Number.isSafeInteger(manifest.candidate_pr)
    || manifest.candidate_pr < 1) fail('STRATEGY_MANIFEST_INVALID');
  return manifest;
}
export function strategyBaseline(snapshot) {
  const d = snapshot?.published_deploy;
  if (snapshot?.id !== STRATEGY_RELEASE.site_id || d?.id !== STRATEGY_RELEASE.previous_deploy_id
    || d.commit_ref !== STRATEGY_RELEASE.previous_commit_ref || d.context !== 'production'
    || d.state !== 'ready' || !Number.isFinite(Date.parse(d.published_at))) fail('STRATEGY_PUBLICATION_CHANGED');
  return d;
}
export function strategyRun(run, controllerSha, runId, action = 'deploy-once') {
  if (!SHA.test(controllerSha || '') || String(run?.id) !== String(runId)
    || run.event !== 'workflow_dispatch' || run.head_branch !== 'main'
    || run.head_sha !== controllerSha || run.run_attempt !== 1 || run.status !== 'in_progress' || run.conclusion !== null
    || run.display_title !== 'Strategy release | ' + action
    || run.path !== '.github/workflows/' + STRATEGY_RELEASE.workflow) fail('STRATEGY_RUN_INVALID');
  return run;
}
async function readJson(url, fetcher) {
  const response = await fetcher(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) fail('STRATEGY_RELEASE_READ_FAILED');
  return response.json();
}

export async function guardStrategyRelease(config, env, { fetcher = fetch, now = new Date() } = {}) {
  const started = Date.now();
  let payload;
  try { payload = JSON.parse(env.INCOMING_HOOK_BODY || ''); }
  catch { try { payload = JSON.parse(decodeURIComponent(env.INCOMING_HOOK_BODY || '')); } catch { return null; } }
  if (payload?.release_kind !== STRATEGY_RELEASE.kind) return null;
  strategyWindow(now);
  const age = new Date(now) - new Date(payload.issued_at);
  if (config.repository !== STRATEGY_RELEASE.repository || config.site_id !== STRATEGY_RELEASE.site_id
    || env.CONTEXT !== 'production' || env.BRANCH !== STRATEGY_RELEASE.branch
    || env.SITE_ID !== STRATEGY_RELEASE.site_id || env.INCOMING_HOOK_TITLE !== HOOK_TITLE
    || payload.version !== 1 || payload.repository !== STRATEGY_RELEASE.repository
    || payload.site_id !== STRATEGY_RELEASE.site_id || payload.branch !== STRATEGY_RELEASE.branch
    || !SHA.test(payload.source_sha || '') || payload.source_sha !== env.COMMIT_REF
    || !SHA.test(payload.controller_sha || '') || !/^\d+$/.test(String(payload.run_id))
    || payload.previous_deploy_id !== STRATEGY_RELEASE.previous_deploy_id
    || payload.previous_commit_ref !== STRATEGY_RELEASE.previous_commit_ref
    || !Number.isFinite(age) || age < 0 || age > 30 * 60_000) fail('STRATEGY_HOOK_INVALID');

  const api = 'https://api.github.com/repos/' + STRATEGY_RELEASE.repository;
  const main = await readJson(api + '/git/ref/heads/main', fetcher);
  if (main.object?.sha !== payload.controller_sha) fail('STRATEGY_MAIN_MOVED');
  const manifest = strategyManifest(await readJson('https://raw.githubusercontent.com/'
    + STRATEGY_RELEASE.repository + '/' + payload.controller_sha + '/' + STRATEGY_RELEASE.manifest_path, fetcher));
  if (manifest.candidate_sha !== payload.source_sha) fail('STRATEGY_SOURCE_CHANGED');
  const branch = await readJson(api + '/git/ref/heads/' + STRATEGY_RELEASE.branch, fetcher);
  if (branch.object?.sha !== payload.source_sha) fail('STRATEGY_SOURCE_CHANGED');
  strategyRun(await readJson(api + '/actions/runs/' + payload.run_id, fetcher), payload.controller_sha, payload.run_id);
  strategyBaseline(await readJson('https://api.netlify.com/api/v1/sites/' + STRATEGY_RELEASE.site_id, fetcher));
  if ((await readJson(api + '/git/ref/heads/main', fetcher)).object?.sha !== payload.controller_sha) fail('STRATEGY_MAIN_MOVED');
  const elapsed = Date.now() - started;
  strategyWindow(new Date(new Date(now).getTime() + elapsed));
  if (age + elapsed > 30 * 60_000) fail('STRATEGY_HOOK_INVALID');
  return payload;
}

export function authorizeStrategyController(env, manifest, run, history, at) {
  strategyManifest(manifest);
  strategyWindow(at);
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== 'refs/heads/main'
    || env.GITHUB_REPOSITORY !== STRATEGY_RELEASE.repository || env.GITHUB_RUN_ATTEMPT !== '1'
    || !SHA.test(env.EXPECTED_MAIN_SHA || '') || env.GITHUB_SHA !== env.EXPECTED_MAIN_SHA
    || env.RELEASE_CONFIRMATION !== STRATEGY_RELEASE.kind
    || !['dry-run', 'deploy-once'].includes(env.RELEASE_ACTION)) fail('STRATEGY_CONTROLLER_UNAUTHORIZED');
  strategyRun(run, env.GITHUB_SHA, env.GITHUB_RUN_ID, env.RELEASE_ACTION);
  if (!Array.isArray(history?.workflow_runs) || !Number.isSafeInteger(history.total_count) || history.total_count < 0
    || history.total_count > history.workflow_runs.length
    || history.workflow_runs.length >= 100) fail('STRATEGY_RUN_HISTORY_INCOMPLETE');
  // Any earlier invocation consumes this one-off request, including an ambiguous failure.
  if (env.RELEASE_ACTION === 'deploy-once' && history.workflow_runs.some(other => other.event === 'workflow_dispatch'
    && other.head_branch === 'main' && String(other.id) !== String(run.id)
    && other.display_title === 'Strategy release | deploy-once'
    && Date.parse(other.created_at) >= Date.parse(STRATEGY_RELEASE.starts_at)
    && (Date.parse(other.created_at) < Date.parse(run.created_at)
      || (other.created_at === run.created_at && BigInt(other.id) < BigInt(run.id))))) fail('STRATEGY_REQUEST_ALREADY_USED');
}

export async function requestStrategyBuild(manifest, payload, hookUrl, {
  fetcher = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 40,
} = {}) {
  strategyManifest(manifest);
  if (!/^https:\/\/api\.netlify\.com\/build_hooks\/[a-f0-9]{24}$/.test(hookUrl || '')) fail('STRATEGY_HOOK_UNAVAILABLE');
  const url = new URL(hookUrl);
  url.searchParams.set('trigger_branch', STRATEGY_RELEASE.branch);
  let acknowledged = false;
  // A timeout or non-2xx reply is ambiguous: observe, never send a second POST.
  try {
    const response = await fetcher(url.toString(), { method: 'POST', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(30_000) });
    acknowledged = response.ok;
  } catch { /* Do not print URL, response body, or errors containing a hook secret. */ }
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const snapshot = await readJson('https://api.netlify.com/api/v1/sites/' + STRATEGY_RELEASE.site_id, fetcher);
      const d = snapshot?.published_deploy;
      if (snapshot?.id === STRATEGY_RELEASE.site_id && d?.state === 'ready' && d.context === 'production'
        && d.branch === STRATEGY_RELEASE.branch && d.commit_ref === manifest.candidate_sha
        && Number.isFinite(Date.parse(d.published_at))) {
        return { status: 'PUBLISHED', candidate_sha: d.commit_ref, deploy_id: d.id, published_at: d.published_at };
      }
      if (snapshot?.id === STRATEGY_RELEASE.site_id && d?.id !== STRATEGY_RELEASE.previous_deploy_id) fail('STRATEGY_PUBLICATION_CHANGED');
    } catch (error) { if (error.message === 'STRATEGY_PUBLICATION_CHANGED') throw error; }
    if (attempt + 1 < attempts) await wait(15_000);
  }
  fail(acknowledged ? 'STRATEGY_PUBLICATION_UNCONFIRMED' : 'STRATEGY_ACK_OR_PUBLICATION_FAILED');
}
