begin;

-- Private interview work stays outside the ordinary tasks, reports and bulletin.
create table team_desk.followups(
 id uuid primary key references team_desk.interviews(id),
 owner text not null default 'director' references team_desk.seats(seat) check(owner in ('director','field')),
 due date not null check(due between date '0001-01-01' and date '9999-12-31'),
 instruction text not null default '' check(length(instruction)<=1200),
 revision int not null default 1,
 result text check(length(result)<=1200),
 closed timestamptz,
 check(owner<>'field' or instruction ~ '[^[:space:]]'),
 check((closed is null)=(result is null))
);
create table team_desk.corrections(
 id uuid primary key default gen_random_uuid(),
 interview uuid not null references team_desk.interviews(id),
 at timestamptz not null default clock_timestamp(),
 actor uuid not null references public.profiles(id),
 note text not null check(length(note)<=1200 and note ~ '[^[:space:]]')
);
create index on team_desk.corrections(interview,at);
alter table team_desk.followups enable row level security;
alter table team_desk.corrections enable row level security;
revoke all on team_desk.followups,team_desk.corrections from public,anon,authenticated;

-- Keep existing submit clients working. A missing date means review today.
create function team_desk.queue_followup() returns trigger
language plpgsql set search_path='' as $$
declare
 requested text:=nullif(trim(new.original->>'follow'),'');
begin
 if new.original->>'action'='있음' and new.original->>'resolved' is distinct from 'yes' then
   if requested is not null and requested !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID'; end if;
   insert into team_desk.followups(id,due)
   values(new.id,coalesce(requested::date,(now() at time zone 'Asia/Seoul')::date));
 end if;
 return new;
end $$;
revoke all on function team_desk.queue_followup() from public,anon,authenticated;
create trigger queue_followup after insert on team_desk.interviews
 for each row execute function team_desk.queue_followup();

-- Older records had a free-form optional date. Invalid dates should not hide an open issue.
insert into team_desk.followups(id,due)
 select id,case when original->>'follow' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   and pg_input_is_valid(original->>'follow','date') then (original->>'follow')::date
   else (now() at time zone 'Asia/Seoul')::date end
 from team_desk.interviews where original->>'action'='있음' and original->>'resolved' is distinct from 'yes';

create function team_desk.field_ops(op text,data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 who text;
 item uuid;
 target text;
 next_due date;
 notes text;
 prefix text;
 start_stage text;
 roster jsonb;
 output jsonb:='true';
begin
 -- Reuse the original roster gate for actual/effective role, active employment,
 -- simulation rejection and a shared lock on the caller's appointment.
 roster:=team_desk.run('roster','{}'::jsonb);
 select seat into strict who from team_desk.seats where account=actor_id and seat in ('director','field');
 if data is null or jsonb_typeof(data)<>'object' or octet_length(data::text)>40000 then raise exception 'INVALID'; end if;
 if op not in ('followups','summary') then
   item:=(data->>'id')::uuid;
   if item is null then raise exception 'INVALID'; end if;
 end if;

 if op='summary' then
   select jsonb_build_object('total',jsonb_array_length(roster),
     'pending',(select count(*) from jsonb_array_elements(roster) r where r->>'done'='false'),
     'open',count(*),'due',count(*) filter(where due<=(now() at time zone 'Asia/Seoul')::date))
     into output from team_desk.followups where closed is null and (who='director' or owner=who);
   return output;
 elsif op='followups' then
   select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',p.full_name,'owner',f.owner,
     'due',f.due,'revision',f.revision,'instruction',f.instruction,'result',f.result,'closed',f.closed)
     order by (f.closed is not null),f.due,f.id),'[]') into output
   from team_desk.followups f join team_desk.interviews i on i.id=f.id join public.people p on p.id=i.person
   where who='director' or (f.owner=who and f.closed is null);
 elsif op='assign' then
   if who<>'director' then raise insufficient_privilege; end if;
   target:=data->>'owner';
   notes:=trim(coalesce(data->>'instruction',''));
   if target is null or target not in ('director','field')
      or (data ? 'instruction' and jsonb_typeof(data->'instruction')<>'string')
      or length(notes)>1200 or (target='field' and notes !~ '[^[:space:]]')
      or coalesce(data->>'due','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID'; end if;
   perform 1 from team_desk.seats s where s.seat=target and team_desk.staffed(s.account) for share;
   if not found then raise exception 'UNSTAFFED'; end if;
   update team_desk.followups set owner=target,due=(data->>'due')::date,instruction=notes,revision=revision+1
    where id=item and revision=(data->>'revision')::int and closed is null;
   if not found then raise exception 'STALE'; end if;
 elsif op='resolve' then
   notes:=trim(data->>'result');
   if jsonb_typeof(data->'result') is distinct from 'string' or notes !~ '[^[:space:]]' or length(notes)>1200
     then raise exception 'INVALID'; end if;
   update team_desk.followups set result=notes,closed=clock_timestamp(),revision=revision+1
    where id=item and revision=(data->>'revision')::int and closed is null and (who='director' or owner=who);
   if not found then raise exception 'STALE'; end if;
 elsif op='request' then
   -- Create an independent operational task from explicit input only. Never copy
   -- interview text or allow callers to select an arbitrary team, stage or bulletin.
   prefix:=case data->>'kind' when 'instructor' then '[강사 요청] ' when 'facility' then '[시설] '
     when 'vehicle' then '[차량] ' when 'urgent' then '[긴급 현장보고] ' end;
   if prefix is null or jsonb_typeof(data->'title') is distinct from 'string'
     or jsonb_typeof(data->'goal') is distinct from 'string'
     or data->>'title' !~ '[^[:space:]]' or data->>'goal' !~ '[^[:space:]]'
     or length(data->>'title')>140 or length(data->>'goal')>1200 then raise exception 'INVALID'; end if;
   target:=case when data->>'kind'='instructor' then 'office' else 'field' end;
   perform 1 from team_desk.seats s where s.seat=target and team_desk.staffed(s.account) for share;
   if not found then
     if who='director' and target='field' then target:='director';
     else raise exception 'UNSTAFFED';
     end if;
   end if;
   if data->>'kind'='urgent' then
     start_stage:='issue';
     next_due:=(now() at time zone 'Asia/Seoul')::date;
   else
     if coalesce(data->>'due','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'INVALID'; end if;
     start_stage:='new';
     next_due:=(data->>'due')::date;
   end if;
   insert into team_desk.tasks(id,seat,title,goal,due,stage,history)
    values(item,target,prefix||regexp_replace(trim(data->>'title'),'[[:space:]]+',' ','g'),data->>'goal',
      next_due,start_stage,jsonb_build_array(jsonb_build_object('actor',actor_id,'at',now(),'stage',start_stage)));
   output:=jsonb_build_object('seat',target);
 elsif who<>'director' then
   raise insufficient_privilege;
 elsif op='correct' then
   if jsonb_typeof(data->'note') is distinct from 'string' then raise exception 'INVALID'; end if;
   insert into team_desk.corrections(interview,actor,note) values(item,actor_id,trim(data->>'note'));
 elsif op in ('print','corrections') then
   select coalesce(jsonb_agg(jsonb_build_object('at',c.at,'note',c.note) order by c.at,c.id),'[]') into output
     from team_desk.corrections c where c.interview=item;
   if op='print' then
     select jsonb_build_object('name',p.full_name,'writer',w.display_name,'original',i.original,'checked',i.checked,
       'reviewer',r.display_name,'corrections',output) into strict output
     from team_desk.interviews i join public.people p on p.id=i.person
     join public.profiles w on w.id=i.author left join public.profiles r on r.id=i.reviewer where i.id=item;
   end if;
 else
   raise insufficient_privilege;
 end if;
 insert into team_desk.access_log(actor,action,item) values(actor_id,op,item);
 return output;
end $$;
revoke all on function team_desk.field_ops(text,jsonb) from public,anon;
grant execute on function team_desk.field_ops(text,jsonb) to authenticated;
create function public.field_desk_v1(op text,data jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select team_desk.field_ops(op,data)$$;
revoke all on function public.field_desk_v1(text,jsonb) from public,anon;
grant execute on function public.field_desk_v1(text,jsonb) to authenticated;
commit;
