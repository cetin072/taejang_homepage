begin;

-- Preserve sealed snapshots. Only a reopened date can drop a prior member
-- whose corrected hire date is strictly later than that work date.
create or replace function private.reopened_pre_hire(revision uuid, employee uuid, work_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from public.attendance_confirmation_reopens r
    join public.employees e on e.id=employee and e.hired_on>work_day
    where r.confirmation_revision_id=revision and r.work_date=work_day
  );
$$;
revoke all on function private.reopened_pre_hire(uuid,uuid,date) from public, anon, authenticated;

-- Use the same eligibility test in the manager list, status checks, punch
-- blockers and final snapshot. Fail atomically if the prior RPCs changed.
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
    if position('private.reopened_pre_hire(' in src)>0 or position('private.reopened_hire(' in src)=0 then
      raise exception 'Unexpected reopening rules in %',fn;
    end if;
    needle := 'and record.employee_uuid=e.id';
    if array_length(string_to_array(src,needle),1) is distinct from 2 then
      raise exception 'Unexpected prior roster in %',fn;
    end if;
    src := replace(src,needle,needle || chr(10) ||
      '          and not private.reopened_pre_hire(prior_revision_id,e.id,' || day_arg || ')');
    if fn='public.private_attendance_confirmation_blockers_pre572(date)'::regprocedure then
      needle := $old$and record.employee_uuid=(item ->> 'employee_uuid')::uuid$old$;
      if array_length(string_to_array(src,needle),1) is distinct from 2 then
        raise exception 'Unexpected prior blocker filter';
      end if;
      src := replace(src,needle,needle || $new$
            and not private.reopened_pre_hire(prior_revision_id,record.employee_uuid,p_work_date)$new$);
    end if;
    execute src;
  end loop;
end;
$migration$;

commit;
