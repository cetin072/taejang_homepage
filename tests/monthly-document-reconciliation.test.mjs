import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const adjustments = migration('20261106165111_erp_sales_adjustments_v1');
function fn(name, source=adjustments) {
  const start = source.indexOf(name);
  assert.notEqual(start,-1);
  return source.slice(start,source.indexOf('$$;',start)+3);
}

test('first dispatch basis survives reconfirmation, sales stay separately authorized', async t => {
  const db = new PGlite();
  t.after(()=>db.close());
  const value = async expr => (await db.query('select '+expr+' as result')).rows[0].result;
  const status = revision => value('monthly_dispatch_status(2026,12,'+revision+',true)');
  const match = () => value('monthly_document_sales_status(2026,12,4)');
  const sale = () => value("erp_sales_get_receipts('00000000-0000-0000-0000-000000000001')");
  const complete = rev => value("monthly_dispatch_complete(2026,12,"+rev+",'alpha',1,repeat('a',64))");
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema private; create schema storage;
    create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000002'::uuid$$;
    create function public.private_actor_can(text) returns boolean language sql as $$
      select $1='monthly_client_documents.manage' and current_setting('test.docs')='yes'$$;
    create function private.erp_sales_guard(text) returns void language plpgsql as $$
      begin if ($1<>'read' and current_setting('test.write',true) is distinct from 'yes')
        or current_setting('test.sales')<>'yes' then raise exception 'ERP_FORBIDDEN'; end if; end$$;
    create table storage.objects(bucket_id text,name text,metadata jsonb);
    create table monthly_client_document_sets(id uuid primary key default gen_random_uuid(),year int,month int,
      revision int,status text,payload jsonb,calculation_snapshot jsonb);
    create table erp_sales_parties(id uuid,organization_key text,document_company_id text unique,active boolean,relationships text[]);
    create table erp_sales_contracts(id uuid,organization_key text,party_id uuid,status text,starts_on date,ends_on date);
    create table erp_sales_transactions(id uuid,organization_key text,status text,supply_amount numeric,tax_amount numeric,total_amount numeric,
      party_id uuid,contract_id uuid,kind text,sales_month date,request_key uuid unique,party_snapshot jsonb);
    create table erp_sales_receipts(id uuid,sale_id uuid,amount numeric,recorded_on date,note text,reverses_id uuid,created_at timestamptz);
    create table erp_sales_receipt_schedule(sale_id uuid,due_on date);
    create table erp_sales_adjustments(id int,sale_id uuid,kind text,detail jsonb);
    create table erp_sales_adjustment_events(adjustment_id int,action text,amount numeric,sales_delta bigint);
    ${fn('create or replace function private.erp_sales_customer_position(',migration('20261108115308_erp_sales_apply_amount_adjustments'))}
    ${fn('create or replace function public.erp_sales_get_receipts(')}
    revoke all on function erp_sales_get_receipts(uuid) from public;
    grant execute on function erp_sales_get_receipts(uuid) to authenticated;
    ${migration('20261217045000_monthly_dispatch_receipts')}
    ${migration('20261218041000_monthly_report_parts')}
    insert into monthly_client_document_sets(year,month,revision,status,payload,calculation_snapshot)
      values(2026,12,1,'confirmed','{"companies":[{"id":"alpha","enabled":true}]}',
        '[{"companyId":"alpha","appliedHeadcount":6,"unitPrice":100,"supplyAmount":600,"vatAmount":60,"totalAmount":660,"extra":"private"}]');
    insert into storage.objects select 'monthly-client-documents','sent/2026-12/alpha/'||i||'/1/'||repeat('a',64)||'.pdf',
      '{"mimetype":"application/pdf","size":1024}' from generate_series(1,3) i;
    set test.docs='yes'; set test.sales='no';
  `);
  await complete(1);
  await db.exec(migration('20261226030000_monthly_document_reconciliation'));
  await db.exec(`
    alter table erp_sales_receipts add column created_by uuid;
    create table erp_sales_history(id bigserial,entity_kind text,entity_id uuid,after_data jsonb,organization_key text default 'taejang');
    create function private.erp_sales_history(text,uuid,text,jsonb,jsonb) returns void language sql as $$
      insert into public.erp_sales_history(entity_kind,entity_id,after_data) values($1,$2,$5)$$;
    ${fn('create or replace function public.erp_sales_record_receipt(')}
    ${migration('20261218060000_erp_sale_tracking')}
    ${migration('20261231041124_monthly_settlement_checks')}
  `);
  await db.exec('set role authenticated');
  const legacy = await status(1);
  assert.deepEqual(legacy.sent_basis.alpha,{revision:1,sent:legacy.receipts[0].sent});
  await assert.rejects(sale(), /ERP_FORBIDDEN/);
  await assert.rejects(match(), /ERP_FORBIDDEN/);
  await assert.rejects(db.query('select * from private.monthly_dispatch_receipts'),{code:'42501'});
  await db.exec('reset role; update monthly_client_document_sets set revision=2');
  await complete(2);
  await complete(2);
  const actual = await status(2);
  assert.equal(actual.receipts.length,1);
  assert.deepEqual(actual.sent_basis.alpha,{revision:2,sent:actual.receipts[0].sent,
    appliedHeadcount:6,unitPrice:100,supplyAmount:600,vatAmount:60,totalAmount:660});
  await db.exec(`update monthly_client_document_sets set revision=3,
    calculation_snapshot='[{"companyId":"alpha","appliedHeadcount":7,"unitPrice":100,"supplyAmount":700,"vatAmount":70,"totalAmount":770}]'`);
  assert.equal(await status(2),null);
  assert.deepEqual(await status(3),{receipts:[],parts:[],sent_basis:actual.sent_basis});
  await assert.rejects(value("monthly_dispatch_complete(2026,12,3,'alpha',2,repeat('b',64))"),/PREVIOUS_DISPATCH_REQUIRED/);
  await complete(3);
  assert.equal((await status(3)).sent_basis.alpha.supplyAmount,700);
  await db.exec(`
    update monthly_client_document_sets set payload='{"companies":[{"id":"alpha","enabled":false}]}',revision=4;
    insert into erp_sales_transactions values('00000000-0000-0000-0000-000000000001','taejang','confirmed',700,70,770);
    insert into erp_sales_receipts select gen_random_uuid(),id,500,current_date,'test',null,now() from erp_sales_transactions;
    insert into erp_sales_adjustments select 1,id,'return_goods','{"credit_amount":110}' from erp_sales_transactions;
    insert into erp_sales_adjustments select 2,id,'service_change','{}' from erp_sales_transactions;
    insert into erp_sales_adjustment_events values(1,'approve',null,null),(2,'approve',null,30);
  `);
  assert.deepEqual((await status(4)).sent_basis,{});
  await db.exec("set role authenticated; set test.docs='no'; set test.sales='yes'");
  await assert.rejects(status(4),/FORBIDDEN/);
  await assert.rejects(match(),/FORBIDDEN/);
  const receipt = await sale();
  assert.deepEqual([receipt.supply_amount,receipt.tax_amount,receipt.total_amount,receipt.effective_total,
    receipt.net_received,receipt.balance,receipt.overpaid,receipt.entries.length],[700,70,770,690,500,190,0,1]);

  const a='00000000-0000-0000-0000-00000000000a', b='00000000-0000-0000-0000-00000000000b';
  const confirmed={status:'confirmed',id:'00000000-0000-0000-0000-000000000001'};
  await db.exec(`
    reset role; set test.docs='yes';
    update monthly_client_document_sets set payload='{"companies":[{"id":"alpha","enabled":true},{"id":"beta","enabled":true},{"id":"hidden","enabled":false}]}';
    insert into erp_sales_parties values ('${a}','taejang','alpha',true,'{customer}'), ('${b}','taejang','beta',true,'{customer}');
    insert into erp_sales_contracts values (gen_random_uuid(),'taejang','${a}','active','2026-01-01','2026-12-31');
    update erp_sales_transactions set party_id='${a}',contract_id=(select id from erp_sales_contracts),kind='service',sales_month='2026-12-01',
      party_snapshot='{"document_company_id":"alpha"}';
    insert into erp_sales_transactions(id,organization_key,party_id,kind,status,sales_month) values
      (gen_random_uuid(),'taejang','${a}','service','confirmed','2026-11-01'),
      (gen_random_uuid(),'taejang','${a}','product','confirmed','2026-12-01'),
      (gen_random_uuid(),'other','${a}','service','confirmed','2026-12-01');
    set role authenticated;
  `);
  await assert.rejects(value('monthly_document_sales_status(2026,12,3)'),/REVISION_CONFLICT/);
  assert.deepEqual(await match(),{alpha:confirmed,beta:{status:'no_contract'}});
  const checks=()=>value('monthly_settlement_checks(2026,12,4)');
  const save=(company,state,id,amount=null,version='0',balance=190)=>value(
    `monthly_settlement_save(2026,12,4,'${company}',${amount===null?4:5},'${state}',${id?"'"+id+"'":'null'},
       '2025-12-10',${amount},'${version}',${balance},gen_random_uuid())`);
  await assert.rejects(save('alpha','confirmed',confirmed.id),/ERP_FORBIDDEN/);
  await db.exec("set test.write='yes'");
  await assert.rejects(save('hidden','no_party',null),/REVISION_CONFLICT/);
  await assert.rejects(save('beta','confirmed',confirmed.id),/REVISION_CONFLICT/);
  await save('alpha','confirmed',confirmed.id);
  await assert.rejects(save('alpha','confirmed',confirmed.id),/ERP_REVISION_CONFLICT/);
  await assert.rejects(save('alpha','confirmed',confirmed.id,191),/REVISION_CONFLICT/);
  await save('alpha','confirmed',confirmed.id,90);
  await assert.rejects(save('alpha','confirmed',confirmed.id,90),/REVISION_CONFLICT/);
  assert.equal((await sale()).balance,100);
  assert.deepEqual(await checks(),{});
  await db.exec(`reset role; update erp_sales_contracts set party_id='${b}'`);
  assert.deepEqual(await match(),{alpha:confirmed,beta:{status:'no_sale'}});
  await db.exec(`update erp_sales_parties set document_company_id=null where id='${b}';
    update erp_sales_parties set document_company_id='beta' where id='${a}'`);
  assert.deepEqual(await match(),{alpha:{status:'no_party'},beta:{status:'link_changed'}});
  await db.exec(`update erp_sales_transactions set request_key=(select md5('erp-document-billing:'||id||':alpha')::uuid from monthly_client_document_sets),
      party_snapshot='{}' where id='${confirmed.id}';
    update erp_sales_parties set document_company_id='alpha' where id='${b}'`);
  assert.deepEqual(await match(),{alpha:{status:'link_changed'},beta:{status:'link_changed'}});
  await db.exec(`update erp_sales_parties set document_company_id=null where id='${b}';
    update erp_sales_parties set document_company_id='alpha' where id='${a}';
    insert into erp_sales_transactions(id,organization_key,party_id,kind,status,sales_month)
      values (gen_random_uuid(),'taejang','${a}','service','draft','2026-12-01')`);
  assert.deepEqual(await match(),{alpha:{status:'ambiguous_sale'},beta:{status:'no_party'}});
  await assert.rejects(save('alpha','ambiguous_sale',null),/INVALID_SETTLEMENT/);
  await save('beta','no_party',null);
  await save('beta','no_party',null,120);
  await assert.rejects(save('beta','no_party',null,120),/REVISION_CONFLICT/);
  assert.equal((await checks())['beta:5'].amount,120);
  assert.equal((await checks())['beta:4'].date,'2025-12-10');
  assert.equal((await sale()).balance,100);
  await db.exec("delete from erp_sales_transactions where status='draft'; update erp_sales_transactions set status='draft'");
  assert.deepEqual((await match()).alpha,{status:'draft'});
  await assert.rejects(sale(),/ERP_RECEIPT_CONFIRMED_REQUIRED/);
  await db.exec('set role anon');
  await assert.rejects(sale(),{code:'42501'});
  await assert.rejects(status(4),{code:'42501'});
  await assert.rejects(match(),{code:'42501'});
  await assert.rejects(checks(),{code:'42501'});
  await assert.rejects(save('beta','no_party',null),{code:'42501'});
});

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
  await db.exec(migration('20261228063800_equity_exclude_play_review'));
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
