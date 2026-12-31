begin;

-- Observations are revision-scoped and never posted automatically.
create table private.monthly_settlement_checks (
  set_id uuid not null references public.monthly_client_document_sets(id),
  revision integer not null, company text not null, step integer not null check(step in (4,5)),
  version integer not null, observed_on date not null, amount bigint,
  actor uuid not null default auth.uid(), created_at timestamptz not null default now(),
  primary key(set_id,revision,company,step,version)
);
alter table private.monthly_settlement_checks enable row level security;
revoke all on private.monthly_settlement_checks from public,anon,authenticated;

create function public.monthly_settlement_checks(p_year integer,p_month integer,p_expected_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare states jsonb;
begin
  states:=public.monthly_document_sales_status(p_year,p_month,p_expected_revision);
  return (select coalesce(jsonb_object_agg(company||':'||step,
    jsonb_build_object('date',observed_on,'amount',amount,'version',version)),'{}')
    from (select distinct on (c.company,c.step) c.*
      from private.monthly_settlement_checks c join public.monthly_client_document_sets d on d.id=c.set_id
      where d.year=p_year and d.month=p_month and c.revision=p_expected_revision
        and states->c.company->>'status' in ('confirmed','no_party','no_contract','no_sale','draft')
      order by c.company,c.step,c.version desc) latest);
end $$;

create function public.monthly_settlement_save(p_year integer,p_month integer,p_expected_revision integer,
  p_company text,p_step integer,p_status text,p_sale_id uuid,p_date date,p_amount bigint,
  p_version text,p_balance bigint,p_request_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare doc uuid; entry jsonb; prior integer;
begin
  perform private.erp_sales_guard('write');
  perform private.erp_sales_guard('read');
  if public.private_actor_can('monthly_client_documents.manage') is not true then raise exception 'FORBIDDEN'; end if;
  select id into doc from public.monthly_client_document_sets where year=p_year and month=p_month
    and status='confirmed' and revision=p_expected_revision for update;
  if not found then raise exception 'REVISION_CONFLICT'; end if;
  perform 1 from public.erp_sales_parties where organization_key='taejang' and document_company_id=p_company for share;
  if p_sale_id is not null then
    perform 1 from public.erp_sales_transactions where id=p_sale_id and organization_key='taejang' for update;
  end if;
  entry:=public.monthly_document_sales_status(p_year,p_month,p_expected_revision)->p_company;
  if entry is null or entry->>'status' is distinct from p_status or entry->>'id' is distinct from p_sale_id::text
    then raise exception 'REVISION_CONFLICT'; end if;
  if p_step is null or p_step not in (4,5) or p_date is null or p_date<date '2000-01-01'
    or p_date>(now() at time zone 'Asia/Seoul')::date or (p_step=4 and p_amount is not null)
    or (p_step=5 and (p_amount is null or p_amount not between 1 and 9007199254740991))
    then raise exception 'INVALID_SETTLEMENT'; end if;
  if p_status='confirmed' and p_sale_id is not null then
    if p_step=4 then
      perform public.erp_sales_track(p_sale_id,p_version,'invoice',p_date);
    else
      if (public.erp_sales_get_receipts(p_sale_id)->>'balance')::bigint is distinct from p_balance
         or p_balance is null or p_amount>p_balance then raise exception 'REVISION_CONFLICT'; end if;
      perform public.erp_sales_record_receipt(p_sale_id,p_request_id,p_date,p_amount,'',null);
    end if;
  elsif p_status in ('no_party','no_contract','no_sale','draft') and p_sale_id is null then
    select coalesce(max(version),0) into prior from private.monthly_settlement_checks
      where set_id=doc and revision=p_expected_revision and company=p_company and step=p_step;
    if prior::text is distinct from p_version then raise exception 'REVISION_CONFLICT'; end if;
    insert into private.monthly_settlement_checks(set_id,revision,company,step,version,observed_on,amount)
      values(doc,p_expected_revision,p_company,p_step,prior+1,p_date,p_amount);
  else raise exception 'INVALID_SETTLEMENT';
  end if;
end $$;
revoke all on function public.monthly_settlement_checks(integer,integer,integer),
 public.monthly_settlement_save(integer,integer,integer,text,integer,text,uuid,date,bigint,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.monthly_settlement_checks(integer,integer,integer),
 public.monthly_settlement_save(integer,integer,integer,text,integer,text,uuid,date,bigint,text,bigint,uuid) to authenticated;
commit;
