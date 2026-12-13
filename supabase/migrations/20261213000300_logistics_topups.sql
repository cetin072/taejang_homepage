-- Additive, requires the logistics_site and minimum_deposit migrations.
begin;
create table logistics_web.bank (
 singleton boolean primary key default true check(singleton),
 details jsonb not null check (jsonb_typeof(details)='object' and details ?& array['bank','account','holder']
   and coalesce(length(btrim(details->>'bank')),0) between 1 and 40
   and coalesce(length(btrim(details->>'holder')),0) between 1 and 60
   and coalesce(details->>'account','') ~ '^[0-9]{6,24}$'),
 -- NULL is reserved for initial provisioning by the DB owner. ERP changes always record the actor.
 updated_by uuid references public.profiles(id),
 updated_at timestamptz not null default now()
);
create table logistics_web.topups (
 id uuid primary key default gen_random_uuid(), nonce uuid unique not null, number bigint generated always as identity unique,
 customer_id uuid not null references logistics_private.customers(id),
 applicant uuid not null references logistics_web.members(uid),
 payer text not null check(length(btrim(payer)) between 1 and 40),
 principal integer not null check(principal in (100000,200000,500000)),
 bonus integer generated always as (case principal when 100000 then 1000 when 200000 then 3000 when 500000 then 10000 end) stored,
 bank jsonb not null, created_at timestamptz not null default now(),
 status text not null default 'waiting' check(status in ('waiting','reported','review','approved','cancelled')),
 reviewed_by uuid references public.profiles(id), reviewed_at timestamptz,
 entry_id uuid unique references logistics_private.entries(id),
 check((status='approved')=(entry_id is not null))
);
create unique index logistics_active_topup on logistics_web.topups(customer_id)
 where status in ('waiting','reported','review');
alter table logistics_web.bank enable row level security;
alter table logistics_web.topups enable row level security;
revoke all on logistics_web.bank,logistics_web.topups from public,anon,authenticated;

-- Called only after the verified membership lookup. Do not accept a customer ID from the browser.
create function logistics_web.customer_topup(cid uuid,uid_arg uuid,op jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare account jsonb; ref uuid; cmd text:=op->>'cmd';
begin
 perform 1 from logistics_private.customers where id=cid for update;
 select details into account from logistics_web.bank;
 if cmd='create' then
  if account is null or op->>'amount' not in ('100000','200000','500000')
   or coalesce(length(btrim(op->>'payer')),0) not between 1 and 40 then return null; end if;
  ref:=(op->>'id')::uuid;
  if not exists(select 1 from logistics_web.topups where customer_id=cid and status in ('waiting','reported','review')) then
   insert into logistics_web.topups(nonce,customer_id,applicant,payer,principal,bank)
    values(ref,cid,uid_arg,btrim(op->>'payer'),(op->>'amount')::int,account) on conflict(nonce) do nothing;
  end if;
 elsif cmd in ('report','cancel') then
  update logistics_web.topups set status=case when cmd='report' then 'reported' else 'cancelled' end
   where id=(op->>'id')::uuid and customer_id=cid and status='waiting';
 elsif cmd is distinct from 'list' then return null;
 end if;
 return jsonb_build_object('status','approved','enabled',account is not null,
  'balance',(select coalesce(sum(case type when 'deposit' then amount else -amount end),0)
     from logistics_private.entries where customer_id=cid),
  'requests',coalesce((select jsonb_agg(jsonb_build_object(
    'id',t.id,'number',t.number,'payer',t.payer,'principal',t.principal,'bonus',t.bonus,'created',t.created_at,
    'status',case when exists(select 1 from logistics_private.entries e where e.reversal_of=t.entry_id) then 'reversed' else t.status end,
    'bank',case when t.status in ('waiting','reported') then t.bank end
   ) order by t.number desc) from logistics_web.topups t where t.customer_id=cid),'[]'));
end $$;

create function logistics_web.staff_topup(cmd text,item uuid,proof text)
returns jsonb language plpgsql set search_path='' as $$
declare actor uuid:=logistics_private.assert_access(); r logistics_web.topups%rowtype; details_arg jsonb;
 can_edit boolean:=public.private_actual_role_codes() && array['operations_manager','ceo']
   and public.private_effective_role_codes() && array['operations_manager','ceo'];
begin
 if cmd='topups' then
  return jsonb_build_object('bank',(select details from logistics_web.bank),'canEdit',can_edit,
   'rows',coalesce((select jsonb_agg(jsonb_build_object(
    'id',t.id,'number',t.number,'name',c.name,'payer',t.payer,'principal',t.principal,'bonus',t.bonus,
    'created',t.created_at,'reviewed',t.reviewed_at,'bank',t.bank,'reviewer',p.display_name,
    'status',case when exists(select 1 from logistics_private.entries e where e.reversal_of=t.entry_id) then 'reversed' else t.status end
   ) order by case t.status when 'reported' then 0 when 'review' then 1 when 'waiting' then 2 else 3 end,t.number desc)
   from logistics_web.topups t join logistics_private.customers c on c.id=t.customer_id
   left join public.profiles p on p.id=t.reviewed_by),'[]'));
 elsif cmd='topup.bank' then
  if can_edit is not true then raise exception 'LOGISTICS_FORBIDDEN';end if;
  details_arg:=proof::jsonb;
  if coalesce(length(btrim(details_arg->>'bank')),0) not between 1 and 40 or
    coalesce(length(btrim(details_arg->>'holder')),0) not between 1 and 60 or
    coalesce(details_arg->>'account','') !~ '^[0-9]{6,24}$' then raise exception 'INVALID';end if;
  insert into logistics_web.bank(details,updated_by) values(jsonb_build_object('bank',btrim(details_arg->>'bank'),
    'account',details_arg->>'account','holder',btrim(details_arg->>'holder')),actor)
    on conflict(singleton) do update set details=excluded.details,updated_by=actor,updated_at=now();
  return '{"ok":true}';
 end if;
 select * into strict r from logistics_web.topups where id=item for update;
 if cmd='topup.approve' and r.status='approved' then return '{"ok":true}';end if;
 if r.status not in ('waiting','reported','review') then raise exception 'STALE';end if;
 if cmd='topup.approve' then
  if proof is distinct from r.principal::text then raise exception 'AMOUNT_MISMATCH';end if;
  perform logistics_private.mutate(r.id,'wallet.deposit',jsonb_build_object('customerId',r.customer_id,
   'amount',r.principal+r.bonus,'memo','홈페이지 #'||r.number||' · 입금 '||r.principal||'원 + 보너스 '||r.bonus||'원'));
  update logistics_web.topups set status='approved',entry_id=r.id,reviewed_by=actor,reviewed_at=now() where id=item;
 elsif cmd in ('topup.review','topup.cancel') then
  update logistics_web.topups set status=case cmd when 'topup.review' then 'review' else 'cancelled' end,
   reviewed_by=actor,reviewed_at=now() where id=item;
 else raise exception 'INVALID';end if;
 return '{"ok":true}';
end $$;
revoke all on function logistics_web.staff_topup(text,uuid,text),logistics_web.customer_topup(uuid,uuid,jsonb) from public,anon,authenticated;
-- Avoid entering the same pending website payment via the manual ERP form.
create function logistics_web.guard_deposit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from logistics_web.topups t where t.customer_id=new.customer_id
  and t.status in ('waiting','reported','review') and t.id<>new.id)
 then raise exception 'TOPUP_PENDING';end if;
 return new;
end $$;
revoke all on function logistics_web.guard_deposit() from public,anon,authenticated;
create trigger logistics_guard_deposit before insert on logistics_private.entries for each row
 when (new.source='deposit') execute function logistics_web.guard_deposit();
commit;
