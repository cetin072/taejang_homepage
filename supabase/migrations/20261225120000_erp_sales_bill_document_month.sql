-- 확정한 월간 용역 서류의 금액으로 회사별 용역 매출을 만들고 확정한다.
-- 금액은 서버의 확정 계산값만 사용한다. 기존 저장·확정 함수를 그대로 거치고,
-- 연동 품목과 연동 계약(첫 청구 월~연말)은 없을 때만 만든다. 시작일을 앞당기면 모회사 신규 판정이 틀어진다. 확정 매출은 고칠 수 없으므로 p_preview 로 먼저 확인한다.
begin;

create function public.erp_sales_bill_document_month(p_year integer,p_month integer,p_expected_revision integer,p_preview boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  doc public.monthly_client_document_sets%rowtype;
  v_start date; v_end date;
  v_item uuid; v_contract uuid; v_party public.erp_sales_parties;
  v_calc jsonb; v_sale jsonb; v_existing public.erp_sales_transactions;
  v_rows jsonb := '[]'::jsonb; v_status text; v_total numeric;
begin
  perform private.erp_sales_guard('read');
  if not coalesce(p_preview,true) then
    perform private.erp_sales_guard('write');
    perform private.erp_sales_guard('confirm');
  end if;
  if not public.private_actor_can('monthly_client_documents.manage') then raise exception using errcode='42501',message='FORBIDDEN'; end if;
  select * into doc from public.monthly_client_document_sets where year=p_year and month=p_month for share;
  if not found or doc.status<>'confirmed' then raise exception using errcode='55000',message='MONTH_NOT_CONFIRMED'; end if;
  if doc.revision is distinct from p_expected_revision then raise exception using errcode='40001',message='REVISION_CONFLICT'; end if;
  v_start := make_date(p_year,p_month,1);
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('erp-bill-documents:'||v_start,0));
  select id into v_item from public.erp_sales_items where organization_key='taejang' and code='LINKED-SERVICE';

  for v_calc in
    select c from jsonb_array_elements(doc.calculation_snapshot) c
    where exists(select 1 from jsonb_array_elements(doc.payload->'companies') p
                 where p->>'id'=c->>'companyId' and p->>'enabled'='true')
  loop
    v_total := (v_calc->>'totalAmount')::numeric;
    v_party := null; v_existing := null; v_contract := null;
    select * into v_party from public.erp_sales_parties
      where organization_key='taejang' and document_company_id=v_calc->>'companyId'
        and active and 'customer'=any(relationships);
    if v_party.id is not null then
      select * into v_existing from public.erp_sales_transactions
        where organization_key='taejang' and kind='service' and party_id=v_party.id and sales_month=v_start
        order by (status='confirmed') desc limit 1;
    end if;

    if v_total=0 then v_status := 'zero';
    elsif v_party.id is null then v_status := 'no_party';
    elsif v_existing.id is not null then
      v_status := case when v_existing.total_amount<>v_total then 'mismatch'
                       when v_existing.status<>'confirmed' then 'draft' else 'exists' end;
    elsif exists(select 1 from public.erp_sales_contracts where party_id=v_party.id and status='active'
                   and starts_on<=v_end and ends_on>=v_start and item_id is distinct from v_item) then
      v_status := 'manual_contract';
    elsif coalesce(p_preview,true) then v_status := 'ready';
    else
      if v_item is null then
        insert into public.erp_sales_items(code,name,kind,unit,tax_class,created_by,updated_by)
          values('LINKED-SERVICE','장애인 연계고용 도급 용역','service','명','taxable',auth.uid(),auth.uid())
          returning id into v_item;
      end if;
      select id into v_contract from public.erp_sales_contracts
        where party_id=v_party.id and item_id=v_item and status='active' and starts_on<=v_start and ends_on>=v_end
        order by starts_on desc limit 1;
      if v_contract is null then
        insert into public.erp_sales_contracts(party_id,item_id,title,starts_on,ends_on,monthly_supply,monthly_tax,tax_class,billing_basis,status,memo,created_by,updated_by)
          values(v_party.id,v_item,'월간 용역 서류 연동 '||p_year,v_start,make_date(p_year,12,31),
            (v_calc->>'supplyAmount')::numeric,(v_calc->>'vatAmount')::numeric,'taxable','확정 월간 용역 서류의 인원 × 단가','active',
            '금액은 월마다 서류에서 가져옵니다. 월 매출은 월간 용역 서류 화면의 청구 만들기를 사용하세요.',auth.uid(),auth.uid())
          returning id into v_contract;
      end if;
      v_sale := public.erp_sales_save(jsonb_build_object('kind','service','party_id',v_party.id,'contract_id',v_contract,
        'sales_month',v_start,'order_date',v_start,'sales_date',v_end,
        'commission',jsonb_build_object('kind','none','value',0,'settlement_rule','after_full_payment'),
        'lines',jsonb_build_array(jsonb_build_object('item_id',v_item,'quantity',(v_calc->>'appliedHeadcount')::numeric,
          'unit_price',(v_calc->>'unitPrice')::numeric,'tax_class','taxable','tax_amount',(v_calc->>'vatAmount')::numeric))));
      if (v_sale->>'total_amount')::numeric<>v_total then raise exception 'ERP_BILL_AMOUNT_MISMATCH'; end if;
      perform public.erp_sales_confirm((v_sale->>'id')::uuid,(v_sale->>'revision')::integer);
      v_status := 'created';
    end if;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('company_id',v_calc->>'companyId','status',v_status,'total',v_total));
  end loop;
  return v_rows;
end $$;

revoke all on function public.erp_sales_bill_document_month(integer,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public.erp_sales_bill_document_month(integer,integer,integer,boolean) to authenticated;

commit;
