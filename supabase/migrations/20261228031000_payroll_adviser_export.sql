begin;

-- Only the most recent saved payroll roster can be exported. Neither the
-- target employees nor the purpose are supplied by the client.
create or replace function public.payroll_adviser_export(p_month date, p_revision uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  saved public.payroll_month_end_revisions;
  entry jsonb;
  emp public.employees;
  month_end date;
  digits text;
  result jsonb := '{}'::jsonb;
begin
  if actor is null or not coalesce(
    public.private_payroll_operator_allowed()
    and not public.private_menu_denied('payroll.manage')
    and public.private_menu_operations('employee.manage')
    and public.private_actor_can('employee.resident_number_manage'),false)
    or exists(select from public.role_simulation_modes where profile_id=actor and expires_at>now()) then
    raise exception using errcode='42501',message='PAYROLL_MONTH_END_FORBIDDEN';
  end if;
  perform public.private_assert_employee_menu();
  if p_month is null or extract(day from p_month)<>1 or p_revision is null then
    raise exception 'PAYROLL_MONTH_END_STALE';
  end if;
  perform pg_advisory_xact_lock(183836,p_month-date '2020-01-01');
  select * into saved from public.payroll_month_end_revisions
    where payroll_month=p_month order by revision desc limit 1;
  if saved.id is distinct from p_revision or
     coalesce(jsonb_array_length(saved.draft->'rows'),0) not between 1 and 250 then
    raise exception 'PAYROLL_MONTH_END_STALE';
  end if;
  month_end := (p_month+interval '1 month - 1 day')::date;
  for entry in select value from jsonb_array_elements(saved.draft->'rows') loop
    select e.* into emp from public.employees e join public.people p on p.id=e.person_id
    where e.employee_id=entry->>'employee_id' and p.full_name=entry->>'name'
      and e.hired_on=(entry->>'hired_on')::date and e.hired_on<=month_end
      and (e.departed_on is null or e.departed_on>=p_month) and e.archived_at is null;
    if emp.id is null or result ? emp.employee_id or not coalesce(
      public.private_can_manage_employee_resident_number(emp.id) or
      (emp.employment_status='departed' and emp.departed_on between p_month and month_end
        and emp.departed_on=(entry->>'departed_on')::date),false) then
      raise exception 'PAYROLL_ADVISER_ROSTER';
    end if;
    select replace(s.decrypted_secret,'-','') into digits
      from private.employee_sensitive_identity i
      join vault.decrypted_secrets s on s.id=i.resident_secret_id
      where i.employee_uuid=emp.id;
    if digits is null or digits !~ '^[0-9]{13}$' then
      raise exception 'PAYROLL_ADVISER_MISSING';
    end if;
    result := result || jsonb_build_object(emp.employee_id,jsonb_build_object(
      'resident',left(digits,6)||'-'||right(digits,7),
      'shift',private.employee_work_shift(emp.id,emp.person_id,least(month_end,emp.departed_on))));
    perform public.private_append_audit(actor,'employee_resident_number_viewed','employee',
      emp.id::text,'success','세무사 전달용 급여대장 조회',
      jsonb_build_object('purpose','payroll_adviser_export','month',p_month,'revision',saved.revision));
  end loop;
  return result;
end;
$$;
revoke all on function public.payroll_adviser_export(date,uuid) from public, anon, authenticated;
grant execute on function public.payroll_adviser_export(date,uuid) to authenticated;

commit;
