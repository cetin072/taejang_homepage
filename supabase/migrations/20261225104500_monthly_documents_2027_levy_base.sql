-- 2027 levy base wiring for monthly client documents:
-- 1) Seed 2027 levy base (1,342,000) into monthly_client_document_settings.base_amount_by_year.
-- 2) Expose baseAmountByYear in monthly_client_documents_get().
-- 3) Preserve live monthly_client_documents_copy_previous() verbatim and only apply the
--    target year's levy base when crossing a year boundary (prior_year <> p_year).

begin;

update public.monthly_client_document_settings
set base_amount_by_year = coalesce(base_amount_by_year, '{}'::jsonb) || '{"2027": 1342000}'::jsonb
where singleton;

create or replace function public.monthly_client_documents_get()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  v_base_by_year jsonb;
begin
  if not public.private_actor_can('monthly_client_documents.manage') then
    raise exception using errcode='42501', message='FORBIDDEN';
  end if;
  select base_amount_by_year into v_base_by_year
  from public.monthly_client_document_settings
  where singleton;
  return jsonb_build_object(
    'performanceVersion', 2,
    'defaults', public.monthly_client_documents_company_defaults(),
    'months', public.monthly_client_documents_list(),
    'baseAmountByYear', coalesce(v_base_by_year, '{"2026":1295000,"2027":1342000}'::jsonb)
  );
end;
$$;

create or replace function public.monthly_client_documents_copy_previous(p_year integer,p_month integer)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare prior_year integer; prior_month integer; prior_payload jsonb; next_payload jsonb; current_row public.monthly_client_document_sets%rowtype;
  additions jsonb;
  company jsonb;
  used_sequences integer[];
  free_sequence integer;
  v_year_base integer;
begin
  if not public.private_actor_can('monthly_client_documents.manage') then raise exception using errcode='42501',message='FORBIDDEN'; end if;
  if p_year is null or p_month is null or p_year not between 2000 and 9999 or p_month not between 1 and 12 then raise exception using errcode='22023',message='INVALID_MONTH'; end if;
  if p_month=1 then prior_year:=p_year-1; prior_month:=12; else prior_year:=p_year; prior_month:=p_month-1; end if;
  select payload into prior_payload from public.monthly_client_document_sets where year=prior_year and month=prior_month;
  if prior_payload is null then raise exception using errcode='P0002',message='PREVIOUS_MONTH_NOT_FOUND'; end if;
  next_payload := jsonb_set(prior_payload,'{common,year}',to_jsonb(p_year),true);
  next_payload := jsonb_set(next_payload,'{common,month}',to_jsonb(p_month),true);
  next_payload := jsonb_set(next_payload,'{common,docDate}','""'::jsonb,true);
  next_payload := jsonb_set(next_payload,'{common,perfDate}','""'::jsonb,true);
  next_payload := jsonb_set(next_payload,'{common,note}','""'::jsonb,true);
  next_payload := jsonb_set(next_payload,'{common,extras}','[]'::jsonb,true);
  if prior_payload->'common' ? 'perfDates' then
    next_payload := jsonb_set(next_payload,'{common,perfDates}','[""]'::jsonb,true);
    next_payload := jsonb_set(next_payload,'{common,workDescription}','""'::jsonb,true);
  end if;
  if prior_year <> p_year then
    select nullif(base_amount_by_year ->> p_year::text, '')::integer
      into v_year_base
    from public.monthly_client_document_settings
    where singleton;
    if v_year_base is not null and v_year_base > 0 then
      next_payload := jsonb_set(next_payload,'{common,base}',to_jsonb(v_year_base),true);
    end if;
  end if;
  next_payload := jsonb_set(next_payload,'{companies}',coalesce((select jsonb_agg(jsonb_set(value,'{note}','""'::jsonb,true) order by (value->>'seq')::integer) from jsonb_array_elements(prior_payload->'companies')),'[]'::jsonb),true);
  -- 전월에는 없던, 이 달부터 참여하는 회사를 등재 기본값으로 붙인다.
  select coalesce((
    select jsonb_agg(value-'startMonth' order by (value->>'seq')::integer)
    from jsonb_array_elements(public.monthly_client_documents_company_defaults())
    where coalesce(value->>'startMonth','')<=to_char(make_date(p_year,p_month,1),'YYYY-MM')
      and not (prior_payload->'companies') @> jsonb_build_array(jsonb_build_object('id',value->'id'))),'[]'::jsonb) into additions;
  -- 기존 월 순번과 신규 기본 순번을 확보하고 충돌한 신규 회사만 빈 번호로 옮긴다.
  select array(select (value->>'seq')::integer from jsonb_array_elements(next_payload->'companies'))
    into used_sequences;
  for company in select value from jsonb_array_elements(additions) loop
    if (company->>'seq')::integer = any(used_sequences) then
      select min(n) into free_sequence from generate_series(1,99) n
        where n <> all(used_sequences) and not additions @> jsonb_build_array(jsonb_build_object('seq',n));
      if free_sequence is null then raise exception 'ERP_PARENT_SEQUENCE_TAKEN'; end if;
      company := jsonb_set(company,'{seq}',to_jsonb(free_sequence));
    end if;
    used_sequences := array_append(used_sequences,(company->>'seq')::integer);
    next_payload := jsonb_set(next_payload,'{companies}',(next_payload->'companies') || jsonb_build_array(company));
  end loop;
  if next_payload->'common' ? 'noticeDate' then
    next_payload:=jsonb_set(next_payload,'{common}',next_payload->'common'||jsonb_build_object(
      'noticeDate','','quoteDate','','reportDate','','actualPerfDates','[]'::jsonb,
      'promotion',jsonb_build_object('status','none'),'photoSets','[]'::jsonb));
  end if;
  insert into public.monthly_client_document_sets(year,month,payload,created_by,updated_by,template_version)
    values(p_year,p_month,next_payload,auth.uid(),auth.uid(),case when next_payload->'common' ? 'perfDates' then 'client-template-2' else 'claude-template-1' end)
    on conflict(year,month) do nothing returning * into current_row;
  if not found then raise exception using errcode='P0001',message='MONTH_ALREADY_EXISTS'; end if;
  return jsonb_build_object('year',current_row.year,'month',current_row.month,'status',current_row.status,'revision',current_row.revision,'payload',current_row.payload,
    'calculationVersion',current_row.calculation_version,'templateVersion',current_row.template_version);
end; $$;

commit;
