begin;
-- Separate from stage history so edits never reset acceptance, timing or checklist evidence.
create table team_desk.instruction_edits(
 task uuid not null references team_desk.tasks(id),
 revision int not null,
 actor uuid not null references public.profiles(id),
 at timestamptz not null default clock_timestamp(),
 previous_title text not null,
 previous_goal text not null,
 primary key(task,revision)
);
alter table team_desk.instruction_edits enable row level security;
revoke all on team_desk.instruction_edits from public,anon,authenticated;

create function team_desk.edit_instruction(data jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
 job team_desk.tasks;
 new_title text;
 new_goal text;
begin
 -- Reuse the same live role, employment and simulation checks as task updates.
 perform team_desk.run('journal','{}'::jsonb);
 if not exists(select from team_desk.seats where account=auth.uid() and seat='director')
 then raise insufficient_privilege; end if;
 if jsonb_typeof(data) is distinct from 'object' or octet_length(data::text)>40000
    or data-array['id','revision','title','goal']<>'{}'
    or jsonb_typeof(data->'title') is distinct from 'string'
    or jsonb_typeof(data->'goal') is distinct from 'string'
 then raise exception 'INVALID'; end if;
 new_title:=trim(regexp_replace(data->>'title','[[:space:]]+',' ','g'));
 new_goal:=trim(data->>'goal');
 if length(new_title) not between 1 and 160 or length(new_goal)>1200 or new_goal !~ '[^[:space:]]'
 then raise exception 'INVALID'; end if;
 select * into job from team_desk.tasks where id=(data->>'id')::uuid for update;
 if not found or job.revision is distinct from (data->>'revision')::int or job.stage not in ('new','doing')
 then raise exception 'STALE'; end if;
 if team_desk.is_office_job(job.title) is distinct from team_desk.is_office_job(new_title)
   or (team_desk.is_office_job(job.title) and split_part(job.title,' ',1)<>split_part(new_title,' ',1))
 then raise exception 'CHECKLIST_TYPE'; end if;
 if job.title=new_title and job.goal=new_goal then return true; end if;
 insert into team_desk.instruction_edits(task,revision,actor,previous_title,previous_goal)
 values(job.id,job.revision,auth.uid(),job.title,job.goal);
 update team_desk.tasks set title=new_title,goal=new_goal,revision=revision+1 where id=job.id;
 return true;
end $$;
revoke all on function team_desk.edit_instruction(jsonb) from public,anon;
grant execute on function team_desk.edit_instruction(jsonb) to authenticated;
create function public.edit_team_instruction_v1(data jsonb) returns boolean
language sql security invoker set search_path='' as $$select team_desk.edit_instruction(data)$$;
revoke all on function public.edit_team_instruction_v1(jsonb) from public,anon;
grant execute on function public.edit_team_instruction_v1(jsonb) to authenticated;
commit;
