-- 모회사 유치 현황에서 보는 통화 스크립트. 게시할 때마다 새 판을 더하고 지난 판은 고치거나 지우지 않는다.
-- 보기는 이 메뉴를 볼 수 있는 사람 모두, 게시와 지난 판은 운영총괄과 ‘기록까지’로 지정된 사람이 가능하다.
begin;

create table private.erp_parent_scripts (
  version integer primary key check (version > 0),
  body text not null check (char_length(body) between 1 and 40000),
  note text not null default '' check (char_length(note) <= 200),
  published_by uuid not null references public.profiles(id),
  published_at timestamptz not null default now()
);
alter table private.erp_parent_scripts enable row level security;
revoke all on private.erp_parent_scripts from public, anon, authenticated;

-- p_version이 null이면 지금 게시된 판이다. 게시한 판이 없으면 version 0과 빈 본문을 돌려준다.
create function public.erp_sales_parent_script(p_version integer default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v_edit boolean := private.erp_parent_can('write');
  v_row private.erp_parent_scripts;
begin
  perform private.erp_parent_guard('read');
  if p_version is not null then
    if not v_edit then raise exception using errcode = '42501', message = 'ERP_FORBIDDEN'; end if;
    select * into v_row from private.erp_parent_scripts where version = p_version;
    if not found then raise exception 'ERP_NOT_FOUND'; end if;
  else
    select * into v_row from private.erp_parent_scripts order by version desc limit 1;
  end if;
  return jsonb_build_object('version', coalesce(v_row.version, 0), 'body', coalesce(v_row.body, ''),
    'published_at', v_row.published_at,
    'published_by', coalesce((select p.display_name from public.profiles p where p.id = v_row.published_by), ''),
    'can_edit', v_edit,
    'versions', case when v_edit then coalesce((select jsonb_agg(jsonb_build_object('version', s.version, 'note', s.note,
        'published_at', s.published_at, 'published_by', coalesce(p.display_name, '')) order by s.version desc)
      from (select * from private.erp_parent_scripts order by version desc limit 50) s
      left join public.profiles p on p.id = s.published_by), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- p_expected는 고치기 시작한 판이다. 그 사이 새 판이 게시됐으면 덮지 않고 거절한다.
create function public.erp_sales_parent_publish_script(p_expected integer, p_body text, p_note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_last private.erp_parent_scripts;
  v_body text := btrim(replace(coalesce(p_body, ''), E'\r\n', E'\n'), E' \n\t');
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform private.erp_parent_guard('write');
  if v_body = '' or char_length(v_body) > 40000 or char_length(v_note) > 200 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('erp_parent_scripts'));
  select * into v_last from private.erp_parent_scripts order by version desc limit 1;
  -- 응답을 놓친 같은 게시를 다시 보내도 판을 더하지 않는다.
  if v_last.body is distinct from v_body then
    if coalesce(v_last.version, 0) is distinct from p_expected then
      raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
    end if;
    insert into private.erp_parent_scripts(version, body, note, published_by)
      values (coalesce(v_last.version, 0) + 1, v_body, v_note, auth.uid());
  end if;
  return public.erp_sales_parent_script();
end $$;
revoke all on function public.erp_sales_parent_script(integer), public.erp_sales_parent_publish_script(integer, text, text)
  from public, anon, authenticated;
grant execute on function public.erp_sales_parent_script(integer), public.erp_sales_parent_publish_script(integer, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
