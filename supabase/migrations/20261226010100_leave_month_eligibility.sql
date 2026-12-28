-- The first of the month awards the preceding calendar month's attendance.
-- Never infer attendance from mutable employee.updated_at, or a missing punch.
begin;

create function public.private_leave_month_eligibility(p_employee uuid, p_grant_on date)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  first_day date := (p_grant_on - interval '1 month')::date;
  d date := first_day;
  schedule jsonb;
  entry public.attendance_confirmed_records;
  status text;
  required_days int := 0;
  uncertain boolean := false;
begin
  if p_grant_on is null or extract(day from p_grant_on)<>1
    or p_grant_on>(now() at time zone 'Asia/Seoul')::date
    or not exists (
      select from public.employees e where e.id=p_employee and e.attendance_required
        and e.archived_at is null and e.employment_status='active'
        and e.hired_on<=first_day and (e.departed_on is null or e.departed_on>=p_grant_on)
    ) then return 'hold'; end if;

  while d<p_grant_on loop
    schedule := public.private_employee_schedule(p_employee,d);
    if schedule->>'configured' is distinct from 'true'
      or schedule->>'is_workday' is null then return 'hold'; end if;
    -- A full-day leave suppresses clock-in but still needs a confirmed paid day.
    if schedule->>'is_workday'='true' or schedule->>'leave_portion'='full' then
      required_days := required_days+1;
      select c.* into entry
      from public.attendance_confirmed_records c
      where c.employee_uuid=p_employee and c.work_date=d
        and c.confirmation_revision_id=(
          select r.id from public.attendance_confirmation_revisions r
          where r.work_date=d order by r.revision_no desc limit 1
        )
        and not exists (select from public.attendance_confirmation_reopens o
          where o.confirmation_revision_id=c.confirmation_revision_id);
      status := entry.record_snapshot->>'attendance_status';
      if status='unpaid_absence' then
        return 'ineligible';
      elsif status='work' and schedule->>'leave_portion' is distinct from 'full'
        and entry.clock_out_at>entry.clock_in_at then
        null;
      elsif status in ('paid_leave','paid_holiday') then
        null;
      else
        uncertain := true;
      end if;
    end if;
    d:=d+1;
  end loop;
  return case when uncertain or required_days=0 then 'hold' else 'eligible' end;
end $$;

revoke all on function public.private_leave_month_eligibility(uuid,date) from public,anon,authenticated,service_role;
commit;
