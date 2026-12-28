-- 통화 스크립트 게시 충돌을 재시도 대상 오류(40001)로 던지지 않는다.
-- PostgREST 14는 40001을 게이트웨이 시간 초과까지 다시 시도해 충돌 안내가 화면에 닿지 않는다. 나머지 동작은 그대로다.
begin;

create or replace function public.erp_sales_parent_publish_script(p_expected integer, p_body text, p_note text) returns jsonb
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
      raise exception 'ERP_REVISION_CONFLICT';
    end if;
    insert into private.erp_parent_scripts(version, body, note, published_by)
      values (coalesce(v_last.version, 0) + 1, v_body, v_note, auth.uid());
  end if;
  return public.erp_sales_parent_script();
end $$;

commit;
