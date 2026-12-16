-- Today only. Keep the web roster, corrected events and five-minute ERP rule authoritative.
begin;
create function public.get_staff_attendance_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  attention jsonb;
  roster jsonb;
begin
  if public.current_profile_is_active() is not true
     or public.private_actor_can('attendance.admin_view') is not true
     or public.private_menu_denied('attendance.view') is not false
     or exists (select 1 from public.role_simulation_modes where profile_id=auth.uid() and expires_at>now())
  then raise exception 'FORBIDDEN' using errcode='42501'; end if;

  roster := public.get_attendance_admin_today(today);
  attention := public.private_management_clock_in_attention(now());
  if jsonb_typeof(roster->'rows') is distinct from 'array'
     or jsonb_typeof(attention->'missing') is distinct from 'array'
  then raise exception 'ROSTER_UNAVAILABLE'; end if;

  return (
    with staff as materialized (
      select distinct on (e.id) e.id, r.display_name, r.position_order, r.roster_group,
        r.attendance_status->>'status' as day_status, r.attendance_status->>'leave_portion' as portion,
        r.clock_in, r.clock_out, public.private_employee_schedule(e.id,today) as schedule
      from jsonb_to_recordset(roster->'rows') as r(employee_uuid uuid,display_name text,
        position_order int,roster_group text,attendance_status jsonb,clock_in jsonb,clock_out jsonb)
      join public.employees e on e.id=r.employee_uuid
      left join public.positions p on p.id=e.position_id
      where e.attendance_required and e.archived_at is null and e.employment_status='active'
        and e.hired_on<=today and (e.departed_on is null or e.departed_on>=today)
        and coalesce(p.code,'') not in ('ceo','executive_director')
    ), events as (
      select staff.*,
        case when clock_in->>'status' in ('recorded','corrected','exception_approved','historical_confirmed')
          then (clock_in->>'event_at')::timestamptz end as entered,
        case when clock_out->>'status' in ('recorded','corrected','exception_approved','historical_confirmed')
          then (clock_out->>'event_at')::timestamptz end as exited
      from staff
    ), classified as (
      select events.*, case
        when day_status='review_required' then 'review'
        when portion='full' or day_status='paid_leave' then 'leave'
        when day_status='unpaid_absence' then 'absent'
        when day_status in ('off','paid_holiday') then 'off'
        when day_status is distinct from 'work'
          or (clock_in is not null and entered is null) or (clock_out is not null and exited is null)
          or (exited is not null and (entered is null or exited<entered)) then 'review'
        when exited is not null then 'finished'
        when entered is not null then 'working'
        when schedule->>'configured' is distinct from 'true' then 'review'
        when schedule->>'is_workday'='false' then 'off'
        when schedule->>'is_workday' is distinct from 'true' or schedule->>'starts_at' is null then 'review'
        when id in (select (m->>'employee_uuid')::uuid from jsonb_array_elements(attention->'missing') m)
          then 'missing'
        else 'waiting' end as state
      from events
    )
    select jsonb_build_object('day',today,'as_of',now(),'next_due_at',attention->'next_due_at',
      'rows',coalesce(jsonb_agg(jsonb_build_object(
        'name',display_name,'group',roster_group,'state',state,'portion',portion,
        'start',case when state in ('waiting','missing') then schedule->>'starts_at' end,
        'in',entered,'out',exited
      ) order by position_order,display_name,id),'[]'::jsonb))
    from classified
  );
end $$;
revoke all on function public.get_staff_attendance_overview() from public,anon,authenticated,service_role;
grant execute on function public.get_staff_attendance_overview() to authenticated;
notify pgrst,'reload schema';
commit;
