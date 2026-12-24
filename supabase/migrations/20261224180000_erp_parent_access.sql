-- 운영총괄이 지정한 사람에게 모회사 유치 현황만 열어 준다.
-- 매출·정산 권한(erp_sales_can)은 넓히지 않는다. 보상·약정, 서류 등재, 영업자 등록·연결은 종전 권한 그대로다.
begin;

-- 등급을 바꾸면 종료하고 새 행을 만든다. 지난 지정은 지우지 않는다.
create table private.erp_parent_access (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id),
  level text not null check (level in ('view','record')),
  granted_by uuid not null references public.profiles(id),
  granted_at timestamptz not null default now(),
  revoked_by uuid references public.profiles(id),
  revoked_at timestamptz,
  check ((revoked_by is null) = (revoked_at is null))
);
create unique index erp_parent_access_open on private.erp_parent_access (profile_id) where revoked_at is null;
alter table private.erp_parent_access enable row level security;
revoke all on private.erp_parent_access from public, anon, authenticated;

-- 호출할 때마다 판정하므로 해제하면 바로 막힌다.
create function private.erp_parent_granted(p_action text) returns boolean
language sql stable set search_path='' as $$
  select public.current_profile_is_active()
    and not exists(select 1 from public.role_simulation_modes where profile_id = auth.uid() and expires_at > now())
    and exists(select 1 from private.erp_parent_access g where g.profile_id = auth.uid() and g.revoked_at is null
      and (p_action = 'read' or (p_action = 'write' and g.level = 'record')))
$$;
create function private.erp_parent_can(p_action text) returns boolean
language sql stable set search_path='' as $$
  select coalesce(public.erp_sales_can(p_action), false) or coalesce(private.erp_parent_granted(p_action), false)
$$;
create function private.erp_parent_guard(p_action text) returns void
language plpgsql stable set search_path='' as $$
begin
  if private.erp_parent_can(p_action) is not true then
    raise exception using errcode = '42501', message = 'ERP_FORBIDDEN';
  end if;
end $$;

-- 지정된 사람의 응답에서 보상·약정과 매출 원장·서류 정보를 뺀다. 운영총괄의 응답은 바꾸지 않는다.
create function private.erp_parent_scope(p_result jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
begin
  if public.erp_sales_can('read') then
    return p_result || case when p_result ? 'can_write'
      then jsonb_build_object('access_manager', public.erp_sales_can('write')) else '{}'::jsonb end;
  end if;
  if p_result ? 'can_write' then
    p_result := p_result || '{"limited":true,"documents":null,"parties":[]}'::jsonb;
  end if;
  if p_result ? 'agreement_people' then p_result := p_result || '{"agreement_people":[]}'::jsonb; end if;
  if p_result ? 'agreements' then
    p_result := p_result || jsonb_build_object('agreements', '[]'::jsonb, 'agents',
      coalesce((select jsonb_agg(a.value || '{"memo":""}'::jsonb order by a.ordinality)
        from jsonb_array_elements(p_result->'agents') with ordinality a), '[]'::jsonb));
  end if;
  return p_result;
end $$;

-- 지정된 사람은 매출 거래처 연결과 영업비 대상자를 바꿀 수 없다. 보내도 저장된 값을 지킨다.
create function private.erp_parent_scope_input(p_id uuid, p_data jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
begin
  if public.erp_sales_can('write') or jsonb_typeof(p_data) is distinct from 'object' then return p_data; end if;
  return (p_data - 'reward_candidate') || jsonb_build_object('party_id',
    (select p.party_id from private.erp_parent_prospects p where p.id = p_id));
end $$;

revoke all on function private.erp_parent_granted(text), private.erp_parent_can(text), private.erp_parent_guard(text),
  private.erp_parent_scope(jsonb), private.erp_parent_scope_input(uuid, jsonb) from public, anon, authenticated;

-- 현재 함수 정의에서 정해진 자리만 바꾼다. 예상한 문장이 정확한 횟수로 없으면 전체를 되돌린다.
create function pg_temp.erp_parent_patch(p_function text, p_from text[], p_to text[]) returns void
language plpgsql as $$
declare
  v_oid oid;
  v_source text;
  v_next text;
begin
  select min(p.oid::bigint)::oid, min(p.prosrc) into strict v_oid, v_source
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname = p_function having count(*) = 1;
  v_next := v_source;
  for i in 1..cardinality(p_from) loop
    if (length(v_next) - length(replace(v_next, p_from[i], ''))) <> length(p_from[i]) then
      raise exception 'ERP_PARENT_ACCESS_PATCH: % / %', p_function, p_from[i];
    end if;
    v_next := replace(v_next, p_from[i], p_to[i]);
  end loop;
  if p_to[cardinality(p_to)] like '%erp_parent_scope(%' then
    if v_next !~ ';\s*end\s*$' then raise exception 'ERP_PARENT_ACCESS_PATCH: % / end', p_function; end if;
    v_next := regexp_replace(v_next, ';\s*end\s*$', E');\nend ');
  end if;
  execute replace(pg_catalog.pg_get_functiondef(v_oid), v_source, v_next);
end $$;

-- 새 모회사 RPC를 추가하면 여기에서 바꾸거나 처음부터 private.erp_parent_guard를 쓴다.
do $$
declare
  v_name text;
  v_read constant text := $q$private.erp_sales_guard('read')$q$;
  v_write constant text := $q$private.erp_sales_guard('write')$q$;
begin
  perform pg_temp.erp_parent_patch('public.erp_sales_parent_list',
    array[v_read, $q$public.erp_sales_can('write')$q$, 'return jsonb_build_object('],
    array[$q$private.erp_parent_guard('read')$q$, $q$private.erp_parent_can('write')$q$, 'return private.erp_parent_scope(jsonb_build_object(']);
  foreach v_name in array array['erp_sales_parent_detail','erp_sales_parent_agents'] loop
    perform pg_temp.erp_parent_patch('public.' || v_name, array[v_read, 'return jsonb_build_object('],
      array[$q$private.erp_parent_guard('read')$q$, 'return private.erp_parent_scope(jsonb_build_object(']);
  end loop;
  perform pg_temp.erp_parent_patch('public.erp_sales_parent_materials', array[v_read], array[$q$private.erp_parent_guard('read')$q$]);
  foreach v_name in array array['erp_sales_parent_save_stage','erp_sales_parent_record_activity',
    'erp_sales_parent_save_topic','erp_sales_parent_link_activity','erp_sales_parent_save_materials',
    'erp_sales_parent_quick_record','erp_sales_parent_quick_note','erp_sales_parent_quick_undo'] loop
    perform pg_temp.erp_parent_patch('public.' || v_name, array[v_write], array[$q$private.erp_parent_guard('write')$q$]);
  end loop;
  perform pg_temp.erp_parent_patch('public.erp_sales_parent_save', array[v_write || ';'],
    array[$q$private.erp_parent_guard('write');
  p_data := private.erp_parent_scope_input(p_id, p_data);$q$]);
  -- 영업비 대상자는 회사 한 줄을 돌려주는 모든 RPC에서 운영총괄에게만 보인다.
  perform pg_temp.erp_parent_patch('private.erp_parent_row', array[$q$'reward_candidate', p.reward_candidate$q$],
    array[$q$'reward_candidate', case when public.erp_sales_can('read') then p.reward_candidate else '' end$q$]);
end $$;
drop function pg_temp.erp_parent_patch(text, text[], text[]);

create function public.erp_sales_parent_access() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('write');
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'position', coalesce(pos.name, ''))
        order by p.display_name, p.id)
      from public.profiles p left join public.positions pos on pos.id = p.position_id
      where p.account_status = 'active' and p.id <> auth.uid() and p.display_name !~* '^\s*\[PLAY-REVIEW\]'
        and exists(select 1 from public.profile_roles x join public.roles r on r.id = x.role_id
          where x.profile_id = p.id and x.revoked_at is null and r.active)
        and not exists(select 1 from public.profile_roles x join public.roles r on r.id = x.role_id
          where x.profile_id = p.id and x.revoked_at is null and r.active and r.code in ('operations_manager','super_admin'))), '[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'profile_id', g.profile_id, 'name', p.display_name,
        'position', coalesce(pos.name, ''), 'active', p.account_status = 'active', 'level', g.level,
        'granted_at', g.granted_at, 'granted_by', coalesce(u.display_name, '')) order by p.display_name, g.id)
      from private.erp_parent_access g join public.profiles p on p.id = g.profile_id
      left join public.positions pos on pos.id = p.position_id
      left join public.profiles u on u.id = g.granted_by
      where g.revoked_at is null), '[]'::jsonb));
end $$;

-- p_level이 null이면 해제한다. p_expected는 화면에서 본 지정이며 그 사이 바뀌었으면 거절한다.
create function public.erp_sales_parent_set_access(p_profile_id uuid, p_level text, p_expected uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_status text;
  v_old private.erp_parent_access;
  v_new uuid;
begin
  perform private.erp_sales_guard('write');
  if p_level is not null and p_level not in ('view','record') then raise exception 'ERP_INVALID_INPUT'; end if;
  -- 같은 사람의 동시 지정과 해제를 한 줄로 세운다.
  select account_status::text into v_status from public.profiles where id = p_profile_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_old from private.erp_parent_access where profile_id = p_profile_id and revoked_at is null;
  -- 응답을 받지 못한 같은 요청은 다시 기록하지 않는다.
  if v_old.level is not distinct from p_level then return public.erp_sales_parent_access(); end if;
  if v_old.id is distinct from p_expected then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  if p_level is not null and (v_status <> 'active' or p_profile_id = auth.uid()
    or not exists(select 1 from public.profile_roles x join public.roles r on r.id = x.role_id
      where x.profile_id = p_profile_id and x.revoked_at is null and r.active)
    or exists(select 1 from public.profile_roles x join public.roles r on r.id = x.role_id
      where x.profile_id = p_profile_id and x.revoked_at is null and r.active and r.code in ('operations_manager','super_admin')))
  then raise exception 'ERP_PARENT_ACCESS_TARGET'; end if;
  if v_old.id is not null then
    update private.erp_parent_access set revoked_by = auth.uid(), revoked_at = now() where id = v_old.id;
  end if;
  if p_level is not null then
    insert into private.erp_parent_access(profile_id, level, granted_by) values (p_profile_id, p_level, auth.uid()) returning id into v_new;
  end if;
  perform private.erp_sales_history('parent_access', coalesce(v_new, v_old.id),
    case when p_level is null then 'revoke' when v_old.id is null then 'grant' else 'change' end,
    case when v_old.id is not null then jsonb_build_object('profile_id', p_profile_id, 'level', v_old.level) end,
    jsonb_build_object('profile_id', p_profile_id, 'level', p_level));
  return public.erp_sales_parent_access();
end $$;
revoke all on function public.erp_sales_parent_access(), public.erp_sales_parent_set_access(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.erp_sales_parent_access(), public.erp_sales_parent_set_access(uuid, text, uuid) to authenticated;

-- 메뉴는 기존 개인별 메뉴 판정으로 전달한다. 다른 메뉴나 역할·업무 권한은 더하지 않는다.
create or replace function public.get_my_menu_authority()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('version',1,'can_manage',public.private_menu_authority_manager(),
   'decisions',coalesce((select jsonb_agg(jsonb_build_object(
     'menu_key',g.menu_key,'allowed',g.allowed and c.adapter_ready,
     'revision',g.revision,'scope_summary',c.scope_summary
   ) order by g.menu_key) from public.profile_menu_authority g
   join public.menu_authority_catalog c using(menu_key)
   where g.profile_id=auth.uid() and public.current_profile_is_active()
     and not exists(select 1 from public.role_simulation_modes s
       where s.profile_id=auth.uid() and s.expires_at>now())),'[]'::jsonb)
   || case when private.erp_parent_granted('read') then jsonb_build_array(jsonb_build_object(
     'menu_key','crm.parent_pipeline','allowed',true,'revision',1,
     'scope_summary','모회사 유치 현황만 이용합니다. 매출·정산과 보상 약정은 포함하지 않습니다.')) else '[]'::jsonb end);
$$;

notify pgrst, 'reload schema';

commit;
