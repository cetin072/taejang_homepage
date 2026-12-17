-- Only assigned employee-days use field hours for reminders and the missing clock-in card.
-- Keep the existing recording, authorization, payroll and contract rules intact.
begin;

CREATE OR REPLACE FUNCTION public.get_attendance_admin_today(p_work_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_day date := coalesce(p_work_date,(now() at time zone 'Asia/Seoul')::date);
  prior_revision_id uuid;
begin
  if not public.private_actor_can('attendance.admin_view') then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;

  select rev.id into prior_revision_id
  from public.attendance_confirmation_revisions rev
  where rev.work_date=target_day
  order by rev.revision_no desc,rev.confirmed_at desc,rev.id desc
  limit 1;

  return jsonb_build_object(
    'work_date',target_day,
    'rows',coalesce((
      select jsonb_agg(jsonb_build_object(
        'employee_uuid',e.id,
        'employee_id',e.employee_id,
        'profile_id',p.id,
        'display_name',person.full_name,
        'shift_start',shift.plan->>'starts_at',
        'shift_end',shift.plan->>'ends_at',
        'shift_minutes',shift.plan->'working_minutes',
        'field_eligible',private.field_attendance_workday(e.id,target_day),
        'position_order',position.sort_order,
        'roster_group',case
          when remote.remote_enabled or remote_location.active then 'remote'
          when assignment.roster_group is not null then assignment.roster_group
          -- A short morning shift ending at 13:00 is still a morning shift.
          when terms.starts_at < time '12:00' and terms.ends_at > time '13:00'
            and terms.ends_at - terms.starts_at >= interval '7 hours' then 'full_day'
          when terms.starts_at < time '12:00' then 'morning'
          when terms.starts_at >= time '12:00' then 'afternoon'
          else 'unassigned'
        end,
        'account_linked',apl.profile_id is not null,
        'account_active',coalesce(p.account_status='active',false),
        'attendance_status',public.private_attendance_effective_status(e.id,target_day),
        'clock_in',public.private_attendance_effective_event(e.id,target_day,'clock_in'),
        'clock_out',public.private_attendance_effective_event(e.id,target_day,'clock_out')
      ) order by person.full_name,e.employee_id)
      from public.employees e
      join public.people person on person.id=e.person_id
      left join public.account_person_links apl
        on apl.person_id=e.person_id and apl.revoked_at is null
      left join public.profiles p on p.id=apl.profile_id
      left join public.positions position on position.id=e.position_id
      left join public.employee_remote_work_locations remote on remote.employee_uuid=e.id
      left join public.attendance_locations remote_location on remote_location.id=remote.location_id
      cross join lateral (select public.private_employee_schedule(e.id,target_day) as plan offset 0) shift
      left join lateral public.private_work_terms(e.id,target_day) terms on true
      left join lateral (
        select kind.roster_group
        from public.work_group_employee_memberships member
        join public.work_groups g on g.id=member.work_group_id and g.active
        join (values
          ('자택','remote',0),('자택근무','remote',0),('재택','remote',0),('재택근무','remote',0),
          ('종일','full_day',1),('종일반','full_day',1),('종일근무','full_day',1),
          ('오전반','morning',2),('오후반','afternoon',2)
        ) kind(name,roster_group,priority) on replace(g.name,' ','')=kind.name
        where member.employee_uuid=e.id and member.member_type='worker' and member.start_date<=target_day
          and (member.end_date is null or member.end_date>=target_day)
        order by kind.priority,member.start_date desc,g.sort_order,g.id
        limit 1
      ) assignment on true
      where (
        prior_revision_id is not null
        and exists (
          select 1
          from public.attendance_confirmed_records record
          where record.confirmation_revision_id=prior_revision_id
            and record.employee_uuid=e.id
        )
      ) or (
        prior_revision_id is null
        and public.private_employee_is_attendance_subject_on(e.id,target_day)
      )
    ),'[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.private_management_clock_in_attention(p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with candidates as materialized (
  select e.id,e.employee_id,p.full_name,
    case when f.field_clock_in then (f.work_date+f.starts_at) at time zone 'Asia/Seoul'
         else least((s.value->>'starts_at')::timestamptz, (f.work_date+f.starts_at) at time zone 'Asia/Seoul')
    end as due_start
  from public.employees e join public.people p on p.id=e.person_id
  cross join lateral (select public.private_employee_schedule(e.id,(p_now at time zone 'Asia/Seoul')::date) as value) s
  left join private.attendance_field_assignments f on f.employee_uuid=e.id
   and f.work_date=(p_now at time zone 'Asia/Seoul')::date
   and private.field_attendance_workday(e.id,f.work_date)
  where e.archived_at is null and e.employment_status='active' and e.attendance_required
   and coalesce((s.value->>'configured')::boolean,false) and coalesce((s.value->>'is_workday')::boolean,false)
   and public.private_attendance_effective_status(e.id,(p_now at time zone 'Asia/Seoul')::date)->>'status'='work'
   and public.private_attendance_effective_event(e.id,(p_now at time zone 'Asia/Seoul')::date,'clock_in')->>'event_at' is null
   and public.private_attendance_effective_event(e.id,(p_now at time zone 'Asia/Seoul')::date,'clock_in')->>'status' is null
 ) select jsonb_build_object(
  'missing',coalesce((select jsonb_agg(jsonb_build_object('employee_uuid',id,'employee_id',employee_id,'name',full_name,'starts_at',due_start) order by due_start,employee_id)
   from candidates where due_start+interval '5 minutes'<=p_now),'[]'::jsonb),
  'next_due_at',(select min(due_start+interval '5 minutes') from candidates where due_start+interval '5 minutes'>p_now));
$function$;

CREATE OR REPLACE FUNCTION public.private_attendance_reminder_due(p_employee uuid, p_day date, p_event_type text DEFAULT 'attendance.clock_in_missing'::text, p_now timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 s jsonb; ev jsonb; clock_in jsonb; delay_minutes integer;
 shift_start timestamptz; shift_end timestamptz; field_shift private.attendance_field_assignments;
begin
 if p_event_type is null or p_event_type not in ('attendance.clock_in_missing','attendance.clock_out_missing')
  or p_now is null or p_day is distinct from (p_now at time zone 'Asia/Seoul')::date then return false; end if;
 select p.delay_minutes into delay_minutes from public.employee_reminder_policy p
  where p.singleton and p.enabled and (p_event_type='attendance.clock_in_missing' or p.clock_out_enabled);
 if delay_minutes is null then return false; end if;
 if not exists(select 1 from public.employees where id=p_employee and archived_at is null and employment_status='active' and attendance_required)
  or not coalesce(public.private_employee_is_attendance_subject_on(p_employee,p_day),false)
  or public.private_attendance_day_is_confirmed(p_day) then return false; end if;
 s:=public.private_employee_schedule(p_employee,p_day);
 if not coalesce((s->>'configured')::boolean,false) or not coalesce((s->>'is_workday')::boolean,false) then return false; end if;
 if public.private_attendance_effective_status(p_employee,p_day)->>'status' is distinct from 'work' then return false; end if;
 shift_start:=(s->>'starts_at')::timestamptz;
 shift_end:=(s->>'ends_at')::timestamptz;
 if shift_start is null or shift_end is null or shift_end<=shift_start then return false; end if;
 select * into field_shift from private.attendance_field_assignments
  where employee_uuid=p_employee and work_date=p_day;
 if found then
  if not public.private_attendance_is_workday(p_day) or not private.field_attendance_workday(p_employee,p_day) then return false; end if;
  -- Office first: an earlier assignment advances attendance; later travel must not delay it.
  if field_shift.field_clock_in then
   shift_start:=(p_day+field_shift.starts_at) at time zone 'Asia/Seoul';
  else
   shift_start:=least(shift_start,(p_day+field_shift.starts_at) at time zone 'Asia/Seoul');
  end if;
  shift_end:=(p_day+field_shift.ends_at) at time zone 'Asia/Seoul';
 end if;
 if p_event_type='attendance.clock_out_missing' then
  if p_now<shift_end+make_interval(mins=>delay_minutes) then return false; end if;
  if field_shift.id is not null and not private.field_attendance_window(field_shift,'clock_out',p_now) then return false; end if;
  clock_in:=public.private_attendance_effective_event(p_employee,p_day,'clock_in');
  -- A worker cannot use clock-out without an actual effective clock-in.
  if clock_in->>'event_at' is null or coalesce(clock_in->>'status','') not in ('recorded','corrected','exception_approved') then return false; end if;
  ev:=public.private_attendance_effective_event(p_employee,p_day,'clock_out');
 else
  if p_now<shift_start+make_interval(mins=>delay_minutes) or p_now>=shift_end then return false; end if;
  ev:=public.private_attendance_effective_event(p_employee,p_day,'clock_in');
 end if;
 -- Any stored clock or pending attendance exception suppresses the push.
 return ev->>'event_at' is null and ev->>'status' is null;
end $function$;

commit;
