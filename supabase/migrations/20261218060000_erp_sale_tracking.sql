begin;

-- Administrative follow-up only. Never mutate the locked sale, invoices, receipts or period locks.
create index if not exists erp_sale_tracking_latest on public.erp_sales_history(entity_id,id desc)
 where entity_kind='sale_tracking';

create function public.erp_sales_tracking(p_ids jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb:='{}'; r record; payment jsonb; metadata jsonb;
begin
 perform private.erp_sales_guard('read');
 if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids)>200 then
   raise exception 'ERP_INVALID_INPUT';
 end if;
 for r in
  select t.id,h.id as revision,h.after_data
  from public.erp_sales_transactions t
  join lateral (select id,after_data from public.erp_sales_history where entity_id=t.id
   and entity_kind='sale_tracking' and organization_key='taejang' order by id desc limit 1) h on true
  where t.organization_key='taejang' and t.id in (select value::uuid from jsonb_array_elements_text(p_ids))
 loop
  metadata:=r.after_data||jsonb_build_object('revision',r.revision::text);
  if metadata->>'closed_on' is not null then
   payment:=public.erp_sales_get_receipts(r.id);
   if (payment->>'balance')::numeric is distinct from 0 or coalesce((payment->>'overpaid')::numeric,0)<>0
    or (metadata->>'receipt_count')::int is distinct from jsonb_array_length(payment->'entries') then
    metadata:=(metadata-'closed_on')||'{"reopened":true}'::jsonb;
   end if;
  end if;
  result:=result||jsonb_build_object(r.id::text,metadata);
 end loop;
 return result;
end $$;

create function public.erp_sales_track(p_sale_id uuid,p_revision text,p_action text,p_invoice_on date default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior jsonb; next_state jsonb; payment jsonb; today date:=(now() at time zone 'Asia/Seoul')::date;
begin
 perform private.erp_sales_guard('write');
 perform private.erp_sales_guard('read');
 perform 1 from public.erp_sales_transactions where id=p_sale_id and status='confirmed'
  and organization_key='taejang' for update;
 if not found then raise exception 'ERP_NOT_CONFIRMED'; end if;
 prior:=coalesce(public.erp_sales_tracking(jsonb_build_array(p_sale_id))->(p_sale_id::text),'{}');
 if coalesce(prior->>'revision','0') is distinct from p_revision then raise exception 'ERP_REVISION_CONFLICT'; end if;
 next_state:=prior-'revision'-'reopened';
 if p_action='reopen' then
  perform private.erp_sales_guard('confirm');
  if prior->>'closed_on' is null then raise exception 'ERP_NOT_CLOSED'; end if;
  next_state:=next_state-'closed_on'-'receipt_count';
 elsif prior->>'closed_on' is not null then raise exception 'ERP_ALREADY_CLOSED';
 elsif p_action='invoice' then
  if p_invoice_on is null or not isfinite(p_invoice_on) or p_invoice_on>today or p_invoice_on<date '2000-01-01'
    then raise exception 'ERP_INVALID_INVOICE_DATE'; end if;
  next_state:=jsonb_build_object('invoice_on',p_invoice_on);
 elsif p_action='not_applicable' then
  next_state:='{"not_applicable":true}';
 elsif p_action='close' then
  perform private.erp_sales_guard('confirm');
  if prior->>'invoice_on' is null and not (prior ? 'not_applicable') then raise exception 'ERP_INVOICE_REQUIRED'; end if;
  payment:=public.erp_sales_get_receipts(p_sale_id);
  if (payment->>'balance')::numeric is distinct from 0 or coalesce((payment->>'overpaid')::numeric,0)<>0
    then raise exception 'ERP_BALANCE_REMAINS'; end if;
  next_state:=next_state||jsonb_build_object('closed_on',today,'receipt_count',jsonb_array_length(payment->'entries'));
 else raise exception 'ERP_INVALID_INPUT'; end if;
 perform private.erp_sales_history('sale_tracking',p_sale_id,p_action,prior,next_state);
 return next_state;
end $$;
revoke all on function public.erp_sales_tracking(jsonb),public.erp_sales_track(uuid,text,text,date) from public,anon,authenticated;
grant execute on function public.erp_sales_tracking(jsonb),public.erp_sales_track(uuid,text,text,date) to authenticated;
commit;
