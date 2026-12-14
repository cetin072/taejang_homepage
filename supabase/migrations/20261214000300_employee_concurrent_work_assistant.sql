begin;

-- HR designation only. Login roles and assignments remain independent.
alter table public.employees add column concurrent_work_assistant boolean not null default false;

create function private.normalize_work_assistant() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.concurrent_work_assistant and exists(
  select 1 from public.positions where id=new.position_id and code='work_assistant'
 ) then new.concurrent_work_assistant:=false; end if;
 return new;
end $$;
revoke all on function private.normalize_work_assistant() from public,anon,authenticated;
create trigger normalize_work_assistant before insert or update of position_id,concurrent_work_assistant
 on public.employees for each row execute function private.normalize_work_assistant();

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
    'worksite_name',case when site.name='창원본사' then '창원 본사' else site.name end
  ) order by entry.ordinality),'[]'::jsonb)
  into base_context_roster
  from jsonb_array_elements(coalesce(base_context->'employees','[]'::jsonb))
    with ordinality as entry(value,ordinality)
  join public.employees e on e.id=(entry.value->>'id')::uuid
  left join private.org_chart_sites site on site.id=e.worksite_id;
  base_context := jsonb_set(base_context,'{employees}',base_context_roster,true);

  return base_context || jsonb_build_object(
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

create or replace function public.get_employee_org_chart()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare chart jsonb:=public.private_employee_org_chart_before_worksites();
begin
 if jsonb_typeof(chart->'placements')='array' then
  chart:=jsonb_set(chart,'{placements}',(
   select coalesce(jsonb_agg(item || jsonb_build_object('concurrent_work_assistant',exists(
    select 1 from public.employees e where e.person_id=(item->>'person_id')::uuid
     and e.archived_at is null and e.concurrent_work_assistant
   )) order by ord),'[]'::jsonb)
   from jsonb_array_elements(chart->'placements') with ordinality as rows(item,ord)
  ));
 end if;
 if not coalesce((chart->>'can_edit')::boolean,false) then return chart; end if;
 return jsonb_set(chart,'{people}',(
  select coalesce(jsonb_agg(person || jsonb_build_object('worksite_id',e.worksite_id,
    'position_name',p.name) order by ord),'[]'::jsonb)
  from jsonb_array_elements(chart->'people') with ordinality as rows(person,ord)
  left join public.employees e on e.person_id=(person->>'id')::uuid and e.archived_at is null
  left join public.positions p on p.id=e.position_id
 ));
end $$;
revoke all on function public.get_employee_org_chart() from public,anon,authenticated;
grant execute on function public.get_employee_org_chart() to authenticated;

-- Replace the previous signatures atomically. Older clients omit the optional flag.
drop function public.create_employee_at_worksite(text,date,uuid,uuid,boolean,uuid,boolean);
drop function public.approve_signup_at_worksite(uuid,uuid,uuid,text,boolean,text,uuid);
drop function public.request_employee_at_worksite(jsonb,uuid);

create function public.create_employee_at_worksite(
 p_full_name text,p_hired_on date,p_department_id uuid,p_position_id uuid,
 p_attendance_required boolean,p_worksite_id uuid,p_registration_only boolean,p_concurrent_work_assistant boolean default false
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_registration_only then
  result:=public.create_employee_from_registration(p_full_name,p_hired_on,p_department_id,p_position_id,p_attendance_required);
 else
  result:=public.create_employee(p_full_name,p_hired_on,p_department_id,p_position_id,p_attendance_required);
 end if;
 if result->>'ok'='true' then
  update public.employees set worksite_id=p_worksite_id,
   concurrent_work_assistant=coalesce(p_concurrent_work_assistant,false) where id=(result->>'employee_uuid')::uuid;
 end if;
 return result;
end $$;

create function public.approve_signup_at_worksite(
 p_target_profile_id uuid,p_department_id uuid,p_position_id uuid,p_role_code text,
 p_attendance_required boolean,p_reason_summary text,p_worksite_id uuid,p_concurrent_work_assistant boolean default false
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.approve_employee_signup_request(p_target_profile_id,p_department_id,p_position_id,
  p_role_code,p_attendance_required,p_reason_summary);
 if result->>'ok'='true' then
  update public.employees set worksite_id=p_worksite_id,
   concurrent_work_assistant=coalesce(p_concurrent_work_assistant,false) where id=(result->>'employee_uuid')::uuid;
 end if;
 return result;
end $$;

create function public.request_employee_at_worksite(p_requested_changes jsonb,p_worksite_id uuid,p_concurrent_work_assistant boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.submit_employee_change_request('new_employee',null,p_requested_changes);
 if result->>'ok'='true' and (p_worksite_id is not null or p_concurrent_work_assistant) then
  if p_worksite_id is not null and not exists(select 1 from private.org_chart_sites where id=p_worksite_id) then
   raise exception using errcode='22023',message='INVALID_EMPLOYEE_WORKSITE';
  end if;
  update public.employee_change_requests
  set requested_changes=requested_changes||jsonb_strip_nulls(jsonb_build_object(
    'worksite_id',p_worksite_id,'concurrent_work_assistant',p_concurrent_work_assistant))
  where id=(result->>'request_id')::uuid;
 end if;
 return result;
end $$;

create or replace function public.review_employee_change_request(
 p_request_id uuid,p_action text,p_comment text default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.private_assert_employee_menu();
 if not public.private_actor_can('employee.review_change_requests') then
  raise exception using errcode='42501',message='EMPLOYEE_CHANGE_REVIEW_FORBIDDEN';
 end if;
 result:=public.private_review_employee_change_request_pre148(p_request_id,p_action,p_comment);
 if result->>'status'='approved' then
  update public.employees e set concurrent_work_assistant=coalesce((r.requested_changes->>'concurrent_work_assistant')::boolean,false),
   worksite_id=(r.requested_changes->>'worksite_id')::uuid
  from public.employee_change_requests r
  where r.id=p_request_id and r.request_type='new_employee'
    and (r.requested_changes ? 'worksite_id' or r.requested_changes ? 'concurrent_work_assistant') and e.id=r.employee_uuid;
 end if;
 return result;
end $$;

revoke all on function public.create_employee_at_worksite(text,date,uuid,uuid,boolean,uuid,boolean,boolean),
 public.approve_signup_at_worksite(uuid,uuid,uuid,text,boolean,text,uuid,boolean),
 public.request_employee_at_worksite(jsonb,uuid,boolean) from public,anon,authenticated;
grant execute on function public.create_employee_at_worksite(text,date,uuid,uuid,boolean,uuid,boolean,boolean),
 public.approve_signup_at_worksite(uuid,uuid,uuid,text,boolean,text,uuid,boolean),
 public.request_employee_at_worksite(jsonb,uuid,boolean) to authenticated;
create or replace function public.update_employee_basic_with_remote(
 p_employee_uuid uuid,p_values jsonb,p_revision uuid,p_address text,p_enabled boolean,
 p_update_remote boolean default true,p_role_context jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; remote_result jsonb;
begin
 if not (public.current_user_has_role('operations_manager') and public.private_actor_can('employee.update'))
    or (p_update_remote and not public.private_actor_can('employee.work_terms_manage')) then
  raise exception 'FORBIDDEN' using errcode='42501'; end if;
 if p_role_context is null then
  result:=public.update_employee_core(p_employee_uuid,p_values->>'full_name',(p_values->>'hired_on')::date,
   (p_values->>'department_id')::uuid,(p_values->>'position_id')::uuid,p_values->>'employment_status',
   nullif(p_values->>'departed_on','')::date,(p_values->>'attendance_required')::boolean,'직원 기본 인사정보 수정');
 else
  result:=public.update_employee_core_with_role(
   p_employee_uuid,(p_role_context->>'expected_updated_at')::timestamptz,
   (p_role_context->>'expected_profile_id')::uuid,(p_role_context->>'expected_profile_updated_at')::timestamptz,
   array(select jsonb_array_elements_text(p_role_context->'expected_role_codes')),
   p_values->>'full_name',(p_values->>'hired_on')::date,(p_values->>'department_id')::uuid,
   (p_values->>'position_id')::uuid,p_values->>'employment_status',nullif(p_values->>'departed_on','')::date,
   (p_values->>'attendance_required')::boolean,'직원 기본정보에서 직책·추천 역할 확인 후 저장',true);
 end if;
 if result->>'ok' is distinct from 'true' then
  raise exception using errcode='P0001',message=coalesce(result->>'code','EMPLOYEE_UPDATE_FAILED');
 end if;
 if p_values ? 'concurrent_work_assistant' then
  update public.employees set concurrent_work_assistant=(p_values->>'concurrent_work_assistant')::boolean
   where id=p_employee_uuid;
 end if;
 if p_update_remote then
  remote_result:=public.save_employee_basic_remote_address(p_employee_uuid,p_revision,p_address,p_enabled);
  return result||remote_result;
 end if;
 return result;
end $$;
commit;
