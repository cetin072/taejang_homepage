-- Management estimate only. Adjustments and card payments have no separate VAT split.
begin;

create function public.payroll_monthly_profit_review(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  next_month date := (p_month + interval '1 month')::date;
  sales numeric;
  sales_count bigint;
  draft_count bigint;
  incentive numeric;
  payroll numeric;
  expenses numeric;
  expense_count bigint;
  receipts jsonb := '[]';
  profit numeric;
begin
  if actor is null or public.private_payroll_operator_allowed() is not true
    or public.private_menu_denied('payroll.manage') is not false
    or public.erp_sales_can('read') is not true
    or exists(select from public.role_simulation_modes where profile_id=actor and expires_at>now()) then
    raise exception using errcode='42501', message='PAYROLL_PROFIT_FORBIDDEN';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1
    or p_month<date '2020-01-01'
    or p_month>date_trunc('month',now() at time zone 'Asia/Seoul')+interval '1 month' then
    raise exception using errcode='22023', message='PAYROLL_PROFIT_INVALID_MONTH';
  end if;

  -- Same adjusted total as the sales list, without its pagination or a second refund deduction.
  select coalesce(sum((select effective_total from private.erp_sales_customer_position(s.id)))
           filter(where s.status='confirmed'),0),
         count(*) filter(where s.status='confirmed'),count(*) filter(where s.status='draft')
    into sales,sales_count,draft_count
    from public.erp_sales_transactions s
    where s.organization_key='taejang' and s.sales_date>=p_month and s.sales_date<next_month;

  select (entry->>'decided')::numeric into incentive from private.payroll_incentive_reviews
    where management_month=p_month order by revision desc limit 1;

  -- A new draft invalidates the older total. Employee slips omit non-staff pay.
  with latest as (
    select confirmed_at,review->'reply' as reply,draft->'rows' as rows
      from public.payroll_month_end_revisions where payroll_month=p_month
      order by revision desc limit 1
  )
  select sum((r->>'gross')::numeric) into payroll
    from latest cross join lateral jsonb_array_elements(reply) r
    where confirmed_at is not null and jsonb_array_length(reply)=jsonb_array_length(rows)
    having bool_and(coalesce(r->>'gross','') ~ '^[0-9]{1,10}$')
       and count(distinct r->>'tax_id')=count(*);

  -- Mirror the director branch of team_desk.run without synchronizing the board or locking seats.
  if exists(select from team_desk.seats where account=actor and seat='director')
    and public.current_profile_is_active() and team_desk.staffed(actor)
    and 'operations_manager'=any(public.private_actual_role_codes())
    and 'operations_manager'=any(public.private_effective_role_codes()) then
    select coalesce(sum(actual),0),count(*),
      coalesce(jsonb_agg(jsonb_build_object('date',paid_on,'amount',actual,'location',receipt)
        order by paid_on,id),'[]')
      into expenses,expense_count,receipts
      from team_desk.purchases
      where stage='closed' and paid_on>=p_month and paid_on<next_month;
  end if;

  if sales_count>0 and draft_count=0 then
    profit := sales+incentive-payroll-expenses;
  end if;
  if greatest(abs(sales),abs(incentive),abs(payroll),abs(expenses),abs(profit))>9007199254740991 then
    raise exception using errcode='22003', message='PAYROLL_PROFIT_AMOUNT_RANGE';
  end if;
  return jsonb_build_object('month',p_month,'sales',sales,'salesCount',sales_count,'draftCount',draft_count,
    'incentive',incentive,'payroll',payroll,'expenses',expenses,'expenseCount',expense_count,
    'receipts',receipts,'profit',profit);
end $$;

revoke all on function public.payroll_monthly_profit_review(date) from public,anon,authenticated,service_role;
grant execute on function public.payroll_monthly_profit_review(date) to authenticated;
commit;
