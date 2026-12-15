import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import core from '../app/assets/payroll-month-end-core.js';
import monthly from '../app/assets/attendance-monthly.js';

// Execute the same month-end query used by the RPC. Only the source rows are synthetic.
test('employee dates, leave, corrections and confirmations stay consistent through the two workbooks', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create table people(id int, full_name text);
    create table positions(id int, code text);
    create table employees(id uuid, employee_id text, person_id int, position_id int, hired_on date,
      departed_on date, attendance_required boolean, archived_at timestamptz);
    create table attendance_confirmed_records(employee_uuid uuid, work_date date, confirmation_revision_id int,
      record_snapshot jsonb, clock_in_at timestamptz, clock_out_at timestamptz, created_at timestamptz default now());
    create table attendance_confirmation_reopens(confirmation_revision_id int);
    create table payroll_months(payroll_month date,latest_run_id int);
    create table payroll_employee_results(run_id int, employee_uuid uuid,gross_pay_preview numeric,calculation_detail jsonb);
    create table payroll_month_end_revisions(payroll_month date,revision int,draft jsonb);
    insert into positions values (1,'general_worker'),(2,'ceo');
    insert into people values(1,'가상 직원');
    insert into employees values(gen_random_uuid(),'TJ-1',1,1,'2026-11-02','2026-11-19',true,null);
    create table fixture(day date primary key, schedule jsonb, status jsonb, cin jsonb, cout jsonb);
    create function private_employee_is_attendance_subject_on(uuid,date) returns boolean language sql as
      $$select $2 <> date '2026-11-18'$$;
    create function private_employee_schedule(uuid,date) returns jsonb language sql as
      $$select schedule from public.fixture where day=$2$$;
    create function private_attendance_effective_status(uuid,date) returns jsonb language sql as
      $$select status from public.fixture where day=$2$$;
    create function private_attendance_effective_event(uuid,date,text) returns jsonb language sql as
      $$select case when $3='clock_in' then cin else cout end from public.fixture where day=$2$$;
  `);
  const migration = '20261215010000_payroll_month_end_attendance_evidence.sql';
  await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'));
  const date = n => '2026-11-' + String(n).padStart(2, '0');
  const shift = {configured:true,is_workday:true,scheduled_minutes:240,working_minutes:240,leave_minutes:0};
  const daily = {};
  async function add(day, {leave, status='work', start, end, rest=false}={}) {
    const full = leave === 'full';
    const minutes = full ? 240 : leave ? 120 : 0;
    const schedule = {...shift,is_workday:!rest && !full,leave_portion:leave,leave_minutes:minutes,working_minutes:240-minutes};
    const attendance_status = {status:full?'paid_leave':status,leave_portion:leave,leave_minutes:minutes};
    const clock_in = start && {status:start,event_at:date(day)+'T09:00:00+09:00'};
    const clock_out = end && {status:end,event_at:date(day)+'T13:00:00+09:00'};
    daily[date(day)] = {rows:[{employee_uuid:'synthetic',employee_id:'TJ-1',attendance_status,clock_in,clock_out}]};
    await db.query('insert into fixture values($1,$2,$3,$4,$5)',[date(day),schedule,attendance_status,clock_in??null,clock_out??null]);
  }
  await add(2,{start:'corrected',end:'recorded'});
  await add(3,{leave:'first_half',start:'recorded',end:'recorded'});
  await add(4,{leave:'full'});
  await add(5,{start:'exception_pending',end:'recorded'});
  await add(6,{start:'recorded',end:'exception_rejected'});
  await add(7,{start:'exception_approved',end:'recorded'});
  await add(8,{start:'recorded',end:'recorded'});
  await add(9,{start:'historical_confirmed',end:'historical_confirmed'});
  await add(10,{status:'unpaid_absence'});
  await add(11,{status:'paid_holiday'});
  await add(12,{rest:true,start:'corrected'});
  await add(13,{leave:'second_half'});
  await add(14,{leave:'full'});
  await add(15,{rest:true});
  await add(16);
  await add(17,{start:'recorded',end:'recorded'});
  await add(18);
  await add(19);
  await db.exec(`
    insert into attendance_confirmed_records
    select id,'2026-11-08',1,'{"attendance_status":"work"}',null,null,now() from employees;
    insert into attendance_confirmed_records
    select id,'2026-11-09',2,'{"attendance_status":"work"}','2026-11-09 09:00+09','2026-11-09 12:00+09',now() from employees;
  `);
  const read = async () => (await db.query("select private_month_end_attendance('2026-11-01','2026-11-12') as rows")).rows[0].rows;
  const [row] = await read();
  const day = n => row.days.find(d => d.date===date(n));
  assert.deepEqual(day(2),{date:date(2),label:'근무 기록',minutes:240});
  for (const n of [3,5,6,8,12,13]) assert.deepEqual(day(n),{date:date(n),label:'확인 필요'});
  assert.equal(day(4).label,'연차');
  assert.equal(day(4).minutes,240);
  assert.equal(day(7).minutes,240);
  assert.deepEqual(day(9),{date:date(9),label:'확정 근무',minutes:180});
  assert.equal(day(10).label,'결근');
  assert.equal(day(11).label,'유급휴일');
  assert.equal(day(14).label,'예정 연차');
  assert.equal(day(15).label,'휴무');
  assert.equal(day(16).label,'예정 근무');
  assert.equal(day(17).label,'예정 근무');
  assert.equal(day(18),undefined);
  assert.equal(day(19).label,'예정 근무');
  assert.equal(day(1),undefined);
  assert.equal(day(20),undefined);

  const [draft] = core.prepareDraftRows([row],[],null,date(12));
  assert.match(draft.basis,/확인 필요 6일/);
  assert.match(draft.basis,/ · 연차 1일/);
  const [,sheet] = core.draftWorkbook('2026-11',{cutoff:date(12),rows:[draft]},1,{buildTableWorkbookXlsx:s=>s});
  assert.equal(sheet.rows[0][3],'확인 필요');
  const month = monthly.buildMonth({month:'2026-11',daily,queriedAt:date(12)+'T12:00:00+09:00'});
  const [employee] = month.rows;
  assert.match(employee.cells[2].label,/앞 반차/);
  assert.equal(employee.cells[4].clockIn,'');
  assert.equal(employee.cells[5].clockOut,'');
  assert.match(employee.cells[12].label,/뒤 반차/);
  assert.equal(employee.cells[13].label,'연차(승인)');

  await db.exec('insert into attendance_confirmation_reopens values(2)');
  assert.equal((await read())[0].days.find(d=>d.date===date(9)).minutes,240);
  await db.exec('update employees set attendance_required=false');
  assert.deepEqual((await read())[0].days.map(d=>d.date),[date(8)]);
  await db.exec("update employees set attendance_required=true,position_id=2");
  assert.deepEqual((await read())[0].days,[]);
  await db.exec("update employees set archived_at=now()");
  assert.deepEqual(await read(),[]);
});
