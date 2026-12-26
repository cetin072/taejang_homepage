begin;

-- These are the confirmed terms when staff marked the first dispatch complete.
-- The stored PDF and the actual e-mail are not parsed. Older receipts stay null.
alter table private.monthly_dispatch_receipts add column confirmed_basis jsonb;

create function private.capture_monthly_dispatch_basis()
returns trigger language plpgsql set search_path='' as $$
begin
  select jsonb_build_object(
    'appliedHeadcount',c->'appliedHeadcount','unitPrice',c->'unitPrice',
    'supplyAmount',c->'supplyAmount','vatAmount',c->'vatAmount','totalAmount',c->'totalAmount'
  ) into new.confirmed_basis
  from public.monthly_client_document_sets s
  cross join lateral jsonb_array_elements(s.calculation_snapshot) c
  where s.id=new.set_id and s.revision=new.revision and s.status='confirmed'
    and c->>'companyId'=new.company_id;
  return new;
end $$;
revoke all on function private.capture_monthly_dispatch_basis() from public,anon,authenticated;

create trigger capture_monthly_dispatch_basis before insert on private.monthly_dispatch_receipts
  for each row when (new.step=1) execute function private.capture_monthly_dispatch_basis();

-- Keep completion markers scoped to the current revision. A prior first dispatch
-- is evidence for comparison only and must not unlock later steps.
create or replace function private.monthly_dispatch_status(p_year integer,p_month integer,p_expected_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  return (select jsonb_build_object(
    'receipts',coalesce((select jsonb_agg(jsonb_build_object(
      'company',d.company_id,'step',d.step,'digest',d.digest,'sent',d.sent_at
    ) order by d.company_id,d.step) from private.monthly_dispatch_receipts d
      where d.set_id=s.id and d.revision=s.revision),'[]'::jsonb),
    'sent_basis',coalesce((select jsonb_object_agg(latest.company_id,
      jsonb_build_object('revision',latest.revision,'sent',latest.sent_at)
        || coalesce(latest.confirmed_basis,'{}'::jsonb))
      from (
        select distinct on (d.company_id) d.company_id,d.revision,d.sent_at,d.confirmed_basis
        from private.monthly_dispatch_receipts d
        where d.set_id=s.id and d.revision<=s.revision and d.step=1
          and s.payload->'companies' @> jsonb_build_array(jsonb_build_object('id',d.company_id,'enabled',true))
        order by d.company_id,d.revision desc
      ) latest),'{}'::jsonb)
  ) from public.monthly_client_document_sets s
    where s.year=p_year and s.month=p_month and s.status='confirmed' and s.revision=p_expected_revision);
end $$;

-- The original VAT breakdown belongs to the sales reader. Adjustments and
-- refunds still use the existing customer position, not the original total.
create or replace function public.erp_sales_get_receipts(p_sale_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_sale record;
  v_position record;
  v_entries jsonb;
begin
  perform private.erp_sales_guard('read');
  select supply_amount,tax_amount,total_amount into v_sale from public.erp_sales_transactions
    where id = p_sale_id and organization_key = 'taejang' and status = 'confirmed';
  if not found then
    raise exception using errcode = '22023', message = 'ERP_RECEIPT_CONFIRMED_REQUIRED';
  end if;

  select * into strict v_position from private.erp_sales_customer_position(p_sale_id);
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'amount', r.amount, 'recorded_on', r.recorded_on,
      'note', r.note, 'reverses_id', r.reverses_id
    ) order by r.created_at, r.id), '[]'::jsonb)
    into v_entries
    from public.erp_sales_receipts r where r.sale_id = p_sale_id;

  return to_jsonb(v_sale) || jsonb_build_object(
    'received', v_position.gross_received, 'balance', v_position.balance, 'entries', v_entries,
    'effective_total', v_position.effective_total, 'refunded', v_position.refunded,
    'net_received', v_position.net_received,
    'overpaid', greatest(v_position.net_received - v_position.effective_total, 0),
    'due_on', (select due_on from public.erp_sales_receipt_schedule where sale_id = p_sale_id)
  );
end;
$$;

commit;
