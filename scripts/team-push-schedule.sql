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
select cron.schedule('team-push-due','* * * * *',$job$select team_desk.wake_push('team-dispatch')$job$);
select cron.schedule('team-push-receipts','*/5 * * * *',$job$select team_desk.wake_push('team-receipts')$job$);
commit;
