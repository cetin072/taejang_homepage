begin;

-- Both request and approval RPCs already lock the confirmed sale FOR UPDATE.
-- Keep the original validator (and its ACL) for every non-refund field.
alter function private.erp_sales_check_adjustment(uuid,text,jsonb)
  rename to erp_sales_check_base_adjustment;

create function private.erp_sales_check_adjustment(p_sale_id uuid,p_kind text,p_detail jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_plan numeric := coalesce((p_detail->>'refund_plan')::numeric,0);
  v_target numeric := (p_detail->>'amount')::numeric;
  v_before jsonb;
  v_position record;
  v_pending numeric;
begin
  if p_kind <> 'service_change' or v_plan = 0 then
    return private.erp_sales_check_base_adjustment(p_sale_id,p_kind,p_detail);
  end if;
  v_before := private.erp_sales_check_base_adjustment(p_sale_id,p_kind,p_detail-'refund_plan');
  if jsonb_typeof(p_detail->'refund_plan') <> 'number'
     or not (v_plan between 1 and 2000000000000) or v_plan <> trunc(v_plan) then
    raise exception using errcode='22023',message='ERP_ADJUSTMENT_INVALID_INPUT';
  end if;

  select * into strict v_position from private.erp_sales_customer_position(p_sale_id);
  -- Net receipts already exclude actual refunds. Reserve only outstanding plans.
  select coalesce(sum(greatest((a.detail->>'refund_plan')::numeric-r.paid,0)),0)
    into v_pending
  from public.erp_sales_adjustments a
  join public.erp_sales_adjustment_events d on d.adjustment_id=a.id and d.action='approve'
  cross join lateral (
    select coalesce(sum(e.amount),0) as paid from public.erp_sales_adjustment_events e
    where e.adjustment_id=a.id and e.action='refund'
  ) r
  where a.sale_id=p_sale_id and a.kind='service_change' and d.sales_delta<0;

  if v_plan > v_position.effective_total-v_target
     or v_plan+v_pending > v_position.net_received-v_target then
    raise exception using errcode='22023',message='ERP_ADJUSTMENT_REFUND_LIMIT';
  end if;
  return v_before;
end;
$$;
revoke all on function private.erp_sales_check_adjustment(uuid,text,jsonb) from public,anon,authenticated;

-- The event RPC checks permission, request identity, dates, approval and plan
-- balance under the same sale lock as receipts. The period trigger still applies.
-- Never let a record-only approval authorize cash out. Recheck live excess
-- because receipts may have been reversed or the sale increased since approval.
create function private.erp_sales_guard_service_refund()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_adjustment public.erp_sales_adjustments;
  v_plan numeric;
  v_delta bigint;
  v_position record;
begin
  select * into strict v_adjustment from public.erp_sales_adjustments where id=new.adjustment_id;
  if v_adjustment.kind <> 'service_change' then return new; end if;
  v_plan := coalesce((v_adjustment.detail->>'refund_plan')::numeric,0);
  if new.action='approve' then
    if v_plan>0 and (new.sales_delta is null or -new.sales_delta<v_plan) then
      raise exception using errcode='22023',message='ERP_ADJUSTMENT_APPROVAL_REQUIRED';
    end if;
  else
    select sales_delta into v_delta from public.erp_sales_adjustment_events
      where adjustment_id=new.adjustment_id and action='approve';
    select * into strict v_position from private.erp_sales_customer_position(v_adjustment.sale_id);
    if v_delta is null or v_plan<=0 or v_plan > -v_delta
       or new.amount > v_position.net_received-v_position.effective_total then
      raise exception using errcode='22023',message='ERP_ADJUSTMENT_REFUND_LIMIT';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.erp_sales_guard_service_refund() from public,anon,authenticated;
create trigger erp_sales_guard_service_refund before insert on public.erp_sales_adjustment_events
  for each row when (new.action in ('approve','refund'))
  execute function private.erp_sales_guard_service_refund();

create or replace function public.erp_sales_list_pending_followups(p_kind text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform private.erp_sales_guard('read');
  if p_kind is not null and p_kind not in
    ('cancel_order','return_goods','service_change','sales_change','commission_change') then
    raise exception using errcode='22023',message='ERP_ADJUSTMENT_INVALID_INPUT';
  end if;
  with approved as (
    select a.id,a.sale_id,a.kind,a.reason,decision.recorded_on as approved_on,
      decision.created_at as approved_at,s.party_snapshot->>'name' as party_name,
      a.kind='return_goods' and not events.recalled as recall_pending,
      greatest(coalesce((a.detail->>'refund_plan')::numeric,0)-events.refunded,0) as refund_remaining
    from public.erp_sales_adjustments a
    join public.erp_sales_transactions s on s.id=a.sale_id
    join public.erp_sales_adjustment_events decision on decision.adjustment_id=a.id and decision.action='approve'
    cross join lateral (
      select coalesce(bool_or(e.action='recall'),false) as recalled,
        coalesce(sum(e.amount) filter(where e.action='refund'),0) as refunded
      from public.erp_sales_adjustment_events e where e.adjustment_id=a.id
    ) events
    where s.organization_key='taejang' and s.status='confirmed'
      and (a.kind in ('cancel_order','return_goods') or (a.kind='service_change' and decision.sales_delta<0))
      and (p_kind is null or a.kind=p_kind)
  ), pending as (
    select * from approved where recall_pending or refund_remaining>0
  )
  select jsonb_build_object('total',count(*),'limit',200,
    'total_refund_remaining',coalesce(sum(refund_remaining),0)::text,
    'items',(select coalesce(jsonb_agg(to_jsonb(x) order by x.approved_on,x.approved_at,x.id),'[]'::jsonb)
      from (select * from pending order by approved_on,approved_at,id limit 200) x)
  ) into v_result from pending;
  return v_result;
end;
$$;

commit;
