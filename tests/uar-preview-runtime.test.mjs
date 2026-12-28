import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('UAR preview runtime retries only bounded transient deploy responses', async () => {
  const source = await readFile(new URL('../scripts/uar-preview-runtime.mjs', import.meta.url), 'utf8');
  assert.match(source, /attempt < 6/);
  assert.match(source, /response\.status === 404/);
  assert.match(source, /response\.status === 429/);
  assert.match(source, /response\.status >= 500/);
  assert.match(source, /attempt === 5/);
  assert.match(source, /UAR_PREVIEW_RUNTIME_HTTP_/);
});
test('preview checks keep shell and staging checks and select the affected ERP assets', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname;
    requests.push(path);
    return Response.json(path.endsWith('staff-config')
      ? {url:'https://fixture.supabase.co', publishableKey:'fixture'}
      : 'login-form 임직원 로그인 desktop-app-shell dashboard-main app-nav');
  });
  const original = process.env;
  try {
    for (const [scope, groups, crm, updates, promotion] of [
      ['targeted','parent_crm',true,false,false],
      ['targeted','updates',false,true,false],
      ['targeted','parent_crm,updates',true,true,false],
      ['targeted','parent_crm,notice',true,false,true],
      ['full','parent_crm',false,false,true],
    ]) {
      process.env = {...original, PREVIEW_URL:'https://preview.example', STAGING_PROJECT_REF:'fixture',
        VALIDATION_SCOPE:scope, VALIDATION_GROUPS:groups};
      requests.length = 0;
      await import('../scripts/uar-preview-runtime.mjs?' + scope + groups);
      for (const path of ['/staff/', '/app/', '/.netlify/functions/staff-config']) assert.ok(requests.includes(path));
      for (const asset of ['erp-parent-pipeline.mjs','erp-parent-pipeline.css','erp-parent-topics.mjs','erp-parent-agents.mjs','erp-parent-quick.mjs','erp-parent-access.mjs','erp-parent-script.mjs','erp-parent-leads.mjs','erp-parent-leads-xlsx.mjs']) {
        assert.equal(requests.includes('/app/assets/' + asset), crm);
      }
      for (const asset of ['erp-shop-price.mjs','erp-shop-price.css','erp-shop-price-core.mjs']) {
        assert.equal(requests.includes('/app/assets/' + asset), crm);
      }
      assert.equal(requests.includes('/app/assets/erp-updates.mjs'), updates);
      assert.equal(requests.includes('/app/assets/erp-update-center.mjs'), updates);
      assert.equal(requests.includes('/app/assets/issue-207-promotion-information-ux.js'), promotion);
    }
  } finally { process.env = original; }
});
