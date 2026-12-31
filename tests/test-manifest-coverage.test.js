'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const testsRoot = path.join(root, 'tests');
const manifestPath = path.join(root, 'scripts', 'test-manifest.mjs');
const workflowsDir = path.join(root, '.github', 'workflows');
// Imported helpers execute through a registered runner; verify every import edge.
const IMPORTED_HELPERS = new Map([
  ['tests/employee-links-browser.mjs', 'tests/issue-451-employee-profile-browser.mjs'],
  ['tests/org-roster-browser.mjs', 'tests/issue-451-employee-profile-browser.mjs'],
  ['tests/team-desk.mjs', 'tests/daily-work-report-browser.mjs'],
  ['tests/helpers/team-push.mjs', 'tests/team-desk.mjs'],
  ['tests/helpers/staff-record-browser.mjs', 'tests/backend-stability-browser.mjs'],
  ['tests/helpers/navigation-contract.js', 'tests/app-role-navigation.test.js'],
  ['tests/helpers/erp-sales-isolated-db.mjs', 'tests/erp-sales-isolated.mjs'],
  ['tests/helpers/erp-sales-browser-server.mjs', 'tests/erp-sales-browser.mjs'],
  ['tests/helpers/erp-parent-pipeline-db.mjs', 'tests/erp-parent-pipeline-isolated.mjs'],
  ['tests/helpers/erp-parent-compensation-db.mjs', 'tests/erp-parent-compensation-browser.mjs'],
  ['tests/helpers/erp-parent-browser-server.mjs', 'tests/erp-parent-pipeline-browser.mjs'],
  ['tests/helpers/erp-shop-price-db.mjs', 'tests/erp-shop-price-isolated.mjs'],
  ['tests/helpers/photo-safe-browser.mjs', 'tests/promotion-blog-card-browser.mjs'],
  ['tests/promotion-official-blog-publication-auth.mjs', 'tests/phase1a-auth-integration.mjs'],
  ['tests/helpers/personal-menu-employee-auth.mjs', 'tests/employee-password-reset-auth-integration.mjs'],
  ['tests/helpers/menu-employee-adapter-test.mjs', 'tests/menu-authority-isolated.mjs'],
  ['tests/helpers/migration-function-catalog.mjs', 'tests/helpers/menu-employee-adapter-test.mjs'],
  ['tests/helpers/today-board-browser-flow.mjs', 'tests/today-board-auth-integration.mjs'],
  ['tests/helpers/employee-calendar-browser-flow.mjs', 'tests/employee-calendar-auth-integration.mjs'],
  ['tests/helpers/notice-browser-flow.mjs', 'tests/notice-review-media-auth-integration.mjs'],
  ['tests/helpers/public-header-checks.mjs', 'tests/employee-app-browser.mjs'],
  ['tests/helpers/employee-app-motion-checks.mjs', 'tests/employee-app-browser.mjs'],
  ['tests/helpers/public-page-ready-checks.mjs', 'tests/employee-app-browser.mjs'],
  ['tests/helpers/public-page-ready.mjs', 'tests/employee-app-browser.mjs']
]);

const INTENTIONAL_EXCLUSIONS = new Map([
  [
    'tests/admin-phase1a-publish.test.js',
    'Local non-operational Phase 1A fixture publisher prototype; not part of current runtime or deployment path.'
  ]
]);

function posix(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function collectRunnableTests(directory) {
  const out = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'fixtures') continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectRunnableTests(full));
      continue;
    }
    if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
      out.push(posix(path.relative(root, full)));
    }
  }
  return out.sort();
}

function manifestFiles() {
  const source = fs.readFileSync(manifestPath, 'utf8');
  return new Set(
    [...source.matchAll(/'(tests\/[^']+\.(?:js|mjs))'/g)].map(match => match[1])
  );
}

function workflowSource() {
  return fs.readdirSync(workflowsDir)
    .filter(name => /\.ya?ml$/.test(name))
    .sort()
    .map(name => fs.readFileSync(path.join(workflowsDir, name), 'utf8'))
    .join('\n');
}

function workflowTestPatterns(source) {
  return [...source.matchAll(/tests\/[A-Za-z0-9_./*?-]+\.(?:js|mjs)/g)]
    .map(match => match[0]);
}

function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^$()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp('^' + escaped + '$');
}

function workflowCovers(file, source) {
  if (source.includes(file)) return true;
  return workflowTestPatterns(source)
    .filter(pattern => pattern.includes('*') || pattern.includes('?'))
    .some(pattern => globToRegExp(pattern).test(file));
}

function importedHelperCovered(file, workflows, seen = new Set()) {
  if (seen.has(file) || !IMPORTED_HELPERS.has(file)) return false;
  seen.add(file);
  const importer = IMPORTED_HELPERS.get(file);
  const relative = './' + posix(path.relative(path.dirname(importer), file));
  const source = fs.readFileSync(path.join(root, importer), 'utf8');
  return (source.includes("'" + relative + "'") || source.includes('"' + relative + '"'))
    && (manifestFiles().has(importer) || workflowCovers(importer, workflows) || importedHelperCovered(importer, workflows, seen));
}

test('workflow test globs count as explicit execution paths', () => {
  const workflow = 'node --test tests/mobile-*.test.mjs';
  assert.equal(workflowCovers('tests/mobile-foundation.test.mjs', workflow), true);
  assert.equal(workflowCovers('tests/mobile-attendance.test.mjs', workflow), true);
  assert.equal(workflowCovers('tests/notification-push-auth-integration.mjs', workflow), false);
});

test('every runnable test has an active manifest entry, workflow execution, or documented exclusion', () => {
  const files = collectRunnableTests(testsRoot);
  const manifest = manifestFiles();
  const workflows = workflowSource();

  const uncovered = files.filter(file =>
    !manifest.has(file)
    && !workflowCovers(file, workflows)
    && !INTENTIONAL_EXCLUSIONS.has(file)
    && !importedHelperCovered(file, workflows)
  );

  assert.deepEqual(
    uncovered,
    [],
    'Tests without execution path or documented exclusion:\n' + uncovered.join('\n')
  );
});

test('intentional exclusions remain explicitly non-operational', () => {
  const prototypePath = path.join(root, 'scripts', 'admin-phase1a-publish.js');
  const source = fs.readFileSync(prototypePath, 'utf8');
  assert.match(source, /local, non-operational prototype/i);
  assert.match(source, /does not call GitHub, Netlify, Supabase, or the public website/i);
  assert.equal(INTENTIONAL_EXCLUSIONS.has('tests/admin-phase1a-publish.test.js'), true);
});
