import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('심사 표식은 산정과 미확인에서 모두 제외하고 일반 직원은 유지한다', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema private;
    create function auth.uid() returns uuid language sql as $$select gen_random_uuid()$$;
    create function public.private_actor_can(text) returns boolean language sql as $$select true$$;
    create function public.private_menu_denied(text) returns boolean language sql as $$select false$$;
    create function public.private_payroll_operator_allowed() returns boolean language sql as $$select true$$;
    create table people(id int primary key, full_name text);
    create table employees(id int primary key, person_id int, employment_status text, archived_at date, hired_on date, departed_on date);
    create table private.employee_disability_info(employee_uuid int, degree text, is_disabled boolean);
    create table private.equity_staff_gender(employee_uuid int, gender text);
    create table payroll_employment_terms(employee_uuid int,daily_scheduled_hours numeric,effective_from date,effective_to date,created_at date,id int);
    insert into people values (1,'[PLAY-REVIEW] Reviewer'), (2,'  [play-review] Sample'),
      (3,'일반 직원'), (4,'직원 [PLAY-REVIEW]'), (5,'[PLAY-REVIEWER] 별도 직원');
    insert into employees select id,id,'active',null,current_date-1,null from people;
    insert into private.employee_disability_info values (2,'severe',true),(3,'severe',true);
    insert into payroll_employment_terms select id,3,current_date-1,null,current_date,id from people;
  `);
  const migration = await readFile(new URL('../supabase/migrations/20261228063800_equity_exclude_play_review.sql',import.meta.url),'utf8');
  await db.exec(migration);
  const read = async () => {
    const {rows:[{credit,unchecked}]} = await db.query(`
      select (v->>'credit')::int credit, (v->>'unchecked')::int unchecked
      from public.monthly_client_documents_equity_reserve() as r(v)`);
    return [credit,unchecked];
  };
  assert.deepEqual(await read(),[2,2]);
  await db.exec("update people set full_name='일반 직원' where id in (1,2)");
  assert.deepEqual(await read(),[4,3]);
  await db.exec("update people set full_name='[PLAY-REVIEW] 새 심사 계정' where id=3");
  assert.deepEqual(await read(),[2,3]);
});
