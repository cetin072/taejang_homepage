begin;

-- Fixed all-time cohort. No person, team, time filter, or interview text crosses the RPC.
create function team_desk.grievance_summary() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 -- The journal operation checks live employment, actual and effective roles and
 -- simulation status, locking the current appointment without syncing repeats.
 perform team_desk.run('journal','{}'::jsonb);
 if not exists(select from team_desk.seats where seat='director' and account=auth.uid()) then
   raise insufficient_privilege;
 end if;

 return (
   select jsonb_build_object(
     'total',count(*),
     'resolved',count(*) filter(where i.original->>'resolved'='yes' or f.closed is not null)
   )
   from team_desk.interviews i
   left join team_desk.followups f on f.id=i.id
   where i.original->>'kind'='고충' and i.original->>'action'='있음'
 );
end $$;
revoke all on function team_desk.grievance_summary() from public,anon,authenticated;
grant execute on function team_desk.grievance_summary() to authenticated;

create function public.team_grievance_summary_v1() returns jsonb
language sql security invoker set search_path='' as $$select team_desk.grievance_summary()$$;
revoke all on function public.team_grievance_summary_v1() from public,anon,authenticated;
grant execute on function public.team_grievance_summary_v1() to authenticated;
commit;
