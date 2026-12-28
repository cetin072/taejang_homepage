-- 출처 원문을 보존하고 복수 명단 소속만 별도로 저장한다. 실제 명단은 저장소에 넣지 않는다.
begin;
set local lock_timeout = '5s';
alter table private.erp_parent_leads
  add column source_tags text[] not null default '{}'
  check (source_tags <@ array['경총','공표','과거 납부','국민연금','상담']);

-- 기존 지역·검색·상태·권한 조건과 집계/내보내기 경로를 공유한다.
do $patch$
declare
  src text := pg_catalog.pg_get_functiondef('public.erp_sales_parent_leads(jsonb)'::regprocedure);
  anchor text := $q$v_search := private.erp_parent_name_key(f->>'search');$q$;
  wide text := 'select * from every_row e where';
  item text := 'o.grade, o.linked) order by o.place_no';
begin
  if strpos(src, anchor)=0 or strpos(src, wide)=0 or strpos(src, item)=0 then
    raise exception 'ERP_PARENT_LEAD_SOURCE_PATCH';
  end if;
  src := replace(src, anchor, $q$
  -- 기존 웹에서도 검색창에 출처:경총 등의 단일 조건을 사용할 수 있다.
  if coalesce(f->>'origin','') = '' and btrim(f->>'search') like '출처:%' then
    f := (f - 'search') || jsonb_build_object('origin',btrim(substr(btrim(f->>'search'),4)));
  end if;
  if coalesce(f->>'origin','') not in ('','통합','경총','공표','과거 납부','국민연금','상담') then
    raise exception 'ERP_INVALID_INPUT';
  end if;
  if f->>'origin' = '과거 납부' and not private.erp_parent_can('write') then
    raise exception 'ERP_FORBIDDEN';
  end if;
  $q$ || anchor);
  src := replace(src, wide, wide || $q$
      (coalesce(f->>'origin','') = '' or
       (f->>'origin' = '통합' and cardinality((e.lead).source_tags)>0) or
       f->>'origin' = any((e.lead).source_tags)) and $q$);
  src := replace(src,item,$q$o.grade, o.linked) || jsonb_build_object('source_tags',
        case when (o.lead).employee_basis is null then array_remove((o.lead).source_tags,'과거 납부')
             else (o.lead).source_tags end) order by o.place_no$q$);
  execute src;
end $patch$;
commit;
