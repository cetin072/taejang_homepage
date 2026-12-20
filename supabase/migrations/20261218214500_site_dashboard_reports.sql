-- Append-only reports. Each authenticated workflow owns just one stream.
create table site_dashboard.reports(
  source text not null,
  run_key text not null,
  received timestamptz not null default clock_timestamp(),
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  primary key(source,run_key)
);
alter table site_dashboard.reports enable row level security;
revoke all on site_dashboard.reports from public,anon,authenticated;
create index reports_latest on site_dashboard.reports(source,received desc);

create function site_dashboard.frame(base jsonb, cutoff timestamptz, allowed text[])
returns jsonb language sql stable set search_path='' as $$
 with rows as (
   select s,ord, r.received as src_at, r.payload as src,
          h.received as ping_at,h.payload->(s->>'id') as ping
   from jsonb_array_elements(base->'sites') with ordinality as x(s,ord)
   left join lateral (select received,payload from site_dashboard.reports
     where source=s->>'id' and received<=cutoff order by received desc limit 1) r on true
   left join lateral (select received,payload from site_dashboard.reports
     where source='health' and received<=cutoff and received>(base->>'checkedAt')::timestamptz
     order by received desc limit 1) h on true
   where allowed is null or s->>'id'=any(allowed)
 ), merged as (
   select ord, s || coalesce(src-'latest','{}'::jsonb) || jsonb_build_object(
     'sourceAt',src_at,'healthAt',coalesce(ping_at,(base->>'checkedAt')::timestamptz),
     'health',coalesce(ping,s->'health'),
     'latest',case when src->>'latest' is not null and
       (s->>'latest' is null or left(src#>>'{latest,at}',10)>=left(s#>>'{latest,at}',10))
       then src->'latest' else s->'latest' end
   ) v from rows
 )
 select jsonb_build_object('checkedAt',base->'checkedAt','sites',
   coalesce(jsonb_agg(v || jsonb_build_object('alerts',array_remove(array[
     case when v#>>'{health,status}'='실패' then '접속 실패' end,
     case when v#>>'{publication,status}'='발행 지연' then '발행 지연' end,
     case when v#>>'{run,status}'='실패' then '자동화 실패' end,
     case v->>'stock' when '0' then '원고 소진' when '1' then '원고 1편 남음' end
   ],null)) order by ord),'[]'::jsonb)) from merged;
$$;
revoke all on function site_dashboard.frame(jsonb,timestamptz,text[]) from public,anon,authenticated;

create function public.site_dashboard_receive(p_source text,p_run text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t timestamptz; result jsonb;
begin
  insert into site_dashboard.reports(source,run_key,payload) values(p_source,p_run,p_data)
    on conflict do nothing returning received into t;
  if t is null then return '{"duplicate":true}'::jsonb; end if;
  if p_source='ops' then
    select jsonb_agg(jsonb_build_object('id',s->'id','alerts',s->'alerts',
      'unknown',s#>>'{publication,status}' in ('미연동','확인 실패') or s#>>'{run,status}'='확인 실패'))
      into result from jsonb_array_elements(site_dashboard.frame(p_data,t,null)->'sites') s;
  end if;
  return jsonb_build_object('accepted',true,'signals',result);
end $$;
revoke all on function public.site_dashboard_receive(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.site_dashboard_receive(text,text,jsonb) to service_role;

create function public.site_dashboard_health(p_health jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  insert into site_dashboard.reports(source,run_key,payload) values('health',gen_random_uuid()::text,p_health);
  return true;
end $$;
revoke all on function public.site_dashboard_health(jsonb) from public,anon,authenticated;
grant execute on function public.site_dashboard_health(jsonb) to service_role;

create function public.site_dashboard_snapshot(p_history boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb:=public.site_dashboard_access('read'); allowed text[]; result jsonb;
begin
  if ctx is null then return null; end if;
  if not (ctx->>'owner')::boolean then
    allowed:=array(select jsonb_array_elements_text(ctx->'sites'));
  end if;
  if p_history then
    with frames as (
      select payload,received,lead(received) over (order by received) as until_at
      from site_dashboard.reports where source='ops' order by received desc limit 6
    )
    select jsonb_agg(site_dashboard.frame(payload,until_at-interval '1 microsecond',allowed)
      order by received desc) into result from frames where until_at is not null;
    return jsonb_build_object('history',coalesce(result,'[]'::jsonb),'partial',false);
  end if;
  select site_dashboard.frame(payload,clock_timestamp(),allowed) into result
    from site_dashboard.reports where source='ops' order by received desc limit 1;
  return (ctx-'sites') || coalesce(result,'{"sites":[],"checkedAt":null}'::jsonb)
    || jsonb_build_object('canRefresh',ctx->'owner');
end $$;
revoke all on function public.site_dashboard_snapshot(boolean) from public,anon;
grant execute on function public.site_dashboard_snapshot(boolean) to authenticated;
notify pgrst, 'reload schema';
