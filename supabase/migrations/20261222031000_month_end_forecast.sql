-- #130. Verified external ledger references are loaded separately, never committed.
create table private.month_end_reference (
  employee_uuid uuid not null references public.employees(id),
  period date not null check (extract(day from period)=1),
  tax_id text not null check (tax_id ~ '^[1-9][0-9]{0,15}$'),
  gross bigint not null check(gross>=0),
  deduction bigint not null check(deduction<=gross),
  primary key (employee_uuid,period), unique(period,tax_id)
);
alter table private.month_end_reference enable row level security;
revoke all on private.month_end_reference from public,anon,authenticated;

-- Compare only the source month. Do not count a change of label alone as lost work.
create function private.month_end_delta(saved jsonb, actual jsonb, source_month date)
returns jsonb language sql stable set search_path='' as $$
 with days as (
   select coalesce(b->>'date',a->>'date') as day,b,a
   from jsonb_array_elements(saved) b full join jsonb_array_elements(actual) a
    on b->>'date'=a->>'date'
 ), changes as (
   select * from days where left(day,7)=to_char(source_month,'YYYY-MM') and b is distinct from a
   and not coalesce((
      (b->>'label' in ('예정 근무','근무 기록','확정 근무') and a->>'label' in ('근무 기록','확정 근무'))
       or (b->>'label' in ('예정 연차','연차') and a->>'label'='연차')
     ) and b->>'minutes' is not null and (a->>'minutes')::numeric >= (b->>'minutes')::numeric
       and (b->>'label' like '예정%' or a->'minutes'=b->'minutes'),false)
 )
 select coalesce(jsonb_agg(jsonb_build_object('date',day,'before',b,'after',a) order by day),'[]')
 from changes
$$;
revoke all on function private.month_end_delta(jsonb,jsonb,date) from public,anon,authenticated;

create function private.month_end_candidates(target date)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  src public.payroll_month_end_revisions;
  actual jsonb;
begin
  select * into src from public.payroll_month_end_revisions
   where payroll_month=(target-interval '1 month')::date and confirmed_at is not null
   order by revision desc limit 1;
  if src.id is null or target>(now() at time zone 'Asia/Seoul')::date then return '{}'; end if;
  actual:=public.private_month_end_attendance(src.payroll_month,target-1);
  return (select coalesce(jsonb_object_agg(s->>'employee_id',
    jsonb_build_object('source',src.id,'name',s->>'name','changes',d.changes,
      'suggestion',case when t.hourly_rate is not null and not exists (
        select from jsonb_array_elements(d.changes) v where
         (v#>>'{before,label}') is distinct from '예정 근무' or (v#>>'{after,label}') is distinct from '결근'
         or v#>>'{before,minutes}' is null)
       then (select -round(sum((v#>>'{before,minutes}')::numeric)*t.hourly_rate/60)
          from jsonb_array_elements(d.changes) v) end)), '{}')
    from jsonb_array_elements(src.draft->'rows') s
    left join jsonb_array_elements(actual) a on a->>'employee_id'=s->>'employee_id'
    cross join lateral (select private.month_end_delta(s->'days',coalesce(a->'days','[]'),src.payroll_month) changes) d
    left join public.employees e on e.employee_id=s->>'employee_id'
    left join lateral (select min(hourly_rate) hourly_rate from public.payroll_employment_terms
      where employee_uuid=e.id and pay_type='hourly' and effective_from<=src.payroll_month
       and coalesce(effective_to,'infinity')>=target-1 having count(*)=1) t on true
    where d.changes<>'[]'::jsonb);
end $$;
revoke all on function private.month_end_candidates(date) from public,anon,authenticated;

-- A single signed decision per employee in the target version. No cumulative updates.
create function private.month_end_settle(draft jsonb, decisions jsonb, candidates jsonb, actor uuid)
returns jsonb language plpgsql set search_path='' as $$
declare
  r jsonb; item jsonb; emp text; rows_out jsonb:='[]'; amount bigint; base bigint;
begin
 if jsonb_typeof(decisions) is distinct from 'object' or actor is null then
   raise exception 'PAYROLL_MONTH_END_SETTLEMENT';
 end if;
 for r in select * from jsonb_array_elements(draft->'rows') loop
   emp:=r->>'employee_id';
   item:=decisions->emp;
   if candidates ? emp or item is not null then
     if not (candidates ? emp) or item->'candidate' is distinct from candidates->emp
        or item->'approved' is distinct from 'true'::jsonb or coalesce(item->>'amount','') !~ '^-?[0-9]{1,9}$'
        or coalesce(item->>'base','') !~ '^[0-9]{1,10}$' or length(trim(coalesce(item->>'reason',''))) not between 1 and 120 then
       raise exception 'PAYROLL_MONTH_END_SETTLEMENT';
     end if;
     amount:=(item->>'amount')::bigint;
     base:=(item->>'base')::bigint;
     if base+amount<>(r->>'gross')::bigint or base>1000000000 then raise exception 'PAYROLL_MONTH_END_SETTLEMENT'; end if;
     r:=r||jsonb_build_object('settlement',jsonb_build_object('candidate',candidates->emp,
       'amount',amount,'base',base,'reason',item->>'reason','approved_by',actor));
     decisions:=decisions-emp;
   end if;
   rows_out:=rows_out||jsonb_build_array(r);
 end loop;
 if decisions<>'{}'::jsonb then raise exception 'PAYROLL_MONTH_END_SETTLEMENT'; end if;
 return jsonb_set(draft,'{rows}',rows_out);
end $$;
revoke all on function private.month_end_settle(jsonb,jsonb,jsonb,uuid) from public,anon,authenticated;

-- Preserve actual punch minutes. Scheduled time, including breaks, limits the base estimate.
create function private.month_end_inputs(items jsonb, target date)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(r||jsonb_build_object(
   'tax_id',coalesce(r->>'tax_id',ref.tax_id),
   'reference_gross',case when ref.period=(target-interval '1 month')::date then ref.gross end,
   'reference_deduction',case when ref.period=(target-interval '1 month')::date then ref.deduction end,
   'daily_hours',t.daily_scheduled_hours,'hourly',case when t.pay_type='hourly' then t.hourly_rate end,
   'salary',case when t.pay_type='monthly' and e.hired_on<=target and
      coalesce(e.departed_on,'infinity')>=(target+interval '1 month -1 day')::date then t.monthly_salary end
 )), '[]')
 from jsonb_array_elements(items) r
 join public.employees e on e.employee_id=r->>'employee_id'
 left join lateral (select * from private.month_end_reference seed where seed.employee_uuid=e.id
   and seed.period<target order by seed.period desc limit 1) ref on true
 left join lateral (
   select pay_type,hourly_rate,monthly_salary,daily_scheduled_hours from public.payroll_employment_terms
   where employee_uuid=e.id and effective_from<=greatest(e.hired_on,target)
     and coalesce(effective_to,'infinity')>=least(e.departed_on,(target+interval '1 month -1 day')::date)
   order by effective_from desc limit 1
 ) t on true
$$;
revoke all on function private.month_end_inputs(jsonb,date) from public,anon,authenticated;

-- Extend the existing protected entry point without changing its ACL or role checks.
do $install$
declare
 attendance text:=pg_get_functiondef('public.private_month_end_attendance(date,date)'::regprocedure);
 rpc text:=pg_get_functiondef('public.payroll_month_end(date,text,jsonb)'::regprocedure);
begin
 if position('when day>p_cutoff then' in attendance)=0 or position('private.month_end_roster_display(canonical,true)' in rpc)=0
    or position('if (latest.draft-' in rpc)=0 or position('attendance_check:=' in rpc)=0
    or position('select id,day,label,case' in attendance)=0 or position('''label'',label,''minutes'',minutes' in attendance)=0 then
   raise exception 'Unexpected month-end function version';
 end if;
 attendance:=replace(attendance,'when day>p_cutoff then', $part$
     when not confirmed and day=p_cutoff and day=(now() at time zone 'Asia/Seoul')::date
       and schedule->>'is_workday'='true' and schedule->>'leave_portion' is distinct from 'full'
       and status='work' and out_at is null and cout is null
       and (cin is null or in_at is not null) then '예정 근무'
     when day>p_cutoff then$part$);
 attendance:=replace(attendance,'select id,day,label,case',
   'select id,day,label,(schedule->>''scheduled_minutes'')::numeric scheduled,case');
 attendance:=replace(attendance,'''label'',label,''minutes'',minutes',
   '''label'',label,''minutes'',minutes,''scheduled'',scheduled');
 -- Only reuse earlier confirmed mappings or the same month's saved draft.
 attendance:=replace(attendance,'rev.payroll_month<=p_month and a.value',
   'rev.payroll_month<=p_month and (rev.payroll_month=p_month or rev.confirmed_at is not null) and a.value');
 execute attendance;

 rpc:=replace(rpc,'private.month_end_roster_display(canonical,true)',
   $part$private.month_end_roster_display(private.month_end_inputs(canonical,p_month),true),
     'candidates',private.month_end_candidates(p_month)$part$);
 rpc:=replace(rpc,'if (latest.draft-', $part$
   perform pg_advisory_xact_lock(183836,(p_month-interval '1 month')::date-date '2020-01-01');
   draft:=private.month_end_settle(draft,coalesce(p_data->'decisions','{}'),private.month_end_candidates(p_month),actor);
   if (latest.draft-$part$);
 rpc:=replace(rpc,'attendance_check:=', $part$
   perform pg_advisory_xact_lock(183836,(p_month-interval '1 month')::date-date '2020-01-01');
   if exists (select from jsonb_array_elements(latest.draft->'rows') r
      cross join (select private.month_end_candidates(p_month) as items offset 0) c
      where r#>'{settlement,candidate}' is distinct from c.items->(r->>'employee_id')) then
     raise exception 'PAYROLL_MONTH_END_SETTLEMENT';
   end if;
   attendance_check:=$part$);
 execute rpc;
end $install$;
