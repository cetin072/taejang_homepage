-- 직원관리와 동일하게 이름 맨 앞의 심사 표식만 제외한다. 계정과 직원 원본은 유지한다.
create or replace function public.monthly_client_documents_equity_reserve()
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
      and not exists (
        select 1 from public.people p
        where p.id=e.person_id and p.full_name ~* '^\s*\[PLAY-REVIEW\]'
      )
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
