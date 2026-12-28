-- Read the current HR position for already-authorized placements; keep the stored
-- placement title for editing/secondary team roles and backward compatibility.
-- No employee, role, membership or placement writes.
begin;
create or replace function public.get_employee_org_chart()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare chart jsonb:=public.private_employee_org_chart_before_worksites();
begin
 if jsonb_typeof(chart->'placements')='array' then
  chart:=jsonb_set(chart,'{placements}',(
   select coalesce(jsonb_agg(item || jsonb_build_object(
    'position_name',hr.position_name,
    'placement_role',case when hr.position_name is not null and not exists(
      select from public.positions t where t.name=item->>'title'
    ) then item->>'title' end,
    'external_instructor',(item->>'title') like '%강사' and not exists(
      select from public.employees e where e.person_id=(item->>'person_id')::uuid),
    'concurrent_work_assistant',exists(
    select 1 from public.employees e where e.person_id=(item->>'person_id')::uuid
     and e.archived_at is null and e.concurrent_work_assistant
   )) order by ord),'[]'::jsonb)
   from jsonb_array_elements(chart->'placements') with ordinality as rows(item,ord)
   left join lateral (
     select coalesce(t.name,'직책 미지정') as position_name
     from public.employees e left join public.positions t on t.id=e.position_id
     where e.person_id=(item->>'person_id')::uuid
       and e.archived_at is null and e.employment_status in ('active','leave')
     order by e.updated_at desc,e.id limit 1
   ) hr on true
   where coalesce(item->>'full_name','') !~* '^\s*\[PLAY-REVIEW\]'
  ));
 end if;
 -- The predecessor already checked chart access. Return only chart fields to readers.
 chart:=chart || jsonb_build_object('automatic',(
   select coalesce(jsonb_agg(jsonb_build_object(
     'person_id',r.person_id,'full_name',r.full_name,'unit_id',r.unit_id,'department',r.department,
     'site_id',r.worksite_id,'title',r.title,'concurrent_work_assistant',r.concurrent_work_assistant
   ) order by r.full_name,r.person_id),'[]'::jsonb)
   from (
     select distinct on (e.person_id) e.person_id,p.full_name,d.name as department,e.worksite_id,e.concurrent_work_assistant,
       coalesce(t.name,'직책 미지정') as title,
       (select u.id from private.org_chart_units u
         where u.name in (d.name,d.name||'팀')
         order by (u.name=d.name) desc,u.sort_order,u.id limit 1) as unit_id
     from public.employees e join public.people p on p.id=e.person_id
     left join public.positions t on t.id=e.position_id
     left join public.departments d on d.id=e.department_id
     where e.employment_status in ('active','leave') and e.archived_at is null
       and not exists(select from private.org_chart_placements a where a.person_id=e.person_id)
       and p.full_name !~* '^\s*\[(PLAY-REVIEW|STAGING-QA|TEST)\]'
       and coalesce(d.name,'') !~* '^\s*\[(STAGING-QA|TEST)\]'
     order by e.person_id,e.updated_at desc,e.id
   ) r
 ));
 if not coalesce((chart->>'can_edit')::boolean,false) then return chart; end if;
 return jsonb_set(chart,'{people}',(
  select coalesce(jsonb_agg(person || jsonb_build_object('worksite_id',e.worksite_id,
    'position_name',p.name) order by ord),'[]'::jsonb)
  from jsonb_array_elements(chart->'people') with ordinality as rows(person,ord)
  left join public.employees e on e.person_id=(person->>'id')::uuid and e.archived_at is null
  left join public.positions p on p.id=e.position_id
  where coalesce(person->>'name','') !~* '^\s*\[PLAY-REVIEW\]'
 ));
end $$;

notify pgrst,'reload schema';
commit;
