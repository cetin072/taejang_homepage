begin;

-- Operational matching data stays private. One worker has one current
-- assistant, and changes take effect on the Korean business date.
create table private.employee_support_assignments (
  worker_id uuid not null references public.employees(id),
  assistant_id uuid not null references public.employees(id),
  effective_from date not null,
  effective_until date,
  updated_by uuid not null references public.profiles(id),
  primary key(worker_id,effective_from),
  check(worker_id<>assistant_id),
  check(effective_until is null or effective_until>=effective_from)
);
create unique index employee_support_current_worker on private.employee_support_assignments(worker_id)
  where effective_until is null;
create index employee_support_assistant on private.employee_support_assignments(assistant_id,effective_from,effective_until);
alter table private.employee_support_assignments enable row level security;
revoke all on private.employee_support_assignments from public,anon,authenticated;

create function private.assert_employee_support_manager()
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.current_profile_is_active()
     or not ('operations_manager'=any(public.private_actual_role_codes()))
     or not public.current_user_has_role('operations_manager')
     or not public.private_actor_can('employee.view_all')
     or public.private_menu_denied('employee.manage')
     or exists(select 1 from public.role_simulation_modes where profile_id=auth.uid() and expires_at>now())
  then raise exception using errcode='42501',message='SUPPORT_ASSIGNMENT_FORBIDDEN'; end if;
end $$;

create function private.employee_support_roster(p_day date)
returns table(id uuid,name text,shift text,is_worker boolean,is_assistant boolean,concurrent boolean,attendance_required boolean)
language sql stable set search_path='' as $$
  select e.id,p.full_name,private.employee_work_shift(e.id,e.person_id,p_day),
    coalesce(d.is_disabled,false),coalesce(pos.code='work_assistant',false) or e.concurrent_work_assistant,
    e.concurrent_work_assistant,e.attendance_required
  from public.employees e join public.people p on p.id=e.person_id
  left join public.positions pos on pos.id=e.position_id
  left join private.employee_disability_info d on d.employee_uuid=e.id
  where e.employment_status='active' and e.archived_at is null and e.hired_on<=p_day
    and (e.departed_on is null or e.departed_on>=p_day)
    and coalesce(pos.code,'') not in ('ceo','executive_director','operations_manager','system_super_admin')
$$;

create function public.get_employee_support_assignments()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Seoul')::date;
begin
  perform private.assert_employee_support_manager();
  return (
    with roster as materialized (select * from private.employee_support_roster(today))
    select jsonb_build_object(
      'workers',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'shift',r.shift,
        'assistant_id',a.assistant_id,'assistant_name',p.full_name) order by r.shift,r.name,r.id)
        from roster r
        left join private.employee_support_assignments a on a.worker_id=r.id and a.effective_until is null
        left join public.employees e on e.id=a.assistant_id
        left join public.people p on p.id=e.person_id where r.is_worker),'[]'::jsonb),
      'assistants',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'shift',r.shift,
        'concurrent',r.concurrent) order by r.name,r.id) from roster r where r.is_assistant),'[]'::jsonb)
    )
  );
end $$;

create function public.save_employee_support_assignment(p_worker_id uuid,p_assistant_id uuid,p_expected_assistant_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Seoul')::date;
  previous private.employee_support_assignments%rowtype;
begin
  perform private.assert_employee_support_manager();
  -- Serialize edits so the three-person limit and stale check are atomic.
  perform pg_advisory_xact_lock(151626,1);
  if p_worker_id is null or p_worker_id=p_assistant_id
     or not exists(select 1 from private.employee_support_roster(today) where id=p_worker_id and is_worker)
     or (p_assistant_id is not null and not exists(
       select 1 from private.employee_support_roster(today) where id=p_assistant_id and is_assistant))
  then raise exception 'SUPPORT_ASSIGNMENT_INVALID'; end if;
  select * into previous from private.employee_support_assignments where worker_id=p_worker_id and effective_until is null;
  if previous.assistant_id is distinct from p_expected_assistant_id then
    raise exception using errcode='40001',message='SUPPORT_ASSIGNMENT_STALE';
  end if;
  if previous.assistant_id is not distinct from p_assistant_id then return public.get_employee_support_assignments(); end if;
  if p_assistant_id is not null and (
      select count(*) from private.employee_support_assignments a
      join private.employee_support_roster(today) r on r.id=a.worker_id and r.is_worker
      where a.assistant_id=p_assistant_id and a.effective_until is null and a.worker_id<>p_worker_id
  )>=3 then raise exception 'SUPPORT_ASSIGNMENT_LIMIT'; end if;
  -- Retain prior days; same-day corrections replace only today's mapping.
  delete from private.employee_support_assignments where worker_id=p_worker_id and effective_from=today and effective_until is null;
  update private.employee_support_assignments set effective_until=today-1 where worker_id=p_worker_id and effective_until is null;
  if p_assistant_id is not null then
    insert into private.employee_support_assignments(worker_id,assistant_id,effective_from,updated_by)
      values(p_worker_id,p_assistant_id,today,auth.uid());
  end if;
  perform public.private_append_audit(auth.uid(),'employee_support_assignment_saved','employee_support_assignment',p_worker_id::text,'success');
  return public.get_employee_support_assignments();
end $$;

-- Only approved leave affects these informational lines. No leave request,
-- entitlement, attendance or payroll record is created or amended here.
create function private.employee_support_briefing(p_day date)
returns jsonb language sql stable set search_path='' as $$
  with roster as materialized (select * from private.employee_support_roster(p_day)),
  matching as (
    select a.assistant_id,s.name,s.concurrent,s.shift,s.attendance_required,
      w.name as worker_name,l.portion,
      case when w.attendance_required then public.private_employee_schedule(w.id,p_day)->>'is_workday' end as working
    from private.employee_support_assignments a
    join roster s on s.id=a.assistant_id and s.is_assistant
    join roster w on w.id=a.worker_id and w.is_worker
    left join public.employee_leave_requests l on l.employee_uuid=w.id and w.attendance_required
      and l.work_date=p_day and l.status='approved'
    where a.effective_from<=p_day and (a.effective_until is null or a.effective_until>=p_day)
  ), grouped as (
    select assistant_id,name,shift,concurrent,attendance_required,
      count(*) filter(where working='true') as remaining,
      bool_and(coalesce(portion='full',working='false',false)) as no_support_work,
      string_agg(worker_name||case when portion='full' then ' 연차' else ' 반차' end,', ' order by worker_name)
        filter(where portion is not null) as leave_names
    from matching group by assistant_id,name,shift,concurrent,attendance_required
    having count(*) filter(where portion is not null)>0
  )
  select coalesce(jsonb_agg(
    format('근로지원인 %s — %s · %s',g.name,g.leave_names,
      case
        when own.portion='full' then '본인 연차 승인 완료'
        when own.portion is not null then '본인 반차 승인 · 지원 일정 확인'
        when g.no_support_work and g.concurrent then '지원 업무 없음 · 겸임 근무 확인'
        when g.no_support_work then '담당 직원 휴무 · 지원인 휴무 확인 필요'
        when g.remaining>0 then format('담당 직원 %s명 근무 · 지원 일정 확인',g.remaining)
        else '지원 일정 확인 필요'
      end) order by g.shift,g.name,g.assistant_id),'[]'::jsonb)
  from grouped g
  left join public.employee_leave_requests own on own.employee_uuid=g.assistant_id
    and own.work_date=p_day and own.status='approved';
$$;

revoke all on function private.assert_employee_support_manager(),private.employee_support_roster(date),
  private.employee_support_briefing(date) from public,anon,authenticated;
revoke all on function public.get_employee_support_assignments(),public.save_employee_support_assignment(uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.get_employee_support_assignments(),public.save_employee_support_assignment(uuid,uuid,uuid)
  to authenticated;

-- Preserve the generator identity and existing staff counts.
create or replace function private.daily_briefing_source(p_day date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
 day_start timestamptz := p_day::timestamp at time zone 'Asia/Seoul';
 next_start timestamptz := (p_day+1)::timestamp at time zone 'Asia/Seoul';
 window_end timestamptz := (p_day+8)::timestamp at time zone 'Asia/Seoul';
 issues text[] := '{}';
 is_workday boolean;
 headlines jsonb := '[]';
 today_events jsonb := '[]';
 future_events jsonb := '[]';
 work_status jsonb := '[]';
 routine_tasks jsonb := '[]';
 rules jsonb := '[]';
 missing integer;
begin
 begin
  is_workday := private.daily_briefing_workday(p_day);
 exception when others then issues := array_append(issues,'근무일 판정'); end;
 begin
  select coalesce(jsonb_agg(title order by priority desc,published desc,title),'[]') into headlines
  from (
   select distinct on (lower(regexp_replace(btrim(n.title),'[[:space:]]+',' ','g')))
    btrim(n.title) as title, case n.importance when 'urgent' then 2 else 1 end as priority,n.published_at as published
   from public.notices n
   where n.status='published' and n.archived_at is null and n.target_scope='company'
     and n.importance in ('urgent','important') and n.published_at<=now()
     and n.publish_start_at<next_start and coalesce(n.publish_end_at,'infinity')>=day_start
     and (n.effective_start_date is null or n.effective_start_date<=p_day)
     and (n.effective_end_date is null or n.effective_end_date>=p_day)
   order by lower(regexp_replace(btrim(n.title),'[[:space:]]+',' ','g')), priority desc,n.published_at desc,n.id
  ) n;
 exception when others then issues := array_append(issues,'중요 공지'); end;
 begin
  with events as (
   select s.title,s.starts_at,s.ends_at,s.all_day,s.revision_no>1 as changed
   from public.schedule_items s
   where s.status='published' and s.archived_at is null and s.target_scope='company'
     and s.starts_at<window_end and coalesce(s.ends_at,s.starts_at+interval '1 microsecond')>day_start
   union all
   select n.title,n.effective_start_date::timestamp at time zone 'Asia/Seoul',
     (coalesce(n.effective_end_date,n.effective_start_date)+1)::timestamp at time zone 'Asia/Seoul',true,n.version_no>1
   from public.notices n
   where n.status='published' and n.archived_at is null and n.target_scope='company'
     and n.published_at<=now() and n.publish_start_at<window_end and coalesce(n.publish_end_at,'infinity')>=day_start
     and n.notice_kind in ('working_hours','work_location','training','external_activity','holiday','transport')
     and n.effective_start_date<p_day+8 and coalesce(n.effective_end_date,n.effective_start_date)>=p_day
     and n.related_schedule_id is null
  ), dedup as (
   select distinct on (lower(regexp_replace(btrim(title),'[[:space:]]+',' ','g')),starts_at)
    btrim(title) as title, starts_at,ends_at,all_day,changed
   from events
   order by lower(regexp_replace(btrim(title),'[[:space:]]+',' ','g')),starts_at,changed desc,ends_at desc nulls last,all_day
  )
  select coalesce(jsonb_agg(
   concat(case when changed then '[변경] ' end,
          case when not all_day and starts_at>=day_start then to_char(starts_at at time zone 'Asia/Seoul','HH24:MI')||' ' end,title)
   order by changed desc,starts_at,title) filter(where starts_at<next_start),'[]'),
   coalesce(jsonb_agg(concat(to_char(starts_at at time zone 'Asia/Seoul','MM/DD'),' ',
     case when changed then '[변경] ' end,
     case when not all_day then to_char(starts_at at time zone 'Asia/Seoul','HH24:MI')||' ' end,title)
     order by changed desc,starts_at,title) filter(where starts_at>=next_start),'[]')
  into today_events,future_events from dedup;
 exception when others then issues := array_append(issues,'공용 일정'); end;
 begin
  with employee_days as materialized (
   select l.id is not null as on_leave,p.full_name as leave_name,
     d.is_disabled,
     public.private_employee_schedule(e.id,p_day) as schedule,
     private.employee_work_shift(e.id,e.person_id,p_day) as shift
   from public.employees e
   left join private.employee_disability_info d on d.employee_uuid=e.id
   left join public.employee_leave_requests l on l.employee_uuid=e.id and l.work_date=p_day and l.status='approved'
   left join public.people p on p.id=e.person_id and l.id is not null
   where e.attendance_required and e.archived_at is null and e.employment_status='active' and e.hired_on<=p_day
     and (e.departed_on is null or e.departed_on>=p_day)
     and not exists (
       select 1 from public.positions position
       where position.id=e.position_id and position.code in ('ceo','executive_director')
     )
  ), shifts as (
   select shift,count(*) filter(where is_disabled and schedule->>'is_workday'='true') as disabled_working,
     count(*) filter(where on_leave) as leave_count,
     string_agg(leave_name, ', ' order by leave_name) as leave_names
   from employee_days
   where on_leave or (is_disabled and schedule->>'is_workday'='true')
   group by shift
  ), display_shifts as (
   select shift,disabled_working,leave_count,leave_names from shifts
   union all
   select expected.shift,0,0,null from (values ('오전반'),('오후반')) expected(shift)
   where is_workday and not exists(select 1 from shifts where shifts.shift=expected.shift)
  )
  select coalesce((select jsonb_agg(format('%s — 장애인 %s명 · %s',
   shift,disabled_working,
   case when leave_count=0 then '연차 없음' else format('연차 %s명 (%s)',leave_count,leave_names) end)
   order by case shift when '오전반' then 1 when '오후반' then 2 else 3 end) from display_shifts),'[]'),
   (select count(*) from employee_days where schedule->>'configured' is distinct from 'true')
  into work_status,missing;
  if is_workday and missing>0 then issues := array_append(issues,format('근무조건 미등록 %s명',missing)); end if;
 exception when others then issues := array_append(issues,'근무·연차'); end;
 begin
  with applicable as (
   select r.value,r.ordinality from public.daily_briefing_settings settings
   cross join lateral jsonb_array_elements(settings.rules) with ordinality r
   where (r.value->>'active')::boolean
     and coalesce((r.value->>'from')::date,p_day)<=p_day
     and coalesce((r.value->>'until')::date,p_day)>=p_day
     and case r.value->>'frequency'
       when 'workday' then is_workday
       when 'weekly' then (r.value->'weekdays') @> jsonb_build_array(extract(isodow from p_day)::int)
       when 'monthly' then (r.value->>'month_day')::int=extract(day from p_day)::int
       else true end
  ), lines as (
   select value->>'kind' as kind,
    concat(case when value->>'audience'<>'전체' then (value->>'audience')||' — ' end,value->>'text') as line,
    (value->>'order')::int as sort_order,ordinality from applicable
  ), unique_lines as (
   select distinct on (kind,line) kind,line,sort_order,ordinality from lines order by kind,line,sort_order,ordinality
  )
  select coalesce(jsonb_agg(line order by sort_order,ordinality) filter(where kind='task'),'[]'),
         coalesce(jsonb_agg(line order by sort_order,ordinality) filter(where kind='rule'),'[]')
  into routine_tasks,rules from unique_lines;
 exception when others then issues := array_append(issues,'반복 설정'); end;
 begin
  work_status := work_status || private.employee_support_briefing(p_day);
 exception when others then issues := array_append(issues,'근로지원인 연계'); end;
 return jsonb_build_object('is_workday',is_workday,'issues',to_jsonb(issues),
   'sections',jsonb_build_object(
     'headlines',headlines,'work',today_events||coalesce((
       select jsonb_agg(task.line order by task.ordinality)
       from jsonb_array_elements_text(routine_tasks) with ordinality task(line,ordinality)
       where not exists(select 1 from jsonb_array_elements_text(today_events) e(line)
         where lower(regexp_replace(e.line,'^(\[변경\] )?([0-9]{2}:[0-9]{2} )?','','g'))
           = lower(regexp_replace(task.line,'^(오전반|오후반) — ','')))
     ),'[]'),'staff',work_status,'upcoming',future_events,'rules',rules));
end $$;
revoke all on function private.daily_briefing_source(date) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
