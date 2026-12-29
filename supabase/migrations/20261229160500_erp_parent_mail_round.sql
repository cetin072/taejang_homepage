-- 2차 기록 RPC는 계속 mail2_target만 처리한다. 3차 대상은 정리 메모와 독립적으로 보존한다.
begin;
set local lock_timeout = '5s';
alter table private.erp_parent_leads
  add column mail3_target boolean not null default false,
  add constraint parent_mail_distinct_rounds check (not (mail2_target and mail3_target));

-- 기존 권한, 검색 조건, 페이지네이션과 내보내기에 같은 조건을 적용한다.
do $patch$
declare
  src text := pg_catalog.pg_get_functiondef('public.erp_sales_parent_leads(jsonb)'::regprocedure);
  init text := 'v_place := coalesce';
  wide text := 'select * from every_row e where';
  item text := $q$jsonb_build_object('source_tags',$q$;
begin
  if strpos(src,init)=0 or strpos(src,wide)=0 or strpos(src,item)=0 then
    raise exception 'ERP_PARENT_MAIL_ROUND_PATCH';
  end if;
  src := replace(src,init,$q$
  -- 기존 웹의 단독 검색 명령. 기본 지역/상태로 다른 권역이 빠지지 않게 한다.
  if coalesce(f->>'mail_round','')='' and btrim(f->>'search') in ('등기:2차','등기:3차') then
    f := (f - 'search') || jsonb_build_object('mail_round',substr(btrim(f->>'search'),4,1),
      'region','','city','','kind','','place','all','grade','');
  end if;
  if coalesce(f->>'mail_round','') not in ('','2','3') then raise exception 'ERP_INVALID_INPUT'; end if;
  $q$ || init);
  src := replace(src,wide,wide || $q$
      (coalesce(f->>'mail_round','')='' or
       (f->>'mail_round'='2' and (e.lead).mail2_target and (e.lead).mail2_sent_on is null) or
       (f->>'mail_round'='3' and (e.lead).mail3_target)) and $q$);
  src := replace(src,item,$q$jsonb_build_object('mail_round',case
        when (o.lead).mail2_target and (o.lead).mail2_sent_on is null then '2'
        when (o.lead).mail3_target then '3' end,'source_tags',$q$);
  execute src;
end $patch$;
commit;