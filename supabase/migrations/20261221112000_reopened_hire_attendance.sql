begin;

-- Preserve the original roster. Only a reopened revision may add an
-- eligible hire on their first day. No edits to the immutable snapshots.
create function private.reopened_hire(revision uuid, employee uuid, work_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from public.attendance_confirmation_reopens r
    join public.employees e on e.id=employee and e.hired_on=work_day
    where r.confirmation_revision_id=revision and r.work_date=work_day
      and public.private_employee_is_attendance_subject_on(e.id,work_day)
  );
$$;
revoke all on function private.reopened_hire(uuid,uuid,date) from public, anon, authenticated;

-- Apply the same exception to the list, exception checks and new snapshot.
-- Fail closed on upstream definition drift, preserving existing RPC grants.
do $migration$
declare
  fn regprocedure;
  src text;
  needle text;
  day_arg text;
begin
  foreach fn in array array[
    'public.get_attendance_admin_today(date)'::regprocedure,
    'public.private_attendance_confirmation_blockers_pre572(date)'::regprocedure,
    'public.confirm_attendance_day(date)'::regprocedure
  ] loop
    src := pg_get_functiondef(fn);
    day_arg := case when fn='public.get_attendance_admin_today(date)'::regprocedure
                    then 'target_day' else 'p_work_date' end;
    if fn='public.private_attendance_confirmation_blockers_pre572(date)'::regprocedure then
      needle := $old$and record.employee_uuid=(item ->> 'employee_uuid')::uuid
        )$old$;
      if array_length(string_to_array(src,needle),1) is distinct from 2 then
        raise exception 'Unexpected blocker filter';
      end if;
      src := replace(src,needle,needle || $new$
        and not private.reopened_hire(prior_revision_id,(item ->> 'employee_uuid')::uuid,p_work_date)$new$);
    end if;
    needle := 'prior_revision_id is null' || chr(10) ||
      case when day_arg='target_day' then '        ' else '      ' end ||
      'and public.private_employee_is_attendance_subject_on(e.id,' || day_arg || ')';
    if array_length(string_to_array(src,needle),1) is distinct from 2 then
      raise exception 'Unexpected roster in %',fn;
    end if;
    src := replace(src,needle,'(' || needle || ') or private.reopened_hire(prior_revision_id,e.id,' || day_arg || ')');
    if fn='public.confirm_attendance_day(date)'::regprocedure then
      src := replace(src,$old$else 'prior_revision' end$old$,
        $new$else 'prior_revision_with_eligible_hires' end$new$);
    end if;
    execute src;
  end loop;
end;
$migration$;

-- Only fill an otherwise unresolved first weekend before initial terms.
-- Keep confirmed days, exceptions, partial punches and custom calendars.
do $migration$
declare
  src text := pg_get_functiondef('public.private_month_end_attendance(date,date)'::regprocedure);
  needle constant text := $old$when schedule->>'is_workday'='false' then '휴무'$old$;
begin
  if array_length(string_to_array(src,needle),1) is distinct from 2 then
    raise exception 'Unexpected attendance classification';
  end if;
  src := replace(src,needle,needle || $new$
     when schedule->>'configured'='false' and extract(isodow from employee_days.day) in (6,7)
       and exists (
         select 1 from public.employees emp
         join employee_days first_day on first_day.id=emp.id and first_day.day=emp.hired_on
         join lateral (
           select t.weekdays,t.effective_from from public.employee_work_terms t
           where t.employee_uuid=emp.id order by t.effective_from limit 1
         ) initial on initial.effective_from>employee_days.day
         where emp.id=employee_days.id and emp.hired_on between date_trunc('week',employee_days.day::timestamp)::date and employee_days.day-1
           and extract(isodow from emp.hired_on) between 1 and 5
           and first_day.status='work' and first_day.out_at>first_day.in_at
           and initial.weekdays <@ array[1,2,3,4,5] and cardinality(initial.weekdays)>0
       )
       and not exists (select from public.attendance_calendar_overrides a
         where a.work_date=employee_days.day and a.is_workday)
       and not exists (select from public.attendance_holiday_work_assignments a
         where a.employee_uuid=employee_days.id and a.work_date=employee_days.day and a.revoked_at is null)
       and not exists (select from private.attendance_field_assignments a
         where a.employee_uuid=employee_days.id and a.work_date=employee_days.day)
       and not exists (select from public.employee_work_overrides a
         where a.employee_uuid=employee_days.id and a.effective_from=employee_days.day and a.revoked_at is null)
       and not exists (select from public.employee_leave_requests a
         where a.employee_uuid=employee_days.id and a.work_date=employee_days.day and a.status='approved')
       then '휴무'$new$);
  execute src;
end;
$migration$;

commit;
