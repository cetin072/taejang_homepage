-- Some installations do not include payroll workbook demographics. Use the same
-- private, owner-only interface in both schemas. No public view or client grant.
do $install$
begin
  if to_regclass('public.payroll_protected_hr_profiles') is null then
    create view private.equity_staff_gender with (security_invoker=true) as
      select null::uuid as employee_uuid, null::text as gender where false;
  else
    create view private.equity_staff_gender with (security_invoker=true) as
      select distinct on (employee_uuid) employee_uuid, gender::text as gender
      from public.payroll_protected_hr_profiles
      where effective_from <= (now() at time zone 'Asia/Seoul')::date
        and (effective_to is null or effective_to >= (now() at time zone 'Asia/Seoul')::date)
      order by employee_uuid, effective_from desc, updated_at desc;
  end if;
end;
$install$;
revoke all on private.equity_staff_gender from public,anon,authenticated;

-- Current roster estimate only. No employee data or saved plans leave this boundary.
create function public.monthly_client_documents_equity_reserve()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today_kst date := (now() at time zone 'Asia/Seoul')::date;
  result jsonb;
begin
  if auth.uid() is null
    or public.private_actor_can('monthly_client_documents.manage') is not true
    or public.private_actor_can('employee.view_all') is not true
    or public.private_menu_denied('employee.manage') is not false
    or public.private_payroll_operator_allowed() is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  -- Match the simulator's five-day week. Never assume missing hours qualify for double credit.
  with roster as (
    select d.is_disabled, d.degree, t.daily_scheduled_hours as hours, g.gender
    from public.employees e
    left join private.equity_staff_gender g on g.employee_uuid=e.id
    left join private.employee_disability_info d on d.employee_uuid=e.id
    left join lateral (
      select x.daily_scheduled_hours from public.payroll_employment_terms x
      where x.employee_uuid=e.id and x.effective_from<=today_kst
        and (x.effective_to is null or x.effective_to>=today_kst)
      order by x.effective_from desc, x.created_at desc, x.id desc limit 1
    ) t on true
    where e.employment_status='active' and e.archived_at is null
      and e.hired_on<=today_kst and (e.departed_on is null or e.departed_on>=today_kst)
  )
  select jsonb_build_object(
    'asOf',today_kst,
    'credit',floor(coalesce(sum(case
      when is_disabled is not true or coalesce(hours,0)<=0 then 0
      when degree='severe' then case when hours*5*365>=60*84 then 2 else 1 end
      when degree='mild' and hours*5*365>=60*84 then case when gender='female' then 1 else 0.5 end
      else 0 end),0)),
    'unchecked',count(*) filter(where is_disabled is null or (is_disabled and
      (degree is null or degree not in ('severe','mild') or coalesce(hours,0)<=0
       or (degree='mild' and coalesce(gender,'') not in ('female','male')))))
  ) into result from roster;
  return result;
end;
$$;
revoke all on function public.monthly_client_documents_equity_reserve() from public,anon,authenticated;
grant execute on function public.monthly_client_documents_equity_reserve() to authenticated;
