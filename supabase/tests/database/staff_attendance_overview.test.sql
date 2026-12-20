begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
set local timezone='Asia/Seoul';
select ok(not has_function_privilege('anon','public.get_staff_attendance_overview()','execute'),'no anonymous reads');
select throws_ok($$select public.get_staff_attendance_overview()$$,'42501','FORBIDDEN','no actor');

insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
values ('98740000-0000-0000-0000-000000000001','overview@example.test','{}','{}');
update public.profiles set account_status='active',approved_at=now()
where id='98740000-0000-0000-0000-000000000001';
select set_config('request.jwt.claim.sub','98740000-0000-0000-0000-000000000001',true);
select throws_ok($$select public.get_staff_attendance_overview()$$,'42501','FORBIDDEN','ordinary active account');
insert into public.profile_roles(profile_id,role_id,granted_by)
select auth.uid(),id,auth.uid() from public.roles where code='operations_manager';

create temporary table overview_fixture (n int, person uuid default gen_random_uuid(), employee uuid default gen_random_uuid());
insert into overview_fixture(n) select generate_series(1,7);
insert into public.people(id,full_name) select person,'가상출근부'||n from overview_fixture;
insert into public.employees(id,person_id,employee_id,position_id,department_id,hired_on,attendance_required)
select employee,person,'TJ-98740'||n,p.id,d.id,current_date-1,n<>7
from overview_fixture cross join (select id from public.positions where code='general_worker') p
cross join (select id from public.departments order by id limit 1) d;
insert into public.attendance_calendar_overrides(work_date,is_workday,reason) values(current_date,true,'가상 근무일')
on conflict(work_date) do update set is_workday=true;
insert into public.attendance_locations(code,name,latitude,longitude,radius_m)
values ('overview_site','가상 근무지',35,128,60);
insert into public.employee_work_terms(employee_uuid,effective_from,weekdays,starts_at,ends_at,location_id,reason,created_by)
select employee,current_date-1,array[1,2,3,4,5,6,7],time '09:00',time '13:00',l.id,'가상 근무시간',auth.uid()
from overview_fixture cross join public.attendance_locations l where l.code='overview_site' and n<>6;
insert into public.attendance_corrections(employee_uuid,work_date,event_type,action,corrected_event_at,reason,created_by)
select employee,current_date,kind,'set_time',current_date+t,'외부 비공개 사유',auth.uid()
from overview_fixture cross join (values ('clock_in',time '09:00'),('clock_out',time '13:00')) v(kind,t)
where n=1 or (n=2 and kind='clock_in');
insert into public.employee_leave_requests(id,employee_uuid,work_date,portion,units,term_id,leave_minutes,status,submitted_by)
select gen_random_uuid(),employee,current_date,case n when 3 then 'full' else 'first_half' end,
 case n when 3 then 1 else 0.5 end,t.id,case n when 3 then 240 else 120 end,'approved',auth.uid()
from overview_fixture join public.employee_work_terms t on t.employee_uuid=employee where n in (3,4);
insert into public.employee_days_off(employee_uuid,work_date,reason,created_by)
select employee,current_date,'개인 휴무일',auth.uid() from overview_fixture where n=5;

create temporary table overview_response as
select item from jsonb_array_elements(public.get_staff_attendance_overview()->'rows') item
where item->>'name' like '가상출근부%';
select results_eq(
 $$select item->>'state' from overview_response order by item->>'name'$$,
 $$values ('finished'),('working'),('leave'),(case when localtime>=time '11:05' then 'missing' else 'waiting' end),
 ('off'),('review')$$,'one state per subject, adjusted shift, leave, personal day off, unconfigured and excluded');
select is((select (item->>'start')::timestamptz::time from overview_response where item->>'name'='가상출근부4'),
 time '11:00','first half shifts the expected start');
select ok(not exists(select 1 from overview_response
 where (item - array['name','group','state','portion','start','in','out']) <> '{}'::jsonb
 or item::text like '%외부 비공개%'),'no IDs, notes or locations');
select * from finish();
rollback;
