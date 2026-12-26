import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');

test('staff day labels preserve the previous schedule, clock gates and private RPC permissions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
    create function private_leave_employee() returns uuid language sql as $$ select auth.uid() $$;
    create function private_remote_attendance_enabled(uuid) returns boolean language sql as $$ select true $$;
    create table fixture(base jsonb, schedule jsonb);
    create function private_get_my_attendance_today_pre572() returns jsonb language sql as $$ select base from public.fixture $$;
    create function private_employee_schedule(uuid,date) returns jsonb language sql as $$ select schedule from public.fixture $$;
    create table employee_days_off(work_date date, employee_uuid uuid, revoked_at timestamptz, reason text);
    create table attendance_calendar_overrides(work_date date, is_workday boolean);
    create table payroll_holidays(holiday_date date, holiday_name text, source_kind text);
    create view today as select (now() at time zone 'Asia/Seoul')::date as d;
  `);
  const old = migration('20261116143000_employee_basic_remote_no_gps')
    .match(/create or replace function public\.get_my_attendance_today\(\)[\s\S]*?end \$\$;/i)[0];
  await db.exec(old);
  await db.exec(migration('20261226010000_staff_attendance_day_reason'));
  const check = async (base, schedule, labels) => {
    await db.exec('truncate fixture');
    await db.query('insert into fixture values($1,$2)', [
      JSON.stringify({ attendance_required: true, is_workday: true, clock_in_available: true, day_reason: '근무일', ...base }),
      JSON.stringify({ configured: true, is_workday: false, ...schedule }),
    ]);
    const [{ before, after }] = (await db.query('select get_my_attendance_today() as before, private_get_attendance_today_pre_field() as after')).rows;
    assert.deepEqual(after, { ...before, ...labels });
  };

  const off = { company_day_off: false, public_holiday_name: null };
  const assigned = { holiday_work_assigned: true, day_reason: '휴일근무 지정' };
  await check({}, { is_workday: true, leave_portion: 'first_half' }, {});
  await check({}, {}, { ...off, day_reason: '오늘은 지정 휴무일입니다' });
  await check({ is_workday: false, day_reason: '토요일' }, {}, { ...off, day_reason: '토요일' });
  await db.exec(`
    insert into employee_days_off select d, null, now(), 'revoked' from today;
    insert into employee_days_off select d, gen_random_uuid(), null, 'private' from today;
    insert into payroll_holidays select d, '신정', 'approved_calendar' from today;
    insert into attendance_calendar_overrides select d, false from today;
  `);
  const holiday = { is_workday: false, day_reason: '신정' };
  const labels = { ...off, public_holiday_name: '신정', day_reason: '신정 · 공휴일로 출근하지 않습니다' };
  await check(holiday, {}, labels);
  await check(holiday, { configured: false }, labels);
  await check(assigned, { is_workday: true }, { day_reason: '오늘은 휴일 근무일입니다' });
  await check(assigned, { leave_portion: 'full' }, { ...labels, day_reason: '오늘은 연차입니다' });
  await db.exec("update payroll_holidays set source_kind='manual_override'");
  const closure = { ...off, company_day_off: true, day_reason: '오늘은 회사 휴무일입니다' };
  await check(holiday, {}, closure);
  await db.exec("truncate attendance_calendar_overrides; insert into employee_days_off select d, null, null, 'private' from today");
  await check(assigned, {}, closure);
  await check({ attendance_required: false, is_workday: false, day_reason: '근태 기록 대상 아님' }, { configured: false }, {});
  for (const role of ['anon', 'authenticated']) {
    const [{ allowed }] = (await db.query("select has_function_privilege($1, 'private_get_attendance_today_pre_field()', 'execute') as allowed", [role])).rows;
    assert.equal(allowed, false);
  }
});
