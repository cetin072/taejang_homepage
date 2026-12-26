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

-- Match sales by the customer recorded on the transaction. The current owner
-- of a service contract may have changed since the company was billed.
create function public.monthly_document_sales_status(p_year integer,p_month integer,p_expected_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  doc public.monthly_client_document_sets;
  period_start date;
begin
  perform private.erp_sales_guard('read');
  if public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  select * into doc from public.monthly_client_document_sets
    where year=p_year and month=p_month and revision=p_expected_revision and status='confirmed';
  if not found then raise exception 'REVISION_CONFLICT' using errcode='40001'; end if;
  period_start:=make_date(p_year,p_month,1);

  return (
    with companies as (
      select c->>'id' as company, c->>'enabled'='true' as enabled,
        md5('erp-document-billing:'||doc.id||':'||(c->>'id'))::uuid as billing_key
      from jsonb_array_elements(doc.payload->'companies') c
    ), matches as (
      select c.company,s.id,
        case
          when billed.id is not null and (billed.party_id is distinct from p.id
            or billed.kind<>'service' or billed.sales_month is distinct from period_start) then 'link_changed'
          when p.id is null then 'no_party'
          when s.matches>1 then 'ambiguous_sale'
          when s.id is not null and (coalesce(s.party_snapshot->>'document_company_id',c.company)<>c.company
            or exists (select from companies other where other.billing_key=s.request_key and other.company<>c.company))
            then 'link_changed'
          when s.id is not null then s.status
          when exists (select from public.erp_sales_contracts k where k.organization_key='taejang'
            and k.party_id=p.id and k.status='active' and k.ends_on>=period_start
            and k.starts_on<period_start+interval '1 month') then 'no_sale'
          else 'no_contract'
        end as state
      from companies c
      left join public.erp_sales_parties p on p.organization_key='taejang' and p.document_company_id=c.company
        and p.active and 'customer'=any(p.relationships)
      left join public.erp_sales_transactions billed on billed.organization_key='taejang' and billed.request_key=c.billing_key
      left join lateral (
        select t.id,t.status,t.party_snapshot,t.request_key,count(*) over() as matches
        from public.erp_sales_transactions t
        where t.organization_key='taejang' and t.party_id=p.id and t.kind='service' and t.sales_month=period_start
        limit 1
      ) s on true
      where c.enabled
    )
    select coalesce(jsonb_object_agg(company,jsonb_strip_nulls(jsonb_build_object(
      'status',state,'id',case when state='confirmed' then id end))), '{}'::jsonb) from matches
  );
end $$;
revoke all on function public.monthly_document_sales_status(integer,integer,integer) from public,anon,authenticated;
grant execute on function public.monthly_document_sales_status(integer,integer,integer) to authenticated;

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
