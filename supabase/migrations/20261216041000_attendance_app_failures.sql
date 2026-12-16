-- Device reports are hints only. Never create attendance events or approval requests.
begin;
create table private.attendance_app_failures (
  work_date date not null,
  employee_uuid uuid not null references public.employees(id) on delete cascade,
  action text not null check (action in ('clock_in','clock_out','lookup')),
  reason text not null check (reason in (
    'READ_FAILED','UNCONFIRMED','PERMISSION_DENIED','LOCATION_DISABLED','POSITION_UNAVAILABLE',
    'TIMEOUT','LOCATION_UNCERTAIN','INVALID_LOCATION','OUTSIDE_GEOFENCE',
    'ATTENDANCE_LOCATION_UNAVAILABLE','FIELD_WORK_OUTSIDE_WINDOW','EXCEPTION_FAILED','OTHER'
  )),
  attempted_at timestamptz not null,
  received_at timestamptz not null default now(),
  primary key (work_date,employee_uuid,action,reason)
);
alter table private.attendance_app_failures enable row level security;
revoke all on private.attendance_app_failures from public,anon,authenticated;

create function public.report_attendance_app_failures(p_owner uuid,p_reports jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  employee uuid;
  item record;
  day_kst date;
begin
  if actor is null or actor is distinct from p_owner or public.current_profile_is_active() is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  employee := public.private_attendance_employee_uuid_for_profile(actor);
  if employee is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if jsonb_typeof(p_reports) is distinct from 'array' or pg_column_size(p_reports)>4096
    or jsonb_array_length(p_reports) not between 1 and 8 then raise exception 'INVALID_REPORTS'; end if;

  for item in select * from jsonb_to_recordset(p_reports) as r(action text,reason text,attempted_at timestamptz)
    order by attempted_at
  loop
    if item.attempted_at is null or item.attempted_at > now() + interval '5 minutes'
      or item.attempted_at < now() - interval '48 hours' then continue; end if;
    day_kst := (item.attempted_at at time zone 'Asia/Seoul')::date;
    if public.private_employee_is_attendance_subject_on(employee,day_kst) is not true then continue; end if;
    insert into private.attendance_app_failures as f(work_date,employee_uuid,action,reason,attempted_at)
      values(day_kst,employee,item.action,item.reason,item.attempted_at)
      on conflict(work_date,employee_uuid,action,reason) do update
        set attempted_at=excluded.attempted_at, received_at=now()
        where f.attempted_at < excluded.attempted_at;
  end loop;
  delete from private.attendance_app_failures where work_date < (now() at time zone 'Asia/Seoul')::date - 29;
  return true;
end;
$$;

create function public.get_attendance_app_failures(p_work_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.private_actor_can('attendance.admin_view') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  if p_work_date < (now() at time zone 'Asia/Seoul')::date - 29 then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'employee_uuid',f.employee_uuid,'action',f.action,'reason',f.reason,'attempted_at',f.attempted_at
  ) order by f.attempted_at desc),'[]'::jsonb)
  from private.attendance_app_failures f
  where f.work_date=p_work_date and f.employee_uuid in (
    select r.employee_uuid from jsonb_to_recordset(public.get_attendance_admin_today(p_work_date)->'rows') as r(employee_uuid uuid)
  ));
end;
$$;
revoke all on function public.report_attendance_app_failures(uuid,jsonb) from public,anon;
revoke all on function public.get_attendance_app_failures(date) from public,anon;
grant execute on function public.report_attendance_app_failures(uuid,jsonb) to authenticated;
grant execute on function public.get_attendance_app_failures(date) to authenticated;
commit;
