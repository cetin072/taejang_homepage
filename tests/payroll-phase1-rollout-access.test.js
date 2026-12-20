const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { loadNavigationContract } = require('./helpers/navigation-contract.js');
const root = path.join(__dirname, '..');
const capability = fs.readFileSync(
  path.join(root, 'supabase/migrations/20260911070219_payroll_shadow_mvp_capability.sql'),
  'utf8'
);
const nav = fs.readFileSync(path.join(root, 'app/assets/dashboard-shell.js'), 'utf8');
const cards = fs.readFileSync(path.join(root, 'app/assets/dashboard-priority-cards.js'), 'utf8');

test('full phase-1 payroll management remains server-authorized for operations while sidebar visibility uses payroll.manage', () => {
  assert.match(capability, /operations_manager only/i);
  assert.match(capability, /r\.code\s*=\s*'operations_manager'/i);
  assert.match(capability, /r\.code <> 'operations_manager'/i);
  const payroll = loadNavigationContract().registry.byKey('payroll.manage');
  assert.deepEqual([...payroll.capabilities], ['payroll.manage']);
  assert.deepEqual([...payroll.visibleRoles], ['operations_manager']);
  assert.match(nav, /_route !== 'operations_manager' \|\| window\.TaejangApp\?\.can\?\.\('payroll\.manage'\) !== true/);
  assert.match(cards, /currentRoute !== 'operations_manager'/i);
});

test('full payroll management remains available after removing external handoff', () => {
  assert.match(nav, /TaejangMonthEndPayrollLoader\?\.\(true\)/);
  assert.doesNotMatch(nav, /외부 급여초안|payroll\.handoff/);
  assert.match(nav, /'근태·급여관리'/);

  const cardBlock = cards.slice(cards.indexOf('const CARD_ORDER'), cards.indexOf('const OPERATIONS_DASHBOARD_HIDDEN'));
  assert.match(cardBlock, /operations_manager:\s*\['근태·급여관리'/);
  assert.doesNotMatch(cardBlock, /promotion_lead:\s*\[[^\]]*'근태·급여관리'/s);
});
