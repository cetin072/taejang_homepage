const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const migration = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20260911150000_support_radar_capability_contract.sql'), 'utf8');

test('Support Radar preserves existing DB capabilities', () => {
  for (const capability of ['support_radar.management_view', 'support_radar.management_edit', 'support_radar.assigned_work']) {
    assert.match(migration, new RegExp(capability.replace('.', '\\.')));
  }
  assert.match(migration, /\('ceo', 'support_radar\.management_view'\)/);
  assert.doesNotMatch(migration, /\('ceo', 'support_radar\.management_edit'\)/);
});
