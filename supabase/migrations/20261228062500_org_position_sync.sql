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

CREATE OR REPLACE FUNCTION public.get_employee_management_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  base_context jsonb;
  contact_requests jsonb := '[]'::jsonb;
  base_context_roster jsonb;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  perform public.private_assert_employee_menu();

  -- Keep the capability wrapper explicit here as well as in the preserved
  -- predecessor so future context extensions cannot accidentally bypass it.
  if not (
    public.private_actor_can('employee.view_all')
    or public.private_actor_can('employee.view_scoped')
    or public.private_actor_can('employee.create')
  ) then
    raise exception using errcode = '42501', message = 'EMPLOYEE_MANAGEMENT_FORBIDDEN';
  end if;
  base_context := public.private_get_employee_management_context_pre375();
  if public.private_actor_can('employee.review_change_requests') then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', request.id,
      'kind', 'employee_contact',
      'request_type', 'contact_update',
      'proposed_phone', request.proposed_phone,
      'requested_at', request.requested_at,
      'status', request.status,
      'decision_comment', request.decision_comment
    ) order by request.requested_at desc), '[]'::jsonb)
    into contact_requests
    from public.employee_self_service_contact_requests request
    join public.profiles profile on profile.id = request.profile_id
    where request.status = 'pending'
      and public.private_can_review_employee_contact(request.profile_id);
  end if;

  -- Do not grant the broad identity/insurance capability to the lead.
  -- Only the registered/not-registered flag is sent with the roster; never raw RRN.
  if public.current_user_has_role('promotion_lead')
     and public.private_actor_can('employee.resident_number_manage') then
    select coalesce(jsonb_agg(
      entry.value || jsonb_build_object(
        'resident_number_registered',exists(
          select 1 from private.employee_sensitive_identity identity
           where identity.employee_uuid=(entry.value->>'id')::uuid
        )
      ) order by entry.ordinality),'[]'::jsonb)
    into base_context_roster
    from jsonb_array_elements(coalesce(base_context->'employees','[]'::jsonb))
      with ordinality as entry(value,ordinality);
    base_context := jsonb_set(base_context,'{employees}',base_context_roster,true);
  end if;

  -- Add work shift and primary worksite only to the already authorized roster.
  select coalesce(jsonb_agg(entry.value || jsonb_build_object(
    'concurrent_work_assistant',e.concurrent_work_assistant,
    'work_shift',private.employee_work_shift(e.id,e.person_id,today),
    'org_units',case when e.employment_status in ('active','leave')
      and e.archived_at is null and private.org_chart_access() is not null then (
        select coalesce(jsonb_agg(u.name order by u.sort_order,u.name,u.id),'[]'::jsonb)
        from private.org_chart_units u
        where exists (select 1 from private.org_chart_placements a
          where a.person_id=e.person_id and a.unit_id=u.id)
      ) else '[]'::jsonb end,
    'worksite_name',case when site.name='창원본사' then '창원 본사' else site.name end
  ) order by entry.ordinality),'[]'::jsonb)
  into base_context_roster
  from jsonb_array_elements(coalesce(base_context->'employees','[]'::jsonb))
    with ordinality as entry(value,ordinality)
  join public.employees e on e.id=(entry.value->>'id')::uuid
  left join private.org_chart_sites site on site.id=e.worksite_id
  where coalesce(entry.value->>'full_name','') !~* '^\s*\[PLAY-REVIEW\]';
  base_context := jsonb_set(base_context,'{employees}',base_context_roster,true);

  return base_context || jsonb_build_object(
    -- Keep contractors outside employee IDs, payroll, account creation and scoped lists.
    'external_instructors',case when public.private_actor_can('employee.view_all')
      and private.org_chart_access() is not null then (
      select coalesce(jsonb_agg(jsonb_build_object('full_name',i.full_name,'assignment',i.assignment)
        order by i.full_name,i.person_id),'[]'::jsonb)
      from (
        select m.person_id,p.full_name,string_agg(distinct a.title, ' · ' order by a.title) as assignment
        from private.org_chart_members m join public.people p on p.id=m.person_id
        join private.org_chart_placements a on a.person_id=m.person_id
        where a.title like '%강사' and not exists (select from public.employees e where e.person_id=m.person_id)
        group by m.person_id,p.full_name
      ) i
    ) else '[]'::jsonb end,
    -- Recognized external members stay outside employment, attendance and payroll.
    'external_members',case when public.private_actor_can('employee.view_all')
      and private.org_chart_access() is not null then (
      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id',i.person_id,'full_name',i.full_name,'department',i.department,'assignment',i.assignment
      ) order by i.full_name,i.person_id),'[]'::jsonb)
      from (
        select m.person_id,p.full_name,string_agg(distinct u.name,' · ' order by u.name) as department,
          string_agg(distinct a.title,' · ' order by a.title) as assignment
        from private.org_chart_members m join public.people p on p.id=m.person_id
        join private.org_chart_placements a on a.person_id=m.person_id
        join private.org_chart_units u on u.id=a.unit_id
        where not exists (select from public.employees e where e.person_id=m.person_id)
          and p.full_name !~* '^\s*\[(PLAY-REVIEW|STAGING-QA|TEST)\]'
        group by m.person_id,p.full_name
      ) i
    ) else '[]'::jsonb end,
    'self_service_contact_requests', contact_requests,
    'worksites', private.employee_worksite_options(),
    'can_manage_resident_number',
       public.private_actor_can('employee.resident_number_manage')
       and (
         public.current_user_has_role('promotion_lead')
         or public.private_menu_operations('employee.manage')
       )
  );
end;
$function$;

notify pgrst,'reload schema';
commit;
