-- Install separately after approval. This does not activate the DB policy.
begin;
do $$
begin
 if not exists(select from pg_extension where extname='pg_net')
   or not exists(select from pg_extension where extname='pg_cron')
   or not exists(select from vault.decrypted_secrets where name='team_push_project_ref' and decrypted_secret ~ '^[a-z0-9]{20}$')
   or not exists(select from vault.decrypted_secrets where name='team_push_dispatch_key' and nullif(decrypted_secret,'') is not null)
 then raise exception 'TEAM_PUSH_SETUP_INCOMPLETE'; end if;
 if exists(select from cron.job where jobname in ('team-push-due','team-push-receipts')) then
   raise exception 'TEAM_PUSH_SCHEDULE_EXISTS';
 end if;
end $$;
-- pg_net submits after commit. Only installed after extension and Vault checks.
-- No employee fields cross the wakeup boundary. The worker claims rows itself.
create or replace function team_desk.wake_push(mode text) returns void language plpgsql security definer set search_path='' as $$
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
   select max(decrypted_secret) filter(where name='team_push_project_ref'),
          max(decrypted_secret) filter(where name='team_push_dispatch_key')
   into project_ref,dispatch_key from vault.decrypted_secrets where name in ('team_push_project_ref','team_push_dispatch_key');
 if project_ref is null or project_ref !~ '^[a-z0-9]{20}$' or nullif(dispatch_key,'') is null then return; end if;
 perform net.http_post(url:='https://'||project_ref||'.supabase.co/functions/v1/attendance-reminders',
   headers:=jsonb_build_object('content-type','application/json','x-taejang-notification-key',dispatch_key),
   body:=jsonb_build_object('mode',mode),timeout_milliseconds:=30000);
end $$;

select cron.schedule('team-push-due','* * * * *',$job$select team_desk.wake_push('team-dispatch')$job$);
select cron.schedule('team-push-receipts','*/5 * * * *',$job$select team_desk.wake_push('team-receipts')$job$);
commit;
