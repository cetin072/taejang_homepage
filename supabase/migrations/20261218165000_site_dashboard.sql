-- No automatic grants. Provision the verified owner's Auth UUID separately.
create schema if not exists site_dashboard;
revoke all on schema site_dashboard from public, anon, authenticated;
create table site_dashboard.access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  is_owner boolean not null default false,
  sites text[] not null default '{}',
  requested_at timestamptz,
  check (not is_owner or cardinality(sites)=0)
);
create unique index site_dashboard_single_owner on site_dashboard.access(is_owner) where is_owner;
create table site_dashboard.reviews (
  id bigint generated always as identity primary key,
  site text not null check(site ~ '^[a-z0-9_-]{1,48}$'),
  kind text not null check(kind in ('ads','schedule')),
  value text not null,
  checked_at timestamptz not null default clock_timestamp(),
  reviewer uuid not null,
  reviewer_name text not null
);
create index site_dashboard_latest on site_dashboard.reviews(site,kind,id desc);
alter table site_dashboard.access enable row level security;
alter table site_dashboard.reviews enable row level security;
revoke all on all tables in schema site_dashboard from public,anon,authenticated;

create function public.site_dashboard_access(p_action text default 'access',p_site text default null,p_value text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx jsonb := public.get_my_access_context()::jsonb;
  a site_dashboard.access%rowtype;
  entries jsonb;
begin
  select * into a from site_dashboard.access where user_id=auth.uid();
  if not found or (ctx->>'account_status') is distinct from 'active'
     or (a.is_owner and not coalesce(ctx->'roles' @> '[{"code":"operations_manager"}]'::jsonb,false))
     or (not a.is_owner and cardinality(a.sites)=0) then
    return null;
  end if;
  if p_action='access' then return 'true'::jsonb; end if;
  if p_action <> 'read' and not a.is_owner then raise insufficient_privilege; end if;
  if p_action='refresh' then
    update site_dashboard.access set requested_at=clock_timestamp()
      where user_id=a.user_id and (requested_at is null or requested_at<now()-interval '5 minutes');
    return to_jsonb(found);
  elsif p_action in ('ads','schedule') then
    if p_value is null or
      (p_action='ads' and p_value not in ('미신청','검토 중','승인','조치 필요','미확인')) or
      (p_action='schedule' and p_value not in ('미확인','예약 없음') and
        (p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}[+]09:00$' or p_value::timestamptz <= now()))
      then raise invalid_parameter_value; end if;
    insert into site_dashboard.reviews(site,kind,value,reviewer,reviewer_name)
      values(p_site,p_action,p_value,a.user_id,coalesce(ctx->>'display_name','운영총괄'));
  elsif p_action is distinct from 'read' then raise invalid_parameter_value;
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc),'[]') into entries from (
    select id,site,kind,value,checked_at,reviewer_name,
      row_number() over(partition by site,kind order by id desc) as revision
    from site_dashboard.reviews where a.is_owner or site=any(a.sites)
  ) r where r.revision<=10;
  return jsonb_build_object('owner',a.is_owner,'sites',a.sites,'reviews',entries,'requestedAt',a.requested_at);
end $$;
revoke all on function public.site_dashboard_access(text,text,text) from public,anon;
grant execute on function public.site_dashboard_access(text,text,text) to authenticated;
