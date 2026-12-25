import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import browserStatutoryDeductions from '../app/assets/payroll-statutory-deductions.js';
import edgeStatutoryDeductions from '../supabase/functions/payroll-calculate/runtime/payroll-statutory-deductions.js';
import { createParentDatabase } from './helpers/erp-parent-pipeline-db.mjs';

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

test('2027 long-term care rule applies the statutory rounded ratio before contribution rounding', () => {
  const sql = read('supabase/migrations/20261225105000_erp_2027_long_term_care_ratio.sql');
  assert.match(sql, /where rate_code = 'long_term_care'\s+and effective_from = date '2027-01-01'/);
  const ratio = sql.match(/set ratio_numerator = ([\d.]+),\s+ratio_denominator = ([\d.]+)/);
  assert.ok(ratio);
  const rateRules = [
    { rate_code: 'health_insurance', effective_from: '2027-01-01', employee_rate: 0.03595, rounding_method: 'floor_to_10' },
    { rate_code: 'long_term_care', effective_from: '2027-01-01', ratio_numerator: ratio[1], ratio_denominator: ratio[2], rounding_method: 'floor_to_10' },
  ];
  for (const calculator of [browserStatutoryDeductions, edgeStatutoryDeductions]) {
    const result = calculator.calculateStatutoryDeductions({
      payrollMonth: '2027-01-01',
      profile: { healthInsuranceStatus: 'enrolled', healthMonthlyRemuneration: 2781642 },
      rateRules,
    });
    assert.equal(result.rows.find(row => row.code === 'health_insurance').amount, 100000);
    const longTermCare = result.rows.find(row => row.code === 'long_term_care');
    assert.equal(longTermCare.rawAmount, 13900);
    assert.equal(longTermCare.amount, 13900);
  }
});

test('copying into a new year uses its configured levy base and preserves the prior base when unconfigured', async () => {
  const sql = read('supabase/migrations/20261225104500_monthly_documents_2027_levy_base.sql');
  const db = await createParentDatabase();
  try {
    await db.raw(sql);
    const settings = await db.rpc('monthly_client_documents_get');
    assert.equal(settings.baseAmountByYear[2027], 1342000);
    const companies = settings.defaults.map(({ startMonth, ...company }) => ({ ...company, enabled: true }));
    const saveDecember = (year, base) => db.rpc('monthly_client_documents_save', {
      p_year: year, p_month: 12, p_expected_revision: 0,
      p_payload: { companies, common: {
        year, month: 12, docDate: `${year}-12-10`, perfDate: `${year}-12-14`, perfDates: [`${year}-12-14`],
        workDescription: '합성 작업', place: '합성 장소', safety: 'outdoor', severe: 20, mildF: 0, mildM: 3,
        base, rate: 70, note: '', extras: [{ name: '합성 프로그램', description: '합성 설명' }],
      } },
    });
    await saveDecember(2026, 1295000);
    const january = await db.rpc('monthly_client_documents_copy_previous', { p_year: 2027, p_month: 1 });
    assert.equal(january.payload.common.base, 1342000);
    assert.deepEqual(january.payload.common.extras, []);
    assert.deepEqual(january.payload.common.perfDates, ['']);
    assert.equal(january.payload.common.workDescription, '');
    await saveDecember(2027, 1370000);
    const nextJanuary = await db.rpc('monthly_client_documents_copy_previous', { p_year: 2028, p_month: 1 });
    assert.equal(nextJanuary.payload.common.base, 1370000);
  } finally {
    await db.close();
  }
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
