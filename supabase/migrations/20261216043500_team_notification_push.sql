-- Team alerts use the existing Expo delivery, ticket and receipt ledger.
-- No recipients or schedules are activated by this migration.
begin;
alter table public.notification_events
 drop constraint notification_events_event_type_check,
 drop constraint notification_events_subject_check,
 add constraint notification_events_event_type_check check(event_type in
 ('notice.published','attendance.clock_in_missing','attendance.clock_out_missing','team.update')),
 add constraint notification_events_subject_check check(
 (event_type='notice.published' and notice_id is not null and notice_version is not null and employee_uuid is null and work_date is null)
 or (event_type in ('attendance.clock_in_missing','attendance.clock_out_missing') and notice_id is null and notice_version is null and employee_uuid is not null and work_date is not null)
 or (event_type='team.update' and notice_id is null and notice_version is null and employee_uuid is null and work_date is null));

create table team_desk.push_policy(
 singleton boolean primary key default true check(singleton),
 enabled_from timestamptz,
 only_device uuid references public.notification_devices(id)
);
insert into team_desk.push_policy default values;
create table team_desk.alerts(
 event_id uuid primary key references public.notification_events(id),
 recipient uuid not null references public.profiles(id),
 seat text not null references team_desk.seats,
 source text not null check(source in ('tasks','purchases')),
 item uuid not null,
 revision int not null,
 kind text not null
);
alter table team_desk.push_policy enable row level security;
alter table team_desk.alerts enable row level security;
revoke all on team_desk.push_policy,team_desk.alerts from public,anon,authenticated;

-- Mirror the role sets of team_desk.run for a recipient, never the writer's JWT.
create function team_desk.can_receive(holder uuid, target text) returns boolean
language sql stable set search_path='' as $$
 select team_desk.staffed(holder)
  and exists(select from team_desk.seats where seat=target and account=holder)
  and not exists(select from public.role_simulation_modes where profile_id=holder and expires_at>now())
  and exists(select from public.profile_roles a join public.roles r on r.id=a.role_id
   where a.profile_id=holder and a.revoked_at is null and r.active and case target
     when 'director' then r.code='operations_manager'
     when 'office' then r.code in ('department_lead','promotion_lead')
     when 'shipping' then r.code in ('department_lead','logistics_lead')
     when 'field' then r.code in ('department_lead','field_lead','worker_support_lead')
     else false end)
$$;

-- pg_net submits after commit. Vault and pg_net are optional in offline tests.
-- No employee fields cross the wakeup boundary. The worker claims rows itself.
create function team_desk.wake_push(mode text) returns void language plpgsql security definer set search_path='' as $$
declare project_ref text; dispatch_key text;
begin
 if mode is null or mode not in ('team-dispatch','team-receipts')
   or not exists(select from team_desk.push_policy where enabled_from<=now()) then return; end if;
 if not exists(
   select from team_desk.alerts a join public.notification_deliveries d on a.event_id=d.event_id
   join public.notification_events e on e.id=a.event_id
   where case when mode='team-dispatch' then
     (d.status in ('queued','retry') and e.available_at<=clock_timestamp() and d.next_attempt_at<=clock_timestamp())
     or (d.status='sending' and d.claimed_at<now()-interval '5 minutes')
   else d.status in ('accepted','receipt_checking') and d.accepted_at<=now()-interval '15 minutes'
     and (d.receipt_checked_at is null or d.receipt_checked_at<=now()-interval '10 minutes') end
 ) then return; end if;
 if to_regnamespace('net') is null or to_regnamespace('vault') is null then return; end if;
 execute $vault$
   select max(decrypted_secret) filter(where name='team_push_project_ref'),
          max(decrypted_secret) filter(where name='team_push_dispatch_key')
   from vault.decrypted_secrets where name in ('team_push_project_ref','team_push_dispatch_key')
 $vault$ into project_ref,dispatch_key;
 if project_ref is null or project_ref !~ '^[a-z0-9]{20}$' or nullif(dispatch_key,'') is null then return; end if;
 execute $wake$select net.http_post(url:=$1,headers:=$2,body:=$3,timeout_milliseconds:=30000)$wake$
 using 'https://'||project_ref||'.supabase.co/functions/v1/attendance-reminders',
   jsonb_build_object('content-type','application/json','x-taejang-notification-key',dispatch_key),
   jsonb_build_object('mode',mode);
end $$;

create function team_desk.queue_push() returns trigger language plpgsql security definer set search_path='' as $$
declare
 policy team_desk.push_policy;
 target text;
 recipient_id uuid;
 kind text;
 event uuid;
 delay_seconds int:=0;
begin
 select * into policy from team_desk.push_policy where enabled_from<=now();
 if not found then return new; end if;
 target:=new.seat;
 if tg_table_name='purchases' then
   case to_jsonb(new)->'events'->-1->>'op'
     when 'request','revise' then target:='director'; kind:='requested';
     when 'approve' then kind:='approved';
     when 'decline' then kind:='declined';
     else return new;
   end case;
 elsif new.stage in ('idea','decision','issue','review') then
   if (to_jsonb(new)->'history'->-1) ? 'undo' then return new; end if;
   target:='director'; kind:='review';
 elsif tg_op='UPDATE' and (to_jsonb(old)->'title',to_jsonb(old)->'goal') is distinct from (to_jsonb(new)->'title',to_jsonb(new)->'goal') then
   kind:='edited';
 elsif new.stage='new' then kind:='assigned';
 elsif tg_op='UPDATE' and new.stage='doing' and old.stage in ('decision','issue','review') then
   kind:=case when old.stage='review' then 'returned' else 'answered' end;
 elsif tg_op='UPDATE' and new.stage='closed' and old.stage='review' then
   -- A review can be undone for ten seconds. Never announce it before then.
   kind:='confirmed'; delay_seconds:=11;
 elsif new.stage='declined' then kind:='declined';
 else return new;
 end if;
 select account into recipient_id from team_desk.seats where seat=target;
 if recipient_id is null or recipient_id=auth.uid() or not team_desk.can_receive(recipient_id,target) then return new; end if;
 if not exists(select from public.notification_devices d where d.active and d.profile_id=recipient_id
     and (policy.only_device is null or d.id=policy.only_device)) then return new; end if;
 insert into public.notification_events(event_key,event_type,available_at,status,expanded_at)
 values('team:'||tg_table_name||':'||new.id||':'||new.revision,'team.update',
   clock_timestamp()+make_interval(secs=>delay_seconds),'expanded',now())
 on conflict(event_key) do nothing returning id into event;
 if event is null then return new; end if;
 insert into team_desk.alerts values(event,recipient_id,target,tg_table_name,new.id,new.revision,kind);
 insert into public.notification_deliveries(event_id,device_id,profile_id)
 select event,d.id,recipient_id from public.notification_devices d
 where d.profile_id=recipient_id and d.active and (policy.only_device is null or policy.only_device=d.id);
 if delay_seconds=0 then
   begin perform team_desk.wake_push('team-dispatch');
   exception when others then raise warning 'TEAM_PUSH_WAKE_FAILED'; end;
 end if;
 return new;
exception when others then
 raise warning 'TEAM_PUSH_QUEUE_FAILED';
 return new;
end $$;
create trigger task_push after insert or update of revision on team_desk.tasks
 for each row execute function team_desk.queue_push();
create trigger purchase_push after insert or update of revision on team_desk.purchases
 for each row execute function team_desk.queue_push();

create function team_desk.is_current(a team_desk.alerts) returns boolean
language sql stable set search_path='' as $$
 select team_desk.can_receive(a.recipient,a.seat) and case a.source
 when 'tasks' then exists(select from team_desk.tasks t where t.id=a.item and t.revision=a.revision
   and (a.seat='director' or t.seat=a.seat))
 when 'purchases' then exists(select from team_desk.purchases p where p.id=a.item and p.revision=a.revision
   and (a.seat='director' or p.seat=a.seat))
 else false end
$$;

-- Tapping an opaque event is read-only. Recheck the current login and appointment.
create function public.my_team_alert(p_event uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a team_desk.alerts;
begin
 perform team_desk.run('journal','{}');
 select * into a from team_desk.alerts where event_id=p_event and recipient=auth.uid();
 if not found or not team_desk.is_current(a) then return null; end if;
 if a.source='purchases' and a.kind in ('approved','declined') then
   return (select jsonb_build_object('type',a.kind,'item',p.item,'note',p.note)
     from team_desk.purchases p where p.id=a.item and p.seat=a.seat and p.revision=a.revision);
 end if;
 return jsonb_build_object('type',a.source,'id',a.item,'revision',a.revision);
end $$;

create function public.private_claim_team_push(p_claim uuid,p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_claim is null or p_limit is null or p_limit not between 1 and 50 then raise exception 'INVALID_CLAIM'; end if;
 update public.notification_deliveries d set status='failed',last_error_code='SEND_CLAIM_EXPIRED_UNKNOWN',updated_at=now()
 from team_desk.alerts a where a.event_id=d.event_id and d.status='sending' and d.claimed_at<now()-interval '5 minutes';
 update public.notification_deliveries d set status='cancelled',last_error_code='TEAM_NO_LONGER_DUE',updated_at=now()
 from team_desk.alerts a join public.notification_events e on e.id=a.event_id
 where a.event_id=d.event_id and d.status in ('queued','retry') and
   (e.available_at<now()-interval '30 minutes' or d.attempt_count>=3 or not exists(
     select from team_desk.push_policy k where k.enabled_from<=e.created_at and (k.only_device is null or k.only_device=d.device_id)));
 with candidates as (
   select d.id from public.notification_deliveries d join team_desk.alerts a on a.event_id=d.event_id
   join public.notification_events e on e.id=a.event_id
   join team_desk.push_policy k on k.enabled_from<=e.created_at and (k.only_device is null or k.only_device=d.device_id)
   where e.status='expanded' and e.available_at<=now() and d.status in ('queued','retry') and d.next_attempt_at<=now()
   order by d.created_at,d.id for update of d skip locked limit p_limit
 ), claimed as (
   update public.notification_deliveries d set status='sending',claim_token=p_claim,claimed_at=now(),
    attempt_count=attempt_count+1,updated_at=now() from candidates c where d.id=c.id returning d.id
 )
 select coalesce(jsonb_agg(jsonb_build_object('delivery_id',id)),'[]') into result from claimed;
 return result;
end $$;

-- Return the live token only to the sender and only immediately before sending.
create function public.private_validate_team_push(p_id uuid,p_claim uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare payload jsonb;
begin
 select jsonb_build_object('expo_push_token',dev.push_token,'event_id',a.event_id,'kind',a.kind) into payload
 from public.notification_deliveries d join team_desk.alerts a on a.event_id=d.event_id and d.profile_id=a.recipient
 join public.notification_events e on e.id=a.event_id
 join public.notification_devices dev on dev.id=d.device_id and dev.active and dev.profile_id=d.profile_id
 join team_desk.push_policy k on k.enabled_from<=e.created_at and (k.only_device is null or k.only_device=d.device_id)
 where d.id=p_id and d.status='sending' and d.claim_token=p_claim and d.claimed_at>now()-interval '5 minutes'
 and e.status='expanded' and e.available_at between now()-interval '30 minutes' and now()
 and team_desk.is_current(a);
 if payload is null then
   update public.notification_deliveries d set status='cancelled',last_error_code='TEAM_CHANGED',updated_at=now()
    from team_desk.alerts a where a.event_id=d.event_id and d.id=p_id and d.claim_token=p_claim and d.status='sending';
 end if;
 return payload;
end $$;

create function public.private_claim_team_receipts(p_claim uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_claim is null then raise exception 'INVALID_CLAIM'; end if;
 update public.notification_deliveries d set status='failed',last_error_code='TEAM_RECEIPT_EXPIRED',updated_at=now()
 from team_desk.alerts a where a.event_id=d.event_id and d.status in ('accepted','receipt_checking')
 and d.accepted_at<now()-interval '24 hours';
 with candidates as (
   select d.id from public.notification_deliveries d join team_desk.alerts a on a.event_id=d.event_id
   where (d.status='accepted' or (d.status='receipt_checking' and d.claimed_at<now()-interval '10 minutes'))
   and d.accepted_at<=now()-interval '15 minutes' and d.expo_ticket_id is not null
   and (d.receipt_checked_at is null or d.receipt_checked_at<=now()-interval '10 minutes')
   order by d.accepted_at for update of d skip locked limit 100
 ), claimed as (
   update public.notification_deliveries d set status='receipt_checking',claim_token=p_claim,claimed_at=now(),
    receipt_checked_at=now(),updated_at=now() from candidates c where d.id=c.id returning d.id,d.expo_ticket_id
 )
 select coalesce(jsonb_agg(jsonb_build_object('delivery_id',id,'ticket_id',expo_ticket_id)),'[]') into result from claimed;
 return result;
end $$;

revoke all on function team_desk.queue_push(),team_desk.wake_push(text),team_desk.can_receive(uuid,text),team_desk.is_current(team_desk.alerts) from public,anon,authenticated;
revoke all on function public.my_team_alert(uuid) from public,anon;
grant execute on function public.my_team_alert(uuid) to authenticated;
revoke all on function public.private_claim_team_push(uuid,integer),public.private_validate_team_push(uuid,uuid),public.private_claim_team_receipts(uuid) from public,anon,authenticated;
grant execute on function public.private_claim_team_push(uuid,integer),public.private_validate_team_push(uuid,uuid),public.private_claim_team_receipts(uuid) to service_role;
commit;
