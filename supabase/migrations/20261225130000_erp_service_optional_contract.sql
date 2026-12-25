-- Allow service sales without a pre-registered contract while keeping one sale per customer/month.
begin;

do $$
declare v_con text;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.erp_sales_transactions'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind = ''service''%'
      and pg_get_constraintdef(oid) ilike '%contract_id is not null%'
  loop
    execute format('alter table public.erp_sales_transactions drop constraint %I', v_con);
  end loop;
end $$;

alter table public.erp_sales_transactions
  add constraint erp_sales_transactions_kind_shape_check check (
    (kind = 'service' and sales_month is not null and sales_month = date_trunc('month', sales_month)::date
     and supplier_id is null and shipping_method is null)
    or
    (kind = 'product' and contract_id is null and sales_month is null and supplier_id is not null
     and order_channel is not null and shipping_method in ('supplier_direct','taejang_stock') and shipping_status is not null)
  );

create unique index if not exists erp_sales_service_party_month_no_contract
  on public.erp_sales_transactions(organization_key, party_id, sales_month)
  where kind = 'service' and contract_id is null;

create or replace function private.erp_sales_save_legacy(p_data jsonb,p_id uuid default null,p_revision integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid:=coalesce(p_id,gen_random_uuid());v_before jsonb;v_sale public.erp_sales_transactions;v_party public.erp_sales_parties;v_supplier public.erp_sales_parties;v_agent public.erp_sales_agents;v_contract public.erp_sales_contracts;
 v_line jsonb;v_item public.erp_sales_items;v_item_snapshot jsonb;v_price_input jsonb;v_priced jsonb;v_i integer:=0;v_commission jsonb:=p_data->'commission';v_quantity numeric;v_price numeric;v_tax numeric;v_class text;v_supply numeric;v_kind text:=p_data->>'kind';v_date date;
begin
 perform private.erp_sales_guard('write');
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>64000 or jsonb_typeof(p_data->'lines') is distinct from 'array' or jsonb_array_length(p_data->'lines') not between 1 and 50 then raise exception 'ERP_INVALID_SALE'; end if;
 if p_id is null and nullif(p_data->>'request_key','') is not null then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_data->>'request_key',5071));
  select * into v_sale from public.erp_sales_transactions where request_key=(p_data->>'request_key')::uuid and organization_key='taejang';
  if found then
   if v_sale.request_fingerprint<>md5(p_data::text) then raise exception 'ERP_REQUEST_REUSE'; end if;
   return public.erp_sales_get(v_sale.id)||jsonb_build_object('alreadySaved',true);
  end if;
 end if;
 v_date:=(p_data->>'sales_date')::date;
 if p_id is not null then
  select * into v_sale from public.erp_sales_transactions where id=p_id and organization_key='taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if v_sale.status<>'draft' then raise exception using errcode='55000',message='ERP_SALE_CONFIRMED'; end if;
  if p_revision is null or v_sale.revision<>p_revision then raise exception using errcode='40001',message='ERP_REVISION_CONFLICT'; end if;
  v_before:=public.erp_sales_get(p_id)-'history';
 elsif p_revision is distinct from 0 then raise exception 'ERP_REVISION_CONFLICT'; end if;
 select * into v_party from public.erp_sales_parties where id=(p_data->>'party_id')::uuid and organization_key='taejang' and active and 'customer'=any(relationships);
 if not found then raise exception 'ERP_CUSTOMER_REQUIRED'; end if;
 if v_kind='product' then
  select * into v_supplier from public.erp_sales_parties where id=(p_data->>'supplier_id')::uuid and organization_key='taejang' and active and 'supplier'=any(relationships);
  if not found then raise exception 'ERP_SUPPLIER_REQUIRED'; end if;
 elsif v_kind='service' then
  if nullif(p_data->>'contract_id','') is not null then
   select * into v_contract from public.erp_sales_contracts where id=(p_data->>'contract_id')::uuid and organization_key='taejang' and party_id=v_party.id;
   if not found or v_date not between v_contract.starts_on and v_contract.ends_on or date_trunc('month',v_date)::date is distinct from (p_data->>'sales_month')::date then raise exception 'ERP_INVALID_CONTRACT_MONTH'; end if;
  elsif nullif(p_data->>'sales_month','') is null or date_trunc('month',v_date)::date is distinct from (p_data->>'sales_month')::date then
   raise exception 'ERP_INVALID_CONTRACT_MONTH';
  end if;
  -- A direct sale and a contract sale must not both charge one customer for the same month.
  if p_id is null and exists(select 1 from public.erp_sales_transactions t where t.organization_key='taejang' and t.kind='service'
     and t.party_id=v_party.id and t.sales_month=(p_data->>'sales_month')::date and (t.contract_id is null or v_contract.id is null)) then
   raise exception 'ERP_MONTH_ALREADY_BILLED';
  end if;
 else raise exception 'ERP_INVALID_KIND'; end if;
 if nullif(p_data->>'agent_id','') is not null then
  select * into v_agent from public.erp_sales_agents where id=(p_data->>'agent_id')::uuid and organization_key='taejang' and active;
  if not found or not exists(select 1 from public.erp_sales_assignments where party_id=v_party.id and agent_id=v_agent.id and starts_on<=v_date and (ends_on is null or v_date<ends_on)) then raise exception 'ERP_AGENT_RELATION_REQUIRED'; end if;
 end if;
 if jsonb_typeof(v_commission) is distinct from 'object' or coalesce(v_commission->>'kind','') not in ('none','fixed','rate')
  or coalesce(v_commission->>'settlement_rule','') not in ('after_full_payment','proportional')
  or jsonb_typeof(v_commission->'value') is distinct from 'number' or (v_commission->>'value')::numeric<0
  or (v_commission->>'kind'='rate' and (v_commission->>'value')::numeric>100)
  or (v_commission->>'kind'='fixed' and ((v_commission->>'value')::numeric>1000000000000 or (v_commission->>'value')::numeric<>trunc((v_commission->>'value')::numeric)))
  or (v_commission->>'kind'='none' and (v_commission->>'value')::numeric<>0)
  or (v_agent.id is null and v_commission->>'kind'<>'none') then raise exception 'ERP_INVALID_COMMISSION'; end if;
 insert into public.erp_sales_transactions(id,request_key,request_fingerprint,kind,party_id,supplier_id,agent_id,contract_id,sales_month,order_date,sales_date,order_channel,shipping_method,shipping_status,party_snapshot,supplier_snapshot,agent_snapshot,contract_snapshot,commission,memo,created_by,updated_by)
 values(v_id,nullif(p_data->>'request_key','')::uuid,md5(p_data::text),v_kind,v_party.id,v_supplier.id,v_agent.id,v_contract.id,nullif(p_data->>'sales_month','')::date,(p_data->>'order_date')::date,v_date,p_data->>'order_channel',case when v_kind='product' then 'supplier_direct' end,case when v_kind='product' then coalesce(p_data->>'shipping_status','preparing') end,to_jsonb(v_party),case when v_supplier.id is not null then to_jsonb(v_supplier) end,case when v_agent.id is not null then to_jsonb(v_agent) end,case when v_contract.id is not null then to_jsonb(v_contract) end,v_commission,coalesce(p_data->>'memo',''),auth.uid(),auth.uid())
 on conflict(id) do update set kind=excluded.kind,party_id=excluded.party_id,supplier_id=excluded.supplier_id,agent_id=excluded.agent_id,contract_id=excluded.contract_id,sales_month=excluded.sales_month,order_date=excluded.order_date,sales_date=excluded.sales_date,order_channel=excluded.order_channel,shipping_method=excluded.shipping_method,shipping_status=excluded.shipping_status,party_snapshot=excluded.party_snapshot,supplier_snapshot=excluded.supplier_snapshot,agent_snapshot=excluded.agent_snapshot,contract_snapshot=excluded.contract_snapshot,commission=excluded.commission,memo=excluded.memo,revision=erp_sales_transactions.revision+1,updated_by=auth.uid(),updated_at=now();
 delete from public.erp_sales_lines where sale_id=v_id;
 for v_line in select value from jsonb_array_elements(p_data->'lines') loop
  select * into v_item from public.erp_sales_items where id=(v_line->>'item_id')::uuid and organization_key='taejang' and active;
  if not found or (v_kind='service' and (v_item.kind<>'service' or (v_contract.id is not null and v_item.id<>v_contract.item_id))) or (v_kind='product' and v_item.kind<>'product') then raise exception 'ERP_INVALID_SALE_ITEM'; end if;
  v_quantity:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price')::numeric;v_tax:=(v_line->>'tax_amount')::numeric;v_class:=v_line->>'tax_class';
  v_item_snapshot:=to_jsonb(v_item);
  v_price_input:=v_line->'price_input';
  if v_kind='product' and v_price_input is not null then
   if jsonb_typeof(v_price_input) is distinct from 'object'
      or jsonb_typeof(v_price_input->'entered_price') is distinct from 'number' then raise exception 'ERP_INVALID_PRICE';end if;
   v_priced:=private.erp_sales_price((v_price_input->>'entered_price')::numeric,v_quantity,v_price_input->>'pricing_basis',v_class);
   v_price:=(v_priced->>'unit_price')::numeric;
   v_tax:=(v_priced->>'tax')::numeric;
   v_item_snapshot:=v_item_snapshot||jsonb_build_object('price_input',jsonb_build_object(
    'entered_price',v_price_input->'entered_price','pricing_basis',v_price_input->'pricing_basis'));
  end if;
  v_supply:=round(v_quantity*v_price,0);v_i:=v_i+1;
  if v_quantity<>round(v_quantity,3) or v_price<>round(v_price,2) or v_tax<>trunc(v_tax) then raise exception 'ERP_INVALID_PRECISION'; end if;
  insert into public.erp_sales_lines(sale_id,line_no,item_id,item_snapshot,quantity,unit_price,tax_class,supply_amount,tax_amount,total_amount) values(v_id,v_i,v_item.id,v_item_snapshot,v_quantity,v_price,v_class,v_supply,v_tax,v_supply+v_tax);
 end loop;
 update public.erp_sales_transactions set supply_amount=(select sum(supply_amount) from public.erp_sales_lines where sale_id=v_id),tax_amount=(select sum(tax_amount) from public.erp_sales_lines where sale_id=v_id),total_amount=(select sum(total_amount) from public.erp_sales_lines where sale_id=v_id) where id=v_id;
 perform private.erp_sales_history('sale',v_id,case when p_id is null then 'create' else 'update' end,v_before,public.erp_sales_get(v_id)-'history');return public.erp_sales_get(v_id);
end $$;

create or replace function public.erp_sales_bill_document_month(
  p_year integer, p_month integer, p_expected_revision integer,
  p_preview boolean default true, p_expected_candidates jsonb default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  doc public.monthly_client_document_sets%rowtype;
  v_month date;
  v_month_end date;
  v_preview boolean := coalesce(p_preview, true);
  v_company_id text;
  v_request_key uuid;
  v_agent_id uuid;
  v_order_date date;
  v_sale_date date;
  v_item_id uuid;
  v_item_revision integer;
  v_contract_id uuid;
  v_contract_revision integer;
  v_contract_title text;
  v_party public.erp_sales_parties%rowtype;
  v_existing public.erp_sales_transactions%rowtype;
  v_contract record;
  v_calc jsonb;
  v_sale jsonb;
  v_row jsonb;
  v_candidate jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_candidates jsonb := '[]'::jsonb;
  v_result jsonb := '[]'::jsonb;
  v_status text;
begin
  perform private.erp_sales_guard('read');
  if not v_preview then
    perform private.erp_sales_guard('write');
    perform private.erp_sales_guard('confirm');
    if jsonb_typeof(p_expected_candidates) is distinct from 'array' then
      raise exception using errcode='55000',message='ERP_BILL_PREVIEW_CHANGED';
    end if;
  end if;
  if public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;
  select * into doc from public.monthly_client_document_sets
  where year=p_year and month=p_month for share;
  if not found or doc.status<>'confirmed' then
    raise exception using errcode='55000',message='MONTH_NOT_CONFIRMED';
  end if;
  if doc.revision is distinct from p_expected_revision then
    raise exception using errcode='40001',message='REVISION_CONFLICT';
  end if;
  v_month := make_date(p_year,p_month,1);
  v_month_end := (v_month + interval '1 month' - interval '1 day')::date;

  if not v_preview then
    -- Lock eligible contracts/parties/items before the period lock, matching ordinary month generation.
    perform p.id
    from public.erp_sales_parties p
    where p.organization_key='taejang' and p.active and 'customer'=any(p.relationships)
      and exists(select 1 from jsonb_array_elements(doc.payload->'companies') company
                 where company->>'id'=p.document_company_id and company->>'enabled'='true')
    order by p.id for share;
    perform c.id
    from public.erp_sales_contracts c
      join public.erp_sales_parties p on p.id=c.party_id
      join public.erp_sales_items i on i.id=c.item_id
    where c.organization_key='taejang' and p.organization_key='taejang' and i.organization_key='taejang'
      and c.status='active' and c.tax_class='taxable' and c.starts_on<=v_month_end and c.ends_on>=v_month
      and p.active and 'customer'=any(p.relationships) and i.active and i.kind='service'
      and exists(select 1 from jsonb_array_elements(doc.payload->'companies') company
                 where company->>'id'=p.document_company_id and company->>'enabled'='true')
    order by c.id for share of c,p,i;
    perform private.erp_sales_lock_period(v_month);
  end if;
  if private.erp_sales_month_is_closed(v_month) then
    raise exception using errcode='55000',message='ERP_PERIOD_CLOSED';
  end if;

  for v_calc in
    select c from jsonb_array_elements(doc.calculation_snapshot) c
    where exists(select 1 from jsonb_array_elements(doc.payload->'companies') p
                 where p->>'id'=c->>'companyId' and p->>'enabled'='true')
    order by c->>'companyId'
  loop
    v_company_id := v_calc->>'companyId';
    v_request_key := md5('erp-document-billing:'||doc.id||':'||v_company_id)::uuid;
    v_row := jsonb_build_object('company_id',v_company_id,'supply',(v_calc->>'supplyAmount')::numeric,
      'vat',(v_calc->>'vatAmount')::numeric,'total',(v_calc->>'totalAmount')::numeric);
    select * into v_party from public.erp_sales_parties
    where organization_key='taejang' and document_company_id=v_company_id
      and active and 'customer'=any(relationships);
    select * into v_existing from public.erp_sales_transactions
    where organization_key='taejang' and request_key=v_request_key;

    if (v_row->>'total')::numeric=0 then
      v_status := 'zero';
    elsif v_existing.id is not null and v_existing.party_id is distinct from v_party.id then
      v_status := 'link_changed';
    elsif v_party.id is null then
      v_status := 'no_party';
    elsif (select count(*) from public.erp_sales_transactions s
           where s.organization_key='taejang' and s.kind='service'
             and s.party_id=v_party.id and s.sales_month=v_month)>1 then
      v_status := 'ambiguous_sale';
    else
      if v_existing.id is null then
        select * into v_existing from public.erp_sales_transactions
        where organization_key='taejang' and kind='service' and party_id=v_party.id and sales_month=v_month;
      end if;
      if v_existing.id is not null then
        v_status := case
          when (v_existing.supply_amount,v_existing.tax_amount,v_existing.total_amount) is distinct from
               ((v_row->>'supply')::numeric,(v_row->>'vat')::numeric,(v_row->>'total')::numeric) then 'mismatch'
          when v_existing.status='draft' then 'draft'
          else 'exists' end;
      else
        select c.id,c.title,c.revision,c.starts_on,c.ends_on,c.item_id,i.revision as item_revision,count(*) over() as eligible
          into v_contract
        from public.erp_sales_contracts c join public.erp_sales_items i on i.id=c.item_id
        where c.organization_key='taejang' and c.party_id=v_party.id and c.status='active'
          and c.tax_class='taxable' and c.starts_on<=v_month_end and c.ends_on>=v_month
          and i.organization_key='taejang' and i.active and i.kind='service'
        order by c.id limit 1;
        if found and v_contract.eligible>1 then
          v_status := 'ambiguous_contract';
        else
          v_status := 'ready';
          if found then
            v_contract_id := v_contract.id;
            v_contract_revision := v_contract.revision;
            v_contract_title := v_contract.title;
            v_order_date := greatest(v_month,v_contract.starts_on);
            v_sale_date := least(v_month_end,v_contract.ends_on);
            v_item_id := v_contract.item_id;
            v_item_revision := v_contract.item_revision;
          else
            v_contract_id := null;
            v_contract_revision := null;
            v_contract_title := null;
            v_order_date := v_month;
            v_sale_date := v_month_end;
            -- Never borrow an unrelated service item's name; a missing row yields null and is created on billing.
            select i.id,i.revision into v_item_id,v_item_revision
            from public.erp_sales_items i
            where i.organization_key='taejang' and i.code='DOC-SERVICE' and i.active and i.kind='service';
          end if;
          select a.agent_id into v_agent_id from public.erp_sales_assignments a
          where a.party_id=v_party.id and a.relationship='management' and a.starts_on<=v_sale_date
            and (a.ends_on is null or a.ends_on>v_sale_date)
          order by a.starts_on desc limit 1;
          v_candidate := jsonb_build_object('company_id',v_company_id,'party_id',v_party.id,
            'party_revision',v_party.revision,'contract_id',v_contract_id,'contract_revision',v_contract_revision,
            'item_id',v_item_id,'item_revision',v_item_revision,
            'agent_id',v_agent_id,'order_date',v_order_date,'sales_date',v_sale_date,
            'quantity',(v_calc->>'appliedHeadcount')::numeric,'unit_price',(v_calc->>'unitPrice')::numeric,
            'supply',v_row->'supply','vat',v_row->'vat','total',v_row->'total');
          v_candidates := v_candidates || jsonb_build_array(v_candidate);
          v_row := v_row || jsonb_build_object('candidate',v_candidate,'sales_date',v_sale_date,'party_name',v_party.name,
            'business_number',v_party.business_number,'contract_title',v_contract_title);
        end if;
      end if;
    end if;
    v_rows := v_rows || jsonb_build_array(v_row || jsonb_build_object('status',v_status));
  end loop;

  if v_preview then return v_rows; end if;
  if p_expected_candidates is distinct from v_candidates then
    raise exception using errcode='55000',message='ERP_BILL_PREVIEW_CHANGED';
  end if;

  for v_row in select value from jsonb_array_elements(v_rows) loop
    if v_row->>'status'='ready' then
      v_candidate := v_row->'candidate';
      v_item_id := nullif(v_candidate->>'item_id','')::uuid;
      if v_item_id is null then
        insert into public.erp_sales_items(organization_key,code,name,kind,unit,tax_class,inventory_managed,active,created_by,updated_by)
        values('taejang','DOC-SERVICE','월간 용역','service','월','taxable',false,true,auth.uid(),auth.uid())
        on conflict (organization_key,code) do nothing;
        select i.id into strict v_item_id
        from public.erp_sales_items i
        where i.organization_key='taejang' and i.code='DOC-SERVICE' and i.active and i.kind='service';
      end if;
      v_request_key := md5('erp-document-billing:'||doc.id||':'||(v_candidate->>'company_id'))::uuid;
      v_sale := public.erp_sales_save(jsonb_build_object('request_key',v_request_key,
        'kind','service','party_id',v_candidate->'party_id','contract_id',v_candidate->'contract_id',
        'sales_month',v_month,'agent_id',v_candidate->'agent_id',
        'order_date',v_candidate->'order_date','sales_date',v_candidate->'sales_date',
        'commission',jsonb_build_object('kind','none','value',0,'settlement_rule','after_full_payment'),
        'lines',jsonb_build_array(jsonb_build_object('item_id',v_item_id,
          'quantity',v_candidate->'quantity','unit_price',v_candidate->'unit_price',
          'tax_class','taxable','tax_amount',v_candidate->'vat'))));
      if (v_sale->'supply_amount',v_sale->'tax_amount',v_sale->'total_amount') is distinct from
         (v_candidate->'supply',v_candidate->'vat',v_candidate->'total') then
        raise exception 'ERP_BILL_AMOUNT_MISMATCH';
      end if;
      perform public.erp_sales_confirm((v_sale->>'id')::uuid,(v_sale->>'revision')::integer);
      v_row := jsonb_set(v_row-'candidate','{status}','"created"');
    end if;
    v_result := v_result || jsonb_build_array(v_row);
  end loop;
  return v_result;
end $$;

create or replace function public.erp_sales_service_month(p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.erp_sales_guard('read');
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception using errcode = '22023', message = 'ERP_INVALID_MONTH';
  end if;

  return coalesce((
    select jsonb_object_agg(
      case when t.contract_id is not null then t.contract_id::text else 'party:' || t.party_id::text end,
      jsonb_build_object('id', t.id, 'status', t.status)
    )
    from public.erp_sales_transactions t
    where t.organization_key = 'taejang' and t.kind = 'service' and t.sales_month = p_month
  ), '{}'::jsonb);
end;
$$;

revoke all on function public.erp_sales_bill_document_month(integer,integer,integer,boolean,jsonb),
  public.erp_sales_service_month(date) from public,anon,authenticated;
grant execute on function public.erp_sales_bill_document_month(integer,integer,integer,boolean,jsonb),
  public.erp_sales_service_month(date) to authenticated;

commit;
