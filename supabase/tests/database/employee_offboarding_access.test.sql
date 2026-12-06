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
select is(pg_temp.save_employment('TJ-984002','leave')->>'ok','true','ordinary leave can be saved');
select is((select account_status::text from public.profiles where id='98400000-0000-0000-0000-000000000002'),'active','ordinary leave preserves account');
select is(pg_temp.save_employment('TJ-984002','departed')->>'ok','true','employment ends successfully');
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

select * from finish();
rollback;
