begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Run the year guard on the same synthetic day as the briefing. The final
-- rollback restores its original clock together with the fixture rows.
do $fixture$
begin
  execute replace(pg_get_functiondef('public.private_guard_employee_leave_year()'::regprocedure),
    $clock$(now() at time zone 'Asia/Seoul')::date$clock$, $clock$date '2099-11-23'$clock$);
end $fixture$;

insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
values ('98010000-0000-4000-8000-000000000001','briefing-manager@example.test','{}','{}'),
 ('98010000-0000-4000-8000-000000000002','briefing-lead@example.test','{}','{}'),
 ('98010000-0000-4000-8000-000000000003','briefing-worker@example.test','{}','{}');
update public.profiles set account_status='active',approved_at=now() where id::text like '98010000-%';
insert into public.profile_roles(profile_id,role_id,granted_by)
select actors.id,r.id,'98010000-0000-4000-8000-000000000001'
from (values ('98010000-0000-4000-8000-000000000001'::uuid,'operations_manager'),
 ('98010000-0000-4000-8000-000000000002'::uuid,'promotion_lead'),
 ('98010000-0000-4000-8000-000000000003'::uuid,'general_worker')) actors(id,code)
join public.roles r using (code);

insert into public.people(id,full_name) values ('98010000-0000-4000-8000-000000000004','가상 오전반 등록');
insert into public.employees(id,person_id,employee_id,position_id,hired_on,attendance_required)
select '98010000-0000-4000-8000-000000000005','98010000-0000-4000-8000-000000000004','TJ-980105',id,'2026-01-01',true
from public.positions where code='general_worker';
insert into public.employee_work_terms(employee_uuid,effective_from,weekdays,starts_at,ends_at,location_id,reason,created_by)
select '98010000-0000-4000-8000-000000000005','2026-01-01',array[1,2,3,4,5],'09:00','13:00',id,'테스트 근무조건','98010000-0000-4000-8000-000000000001'
from public.attendance_locations where code='taejang_main';

insert into public.people(id,full_name) values
 ('98010000-0000-4000-8000-000000000008','가상 오전반 미등록'),
 ('98010000-0000-4000-8000-000000000009','가상 오후반 등록'),
 ('98010000-0000-4000-8000-000000000010','가상 오후반 미등록'),
 ('98010000-0000-4000-8000-000000000014','가상 비근태 대상'),
 ('98010000-0000-4000-8000-000000000015','가상 대표이사'),
 ('98010000-0000-4000-8000-000000000016','가상 전무이사');
insert into public.employees(id,person_id,employee_id,position_id,hired_on,attendance_required)
select fixture.id,fixture.person_id,fixture.employee_id,position.id,'2026-01-01',fixture.attendance_required
from (values
 ('98010000-0000-4000-8000-000000000011'::uuid,'98010000-0000-4000-8000-000000000008'::uuid,'TJ-980111','general_worker',true),
 ('98010000-0000-4000-8000-000000000012'::uuid,'98010000-0000-4000-8000-000000000009'::uuid,'TJ-980112','general_worker',true),
 ('98010000-0000-4000-8000-000000000013'::uuid,'98010000-0000-4000-8000-000000000010'::uuid,'TJ-980113','general_worker',true),
 ('98010000-0000-4000-8000-000000000017'::uuid,'98010000-0000-4000-8000-000000000014'::uuid,'TJ-980117','general_worker',false),
 ('98010000-0000-4000-8000-000000000018'::uuid,'98010000-0000-4000-8000-000000000015'::uuid,'TJ-980118','ceo',true),
 ('98010000-0000-4000-8000-000000000019'::uuid,'98010000-0000-4000-8000-000000000016'::uuid,'TJ-980119','executive_director',true)
) fixture(id,person_id,employee_id,position_code,attendance_required)
join public.positions position on position.code=fixture.position_code;
insert into public.employee_work_terms(employee_uuid,effective_from,weekdays,starts_at,ends_at,location_id,reason,created_by)
select fixture.id,'2026-01-01',array[1,2,3,4,5],fixture.starts,fixture.ends,location.id,
 '테스트 근무조건','98010000-0000-4000-8000-000000000001'
from (values
 ('98010000-0000-4000-8000-000000000011'::uuid,time '09:00',time '13:00'),
 ('98010000-0000-4000-8000-000000000012'::uuid,time '13:00',time '17:00'),
 ('98010000-0000-4000-8000-000000000013'::uuid,time '13:00',time '17:00'),
 ('98010000-0000-4000-8000-000000000017'::uuid,time '09:00',time '13:00'),
 ('98010000-0000-4000-8000-000000000018'::uuid,time '09:00',time '13:00'),
 ('98010000-0000-4000-8000-000000000019'::uuid,time '13:00',time '17:00')
) fixture(id,starts,ends)
cross join public.attendance_locations location where location.code='taejang_main';
insert into private.employee_disability_info(employee_uuid,degree,disability_type) values
 ('98010000-0000-4000-8000-000000000005','severe','지체'),
 ('98010000-0000-4000-8000-000000000012','mild','청각');
insert into private.employee_disability_info(employee_uuid,is_disabled)
values ('98010000-0000-4000-8000-000000000011',false);


insert into public.employee_leave_requests(id,employee_uuid,work_date,portion,units,term_id,leave_minutes,status,submitted_by,decided_by,decided_at)
select fixture.request_id,terms.employee_uuid,'2099-11-23',fixture.portion,fixture.units,terms.id,fixture.minutes,
 fixture.status,'98010000-0000-4000-8000-000000000003',
 case when fixture.status='approved' then '98010000-0000-4000-8000-000000000002'::uuid end,
 case when fixture.status='approved' then now() end
from (values
 ('98010000-0000-4000-8000-000000000020'::uuid,'98010000-0000-4000-8000-000000000013'::uuid,'pending','full',1,240),
 ('98010000-0000-4000-8000-000000000021'::uuid,'98010000-0000-4000-8000-000000000019'::uuid,'approved','first_half',0.5,120)
) fixture(request_id,employee_uuid,status,portion,units,minutes)
join public.employee_work_terms terms on terms.employee_uuid=fixture.employee_uuid;

insert into public.schedule_items(schedule_type,title,starts_at,easy_text,target_scope,target_profile_id,status,change_reason,created_by,updated_by)
select 'work',events.title,events.starts,'테스트 일정',events.scope::public.today_target_scope,events.target,
 'published','테스트 일정','98010000-0000-4000-8000-000000000001','98010000-0000-4000-8000-000000000001'
from (values ('환경정비','2099-11-23 10:00+09'::timestamptz,'company',null::uuid),
 ('환경정비','2099-11-23 10:00+09'::timestamptz,'company',null::uuid),
 ('비공개 일정','2099-11-23 11:00+09'::timestamptz,'profile','98010000-0000-4000-8000-000000000003'::uuid),
 ('안전교육','2099-11-30 13:00+09'::timestamptz,'company',null::uuid),
 ('다음 범위','2099-12-01 13:00+09'::timestamptz,'company',null::uuid)) events(title,starts,scope,target);
insert into public.notices(notice_kind,importance,title,body_easy,publish_start_at,effective_start_date,
 target_scope,status,published_at,change_reason,created_by,updated_by)
values ('safety','urgent','안전 확인','비공개 본문은 전달하지 않습니다.',now(),'2099-11-23','company',
 'published',now(),'테스트 공지','98010000-0000-4000-8000-000000000001','98010000-0000-4000-8000-000000000001');

select ok(not has_function_privilege('anon','public.get_daily_briefing(date)','EXECUTE'),'anon cannot read briefing');
select ok(not has_table_privilege('authenticated','public.daily_briefings','SELECT'),'briefing is RPC-only');
select ok(not has_function_privilege('authenticated','private.daily_briefing_source(date)','EXECUTE'),'the source reader is private');
select ok(not has_function_privilege('authenticated','private.run_daily_briefing(timestamptz)','EXECUTE'),'Cron is not a browser entry');
select ok(exists(select 1 from cron.job where jobname='taejang-daily-briefing' and active),'Cron calls the canonical generator');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000003',true);
select throws_ok($$select public.get_daily_briefing('2099-11-23')$$,'42501','BRIEFING_FORBIDDEN','worker cannot read briefing');

select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000001',true);
select is(public.get_daily_briefing_settings()->>'generate_at','07:30:00','default automatic generation is 07:30 KST');
select public.save_daily_briefing_settings(1,true,'07:30','08:30','08:40','[
 {"kind":"task","frequency":"weekly","weekdays":[1],"text":"환경정비","active":true,"audience":"전체","order":1},
 {"kind":"rule","frequency":"weekly","weekdays":[1],"text":"사원증","active":true,"audience":"오전반","order":2},
 {"kind":"rule","frequency":"weekly","weekdays":[2],"text":"화요일 수칙","active":true,"audience":"전체","order":3}
]');
insert into public.employee_days_off(work_date,reason,created_by)
values ('2099-11-24','회사 휴무','98010000-0000-4000-8000-000000000001');
select is(private.run_daily_briefing('2099-11-24 07:30+09'),false,'skip company closure');
select is(private.run_daily_briefing('2099-11-23 07:29+09'),false,'KST before the configured time');
select is(private.run_daily_briefing('2099-11-23 07:30+09'),true,'KST scheduled creation');
select is(private.run_daily_briefing('2099-11-23 07:31+09'),false,'repeat does not overwrite draft');
select is(public.save_daily_briefing_settings(2,true,'07:45','08:30','08:40',
 public.get_daily_briefing_settings()->'rules')->>'generate_at','07:45:00','operations can change the generation time');
select is(private.run_daily_briefing('2099-11-30 07:44+09'),false,'scheduler honors the changed time');
select is(private.run_daily_briefing('2099-11-30 07:45+09'),true,'scheduler uses the saved time');

select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000002',true);
select is((public.get_daily_briefing('2099-11-23') #> '{briefing,source,sections,work}'),'["10:00 환경정비"]'::jsonb,'company work deduplicates and excludes private schedule');
select is((public.get_daily_briefing('2099-11-23') #> '{briefing,source,sections,upcoming}'),'["11/30 13:00 안전교육"]'::jsonb,'future interval includes seven full days');
select is((public.get_daily_briefing('2099-11-23') #> '{briefing,source,sections,headlines}'),'["안전 확인"]'::jsonb,'important notice contributes title only');
select is((public.get_daily_briefing('2099-11-23') #> '{briefing,source,sections,rules}'),'["오전반 — 사원증"]'::jsonb,'weekday and target applied');
select is((public.get_daily_briefing('2099-11-23') #> '{briefing,source,sections,staff}'),
 '["오전반 — 장애인 1명 · 연차 없음","오후반 — 장애인 1명 · 연차 없음"]'::jsonb,
 'working headcounts only show employees registered as disabled; leave excludes executives and pending requests');
select throws_ok($$select public.save_daily_briefing_settings(3,true,'07:31','08:30','08:40','[]')$$,
 '42501','BRIEFING_SCHEDULE_FORBIDDEN','lead cannot change the server schedule');

insert into public.employee_leave_requests(id,employee_uuid,work_date,portion,units,term_id,leave_minutes,status,submitted_by,decided_by,decided_at)
select '98010000-0000-4000-8000-000000000006',employee_uuid,'2099-11-23','full',1,id,240,'approved',
 '98010000-0000-4000-8000-000000000003','98010000-0000-4000-8000-000000000002',now()
from public.employee_work_terms where employee_uuid='98010000-0000-4000-8000-000000000005';

create function pg_temp.briefing_write(p_action text, p_edits jsonb default '{}') returns jsonb language sql as $$
 select public.write_daily_briefing(work_date,version,updated_at,p_action,p_edits,'{}','가상 특이사항')
 from public.daily_briefings where work_date='2099-11-23' order by version desc limit 1
$$;
select throws_ok($$select pg_temp.briefing_write('confirm')$$,'P0001','BRIEFING_SOURCE_CHANGED','changed sources require refresh');
select is(pg_temp.briefing_write('refresh','{"work":"수동 편집"}') #>> '{briefing,source,sections,staff,0}',
 '오전반 — 장애인 0명 · 연차 1명 (가상 오전반 등록)',
 'approved full-day leave shows the name and removes the employee from working headcounts');
update public.employees set attendance_required=false where id='98010000-0000-4000-8000-000000000005';
select is(pg_temp.briefing_write('refresh','{"work":"수동 편집"}') #>> '{briefing,source,sections,staff,0}',
 '오전반 — 장애인 0명 · 연차 없음','removing attendance duty also removes the approved leave name from the briefing');
update public.employees set attendance_required=true where id='98010000-0000-4000-8000-000000000005';
update public.employee_leave_requests set status='cancelled' where id='98010000-0000-4000-8000-000000000006';
select is(pg_temp.briefing_write('refresh','{"work":"수동 편집"}') #>> '{briefing,source,sections,staff,0}',
 '오전반 — 장애인 1명 · 연차 없음','cancelled leave restores the registered employee to working headcounts');
select is(pg_temp.briefing_write('confirm','{"work":"수동 편집"}') #>> '{briefing,edits,work}','수동 편집','manual edit confirmed');
update public.schedule_items set title='변경된 일정' where title='환경정비' and target_scope='company';
select is(public.get_daily_briefing_version('2099-11-23',1) #> '{source,sections,work}',
 '["10:00 환경정비"]'::jsonb,'source changes never rewrite confirmed version');
select is(pg_temp.briefing_write('revise') #>> '{briefing,version}','2','new revision preserves original');
select public.record_daily_briefing_delivery('98010000-0000-4000-8000-000000000007','2099-11-23',1,'share_requested');
select public.record_daily_briefing_delivery('98010000-0000-4000-8000-000000000007','2099-11-23',1,'share_requested');
select is((select count(*)::integer from public.daily_briefing_deliveries where work_date='2099-11-23'),1,'delivery retry is idempotent');
select is(public.get_daily_briefing_version('2099-11-23',1) #>> '{deliveries,0,action}','share_requested','share is recorded as request');

-- Support matching is private and does not mutate leave or attendance.
insert into public.people(id,full_name) values ('98010000-0000-4000-8000-000000000030','가상 근로지원인');
insert into public.employees(id,person_id,employee_id,position_id,hired_on,attendance_required)
select '98010000-0000-4000-8000-000000000031','98010000-0000-4000-8000-000000000030','TJ-980131',id,'2026-01-01',true
from public.positions where code='work_assistant';
insert into public.employee_work_terms(employee_uuid,effective_from,weekdays,starts_at,ends_at,location_id,reason,created_by)
select '98010000-0000-4000-8000-000000000031','2026-01-01',array[1,2,3,4,5],'09:00','17:00',id,'테스트 근무조건','98010000-0000-4000-8000-000000000001'
from public.attendance_locations where code='taejang_main';
select ok(not has_table_privilege('authenticated','private.employee_support_assignments','SELECT'),'assignment data is RPC-only');
select ok(not has_function_privilege('anon','public.get_employee_support_assignments()','EXECUTE'),'anonymous assignment read denied');
select ok(not has_function_privilege('authenticated','private.employee_support_briefing(date)','EXECUTE'),'support narrative is not a public endpoint');
select throws_ok($$select public.get_employee_support_assignments()$$,'42501','SUPPORT_ASSIGNMENT_FORBIDDEN','lead cannot read the full matching directory');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000003',true);
select throws_ok($$select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000005','98010000-0000-4000-8000-000000000031',null)$$,'42501','SUPPORT_ASSIGNMENT_FORBIDDEN','worker cannot assign support');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000001',true);
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000005','98010000-0000-4000-8000-000000000031',null);
select is((select assistant_id::text from private.employee_support_assignments where worker_id='98010000-0000-4000-8000-000000000005' and effective_until is null),
 '98010000-0000-4000-8000-000000000031','one-to-one saved');
select throws_ok($$select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000005',null,null)$$,'40001','SUPPORT_ASSIGNMENT_STALE','stale edits cannot overwrite');
select throws_ok($$select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000011','98010000-0000-4000-8000-000000000031',null)$$,'P0001','SUPPORT_ASSIGNMENT_INVALID','non-disabled target rejected');
update public.employee_leave_requests set status='approved' where id='98010000-0000-4000-8000-000000000006';
select ok(private.employee_support_briefing('2099-11-23')::text like '%가상 근로지원인%가상 오전반 등록 연차%휴무 확인 필요%','all supported workers absent prompts review rather than creating leave');
select ok(not exists(select 1 from public.employee_leave_requests where employee_uuid='98010000-0000-4000-8000-000000000031'),'supporter leave stays unmodified');
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000012','98010000-0000-4000-8000-000000000031',null);
select ok((private.daily_briefing_source('2099-11-23')#>>'{sections,staff}') like '%근로지원인 가상 근로지원인%담당 직원 1명 근무%', 'one-to-many remaining support work appears in the canonical briefing');
update public.employee_leave_requests set portion='first_half',units=.5,leave_minutes=120 where id='98010000-0000-4000-8000-000000000006';
select ok(private.employee_support_briefing('2099-11-23')::text like '%반차%지원 일정 확인%', 'half day never implies full absence');
update public.employee_leave_requests set status='cancelled' where id='98010000-0000-4000-8000-000000000006';
select is(private.employee_support_briefing('2099-11-23'),'[]'::jsonb,'cancelled leave does not produce a support alert');
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000012',null,'98010000-0000-4000-8000-000000000031');
select ok(not exists(select 1 from private.employee_support_assignments where worker_id='98010000-0000-4000-8000-000000000012' and effective_until is null),'unassign current mapping');
select is(public.get_daily_briefing_version('2099-11-23',1) #> '{source,sections,staff}',
 '["오전반 — 장애인 1명 · 연차 없음","오후반 — 장애인 1명 · 연차 없음"]'::jsonb,'confirmed past briefing is unchanged');

-- Assign a third worker and reject a fourth without losing previous links.
update private.employee_disability_info set is_disabled=true,degree='mild',disability_type='청각' where employee_uuid='98010000-0000-4000-8000-000000000011';
insert into private.employee_disability_info(employee_uuid,degree,disability_type)
values ('98010000-0000-4000-8000-000000000013','mild','청각');
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000012','98010000-0000-4000-8000-000000000031',null);
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000011','98010000-0000-4000-8000-000000000031',null);
select throws_ok($$select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000013','98010000-0000-4000-8000-000000000031',null)$$,'P0001','SUPPORT_ASSIGNMENT_LIMIT','fourth assignment rejected');
select is((select count(*)::integer from private.employee_support_assignments where assistant_id='98010000-0000-4000-8000-000000000031' and effective_until is null),3,'existing three assignments preserved');
select ok(exists(select 1 from public.menu_authority_catalog where menu_key='employee.support_assignments' and not adapter_ready),'matching adapter requires separate activation');
update public.menu_authority_catalog set adapter_ready=true where menu_key='employee.support_assignments';
-- The narrow personal grant does not expand any capability bundle.
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000002',true);
create temporary table before_support_grant as select public.private_actor_capabilities() as codes;
select throws_ok($$select public.get_employee_support_assignments()$$,'42501','SUPPORT_ASSIGNMENT_FORBIDDEN','ungranted lead still denied');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000001',true);
select is(public.set_profile_menu_authority('98010000-0000-4000-8000-000000000002','employee.support_assignments',true,0,'가상 담당자 승인')->>'ok','true','operations manager grants narrow menu');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000002',true);
select is(public.private_actor_capabilities(),(select codes from before_support_grant),'no extra capabilities granted');
select ok(jsonb_array_length(public.get_employee_support_assignments()->'workers')>=3,'authorized lead reads the matching roster');
select ok(not ((public.get_employee_support_assignments()->'workers'->0) ?| array['degree','disability_type','resident_number','salary']),'matching response excludes detailed disability and HR data');
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000012',null,'98010000-0000-4000-8000-000000000031');
select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000012','98010000-0000-4000-8000-000000000031',null);
select ok(not has_table_privilege('authenticated','private.erp_update_receipts','SELECT'),'update receipts are RPC-only');
select ok(not has_function_privilege('anon','public.acknowledge_erp_update(text,boolean)','EXECUTE'),'anonymous receipt writes denied');
select is(public.get_erp_update_status(array['20261221-support-matching'],false)->'own','[]'::jsonb,'new reader has no previous receipt');
select is(public.acknowledge_erp_update('20261221-support-matching',false)->>'key','20261221-support-matching','lead acknowledges own update');
select ok(public.acknowledge_erp_update('20261221-support-matching',true)->>'completed_at' is not null,'completion report can be recorded');
select ok(public.acknowledge_erp_update('20261221-support-matching',false)->>'completed_at' is not null,'acknowledging again preserves completion');
select throws_ok($$select public.get_erp_update_status(array['20261221-support-matching'],true)$$,'42501','ERP_UPDATE_FORBIDDEN','lead cannot see team receipts');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000003',true);
select throws_ok($$select public.get_erp_update_status(array['20261221-support-matching'],false)$$,'42501','ERP_UPDATE_FORBIDDEN','non-ERP worker cannot read');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000001',true);
select is(public.get_erp_update_status(array['20261221-support-matching'],false)->'own','[]'::jsonb,'manager has distinct own receipt');
select ok(exists(select 1 from jsonb_array_elements(public.get_erp_update_status(array['20261221-support-matching'],true)->'team') p
 where p->>'id'='98010000-0000-4000-8000-000000000002' and p->'receipts'->0->>'completed_at' is not null),'manager views team completion');
select is(public.set_profile_menu_authority('98010000-0000-4000-8000-000000000002','employee.support_assignments',false,1,'가상 권한 회수')->>'ok','true','narrow grant revoked');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000002',true);
select throws_ok($$select public.get_employee_support_assignments()$$,'42501','SUPPORT_ASSIGNMENT_FORBIDDEN','revoked lead cannot read');
select throws_ok($$select public.save_employee_support_assignment('98010000-0000-4000-8000-000000000012',null,'98010000-0000-4000-8000-000000000031')$$,'42501','SUPPORT_ASSIGNMENT_FORBIDDEN','revoked lead cannot save');
select set_config('request.jwt.claim.sub','98010000-0000-4000-8000-000000000001',true);
select is((select count(*)::integer from private.employee_support_assignments where assistant_id='98010000-0000-4000-8000-000000000031' and effective_until is null),3,'revocation does not alter saved mappings');
select * from finish();
rollback;
