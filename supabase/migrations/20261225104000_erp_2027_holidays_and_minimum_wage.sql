-- 2027 year-rollover readiness:
-- 1) Sync 2026 missing payroll_holidays and seed all 2027 KR official holidays
--    (KASA/KASI 2027 월력요항) into BOTH attendance_calendar_overrides and payroll_holidays.
-- 2) Roll over active hourly employees from 2026 minimum wage (10,320) to 2027 (10,700)
--    starting 2027-01-01 without touching historical 2026 periods or departed staff.
-- 3) Seed 2027 statutory deduction rate rules (payroll_statutory_rate_rules).
-- 4) Enforce storage size/MIME limits on monthly-client-documents and schedule cron log cleanup.

begin;

-- 1a. Backfill missing 2026 paid holidays in payroll_holidays (idempotent).
insert into public.payroll_holidays (holiday_date, holiday_name, paid, source_kind)
values
  (date '2026-10-05', '개천절 대체공휴일', true, 'approved_calendar'),
  (date '2026-10-09', '한글날', true, 'approved_calendar'),
  (date '2026-12-25', '기독탄신일', true, 'approved_calendar')
on conflict (holiday_date) do update
set holiday_name = excluded.holiday_name,
    paid = excluded.paid,
    source_kind = excluded.source_kind;

-- 1b. Seed 2027 weekday non-workday public holidays into attendance_calendar_overrides.
insert into public.attendance_calendar_overrides (work_date, is_workday, reason)
values
  (date '2027-01-01', false, '신정'),
  (date '2027-02-08', false, '설날 연휴'),
  (date '2027-02-09', false, '설날 대체공휴일'),
  (date '2027-03-01', false, '삼일절'),
  (date '2027-05-03', false, '노동절 대체공휴일'),
  (date '2027-05-05', false, '어린이날'),
  (date '2027-05-13', false, '부처님오신날'),
  (date '2027-07-19', false, '제헌절 대체공휴일'),
  (date '2027-08-16', false, '광복절 대체공휴일'),
  (date '2027-09-14', false, '추석 전날'),
  (date '2027-09-15', false, '추석'),
  (date '2027-09-16', false, '추석 다음날'),
  (date '2027-10-04', false, '개천절 대체공휴일'),
  (date '2027-10-11', false, '한글날 대체공휴일'),
  (date '2027-12-27', false, '기독탄신일 대체공휴일')
on conflict (work_date) do update
set is_workday = excluded.is_workday,
    reason = excluded.reason,
    updated_at = now();

-- 1c. Seed all 2027 official KR public & substitute holidays into payroll_holidays.
insert into public.payroll_holidays (holiday_date, holiday_name, paid, source_kind)
values
  (date '2027-01-01', '신정', true, 'approved_calendar'),
  (date '2027-02-06', '설날 전날', true, 'approved_calendar'),
  (date '2027-02-07', '설날', true, 'approved_calendar'),
  (date '2027-02-08', '설날 다음날', true, 'approved_calendar'),
  (date '2027-02-09', '설날 대체공휴일', true, 'approved_calendar'),
  (date '2027-03-01', '삼일절', true, 'approved_calendar'),
  (date '2027-05-01', '노동절', true, 'approved_calendar'),
  (date '2027-05-03', '노동절 대체공휴일', true, 'approved_calendar'),
  (date '2027-05-05', '어린이날', true, 'approved_calendar'),
  (date '2027-05-13', '부처님오신날', true, 'approved_calendar'),
  (date '2027-06-06', '현충일', true, 'approved_calendar'),
  (date '2027-07-17', '제헌절', true, 'approved_calendar'),
  (date '2027-07-19', '제헌절 대체공휴일', true, 'approved_calendar'),
  (date '2027-08-15', '광복절', true, 'approved_calendar'),
  (date '2027-08-16', '광복절 대체공휴일', true, 'approved_calendar'),
  (date '2027-09-14', '추석 전날', true, 'approved_calendar'),
  (date '2027-09-15', '추석', true, 'approved_calendar'),
  (date '2027-09-16', '추석 다음날', true, 'approved_calendar'),
  (date '2027-10-03', '개천절', true, 'approved_calendar'),
  (date '2027-10-04', '개천절 대체공휴일', true, 'approved_calendar'),
  (date '2027-10-09', '한글날', true, 'approved_calendar'),
  (date '2027-10-11', '한글날 대체공휴일', true, 'approved_calendar'),
  (date '2027-12-25', '기독탄신일', true, 'approved_calendar'),
  (date '2027-12-27', '기독탄신일 대체공휴일', true, 'approved_calendar')
on conflict (holiday_date) do update
set holiday_name = excluded.holiday_name,
    paid = excluded.paid,
    source_kind = excluded.source_kind;

-- 2. Roll over active hourly employees at 2026 minimum wage (10,320) to 2027 (10,700).
do $$
declare
  rec record;
begin
  for rec in
    select t.id, t.employee_uuid, t.daily_scheduled_hours
    from public.payroll_employment_terms t
    join public.employees e on e.id = t.employee_uuid
    where e.employment_status = 'active'
      and t.pay_type = 'hourly'
      and t.hourly_rate = 10320
      and t.effective_from <= date '2026-12-31'
      and t.effective_to is null
      and not exists (
        select 1
        from public.payroll_employment_terms future_term
        where future_term.employee_uuid = t.employee_uuid
          and future_term.effective_from >= date '2027-01-01'
      )
  loop
    update public.payroll_employment_terms
    set effective_to = date '2026-12-31'
    where id = rec.id;

    insert into public.payroll_employment_terms (
      employee_uuid,
      effective_from,
      effective_to,
      pay_type,
      daily_scheduled_hours,
      hourly_rate,
      source_kind,
      source_ref
    )
    values (
      rec.employee_uuid,
      date '2027-01-01',
      null,
      'hourly',
      rec.daily_scheduled_hours,
      10700,
      'approved_migration',
      '2027_minimum_wage_10700'
    );
  end loop;
end;
$$;

-- 3. Seed 2027 statutory deduction rate rules.
insert into public.payroll_statutory_rate_rules (
  rate_code, effective_from, effective_to, calculation_method,
  employee_rate, employer_rate, ratio_numerator, ratio_denominator,
  source_ref, note, rounding_method,
  minimum_basis, maximum_basis, minimum_employee_contribution, maximum_employee_contribution
)
values
  (
    'national_pension', date '2027-01-01', date '2027-06-30',
    'standard_monthly_income_rate',
    0.05, 0.05, null, null,
    'https://www.nps.or.kr/pnsinfo/ntpsklg/getOHAF0038M0.do',
    '2027.1~6 사업장가입자 총 10.0%, 근로자/사용자 각 5.0%; 기준소득월액 상하한은 7월 개편 전 41만원~659만원 적용',
    'floor_to_10',
    410000, 6590000, null, null
  ),
  (
    'health_insurance', date '2027-01-01', date '2027-12-31',
    'monthly_remuneration_rate',
    0.03595, 0.03595, null, null,
    'https://www.nhis.or.kr/english/wbheaa02500m01.do',
    '2027 직장가입자 총 7.19% 동결, 근로자/사용자 각 3.595%; 10원 미만 절사',
    'floor_to_10',
    null, null, 10080, 4591740
  ),
  (
    'long_term_care', date '2027-01-01', date '2027-12-31',
    'health_contribution_ratio',
    null, null, 0.0099941, 0.0719,
    'https://edi.nhis.or.kr/portal/images/popup/20251204_pop01longdesc.html',
    '2027 장기요양보험료 = 건강보험료 × 13.90%(0.99941% / 7.19%); 10원 미만 절사',
    'floor_to_10',
    null, null, null, null
  ),
  (
    'employment_insurance', date '2027-01-01', date '2027-12-31',
    'taxable_remuneration_rate',
    0.009, 0.009, null, null,
    'https://edrm.ei.go.kr/ei/eih/eg/ei/eiEminsr/retrieveEi0301Info.do',
    '2027 실업급여 현행 0.9% 유지(시행령 인상 확정 시 별도 갱신); 원단위 절사',
    'floor_to_1',
    null, null, null, null
  )
on conflict (rate_code, effective_from) do update
set effective_to = excluded.effective_to,
    calculation_method = excluded.calculation_method,
    employee_rate = excluded.employee_rate,
    employer_rate = excluded.employer_rate,
    ratio_numerator = excluded.ratio_numerator,
    ratio_denominator = excluded.ratio_denominator,
    source_ref = excluded.source_ref,
    note = excluded.note,
    rounding_method = excluded.rounding_method,
    minimum_basis = excluded.minimum_basis,
    maximum_basis = excluded.maximum_basis,
    minimum_employee_contribution = excluded.minimum_employee_contribution,
    maximum_employee_contribution = excluded.maximum_employee_contribution;

-- 4a. Enforce 25 MiB PDF-only limits on monthly-client-documents bucket.
update storage.buckets
set file_size_limit = 26214400,
    allowed_mime_types = array['application/pdf']
where id = 'monthly-client-documents';

-- 4b. Prune historical cron.job_run_details bloat and schedule daily retention (14 days).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and to_regclass('cron.job_run_details') is not null then
    delete from cron.job_run_details
    where start_time < now() - interval '14 days';

    if exists (select 1 from cron.job where jobname = 'taejang-cron-run-details-purge') then
      perform cron.unschedule('taejang-cron-run-details-purge');
    end if;

    perform cron.schedule(
      'taejang-cron-run-details-purge',
      '15 18 * * *',
      $cron$delete from cron.job_run_details where start_time < now() - interval '14 days';$cron$
    );
  end if;
end;
$$;

commit;
