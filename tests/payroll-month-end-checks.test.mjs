import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const employee = '00000000-0000-0000-0000-000000000001';
const actor = '00000000-0000-0000-0000-000000000002';
const migration = name => sql(name).replaceAll('now()', "timestamptz '2027-01-02T15:05Z'");

test('payroll incentive totals preserve unknowns, revisions and manager-only access', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
    create function private_payroll_operator_allowed() returns boolean language sql as $$select true$$;
    create function private_menu_denied(text) returns boolean language sql as $$select false$$;
    create table role_simulation_modes(profile_id uuid,expires_at timestamptz);
  `);
  await db.exec(migration('20261226060000_payroll_incentive_review'));
  const call = async (data=null,month='2026-12-01') => (await db.query(
    'select payroll_incentive_review($1,$2::jsonb) as result',[month,data===null?null:JSON.stringify(data)]
  )).rows[0].result;
  const empty = {revision:0,period:'',applied:null,decided:null,received:null,
    applied_on:null,decided_on:null,received_on:null};
  const first = {...empty,decided:999999999999,decided_on:'2026-12-30',received:0};
  await db.exec('set role anon');
  await assert.rejects(call(),{code:'42501'});
  await db.exec('reset role; set role authenticated');
  await assert.rejects(db.query('select * from private.payroll_incentive_reviews'),{code:'42501'});
  assert.deepEqual(await call(),{revision:0});
  for (const month of [null,'2019-12-01','2026-12-02','2027-02-01']) {
    await assert.rejects(call(first,month),{code:'22023'});
  }
  for (const bad of [empty,{...empty,period:'   '},{},[],{...first,extra:1},{...first,period:'가'.repeat(101)},
    {...first,revision:null},{...first,applied:'0'},{...first,applied:-1},{...first,received:0.5},
    {...first,decided:1000000000000},{...first,applied_on:'2026-02-29'},{...first,received_on:'12/31/2026'}]) {
    await assert.rejects(call(bad),{code:'22023'});
  }
  assert.deepEqual(await call(first),{...first,revision:1});
  await assert.rejects(call(first),{code:'40001'});
  const correction = {...first,revision:1,period:'4분기',applied:0,received:9000,received_on:'2027-01-02'};
  assert.deepEqual(await call(correction),{...correction,revision:2});
  await assert.rejects(call(correction),{code:'40001'});
  assert.deepEqual(await call(),{...correction,revision:2});
  assert.deepEqual(await call(null,'2027-01-01'),{revision:0});
  await db.exec('reset role');
  assert.deepEqual((await db.query('select revision,saved_by from private.payroll_incentive_reviews order by revision')).rows,
    [{revision:1,saved_by:actor},{revision:2,saved_by:actor}]);
  for(const block of [
    `insert into role_simulation_modes values ('${actor}','infinity')`,
    'create or replace function private_menu_denied(text) returns boolean language sql as $$select true$$',
    'create or replace function private_payroll_operator_allowed() returns boolean language sql as $$select false$$',
    'create or replace function auth.uid() returns uuid language sql as $$select null::uuid$$'
  ]) {
    await db.exec('begin;'+block+';set local role authenticated');
    await assert.rejects(call(),{code:'42501'});
    await db.exec('rollback;begin;'+block+';set local role authenticated');
    await assert.rejects(call({...correction,revision:2}),{code:'42501'});
    await db.exec('rollback');
  }
});

test('confirmed monthly attendance and manager-only close review across January 1', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const scalar = async query => (await db.query('select ' + query + ' as result')).rows[0].result;
  const verdict = () => scalar(`private_leave_month_eligibility('${employee}','2027-01-01')`);
  const check = (month='2026-12-01') => scalar(`payroll_month_end_checks('${month}')`);
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
    create function private_payroll_operator_allowed() returns boolean language sql as $$select true$$;
    create function private_menu_denied(text) returns boolean language sql as $$select false$$;
    create function current_profile_is_active() returns boolean language sql as $$select true$$;
    create function private_employee_is_attendance_subject_on(uuid,date) returns boolean language sql as $$select true$$;
    create table role_simulation_modes(profile_id uuid,expires_at timestamptz);
    create table people(id int,full_name text);
    create table employees(id uuid,employee_id text,person_id int,hired_on date,departed_on date,
      archived_at timestamptz,employment_status text default 'active',attendance_required boolean default true);
    create table employee_work_terms(id int,employee_uuid uuid,effective_from date,weekdays int[],
      starts_at time,ends_at time,break_starts_at time,break_ends_at time,location_id int);
    create table employee_leave_requests(id int,employee_uuid uuid,work_date date,status text,portion text,leave_minutes int);
    create table attendance_calendar_overrides(work_date date,is_workday boolean,reason text);
    create table attendance_holiday_work_assignments(employee_uuid uuid,work_date date,revoked_at timestamptz);
    create table employee_days_off(employee_uuid uuid,work_date date,revoked_at timestamptz);
    create table attendance_confirmation_revisions(id int,work_date date,revision_no int);
    create table attendance_confirmation_reopens(confirmation_revision_id int);
    create table attendance_confirmed_records(employee_uuid uuid,work_date date,confirmation_revision_id int,
      clock_in_at timestamptz,clock_out_at timestamptz,record_snapshot jsonb);
    create table employee_leave_accounts(employee_uuid uuid,monthly_enabled boolean,baseline_on date);
    create table employee_leave_ledger(employee_uuid uuid,kind text,entry_key text,accrued_delta numeric);
    create table payroll_employment_terms(employee_uuid uuid,pay_type text,effective_from date,effective_to date);
    create table payroll_statutory_profiles(employee_uuid uuid,effective_from date,effective_to date);
    insert into people values (1,'A'),(2,'B');
    insert into employees(id,employee_id,person_id,hired_on) values
      ('${employee}','TJ-1',1,'2026-11-01'),('${actor}','TJ-2',2,'2026-12-31');
    insert into employee_work_terms values (1,'${employee}','2026-11-01','{1,2,3,4,5}','09:00','15:00',null,null,1);
    insert into employee_leave_accounts values ('${employee}',true,'2026-11-04');
    insert into employee_leave_ledger values ('${employee}','monthly_hold','month:2027-01-01',0);
    insert into payroll_employment_terms values
      ('${employee}','hourly','2026-11-01','2026-12-15'),('${employee}','hourly','2026-12-16',null);
    insert into payroll_statutory_profiles values ('${employee}','2026-12-01','2026-12-01');
    insert into attendance_calendar_overrides values ('2026-12-25',false,'Christmas');
    insert into employee_days_off values (null,'2026-12-24',null);
    insert into attendance_confirmation_revisions
      select i,'2026-12-01'::date+i-1,1 from generate_series(1,31) i
      where extract(isodow from '2026-12-01'::date+i-1)<=5 and i not in (24,25);
    insert into attendance_confirmed_records
      select '${employee}',work_date,id,work_date+time '09:03',work_date+time '14:45','{"attendance_status":"work"}'
      from attendance_confirmation_revisions;
  `);
  const leave = sql('20261101140848_employee_work_terms_leave_v1');
  await db.exec(leave.slice(leave.indexOf('create function public.private_work_terms('),
    leave.indexOf('create function public.private_accrue_employee_leave(')));
  for (const [name, fn] of [
    ['20260903234600_worker_attendance_non_workday_guard','get_attendance_workday_status'],
    ['20260919143000_issue_251_daily_attendance_confirmation_revisions','private_attendance_day_is_confirmed'],
  ]) {
    const body = sql(name);
    const start = body.indexOf('create or replace function public.' + fn + '(');
    await db.exec(body.slice(start, body.indexOf('$$;',start)+3));
  }
  await db.exec(migration('20261226010100_leave_month_eligibility'));
  await db.exec(migration('20261226023000_payroll_month_end_checks'));
  assert.equal(await verdict(),'eligible');
  const expected = {
    month:'2026-12-01',through:'2026-12-31',staff_through:'2026-12-31',unconfirmed_dates:[],
    missing_leave:[{employee_id:'TJ-2',name:'B'}],monthly_holds:[{employee_id:'TJ-1',name:'A'}],
    missing_deductions:[{employee_id:'TJ-1',name:'A'}],
  };
  assert.deepEqual(await check(),expected);
  assert.deepEqual(await check(),expected);
  await db.exec('begin; delete from employee_leave_ledger');
  assert.deepEqual((await check()).monthly_holds,expected.monthly_holds);
  await db.exec(`update employee_leave_accounts set baseline_on='2027-01-01'`);
  assert.deepEqual((await check()).monthly_holds,[]);
  await db.exec(`update employee_leave_accounts set baseline_on='2026-11-04',monthly_enabled=false`);
  assert.deepEqual((await check()).monthly_holds,[]);
  await db.exec('rollback');
  assert.equal((await check('2027-01-01')).through,'2027-01-02');
  assert.equal((await check('2027-01-01')).staff_through,'2027-01-03');
  assert.deepEqual(await check('2027-02-01'),{month:'2027-02-01',through:null,staff_through:null,
    missing_leave:[],unconfirmed_dates:[],monthly_holds:[],missing_deductions:[]});
  await db.exec(`
    insert into payroll_statutory_profiles values ('${employee}','2026-12-02',null);
    insert into employee_leave_ledger values ('${employee}','monthly','grant:2027-01-01',1);
    insert into employee_leave_requests values (1,'${employee}','2026-12-02','approved','full',360);
    update attendance_confirmed_records set record_snapshot='{"attendance_status":"paid_leave"}',
      clock_in_at=null,clock_out_at=null where confirmation_revision_id=2;
  `);
  assert.equal(await verdict(),'eligible');
  assert.deepEqual(await check(),{...expected,monthly_holds:[],missing_deductions:[]});
  await db.exec(`begin; update employees set departed_on='2027-01-02',employment_status='departed'`);
  assert.deepEqual((await check()).monthly_holds,[]);
  await db.exec('rollback');
  await db.exec('insert into attendance_confirmation_reopens values(2)');
  assert.equal(await verdict(),'hold');
  assert.deepEqual((await check()).monthly_holds,expected.monthly_holds);
  assert.deepEqual((await check()).unconfirmed_dates,['2026-12-02']);
  await db.exec(`insert into attendance_confirmation_revisions values (102,'2026-12-02',2)`);
  assert.equal(await verdict(),'hold'); // older record cannot stand in for a missing latest employee snapshot
  await db.exec(`insert into attendance_confirmed_records select employee_uuid,work_date,102,null,null,record_snapshot
    from attendance_confirmed_records where confirmation_revision_id=2`);
  assert.equal(await verdict(),'eligible');
  for (const [change,result] of [
    [`update attendance_confirmed_records set record_snapshot='{"attendance_status":"unpaid_absence"}' where confirmation_revision_id=3`,'ineligible'],
    [`update attendance_confirmed_records set record_snapshot='{"attendance_status":"paid_holiday"}' where confirmation_revision_id=3`,'eligible'],
    [`update attendance_confirmed_records set clock_out_at=null where confirmation_revision_id=3`,'hold'],
    [`insert into attendance_holiday_work_assignments values ('${employee}','2026-12-25',null)`,'hold'],
    [`update employees set hired_on='2026-12-02'`,'hold'],
    [`update employees set attendance_required=false`,'hold'],
    [`delete from employee_work_terms`,'hold'],
  ]) {
    await db.exec('begin;'+change);
    assert.equal(await verdict(),result,change);
    if (result!=='eligible') assert.deepEqual((await check()).monthly_holds,expected.monthly_holds);
    await db.exec('rollback');
  }
  await assert.rejects(check('2026-12-02'),{code:'22023'});
  await db.exec('set role anon');
  await assert.rejects(check(),{code:'42501'});
  await db.exec('reset role; set role authenticated');
  await assert.rejects(verdict(),{code:'42501'});
  assert.deepEqual((await check()).missing_leave,expected.missing_leave);
  await db.exec(`reset role; insert into role_simulation_modes values ('${actor}','infinity')`);
  await assert.rejects(check(),{code:'42501'});
  await db.exec('truncate role_simulation_modes; create or replace function private_menu_denied(text) returns boolean language sql as $$select true$$');
  await assert.rejects(check(),{code:'42501'});
  await db.exec('create or replace function private_menu_denied(text) returns boolean language sql as $$select false$$; create or replace function private_payroll_operator_allowed() returns boolean language sql as $$select false$$');
  await assert.rejects(check(),{code:'42501'});
});

test('adviser export requires both permissions and the latest saved roster, including only in-month departures', async t => {
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema private; create schema vault;
    create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
    create table role_simulation_modes(profile_id uuid,expires_at timestamptz);
    create table access_flags(payroll boolean,hr boolean);
    insert into access_flags values(true,true);
    create function private_payroll_operator_allowed() returns boolean language sql as $$select payroll from public.access_flags$$;
    create function private_menu_denied(text) returns boolean language sql as $$select false$$;
    create function private_menu_operations(text) returns boolean language sql as $$select true$$;
    create function private_actor_can(text) returns boolean language sql as $$select hr from public.access_flags$$;
    create function private_assert_employee_menu() returns void language plpgsql as $$begin return; end$$;
    create table employees(id uuid,employee_id text,person_id uuid,hired_on date,departed_on date,employment_status text,archived_at timestamptz);
    insert into employees values('${employee}','E','${employee}','2026-06-01','2026-12-14','departed',null);
    create table people as select person_id id,'Example'::text full_name from employees;
    create function private_can_manage_employee_resident_number(uuid) returns boolean language sql as
      $$select employment_status='active' from public.employees where id=$1$$;
    create function private.employee_work_shift(uuid,uuid,date) returns text language sql as
      $$select case when $3='2026-12-14' then '오전반' else '오후반' end$$;
    create table payroll_month_end_revisions(id uuid,payroll_month date,revision int,draft jsonb);
    insert into payroll_month_end_revisions select '${actor}','2026-12-01',2,
      jsonb_build_object('rows',jsonb_build_array(jsonb_build_object('employee_id',employee_id,
      'name','Example','hired_on',hired_on,'departed_on',departed_on))) from employees;
    create table private.employee_sensitive_identity as select id employee_uuid,id resident_secret_id from employees;
    create table vault.decrypted_secrets as select id,repeat('0',13) decrypted_secret from employees;
    create table audit(meta jsonb);
    create function private_append_audit(uuid,text,text,text,text,text,jsonb) returns void language sql as
      $$insert into public.audit values($7)$$;
  `);
  await db.exec(sql('20261228031000_payroll_adviser_export'));
  const run=async (id=actor)=>(await db.query("select payroll_adviser_export('2026-12-01',$1) result",[id])).rows[0].result;
  assert.equal((await run()).E.shift,'오전반');
  await assert.rejects(run(employee),/STALE/);
  for(const [setup,error] of [
    ["update access_flags set payroll=false",/FORBIDDEN/],
    ["update access_flags set hr=false",/FORBIDDEN/],
    ["insert into role_simulation_modes select auth.uid(),'infinity'",/FORBIDDEN/],
    ["update employees set departed_on='2026-11-30'",/ROSTER/],
    ["update employees set departed_on='2027-01-01'",/ROSTER/],
    ["update employees set archived_at=now()",/ROSTER/],
    ["update people set full_name='Other'",/ROSTER/],
    ["delete from vault.decrypted_secrets",/MISSING/],
  ]) {
    await db.exec('begin;'+setup);
    await assert.rejects(run(),error);
    await db.exec('rollback');
  }
  await db.exec("update employees set employment_status='active',departed_on=null");
  assert.equal((await run()).E.shift,'오후반');
  const logs=(await db.query('select * from audit')).rows;
  assert.equal(logs.length,2);
  assert.ok(!JSON.stringify(logs).includes('0'.repeat(6)));
});
