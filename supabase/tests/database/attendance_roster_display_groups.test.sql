begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
values ('98600000-0000-0000-0000-000000000001','roster-manager@example.test','{}','{}');
update public.profiles set account_status='active',approved_at=now()
where id='98600000-0000-0000-0000-000000000001';
insert into public.profile_roles(profile_id,role_id,granted_by)
select '98600000-0000-0000-0000-000000000001',id,'98600000-0000-0000-0000-000000000001'
from public.roles where code='operations_manager';

create temporary table roster_test (
  id uuid default gen_random_uuid(),
  person_id uuid default gen_random_uuid(),
  number text,
  expected text,
  starts_at time,
  ends_at time
);
insert into roster_test(number,expected,starts_at,ends_at) values
 ('TJ-986001','remote','09:00','18:00'),
 ('TJ-986002','full_day','09:00','18:00'),
 ('TJ-986003','morning','09:00','13:00'),
 ('TJ-986004','afternoon','13:00','17:00'),
 ('TJ-986005','unassigned',null,null),
 ('TJ-986006','afternoon',null,null);
insert into public.people(id,full_name)
select person_id,'가상 직원 '||number from roster_test;
insert into public.employees(id,person_id,employee_id,position_id,department_id,hired_on)
select f.id,f.person_id,f.number,p.id,d.id,date '2026-10-01'
from roster_test f
cross join (select id from public.positions where code='general_worker') p
cross join (select id from public.departments order by id limit 1) d;
insert into public.employee_remote_work_locations(employee_uuid,address,remote_enabled)
select id,'가상 재택 주소',true from roster_test where expected='remote';
insert into public.attendance_locations(code,name,latitude,longitude,radius_m)
values ('roster_test_site','가상 근무지',35,128,60);
insert into public.employee_work_terms(employee_uuid,effective_from,weekdays,starts_at,ends_at,location_id,reason,created_by)
select f.id,date '2026-10-01',array[1,2,3,4,5],f.starts_at,f.ends_at,l.id,'가상 근무시간',
 '98600000-0000-0000-0000-000000000001'
from roster_test f cross join public.attendance_locations l
where l.code='roster_test_site' and f.starts_at is not null;
insert into public.work_groups(department_id,name)
select department_id,'오후반' from public.employees where employee_id='TJ-986006'
on conflict (department_id,name) do update set active=true;
insert into public.work_group_employee_memberships(work_group_id,employee_uuid,start_date)
select g.id,e.id,date '2026-12-01'
from public.employees e join public.work_groups g on g.department_id=e.department_id and g.name='오후반'
where e.employee_id='TJ-986006';

select set_config('request.jwt.claim.sub','98600000-0000-0000-0000-000000000001',true);
select results_eq(
 $$select item->>'employee_id', item->>'roster_group'
 from jsonb_array_elements(public.get_attendance_admin_today(date '2026-12-02')->'rows') item
 join roster_test f on f.number=item->>'employee_id' order by f.number$$,
 $$select number,expected from roster_test order by number$$,
 'roster returns remote, assigned, scheduled and missing groups without guessing from punches');
select is(
 (select item->>'roster_group'
 from jsonb_array_elements(public.get_attendance_admin_today(date '2026-11-30')->'rows') item
 where item->>'employee_id'='TJ-986006'), 'unassigned','future membership does not apply to earlier dates');
select is(
 (select (item->>'position_order')::integer
 from jsonb_array_elements(public.get_attendance_admin_today(date '2026-12-02')->'rows') item
 where item->>'employee_id'='TJ-986001'),
 (select sort_order from public.positions where code='general_worker'), 'the trusted position rank is projected');
select ok(position('가상 재택 주소' in public.get_attendance_admin_today(date '2026-12-02')::text)=0,'the roster exposes no remote address');
select set_config('request.jwt.claim.sub','',true);
select throws_ok($$select public.get_attendance_admin_today(date '2026-12-02')$$,'42501','FORBIDDEN','the existing attendance grant is required');

select * from finish();
rollback;
