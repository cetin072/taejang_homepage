-- Effective-dated compensation. A period-specific meal replaces the regular amount.
alter table public.payroll_employment_terms add column monthly_meal integer
  check (monthly_meal is null or (pay_type='monthly' and monthly_meal>=0));

do $install$
declare
 inputs text:=pg_get_functiondef('private.month_end_inputs(jsonb,date)'::regprocedure);
 attendance text:=pg_get_functiondef('public.private_month_end_attendance(date,date)'::regprocedure);
begin
 inputs:=replace(inputs,'monthly_salary,daily_scheduled_hours from public.payroll_employment_terms',
   'monthly_salary,monthly_meal,daily_scheduled_hours from public.payroll_employment_terms');
 inputs:=replace(inputs,'''meal'',adj.meal,','''meal'',coalesce(adj.meal,t.monthly_meal),');
 -- Only approved work dates for this payroll month, including its preceding week
 -- fragment. Do not reopen confirmed days or rely on the current employment flag.
 attendance:=replace(attendance,'where c.confirmation_revision_id is not null or',
 $p$where c.confirmation_revision_id is not null or
     (s.day<=p_cutoff and exists(select from private.month_end_adjustments approved
      where approved.employee_uuid=r.id and approved.period=p_month and s.day=any(approved.worked_dates))) or$p$);
 attendance:=replace(attendance,'a.period=date_trunc(''month'',day)::date','a.period=p_month');
 attendance:=replace(attendance,'when label in (''연차'',''유급휴일'',''정상 근무 보정'')',
 $p$when label='정상 근무 보정' then coalesce(nullif((schedule->>'scheduled_minutes')::numeric,0),
        (select t.daily_scheduled_hours*60 from public.payroll_employment_terms t
         where t.employee_uuid=decisions.id and t.pay_type='hourly' and t.effective_from<=decisions.day
           and coalesce(t.effective_to,'infinity')>=decisions.day))
      when label in ('연차','유급휴일')$p$);
 if inputs not like '%t.monthly_meal%monthly_salary,monthly_meal,%' or
    attendance not like '%approved.period=p_month%a.period=p_month%t.employee_uuid=decisions.id%' then
   raise exception 'Unexpected month end function version';
 end if;
 execute inputs;
 execute attendance;
end $install$;
