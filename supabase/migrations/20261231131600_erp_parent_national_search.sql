-- Only selected source rows may become sales leads. Never overwrite a contact or a disposition.
create view private.erp_parent_national_status with (security_invoker=true) as
with existing as (
 select name_key from private.erp_parent_leads
 union select private.erp_parent_name_key(name) from private.erp_parent_prospects where organization_key='taejang'
)
select n.*, case when e.name_key is not null then 'match'
                 when n.old_no<>'' then 'prior' else 'open' end as state
from private.erp_parent_national n left join existing e using(name_key);
revoke all on private.erp_parent_national_status from public,anon,authenticated;

create function private.erp_parent_national_page(f jsonb) returns jsonb
language sql stable set search_path='' as $$
with filtered as materialized (
 select n.ref,n.insured,n.pension,n.batch,n.state
 from private.erp_parent_national_status n
 where (coalesce(f->>'region','')='' or n.region=f->>'region' or (f->>'region'='near' and n.region in ('경남','부산','울산')))
 and (coalesce(f->>'source','')='' or left(n.ref,1)=f->>'source')
 and (coalesce(f->>'state','')='' or n.state=f->>'state')
 and (coalesce(f->>'phone','')='' or n.phone<>'')
 and (coalesce(f->>'batch','')='' or n.batch=f->>'batch' or (f->>'batch'='mail' and n.batch<>'') or n.round_no=f->>'batch')
 and (coalesce(f->>'size','')='' or (case when left(n.ref,1)='E' then insured else pension end)>= (f->>'size')::integer)
 and (coalesce(f->>'q','')='' or strpos(n.name_key,private.erp_parent_name_key(f->>'q'))>0
      or strpos(lower(concat_ws(' ',n.name,n.city,n.industry,n.address,n.source_address,n.representative)),lower(f->>'q'))>0)
), picked as (
 select * from filtered order by left(ref,1), insured desc nulls last,pension desc nulls last,ref
 limit 40 offset (greatest(1,least(10000,coalesce((f->>'page')::int,1)))-1)*40
)
select jsonb_build_object('total',(select count(*) from filtered),'page_size',40,
 'items',coalesce((select jsonb_agg((to_jsonb(n)-'name_key')||jsonb_build_object('state',p.state)
 order by left(p.ref,1),p.insured desc nulls last,p.pension desc nulls last,p.ref)
 from picked p join private.erp_parent_national n using(ref)),'[]'::jsonb));
$$;
revoke all on function private.erp_parent_national_page(jsonb) from public,anon,authenticated;

create function public.erp_sales_parent_national(p_filter jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform private.erp_parent_guard('read');
 if jsonb_typeof(p_filter) is distinct from 'object' or octet_length(p_filter::text)>2000
   or coalesce(p_filter->>'page','1') !~ '^[0-9]{1,4}$'
   or coalesce(p_filter->>'size','') not in ('','100','300','500','1000') then raise exception 'ERP_INVALID_INPUT'; end if;
 return private.erp_parent_national_page(p_filter) || jsonb_build_object('can_add',coalesce(public.erp_sales_can('write'),false));
end $$;

create function public.erp_sales_parent_national_add(p_ref text) returns text
language plpgsql security definer set search_path='' as $$
declare n private.erp_parent_national%rowtype;
begin
 perform private.erp_parent_guard('write');
 perform private.erp_sales_guard('write');
 perform pg_advisory_xact_lock(hashtextextended('erp_parent_lead_import',0));
 select * into strict n from private.erp_parent_national where ref=p_ref;
 if n.old_no<>'' or exists(select 1 from private.erp_parent_leads where name_key=n.name_key)
   or exists(select 1 from private.erp_parent_prospects where organization_key='taejang' and private.erp_parent_name_key(name)=n.name_key)
 then return 'match'; end if;
 insert into private.erp_parent_leads(name,region,city,industry,address,employee_count,employee_basis,source,
   phone,representative_name,representative_status,updated_by,source_tags,public_body)
 values(n.name,n.region,n.city,n.industry,coalesce(nullif(n.address,''),n.source_address),
   case when left(n.ref,1)='E' then n.insured else n.pension end,
   case when left(n.ref,1)='E' then 'full' else 'pension' end,
   (case when left(n.ref,1)='E' then '고용보험 2025.12' else '국민연금 2026.11 보완' end)||' · 전국 기업 DB '||n.ref,
   n.phone,n.representative,case when n.representative='' then 'unknown' else 'review' end,auth.uid(),
   case when left(n.ref,1)='P' then array['국민연금'] else '{}'::text[] end,
   n.history ~ '공공기관|학교·교육' or n.name ~ '(초등학교|중학교|고등학교|대학교)$')
 on conflict(name_key,region,city) do nothing;
 if not found then return 'match'; end if;
 return 'added';
end $$;
revoke all on function public.erp_sales_parent_national(jsonb),public.erp_sales_parent_national_add(text) from public,anon;
grant execute on function public.erp_sales_parent_national(jsonb),public.erp_sales_parent_national_add(text) to authenticated;
notify pgrst, 'reload schema';
