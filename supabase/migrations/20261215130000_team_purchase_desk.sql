begin;

-- Internal approval and receipt-location records only. No payment is initiated.
create table team_desk.purchases(
 id uuid primary key,
 seat text not null references team_desk.seats(seat) check(seat in ('shipping','office','field')),
 item text not null check(length(item) between 1 and 120),
 vendor text not null check(length(vendor) between 1 and 120),
 stock text not null check(length(stock)<=60),
 qty text not null check(length(qty) between 1 and 60),
 amount int not null check(amount between 1 and 999999999),
 due date not null check(due between date '0001-01-01' and date '9999-12-31'),
 stage text not null check(stage in ('pending','approved','closed','declined')),
 revision int not null check(revision>0),
 note text not null check(length(note)<=600),
 approved int,
 approved_on date,
 card text not null check(card in ('director','held','returned')),
 actual int,
 receipt text,
 paid_on date,
 events jsonb not null,
 check((stage in ('approved','closed'))=(approved is not null)),
 check((approved_on is null)=(approved is null)),
 check(approved=amount),
 check((stage='closed' and actual is not null and actual between 1 and approved
   and receipt is not null and length(receipt) between 1 and 120 and paid_on is not null and paid_on>=approved_on)
   or (stage<>'closed' and actual is null and receipt is null and paid_on is null))
);
alter table team_desk.purchases enable row level security;
revoke all on team_desk.purchases from public,anon,authenticated;

create function team_desk.purchase_ops(op text,data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 who text;
 order_id uuid;
 p team_desk.purchases;
 output jsonb;
 changed timestamptz;
 today date;
 notes text;
 allowed text[];
begin
 -- Reuse the live appointment, actual/effective role and simulation checks.
 -- No date is supplied to journal, so it returns no task details.
 perform team_desk.run('journal','{}'::jsonb);
 select seat into strict who from team_desk.seats where account=actor_id;
 if jsonb_typeof(data) is distinct from 'object' or octet_length(data::text)>12000 then
   raise exception 'INVALID';
 end if;
 if op in ('summary','list') and data<>'{}' then raise exception 'INVALID'; end if;
 if op='summary' then
   select jsonb_build_object('pending',count(*) filter(where b.stage='pending'),
      'approved',count(*) filter(where b.stage='approved'),'held',count(*) filter(where b.card='held'))
     into output from team_desk.purchases b where who='director' or b.seat=who;
   return output;
 elsif op='list' then
   select jsonb_agg((to_jsonb(b)-'events')||jsonb_build_object('events',
     (select jsonb_agg(ev-'actor' order by n) from jsonb_array_elements(b.events) with ordinality as a(ev,n)))
     order by (b.stage in ('closed','declined')),b.due,b.id)
     into output from team_desk.purchases b where who='director' or b.seat=who;
   return coalesce(output,'[]');
 end if;

 -- Accept only the fields belonging to this transition. Derive all authority,
 -- approval terms, event timestamps and amounts from the locked server row.
 allowed:=case
   when op in ('request','revise') then array['item','vendor','stock','qty','amount','due']
   when op='finish' then array['actual','receipt','paid_on','received','stocked']
   when op='card' then array['card']
   when op in ('approve','decline','cancel') then array[]::text[]
 end;
 if allowed is null then raise exception 'INVALID'; end if;
 allowed:=allowed||array['id','note'];
 if op<>'request' then allowed:=array_append(allowed,'revision'); end if;
 if data-allowed<>'{}' or data->>'id' is null
    or (data ? 'note' and jsonb_typeof(data->'note')<>'string') then raise exception 'INVALID'; end if;
 order_id:=(data->>'id')::uuid;
 notes:=trim(coalesce(data->>'note',''));
 if length(notes)>600 or (op in ('revise','decline','cancel') and notes !~ '[^[:space:]]') then raise exception 'INVALID'; end if;
 -- Keep long payment identifiers out of free-text fields too.
 if exists(select from jsonb_each_text(data) a(k,v)
           where k in ('item','vendor','stock','qty','note') and v ~ '([0-9][^[:alnum:]]*){12}[0-9]') then
   raise exception 'INVALID';
 end if;

 if op='request' then
   if who='director' then raise insufficient_privilege; end if;
   p.id:=order_id;
   p.seat:=who;
   p.revision:=1;
   p.card:='director';
   p.events:='[]';
 else
   select * into p from team_desk.purchases b where b.id=order_id and (who='director' or b.seat=who) for update;
   if not found or data->>'revision' is distinct from p.revision::text then raise exception 'STALE'; end if;
   p.revision:=p.revision+1;
 end if;
 changed:=clock_timestamp();
 today:=(changed at time zone 'Asia/Seoul')::date;
 if op in ('request','revise') then
   if who<>p.seat or (op='revise' and p.stage<>'approved') then raise insufficient_privilege; end if;
   if exists(select from unnest(array['item','vendor','qty']) k where
          jsonb_typeof(data->k) is distinct from 'string' or data->>k !~ '[^[:space:]]')
      or (data ? 'stock' and jsonb_typeof(data->'stock')<>'string')
      or length(data->>'item')>120 or length(data->>'vendor')>120
      or length(data->>'qty')>60 or length(data->>'stock')>60
      or coalesce(data->>'amount','') !~ '^[1-9][0-9]{0,8}$'
      or coalesce(data->>'due','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID'; end if;
   p.item:=trim(data->>'item');
   p.vendor:=trim(data->>'vendor');
   p.stock:=trim(coalesce(data->>'stock',''));
   p.qty:=trim(data->>'qty');
   p.amount:=(data->>'amount')::int;
   p.due:=(data->>'due')::date;
   p.stage:='pending';
   p.approved:=null;
   p.approved_on:=null;
 elsif op='approve' then
   if who<>'director' or p.stage<>'pending' or exists(
     select from jsonb_array_elements(p.events) ev where ev->>'op' in ('request','revise') and ev->>'actor'=actor_id::text
   ) then raise insufficient_privilege; end if;
   p.stage:='approved';
   p.approved:=p.amount;
   p.approved_on:=today;
 elsif op in ('decline','cancel') then
   if op='decline' and (who<>'director' or p.stage<>'pending')
      or op='cancel' and (who<>p.seat or p.stage not in ('pending','approved')) then raise insufficient_privilege; end if;
   p.stage:='declined';
   p.approved:=null;
   p.approved_on:=null;
 elsif op='finish' then
   if who<>p.seat or p.stage<>'approved' then raise insufficient_privilege; end if;
   if coalesce(data->>'actual','') !~ '^[1-9][0-9]{0,8}$' then raise exception 'INVALID'; end if;
   p.actual:=(data->>'actual')::int;
   if p.actual>p.approved then raise exception 'OVER_LIMIT'; end if;
   if data->'received' is distinct from 'true'::jsonb or data->'stocked' is distinct from 'true'::jsonb
      or coalesce(data->>'paid_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID'; end if;
   p.paid_on:=(data->>'paid_on')::date;
   if p.paid_on not between p.approved_on and today then raise exception 'INVALID'; end if;
   p.receipt:=trim(data->>'receipt');
   if jsonb_typeof(data->'receipt') is distinct from 'string' or p.receipt !~ '[^[:space:]]'
      or length(p.receipt)>120 or p.receipt ~* '([0-9][^[:alnum:]]*){12}[0-9]|[[:cntrl:]<>:]|//|www[.]'
      then raise exception 'INVALID_RECEIPT'; end if;
   p.stage:='closed';
 elsif op='card' then
   -- A card already issued can still be returned after cancellation, revision or completion.
   if not coalesce((p.stage='approved' and p.card<>'held' and data->>'card'='held')
      or (p.card='held' and data->>'card' in ('returned','director')),false) then raise exception 'INVALID'; end if;
   p.card:=data->>'card';
 end if;

 if op<>'card' then p.note:=notes; end if;
 p.events:=p.events||jsonb_build_array(jsonb_build_object(
   'actor',actor_id,'seat',who,'op',op,'at',changed,'stage',p.stage,'card',p.card,'note',notes,
   'item',p.item,'vendor',p.vendor,'stock',p.stock,'qty',p.qty,'amount',p.amount,'due',p.due,
   'approved',p.approved,'approved_on',p.approved_on,'actual',p.actual,'paid_on',p.paid_on));
 if op='request' then
   insert into team_desk.purchases select (p).* on conflict (id) do nothing;
   if not found then raise exception 'STALE'; end if;
 else
   update team_desk.purchases set
     item=p.item,vendor=p.vendor,stock=p.stock,qty=p.qty,amount=p.amount,due=p.due,stage=p.stage,
     revision=p.revision,note=p.note,approved=p.approved,approved_on=p.approved_on,card=p.card,
     actual=p.actual,receipt=p.receipt,paid_on=p.paid_on,events=p.events where id=p.id;
 end if;
 insert into team_desk.access_log(actor,action,item) values(actor_id,'purchase_'||op,p.id);
 return 'true';
end $$;
revoke all on function team_desk.purchase_ops(text,jsonb) from public,anon;
grant execute on function team_desk.purchase_ops(text,jsonb) to authenticated;
create function public.purchase_desk_v1(op text,data jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select team_desk.purchase_ops(op,data)$$;
revoke all on function public.purchase_desk_v1(text,jsonb) from public,anon;
grant execute on function public.purchase_desk_v1(text,jsonb) to authenticated;

-- Only generated dated cases use a case key. Ordinary and repeating work can share a title.
create unique index office_case_once on team_desk.tasks(title)
 where rule_id is null and stage not in ('idea','declined') and title ~ '^\[(입사|퇴사|근태|연차|공단|환경정화|홍보)\] .+ · [0-9]{4}-[0-9]{2}-[0-9]{2} · [0-9]{1,2}번$';

-- The checklist lives inside the original task history, including across handovers.
create function team_desk.is_office_job(title text) returns boolean
 language sql immutable strict set search_path='' as $$
 select title ~ '^\[(입사|퇴사|근태|연차|공단|환경정화|홍보)\] '
$$;
revoke all on function team_desk.is_office_job(text) from public,anon,authenticated;

create function team_desk.require_checks() returns trigger
 language plpgsql set search_path='' as $$
begin
 if team_desk.is_office_job(old.title) and
    (old.history->-1->'checks' is distinct from '[0,1,2,3]'::jsonb
     or old.history->-1->>'actor' is distinct from auth.uid()::text)
 then raise exception 'CHECKS_REQUIRED'; end if;
 return new;
end $$;
revoke all on function team_desk.require_checks() from public,anon,authenticated;
create trigger office_checks before update of stage on team_desk.tasks
 for each row when (old.stage='doing' and new.stage in ('review','closed'))
 execute function team_desk.require_checks();

create function team_desk.office_check(op text,data jsonb) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 job team_desk.tasks;
 selected jsonb:=data->'checks';
 normalized jsonb;
begin
 if op is null or op not in ('progress','complete') or jsonb_typeof(selected) is distinct from 'array'
   or octet_length(data::text)>8000 then raise exception 'INVALID'; end if;
 -- Existing gate checks employment, appointed seat, actual role and simulation.
 perform team_desk.run('journal','{}'::jsonb);
 select t.* into job from team_desk.tasks t join team_desk.seats s on s.seat=t.seat
  where t.id=(data->>'id')::uuid and s.account=actor for update of t;
 if not found or job.revision is distinct from (data->>'revision')::int or job.stage<>'doing'
    or not team_desk.is_office_job(job.title) then raise exception 'STALE'; end if;
 select coalesce(jsonb_agg(distinct n order by n),'[]'::jsonb) into normalized
   from jsonb_array_elements(selected) q(n) where n in ('0','1','2','3');
 if jsonb_array_length(normalized)<>jsonb_array_length(selected) then raise exception 'INVALID'; end if;
 if op='complete' and (jsonb_array_length(normalized)<>4 or data->>'stage' is distinct from
    (case when job.requires_review then 'review' else 'closed' end)) then raise exception 'CHECKS_REQUIRED'; end if;
 update team_desk.tasks set revision=revision+1,
   history=history||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'actor',actor,'stage','doing',
     'checks',normalized,'note','체크리스트 '||jsonb_array_length(normalized)||'/4')) where id=job.id;
 if op='complete' then
   return team_desk.run('move',jsonb_build_object('id',job.id,'revision',job.revision+1,
     'stage',data->>'stage','note',data->'note'));
 end if;
 return 'true';
end $$;
revoke all on function team_desk.office_check(text,jsonb) from public,anon;
grant execute on function team_desk.office_check(text,jsonb) to authenticated;
create function public.office_check_v1(op text,data jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select team_desk.office_check(op,data)$$;
revoke all on function public.office_check_v1(text,jsonb) from public,anon;
grant execute on function public.office_check_v1(text,jsonb) to authenticated;

commit;
