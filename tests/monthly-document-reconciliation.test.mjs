import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const adjustments = migration('20261106165111_erp_sales_adjustments_v1');
function fn(name) {
  const start = adjustments.indexOf(name);
  assert.notEqual(start,-1);
  return adjustments.slice(start,adjustments.indexOf('$$;',start)+3);
}

test('first dispatch basis survives reconfirmation, sales stay separately authorized', async t => {
  const db = new PGlite();
  t.after(()=>db.close());
  const value = async expr => (await db.query('select '+expr+' as result')).rows[0].result;
  const status = revision => value('monthly_dispatch_status(2026,12,'+revision+',true)');
  const sale = () => value("erp_sales_get_receipts('00000000-0000-0000-0000-000000000001')");
  const complete = rev => value("monthly_dispatch_complete(2026,12,"+rev+",'alpha',1,repeat('a',64))");
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema private; create schema storage;
    create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000002'::uuid$$;
    create function public.private_actor_can(text) returns boolean language sql as $$
      select $1='monthly_client_documents.manage' and current_setting('test.docs')='yes'$$;
    create function private.erp_sales_guard(text) returns void language plpgsql as $$
      begin if $1<>'read' or current_setting('test.sales')<>'yes' then raise exception 'ERP_FORBIDDEN'; end if; end$$;
    create table storage.objects(bucket_id text,name text,metadata jsonb);
    create table monthly_client_document_sets(id uuid primary key default gen_random_uuid(),year int,month int,
      revision int,status text,payload jsonb,calculation_snapshot jsonb);
    create table erp_sales_transactions(id uuid,organization_key text,status text,supply_amount numeric,tax_amount numeric,total_amount numeric);
    create table erp_sales_receipts(id uuid,sale_id uuid,amount numeric,recorded_on date,note text,reverses_id uuid,created_at timestamptz);
    create table erp_sales_receipt_schedule(sale_id uuid,due_on date);
    create table erp_sales_adjustments(id int,sale_id uuid,kind text,detail jsonb);
    create table erp_sales_adjustment_events(adjustment_id int,action text,amount numeric);
    ${fn('create function private.erp_sales_customer_position(')}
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
  await db.exec('set role authenticated');
  const legacy = await status(1);
  assert.deepEqual(legacy.sent_basis.alpha,{revision:1,sent:legacy.receipts[0].sent});
  await assert.rejects(sale(), /ERP_FORBIDDEN/);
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
    insert into erp_sales_adjustment_events values(1,'approve',null);
  `);
  assert.deepEqual((await status(4)).sent_basis,{});
  await db.exec("set role authenticated; set test.docs='no'; set test.sales='yes'");
  await assert.rejects(status(4),/FORBIDDEN/);
  const receipt = await sale();
  assert.deepEqual([receipt.supply_amount,receipt.tax_amount,receipt.total_amount,receipt.effective_total,
    receipt.net_received,receipt.balance,receipt.overpaid,receipt.entries.length],[700,70,770,660,500,160,0,1]);
  await db.exec("reset role; update erp_sales_transactions set status='draft'");
  await assert.rejects(sale(),/ERP_RECEIPT_CONFIRMED_REQUIRED/);
  await db.exec('set role anon');
  await assert.rejects(sale(),{code:'42501'});
  await assert.rejects(status(4),{code:'42501'});
});
