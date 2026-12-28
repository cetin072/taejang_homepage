const previewUrl = String(process.env.PREVIEW_URL || '').replace(/\/$/, '');
const stagingRef = String(process.env.STAGING_PROJECT_REF || '').trim();
if (!previewUrl) throw new Error('UAR_PREVIEW_RUNTIME_URL_MISSING');
if (!stagingRef) throw new Error('UAR_PREVIEW_RUNTIME_STAGING_REF_MISSING');

const base = new URL(previewUrl);
if (base.protocol !== 'https:') throw new Error('UAR_PREVIEW_RUNTIME_HTTPS_REQUIRED');

async function get(pathname, expectJson = false) {
  const url = new URL(pathname, `${previewUrl}/`).toString();
  // Netlify can publish the deploy-preview status a few seconds before every
  // static route is visible. Retry only transient deployment responses; a
  // final 404 or any non-transient failure remains a hard UAR failure.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let response;
    try {
      response = await fetch(url, { redirect: 'follow', cache: 'no-store' });
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise(resolve => setTimeout(resolve, 5_000));
      continue;
    }
    const body = expectJson ? await response.json().catch(() => null) : await response.text();
    if (response.ok) return { url, body, response };
    const transient = response.status === 404 || response.status === 429 || response.status >= 500;
    if (!transient || attempt === 5) {
      throw new Error(`UAR_PREVIEW_RUNTIME_HTTP_${response.status}:${url}`);
    }
    await new Promise(resolve => setTimeout(resolve, 5_000));
  }
  throw new Error(`UAR_PREVIEW_RUNTIME_RETRY_EXHAUSTED:${url}`);
}

// /staff/ is the authentication entry surface; /app/ is the protected work shell.
const staff = await get('staff/');
if (!staff.body.includes('login-form') || !staff.body.includes('임직원 로그인')) {
  throw new Error('UAR_PREVIEW_RUNTIME_LOGIN_SURFACE_MISSING');
}

const appShell = await get('app/');
if (!appShell.body.includes('desktop-app-shell') || !appShell.body.includes('dashboard-main') || !appShell.body.includes('app-nav')) {
  throw new Error('UAR_PREVIEW_RUNTIME_APP_SHELL_MISSING');
}

const groups = process.env.VALIDATION_SCOPE === 'targeted'
  ? (process.env.VALIDATION_GROUPS || '').split(',') : [];
const assets = [];
if (groups.includes('parent_crm')) assets.push(
  'app/assets/erp-parent-pipeline.mjs', 'app/assets/erp-parent-pipeline.css', 'app/assets/erp-parent-topics.mjs',
  'app/assets/erp-parent-agents.mjs', 'app/assets/erp-parent-quick.mjs', 'app/assets/erp-parent-access.mjs',
  'app/assets/erp-parent-script.mjs', 'app/assets/erp-parent-leads.mjs',
  'app/assets/erp-parent-leads-xlsx.mjs', 'app/assets/erp-parent-estimate.mjs'
);
if (groups.includes('updates')) assets.push('app/assets/erp-updates.mjs', 'app/assets/erp-update-center.mjs');
if (groups.includes('parent_crm')) assets.push(
  'app/assets/erp-shop-price.mjs', 'app/assets/erp-shop-price.css', 'app/assets/erp-shop-price-core.mjs'
);
if (!assets.length || groups.some(group => !['parent_crm', 'updates'].includes(group))) assets.push(
  'app/assets/phase-c-workspace-v2.js',
  'app/assets/phase-c-publication-admin.js',
  'app/assets/issue-207-promotion-information-ux.js'
);
for (const asset of assets) {
  const result = await get(asset);
  if (!result.body.trim()) throw new Error(`UAR_PREVIEW_RUNTIME_EMPTY_ASSET:${asset}`);
}

const config = await get('.netlify/functions/staff-config', true);
if (!config.body || typeof config.body !== 'object') {
  throw new Error('UAR_PREVIEW_RUNTIME_STAFF_CONFIG_INVALID');
}
const supabaseUrl = String(config.body.url || '');
if (!supabaseUrl.includes(stagingRef)) {
  throw new Error(`UAR_PREVIEW_RUNTIME_WRONG_STAGING:${supabaseUrl}`);
}
if (!String(config.body.publishableKey || '').trim()) {
  throw new Error('UAR_PREVIEW_RUNTIME_PUBLISHABLE_KEY_MISSING');
}

console.log(`UAR_PREVIEW_RUNTIME_PASS ${previewUrl} -> ${stagingRef}`);
