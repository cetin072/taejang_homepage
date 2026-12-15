-- Menu metadata only. Keep all support records, RPC privileges and audit history.
-- Install the legacy display guard in the same transaction as the cleanup.
begin;
set local lock_timeout = '3s';

do $$
declare
  retired constant text[] := array['support.profile','support.radar','support.mywork'];
begin
  -- A new adapter or explicit grant/denial needs review. Never cascade it away.
  if exists (select 1 from public.menu_authority_catalog where menu_key = any(retired) and adapter_ready)
    or exists (select 1 from public.profile_menu_authority where menu_key = any(retired)) then
    raise exception 'SUPPORT_MENU_AUTHORITY_IN_USE';
  end if;
  delete from public.menu_authority_catalog where menu_key = any(retired);
  delete from public.role_navigation_visibility where menu_key = any(retired);
  update public.sidebar_visibility_overrides
    set visibility = visibility - retired, revision = revision + 1
    where visibility ?| retired;
  update public.profile_ui_preferences
    set sidebar_section_order = sidebar_section_order - 'support',
        collapsed_sections = collapsed_sections - 'support',
        sidebar_menu_order = sidebar_menu_order - retired,
        dashboard_order = dashboard_order - retired
    where sidebar_section_order ? 'support' or collapsed_sections ? 'support'
       or sidebar_menu_order ?| retired or dashboard_order ?| retired;
end;
$$;

-- Same access checks and precedence as 20261202030000. Older clients default to
-- visible when a role row disappears, so include retired keys in the hidden list.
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

  return jsonb_build_object('role_code', resolved_role, 'hidden_menu_keys',
    role_hidden || '["support.profile","support.radar","support.mywork"]'::jsonb,
    'sidebar_visibility', coalesce(position_visibility, '{}'::jsonb) || coalesce(personal_visibility, '{}'::jsonb));
end;
$$;

commit;
