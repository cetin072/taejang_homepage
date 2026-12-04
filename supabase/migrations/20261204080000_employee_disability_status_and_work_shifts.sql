begin;

-- Existing rows are registrations. Absence of a row continues to mean unknown.
alter table private.employee_disability_info
  add column is_disabled boolean not null default true,
  alter column degree drop not null,
  alter column disability_type drop not null,
  add constraint employee_disability_status_details check (
    (is_disabled and degree is not null and disability_type is not null)
    or (not is_disabled and degree is null and disability_type is null)
  );

create or replace function public.get_employee_disability_info(p_employee_uuid uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry private.employee_disability_info%rowtype;
begin
  perform private.require_employee_disability_access(p_employee_uuid);
  select * into entry from private.employee_disability_info where employee_uuid = p_employee_uuid;
  perform public.private_append_audit(auth.uid(), 'employee_disability_viewed', 'employee_sensitive_info', p_employee_uuid::text, 'success');
  return jsonb_build_object('is_disabled', entry.is_disabled, 'degree', entry.degree, 'disability_type', entry.disability_type,
    'revision', coalesce(entry.revision, 0), 'types', private.employee_disability_types());
end;
$$;

create function public.save_employee_disability_status(
  p_employee_uuid uuid, p_is_disabled boolean, p_degree text, p_disability_type text, p_expected_revision integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry private.employee_disability_info%rowtype;
begin
  perform private.require_employee_disability_access(p_employee_uuid);
  if p_is_disabled is null or p_expected_revision is null or p_expected_revision < 0
    or (p_is_disabled and (p_degree is null or p_degree not in ('severe', 'mild')
      or p_disability_type is null or not (p_disability_type = any(private.employee_disability_types()))))
    or (not p_is_disabled and (p_degree is not null or p_disability_type is not null))
  then
    raise exception using errcode = '22023', message = 'EMPLOYEE_DISABILITY_INVALID';
  end if;
  -- The existing access guard locks the employee for the duration of the save.
  select * into entry from private.employee_disability_info where employee_uuid = p_employee_uuid;
  if coalesce(entry.revision, 0) <> p_expected_revision then
    raise exception using errcode = '40001', message = 'EMPLOYEE_DISABILITY_CONFLICT';
  end if;
  insert into private.employee_disability_info as existing (employee_uuid, is_disabled, degree, disability_type)
    values (p_employee_uuid, p_is_disabled, p_degree, p_disability_type)
    on conflict (employee_uuid) do update set is_disabled = excluded.is_disabled, degree = excluded.degree,
      disability_type = excluded.disability_type, revision = existing.revision + 1
    returning * into entry;
  perform public.private_append_audit(auth.uid(), 'employee_disability_saved', 'employee_sensitive_info', p_employee_uuid::text, 'success');
  return jsonb_build_object('is_disabled', entry.is_disabled, 'degree', entry.degree, 'disability_type', entry.disability_type, 'revision', entry.revision);
end;
$$;

-- Keep existing clients and their permission checks on the same writer.
create or replace function public.save_employee_disability_info(
  p_employee_uuid uuid, p_degree text, p_disability_type text, p_expected_revision integer
) returns jsonb language sql security definer set search_path = '' as $$
  select public.save_employee_disability_status(p_employee_uuid,true,p_degree,p_disability_type,p_expected_revision);
$$;

revoke all on function public.save_employee_disability_status(uuid,boolean,text,text,integer) from public,anon,authenticated;
grant execute on function public.save_employee_disability_status(uuid,boolean,text,text,integer) to authenticated;

create function private.employee_work_shift(p_employee uuid,p_person uuid,p_day date)
returns text language sql stable set search_path = '' as $$
  select coalesce(
    (select g.name from public.work_group_employee_memberships m
     join public.work_groups g on g.id=m.work_group_id and g.active and g.name in ('오전반','오후반')
     where m.employee_uuid=p_employee and m.member_type='worker' and m.start_date<=p_day
       and (m.end_date is null or m.end_date>=p_day)
     order by m.start_date desc,g.sort_order,g.id limit 1),
    (select g.name from public.account_person_links a
     join public.work_group_members m on m.profile_id=a.profile_id and m.member_type='worker'
     join public.work_groups g on g.id=m.work_group_id and g.active and g.name in ('오전반','오후반')
     where a.person_id=p_person and a.revoked_at is null and m.start_date<=p_day
       and (m.end_date is null or m.end_date>=p_day)
     order by m.start_date desc,g.sort_order,g.id limit 1),
    (select case when t.starts_at<time '12:00' then '오전반'
                 when t.starts_at>=time '12:00' then '오후반' end
     from public.private_work_terms(p_employee,p_day) t),
    '근무반 미지정'
  );
$$;
revoke all on function private.employee_work_shift(uuid,uuid,date) from public,anon,authenticated;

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

  -- Add only a work-shift label to rows already returned by the authorized roster.
  select coalesce(jsonb_agg(entry.value || jsonb_build_object(
    'work_shift',private.employee_work_shift(e.id,e.person_id,today)
  ) order by entry.ordinality),'[]'::jsonb)
  into base_context_roster
  from jsonb_array_elements(coalesce(base_context->'employees','[]'::jsonb))
    with ordinality as entry(value,ordinality)
  join public.employees e on e.id=(entry.value->>'id')::uuid;
  base_context := jsonb_set(base_context,'{employees}',base_context_roster,true);

  return base_context || jsonb_build_object(
    'self_service_contact_requests', contact_requests,
    'can_manage_resident_number',
       public.private_actor_can('employee.resident_number_manage')
       and (
         public.current_user_has_role('promotion_lead')
         or public.private_menu_operations('employee.manage')
       )
  );
end;
$function$;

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
   select shift,count(*) filter(where schedule->>'is_workday'='true') as working,
     count(*) filter(where schedule->>'is_workday'='true' and is_disabled) as disabled_working,
     count(*) filter(where schedule->>'is_workday'='true' and not is_disabled) as non_disabled_working,
     count(*) filter(where schedule->>'is_workday'='true' and is_disabled is null) as unclassified_working,
     count(*) filter(where on_leave) as leave_count,
     string_agg(leave_name, ', ' order by leave_name) as leave_names
   from employee_days
   where on_leave or schedule->>'is_workday'='true'
   group by shift
  ), display_shifts as (
   select shift,working,disabled_working,non_disabled_working,unclassified_working,leave_count,leave_names from shifts
   union all
   select expected.shift,0,0,0,0,0,null from (values ('오전반'),('오후반')) expected(shift)
   where is_workday and not exists(select 1 from shifts where shifts.shift=expected.shift)
  )
  select coalesce((select jsonb_agg(format('%s — 근무 예정 %s명 (장애인 %s명 · 비장애인 %s명%s) · %s',
   shift,working,disabled_working,non_disabled_working,
   case when unclassified_working>0 then format(' · 장애 여부 미등록 %s명',unclassified_working) else '' end,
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

notify pgrst, 'reload schema';
commit;
