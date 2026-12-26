import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url),'utf8');
const actor = '00000000-0000-0000-0000-000000000001';

test('annual review checks the rollout data, boundaries and manager access without editing payroll', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create schema private;
    create function private.erp_parent_documents_allowed() returns boolean language sql as $$select true$$;
    create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
    create function private_payroll_operator_allowed() returns boolean language sql as $$select true$$;
    create function private_menu_denied(text) returns boolean language sql as $$select false$$;
    create table role_simulation_modes(profile_id uuid,expires_at timestamptz);
    create table attendance_calendar_overrides(work_date date primary key,is_workday boolean,reason text,updated_at timestamptz);
    create table payroll_holidays(holiday_date date primary key,holiday_name text,paid boolean,source_kind text);
    create table monthly_client_document_settings(singleton boolean,base_amount_by_year jsonb);
    insert into monthly_client_document_settings values(true,'{"2027":1342000,"2026":1295000}');
    create table employees(id int,person_id int,employment_status text,hired_on date,departed_on date,archived_at timestamptz);
    create table people(id int,full_name text);
    create table payroll_employment_terms(id serial,employee_uuid int,effective_from date,effective_to date,
      pay_type text,hourly_rate numeric,daily_scheduled_hours numeric,source_kind text,source_ref text);
    create table payroll_statutory_rate_rules(rate_code text,effective_from date,effective_to date,calculation_method text,
      employee_rate numeric,employer_rate numeric,ratio_numerator numeric,ratio_denominator numeric,source_ref text,note text,
      rounding_method text,minimum_basis numeric,maximum_basis numeric,minimum_employee_contribution numeric,
      maximum_employee_contribution numeric,primary key(rate_code,effective_from));
    insert into employees select i,i,'active','2026-01-01',null,null from generate_series(1,6) i;
    insert into people select i,case when i=6 then ' [PLAY-REVIEW] QA' else '직원' end from generate_series(1,6) i;
    update employees set employment_status='departed' where id=3;
    update employees set hired_on='2027-01-02' where id=4;
    insert into payroll_employment_terms(employee_uuid,effective_from,pay_type,hourly_rate)
      select i,'2026-01-01',case when i=5 then 'monthly' else 'hourly' end,case when i=1 then 10320 else 10500 end
      from generate_series(1,6) i;
  `);
  // Run the existing rollover up to its unrelated storage and cron changes.
  await db.exec(sql('20261225104000_erp_2027_holidays_and_minimum_wage').split('-- 4a.')[0] + 'commit;');
  await db.exec(sql('20261225105000_erp_2027_long_term_care_ratio'));
  await db.exec(sql('20261226090000_payroll_annual_reference_review'));
  const review = async (year=2027) => (await db.query(
    'select payroll_annual_reference_review($1) result',[year])).rows[0].result;
  for (const role of ['anon','service_role']) {
    await db.exec('reset role; set role ' + role);
    await assert.rejects(review(),{code:'42501'});
  }
  await db.exec('reset role; set role authenticated');
  for (const year of [null,2019,2101]) await assert.rejects(review(year),{code:'22023'});
  await db.exec('begin read only');
  const result = await review();
  await db.exec('commit; reset role');
  const {rates,...summary} = result;
  assert.deepEqual(summary,{year:2027,attendanceCount:15,paidCount:15,calendarDiffs:[],baseAllowed:true,baseAmount:1342000,
    hourlyCount:2,belowCount:1,minimumWage:10700});
  const byCode = rows => Object.fromEntries(rows.map(r => [r.code,r.months]));
  const all = n => Array(12).fill(n);
  assert.deepEqual(byCode(rates),{
    national_pension:[...Array(6).fill(0.05),...Array(6).fill(null)],
    health_insurance:all(0.03595),long_term_care:all(0.139),employment_insurance:all(0.009)
  });
  assert.equal((await review(2026)).belowCount,0);
  const unknown = await review(2028);
  assert.equal(unknown.minimumWage,null);
  assert.equal(unknown.belowCount,null);
  assert.equal(unknown.baseAmount,null);
  assert.ok(unknown.rates.every(r => r.months.length===12 && r.months.every(m => m===null)));

  for (const permission of ['false','null::boolean']) {
    await db.exec(`begin;
      create or replace function private.erp_parent_documents_allowed() returns boolean language sql as $$select ${permission}$$;
      set local role authenticated`);
    assert.deepEqual(await review(),{...result,baseAllowed:false,baseAmount:null});
    await db.exec('rollback');
  }
  await db.exec(`update monthly_client_document_settings
    set base_amount_by_year='{"2026":2147483647,"2027":2147483648,"2028":"1342000"}'`);
  assert.equal((await review(2026)).baseAmount,2147483647);
  assert.equal((await review(2027)).baseAmount,null);
  assert.equal((await review(2028)).baseAmount,null);

  await db.exec(`
    update payroll_holidays set paid=false where holiday_date='2027-01-01';
    update attendance_calendar_overrides set is_workday=true where work_date='2027-02-08';
    insert into attendance_calendar_overrides values('2027-01-02',false,'주말',null);
    update monthly_client_document_settings set base_amount_by_year='{"2027":0}';
    update payroll_statutory_rate_rules set ratio_denominator=0 where rate_code='long_term_care';
    insert into payroll_statutory_rate_rules(rate_code,effective_from,effective_to,calculation_method,employee_rate)
      values ('health_insurance','2027-06-15','2027-07-31','monthly_remuneration_rate',0.03);
  `);
  const changed = await review();
  assert.deepEqual(changed.calendarDiffs,[
    {date:'2027-01-01',attendance:'신정',payroll:null},
    {date:'2027-02-08',attendance:null,payroll:'설날 다음날'}
  ]);
  assert.equal(changed.baseAmount,null);
  assert.deepEqual(byCode(changed.rates).long_term_care,all(null));
  assert.deepEqual(byCode(changed.rates).health_insurance,all(0.03595).fill(null,6,7));

  for (const block of [
    "insert into role_simulation_modes values(auth.uid(),now()+interval '1 hour')",
    'create or replace function private_menu_denied(text) returns boolean language sql as $$select true$$',
    'create or replace function private_payroll_operator_allowed() returns boolean language sql as $$select null::boolean$$',
    'create or replace function auth.uid() returns uuid language sql as $$select null::uuid$$'
  ]) {
    await db.exec('begin; ' + block + '; set local role authenticated');
    await assert.rejects(review(),{code:'42501'});
    await db.exec('rollback');
  }
});
