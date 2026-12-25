import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('2027 rollover migration syncs both holiday tables, rolls active minimum wage to 10700, and seeds 2027 statutory rates', () => {
  const sql = read('supabase/migrations/20261225104000_erp_2027_holidays_and_minimum_wage.sql');
  assert.match(sql, /insert into public\.attendance_calendar_overrides[\s\S]*2027-01-01[\s\S]*2027-02-08[\s\S]*2027-02-09/);
  assert.match(sql, /insert into public\.payroll_holidays[\s\S]*2026-10-05[\s\S]*2026-10-09[\s\S]*2026-12-25/);
  assert.match(sql, /insert into public\.payroll_holidays[\s\S]*2027-01-01[\s\S]*2027-02-08[\s\S]*2027-02-09[\s\S]*2027-12-27/);
  assert.match(sql, /e\.employment_status = 'active'[\s\S]*t\.hourly_rate = 10320[\s\S]*effective_to = date '2026-12-31'[\s\S]*10700/);
  assert.match(sql, /insert into public\.payroll_statutory_rate_rules[\s\S]*national_pension[\s\S]*2027-01-01[\s\S]*health_insurance[\s\S]*long_term_care[\s\S]*employment_insurance/);
  assert.match(sql, /taejang-cron-run-details-purge/);
});

test('2027 levy base migration and UI wire base_amount_by_year and guard unconfirm with dispatch receipts', () => {
  const sql = read('supabase/migrations/20261225104500_monthly_documents_2027_levy_base.sql');
  const ui = read('app/assets/monthly-client-documents.js');
  assert.match(sql, /"2027":\s*1342000/);
  assert.match(sql, /'baseAmountByYear'/);
  assert.match(sql, /if prior_year <> p_year then[\s\S]*base_amount_by_year/);
  assert.match(sql, /jsonb_set\(next_payload,'\{common,extras\}','\[\]'::jsonb,true\)/);
  assert.match(sql, /jsonb_set\(next_payload,'\{common,perfDates\}','\[""\]'::jsonb,true\)/);
  assert.match(sql, /jsonb_set\(next_payload,'\{common,workDescription\}','""'::jsonb,true\)/);
  assert.match(ui, /defaultBaseForYear/);
  assert.match(ui, /baseAmountByYear/);
  assert.match(ui, /if\(year !== prevYear\)\{[\s\S]*prior\.base = defaultBaseForYear\(year\)/);
  assert.match(ui, /window\.confirm\(/);
});

test('payroll attendance editor renders table cells via DOM APIs without tr.innerHTML XSS', () => {
  const editor = read('app/assets/payroll-attendance-editor.js');
  assert.doesNotMatch(editor, /tr\.innerHTML\s*=/);
  assert.doesNotMatch(editor, /tbody\.innerHTML\s*=/);
  assert.match(editor, /createStatusSelect/);
  assert.match(editor, /nameTd\.textContent\s*=/);
});

test('qa-account-preview enforces fail-closed QA_ACCOUNT_PREVIEW_ENABLED kill-switch', () => {
  const edge = read('supabase/functions/qa-account-preview/index.ts');
  assert.match(edge, /QA_ACCOUNT_PREVIEW_ENABLED/);
  assert.match(edge, /QA_PREVIEW_DISABLED/);
});

test('netlify.toml sets clickjacking, HSTS, and frame-ancestors CSP headers and supabase config covers internal functions', () => {
  const netlify = read('netlify.toml');
  const supa = read('supabase/config.toml');
  assert.match(netlify, /X-Frame-Options\s*=\s*"SAMEORIGIN"/);
  assert.match(netlify, /Strict-Transport-Security\s*=\s*"max-age=31536000; includeSubDomains"/);
  assert.match(netlify, /Content-Security-Policy\s*=\s*"frame-ancestors 'self'; base-uri 'self'; object-src 'none'"/);
  assert.match(supa, /\[functions\.notification-dispatch\][\s\S]*verify_jwt\s*=\s*false/);
  assert.match(supa, /\[functions\.team-photo-storage\][\s\S]*verify_jwt\s*=\s*false/);
});
