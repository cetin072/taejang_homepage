-- Advisory comparison of ERP records only. No carry-forward or writes.
begin;

create function public.payroll_annual_reference_review(p_year integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  first_day date;
  base_allowed boolean;
  base_amount jsonb;
  -- Reference values used by the 2027 rollover, not an extrapolation to later years.
  minimum_wage integer := case p_year when 2026 then 10320 when 2027 then 10700 end;
begin
  if auth.uid() is null or public.private_payroll_operator_allowed() is not true
    or public.private_menu_denied('payroll.manage') is not false
    or exists(select from public.role_simulation_modes where profile_id=auth.uid() and expires_at>now()) then
    raise exception using errcode='42501', message='PAYROLL_ANNUAL_REFERENCE_FORBIDDEN';
  end if;
  if p_year is null or p_year not between 2020 and 2100 then
    raise exception using errcode='22023', message='PAYROLL_ANNUAL_REFERENCE_INVALID_YEAR';
  end if;
  first_day := make_date(p_year,1,1);
  base_allowed := private.erp_parent_documents_allowed() is true;
  if base_allowed then
    select base_amount_by_year->(p_year::text) into base_amount
    from public.monthly_client_document_settings where singleton;
  end if;

  return (
    -- Weekends are already non-working by default. A company day off can
    -- legitimately differ from a paid holiday; return differences for review.
    with calendar as (
      select day, reason, holiday_name
      from (
        select work_date as day, reason from public.attendance_calendar_overrides where not is_workday
      ) a full join (
        select holiday_date as day, holiday_name from public.payroll_holidays where paid
      ) h using (day)
      where day>=first_day and day<make_date(p_year+1,1,1) and extract(isodow from day)<=5
    ), terms as (
      select distinct on (e.id) t.pay_type,t.hourly_rate
      from public.employees e
      join public.people p on p.id=e.person_id
      join public.payroll_employment_terms t on t.employee_uuid=e.id
      where e.archived_at is null and e.employment_status='active'
        and p.full_name !~* '^\s*\[(PLAY-REVIEW|STAGING-QA|TEST)\]'
        and e.hired_on<=first_day and (e.departed_on is null or e.departed_on>=first_day)
        and t.effective_from<=first_day and (t.effective_to is null or t.effective_to>=first_day)
      order by e.id,t.effective_from desc
    ), codes(code,method) as (
      values ('national_pension','standard_monthly_income_rate'),
             ('health_insurance','monthly_remuneration_rate'),
             ('long_term_care','health_contribution_ratio'),
             ('employment_insurance','taxable_remuneration_rate')
    ), monthly as (
      -- Do not silently pick a winner for overlapping rules.
      select code,m,case when count(r.rate_code)=1 then max(
        case when r.calculation_method=method then
          case when code='long_term_care' and r.ratio_denominator>0
            then r.ratio_numerator/r.ratio_denominator
            when code<>'long_term_care' then r.employee_rate end
        end) end as rate
      from codes cross join generate_series(1,12) m
      left join public.payroll_statutory_rate_rules r on r.rate_code=code
        and make_date(p_year,m,1) between r.effective_from and coalesce(r.effective_to,'infinity'::date)
      group by code,m
    ), rates as (
      select code,jsonb_agg(case when rate>0 and rate<=1 then rate end order by m) as months
      from monthly group by code
    )
    select jsonb_build_object(
      'year',p_year,
      'attendanceCount',(select count(reason) from calendar),
      'paidCount',(select count(holiday_name) from calendar),
      'calendarDiffs',coalesce((select jsonb_agg(jsonb_build_object(
        'date',day,'attendance',reason,'payroll',holiday_name) order by day)
        from calendar where reason is null or holiday_name is null),'[]'),
      'baseAllowed',base_allowed,
      'baseAmount',case when base_amount::text ~ '^[1-9][0-9]{0,9}$'
        and base_amount<='2147483647'::jsonb then base_amount end,
      'minimumWage',minimum_wage,
      'hourlyCount',count(*),
      'belowCount',case when minimum_wage is not null then count(*) filter (where hourly_rate<minimum_wage) end,
      'rates',(select jsonb_agg(rates order by code) from rates)
    ) from terms where pay_type='hourly'
  );
end $$;

revoke all on function public.payroll_annual_reference_review(integer) from public,anon,authenticated,service_role;
grant execute on function public.payroll_annual_reference_review(integer) to authenticated;
commit;
