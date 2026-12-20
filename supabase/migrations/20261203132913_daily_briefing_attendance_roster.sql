begin;

-- Limit the roster to attendance subjects and name approved leave users only.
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
     exists(select 1 from private.employee_disability_info d where d.employee_uuid=e.id) as disability_registered,
     public.private_employee_schedule(e.id,p_day) as schedule,
     case
       when grouped.name in ('오전반','오후반') then grouped.name
       when t.starts_at<time '12:00' then '오전반'
       when t.starts_at>=time '12:00' then '오후반'
       else '근무반 미지정'
     end as shift
   from public.employees e
   left join lateral (select (public.private_work_terms(e.id,p_day)).starts_at) t on true
   left join lateral (
    select g.name from public.account_person_links a
    join public.work_group_members m on m.profile_id=a.profile_id and m.member_type='worker'
    join public.work_groups g on g.id=m.work_group_id and g.active and g.name in ('오전반','오후반')
    where a.person_id=e.person_id and a.revoked_at is null and m.start_date<=p_day
      and (m.end_date is null or m.end_date>=p_day)
    order by m.start_date desc,g.sort_order,g.id limit 1
   ) grouped on true
   left join public.employee_leave_requests l on l.employee_uuid=e.id and l.work_date=p_day and l.status='approved'
   left join public.people p on p.id=e.person_id and l.id is not null
   where e.attendance_required and e.archived_at is null and e.employment_status='active' and e.hired_on<=p_day
     and (e.departed_on is null or e.departed_on>=p_day)
     and not exists (
       select 1 from public.positions position
       where position.id=e.position_id and position.code in ('ceo','executive_director')
     )
  ), shifts as (
   select shift,count(*) filter(where schedule->>'is_workday'='true') as working,
     count(*) filter(where schedule->>'is_workday'='true' and disability_registered) as registered_working,
     count(*) filter(where on_leave) as leave_count,
     string_agg(leave_name, ', ' order by leave_name) as leave_names
   from employee_days
   where on_leave or schedule->>'is_workday'='true'
   group by shift
  ), display_shifts as (
   select shift,working,registered_working,leave_count,leave_names from shifts
   union all
   select expected.shift,0,0,0,null from (values ('오전반'),('오후반')) expected(shift)
   where is_workday and not exists(select 1 from shifts where shifts.shift=expected.shift)
  )
  select coalesce((select jsonb_agg(format('%s — 장애인 %s명 · 비장애인(미등록) %s명 · %s',
   shift,registered_working,working-registered_working,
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

commit;
