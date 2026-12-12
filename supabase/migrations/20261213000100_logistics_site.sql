-- Draft only. No credentials, public table access or changes to existing ledgers.
begin;
create schema logistics_web;
revoke all on schema logistics_web from public,anon,authenticated;
grant usage on schema logistics_web to anon,authenticated;
create table logistics_web.config (
 singleton boolean primary key default true check(singleton),
 statement_enabled boolean not null default false,
 gateway_hash bytea not null check(octet_length(gateway_hash)=32),
 auth_origin text not null check(auth_origin ~ '^https://[a-z0-9.-]+$')
);
create table logistics_web.inquiries (
 id uuid primary key, created_at timestamptz not null default now(),
 request jsonb not null, closed_by uuid references public.profiles(id)
);
create index logistics_inbox_time on logistics_web.inquiries(created_at desc);
create table logistics_web.members (
 uid uuid primary key, email text not null, company text not null, applied_at timestamptz not null default now(),
 customer_id uuid references logistics_private.customers(id),
 status text not null default 'pending' check(status in ('pending','approved','blocked')),
 reviewed_by uuid references public.profiles(id), reviewed_at timestamptz,
 check((status='approved')=(customer_id is not null))
);
create table logistics_web.decisions (
 uid uuid not null, customer_id uuid, action text not null, actor uuid not null, at timestamptz not null default now()
);
alter table logistics_web.decisions enable row level security;
create table logistics_web.throttle (client text primary key, since timestamptz not null, hits int not null);
alter table logistics_web.config enable row level security;
alter table logistics_web.inquiries enable row level security;
alter table logistics_web.members enable row level security;
alter table logistics_web.throttle enable row level security;
revoke all on all tables in schema logistics_web from public,anon,authenticated;

create function logistics_web.staff(action text, item uuid, proof text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare staff_id uuid:=logistics_private.assert_access(); target uuid;
begin
 if action='topups' or action like 'topup.%' then
  return logistics_web.staff_topup(action,item,proof);
 end if;
 if action='list' then
  return coalesce((select jsonb_agg(to_jsonb(i) order by created_at desc) from
   (select id,created_at,request from logistics_web.inquiries where closed_by is null order by created_at desc limit 100) i),'[]');
 elsif action='close' then
  update logistics_web.inquiries set closed_by=staff_id where id=item and closed_by is null;
 elsif action='members' then
  return coalesce((select jsonb_agg(to_jsonb(m) order by (status='pending') desc,applied_at desc) from logistics_web.members m),'[]');
 elsif action in ('approve','block') then
  if action='approve' then
   target:=proof::uuid;
   if target is null then raise exception 'INVALID';end if;
  end if;
  update logistics_web.members set customer_id=target,reviewed_by=staff_id,reviewed_at=now(),
   status=case when action='approve' then 'approved' else 'blocked' end
   where uid=item and ((action='approve' and status in ('pending','blocked')) or (action='block' and status in ('approved','pending')));
  if not found then raise exception 'STALE';end if;
  insert into logistics_web.decisions values(item,target,action,staff_id,now());
 else raise exception 'INVALID'; end if;
 return '{"ok":true}';
end $$;
create function public.logistics_site_staff(p_action text,p_item uuid default null,p_proof text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select logistics_web.staff(p_action,p_item,p_proof)
$$;
revoke all on function logistics_web.staff(text,uuid,text),public.logistics_site_staff(text,uuid,text) from public,anon,authenticated;
grant execute on function logistics_web.staff(text,uuid,text),public.logistics_site_staff(text,uuid,text) to authenticated;

create function logistics_web.gateway(secret text, client_key text, payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 hits_count int; ref uuid; cid uuid; req jsonb; month_start timestamptz;
begin
 if not exists(select 1 from logistics_web.config where gateway_hash=sha256(convert_to(secret,'UTF8')))
   or client_key is null or client_key !~ '^[0-9a-f]{64}$' then raise exception 'DENIED'; end if;
 delete from logistics_web.throttle where since<now()-interval '10 minutes';
 insert into logistics_web.throttle values(client_key,now(),1)
  on conflict(client) do update set hits=logistics_web.throttle.hits+1 returning hits into hits_count;
 if hits_count>60 then return null; end if;
 if payload->>'action'='submit' then
  if hits_count>20 then return null; end if;
  ref:=(payload->>'id')::uuid;
  req:=payload->'request';
  if not coalesce(jsonb_typeof(req)='object' and
    req - array['mode','qty','box','ship','repack','height','label'] = '{}'::jsonb and
    req->>'mode' in ('export','local') and
    jsonb_typeof(req->'qty')='number' and req->>'qty' ~ '^([1-9][0-9]{0,3}|10000)$' and
    req->>'box' in ('basic','u1','u2','u21','u3','u4','u5','provided') and
    jsonb_typeof(req->'ship')='number' and req->>'ship' ~ '^[0-5]$' and
    jsonb_typeof(req->'repack')='boolean' and jsonb_typeof(req->'height')='boolean' and
    jsonb_typeof(req->'label')='boolean',false) then return null; end if;
  insert into logistics_web.inquiries(id,request) values(ref,req) on conflict(id) do nothing;
  if not exists(select 1 from logistics_web.inquiries where id=ref and request=req) then return null; end if;
  return jsonb_build_object('id',ref);
 end if;
 if payload->>'action'='statement' and exists(select 1 from logistics_web.config
    where statement_enabled and auth_origin=payload->>'issuer')
    and (payload->>'month' in ('latest','topup') or payload->>'month' ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$') then
  if coalesce(length(payload->>'email'),0) not between 3 and 320 or
     coalesce(length(btrim(payload->>'company')),0) not between 1 and 60 then return null;end if;
  insert into logistics_web.members(uid,email,company)
    values((payload->>'uid')::uuid,payload->>'email',btrim(payload->>'company')) on conflict(uid) do nothing;
  select customer_id into cid from logistics_web.members
    where uid=(payload->>'uid')::uuid and email=payload->>'email' and status='approved' for share;
  if cid is null then
   return jsonb_build_object('status',case when exists(select 1 from logistics_web.members
    where uid=(payload->>'uid')::uuid and email=payload->>'email' and status='pending') then 'pending' else 'blocked' end);
  end if;
  if payload->>'month'='topup' then
   return logistics_web.customer_topup(cid,(payload->>'uid')::uuid,payload->'operation');
  end if;
  if payload->>'month'<>'latest' then month_start:=((payload->>'month')||'-01 00:00:00+09')::timestamptz;end if;
  return (with ledger as (
    select e.*,case when e.type='deposit' then e.amount else -e.amount end delta
    from logistics_private.entries e where e.customer_id=cid
   ), period as (
    select l.*,q.number,q.snapshot from ledger l left join logistics_private.quotes q
     on q.id=l.quote_id and q.customer_id=cid
    where month_start is not null and l.created_at>=month_start and l.created_at<((month_start at time zone 'Asia/Seoul')+interval '1 month') at time zone 'Asia/Seoul'
   ), selected_quotes as (
    select number,snapshot,total,id,created_at from logistics_private.quotes
    where customer_id=cid and (month_start is null or
      (created_at>=month_start and created_at<((month_start at time zone 'Asia/Seoul')+interval '1 month') at time zone 'Asia/Seoul'))
    order by created_at desc,id desc limit case when month_start is null then 1 end
   )
   select jsonb_build_object(
    'status','approved',
    'quotes',coalesce((select jsonb_agg(jsonb_build_object(
      'number',q.number,'date',q.snapshot->'issueDate','issuer',q.snapshot->'issuer',
      'customer',q.snapshot->'customerName','total',q.total,'validity',q.snapshot->'validity',
      'lines',(select coalesce(jsonb_agg(jsonb_build_object('label',v->'label','qty',v->'quantity',
        'price',v->'unitPrice','amount',v->'amount')),'[]') from jsonb_array_elements(q.snapshot->'lines') v where (v->>'quantity')::numeric>0),
      'storage',q.snapshot#>'{calculation,storageAmount}','discount',q.snapshot->'discount',
      'supply',q.snapshot#>'{calculation,supply}','vat',q.snapshot#>'{calculation,vat}','fee',q.snapshot#>'{calculation,platform}',
      'state',case when exists(select 1 from logistics_private.entries e where e.customer_id=cid and e.quote_id=q.id and e.source='reversal') then 'reversed'
        when exists(select 1 from logistics_private.entries e where e.customer_id=cid and e.quote_id=q.id and e.source='quote') then 'charged' else 'confirmed' end
     ) order by q.created_at desc,q.id desc) from selected_quotes q),'[]'),
    'balance',coalesce((select sum(delta) from ledger),0),
    'used',coalesce((select sum(-delta) from period where source in ('manual','quote') or (source='reversal' and type='deposit')),0),
    'entries',coalesce((select jsonb_agg(jsonb_build_object(
     'at',created_at,'source',source,'delta',delta,'number',number,
     'bonus',(select t.bonus from logistics_web.topups t where t.entry_id=period.id and t.customer_id=cid),
     'lines',(select coalesce(jsonb_agg(jsonb_build_object(
       'kind',case when v->>'key' like 'extra-%' then 'extra' when v->>'key' like 'innerBox%' then 'innerBox' else v->>'key' end,
       'qty',v->'quantity','amount',v->'amount')),'[]') from jsonb_array_elements(snapshot->'lines') v where (v->>'quantity')::numeric>0),
     'storage',snapshot#>'{calculation,storageAmount}','discount',snapshot->'discount',
     'vat',snapshot#>'{calculation,vat}','fee',snapshot#>'{calculation,platform}'
    ) order by created_at desc,id) from period),'[]')));
 end if;
 return null;
end $$;
create function public.logistics_site_gateway(p_secret text,p_client text,p_payload jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select logistics_web.gateway(p_secret,p_client,p_payload)
$$;
revoke all on function logistics_web.gateway(text,text,jsonb),public.logistics_site_gateway(text,text,jsonb) from public,anon,authenticated;
grant execute on function logistics_web.gateway(text,text,jsonb),public.logistics_site_gateway(text,text,jsonb) to anon;
commit;
