begin;
create table private.org_chart_units (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 60),
  kind text not null default 'team' check (kind in ('leadership','advisory','team')),
  sort_order integer not null default 100
);
create table private.org_chart_sites (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 60)
);
-- Recognized members without employment records remain selectable between assignments.
create table private.org_chart_members (
  person_id uuid primary key references public.people
);
alter table private.org_chart_members enable row level security;
revoke all on private.org_chart_members from public,anon,authenticated;
create table private.org_chart_placements (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references private.org_chart_units,
  person_id uuid not null references public.people,
  site_id uuid not null references private.org_chart_sites,
  title text not null check (length(trim(title)) between 1 and 60),
  sort_order integer not null default 50,
  remote_work boolean not null default false,
  revision integer not null default 1,
  unique (unit_id, person_id)
);
alter table private.org_chart_units enable row level security;
alter table private.org_chart_sites enable row level security;
alter table private.org_chart_placements enable row level security;
revoke all on private.org_chart_units, private.org_chart_sites, private.org_chart_placements from public,anon,authenticated;
insert into private.org_chart_sites(name) values ('창원본사');
insert into private.org_chart_units(name,kind,sort_order) values
 ('경영진','leadership',0),('이사·고문','advisory',1),('운영팀','team',10),('물류팀','team',20),
 ('홍보팀','team',30),('민화팀','team',40),('포장팀','team',50),('테라리움팀','team',60);

create function public.get_employee_org_chart() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare ctx jsonb; full_roster boolean; result jsonb;
begin
  if auth.uid() is null or not coalesce(public.current_profile_is_active(),false)
     or not coalesce(public.private_actor_can('employee.view_all') or public.private_actor_can('employee.view_scoped'),false) then
    raise exception using errcode='42501', message='조직도 조회 권한이 없습니다.';
  end if;
  ctx:=public.get_employee_management_context();
  full_roster:=coalesce(public.private_actor_can('employee.view_all') and ctx->>'access_level'='operations_manager',false);
  with roster as (
    select e.person_id,p.full_name from jsonb_array_elements(ctx->'employees') x
    join public.employees e on e.id=(x->>'id')::uuid
    join public.people p on p.id=e.person_id
    where e.employment_status in ('active','leave') and e.archived_at is null
  ), visible as (
    select * from roster union
    select p.id,p.full_name from public.people p where full_roster
    and exists(select from private.org_chart_members m where m.person_id=p.id)
    and not exists(select from public.employees e where e.person_id=p.id)
  ), assignments as (
    select a.*,v.full_name from private.org_chart_placements a join visible v on v.person_id=a.person_id
  ) select jsonb_build_object(
    'can_edit',full_roster and public.current_user_has_role('operations_manager'),
    'sites',(select coalesce(jsonb_agg(to_jsonb(s) order by s.name),'[]') from private.org_chart_sites s),
    'units',(select coalesce(jsonb_agg(to_jsonb(u) order by u.sort_order,u.name),'[]') from private.org_chart_units u
             where full_roster or exists(select from assignments a where a.unit_id=u.id)),
    'placements',(select coalesce(jsonb_agg(to_jsonb(a) order by a.sort_order,a.full_name),'[]') from assignments a),
    'people',(select coalesce(jsonb_agg(jsonb_build_object('id',v.person_id,'name',v.full_name) order by v.full_name),'[]') from visible v)
  ) into result;
  return result;
end $$;

create function public.save_employee_org_chart(p_action text,p_values jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare unit uuid; person uuid; site uuid; job_title text; rank integer; remote boolean; rec_id uuid; rev integer;
begin
  if auth.uid() is null or not coalesce(public.current_profile_is_active() and public.current_user_has_role('operations_manager')
     and public.private_actor_can('employee.view_all'),false) then
    raise exception using errcode='42501',message='운영총괄만 조직도를 편집할 수 있습니다.';
  end if;
  perform public.private_assert_employee_menu();
  if p_action in ('unit','site') then
    if p_action='unit' then insert into private.org_chart_units(name) values(trim(p_values->>'name'));
    else insert into private.org_chart_sites(name) values(trim(p_values->>'name')); end if;
    return;
  end if;
  if p_action not in ('add','edit','remove') or p_action is null then raise exception '잘못된 요청입니다.'; end if;
  rec_id:=(p_values->>'id')::uuid;
  rev:=(p_values->>'revision')::integer;
  if p_action='remove' then
    delete from private.org_chart_placements where id=rec_id and revision=rev;
  else
    unit:=(p_values->>'unit_id')::uuid; person:=(p_values->>'person_id')::uuid; site:=(p_values->>'site_id')::uuid;
    job_title:=trim(p_values->>'title'); rank:=case when p_values->>'lead'='true' then 10 else 50 end;
    remote:=coalesce((p_values->>'remote_work')::boolean,false);
    if not exists(select from jsonb_array_elements(public.get_employee_org_chart()->'people') x where x->>'id'=person::text) then
      raise exception using errcode='42501',message='명부에서 조회 가능한 구성원을 선택해 주세요.';
    end if;
    if p_action='add' then
      insert into private.org_chart_placements(unit_id,person_id,site_id,title,sort_order,remote_work)
      values(unit,person,site,job_title,rank,remote); return;
    end if;
    update private.org_chart_placements set unit_id=unit, site_id=site,title=job_title,
      sort_order=case when rank=10 and sort_order<=10 then sort_order else rank end,remote_work=remote,revision=revision+1 where id=rec_id and person_id=person and revision=rev;
  end if;
  if not found then raise exception using errcode='40001',message='배치가 변경되었습니다. 조직도를 다시 열어 주세요.'; end if;
exception when unique_violation then raise exception using errcode='23505',message='이미 등록된 이름 또는 부서 배치입니다.';
end $$;
revoke all on function public.get_employee_org_chart(), public.save_employee_org_chart(text,jsonb) from public,anon,authenticated;
grant execute on function public.get_employee_org_chart(), public.save_employee_org_chart(text,jsonb) to authenticated;
commit;
