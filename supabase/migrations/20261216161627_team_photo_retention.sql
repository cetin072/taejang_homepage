-- Only team photos. Byte reservations include pending transfers and protected originals.
begin;
set local lock_timeout='3s';
alter table team_desk.task_updates
 add column photo_key uuid unique,
 add column photo_bytes integer not null default 0 check(photo_bytes between 0 and 650000),
 add column photo_sha bytea,
 add column retained boolean not null default false,
 add column retry_at timestamptz,
 add column removed_at timestamptz;
update team_desk.task_updates set photo_key=gen_random_uuid(),photo_bytes=octet_length(jpeg),
 photo_sha=sha256(jpeg) where jpeg is not null;
create index team_photo_expiry on team_desk.task_updates(at) where photo_bytes>0;
create function team_desk.reserve_photo() returns trigger language plpgsql set search_path='' as $$
declare used bigint;
begin
 if new.jpeg is null then return new; end if;
 perform pg_advisory_xact_lock(760261216);
 if exists(select from team_desk.task_updates where id=new.id) then return new; end if;
 select coalesce(sum(photo_bytes),0) into used from team_desk.task_updates where photo_bytes>0;
 if used+octet_length(new.jpeg)>450000000 then raise exception 'PHOTO_CAPACITY'; end if;
 new.photo_bytes:=octet_length(new.jpeg);
 new.photo_key:=gen_random_uuid();
 new.photo_sha:=sha256(new.jpeg);
 return new;
end $$;
revoke all on function team_desk.reserve_photo() from public,anon,authenticated;
create trigger reserve_photo before insert on team_desk.task_updates
 for each row execute function team_desk.reserve_photo();

-- Transport is installed separately, never contact production from test resets.
create function team_desk.photo_io(mode text,k uuid,bytes bytea) returns bytea
 language plpgsql set search_path='' as $$
begin raise exception 'PHOTO_OFFLINE'; end $$;
revoke all on function team_desk.photo_io(text,uuid,bytea) from public,anon,authenticated;

-- One object per transaction. The same object key is reused after a lost response.
create function team_desk.process_photo() returns boolean language plpgsql set search_path='' as $$
declare r team_desk.task_updates; saved bytea;
begin
 select * into r from team_desk.task_updates where photo_bytes>0 and
 (retry_at is null or retry_at<=now()) and (jpeg is not null or (not retained and at<=now()-interval '1440 hours'))
 order by at,id limit 1 for update skip locked;
 if not found then return false; end if;
 begin
 if not r.retained and r.at<=now()-interval '1440 hours' then
   perform team_desk.photo_io('remove',r.photo_key,null);
   update team_desk.task_updates set jpeg=null,retry_at=null,photo_key=null,photo_sha=null,photo_bytes=0,
     removed_at=clock_timestamp() where id=r.id;
 else
   saved:=team_desk.photo_io('store',r.photo_key,r.jpeg);
   if saved is null or octet_length(saved)>least(200000,r.photo_bytes)
     or (r.photo_bytes<=200000 and saved<>r.jpeg) then raise exception 'PHOTO_VERIFY'; end if;
   perform team_desk.result_photo(replace(encode(saved,'base64'),chr(10),''));
   update team_desk.task_updates set jpeg=null,retry_at=null,photo_bytes=octet_length(saved) where id=r.id;
 end if;
 return true;
 exception when others then
   update team_desk.task_updates set retry_at=clock_timestamp()+interval '15 minutes' where id=r.id;
   raise warning 'TEAM_PHOTO_RETRY';
   return false;
 end;
end $$;
revoke all on function team_desk.process_photo() from public,anon,authenticated;

create or replace function team_desk.update_ops(op text,data jsonb) returns jsonb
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
 photo_row team_desk.task_updates;
 used bigint;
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
 if op in ('photo_usage','retain_photo') then
   if who is distinct from 'director' then raise insufficient_privilege; end if;
   if op='retain_photo' then
     if jsonb_typeof(data->'retain') is distinct from 'boolean' then raise exception 'INVALID'; end if;
     update team_desk.task_updates set retained=(data->>'retain')::boolean
      where id=(data->>'post')::uuid and task=(data->>'id')::uuid and photo_bytes>0
      and (retained or at>now()-interval '1440 hours');
     if not found then raise exception 'NOT_FOUND'; end if;
     insert into team_desk.access_log(actor,action,item)
      values(actor_id,case when (data->>'retain')::boolean then 'photo_hold' else 'photo_release' end,(data->>'post')::uuid);
     return 'true';
   end if;
   select coalesce(sum(photo_bytes),0) into used from team_desk.task_updates where photo_bytes>0;
   return jsonb_build_object('retry',exists(select from team_desk.task_updates where retry_at is not null),'bytes',used,'warning',used>=350000000,'blocked',used>=450000000);
 end if;
 if op is null or op not in ('list','photo','post') or jsonb_typeof(data) is distinct from 'object'
    or octet_length(data::text)>880000 or data->>'id' is null then raise exception 'INVALID'; end if;
 -- Lock the current assignment until this read or write has finished.
 select * into job from team_desk.tasks t where t.id=(data->>'id')::uuid
   and (who='director' or t.seat=who) for share;
 if not found then raise insufficient_privilege; end if;
 if op='list' then
   if data-'id'<>'{}' then raise exception 'INVALID'; end if;
   select jsonb_agg(jsonb_build_object('id',u.id,'seat',u.seat,'at',u.at,
      'note',u.note,'photo',u.photo_bytes>0 and (u.retained or u.at>now()-interval '1440 hours'))
      ||case when u.retained then '{"retained":true}'::jsonb
       when u.removed_at is not null or (u.photo_bytes>0 and u.at<=now()-interval '1440 hours')
       then '{"expired":true}'::jsonb else '{}'::jsonb end order by u.at,u.id)
     into result from team_desk.task_updates u where u.task=job.id;
   return coalesce(result,'[]');
 end if;
 entry_id:=(data->>'post')::uuid;
 if entry_id is null then raise exception 'INVALID'; end if;
 if op='photo' then
   if data-array['id','post']<>'{}' then raise exception 'INVALID'; end if;
   select * into photo_row from team_desk.task_updates u where u.id=entry_id and u.task=job.id
     and u.photo_bytes>0 and (u.retained or u.at>now()-interval '1440 hours') for share;
   if not found then raise exception 'NOT_FOUND'; end if;
   image:=coalesce(photo_row.jpeg,team_desk.photo_io('read',photo_row.photo_key,null));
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
     and u.actor=actor_id and u.seat=who and u.note=message and u.removed_at is null and u.photo_sha is not distinct from sha256(image))
 then raise exception 'STALE'; end if;
 return 'true';
end $$;
notify pgrst,'reload schema';
commit;
