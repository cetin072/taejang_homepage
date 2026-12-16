const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20260910082000_support_radar_cross_source_dedupe.sql'), 'utf8');
const fixSql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20260910082100_support_radar_dedupe_existing_occurrence_fix.sql'), 'utf8');

test('cross-source dedupe is suggestion-only and never auto-merges canonical notices', () => {
  assert.match(sql, /support_find_duplicate_candidates/);
  assert.match(sql, /support_normalize_notice_title/);
  assert.doesNotMatch(sql, /delete\s+from\s+public\.support_notices/i);
  assert.doesNotMatch(sql, /update\s+public\.support_notices\s+set/i);
  assert.match(sql, /Conservative cross-source duplicate suggestion/);
});

test('existing notice can receive a new source occurrence through a guarded audited RPC', () => {
  assert.match(sql, /support_attach_notice_occurrence/);
  assert.match(sql, /current_user_has_role\('operations_manager'\)/);
  assert.match(sql, /support_occurrence_attached/);
  assert.match(sql, /private_append_audit/);
});

test('idempotent attachment returns the canonical notice that owns an existing source occurrence', () => {
  assert.match(fixSql, /select o\.id,o\.notice_id into existing_id,existing_notice_id/);
  assert.match(fixSql, /'notice_id',existing_notice_id/);
});

test('separate registration can retain duplicate-candidate trace', () => {
  assert.match(sql, /support_mark_occurrence_duplicate_candidate/);
  assert.match(sql, /duplicate_candidate=true/);
});
