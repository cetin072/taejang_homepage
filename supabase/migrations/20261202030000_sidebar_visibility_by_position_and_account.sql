begin;

insert into public.positions (code, name, sort_order)
values ('logistics_lead', '물류팀장', 41)
on conflict (code) do nothing;

-- Display preferences are separate from role grants and personal menu authority.
create table public.sidebar_visibility_overrides (
  profile_id uuid references public.profiles(id) on delete cascade,
  position_id uuid references public.positions(id) on delete cascade,
  visibility jsonb not null check (jsonb_typeof(visibility) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  check (num_nonnulls(profile_id, position_id) = 1),
  unique nulls not distinct (profile_id, position_id)
);
alter table public.sidebar_visibility_overrides enable row level security;
revoke all on public.sidebar_visibility_overrides from public, anon, authenticated;

create function public.private_sidebar_visibility_accounts()
returns table (id uuid, display_name text, "position" jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, case when pos.id is not null then jsonb_build_object(
    'code', pos.code, 'name', pos.name, 'sort_order', pos.sort_order) end
  from public.profiles p
  left join public.account_person_links link on link.profile_id = p.id and link.revoked_at is null
  left join public.employees employee on employee.person_id = link.person_id and employee.archived_at is null
  left join public.positions pos on pos.id = coalesce(employee.position_id, p.position_id) and pos.active
  where p.account_status = 'active' and p.id <> auth.uid()
    and not exists (
      select 1 from public.profile_roles pr join public.roles r on r.id = pr.role_id
      where pr.profile_id = p.id and pr.revoked_at is null and r.active
        and r.code in ('operations_manager', 'super_admin')
    );
$$;
revoke all on function public.private_sidebar_visibility_accounts() from public, anon, authenticated;

create or replace function public.get_platform_navigation_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  role_rows jsonb;
  visibility_rows jsonb;
  position_rows jsonb := '[]';
  account_rows jsonb := '[]';
  overrides jsonb := '[]';
begin
  if auth.uid() is null or not public.current_profile_is_active()
     or not public.private_actor_can('platform.navigation.manage') then
    raise exception using errcode = '42501', message = 'PLATFORM_NAVIGATION_MANAGE_FORBIDDEN';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.name, 'sort_order', rank.sort_order)
    order by rank.sort_order, r.name, r.code), '[]') into role_rows
  from public.roles r
  left join public.positions p on p.code = case r.code
    when 'super_admin' then 'system_super_admin'
    when 'field_lead' then 'field_manager'
    else r.code end and p.active
  cross join lateral (select coalesce(p.sort_order, case r.code
    when 'promotion_lead' then 39 when 'worker_support_lead' then 45
    when 'worker_support_staff' then 81 when 'promotion_staff' then 82
    when 'office_staff' then 85 else 9000 end) as sort_order) rank
  where r.active and r.code <> 'general_worker';

  select coalesce(jsonb_agg(jsonb_build_object('role_code', v.role_code, 'menu_key', v.menu_key, 'visible', v.visible)
    order by v.role_code, v.menu_key), '[]') into visibility_rows from public.role_navigation_visibility v;

  if public.private_menu_authority_manager() then
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'sort_order', p.sort_order)), '[]')
      into position_rows from public.positions p where p.code = 'logistics_lead' and p.active;
    select coalesce(jsonb_agg(to_jsonb(a) order by a.display_name, a.id), '[]')
      into account_rows from public.private_sidebar_visibility_accounts() a;
    select coalesce(jsonb_agg(to_jsonb(v)), '[]') into overrides
      from public.sidebar_visibility_overrides v
      where (v.profile_id is not null and exists(select 1 from jsonb_array_elements(account_rows) a
        where a->>'id' = v.profile_id::text))
         or (v.position_id is not null and exists(select 1 from jsonb_array_elements(position_rows) p
        where p->>'id' = v.position_id::text));
  end if;

  return jsonb_build_object('roles', role_rows, 'visibility', visibility_rows,
    'sidebar_positions', position_rows, 'sidebar_accounts', account_rows, 'sidebar_overrides', overrides);
end;
$$;

create or replace function public.get_my_navigation_visibility(p_role_code text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  resolved_role text;
  role_hidden jsonb;
  assigned_position uuid;
  position_visibility jsonb;
  personal_visibility jsonb;
begin
  if actor_id is null or not public.current_profile_is_active() then
    raise exception using errcode = '42501', message = 'PROFILE_NOT_ACTIVE';
  end if;
  resolved_role := public.private_resolve_ui_role(p_role_code);
  if resolved_role is null then
    raise exception using errcode = '42501', message = 'UI_ROLE_REQUIRED';
  end if;
  select coalesce(jsonb_agg(v.menu_key order by v.menu_key), '[]') into role_hidden
    from public.role_navigation_visibility v where v.role_code = resolved_role and not v.visible;

  if not exists (select 1 from public.role_simulation_modes s
      where s.profile_id = actor_id and s.expires_at > now()) then
    select pos.id into assigned_position
      from public.profiles p
      left join public.account_person_links link on link.profile_id = p.id and link.revoked_at is null
      left join public.employees employee on employee.person_id = link.person_id and employee.archived_at is null
      left join public.positions pos on pos.id = coalesce(employee.position_id, p.position_id) and pos.active
      where p.id = actor_id;
    select visibility into position_visibility from public.sidebar_visibility_overrides where position_id = assigned_position;
    select visibility into personal_visibility from public.sidebar_visibility_overrides where profile_id = actor_id;
  end if;

  return jsonb_build_object('role_code', resolved_role, 'hidden_menu_keys', role_hidden,
    'sidebar_visibility', coalesce(position_visibility, '{}'::jsonb) || coalesce(personal_visibility, '{}'::jsonb));
end;
$$;

create function public.save_sidebar_visibility_override(
  p_scope text, p_target_id uuid, p_expected_revision bigint, p_visibility jsonb
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  target_profile uuid;
  target_position uuid;
  saved_revision bigint;
begin
  if public.private_menu_authority_manager() is not true
     or public.private_actor_can('platform.navigation.manage') is not true then
    raise exception using errcode = '42501', message = 'PLATFORM_NAVIGATION_MANAGE_FORBIDDEN';
  end if;
  if p_scope = 'profile' and exists (select 1 from public.private_sidebar_visibility_accounts() a where a.id = p_target_id) then
    target_profile := p_target_id;
  elsif p_scope = 'position' and exists (select 1 from public.positions p where p.id = p_target_id and p.code = 'logistics_lead' and p.active) then
    target_position := p_target_id;
  else
    raise exception using errcode = '22023', message = 'INVALID_SIDEBAR_VISIBILITY_TARGET';
  end if;
  if p_visibility is null or jsonb_typeof(p_visibility) <> 'object' or p_expected_revision is null or p_expected_revision < 0 then
    raise exception using errcode = '22023', message = 'INVALID_NAVIGATION_VISIBILITY';
  end if;
  if (select count(*) from jsonb_each(p_visibility)) > 100 or exists (
    select 1 from jsonb_each(p_visibility) e where e.key !~ '^[a-z][a-z0-9_.-]{1,79}$'
      or e.key in ('dashboard', 'platform.settings') or e.key like 'public.%' or jsonb_typeof(e.value) <> 'boolean'
  ) then
    raise exception using errcode = '22023', message = 'INVALID_NAVIGATION_VISIBILITY_ITEM';
  end if;

  if p_expected_revision = 0 then
    insert into public.sidebar_visibility_overrides (profile_id, position_id, visibility)
    values (target_profile, target_position, p_visibility)
    on conflict (profile_id, position_id) do nothing returning revision into saved_revision;
  else
    update public.sidebar_visibility_overrides v set visibility = p_visibility, revision = v.revision + 1
    where v.profile_id is not distinct from target_profile and v.position_id is not distinct from target_position
      and v.revision = p_expected_revision returning v.revision into saved_revision;
  end if;
  if saved_revision is null then
    raise exception using errcode = '40001', message = 'SIDEBAR_VISIBILITY_STALE_RELOAD_REQUIRED';
  end if;
  perform public.private_append_audit(auth.uid(), 'sidebar_visibility_saved', p_scope, p_target_id::text,
    'success', '사이드바 메뉴 표시 설정 저장', jsonb_build_object('menu_count', (select count(*) from jsonb_each(p_visibility)),
      'revision', saved_revision));
  return saved_revision;
end;
$$;
revoke all on function public.save_sidebar_visibility_override(text, uuid, bigint, jsonb) from public, anon;
grant execute on function public.save_sidebar_visibility_override(text, uuid, bigint, jsonb) to authenticated;

commit;
