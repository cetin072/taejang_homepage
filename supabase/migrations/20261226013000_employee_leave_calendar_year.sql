begin;

-- Drain in-flight ledger writers before checking for grants from the old job.
set local lock_timeout='3s';
lock table public.employee_leave_ledger in share row exclusive mode;

-- Shared by the existing employee/admin reads and scheduled reconciliation.
-- Lock one account at a time, as before. A hold is an immutable observation:
-- once attendance is final, append exactly one decision for that same month.
create or replace function public.private_accrue_employee_leave(p_employee uuid) returns void
language plpgsql security definer set search_path='' as $$
declare
 a public.employee_leave_accounts;
 d date;
 today date:=(now() at time zone 'Asia/Seoul')::date;
 key_date text;
 previous text;
 verdict text;
 units int;
begin
 select * into a from public.employee_leave_accounts where employee_uuid=p_employee for update;
 if not found or not a.monthly_enabled then return; end if;
 d:=(date_trunc('month',a.baseline_on)+interval '1 month')::date;
 while d<=today loop
  key_date:=to_char(d,'YYYY-MM-DD');
  select kind into previous from public.employee_leave_ledger
   where employee_uuid=p_employee and entry_key='month:'||key_date;
  if d<date '2027-01-01' then
   -- Keep the original pre-cutover catch-up rules and existing decisions.
   if previous is null then
    select case when e.employment_status='active' and e.archived_at is null and e.hired_on<=d
     and (e.updated_at at time zone 'Asia/Seoul')::date<=d
     and (e.departed_on is null or e.departed_on>=d) then 1 else 0 end
     into units from public.employees e where e.id=p_employee;
    insert into public.employee_leave_ledger(employee_uuid,kind,entry_key,delta,accrued_delta,note)
    values(p_employee,case when units=1 then 'monthly' else 'monthly_hold' end,'month:'||key_date,
     units,units,case when units=1 then '매월 1일 발생' else '재직 상태 확인 필요: 자동 부여 보류' end);
   end if;
  elsif previous is null or (previous='monthly_hold' and not exists(
   select 1 from public.employee_leave_ledger where employee_uuid=p_employee and entry_key='grant:'||key_date
  )) then
   verdict:=public.private_leave_month_eligibility(p_employee,d);
   if verdict in ('eligible','ineligible') then
    units:=case when verdict='eligible' then 1 else 0 end;
    insert into public.employee_leave_ledger(employee_uuid,kind,entry_key,delta,accrued_delta,note)
    values(p_employee,'monthly',case when previous is null then 'month:' else 'grant:' end||key_date,
     units,units,case when units=1 then '전월 만근 · 연차 1일 발생' else '전월 만근 미충족 · 미발생' end);
   elsif previous is null then
    insert into public.employee_leave_ledger(employee_uuid,kind,entry_key,delta,accrued_delta,note)
    values(p_employee,'monthly_hold','month:'||key_date,0,0,'전월 만근 확인 대기');
   end if;
  end if;
  d:=(d+interval '1 month')::date;
 end loop;
end $$;
revoke all on function public.private_accrue_employee_leave(uuid) from public,anon,authenticated;

-- An annual spending balance is a projection, not a deletion or a payroll settlement.
-- The first cutoff is 2027-01-01 KST. Keep the original cumulative opening period.
create or replace function public.private_employee_leave_balance(p_employee uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with clock as (
  select extract(year from now() at time zone 'Asia/Seoul')::int as yr
 ), period as (
  select yr, case when yr<2027 then '-infinity'::date else make_date(yr,1,1) end as starts,
         make_date(yr+1,1,1) as ends from clock
 ), entries as (
  select l.delta,l.accrued_delta,l.kind,l.entry_key,
   case
    -- Catch-up accrual can be posted months after its effective month.
    when l.kind in ('monthly','monthly_hold') then substring(l.entry_key from 7)::date
    when l.kind in ('use','restore') then r.work_date
    else (l.created_at at time zone 'Asia/Seoul')::date
   end as effective_on
  from public.employee_leave_ledger l
  left join public.employee_leave_requests r on r.id=l.request_id and r.employee_uuid=l.employee_uuid
  where l.employee_uuid=p_employee
 ), totals as (
  select a.baseline_on,p.yr,
   case when a.baseline_on>=p.starts then a.initial_accrued else 0 end + t.accrued as accrued,
   case when a.baseline_on>=p.starts then a.initial_remaining else 0 end + t.delta as remaining,
   t.holds,
   (select coalesce(sum(units),0) from public.employee_leave_requests
    where employee_uuid=p_employee and status='pending' and work_date>=p.starts and work_date<p.ends) as reserved
  from public.employee_leave_accounts a cross join period p
  cross join lateral (
   select coalesce(sum(accrued_delta),0) as accrued,coalesce(sum(delta),0) as delta,
          count(*) filter(where kind='monthly_hold' and not exists(
           select 1 from public.employee_leave_ledger g
           where g.employee_uuid=p_employee and g.entry_key='grant:'||substring(e.entry_key from 7)
          )) as holds
   from entries e where effective_on>=p.starts and effective_on<p.ends
  ) t
  where a.employee_uuid=p_employee and a.baseline_on<p.ends
 )
 select jsonb_build_object('configured',true,'baseline_on',baseline_on,'year',yr,
  'accrued',accrued,'remaining',remaining,'reserved',reserved,'available',remaining-reserved,
  'monthly_hold_count',holds) from totals
$$;
revoke all on function public.private_employee_leave_balance(uuid) from public,anon,authenticated;

-- Existing submission and review RPCs serialize on the account and check the
-- current balance. A different calendar year's leave cannot spend that balance.
-- Guard the shared write paths, including urgent registration and replacements.
create function public.private_guard_employee_leave_year() returns trigger
language plpgsql set search_path='' as $$
declare
 today date := (now() at time zone 'Asia/Seoul')::date;
 wanted date;
begin
 if tg_table_name='employee_leave_requests' then
  wanted:=new.work_date;
 else
  wanted:=new.new_work_date;
 end if;
 if extract(year from wanted)<>extract(year from today) then
  raise exception 'INSUFFICIENT_LEAVE';
 end if;
 return new;
end $$;
revoke all on function public.private_guard_employee_leave_year() from public,anon,authenticated,service_role;

create trigger employee_leave_request_year
 before insert or update of status,work_date on public.employee_leave_requests
 for each row when (new.status in ('pending','approved'))
 execute function public.private_guard_employee_leave_year();
create trigger employee_leave_amendment_year
 before insert on public.employee_leave_change_requests
 for each row when (new.action='amend')
 execute function public.private_guard_employee_leave_year();

-- Fail the entire rollout if another client has already spent old leave in a
-- future period. Never silently cancel, duplicate, or reassign those bookings.
do $$
begin
 -- An older cron may already have issued January credit without checking
 -- attendance. Stop for review instead of silently accepting or reversing it.
 if exists (select 1 from public.employee_leave_ledger
  where case when kind='monthly' then substring(entry_key from 7)::date>=date '2027-01-01' end
 ) then raise exception 'LEAVE_MONTHLY_GRANT_REVIEW_REQUIRED'; end if;
 if exists (
  select 1 from public.employee_leave_requests
  where status in ('pending','approved') and work_date>=date '2027-01-01'
   and extract(year from work_date)>extract(year from submitted_at at time zone 'Asia/Seoul')
 ) or exists (
  select 1 from public.employee_leave_change_requests
  where status='pending' and action='amend' and new_work_date>=date '2027-01-01'
   and extract(year from new_work_date)>extract(year from created_at at time zone 'Asia/Seoul')
 ) then raise exception 'LEAVE_CROSS_YEAR_REVIEW_REQUIRED'; end if;
end $$;

commit;
