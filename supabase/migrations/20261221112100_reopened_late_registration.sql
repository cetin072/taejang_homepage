begin;

-- A roster frozen before HR registration may miss more than the hire date.
-- Only extend a reopened snapshot for an eligible, already employed person
-- created after that revision. Keep the same-day exception from #940.
create or replace function private.reopened_hire(revision uuid, employee uuid, work_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from public.attendance_confirmation_reopens r
    join public.attendance_confirmation_revisions v
      on v.id=r.confirmation_revision_id and v.work_date=r.work_date
    join public.employees e on e.id=employee and e.hired_on<=work_day
    where r.confirmation_revision_id=revision and r.work_date=work_day
      and (e.hired_on=work_day or e.created_at>v.confirmed_at)
      and public.private_employee_is_attendance_subject_on(e.id,work_day)
  );
$$;

commit;
