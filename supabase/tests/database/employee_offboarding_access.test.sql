begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values
 ('98400000-0000-0000-0000-000000000001','offboarding-manager@example.test','{}','{}'),
 ('98400000-0000-0000-0000-000000000002','offboarding-worker@example.test','{}','{}');
update public.profiles set account_status='active',approved_at=now()
where id in ('98400000-0000-0000-0000-000000000001','98400000-0000-0000-0000-000000000002');
insert into public.profile_roles(profile_id,role_id,granted_by)
select actor.id,r.id,'98400000-0000-0000-0000-000000000001'
from (values ('98400000-0000-0000-0000-000000000001'::uuid,'operations_manager'),
             ('98400000-0000-0000-0000-000000000002'::uuid,'general_worker')) actor(id,code)
join public.roles r on r.code=actor.code;
insert into public.people(id,full_name) values
 ('98410000-0000-0000-0000-000000000001','가상 운영총괄'),('98410000-0000-0000-0000-000000000002','가상 퇴사 직원'),
 ('98410000-0000-0000-0000-000000000003','가상 미연결 직원');
insert into public.employees(id,person_id,employee_id,position_id,hired_on)
select e.id::uuid,e.person_id::uuid,e.employee_id,p.id,current_date-60
from (values
 ('98420000-0000-0000-0000-000000000001','98410000-0000-0000-0000-000000000001','TJ-984001'),
 ('98420000-0000-0000-0000-000000000002','98410000-0000-0000-0000-000000000002','TJ-984002'),
 ('98420000-0000-0000-0000-000000000004','98410000-0000-0000-0000-000000000003','TJ-984004')
) e(id,person_id,employee_id) cross join public.positions p where p.code='general_worker';
insert into public.account_person_links(profile_id,person_id,linked_by) values
 ('98400000-0000-0000-0000-000000000001','98410000-0000-0000-0000-000000000001','98400000-0000-0000-0000-000000000001'),
 ('98400000-0000-0000-0000-000000000002','98410000-0000-0000-0000-000000000002','98400000-0000-0000-0000-000000000001');
insert into auth.sessions(id,user_id,created_at,updated_at) values
 ('98430000-0000-0000-0000-000000000001','98400000-0000-0000-0000-000000000001',now(),now()),
 ('98430000-0000-0000-0000-000000000002','98400000-0000-0000-0000-000000000002',now(),now());
insert into auth.refresh_tokens(token,user_id,session_id,revoked) values
 ('fixture-offboarding-session-token','98400000-0000-0000-0000-000000000002','98430000-0000-0000-0000-000000000002',false);

create function pg_temp.save_employment(p_employee text,p_status text) returns jsonb language sql as $$
 select public.update_employee_core(e.id,n.full_name,e.hired_on,e.department_id,e.position_id,p_status,
   case when p_status='departed' then current_date else null end,e.attendance_required,'격리 퇴사 검증')
 from public.employees e join public.people n on n.id=e.person_id where e.employee_id=p_employee;
$$;

select ok(not has_function_privilege('authenticated','public.private_sync_employee_departure()','EXECUTE'),'trigger function is private');
select set_config('request.jwt.claim.sub','98400000-0000-0000-0000-000000000002',true);
select throws_ok($$select pg_temp.save_employment('TJ-984004','departed')$$,'42501','EMPLOYEE_UPDATE_FORBIDDEN','worker cannot change HR or access');
select set_config('request.jwt.claim.sub','98400000-0000-0000-0000-000000000001',true);
select throws_ok($$select pg_temp.save_employment('TJ-984001','departed')$$,'42501','EMPLOYEE_DEPARTURE_ACCOUNT_BLOCK_FAILED','self-lockout also rolls back HR');
select is((select employment_status from public.employees where employee_id='TJ-984001'),'active','manager HR unchanged after denial');
select is(pg_temp.save_employment('TJ-984004','departed')->>'ok','true','unlinked employee departure succeeds');
select throws_ok($$insert into public.account_person_links(profile_id,person_id,linked_by)
 values ('98400000-0000-0000-0000-000000000002','98410000-0000-0000-0000-000000000003','98400000-0000-0000-0000-000000000001')$$,
 '22023','DEPARTED_EMPLOYEE_ACCOUNT_LINK_FORBIDDEN','no new account link for a departed HR record');

-- Exercise the same linked employee across HR, chart, attendance, leave and payroll.
insert into private.org_chart_editor(profile_id) values ('98400000-0000-0000-0000-000000000001')
 on conflict (singleton) do update set profile_id=excluded.profile_id;
update public.employees set worksite_id=(select id from private.org_chart_sites where replace(name,' ','')='창원본사' limit 1)
 where employee_id='TJ-984002';
-- A pre-existing manual placement must not hide a later HR position change.
insert into private.org_chart_placements(unit_id,person_id,site_id,title)
 select u.id,e.person_id,e.worksite_id,p.name from private.org_chart_units u cross join public.employees e
 join public.positions p on p.id=e.position_id
 where u.name='민화팀' and e.employee_id='TJ-984002';
select is((select item->>'position_name' from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002'),
 (select name::text from public.positions where code='general_worker'),'placed employee initially shows HR position');
select is(public.update_employee_basic_with_remote(e.id,jsonb_build_object(
  'full_name',n.full_name,'hired_on',e.hired_on,'department_id',d.id,'position_id',p.id,
  'employment_status','active','attendance_required',true,'concurrent_work_assistant',true
 ),null,null,false,false)->>'ok','true','HR saves a department transfer, internship and concurrent duty together')
 from public.employees e join public.people n on n.id=e.person_id
 cross join public.positions p cross join public.departments d
 where e.employee_id='TJ-984002' and p.code='intern' and d.code='minhwa';
select is((select count(*) from jsonb_array_elements(public.get_employee_management_context()->'employees') item
 where item->>'id'='98420000-0000-0000-0000-000000000002' and item->>'concurrent_work_assistant'='true'
 and item->>'department_id'=(select id::text from public.departments where code='minhwa')),1::bigint,
 'directory returns the transfer and concurrent duty once');
select is((select array_agg(r.code::text order by r.code) from public.profile_roles pr join public.roles r on r.id=pr.role_id
 where pr.profile_id='98400000-0000-0000-0000-000000000002' and pr.revoked_at is null),
 array['general_worker'],'concurrent duty does not implicitly grant account privileges');
select is((select count(*) from jsonb_array_elements(public.get_employee_org_chart()->'people') item
 where item->>'id'='98410000-0000-0000-0000-000000000002' and item->>'position_name'='인턴'
 and item->>'worksite_id' is not null),1::bigint,'editor receives HR defaults before assigning a team');
select is((select item->>'position_name' from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002'),'인턴','placed employee reads latest HR position');
select is((select item->>'title' from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002'),
 (select name::text from public.positions where code='general_worker'),'stored placement title remains unchanged');
select ok((select item->>'placement_role' is null from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002'),'stale catalog title is not a custom team role');
select set_config('request.jwt.claim.sub','98400000-0000-0000-0000-000000000002',true);
select is((select item->>'position_name' from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002'),'인턴','read-only worker receives the synchronized title');
select is(public.get_employee_org_chart()->'people','[]'::jsonb,'read-only worker still has no employee picker');
select set_config('request.jwt.claim.sub','98400000-0000-0000-0000-000000000001',true);
delete from private.org_chart_placements where person_id='98410000-0000-0000-0000-000000000002';
insert into private.org_chart_placements(unit_id,person_id,site_id,title)
 select u.id,e.person_id,e.worksite_id,'수동 직책' from private.org_chart_units u cross join public.employees e
 where u.name in ('운영팀','물류팀') and e.employee_id='TJ-984002';
select is((select count(*) from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002' and item->>'title'='수동 직책'
 and item->>'concurrent_work_assistant'='true' and item->>'position_name'='인턴'
 and item->>'placement_role'='수동 직책'),2::bigint,'two assignments retain manual roles and duty alongside the HR title');
select is((select count(*) from jsonb_array_elements(public.get_attendance_admin_today(current_date)->'rows') item
 where item->>'employee_id'='TJ-984002'),1::bigint,'two assignments produce one attendance row');
select is((select count(*) from jsonb_array_elements(public.get_employee_leave_admin_context(null::uuid)->'employees') item
 where item->>'id'='98420000-0000-0000-0000-000000000002' and item->>'position_name'='인턴'),
 1::bigint,'leave roster exposes the updated position once');
select is((select count(*) from jsonb_array_elements(public.private_month_end_attendance(
 date_trunc('month',current_date)::date,current_date)) item where item->>'employee_id'='TJ-984002'),
 1::bigint,'month-end attendance for payroll counts a concurrent employee once');

select is(pg_temp.save_employment('TJ-984002','leave')->>'ok','true','ordinary leave can be saved');
select is((select account_status::text from public.profiles where id='98400000-0000-0000-0000-000000000002'),'active','ordinary leave preserves account');
select is(pg_temp.save_employment('TJ-984002','departed')->>'ok','true','employment ends successfully');
select is((select count(*) from jsonb_array_elements(public.get_employee_org_chart()->'placements') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000002'),0::bigint,'departure hides both team assignments');
select is((select count(*) from jsonb_array_elements(public.private_month_end_attendance(
 date_trunc('month',current_date)::date,current_date)) item where item->>'employee_id'='TJ-984002'),
 1::bigint,'departure preserves the final month for payroll');
select is((select count(*) from jsonb_array_elements(public.private_month_end_attendance(
 (date_trunc('month',current_date)+interval '1 month')::date,(date_trunc('month',current_date)+interval '1 month')::date))
 item where item->>'employee_id'='TJ-984002'),0::bigint,'departed employee is absent from next month payroll');
select is((select account_status::text from public.profiles where id='98400000-0000-0000-0000-000000000002'),'departed','account follows HR departure');
select ok(not exists(select 1 from auth.sessions where id='98430000-0000-0000-0000-000000000002'),'existing session terminated');
select ok(not exists(select 1 from auth.refresh_tokens where token='fixture-offboarding-session-token'),'session refresh terminated');
select ok(exists(select 1 from auth.sessions where id='98430000-0000-0000-0000-000000000001'),'unrelated session preserved');
select ok(exists(select 1 from public.account_person_links where profile_id='98400000-0000-0000-0000-000000000002' and revoked_at is null),'person link preserved');
select is(pg_temp.save_employment('TJ-984002','departed')->>'ok','true','retry is safe');
select is((select count(*)::int from public.account_status_history where profile_id='98400000-0000-0000-0000-000000000002' and new_status='departed'),1,'one audited account change');

select set_config('request.jwt.claim.sub','98400000-0000-0000-0000-000000000002',true);
select ok(not public.current_profile_is_active(),'already issued access token has no active account');
select is(public.get_my_access_context()->>'account_status','departed','ERP access context is blocked');
select is(public.get_my_access_context_v2()->>'account_status','departed','employee app context is blocked');
select set_config('request.jwt.claim.sub','98400000-0000-0000-0000-000000000001',true);
select throws_ok($$select public.change_account_status('98400000-0000-0000-0000-000000000002','active','격리 계정 복구')$$,
 '22023','DEPARTED_EMPLOYEE_ACCOUNT_ACTIVATION_FORBIDDEN','no reactivation while still retired');
select is(pg_temp.save_employment('TJ-984002','active')->>'ok','true','HR correction can be saved');
select is((select account_status::text from public.profiles where id='98400000-0000-0000-0000-000000000002'),'departed','HR correction does not restore system access implicitly');
select is(public.change_account_status('98400000-0000-0000-0000-000000000002','active','격리 복직 계정') ->> 'ok','true','separate authorized reactivation succeeds');

-- Already recognized non-employees belong to one external roster, not the payroll roster.
insert into public.people(id,full_name) values
 ('98410000-0000-0000-0000-000000000010','가상 고문'),
 ('98410000-0000-0000-0000-000000000011','가상 외부 강사');
insert into private.org_chart_members(person_id) values
 ('98410000-0000-0000-0000-000000000010'),('98410000-0000-0000-0000-000000000011');
insert into private.org_chart_placements(unit_id,person_id,site_id,title)
 select u.id,p.id,s.id,case when p.id='98410000-0000-0000-0000-000000000010' then '고문' else '민화 강사' end
 from public.people p cross join private.org_chart_units u cross join private.org_chart_sites s
 where replace(s.name,' ','')='창원본사' and (
   (p.id='98410000-0000-0000-0000-000000000010' and u.name='이사·고문')
   or (p.id='98410000-0000-0000-0000-000000000011' and u.name in ('민화팀','테라리움팀'))
 );
select is((select count(*) from jsonb_array_elements(public.get_employee_management_context()->'external_members') item
 where item->>'person_id' in ('98410000-0000-0000-0000-000000000010','98410000-0000-0000-0000-000000000011')),
 2::bigint,'external advisor and instructor appear once, using existing person IDs');
select is((select item->>'assignment' from jsonb_array_elements(public.get_employee_management_context()->'external_members') item
 where item->>'person_id'='98410000-0000-0000-0000-000000000010'),'고문','advisor role is preserved');
select is((select count(*) from public.employees where person_id in ('98410000-0000-0000-0000-000000000010','98410000-0000-0000-0000-000000000011')),
 0::bigint,'external registry does not create employment, attendance or payroll records');
select is((select count(*) from jsonb_array_elements(public.get_employee_management_context()->'external_instructors') item
 where item->>'full_name' in ('가상 고문','가상 외부 강사')),1::bigint,'legacy instructor list stays compatible');

select * from finish();
rollback;
