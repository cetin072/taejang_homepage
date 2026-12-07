begin;
-- The account is bound once during provisioning. Role assignment alone cannot transfer edit access.
create table private.org_chart_editor (
  singleton boolean primary key default true check (singleton),
  profile_id uuid not null references public.profiles(id) on delete cascade
);
alter table private.org_chart_editor enable row level security;
revoke all on private.org_chart_editor from public,anon,authenticated;

create function private.org_chart_access() returns text
language sql stable security definer set search_path='' as $$
  select case when exists (
    select from private.org_chart_editor editor where editor.profile_id=auth.uid()
  ) and public.current_user_has_role('operations_manager') then 'edit' else 'read' end
  where public.current_profile_is_active() and exists (
    select from public.account_person_links l where l.profile_id=auth.uid() and l.revoked_at is null and (
      exists(select from public.employees e where e.person_id=l.person_id and e.employment_status in ('active','leave') and e.archived_at is null)
      or (exists(select from private.org_chart_members m where m.person_id=l.person_id)
          and not exists(select from public.employees e where e.person_id=l.person_id))
    )
  );
$$;
revoke all on function private.org_chart_access() from public,anon,authenticated;

create or replace function public.get_employee_org_chart() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare access_level text:=private.org_chart_access(); result jsonb;
begin
  if access_level is null then raise exception using errcode='42501',message='조직도 조회 권한이 없습니다.'; end if;
  with members as (
    select p.id,p.full_name from public.people p where exists(
      select from public.employees e where e.person_id=p.id and e.employment_status in ('active','leave') and e.archived_at is null
    ) or (exists(select from private.org_chart_members m where m.person_id=p.id)
          and not exists(select from public.employees e where e.person_id=p.id))
  )
  select jsonb_build_object(
    'can_edit',access_level='edit',
    'sites',(select coalesce(jsonb_agg(to_jsonb(s) order by s.name),'[]') from private.org_chart_sites s),
    'units',(select coalesce(jsonb_agg(to_jsonb(u) order by u.sort_order,u.name),'[]') from private.org_chart_units u),
    'placements',(select coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object('full_name',m.full_name) order by a.sort_order,m.full_name),'[]')
      from private.org_chart_placements a join members m on m.id=a.person_id),
    'people',case when access_level='edit' then (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name) order by full_name),'[]') from members) else '[]'::jsonb end
  ) into result;
  return result;
end $$;

alter function public.save_employee_org_chart(text,jsonb) set schema private;
revoke all on function private.save_employee_org_chart(text,jsonb) from public,anon,authenticated;
create function public.save_employee_org_chart(p_action text,p_values jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  if private.org_chart_access() is distinct from 'edit' then
    raise exception using errcode='42501',message='지정된 운영총괄만 조직도를 편집할 수 있습니다.';
  end if;
  perform private.save_employee_org_chart(p_action,p_values);
end $$;
revoke all on function public.save_employee_org_chart(text,jsonb),public.get_employee_org_chart() from public,anon,authenticated;
grant execute on function public.save_employee_org_chart(text,jsonb),public.get_employee_org_chart() to authenticated;
commit;
