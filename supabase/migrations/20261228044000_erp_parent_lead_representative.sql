-- 발굴 명단 대표자명은 연락 상대 및 납부자료와 별개로 관리한다.
begin;
set local lock_timeout = '5s';

alter table private.erp_parent_leads
  add column representative_name text not null default '' check (length(representative_name) <= 200),
  add column representative_status text not null default 'unknown'
    check (representative_status in ('unknown','public','review','confirmed')),
  add constraint erp_parent_lead_representative_consistent check (
    (representative_name = '' and representative_status = 'unknown') or
    (representative_name <> '' and representative_status <> 'unknown'));

-- 이미 저장된 12/28 공개자료 조사 표식만 옮긴다. 출처 원문·영업 상태 및 기존 번호는 변경하지 않는다.
with matched as (
  select id, source, regexp_match(source, '[|] 대표/기관장: (.*?) \(([^()]*)\)(?: [|]|$)') as parts
  from private.erp_parent_leads
  where source like '%2026.12.28 공개자료 조사%'
)
update private.erp_parent_leads l
set representative_name = btrim(m.parts[1]),
    representative_status = case when m.parts[2] ~ '재확인|자료 상이|미확인|복수 표기|사이트 상이|기관장 확인|병원장 확인'
      or m.source like '%기관장·법인 대표 구분%' then 'review' else 'public' end
from matched m
where l.id=m.id and l.representative_name='' and length(btrim(m.parts[1])) between 1 and 200;

-- 기존 함수의 권한·정리·링크·검색 범위를 유지하며 필요한 항목만 덧붙인다.
do $patch$
declare
  v_patch record;
  v_source text;
begin
  for v_patch in select * from (values
    ('private.erp_parent_lead_json(private.erp_parent_leads,integer,bigint,bigint,text,integer,jsonb)',
      $q$'phone', p_lead.phone,$q$, $q$'phone', p_lead.phone, 'representative_name', p_lead.representative_name, 'representative_status', p_lead.representative_status,$q$),
    ('public.erp_sales_parent_leads(jsonb)',
      $q$strpos((e.lead).name_key, v_search) > 0$q$,
      $q$strpos((e.lead).name_key, v_search) > 0 or ((e.lead).representative_name <> '' and strpos(private.erp_parent_name_key((e.lead).representative_name), v_search) > 0)$q$),
    ('public.erp_sales_parent_lead_import(jsonb)',
      $q$source text, phone text, prospect_name text$q$,
      $q$source text, phone text, representative_name text, representative_status text, prospect_name text$q$),
    ('public.erp_sales_parent_lead_import(jsonb)',
      $q$levy_paid, public_body, source, phone, prospect_id$q$,
      $q$levy_paid, public_body, source, phone, representative_name, representative_status, prospect_id$q$),
    ('public.erp_sales_parent_lead_import(jsonb)',
      $q$case when g.raw ? 'phone' then coalesce(btrim(g.phone),'') else coalesce(o.phone,'') end,$q$,
      $q$case when g.raw ? 'phone' then coalesce(btrim(g.phone),'') else coalesce(o.phone,'') end,
        case when g.raw ? 'representative_name' then coalesce(btrim(g.representative_name),'') else coalesce(o.representative_name,'') end,
        case when (case when g.raw ? 'representative_name' then coalesce(btrim(g.representative_name),'') else coalesce(o.representative_name,'') end) = '' then 'unknown'
          when g.raw ? 'representative_status' then coalesce(nullif(btrim(g.representative_status),''),'review')
          when g.raw ? 'representative_name' and coalesce(btrim(g.representative_name),'') <> coalesce(o.representative_name,'') then 'review'
          else coalesce(o.representative_status,'review') end,$q$),
    ('public.erp_sales_parent_lead_import(jsonb)',
      $q$source = excluded.source, phone = excluded.phone,$q$,
      $q$source = excluded.source, phone = excluded.phone, representative_name = excluded.representative_name, representative_status = excluded.representative_status,$q$),
    ('public.erp_sales_parent_lead_register(uuid,uuid,uuid,boolean)',
      $q$'memo', concat_ws(E'\n', case when v_lead.address <> '' then '주소: ' || v_lead.address end,$q$,
      $q$'memo', concat_ws(E'\n', case when v_lead.address <> '' then '주소: ' || v_lead.address end,
        case when v_lead.representative_name <> '' then '대표: ' || v_lead.representative_name || ' / 직위: 대표자·기관장 (발굴 명단 · ' ||
          case v_lead.representative_status when 'confirmed' then '직접 확인' when 'public' then '공개자료' else '재확인 필요' end || ', 접촉 상대 아님)' end,$q$)
  ) as p(target, anchor, replacement) loop
    v_source := pg_catalog.pg_get_functiondef(v_patch.target::regprocedure);
    if length(v_source) - length(replace(v_source, v_patch.anchor, '')) <> length(v_patch.anchor) then
      raise exception 'ERP_PARENT_LEAD_REPRESENTATIVE_PATCH: %', v_patch.target;
    end if;
    execute replace(v_source, v_patch.anchor, v_patch.replacement);
  end loop;
end $patch$;

-- 명단 올리기와 같은 운영총괄 권한으로 대표자 두 값만 수정한다. 다른 기기의 먼저 저장한 값을 보존한다.
create function public.erp_sales_parent_lead_set_representative(p_id uuid, p_name text, p_status text,
  p_expected_name text, p_expected_status text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_lead private.erp_parent_leads;
  v_name text := btrim(coalesce(p_name,''));
begin
  perform private.erp_sales_guard('write');
  if p_id is null or length(v_name)>200 or p_status is null
      or p_status not in ('unknown','public','review','confirmed')
      or (v_name='' and p_status<>'unknown') or (v_name<>'' and p_status='unknown') then
    raise exception 'ERP_INVALID_INPUT';
  end if;
  select * into v_lead from private.erp_parent_leads where id=p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if (v_lead.representative_name,v_lead.representative_status) is distinct from (p_expected_name,p_expected_status) then
    raise exception using errcode='40001', message='ERP_REVISION_CONFLICT';
  end if;
  if (v_lead.representative_name,v_lead.representative_status) is distinct from (v_name,p_status) then
    update private.erp_parent_leads set representative_name=v_name, representative_status=p_status, updated_by=auth.uid(), updated_at=now()
    where id=p_id;
    perform private.erp_sales_history('parent_lead',p_id,'representative_update',null,jsonb_build_object('status',p_status));
  end if;
  return jsonb_build_object('representative_name',v_name,'representative_status',p_status);
end $$;
revoke all on function public.erp_sales_parent_lead_set_representative(uuid,text,text,text,text) from public,anon;
grant execute on function public.erp_sales_parent_lead_set_representative(uuid,text,text,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
