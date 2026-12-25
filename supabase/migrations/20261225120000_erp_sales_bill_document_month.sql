-- Bill the confirmed document amounts against an existing customer and service agreement.
begin;

create function public.erp_sales_bill_document_month(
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
  v_sale_date date;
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
    -- The ordinary month generator locks the contract before the period.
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
    -- A document/company charge keeps its identity when the ERP customer link changes.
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
        if not found then
          v_status := 'no_contract';
        elsif v_contract.eligible>1 then
          v_status := 'ambiguous_contract';
        else
          v_status := 'ready';
          v_sale_date := least(v_month_end,v_contract.ends_on);
          select a.agent_id into v_agent_id from public.erp_sales_assignments a
          where a.party_id=v_party.id and a.relationship='management' and a.starts_on<=v_sale_date
            and (a.ends_on is null or a.ends_on>v_sale_date)
          order by a.starts_on desc limit 1;
          v_candidate := jsonb_build_object('company_id',v_company_id,'party_id',v_party.id,
            'party_revision',v_party.revision,'contract_id',v_contract.id,'contract_revision',v_contract.revision,
            'item_id',v_contract.item_id,'item_revision',v_contract.item_revision,
            'agent_id',v_agent_id,'order_date',greatest(v_month,v_contract.starts_on),'sales_date',v_sale_date,
            'quantity',(v_calc->>'appliedHeadcount')::numeric,'unit_price',(v_calc->>'unitPrice')::numeric,
            'supply',v_row->'supply','vat',v_row->'vat','total',v_row->'total');
          v_candidates := v_candidates || jsonb_build_array(v_candidate);
          v_row := v_row || jsonb_build_object('candidate',v_candidate,'sales_date',v_sale_date,'party_name',v_party.name,
            'business_number',v_party.business_number,'contract_title',v_contract.title);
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
      v_request_key := md5('erp-document-billing:'||doc.id||':'||(v_candidate->>'company_id'))::uuid;
      v_sale := public.erp_sales_save(jsonb_build_object('request_key',v_request_key,
        'kind','service','party_id',v_candidate->'party_id','contract_id',v_candidate->'contract_id',
        'sales_month',v_month,'agent_id',v_candidate->'agent_id',
        'order_date',v_candidate->'order_date','sales_date',v_candidate->'sales_date',
        'commission',jsonb_build_object('kind','none','value',0,'settlement_rule','after_full_payment'),
        'lines',jsonb_build_array(jsonb_build_object('item_id',v_candidate->'item_id',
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

-- Monthly aggregate invoices are due the next business day if the 10th is a holiday.
create function public.erp_sales_invoice_deadline(p_month date)
returns date language plpgsql stable security definer set search_path='' as $$
declare v_deadline date;
begin
  perform private.erp_sales_guard('read');
  if public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1 then
    raise exception using errcode='22023',message='ERP_INVALID_MONTH';
  end if;
  v_deadline := (p_month + interval '1 month')::date+9;
  while extract(isodow from v_deadline) in (6,7) or exists(
    select 1 from public.payroll_holidays h where h.holiday_date=v_deadline and h.source_kind='approved_calendar'
  ) loop
    v_deadline := v_deadline+1;
  end loop;
  return v_deadline;
end $$;

revoke all on function public.erp_sales_bill_document_month(integer,integer,integer,boolean,jsonb),
  public.erp_sales_invoice_deadline(date) from public,anon,authenticated;
grant execute on function public.erp_sales_bill_document_month(integer,integer,integer,boolean,jsonb),
  public.erp_sales_invoice_deadline(date) to authenticated;

commit;
