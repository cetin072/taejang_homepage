begin;

insert into public.positions(code,name,sort_order) values ('intern','인턴',95)
on conflict (code) do nothing;
insert into public.departments(code,name,sort_order) values
 ('bakery','베이커리',60), ('minhwa','민화',70), ('terrarium','테라리움',80)
on conflict (code) do nothing;

-- A job title is not an access role. Offer the existing worker role through
-- the normal explicit role review when an employee is assigned the intern title.
create or replace function public.private_employee_position_role(p_position_id uuid)
returns text language sql stable security definer set search_path='' as $$
 select r.code from public.positions p
 join public.roles r on r.code=case when p.code='intern' then 'general_worker' else p.code end and r.active
 where p.id=p_position_id and p.active
   and p.code in ('department_lead','general_worker','intern','work_assistant','external_guide',
                  'promotion_lead','promotion_staff','office_staff')
   and not exists(select 1 from public.role_capability_grants g where g.role_id=r.id
     and g.capability_code in ('account.operational_roles_manage','account.organization_manage','account.approve'));
$$;
revoke all on function public.private_employee_position_role(uuid) from public,anon,authenticated;

-- Share the organization chart's editable worksite directory. A primary worksite
-- belongs to the employee record and does not create an organization placement.
insert into private.org_chart_sites(name)
select '창원 본사' where not exists (
 select 1 from private.org_chart_sites where replace(name,' ','')='창원본사'
);
insert into private.org_chart_sites(name) values ('창원 베이커리 지사'), ('창원 진전면 농장')
on conflict (name) do nothing;

alter table public.employees add column worksite_id uuid references private.org_chart_sites(id);

create function private.employee_worksite_options()
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',
  case when s.name='창원본사' then '창원 본사' else s.name end)
  order by (replace(s.name,' ','')='창원본사') desc,s.name),'[]'::jsonb)
 from private.org_chart_sites s;
$$;
revoke all on function private.employee_worksite_options() from public,anon,authenticated;

alter function public.get_employee_registration_context() rename to private_employee_registration_before_worksites;
revoke all on function public.private_employee_registration_before_worksites() from public,anon,authenticated;
create function public.get_employee_registration_context()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare context jsonb:=public.private_employee_registration_before_worksites();
begin
 return context || jsonb_build_object('worksites',private.employee_worksite_options());
end $$;
revoke all on function public.get_employee_registration_context() from public,anon,authenticated;
grant execute on function public.get_employee_registration_context() to authenticated;

alter function public.get_employee_signup_approval_options() rename to private_signup_options_before_worksites;
revoke all on function public.private_signup_options_before_worksites() from public,anon,authenticated;
create function public.get_employee_signup_approval_options()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare context jsonb:=public.private_signup_options_before_worksites();
begin
 if public.current_user_has_role('operations_manager') then
  return context || jsonb_build_object('worksites',private.employee_worksite_options());
 end if;
 return context;
end $$;
revoke all on function public.get_employee_signup_approval_options() from public,anon,authenticated;
grant execute on function public.get_employee_signup_approval_options() to authenticated;

alter function public.get_employee_management_context() rename to private_employee_context_before_worksites;
revoke all on function public.private_employee_context_before_worksites() from public,anon,authenticated;

create function public.get_employee_management_context()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare context jsonb:=public.private_employee_context_before_worksites();
begin
 return jsonb_set(context || jsonb_build_object('worksites',private.employee_worksite_options()),'{employees}',(
  select coalesce(jsonb_agg(row_data || jsonb_build_object('worksite_name',
   case when s.name='창원본사' then '창원 본사' else s.name end) order by ord),'[]'::jsonb)
  from jsonb_array_elements(coalesce(context->'employees','[]'::jsonb)) with ordinality as rows(row_data,ord)
  left join public.employees e on e.id=(row_data->>'id')::uuid
  left join private.org_chart_sites s on s.id=e.worksite_id
 ));
end $$;
revoke all on function public.get_employee_management_context() from public,anon,authenticated;
grant execute on function public.get_employee_management_context() to authenticated;

alter function public.get_employee_org_chart() rename to private_employee_org_chart_before_worksites;
revoke all on function public.private_employee_org_chart_before_worksites() from public,anon,authenticated;

create function public.get_employee_org_chart()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare chart jsonb:=public.private_employee_org_chart_before_worksites();
begin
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

create function public.create_employee_at_worksite(
 p_full_name text,p_hired_on date,p_department_id uuid,p_position_id uuid,
 p_attendance_required boolean,p_worksite_id uuid,p_registration_only boolean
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
  update public.employees set worksite_id=p_worksite_id where id=(result->>'employee_uuid')::uuid;
 end if;
 return result;
end $$;

create function public.approve_signup_at_worksite(
 p_target_profile_id uuid,p_department_id uuid,p_position_id uuid,p_role_code text,
 p_attendance_required boolean,p_reason_summary text,p_worksite_id uuid
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.approve_employee_signup_request(p_target_profile_id,p_department_id,p_position_id,
  p_role_code,p_attendance_required,p_reason_summary);
 if result->>'ok'='true' then
  update public.employees set worksite_id=p_worksite_id where id=(result->>'employee_uuid')::uuid;
 end if;
 return result;
end $$;

create function public.request_employee_at_worksite(p_requested_changes jsonb,p_worksite_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.submit_employee_change_request('new_employee',null,p_requested_changes);
 if result->>'ok'='true' and p_worksite_id is not null then
  if not exists(select 1 from private.org_chart_sites where id=p_worksite_id) then
   raise exception using errcode='22023',message='INVALID_EMPLOYEE_WORKSITE';
  end if;
  update public.employee_change_requests
  set requested_changes=requested_changes||jsonb_build_object('worksite_id',p_worksite_id)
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
  update public.employees e set worksite_id=(r.requested_changes->>'worksite_id')::uuid
  from public.employee_change_requests r
  where r.id=p_request_id and r.request_type='new_employee'
    and r.requested_changes ? 'worksite_id' and e.id=r.employee_uuid;
 end if;
 return result;
end $$;

revoke all on function public.create_employee_at_worksite(text,date,uuid,uuid,boolean,uuid,boolean),
 public.approve_signup_at_worksite(uuid,uuid,uuid,text,boolean,text,uuid),
 public.request_employee_at_worksite(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.create_employee_at_worksite(text,date,uuid,uuid,boolean,uuid,boolean),
 public.approve_signup_at_worksite(uuid,uuid,uuid,text,boolean,text,uuid),
 public.request_employee_at_worksite(jsonb,uuid) to authenticated;
commit;
