-- Advisory only. Do not accrue leave or change attendance, payroll drafts or issuance.
begin;

create function public.payroll_month_end_checks(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  month_end date := (p_month + interval '1 month - 1 day')::date;
  grant_key text := to_char(month_end+1,'YYYY-MM-DD');
  attendance_end date := least(today-1, month_end);
  staff_end date := least(today, month_end);
begin
  -- Match payroll_month_end's manager path. Payslip issuance alone is insufficient.
  if auth.uid() is null or public.private_payroll_operator_allowed() is not true
    or public.private_menu_denied('payroll.manage') is not false
    or exists(select from public.role_simulation_modes where profile_id=auth.uid() and expires_at>now()) then
    raise exception using errcode='42501', message='PAYROLL_MONTH_END_FORBIDDEN';
  end if;
  if p_month is null or extract(day from p_month)<>1 or p_month<date '2020-01-01'
    or p_month>(date_trunc('month',today::timestamp)+interval '1 month')::date then
    raise exception using errcode='22023', message='PAYROLL_MONTH_END_CUTOFF';
  end if;

  return (
    with roster as (
      select e.id, e.employee_id, e.attendance_required, e.departed_on, e.employment_status,
        greatest(e.hired_on,p_month) as first_day, least(e.departed_on,staff_end) as last_day,
        jsonb_build_object('employee_id',e.employee_id,'name',n.full_name) as person
      from public.employees e join public.people n on n.id=e.person_id
      where e.archived_at is null and p_month<=staff_end and e.hired_on<=staff_end
        and (e.departed_on is null or e.departed_on>=p_month)
    ), decisions as (
      -- A resolved hold retains its original ledger entry. Use the final decision
      -- and flag later attendance reversals without undoing an awarded day.
      select distinct on (l.employee_uuid) l.employee_uuid,l.kind,l.accrued_delta
      from public.employee_leave_ledger l
      where l.entry_key in ('month:'||grant_key,'grant:'||grant_key)
        and l.kind in ('monthly_hold','monthly')
      order by l.employee_uuid, (l.entry_key='grant:'||grant_key) desc
    ), days as (
      select p_month+i as d from generate_series(0,attendance_end-p_month) i
    ), unconfirmed as (
      select d from days
      where not public.private_attendance_day_is_confirmed(d)
        and exists (
          select from roster r
          where r.attendance_required and d between r.first_day and r.last_day
            and public.private_employee_is_attendance_subject_on(r.id,d)
            and ((public.get_attendance_workday_status(d)->>'is_workday')::boolean
              or exists(select from public.attendance_holiday_work_assignments h
                where h.work_date=d and h.employee_uuid=r.id and h.revoked_at is null))
            and not exists(select from public.employee_days_off o
              where o.work_date=d and (o.employee_uuid is null or o.employee_uuid=r.id) and o.revoked_at is null)
        )
    )
    select jsonb_build_object(
      'month',p_month,
      'through',case when attendance_end>=p_month then attendance_end end,
      'staff_through',case when staff_end>=p_month then staff_end end,
      'unconfirmed_dates',coalesce((select jsonb_agg(d order by d) from unconfirmed),'[]'),
      'missing_leave',coalesce(jsonb_agg(person order by employee_id) filter (
        where attendance_required and not exists (
          select from public.employee_leave_accounts a where a.employee_uuid=r.id
        )), '[]'),
      'monthly_holds',coalesce(jsonb_agg(person order by employee_id) filter (
        where month_end+1 between date '2027-01-01' and today
          and (r.departed_on is null or r.departed_on>=month_end+1)
          and exists (
            select from public.employee_leave_accounts a
            left join decisions l on l.employee_uuid=a.employee_uuid
            where a.employee_uuid=r.id and a.monthly_enabled and a.baseline_on<month_end+1
              and (l.kind='monthly_hold' or (r.employment_status='active' and (
                l.kind is null or public.private_leave_month_eligibility(r.id,month_end+1) is distinct from
                  case when l.accrued_delta=1 then 'eligible' else 'ineligible' end)))
          )
        ), '[]'),
      'missing_deductions',coalesce(jsonb_agg(person order by employee_id) filter (
        where exists (
          select from public.payroll_employment_terms t
          cross join lateral generate_series(0,r.last_day-r.first_day) i
          where t.employee_uuid=r.id and (r.attendance_required or t.pay_type='monthly')
            and t.effective_from<=r.first_day+i and (t.effective_to is null or t.effective_to>=r.first_day+i)
            and not exists (
              select from public.payroll_statutory_profiles p
              where p.employee_uuid=r.id and p.effective_from<=r.first_day+i
                and (p.effective_to is null or p.effective_to>=r.first_day+i)
            )
        )), '[]')
    ) from roster r
  );
end $$;

revoke all on function public.payroll_month_end_checks(date) from public,anon,authenticated;
grant execute on function public.payroll_month_end_checks(date) to authenticated;
commit;
