import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// Inject a clock only in the isolated database. Exercise the existing RPC bodies,
// not a JS reproduction of the monthly grant, approval or adjustment rules.
const migration = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')
  .replaceAll('now()', 'public.test_now()');
const original = migration('20261101140848_employee_work_terms_leave_v1');
const changes = migration('20261102051510_employee_leave_change_requests');
const urgent = migration('20261111073800_admin_register_urgent_employee_leave');
const deadlines = migration('20261120120000_employee_leave_business_day_notice');
const reset = migration('20261226013000_employee_leave_calendar_year');
function rpc(sql, name) {
  const start = sql.indexOf('function public.' + name + '(');
  assert.ok(start >= 0, name);
  return 'create or replace ' + sql.slice(start, sql.indexOf('$$;', start) + 3);
}

test('annual leave spending resets at KST midnight and preserves source records', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const emp = randomUUID();
  const sql = (stmt, args = []) => db.query(stmt, args);
  const value = async (expr, args) => (await sql('select ' + expr + ' as v', args)).rows[0].v;
  const at = timestamp => value("set_config('test.instant',$1,false)", [timestamp]);
  const balance = () => value('private_employee_leave_balance($1)', [emp]);
  const accrue = () => value('private_accrue_employee_leave($1)', [emp]);
  const request = (id, ...dates) => value('submit_my_leave_request($1,$2)', [
    id, JSON.stringify(dates.map(date => ({date, portion:'full'}))),
  ]);
  const review = (id, result) => value("review_employee_leave($1,$2,'review')", [id, result]);

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function public.test_now() returns timestamptz language sql stable as $$
      select current_setting('test.instant')::timestamptz $$;
    create function auth.uid() returns uuid language sql as $$ select '${emp}'::uuid $$;
    create table profiles(id uuid primary key);
    create table employees(id uuid primary key, employment_status text, hired_on date, departed_on date,
      updated_at timestamptz, archived_at timestamptz, attendance_required boolean, position_id uuid);
    create table employee_work_terms(id uuid primary key);
    create table attendance_day_status_changes(id uuid primary key default gen_random_uuid(),
      employee_uuid uuid,work_date date,attendance_status text,note text,reason text,changed_by uuid,changed_at timestamptz);
    create table attendance_confirmed_records(employee_uuid uuid,work_date date,confirmation_revision_id uuid,
      record_snapshot jsonb,clock_in_at timestamptz,clock_out_at timestamptz);
    create table attendance_confirmation_revisions(id uuid default gen_random_uuid(),work_date date,revision_no int);
    create table attendance_confirmation_reopens(confirmation_revision_id uuid);
    create table attendance_calendar_overrides(work_date date, is_workday boolean);
    create table employee_days_off(work_date date, employee_uuid uuid, revoked_at timestamptz);
    insert into profiles values(auth.uid());
    insert into employees values(auth.uid(),'active','2025-01-01',null,'2025-01-01',null,false,null);
    insert into employee_work_terms values(auth.uid());
    ${original.slice(original.indexOf('create table public.employee_leave_accounts'), original.indexOf('create table public.employee_days_off'))}
    ${changes.slice(changes.indexOf('alter table public.employee_leave_requests'), changes.indexOf('alter table public.employee_leave_change_requests enable'))}
    alter table employee_leave_change_requests add column manager_direct boolean default false;
    alter table employee_leave_requests add column admin_registration_note text;
    create function private_leave_employee() returns uuid language sql as $$ select auth.uid() $$;
    create function current_user_has_role(text) returns boolean language sql as $$ select true $$;
    create function private_actor_can(text) returns boolean language sql as $$ select true $$;
    create function private_leave_manager() returns boolean language sql as $$ select true $$;
    create function private_employee_is_protected(uuid) returns boolean language sql as $$ select false $$;
    create function private_team_lead_can_assign_position(uuid) returns boolean language sql as $$ select true $$;
    create function private_attendance_day_is_confirmed(date) returns boolean language sql as $$ select false $$;
    create function private_attendance_effective_status(uuid,date) returns jsonb language sql as $$ select '{"status":"work"}'::jsonb $$;
    create function private_attendance_effective_event(uuid,date,text) returns jsonb language sql as $$ select '{}'::jsonb $$;
    create function private_employee_schedule(uuid,date) returns jsonb language sql as $$
      select jsonb_build_object('configured',true,'is_workday',true,'term_id',auth.uid(),'scheduled_minutes',480) $$;
    create function private_append_audit(uuid,text,text,text,text,text,jsonb) returns void language plpgsql as $$ begin end $$;
    ${rpc(original,'private_accrue_employee_leave')}
    ${rpc(original,'private_employee_leave_balance')}
    ${rpc(migration('20261103075046_lead_leave_initial_registration'),'initialize_employee_leave')}
    ${rpc(migration('20261103054433_lead_work_terms_permissions'),'adjust_employee_leave')}
    ${rpc(deadlines,'private_employee_leave_earliest_date')}
    ${rpc(deadlines,'private_submit_employee_leave')}
    ${rpc(urgent.slice(urgent.indexOf('create or replace function public.private_submit_employee_leave')),'private_submit_employee_leave')}
    ${rpc(changes,'submit_my_leave_request')}
    ${rpc(changes,'edit_my_pending_leave')}
    ${rpc(urgent,'review_employee_leave')}
    ${rpc(deadlines,'private_review_employee_leave_change')}
    ${rpc(deadlines,'admin_change_employee_leave')}
    ${rpc(deadlines,'admin_register_urgent_employee_leave')}
  `);
  await at('2026-12-21 09:00+09');
  await value("initialize_employee_leave($1,'2026-12-21',10,7,true,'initial')", [emp]);
  await db.exec(migration('20261226010100_leave_month_eligibility'));
  await sql("insert into employee_leave_ledger(employee_uuid,kind,entry_key,delta,accrued_delta,note) values(auth.uid(),'monthly','month:2027-01-01',1,1,'legacy')");
  await assert.rejects(db.exec(reset), /LEAVE_MONTHLY_GRANT_REVIEW_REQUIRED/);
  await db.exec("rollback; delete from employee_leave_ledger where note='legacy'");
  const future = randomUUID();
  await request(future, '2027-01-06');
  await assert.rejects(db.exec(reset), /LEAVE_CROSS_YEAR_REVIEW_REQUIRED/);
  await db.exec('rollback');
  assert.equal((await balance()).available, 6);
  await review(future, 'rejected');
  await db.exec(reset);
  assert.equal(await value("has_function_privilege('authenticated','private_employee_leave_balance(uuid)','execute')"), false);
  assert.equal(await value('private_employee_leave_balance(gen_random_uuid())'), null);
  assert.equal((await balance()).available, 7);
  await assert.rejects(request(randomUUID(),'2026-12-29','2027-01-04'), /INSUFFICIENT_LEAVE/);
  assert.equal((await balance()).reserved, 0);

  const approved = randomUUID(), pending = randomUUID();
  await request(approved,'2026-12-29');
  await review(approved,'approved');
  await assert.rejects(value("admin_change_employee_leave(gen_random_uuid(),$1,'amend','2027-01-04','change')",[approved]), /INSUFFICIENT_LEAVE/);
  assert.equal((await balance()).remaining, 6);
  await value("admin_change_employee_leave(gen_random_uuid(),$1,'cancel',null,'cancel')",[approved]);
  await request(pending,'2026-12-31');
  await assert.rejects(value("edit_my_pending_leave($1,gen_random_uuid(),'2027-01-06','full')",[pending]), /INSUFFICIENT_LEAVE/);
  await at('2026-12-31 14:59:59Z');
  await assert.rejects(value("admin_register_urgent_employee_leave(gen_random_uuid(),$1,'2027-01-04','urgent')",[emp]), /INSUFFICIENT_LEAVE/);
  await value("adjust_employee_leave($1,gen_random_uuid(),-0.5,'correction')",[emp]);
  assert.equal((await balance()).available, 5.5);
  await at('2026-12-31 15:00:00Z');
  assert.equal((await balance()).available, 0);
  await sql("update employees set attendance_required=true,updated_at=public.test_now()");
  await accrue(); await accrue();
  assert.equal((await balance()).monthly_hold_count, 1);
  assert.equal((await balance()).available, 0);
  await db.exec(`
    insert into attendance_confirmation_revisions(work_date,revision_no)
      select date '2026-12-01'+i,1 from generate_series(0,30) i;
    insert into attendance_confirmed_records
      select auth.uid(),work_date,id,'{"attendance_status":"work"}',work_date+time '09:00',work_date+time '17:00'
      from attendance_confirmation_revisions;
  `);
  await accrue(); await accrue();
  assert.deepEqual(await balance(), {year:2027,configured:true,baseline_on:'2026-12-21',
    accrued:1,remaining:1,available:1,reserved:0,monthly_hold_count:0});
  await assert.rejects(review(pending,'approved'), /PAST_LEAVE_REVIEW_REQUIRED/);
  await review(pending,'rejected');
  assert.equal((await balance()).available, 1);
  const jan = randomUUID();
  await request(jan,'2027-01-07');
  await assert.rejects(value("adjust_employee_leave($1,gen_random_uuid(),-0.5,'correction')",[emp]), /INSUFFICIENT_LEAVE/);
  await review(jan,'approved');
  await review(jan,'approved');
  assert.equal((await balance()).available, 0);
  await assert.rejects(request(randomUUID(),'2027-01-08'), /INSUFFICIENT_LEAVE/);
  assert.equal(await value("(select count(*)::int from employee_leave_ledger where kind in ('use','restore'))"),3);
  assert.equal(await value("(select count(*)::int from employee_leave_ledger where entry_key='grant:2027-01-01')"),1);

  await at('2027-02-01 00:00+09');
  await accrue();
  assert.equal((await balance()).monthly_hold_count,1);
  await db.exec(`
    insert into attendance_confirmation_revisions(work_date,revision_no) values('2027-01-05',1);
    insert into attendance_confirmed_records
      select auth.uid(),work_date,id,'{"attendance_status":"unpaid_absence"}',null,null
      from attendance_confirmation_revisions where work_date='2027-01-05';
  `);
  await accrue(); await accrue();
  assert.equal((await balance()).monthly_hold_count,0);
  assert.equal((await balance()).available,0);
  assert.equal(await value("(select delta::int from employee_leave_ledger where entry_key='grant:2027-02-01')"),0);

  // A missed monthly job catches up without carrying last year's credits into January.
  await at('2028-01-02 00:00+09');
  await sql("update employees set updated_at='2028-01-02 00:00+09'");
  await accrue(); await accrue();
  assert.equal((await balance()).monthly_hold_count, 1);
  assert.equal((await balance()).available, 0);
  assert.equal(await value("(select count(*)::int from employee_leave_ledger where kind='monthly_hold')"),13);
  await db.exec(`
    insert into attendance_confirmation_revisions(work_date,revision_no)
      select date '2027-11-01'+i,1 from generate_series(0,29) i;
    insert into attendance_confirmed_records
      select auth.uid(),work_date,id,'{"attendance_status":"work"}',work_date+time '09:00',work_date+time '17:00'
      from attendance_confirmation_revisions where work_date>='2027-11-01';
  `);
  await accrue(); await accrue();
  assert.equal(await value("(select delta::int from employee_leave_ledger where entry_key='grant:2027-12-01')"),1);
  assert.equal((await balance()).available, 0);
  assert.equal((await balance()).monthly_hold_count, 1);

  // A first-pass grant needs no hold. The unchanged half-day rule can spend
  // this year's award, but cannot use the late credit for December of 2027.
  await at('2028-02-01 00:00+09');
  await db.exec(`
    insert into attendance_confirmation_revisions(work_date,revision_no)
      select date '2028-01-01'+i,1 from generate_series(0,30) i;
    insert into attendance_confirmed_records
      select auth.uid(),work_date,id,'{"attendance_status":"work"}',work_date+time '09:00',work_date+time '17:00'
      from attendance_confirmation_revisions where work_date>='2028-01-01';
  `);
  await accrue(); await accrue();
  assert.equal(await value("(select delta::int from employee_leave_ledger where entry_key='month:2028-02-01')"),1);
  assert.equal((await balance()).available, 1);
  const half = randomUUID();
  await value("submit_my_leave_request($1,$2)", [half,JSON.stringify([{date:'2028-02-10',portion:'first_half'}])]);
  assert.equal((await balance()).available, 0.5);
  await review(half,'approved');
  assert.equal((await balance()).remaining, 0.5);
  assert.equal((await balance()).reserved, 0);
});
