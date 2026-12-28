import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validationPlan, classifyChanges, changedFiles, selectBrowserChecks } from '../scripts/ci-change-scope.mjs';

test('public presentation changes avoid unrelated platform integration', () => {
  assert.equal(classifyChanges(['resources.html', 'assets/css/resources.css', 'docs/planning/PUBLIC_RESOURCES_V1.md', 'tests/terrarium-hub.test.js', 'tests/helpers/public-header-checks.mjs']), 'public');
  const libraryPages = ['library.html', 'joint-investment-consultation.html', 'visit-request.html'];
  assert.equal(classifyChanges(libraryPages), 'public');
  assert.deepEqual(selectBrowserChecks(libraryPages), ['navigation', 'seo']);
  assert.equal(validationPlan(libraryPages).flags.platform, false);
  const saltLanding = ['new-zealand-salt.html', 'assets/js/salt-inquiry-shortcut.js', 'tests/salt-origin-browser.mjs'];
  assert.equal(classifyChanges(saltLanding), 'public');
  assert.deepEqual(selectBrowserChecks(saltLanding), ['salt', 'navigation', 'seo']);
  assert.equal(validationPlan(saltLanding).flags.platform, false);
  assert.equal(classifyChanges(['business.html', 'tests/visual-asset-audit.test.js']), 'public');
  assert.equal(classifyChanges(['assets/images/archive/photo.webp']), 'public');
  assert.equal(classifyChanges(['index.html', 'tests/business-section-hierarchy.test.js', 'tests/public-homepage-main-simplification.test.js', 'tests/hero-article-browser.mjs', 'tests/public-seo-content-browser.mjs']), 'public');
  assert.equal(classifyChanges(['AGENTS.md', 'docs/operations/notes.md']), 'docs');
});
test('shared, unknown, executable docs and mixed changes retain full validation', () => {
  for (const file of ['app/assets/app.js', 'staff/assets/staff.css', 'supabase/migrations/new.sql', 'mobile/src/app.tsx', 'assets/js/content.js', 'assets/css/promotion-document.css', 'assets/css/new.css', 'assets/images/code.js', 'package-lock.json', 'netlify.toml', '.github/workflows/phase1a-supabase-integration.yml', 'scripts/ci-change-scope.mjs', 'docs/operations/task.gs', 'tests/new.test.js']) {
    assert.equal(classifyChanges(['resources.html', file]), 'full', file);
  }
  assert.equal(classifyChanges([]), 'full');
  assert.deepEqual(changedFiles('workflow_dispatch', {}), []);
  assert.deepEqual(changedFiles('push', {before:'0000000', after:'1234567'}), []);
});
test('git diff preserves deletions and both sides of renames for PR and push', () => {
  const previous = process.cwd(), directory = mkdtempSync(path.join(tmpdir(), 'ci-scope-'));
  const git = (...args) => execFileSync('git', args, { encoding:'utf8' }).trim();
  try {
    process.chdir(directory);
    git('init', '-q'); git('config','user.name','Scope Test');git('config','user.email','scope@example.test');
    writeFileSync('private.js','sensitive');writeFileSync('resources.html','public');
    git('add','.');git('commit','-qm','base');const base=git('rev-parse','HEAD');
    git('mv','private.js','farm.html');git('rm','resources.html');git('commit','-qm','rename and delete');const head=git('rev-parse','HEAD');
    for (const [name,event] of [['pull_request',{pull_request:{base:{sha:base},head:{sha:head}}}],['push',{before:base,after:head}]]) {
      const files=changedFiles(name,event);
      assert.deepEqual(files.sort(),['farm.html','private.js','resources.html']);
      assert.equal(classifyChanges(files),'full');
    }
  } finally {process.chdir(previous);rmSync(directory,{recursive:true,force:true});}
});


test('isolated pages select their browsers; mixed changes take the union', () => {
  assert.deepEqual(selectBrowserChecks(['index.html']), ['hero', 'navigation', 'seo']);
  assert.deepEqual(selectBrowserChecks(['assets/css/location.css']), ['location']);
  assert.deepEqual(selectBrowserChecks(['archive.html', 'certifications.html']), ['archive', 'navigation', 'certifications', 'seo']);
  assert.deepEqual(selectBrowserChecks(['AGENTS.md']), []);
});
test('shared, unknown, renamed and workflow changes cannot narrow browser checks', () => {
  const all = selectBrowserChecks([]);
  assert.equal(all.length, 7);
  for (const files of [ ['assets/css/styles.css'], ['index.html', 'assets/js/content.js'], ['old-unknown.html', 'location.html'], ['.github/workflows/hero-article-qa.yml'], ['supabase/migrations/new.sql'] ]) {
    assert.deepEqual(selectBrowserChecks(files), all);
  }
});

test('notice editor PR 724 selects both writers, native reader, calendar and DB without unrelated browsers', () => {
  const files = `
    app/assets/employee-calendar.js app/assets/issue-207-promotion-information-ux.js
    app/assets/notice-admin.js app/assets/notice-media.js app/assets/notice-worker.js
    app/assets/promotion-visual-editor.js assets/js/promotion-document.js
    mobile/app/notices/[id].tsx mobile/src/features/notices/notice-api.ts
    mobile/src/features/notices/notice-body.tsx mobile/src/features/settings/patch-notes.ts
    src/promotion/editor.js supabase/migrations/20261123150000_notice_visual_body.sql
    tests/browser/notice-authoring-ux-gate.html tests/browser/promotion-browser-gate.html
    tests/goal-331-dashboard-card-notice-management.test.js tests/mobile-notice-read-state.test.mjs
    tests/mobile-notices.test.mjs tests/notice-authoring-browser.mjs
  `.trim().split(/\s+/);
  const {scope,flags} = validationPlan(files);
  assert.equal(scope,'targeted');
  for (const key of ['platform','notice','editor','mobile','db','calendar','public_static']) assert.equal(flags[key],true,key);
  for (const key of ['monthly','sales','landing','reader_contract']) assert.equal(flags[key],false,key);
  assert.deepEqual(selectBrowserChecks(files),[]);
});

test('an isolated change uses its consumers and a mixed change takes their union', () => {
  const monthly = 'app/assets/monthly-client-documents.js';
  const native = 'mobile/src/features/notices/notice-api.ts';
  assert.equal(validationPlan([monthly]).flags.monthly,true);
  assert.equal(validationPlan([monthly]).flags.notice,false);
  const single = validationPlan(['app/assets/erp-single-service-documents.mjs']);
  assert.equal(single.flags.monthly,true);
  assert.equal(single.flags.notice || single.flags.sales,false);
  const sales = validationPlan(['app/assets/erp-sales.js']);
  assert.equal(sales.flags.sales && sales.flags.db,true);
  assert.equal(sales.flags.notice || sales.flags.monthly,false);
  assert.equal(validationPlan([native]).flags.db,false);
  assert.equal(validationPlan([native]).flags.mobile,true);
  assert.equal(validationPlan(['assets/css/location.css']).flags.landing,false);
  const mixed = [monthly, native, 'location.html'];
  assert.equal(validationPlan(mixed).scope,'targeted');
  assert.deepEqual(selectBrowserChecks(mixed), ['navigation','location','seo']);
  assert.equal(validationPlan([...mixed,'supabase/migrations/unreviewed.sql']).scope,'full');
  assert.deepEqual(validationPlan(['app/assets/unknown.js']).unknown,['app/assets/unknown.js']);
});

test('workflow steps consume the intended selectors for isolated and full changes', () => {
  const expected = {
    'promotion-browser-qa': {
      'Verify private strategy reports and replies with synthetic fixtures': 'run_full',
      'Run employee list and profile PC and mobile fixture QA': 'run_full',
      'Run notice authoring exact viewport QA': 'notice',
      'Run promotion composer exact viewport QA': 'editor',
      'Verify editor bundle, safe document and browser workflow': 'editor',
      'Verify Google identity PKCE connection with synthetic fixtures': 'run_full',
      'Verify monthly documents and menu addresses with isolated fixtures': 'run_full',
      'Verify employee-app landing on exact-head Deploy Preview': 'landing',
    },
    'phase1a-supabase-integration': {
      'Verify parent CRM and monthly registration': 'parent_crm',
      'Verify logistics seller outreach': 'parent_crm',
      'Verify ERP update center receipts and actions': 'updates',
      'Check ERP update catalog and role visibility': 'updates',
      'Run active static platform checks': 'platform_static',
      'Install existing browser dependency for real isolated workflow QA': 'parent_crm',
      'Test ERP persisted workflows and PC mobile UI in isolated PostgreSQL': 'sales',
      'Reapply migrations from a clean database': 'db',
      'Run pgTAP security tests': 'db',
      'Run real Auth and Data API integration': 'run_full',
    },
    'public-homepage-checks': {'Run public homepage checks':'public_static'},
    'hero-article-qa': {'Verify public navigation buttons on mobile and desktop':'browser_navigation'},
  };
  for (const [workflow, entries] of Object.entries(expected)) {
    const yaml = readFileSync(new URL('../.github/workflows/' + workflow + '.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const steps = yaml.split(/^      - /m);
    for (const [name, flag] of Object.entries(entries)) {
      const step = steps.find(block => block.startsWith('name: ' + name + '\n'));
      assert.ok(step?.split('\n').some(line => line.trimStart().startsWith('if:') &&
        line.includes("steps.scope.outputs." + flag + " == 'true'")), workflow + ': ' + name);
    }
  }
});

test('private strategy reporting changes retain full auth, shell, database and browser validation', () => {
  const files = [
    'app/assets/dashboard-shell.js', 'app/assets/platform-navigation-registry.js',
    'app/assets/strategy-reports.mjs', 'app/assets/strategy-reports.css',
    'netlify/functions/strategy-reports.mjs', 'scripts/strategy-report-sql.mjs',
    'scripts/test-manifest.mjs', 'tests/strategy-reports.test.mjs', 'tests/strategy-report-sql.test.mjs',
    'tests/strategy-reports-browser.mjs', 'tests/ci-change-scope.test.mjs',
    '.github/workflows/promotion-browser-qa.yml', 'docs/planning/PRIVATE_STRATEGY_REPORTS_V1.md'
  ];
  const plan = validationPlan(files);
  assert.equal(plan.scope, 'full');
  for (const key of ['platform', 'db', 'notice', 'editor', 'mobile', 'calendar', 'public_static', 'monthly', 'sales', 'landing']) assert.equal(plan.flags[key], true, key);
  assert.deepEqual(selectBrowserChecks(files), selectBrowserChecks([]));
});

const registeredPost = [
  'app/assets/erp-parent-pipeline.css', 'app/assets/erp-parent-pipeline.mjs',
  'app/assets/erp-updates.mjs', 'docs/planning/ERP_PARENT_PIPELINE_V1.md',
  'tests/erp-parent-pipeline-browser.mjs', 'tests/erp-parent-pipeline-ui.mjs',
];

test('PR 964 runs only parent CRM and the update center, including in Actions outputs', () => {
  const plan = validationPlan(registeredPost);
  assert.equal(plan.scope, 'targeted');
  assert.deepEqual(plan.groups, ['parent_crm', 'updates']);
  assert.deepEqual(Object.keys(plan.flags).filter(key => plan.flags[key]).sort(), ['parent_crm', 'platform', 'updates']);
  assert.deepEqual(selectBrowserChecks(registeredPost), []);
  const directory = mkdtempSync(path.join(tmpdir(), 'crm-scope-'));
  try {
    const output = path.join(directory, 'output');
    execFileSync(process.execPath, ['scripts/ci-change-scope.mjs', '--files', ...registeredPost], {
      env: {...process.env, GITHUB_OUTPUT:output, GITHUB_ENV:'', GITHUB_STEP_SUMMARY:''},
    });
    const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split(/\r?\n/).map(line => line.split('=')));
    for (const [key, value] of Object.entries({...plan.flags, run_full:false, public_browser:false})) {
      assert.equal(values[key], String(value), key);
    }
  } finally { rmSync(directory, {recursive:true, force:true}); }
});

test('parent materials UI selects only CRM while SQL and workflow changes retain full validation', () => {
  const ui = ['app/assets/erp-parent-materials.css', 'app/assets/erp-parent-materials.mjs'];
  for (const files of [ui, ['tests/erp-parent-materials-isolated.mjs'], ['tests/erp-parent-materials-browser.mjs']]) {
    const plan = validationPlan(files);
    assert.equal(plan.scope, 'targeted');
    assert.deepEqual(plan.groups, ['parent_crm']);
    assert.deepEqual(Object.keys(plan.flags).filter(key => plan.flags[key]).sort(), ['parent_crm', 'platform']);
    assert.deepEqual(selectBrowserChecks(files), []);
  }
  for (const file of ['supabase/migrations/20261222150038_erp_parent_materials.sql',
    '.github/workflows/phase1a-supabase-integration.yml']) {
    const files = [...ui, file];
    const plan = validationPlan(files);
    assert.equal(plan.scope, 'full', file);
    assert.deepEqual(plan.flags, validationPlan([]).flags, file);
    assert.deepEqual(selectBrowserChecks(files), selectBrowserChecks([]), file);
  }
});

test('CRM tests and dependencies select their actual consumers in both directions', () => {
  for (const file of ['tests/erp-parent-pipeline-ui.mjs', 'tests/erp-parent-crm-isolated.mjs',
    'tests/erp-parent-pipeline-isolated.mjs', 'tests/helpers/erp-parent-browser-server.mjs',
    'tests/erp-parent-register-isolated.mjs', 'tests/erp-parent-register-browser.mjs',
    'app/assets/erp-parent-topics.mjs', 'app/assets/erp-parent-agents.mjs', 'app/assets/erp-parent-quick.mjs',
    'app/assets/erp-parent-leads.mjs', 'app/assets/erp-parent-leads-xlsx.mjs', 'tests/erp-parent-leads-isolated.mjs', 'tests/erp-parent-leads-browser.mjs',
    'app/assets/erp-parent-script.mjs', 'tests/erp-parent-script-isolated.mjs', 'tests/erp-parent-script-browser.mjs',
    'app/assets/erp-parent-access.mjs', 'tests/erp-parent-access-isolated.mjs', 'tests/erp-parent-access-browser.mjs',
    'tests/erp-parent-topics-isolated.mjs', 'tests/erp-parent-topics-browser.mjs',
    'tests/erp-parent-quick-isolated.mjs', 'tests/erp-parent-quick-browser.mjs']) {
    const plan = validationPlan([file]);
    assert.equal(plan.scope, 'targeted', file);
    assert.deepEqual(plan.groups, ['parent_crm'], file);
    assert.equal(plan.flags.parent_crm, true);
    assert.equal(plan.flags.updates, false);
  }
  const updates = validationPlan(['app/assets/erp-updates.mjs']);
  assert.deepEqual(updates.groups, ['updates']);
  assert.equal(updates.flags.parent_crm || updates.flags.db, false);
  for (const [path, group] of [['erp-sales.js','sales'], ['monthly-client-document-core.js','monthly']]) {
    const file = 'app/assets/' + path;
    assert.equal(validationPlan([file]).flags.parent_crm, true);
    const mixed = validationPlan([...registeredPost, file]);
    for (const key of ['parent_crm','updates','db','platform_static',group]) assert.equal(mixed.flags[key], true, key);
  }
  const mixed = [...registeredPost, 'location.html', 'app/assets/notice-admin.js'];
  assert.equal(validationPlan(mixed).flags.notice, true);
  assert.deepEqual(selectBrowserChecks(mixed), ['navigation','location','seo']);
});

test('the seller screen and the parent pipeline it reuses select the same checks', () => {
  for (const file of ['app/assets/erp-baro-sellers.mjs', 'app/assets/erp-baro-sellers.css', 'app/assets/erp-baro-import.mjs',
    'tests/helpers/erp-baro-sellers-db.mjs', 'tests/erp-baro-sellers-isolated.mjs', 'tests/erp-baro-sellers-browser.mjs',
    'tests/erp-baro-import.test.mjs', 'app/assets/erp-parent-pipeline.mjs']) {
    const plan = validationPlan([file]);
    assert.equal(plan.scope, 'targeted', file);
    assert.deepEqual(Object.keys(plan.flags).filter(key => plan.flags[key]).sort(), ['parent_crm', 'platform'], file);
  }
  for (const file of ['app/assets/erp-updates.mjs', 'app/assets/notice-admin.js', 'location.html']) {
    assert.equal(validationPlan([file]).flags.parent_crm, false, file);
  }
  assert.equal(validationPlan(['supabase/migrations/20261228030000_baro_sellers.sql']).scope, 'full');
  const yaml = readFileSync(new URL('../.github/workflows/phase1a-supabase-integration.yml', import.meta.url), 'utf8');
  const step = yaml.split(/^      - /m).find(block => block.startsWith('name: Verify logistics seller outreach'));
  for (const command of ['import.test', 'sellers-isolated', 'sellers-browser']) assert.ok(step.includes('tests/erp-baro-' + command + '.mjs'), command);
});

test('CRM cannot narrow SQL, permission, shared logic, unknown or CI changes', () => {
  for (const file of ['supabase/migrations/20261222074000_erp_parent_pipeline.sql',
    'supabase/migrations/20261222080000_erp_parent_register_client.sql', 'app/assets/menu-authority.js',
    'app/assets/erp-update-center.mjs', 'app/assets/erp-parent-unknown.mjs',
    'scripts/ci-change-scope.mjs', '.github/workflows/phase1a-supabase-integration.yml']) {
    const plan = validationPlan([...registeredPost, file]);
    assert.equal(plan.scope, 'full', file);
    for (const key of ['db','sales','parent_crm','updates','platform_static','promotion_setup','landing']) assert.equal(plan.flags[key], true, key);
  }
});

test('CRM workflow runs the isolated database, browser, registration and negotiation commands', () => {
  const yaml = readFileSync(new URL('../.github/workflows/phase1a-supabase-integration.yml', import.meta.url), 'utf8');
  const steps = yaml.split(/^      - /m);
  const crm = steps.find(step => step.startsWith('name: Verify parent CRM'));
  assert.match(crm, /^ +node tests\/erp-parent-materials-isolated\.mjs\r?$/m);
  assert.match(crm, /^ +CHROME_PATH=\$\(command -v google-chrome\) node tests\/erp-parent-materials-browser\.mjs\r?$/m);
  for (const command of ['pipeline-isolated','crm-isolated','pipeline-ui','topics-isolated','topics-browser','access-isolated','access-browser','script-isolated','script-browser','leads-isolated','leads-browser','pipeline-browser','register-isolated','register-browser']) {
    assert.ok(crm.includes('tests/erp-parent-' + command + '.mjs'), command);
  }
  assert.doesNotMatch(crm, /erp-product|general-quotation|erp-sales-browser/);
  for (const command of ['node tests/erp-update-center-browser.mjs', 'node --test tests/app-role-navigation.test.js', 'run: npm ci']) {
    assert.ok(steps.some(step => step.includes(command) && step.includes("steps.scope.outputs.updates == 'true'")), command);
  }
});
