-- 발굴 명단의 주소 부분 검색은 페이지를 나누기 전에 기존 검색 조건에 더한다.
-- 권한, 대표자·회사명 검색, 지역/단계/중요도 조건 및 결과 계약은 그대로 유지한다.
begin;
do $patch$
declare
  v_source text := pg_catalog.pg_get_functiondef('public.erp_sales_parent_leads(jsonb)'::regprocedure);
  v_anchor constant text := $q$strpos((e.lead).name_key, v_search) > 0$q$;
  v_address constant text := $q$ or strpos(
        regexp_replace(lower(coalesce((e.lead).address, '')), '[[:space:]]+', '', 'g'),
        nullif(regexp_replace(lower(coalesce(f->>'search', '')), '[[:space:]]+', '', 'g'), '')
      ) > 0$q$;
begin
  if length(v_source) - length(replace(v_source, v_anchor, '')) <> length(v_anchor) then
    raise exception 'ERP_PARENT_ADDRESS_SEARCH_PATCH';
  end if;
  execute replace(v_source, v_anchor, v_anchor || v_address);
end $patch$;
commit;
