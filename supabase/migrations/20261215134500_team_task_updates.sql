begin;

-- A handoff moves the entire conversation with the task. The seat on each
-- entry identifies its writer at that time, never the current reader.
create table team_desk.task_updates(
 id uuid primary key,
 task uuid not null references team_desk.tasks(id),
 actor uuid not null references public.profiles(id),
 seat text not null references team_desk.seats(seat),
 at timestamptz not null default clock_timestamp(),
 note text not null check(length(note) between 1 and 600 and note ~ '[^[:space:]]'),
 jpeg bytea check(octet_length(jpeg)<=650000)
);
create index on team_desk.task_updates(task,at,id);
create index on team_desk.task_updates(actor);
create index on team_desk.task_updates(seat);
alter table team_desk.task_updates enable row level security;
revoke all on team_desk.task_updates from public,anon,authenticated;

-- Clients resize and re-encode first. Bound the JPEG header walk, reject
-- metadata-bearing APP1 segments, and check dimensions before accepting bytes.
create function team_desk.result_photo(encoded text) returns bytea
language plpgsql immutable strict set search_path='' as $$
declare
 image bytea;
 n int;
 pos int:=2;
 marker int;
 size int;
 height int;
 width int;
begin
 if length(encoded)>866668 then raise exception 'INVALID_PHOTO'; end if;
 begin
   image:=decode(encoded,'base64');
 exception when invalid_parameter_value or invalid_text_representation then
   raise exception 'INVALID_PHOTO';
 end;
 n:=octet_length(image);
 if n not between 32 and 650000 or substr(image,1,2)<>decode('ffd8','hex')
    or substr(image,n-1,2)<>decode('ffd9','hex') then raise exception 'INVALID_PHOTO'; end if;
 for i in 1..128 loop
   exit when pos+4>n-2 or get_byte(image,pos)<>255;
   marker:=get_byte(image,pos+1);
   size:=256*get_byte(image,pos+2)+get_byte(image,pos+3);
   exit when size<2 or pos+2+size>=n-2;
   if marker in (192,193,194) then
     exit when size<11 or width is not null;
     height:=256*get_byte(image,pos+5)+get_byte(image,pos+6);
     width:=256*get_byte(image,pos+7)+get_byte(image,pos+8);
     exit when width not between 1 and 4096 or height not between 1 and 4096;
   elsif marker=218 then
     exit when width is null or size<8;
     return image;
   elsif marker not in (196,219,221,224,226,238) then
     exit;
   end if;
   pos:=pos+2+size;
 end loop;
 raise exception 'INVALID_PHOTO';
end $$;
revoke all on function team_desk.result_photo(text) from public,anon,authenticated;

create function team_desk.update_ops(op text,data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid();
 who text;
 job team_desk.tasks;
 entry_id uuid;
 message text;
 image bytea;
 result jsonb;
 pending_count bigint;
begin
 -- Only aggregate results leave the database on the employee home screen.
 if op in ('inbox','approvals') then
   if data is distinct from '{}'::jsonb then raise exception 'INVALID'; end if;
   if op='inbox' then
     result:=team_desk.run('board','{}'::jsonb);
     if result is null then return null; end if;
     who:=result->>'seat';
     select count(*) into pending_count from team_desk.purchases p where who='director' and p.stage='pending';
     select jsonb_build_object(
       'action',pending_count + count(*) filter(where (seat=who and stage in ('new','doing')) or
         (who='director' and stage in ('idea','decision','issue','review'))),
       'late',count(*) filter(where stage<>'idea' and due<(result->>'today')::date),
       'today',count(*) filter(where stage<>'idea' and due=(result->>'today')::date),
       'fresh',count(*) filter(where stage='new' and seat=who),
       'decisions',count(*) filter(where who='director' and stage in ('issue','decision','review')),
       'purchases',pending_count)
       into result from team_desk.tasks where stage not in ('closed','declined') and (seat=who or who='director');
     return result;
   end if;
   perform team_desk.run('journal','{}'::jsonb);
   if not exists(select from team_desk.seats where account=actor_id and seat='director') then raise insufficient_privilege; end if;
   select jsonb_agg(jsonb_build_object('id',p.id,'revision',p.revision,'seat',p.seat,'item',p.item,
     'vendor',p.vendor,'stock',p.stock,'qty',p.qty,'amount',p.amount,'due',p.due,'note',p.note)
     order by p.due,p.id) into result from team_desk.purchases p where p.stage='pending';
   return coalesce(result,'[]');
 end if;
 -- Checks live employment, actual and effective roles, and simulation.
 perform team_desk.run('journal','{}'::jsonb);
 select seat into strict who from team_desk.seats where account=actor_id;
 if op is null or op not in ('list','photo','post') or jsonb_typeof(data) is distinct from 'object'
    or octet_length(data::text)>880000 or data->>'id' is null then raise exception 'INVALID'; end if;
 -- Lock the current assignment until this read or write has finished.
 select * into job from team_desk.tasks t where t.id=(data->>'id')::uuid
   and (who='director' or t.seat=who) for share;
 if not found then raise insufficient_privilege; end if;
 if op='list' then
   if data-'id'<>'{}' then raise exception 'INVALID'; end if;
   select jsonb_agg(jsonb_build_object('id',u.id,'seat',u.seat,'at',u.at,
      'note',u.note,'photo',u.jpeg is not null) order by u.at,u.id)
     into result from team_desk.task_updates u where u.task=job.id;
   return coalesce(result,'[]');
 end if;
 entry_id:=(data->>'post')::uuid;
 if entry_id is null then raise exception 'INVALID'; end if;
 if op='photo' then
   if data-array['id','post']<>'{}' then raise exception 'INVALID'; end if;
   select u.jpeg into image from team_desk.task_updates u where u.id=entry_id and u.task=job.id;
   if image is null then raise exception 'NOT_FOUND'; end if;
   insert into team_desk.access_log(actor,action,item) values(actor_id,'task_photo',entry_id);
   return to_jsonb(replace(encode(image,'base64'),chr(10),''));
 end if;

 if data-array['id','post','note','revision','jpeg']<>'{}'
    or jsonb_typeof(data->'revision') is distinct from 'number'
    or jsonb_typeof(data->'note') is distinct from 'string'
    or (data ? 'jpeg' and jsonb_typeof(data->'jpeg')<>'string') then raise exception 'INVALID'; end if;
 if job.stage in ('closed','declined') or data->>'revision' is distinct from job.revision::text then
   raise exception 'STALE';
 end if;
 message:=btrim(data->>'note');
 if length(message)>600 or message !~ '[^[:space:]]' then raise exception 'INVALID'; end if;
 image:=team_desk.result_photo(data->>'jpeg');
 insert into team_desk.task_updates(id,task,actor,seat,note,jpeg)
   values(entry_id,job.id,actor_id,who,message,image) on conflict (id) do nothing;
 if found then
   insert into team_desk.access_log(actor,action,item) values(actor_id,'task_post',entry_id);
 elsif not exists(select from team_desk.task_updates u where u.id=entry_id and u.task=job.id
     and u.actor=actor_id and u.seat=who and u.note=message and u.jpeg is not distinct from image)
 then raise exception 'STALE'; end if;
 return 'true';
end $$;
revoke all on function team_desk.update_ops(text,jsonb) from public,anon;
grant execute on function team_desk.update_ops(text,jsonb) to authenticated;
create function public.task_updates_v1(op text,data jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select team_desk.update_ops(op,data)$$;
revoke all on function public.task_updates_v1(text,jsonb) from public,anon;
grant execute on function public.task_updates_v1(text,jsonb) to authenticated;
commit;
