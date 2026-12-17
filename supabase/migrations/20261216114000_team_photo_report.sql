-- One transaction, with the same caller and checks as posting and reporting separately.
begin;
create function public.report_team_photo_v1(op text, data jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  caption text := case data->>'stage'
    when 'review' then '결과 제출' when 'closed' then '업무 완료'
    when 'issue' then '문제 보고' when 'decision' then '결정 요청' end;
  movement jsonb;
begin
  if caption is null or op is null or op not in ('move','complete')
     or jsonb_typeof(data->'jpeg') is distinct from 'string'
     or jsonb_typeof(data->'note') is distinct from 'string'
     or (data->>'note') !~ '[^[:space:]]'
     or (data ? 'checks') <> (op='complete')
     or data-array['id','revision','stage','note','checks','post','jpeg'] <> '{}'::jsonb
  then raise exception 'INVALID'; end if;

  movement := data - array['post','jpeg'];
  -- Keep the full report in the task history, not a second copy in the thread.
  perform public.task_updates_v1('post',jsonb_build_object(
    'id',data->'id','revision',data->'revision','post',data->'post',
    'note','현장 사진 · '||caption,'jpeg',data->'jpeg'));
  if op='complete' then
    return public.office_check_v1('complete',movement);
  end if;
  return public.team_desk_v1('move',movement);
end $$;
revoke all on function public.report_team_photo_v1(text,jsonb) from public,anon;
grant execute on function public.report_team_photo_v1(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
