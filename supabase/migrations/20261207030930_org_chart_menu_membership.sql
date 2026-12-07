begin;
create function public.can_view_employee_org_chart() returns boolean
language sql stable security definer set search_path='' as $$
  select private.org_chart_access() is not null;
$$;
revoke all on function public.can_view_employee_org_chart() from public,anon,authenticated;
grant execute on function public.can_view_employee_org_chart() to authenticated;
commit;
