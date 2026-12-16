const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const assignmentSql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20260909234000_support_radar_assignment.sql'), 'utf8');
const mutationSql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20260909214000_support_radar_phase1_mutations.sql'), 'utf8');
const capabilitySql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20260911150000_support_radar_capability_contract.sql'), 'utf8');

test('assignment roles are present in the capability contract', () => {
  ['department_lead','promotion_lead','promotion_staff','worker_support_lead','worker_support_staff','office_staff']
    .forEach(role => {
      assert.match(capabilitySql, new RegExp(role));
      assert.match(assignmentSql, new RegExp(role));
    });
});

test('application status RPC accepts results and realized support', () => {
  assert.match(mutationSql, /p_result_summary/);
  assert.match(mutationSql, /p_actual_cash_benefit/);
  assert.match(mutationSql, /p_actual_in_kind_value/);
});

test('application status RPC recognizes active assignment authority', () => {
  assert.match(mutationSql, /support_assignments/);
  assert.match(mutationSql, /is_assignee/);
  assert.match(mutationSql, /authority.*assignee/s);
});
