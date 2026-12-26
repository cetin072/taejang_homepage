-- Keep the field-work wrapper and the original schedule/clock gates intact.
-- Only display approved calendar names. Never expose employee_days_off.reason.
begin;

create or replace function public.private_get_attendance_today_pre_field()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  b jsonb := public.private_get_my_attendance_today_pre572();
  e uuid := public.private_leave_employee();
  d date := (now() at time zone 'Asia/Seoul')::date;
  s jsonb;
  holiday text;
  company_off boolean;
  reason text;
begin
  if e is not null then
    s := public.private_employee_schedule(e,d);
    b := b || jsonb_build_object('work_schedule',s);
    if (s->>'configured')::boolean and not (s->>'is_workday')::boolean then
      b := b || jsonb_build_object('is_workday',false,'clock_in_available',false);
    end if;
  end if;

  if (b->>'attendance_required')::boolean then
    if not (b->>'is_workday')::boolean then
      select holiday_name into holiday from public.payroll_holidays
        where holiday_date=d and source_kind='approved_calendar';
      company_off := exists (
        select 1 from public.employee_days_off
        where work_date=d and employee_uuid is null and revoked_at is null
      ) or (holiday is null and exists (
        select 1 from public.attendance_calendar_overrides where work_date=d and not is_workday
      ));
      reason := case
        when s->>'leave_portion'='full' then '오늘은 연차입니다'
        when company_off then '오늘은 회사 휴무일입니다'
        when holiday is not null then holiday || ' · 공휴일로 출근하지 않습니다'
        when (b->>'holiday_work_assigned')::boolean or b->>'day_reason'='근무일' then '오늘은 지정 휴무일입니다'
        else b->>'day_reason'
      end;
      b := b || jsonb_build_object('day_reason',reason,'company_day_off',company_off,'public_holiday_name',holiday);
    elsif (b->>'holiday_work_assigned')::boolean then
      b := b || jsonb_build_object('day_reason','오늘은 휴일 근무일입니다');
    end if;
  end if;
  return b || jsonb_build_object('remote_work',public.private_remote_attendance_enabled(auth.uid()));
end $$;

revoke all on function public.private_get_attendance_today_pre_field() from public, anon, authenticated;

commit;
