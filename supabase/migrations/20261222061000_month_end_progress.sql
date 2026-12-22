-- Work in progress is never a revision, a settlement source or a payslip.
create table private.month_end_progress (
  period date primary key, token uuid not null default gen_random_uuid(),
  payload jsonb not null, saved_by uuid not null, saved_at timestamptz not null default now()
);
create table private.month_end_adjustments (
  employee_uuid uuid references public.employees(id), period date not null check(extract(day from period)=1),
  tax_id text check(tax_id ~ '^[1-9][0-9]{0,15}$'), meal bigint check(meal>=0),
  worked_dates date[] not null default '{}', reason text not null check(length(trim(reason))>0),
  created_at timestamptz not null default now(), primary key(employee_uuid,period),unique(period,tax_id)
);
alter table private.month_end_progress enable row level security;
alter table private.month_end_adjustments enable row level security;
revoke all on private.month_end_progress,private.month_end_adjustments from public,anon,authenticated;

do $install$
declare
 attendance text:=pg_get_functiondef('public.private_month_end_attendance(date,date)'::regprocedure);
 inputs text:=pg_get_functiondef('private.month_end_inputs(jsonb,date)'::regprocedure);
 rpc text:=pg_get_functiondef('public.payroll_month_end(date,text,jsonb)'::regprocedure);
begin
 inputs:=replace(inputs,'ref.tax_id),',$p$ref.tax_id,adj.tax_id),
   'meal',adj.meal,
   'fixed_week',coalesce((select w.weekdays::int[]=array[1,2,3,4,5]
     from public.employee_work_terms w where w.employee_uuid=e.id and w.effective_from<=greatest(target,e.hired_on)
     order by w.effective_from desc limit 1),false)
     and not exists(select from public.employee_work_terms w where w.employee_uuid=e.id
       and w.effective_from>greatest(target,e.hired_on) and w.effective_from<target+interval '1 month'
       and w.weekdays::int[]<>array[1,2,3,4,5]),$p$);
 inputs:=replace(inputs,' left join lateral (select * from private.month_end_reference',
  ' left join private.month_end_adjustments adj on adj.employee_uuid=e.id and adj.period=target
    left join lateral (select * from private.month_end_reference');
 attendance:=replace(attendance,'when day>p_cutoff and schedule->>''leave_portion''', $p$
     when not confirmed and day<=p_cutoff and exists(select from private.month_end_adjustments a
       where a.employee_uuid=employee_days.id and a.period=date_trunc('month',day)::date
         and day=any(a.worked_dates)) then '정상 근무 보정'
     when not confirmed and in_at is null and out_at is null and cin is null and cout is null
       and schedule->>'is_workday'='false' and schedule->>'leave_portion' is distinct from 'full'
       and exists(select from public.payroll_holidays h where h.holiday_date=day and h.paid)
       and (select w.weekdays::int[]=array[1,2,3,4,5] from public.employee_work_terms w
         where w.employee_uuid=employee_days.id and w.effective_from<=day order by w.effective_from desc limit 1)
       and extract(isodow from day)<=5 and exists(select from public.payroll_employment_terms t
         where t.employee_uuid=employee_days.id and t.effective_from<=day and coalesce(t.effective_to,'infinity')>=day
           and t.pay_type='hourly' and t.daily_scheduled_hours*5>=15) then '유급휴일'
     when day>p_cutoff and schedule->>'leave_portion'$p$);
 attendance:=replace(attendance,'when label in (''연차'',''유급휴일'')','when label in (''연차'',''유급휴일'',''정상 근무 보정'')');
 rpc:=replace(rpc,'if p_action=''read'' then', $p$
 if p_action in ('save_progress','save_draft') and
    (select token::text from private.month_end_progress where period=p_month) is distinct from p_data->>'token'
    then raise exception 'PAYROLL_MONTH_END_STALE'; end if;
 if p_action='save_progress' then
   cutoff:=(p_data->>'cutoff')::date;
   input_rows:=p_data->'rows';
   if latest.confirmed_at is not null or latest.id::text is distinct from p_data->>'version'
     or cutoff is null or cutoff<p_month or cutoff>=p_month+interval '1 month'
     or cutoff>(now() at time zone 'Asia/Seoul')::date or jsonb_typeof(input_rows) is distinct from 'array'
     or jsonb_array_length(input_rows) not between 1 and 1000 or octet_length(input_rows::text)>3000000
     then raise exception 'PAYROLL_MONTH_END_STALE'; end if;
   canonical:=public.private_month_end_attendance(p_month,cutoff);
   if (select count(distinct r->>'employee_id') from jsonb_array_elements(input_rows) r
       join jsonb_array_elements(canonical) c on c->>'employee_id'=r->>'employee_id'
       where jsonb_typeof(r->'selected')='boolean' and jsonb_typeof(r->'edits')='object'
         and r-'employee_id'-'selected'-'edits'='{}'
         and (r->'edits')-'tax_id'-'gross'-'deduction'-'basis'='{}'
         and not exists(select from jsonb_each(r->'edits') z where jsonb_typeof(z.value) not in ('number','string')
           or length(z.value#>>'{}')>case when z.key='basis' then 600 else 18 end))
      <>jsonb_array_length(input_rows) then raise exception 'PAYROLL_MONTH_END_ROWS'; end if;
   insert into private.month_end_progress(period,payload,saved_by)
   values(p_month,jsonb_build_object('date',cutoff,'rows',input_rows),actor)
   on conflict(period) do update set payload=excluded.payload,saved_by=excluded.saved_by,
      token=excluded.token,saved_at=excluded.saved_at
   returning payload||jsonb_build_object('token',token) into reply;
   return reply;
 end if;
 if p_action='read' then$p$);
 rpc:=replace(rpc,'''publication'',public.private_month_end_publication(p_month)', $p$
     'progress',case when can_manage then (select payload||jsonb_build_object('token',token)
       from private.month_end_progress where period=p_month) end,
     'publication',public.private_month_end_publication(p_month)$p$);
 rpc:=replace(rpc,'if (latest.draft-', 'delete from private.month_end_progress where period=p_month;
   if (latest.draft-');
 if inputs not like '%adj.meal%' or inputs not like '%adjustments adj%' or attendance not like '%정상 근무 보정%정상 근무 보정%'
   or rpc not like '%save_progress%''progress''%delete from private.month_end_progress%' then
   raise exception 'Unexpected payroll function version';
 end if;
 execute inputs;
 execute attendance;
 execute rpc;
end $install$;
