-- 발굴 명단에 대표 전화번호를 둔다. 명단 올리기로 채우고, 후보로 등록하기 전에도 영업 명단에 쓴다.
begin;
set local lock_timeout = '5s';

alter table private.erp_parent_leads add column phone text not null default '' check (length(phone) <= 100);

-- 기존 함수에 번호만 더한다. 예상한 문장이 한 번이 아니면 전체를 되돌린다.
do $$
declare
  v_patch record;
  v_source text;
begin
  for v_patch in select * from (values
    ('private.erp_parent_lead_json(private.erp_parent_leads,integer,bigint,bigint,text,integer,jsonb)',
      $q$'address', p_lead.address,$q$, $q$ 'phone', p_lead.phone,$q$),
    ('public.erp_sales_parent_lead_import(jsonb)', $q$public_body boolean, source text,$q$, $q$ phone text,$q$),
    ('public.erp_sales_parent_lead_import(jsonb)', $q$levy_paid, public_body, source,$q$, $q$ phone,$q$),
    ('public.erp_sales_parent_lead_import(jsonb)', $q$coalesce(btrim(g.source),'') else coalesce(o.source,'') end,$q$,
      $q$ case when g.raw ? 'phone' then coalesce(btrim(g.phone),'') else coalesce(o.phone,'') end,$q$),
    ('public.erp_sales_parent_lead_import(jsonb)', $q$source = excluded.source,$q$, $q$ phone = excluded.phone,$q$)
  ) as p(target, anchor, addition) loop
    v_source := pg_catalog.pg_get_functiondef(v_patch.target::regprocedure);
    if length(v_source) - length(replace(v_source, v_patch.anchor, '')) <> length(v_patch.anchor) then
      raise exception 'ERP_PARENT_LEAD_PHONE_PATCH';
    end if;
    execute replace(v_source, v_patch.anchor, v_patch.anchor || v_patch.addition);
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
