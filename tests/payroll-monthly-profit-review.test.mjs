import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url),'utf8');
const actor = '00000000-0000-0000-0000-000000000001';

test('monthly profit uses adjusted sales, latest revisions and authorized paid receipts only', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private; create schema team_desk;
    create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
    create function private_payroll_operator_allowed() returns boolean language sql as $$select true$$;
    create function private_menu_denied(text) returns boolean language sql as $$select false$$;
    create function erp_sales_can(text) returns boolean language sql as $$select $1='read'$$;
    create function current_profile_is_active() returns boolean language sql as $$select true$$;
    create function private_actual_role_codes() returns text[] language sql as $$select array['operations_manager']$$;
    create function private_effective_role_codes() returns text[] language sql as $$select array['operations_manager']$$;
    create function team_desk.staffed(uuid) returns boolean language sql as $$select true$$;
    create table role_simulation_modes(profile_id uuid, expires_at timestamptz);
    create table team_desk.seats(seat text, account uuid);
    insert into team_desk.seats values('director',auth.uid());
    create table team_desk.purchases(id int,stage text,paid_on date,actual int,receipt text);
    create table payroll_month_end_revisions(payroll_month date,revision int,confirmed_at timestamptz,review jsonb,draft jsonb);
    create table erp_sales_transactions(id uuid default gen_random_uuid(),organization_key text default 'taejang',
      sales_date date,status text,total_amount numeric);
    create table erp_sales_receipts(sale_id uuid,reverses_id uuid,amount numeric);
    create table erp_sales_adjustments(id int,sale_id uuid,kind text,detail jsonb);
    create table erp_sales_adjustment_events(adjustment_id int,action text,amount numeric);
  `);
  // Load the production sales position implementation and its sales_delta column.
  await db.exec(sql('20261108115308_erp_sales_apply_amount_adjustments')
    .split('create or replace function public.erp_sales_list_adjustments')[0] + 'commit;');
  await db.exec(sql('20261226060000_payroll_incentive_review'));
  await db.exec(sql('20261226100000_payroll_monthly_profit_review'));
  const review = async (month='2025-12-01') => (await db.query(
    'select public.payroll_monthly_profit_review($1) result',[month])).rows[0].result;
  for (const role of ['anon','service_role']) {
    await db.exec('reset role; set role ' + role);
    await assert.rejects(review(),{code:'42501'});
  }
  await db.exec('reset role; set role authenticated');
  for (const month of [null,'2019-12-01','2025-12-02','infinity']) await assert.rejects(review(month),{code:'22023'});
  const empty = await review();
  assert.deepEqual(empty,{month:'2025-12-01',sales:0,salesCount:0,draftCount:0,incentive:null,payroll:null,
    expenses:0,expenseCount:0,receipts:[],profit:null});
  await db.exec(`
    reset role;
    insert into payroll_month_end_revisions values
      ('2025-12-01',1,now(),'{"reply":[{"tax_id":"1","gross":9000}]}','{"rows":[{}]}'),
      ('2025-12-01',2,now(),'{"reply":[{"tax_id":"1","gross":1000,"net":900},{"tax_id":"2","gross":300}]}','{"rows":[{},{}]}');
    insert into private.payroll_incentive_reviews(management_month,revision,entry,saved_by) values
      ('2025-12-01',1,'{"decided":999}',auth.uid()),('2025-12-01',2,'{"applied":500,"decided":400,"received":200}',auth.uid());
    insert into team_desk.purchases values
      (1,'closed','2025-12-31',30,'B'),(2,'closed','2025-12-01',20,'A'),
      (3,'closed','2026-01-01',60,'C'),(4,'approved',null,null,null);
  `);
  assert.equal((await review()).profit,null);
  await db.exec(`
    insert into erp_sales_transactions(sales_date,status,total_amount) values
      ('2025-12-01','confirmed',1100),('2025-12-31','confirmed',990),('2026-01-01','confirmed',100);
    insert into erp_sales_transactions(organization_key,sales_date,status,total_amount) values ('other','2025-12-01','confirmed',500);
    insert into erp_sales_adjustments select 1,id,'return_goods','{"credit_amount":100}' from erp_sales_transactions where total_amount=1100;
    insert into erp_sales_adjustments select 2,id,'sales_change','{}' from erp_sales_transactions where total_amount=1100;
    insert into erp_sales_adjustments select 3,id,'cancel_order','{}' from erp_sales_transactions where total_amount=990;
    insert into erp_sales_adjustment_events values (1,'approve',null,null),(1,'refund',100,null),
      (2,'approve',null,-20),(3,'approve',null,null);
    set role authenticated; begin read only;
  `);
  const full = await review();
  await db.exec('commit; reset role');
  assert.deepEqual(full,{...empty,sales:980,salesCount:2,incentive:400,payroll:1300,
    expenses:50,expenseCount:2,receipts:[{date:'2025-12-01',amount:20,location:'A'},{date:'2025-12-31',amount:30,location:'B'}],
    profit:30});

  for (const block of [
    "update team_desk.seats set seat='office'",
    'create or replace function team_desk.staffed(uuid) returns boolean language sql as $$select false$$',
    'create or replace function current_profile_is_active() returns boolean language sql as $$select false$$',
    'create or replace function private_actual_role_codes() returns text[] language sql as $$select null::text[]$$',
    "create or replace function private_effective_role_codes() returns text[] language sql as $$select array['worker']$$"
  ]) {
    await db.exec('begin; ' + block + '; set local role authenticated');
    assert.deepEqual(await review(),{...full,expenses:null,expenseCount:null,receipts:[],profit:null});
    await db.exec('rollback');
  }
  for (const block of [
    "insert into role_simulation_modes values(auth.uid(),now()+interval '1 minute')",
    'create or replace function private_payroll_operator_allowed() returns boolean language sql as $$select null::boolean$$',
    'create or replace function private_menu_denied(text) returns boolean language sql as $$select true$$',
    'create or replace function erp_sales_can(text) returns boolean language sql as $$select false$$',
    'create or replace function auth.uid() returns uuid language sql as $$select null::uuid$$'
  ]) {
    await db.exec('begin; ' + block + '; set local role authenticated');
    await assert.rejects(review(),{code:'42501'});
    await db.exec('rollback');
  }

  await db.exec(`insert into private.payroll_incentive_reviews(management_month,revision,entry,saved_by)
    values ('2025-12-01',3,'{"decided":0}',auth.uid())`);
  assert.deepEqual(await review(),{...full,incentive:0,profit:-370});
  await db.exec("insert into erp_sales_transactions(sales_date,status,total_amount) values ('2025-12-25','draft',600)");
  assert.deepEqual(await review(),{...full,incentive:0,draftCount:1,profit:null});
  await db.exec(`
    delete from erp_sales_transactions where status='draft';
    insert into private.payroll_incentive_reviews(management_month,revision,entry,saved_by)
      values ('2025-12-01',4,'{"decided":null}',auth.uid());
  `);
  assert.deepEqual(await review(),{...full,incentive:null,profit:null});
  await db.exec(`delete from private.payroll_incentive_reviews where revision>2;
    insert into payroll_month_end_revisions values ('2025-12-01',3,null,null,'{"rows":[{}]}')`);
  assert.deepEqual(await review(),{...full,payroll:null,profit:null});
  await db.exec(`update payroll_month_end_revisions set confirmed_at=now(),review='{"reply":[{"tax_id":"1"}]}' where revision=3`);
  assert.deepEqual(await review(),{...full,payroll:null,profit:null});
  await db.exec("update erp_sales_transactions set total_amount=9007199254741999 where total_amount=1100");
  await assert.rejects(review(),{code:'22003'});
});
