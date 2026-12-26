-- One management month can refer to a different or still unknown benefit period.
-- Corrections append a revision. They never change pay, sales or bank entries.
begin;

create table private.payroll_incentive_reviews (
  management_month date not null,
  revision integer not null check (revision > 0),
  entry jsonb not null,
  saved_by uuid not null,
  saved_at timestamptz not null default now(),
  primary key (management_month, revision)
);
alter table private.payroll_incentive_reviews enable row level security;
revoke all on private.payroll_incentive_reviews from public,anon,authenticated,service_role;

create function public.payroll_incentive_review(p_month date, p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  latest private.payroll_incentive_reviews;
  version integer;
  key text;
  fields constant text[] := array['revision','period','applied','decided','received','applied_on','decided_on','received_on'];
begin
  if actor is null or public.private_payroll_operator_allowed() is not true
    or public.private_menu_denied('payroll.manage') is not false
    or exists(select from public.role_simulation_modes where profile_id=actor and expires_at>now()) then
    raise exception using errcode='42501', message='PAYROLL_INCENTIVE_FORBIDDEN';
  end if;
  if p_month is null or extract(day from p_month)<>1 or p_month<date '2020-01-01'
    or p_month>(now() at time zone 'Asia/Seoul')::date then
    raise exception using errcode='22023', message='PAYROLL_INCENTIVE_INVALID';
  end if;

  select * into latest from private.payroll_incentive_reviews
    where management_month=p_month order by revision desc limit 1;
  version := coalesce(latest.revision,0);
  if p_data is null then
    return coalesce(latest.entry,'{}'::jsonb) || jsonb_build_object('revision',version);
  end if;

  if jsonb_typeof(p_data)<>'object' or not (p_data ?& fields) or p_data-fields<>'{}'::jsonb
    or jsonb_typeof(p_data->'revision')<>'number' or p_data->>'revision' !~ '^[0-9]+$'
    or jsonb_typeof(p_data->'period')<>'string' or length(p_data->>'period')>100
    or (p_data->>'period' !~ '[^[:space:]]' and jsonb_strip_nulls(p_data-'revision'-'period')='{}'::jsonb) then
    raise exception using errcode='22023', message='PAYROLL_INCENTIVE_INVALID';
  end if;
  foreach key in array array['applied','decided','received'] loop
    if p_data->key<>'null'::jsonb and (jsonb_typeof(p_data->key)<>'number'
      or p_data->>key !~ '^[0-9]{1,12}$') then
      raise exception using errcode='22023', message='PAYROLL_INCENTIVE_INVALID';
    end if;
    if p_data->(key||'_on')<>'null'::jsonb then
      if p_data->>(key||'_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception using errcode='22023', message='PAYROLL_INCENTIVE_INVALID';
      end if;
      perform (p_data->>(key||'_on'))::date;
    end if;
  end loop;

  if p_data->>'revision'<>version::text then
    raise exception using errcode='40001', message='PAYROLL_INCENTIVE_STALE';
  end if;
  -- A concurrent writer can win between the read and the insert.
  insert into private.payroll_incentive_reviews(management_month,revision,entry,saved_by)
    values (p_month,version+1,p_data-'revision',actor) on conflict do nothing;
  if not found then
    raise exception using errcode='40001', message='PAYROLL_INCENTIVE_STALE';
  end if;
  return p_data || jsonb_build_object('revision',version+1);
exception when datetime_field_overflow or invalid_datetime_format then
  raise exception using errcode='22023', message='PAYROLL_INCENTIVE_INVALID';
end $$;

revoke all on function public.payroll_incentive_review(date,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.payroll_incentive_review(date,jsonb) to authenticated;
commit;
