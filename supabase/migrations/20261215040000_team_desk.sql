begin;
create schema team_desk;
revoke all on schema team_desk from public,anon,authenticated;
grant usage on schema team_desk to authenticated;

-- One verified profile per seat. No grants based on a display name or a generic admin flag.
create table team_desk.seats(
 seat text primary key check(seat in ('director','office','shipping','field')),
 account uuid unique references public.profiles(id),
 -- A planning note only. It can never identify an account or authorize a login.
 pending_label text check(pending_label is null or (account is null and length(trim(pending_label)) between 1 and 80))
);
insert into team_desk.seats(seat) values ('director'),('office'),('shipping'),('field');
create table team_desk.rules(
 bulletin text check(length(bulletin)<=100 and bulletin !~ '[[:cntrl:]]'),
 id uuid primary key default gen_random_uuid(), seat text not null references team_desk.seats,
 title text not null check(length(trim(title)) between 1 and 160),
 goal text not null check(length(trim(goal)) between 1 and 1200),
 requires_review boolean not null default false,
 frequency text not null check(frequency in ('daily','weekly','monthly')),
 slot int not null check(slot between 1 and case frequency when 'weekly' then 5 when 'monthly' then 31 else 1 end),
 starts date not null check(starts between date '0001-01-01' and date '9999-12-31'), active boolean not null default true,
 revision int not null default 1, last_due date
);
create table team_desk.tasks(
 bulletin text check(length(bulletin)<=100 and bulletin !~ '[[:cntrl:]]'),
 id uuid primary key default gen_random_uuid(), seat text not null references team_desk.seats,
 title text not null check(length(trim(title)) between 1 and 160),
 goal text not null check(length(trim(goal)) between 1 and 1200),
 requires_review boolean not null default false,
 due date not null, stage text not null default 'new', revision int not null default 1,
 history jsonb not null default '[]',
 rule_id uuid references team_desk.rules, occurrence date,
 check((rule_id is null)=(occurrence is null)), unique(rule_id,occurrence)
);
create unique index on team_desk.tasks(rule_id) where rule_id is not null and stage<>'closed';
create table team_desk.interviews(
 id uuid primary key default gen_random_uuid(), person uuid not null references public.people(id),
 author uuid not null references public.profiles(id), recorded timestamptz not null default now(),
 held timestamp not null, original jsonb not null, checked timestamptz, reviewer uuid references public.profiles(id)
);
create index on team_desk.interviews(person,held desc);
create table team_desk.access_log(actor uuid not null, at_time timestamptz default now(), action text, item uuid);
alter table team_desk.seats enable row level security;
alter table team_desk.rules enable row level security;
alter table team_desk.tasks enable row level security;
alter table team_desk.interviews enable row level security;
alter table team_desk.access_log enable row level security;
revoke all on all tables in schema team_desk from public,anon,authenticated;

create function team_desk.workday(d date, step int) returns date
language plpgsql stable strict set search_path='' as $$
begin
 while extract(isodow from d)>5 or exists(select from public.payroll_holidays where holiday_date=d) loop
   d:=d+step;
 end loop;
 return d;
end $$;
revoke all on function team_desk.workday(date,int) from public,anon,authenticated;

-- Called only after authorization. Serialize readers of each rule in a fixed order.
-- Use the nominal date as the cycle key even if a holiday moves the actual due date.
create function team_desk.sync_rules(who text, day_kst date) returns setof jsonb
language plpgsql set search_path='' as $$
declare
 r team_desk.rules;
 work_day date:=team_desk.workday(day_kst,-1);
 first_day date;
 cycle date;
 deadline date;
 upcoming date;
begin
 for r in select * from team_desk.rules where who='director' or seat=who order by id for update loop
   upcoming:=null;
   if r.active then
     -- Only the latest eligible cycle is useful, no matter how long the desk was closed.
     first_day:=greatest(r.starts,r.last_due+1);
     if r.frequency='daily' then
       cycle:=case when first_day<=work_day then work_day end;
       upcoming:=greatest(first_day,day_kst+1);
     else
       -- Weekly/monthly slots are at most 31 days apart. Clamp to the last of short months.
       select max(d) filter(where d<=work_day),min(d) filter(where d>work_day) into cycle,upcoming
       from (select greatest(first_day,work_day-30)+i as d from generate_series(0,61) i) days
       where case when r.frequency='weekly' then extract(isodow from d)=r.slot
         else extract(day from d)=r.slot or (extract(day from d)<r.slot and extract(day from d+1)=1) end;
     end if;
     upcoming:=team_desk.workday(upcoming,1);
     if cycle is not null then
       deadline:=team_desk.workday(cycle,1);
       -- A prior task still open at the start of this cycle absorbs this occurrence,
       -- even when it was closed from an old tab before the first refresh of the day.
       if not exists(select from team_desk.tasks t where t.rule_id=r.id and
         (t.stage<>'closed' or ((t.history->-1->>'at')::timestamptz at time zone 'Asia/Seoul')::date>=deadline)) then
         insert into team_desk.tasks(seat,title,goal,due,requires_review,rule_id,occurrence,bulletin,history)
         values(r.seat,r.title,r.goal,deadline,r.requires_review,r.id,cycle,r.bulletin,
           jsonb_build_array(jsonb_build_object('at',now(),'stage','new')));
       end if;
       update team_desk.rules set last_due=cycle where id=r.id;
     end if;
   end if;
   return next (to_jsonb(r)-'last_due')||jsonb_build_object('next_due',upcoming);
 end loop;
end $$;
revoke all on function team_desk.sync_rules(text,date) from public,anon,authenticated;

-- A live appointment alone must never keep a departed worker's access open.
create function team_desk.staffed(holder uuid) returns boolean
 language sql stable set search_path='' as $$
 select exists(select from public.profiles p
 join public.account_person_links l on l.profile_id=p.id and l.revoked_at is null
 join public.employees e on e.person_id=l.person_id
 where p.id=holder and p.account_status='active' and e.archived_at is null
 and e.employment_status='active' and e.hired_on<=(now() at time zone 'Asia/Seoul')::date)
$$;
revoke all on function team_desk.staffed(uuid) from public,anon,authenticated;

create function team_desk.run(op text, data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 who text;
 expected text[];
 day_kst date:=(now() at time zone 'Asia/Seoul')::date;
 item uuid:=(data->>'id')::uuid;
 t team_desk.tasks;
 next_stage text:=data->>'stage';
 note text:=trim(coalesce(data->>'note',''));
 moved_at timestamptz;
 undo boolean;
 result jsonb;
 rules_result jsonb;
 bulletin_text text:=nullif(trim(data->>'bulletin'),'');
 rec team_desk.interviews;
begin
 select seat into who from team_desk.seats where account=actor for share;
 expected:=case who when 'director' then array['operations_manager']
   when 'field' then array['department_lead','field_lead','worker_support_lead']
   when 'office' then array['department_lead','promotion_lead']
   when 'shipping' then array['department_lead','logistics_lead'] end;
 if who is null or public.current_profile_is_active() is not true or not team_desk.staffed(actor)
   or (public.private_actual_role_codes() && expected) is not true
   or (public.private_effective_role_codes() && expected) is not true
   or exists(select from public.role_simulation_modes m where m.profile_id=actor and m.expires_at>now())
 then
   if op='board' then return null; end if;
   raise insufficient_privilege;
 end if;
 if data is null or jsonb_typeof(data)<>'object' or octet_length(data::text)>40000 then raise exception 'INVALID'; end if;
 if op='board' then
   select jsonb_agg(x order by x->>'next_due',x->>'title',x->>'id') into rules_result
   from team_desk.sync_rules(who,day_kst) x;
   select jsonb_agg(to_jsonb(q) order by q.due,q.id) into result from (
     select id,seat,title,goal,due,stage,revision,requires_review,rule_id,occurrence,(history->-1)-'actor' as last_event,
       case when stage in ('review','closed') then
         (select ev->>'note' from jsonb_array_elements(history) with ordinality as a(ev,n)
          where ev->>'stage'=case when requires_review then 'review' else 'closed' end
            and not (ev ? 'undo') order by n desc limit 1)
       end as result_note,
       (select jsonb_agg(ev-'actor' order by n) from jsonb_array_elements(history) with ordinality as a(ev,n)) as events
     from team_desk.tasks where (who='director' or seat=who)
     and (stage not in ('closed','declined') or ((history->-1->>'at')::timestamptz at time zone 'Asia/Seoul')::date>=day_kst-7)
   ) q;
   return jsonb_build_object('seat',who,'today',day_kst,'tasks',coalesce(result,'[]'),'rules',coalesce(rules_result,'[]'),
     'unstaffed',case when who='director' then array(select seat from team_desk.seats where not team_desk.staffed(account)) else array[]::text[] end);
 elsif op='briefing' then
   if who not in ('office','director') or (data->>'date')::date is distinct from day_kst then raise insufficient_privilege; end if;
   -- Explicit director-written public lines only. Never share titles, internal notes, names or delay reasons.
   perform team_desk.sync_rules('director',day_kst);
   select jsonb_agg(distinct bulletin order by bulletin) into result from team_desk.tasks
   where bulletin is not null and due<=day_kst and stage in ('new','doing');
   return coalesce(result,'[]');
 elsif op='draft' then
   -- Latest substantive action by this author per task, not the reviewer signing off.
   select jsonb_agg(jsonb_build_object('title',title,'stage',ev->>'stage','note',ev->>'note') order by title,id)
   into result from (
    select distinct on (job.id) job.id,job.title,ev from team_desk.tasks job
    cross join lateral jsonb_array_elements(job.history) with ordinality a(ev,n)
    where job.seat=who and ev->>'actor'=actor::text and not ev ? 'undo'
     and (ev->>'stage' in ('decision','issue','review') or (ev->>'stage'='closed' and not job.requires_review))
     and ((ev->>'at')::timestamptz at time zone 'Asia/Seoul')::date=(data->>'date')::date
    order by job.id,n desc
   ) q;
   return coalesce(result,'[]');
 elsif op='journal' then
   select jsonb_agg(distinct title) into result from team_desk.tasks
   cross join lateral jsonb_array_elements(history) with ordinality as a(h,n)
   where (seat=who or who='director') and h->>'actor'=actor::text and h->>'stage' in ('review','closed')
   -- Ordinality starts at one, so history[n] is the event following h.
   and not (h ? 'undo') and not coalesce((history->(n::int)) ? 'undo',false)
   and ((h->>'at')::timestamptz at time zone 'Asia/Seoul')::date=(data->>'date')::date;
   return coalesce(result,'[]');
 elsif op='toggle' then
   if who<>'director' then raise insufficient_privilege; end if;
   if jsonb_typeof(data->'active') is distinct from 'boolean' then raise exception 'INVALID'; end if;
   update team_desk.rules set active=not active,revision=revision+1,
     last_due=case when active then last_due else greatest(last_due,day_kst-1) end
   where id=item and revision=(data->>'revision')::int and active<>(data->>'active')::boolean;
   if not found then raise exception 'STALE'; end if;
   return 'true';
 elsif op in ('create','idea','rule') then
   if data ? 'bulletin' and (who<>'director' or jsonb_typeof(data->'bulletin') is distinct from 'string') then raise insufficient_privilege; end if;
   if who<>'director' and (data->>'seat') is distinct from who then raise insufficient_privilege; end if;
   if (op='rule' and who<>'director') or (op='idea' and who='director') then raise insufficient_privilege; end if;
   if not exists(select from team_desk.seats s where s.seat=data->>'seat' and team_desk.staffed(s.account)) then raise exception 'UNSTAFFED'; end if;
   if (data ? 'requires_review' and jsonb_typeof(data->'requires_review')<>'boolean')
     or jsonb_typeof(data->'title') is distinct from 'string' or jsonb_typeof(data->'goal') is distinct from 'string'
     or data->>'goal' !~ '[^[:space:]]' then raise exception 'INVALID'; end if;
   if op='rule' then
     if (data->>'starts')::date<day_kst then raise exception 'INVALID'; end if;
     insert into team_desk.rules(id,seat,title,goal,requires_review,frequency,slot,starts,bulletin)
     values(item,data->>'seat',regexp_replace(data->>'title','[[:space:]]+',' ','g'),data->>'goal',
       coalesce((data->>'requires_review')::boolean,false),data->>'frequency',(data->>'slot')::int,(data->>'starts')::date,bulletin_text);
   else
     if op='idea' and (data->>'requires_review')::boolean then raise exception 'INVALID'; end if;
     next_stage:=case when op='idea' then 'idea' else 'new' end;
     insert into team_desk.tasks(id,seat,title,goal,due,requires_review,stage,bulletin,history)
     values(item,data->>'seat',regexp_replace(data->>'title','[[:space:]]+',' ','g'),data->>'goal',
       (data->>'due')::date,coalesce((data->>'requires_review')::boolean,false),next_stage,bulletin_text,
       jsonb_build_array(jsonb_build_object('actor',actor,'at',now(),'stage',next_stage)));
   end if;
   return 'true';
 elsif op in ('move','handoff') then
   if op='handoff' and who<>'director' then raise insufficient_privilege; end if;
   select * into t from team_desk.tasks where id=item and (seat=who or who='director') for update;
   if not found or t.revision is distinct from (data->>'revision')::int then raise exception 'STALE'; end if;
   -- Use the server clock after acquiring the lock, not client or transaction start time.
   moved_at:=clock_timestamp();
   undo:=t.stage='closed' and next_stage='review';
   if (data ? 'note' and jsonb_typeof(data->'note')<>'string') or length(note)>1200 then
     raise exception 'INVALID_MOVE';
   end if;
   if op='handoff' then
     if not exists(select from team_desk.seats s where s.seat=data->>'seat' and team_desk.staffed(s.account)) then raise exception 'UNSTAFFED'; end if;
     if t.stage not in ('new','doing') or data->>'seat'=t.seat or note !~ '[^[:space:]]' then
       raise exception 'INVALID_MOVE';
     end if;
     update team_desk.tasks set seat=data->>'seat',stage='new',revision=revision+1,
       history=history||jsonb_build_array(jsonb_build_object('at',moved_at,'actor',actor,'stage','new',
         'from_seat',t.seat,'seat',data->>'seat','note',note)) where id=item;
     return 'true';
   end if;
   -- Only a director's review confirmation and its undo can omit a note.
   if (case
     when undo then who='director' and t.requires_review and note=''
       and t.history->-1->>'actor'=actor::text
       and t.history->-2->>'stage'='review'
       and moved_at-(t.history->-1->>'at')::timestamptz between interval '0' and interval '10 seconds'
     when t.stage='review' and next_stage='closed' then who='director' and t.requires_review
     when note !~ '[^[:space:]]' then false
     when t.stage='idea' then who='director' and next_stage in ('new','declined')
     when t.stage='new' then who=t.seat and next_stage='doing'
     when t.stage='doing' then who=t.seat and (next_stage in ('decision','issue')
       or next_stage=case when t.requires_review then 'review' else 'closed' end)
     when t.stage in ('decision','issue','review') then who='director' and next_stage='doing'
     else false
   end) is not true then raise exception 'INVALID_MOVE'; end if;
   update team_desk.tasks set stage=next_stage,revision=revision+1,
    history=history||jsonb_build_array(jsonb_build_object('at',moved_at,'actor',actor,'stage',next_stage,'note',note)
       ||case when undo then '{"undo":true}'::jsonb else '{}'::jsonb end) where id=item;
   if t.stage='review' and next_stage='closed' then return jsonb_build_object('at',moved_at); end if;
   return 'true';
 end if;
 if who not in ('director','field') then raise insufficient_privilege; end if;
 if op='roster' then
   select jsonb_agg(jsonb_build_object('person',p.id,'name',p.full_name,'done',
    exists(select from team_desk.interviews i where i.person=p.id and i.held>=date_trunc('week',day_kst::timestamp)))
    order by p.full_name) into result
   from public.employees e join public.people p on p.id=e.person_id
   left join public.positions pos on pos.id=e.position_id
   where e.archived_at is null and e.employment_status='active' and e.hired_on<=day_kst
    and coalesce(pos.code,'') not in ('ceo','executive_director','operations_manager','department_lead','promotion_lead','logistics_lead','field_lead','worker_support_lead')
    and not exists(select from public.account_person_links l join team_desk.seats s on s.account=l.profile_id
      where l.person_id=p.id and l.revoked_at is null);
   return coalesce(result,'[]');
 elsif op='submit' then
   if not (team_desk.run('roster','{}') @> jsonb_build_array(jsonb_build_object('person',data->>'person')))
    or exists(select from unnest(array['place','shift','kind','body','work','wish','bodyState','workState','wishState','action']) k
      where jsonb_typeof(data->k) is distinct from 'string' or trim(data->>k)='')
    or data->>'kind' not in ('정기','수시','고충') or data->>'shift' not in ('오전반','오후반')
    or exists(select from unnest(array['bodyState','workState','wishState']) k where data->>k not in ('좋음','보통','힘듦','미응답'))
    or data->>'action' not in ('없음','있음')
    or (data->>'action'<>'없음' and nullif(trim(data->>'result'),'') is null)
    or (data->>'held')::timestamp > now() at time zone 'Asia/Seoul'
   then raise exception 'INVALID_INTERVIEW'; end if;
   insert into team_desk.interviews(id,person,author,held,original)
    values(item,(data->>'person')::uuid,actor,(data->>'held')::timestamp,data);
   insert into team_desk.access_log values(actor,now(),op,item);
   return 'true';
 end if;
 if who<>'director' then raise insufficient_privilege; end if;
 if op='index' then
   select jsonb_agg(jsonb_build_object('id',i.id,'person',i.person,'name',p.full_name,'held',held,'checked',checked,
    'follow',original->>'follow','kind',original->>'kind') order by i.held desc) into result
    from team_desk.interviews i join public.people p on p.id=i.person;
   insert into team_desk.access_log values(actor,now(),op,null);
   return coalesce(result,'[]');
 elsif op in ('read','confirm') then
   if op='confirm' then
    update team_desk.interviews set checked=now(),reviewer=actor where id=item and checked is null;
   end if;
   select * into strict rec from team_desk.interviews where id=item;
   insert into team_desk.access_log values(actor,now(),op,item);
   return jsonb_build_object('original',rec.original,'checked',rec.checked,
    'writer',(select display_name from public.profiles where id=rec.author));
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function team_desk.run(text,jsonb) from public,anon;
grant execute on function team_desk.run(text,jsonb) to authenticated;
create function public.team_desk_v1(op text,data jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select team_desk.run(op,data)$$;
revoke all on function public.team_desk_v1(text,jsonb) from public,anon;
grant execute on function public.team_desk_v1(text,jsonb) to authenticated;
commit;
