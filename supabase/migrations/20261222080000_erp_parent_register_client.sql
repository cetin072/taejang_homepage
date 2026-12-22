-- 유치 완료 회사를 운영총괄이 확인해 월간 용역 서류의 모회사로 등재한다.
-- 기존 4곳의 자료·금액·확정 월은 바꾸지 않는다. 금액·인원 계산식은 이전 정의 그대로다.
begin;

-- 시작 월이 비어 있으면 처음부터 참여한 회사다. 기존 4곳만 해당한다.
alter table public.monthly_client_document_company_defaults
  add column start_month date check (extract(day from start_month) = 1),
  drop constraint monthly_client_document_company_defaults_company_id_check,
  drop constraint monthly_client_document_company_key_check;
alter table public.monthly_client_document_company_defaults
  add constraint monthly_client_document_company_key_check check (case company_id
    when 'beomhan' then company_key='범한메카텍' and start_month is null
    when 'samhyeon' then company_key='삼현' and start_month is null
    when 'cheongwoo-bj' then company_key='청우비제이' and start_month is null
    when 'hyundai-bng-steel' then company_key='현대비앤지스틸' and start_month is null
    else company_id ~ '^parent-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and start_month is not null end);
create unique index monthly_client_document_company_key_unique
  on public.monthly_client_document_company_defaults (lower(regexp_replace(company_key, '[[:space:]]', '', 'g')));

create or replace function public.monthly_client_documents_company_defaults()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if not public.private_actor_can('monthly_client_documents.manage') then raise exception using errcode='42501',message='FORBIDDEN'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',company_id,'key',company_key,'name',legal_name,'share',equity_share,'cap',contract_cap,
    'override',applied_override,'pay',payment_days,'seq',document_sequence,'note','','enabled',true
  )||case when start_month is null then '{}'::jsonb else jsonb_build_object('startMonth',to_char(start_month,'YYYY-MM')) end
  order by document_sequence) from public.monthly_client_document_company_defaults),'[]'::jsonb);
end; $$;

-- 월 구성은 company_defaults 표에서 읽는다. 등재가 표를 잠근 동안 기다린 저장·확정이
-- 잠금이 풀린 뒤의 구성을 보도록 stable이 아니라 volatile로 둔다.
create or replace function private.monthly_client_documents_calculate_v2(p_year integer, p_month integer, p_payload jsonb, p_require_ready boolean)
returns jsonb
language plpgsql
volatile
security invoker
set search_path=''
as $$
declare
  v_common jsonb := p_payload->'common';
  v_company jsonb;
  v_company_id text;
  v_company_key text;
  v_expected_key text;
  v_year integer;
  v_month integer;
  v_severe numeric;
  v_mild_f numeric;
  v_mild_m numeric;
  v_base numeric;
  v_rate numeric;
  v_share numeric;
  v_cap integer;
  v_override numeric;
  v_applied numeric;
  v_pay integer;
  v_seq integer;
  v_t numeric;
  v_calc numeric;
  v_unit numeric;
  v_supply numeric;
  v_vat numeric;
  v_total numeric;
  v_result jsonb := '[]'::jsonb;
  v_ids text[] := array[]::text[];
  v_sequences integer[] := array[]::integer[];
  v_date text;
  v_extra jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload)<>'object' or jsonb_typeof(v_common)<>'object' then
    raise exception using errcode='22023', message='INVALID_MONTHLY_DOCUMENT_PAYLOAD';
  end if;
  v_year := (v_common->>'year')::integer;
  v_month := (v_common->>'month')::integer;
  if v_year is null or v_month is null or p_year is null or p_month is null
    or v_year<>p_year or v_month<>p_month or v_year not between 2000 and 9999 or v_month not between 1 and 12 then
    raise exception using errcode='22023', message='INVALID_MONTH';
  end if;
  if jsonb_typeof(v_common->'year') is distinct from 'number' or jsonb_typeof(v_common->'month') is distinct from 'number'
    or (v_common->>'year') !~ '^[0-9]{4}$' or (v_common->>'month') !~ '^[0-9]{1,2}$' then
    raise exception using errcode='22023', message='INVALID_MONTH';
  end if;
  if coalesce(v_common->>'safety','') not in ('outdoor','indoor') then
    raise exception using errcode='22023', message='INVALID_SAFETY';
  end if;
  if jsonb_typeof(v_common->'note') is distinct from 'string' then
    raise exception using errcode='22023', message='INVALID_COMMON_NOTE';
  end if;
  if jsonb_typeof(v_common->'extras') is distinct from 'array' then raise exception using errcode='22023', message='INVALID_EXTRAS'; end if;
  for v_extra in select value from jsonb_array_elements(v_common->'extras') loop
    if jsonb_typeof(v_extra) is distinct from 'object' or coalesce(v_extra->>'name','')<>trim(coalesce(v_extra->>'name',''))
      or jsonb_typeof(v_extra->'name') is distinct from 'string' or jsonb_typeof(v_extra->'description') is distinct from 'string'
      or (trim(v_extra->>'name')='' and trim(v_extra->>'description')<>'') then
      raise exception using errcode='22023', message='INVALID_EXTRA';
    end if;
  end loop;
  if v_common ? 'perfDates' or v_common ? 'workDescription' then
    if jsonb_typeof(v_common->'perfDates') is distinct from 'array'
      or jsonb_array_length(v_common->'perfDates')=0
      or jsonb_typeof(v_common->'workDescription') is distinct from 'string' then
      raise exception using errcode='22023',message='INVALID_PERFORMANCE_INPUT';
    end if;
    if coalesce(v_common->>'perfDate','') is distinct from coalesce(v_common->'perfDates'->>0,'') then
      raise exception using errcode='22023',message='SERVICE_DATE_MISMATCH';
    end if;
    if exists(select 1 from jsonb_array_elements(v_common->'perfDates') value where jsonb_typeof(value)<>'string') then
      raise exception using errcode='22023',message='INVALID_SERVICE_DATES';
    end if;
    if exists(select 1 from jsonb_array_elements_text(v_common->'perfDates') value where value<>'' group by value having count(*)>1) then
      raise exception using errcode='22023',message='DUPLICATE_SERVICE_DATE';
    end if;
    for v_date in select jsonb_array_elements_text(v_common->'perfDates') loop
      if v_date='' then
        if p_require_ready then raise exception using errcode='22023',message='REQUIRED_DATE'; end if;
      elsif v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(to_date(v_date,'YYYY-MM-DD'),'YYYY-MM-DD')<>v_date then
        raise exception using errcode='22023',message='INVALID_DATE';
      end if;
    end loop;
    if p_require_ready and trim(v_common->>'workDescription')='' then raise exception using errcode='22023',message='REQUIRED_WORK_DESCRIPTION'; end if;
    if p_require_ready and replace(coalesce(v_common->>'place','')||(v_common->>'workDescription')||(v_common->>'note')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''),E'\n','') ~ '[[:cntrl:]]' then
      raise exception using errcode='22023',message='DOCUMENT_LAYOUT_LIMIT';
    end if;
    if p_require_ready and (jsonb_array_length(v_common->'perfDates')>4 or char_length(v_common->>'place')>60
      or char_length(v_common->>'workDescription')>160 or char_length(v_common->>'note')>220
      or jsonb_array_length(v_common->'extras')>2
      or exists(select 1 from jsonb_array_elements(v_common->'extras') e where char_length(e->>'name')>24 or char_length(e->>'description')>80)
      or char_length(coalesce(v_common->>'place','')||coalesce(v_common->>'workDescription','')||coalesce(v_common->>'note','')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),'')) + jsonb_array_length(v_common->'extras')*25 + (char_length(coalesce(v_common->>'place','')||(v_common->>'workDescription')||(v_common->>'note')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''))-char_length(replace(coalesce(v_common->>'place','')||(v_common->>'workDescription')||(v_common->>'note')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''),E'\n','')))*45>220
      or char_length((v_common->>'workDescription')||(v_common->>'note')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''))
        -char_length(replace((v_common->>'workDescription')||(v_common->>'note')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''),E'\n',''))>7) then
      raise exception using errcode='22023',message='DOCUMENT_LAYOUT_LIMIT';
    end if;
  end if;
  foreach v_date in array array[coalesce(v_common->>'docDate',''),coalesce(v_common->>'perfDate','')] loop
    if v_date='' then
      if p_require_ready then raise exception using errcode='22023', message='REQUIRED_DATE'; end if;
    elsif v_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(to_date(v_date,'YYYY-MM-DD'),'YYYY-MM-DD')<>v_date then
      raise exception using errcode='22023', message='INVALID_DATE';
    end if;
  end loop;
  if jsonb_typeof(v_common->'place') is distinct from 'string' and v_common->'place' is not null then
    raise exception using errcode='22023', message='INVALID_PLACE';
  end if;
  if p_require_ready and (trim(coalesce(v_common->>'place',''))='' or jsonb_typeof(v_common->'place') is distinct from 'string') then
    raise exception using errcode='22023', message='REQUIRED_PLACE';
  end if;
  if jsonb_typeof(v_common->'severe') is distinct from 'number'
    or jsonb_typeof(v_common->'mildF') is distinct from 'number' or jsonb_typeof(v_common->'mildM') is distinct from 'number'
    or v_common->>'severe' is null or v_common->>'mildF' is null or v_common->>'mildM' is null
    or (v_common->>'severe') !~ '^[0-9]+$' or (v_common->>'mildF') !~ '^[0-9]+$' or (v_common->>'mildM') !~ '^[0-9]+$' then
    raise exception using errcode='22023', message='INVALID_WORKER_COUNT';
  end if;
  if jsonb_typeof(v_common->'base') is distinct from 'number' or jsonb_typeof(v_common->'rate') is distinct from 'number'
    or v_common->>'base' is null or v_common->>'rate' is null
    or (v_common->>'base') !~ '^[0-9]+(\.[0-9]+)?$' or (v_common->>'rate') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception using errcode='22023', message='INVALID_RATE_INPUT';
  end if;
  v_severe := (v_common->>'severe')::numeric;
  v_mild_f := (v_common->>'mildF')::numeric;
  v_mild_m := (v_common->>'mildM')::numeric;
  v_base := (v_common->>'base')::numeric;
  v_rate := (v_common->>'rate')::numeric;
  if v_base<0 or v_rate not between 0 and 100 then raise exception using errcode='22023', message='INVALID_RATE_INPUT'; end if;
  v_t := floor(v_severe*2+v_mild_f+v_mild_m*0.5+0.000000001);
  if v_t>9007199254740991 then raise exception using errcode='22023',message='INVALID_TOTAL_CREDIT'; end if;
  v_unit := floor(v_base*v_rate/100+0.000000001);
  if v_unit>9007199254740991 then raise exception using errcode='22023',message='INVALID_AMOUNT'; end if;
  if jsonb_typeof(p_payload->'companies') is distinct from 'array' or jsonb_array_length(p_payload->'companies')<>(
      select count(*) from public.monthly_client_document_company_defaults
      where start_month is null or start_month<=make_date(p_year,p_month,1)) then
    raise exception using errcode='22023', message='INVALID_COMPANIES';
  end if;
  for v_company in select value from jsonb_array_elements(p_payload->'companies') loop
    if p_require_ready and v_common ? 'perfDates' and ((v_company->>'name') ~ '[[:cntrl:]]' or replace(v_company->>'note',E'\n','') ~ '[[:cntrl:]]' or char_length(v_company->>'note')>220 or char_length(v_company->>'name')>40 or char_length(coalesce(v_common->>'place','')||coalesce(v_common->>'workDescription','')||coalesce(nullif(v_company->>'note',''),v_common->>'note','')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''))+jsonb_array_length(v_common->'extras')*25+(char_length(coalesce(v_common->>'place','')||coalesce(v_common->>'workDescription','')||coalesce(nullif(v_company->>'note',''),v_common->>'note','')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''))-char_length(replace(coalesce(v_common->>'place','')||coalesce(v_common->>'workDescription','')||coalesce(nullif(v_company->>'note',''),v_common->>'note','')||coalesce((select string_agg((e->>'name')||(e->>'description'),'') from jsonb_array_elements(v_common->'extras') e),''),E'\n','')))*45>220) then
      raise exception using errcode='22023',message='DOCUMENT_LAYOUT_LIMIT';
    end if;
    v_company_id := v_company->>'id';
    select company_key into v_expected_key from public.monthly_client_document_company_defaults
      where company_id=v_company_id and (start_month is null or start_month<=make_date(p_year,p_month,1));
    if v_expected_key is null or v_company_id=any(v_ids) or v_company->>'key'<>v_expected_key
      or (v_company->>'key' is null and v_company_id like 'parent-%') then
      raise exception using errcode='22023', message='COMPANY_ID_MISMATCH';
    end if;
    v_ids := array_append(v_ids,v_company_id);
    if jsonb_typeof(v_company->'enabled') is distinct from 'boolean' or trim(coalesce(v_company->>'name',''))='' then
      raise exception using errcode='22023', message='INVALID_COMPANY';
    end if;
    if jsonb_typeof(v_company->'share') is distinct from 'number' or jsonb_typeof(v_company->'cap') is distinct from 'number'
      or jsonb_typeof(v_company->'pay') is distinct from 'number' or jsonb_typeof(v_company->'seq') is distinct from 'number'
      or v_company->>'share' is null or v_company->>'cap' is null or v_company->>'pay' is null or v_company->>'seq' is null
      or jsonb_typeof(v_company->'note') is distinct from 'string'
      or (v_company->>'share') !~ '^[0-9]+(\.[0-9]+)?$' or (v_company->>'cap') !~ '^[0-9]+$'
      or (v_company->>'pay') !~ '^[0-9]+$' or (v_company->>'seq') !~ '^[0-9]+$' then
      raise exception using errcode='22023', message='INVALID_COMPANY_NUMBERS';
    end if;
    v_share := (v_company->>'share')::numeric;
    v_cap := (v_company->>'cap')::integer;
    v_pay := (v_company->>'pay')::integer;
    v_seq := (v_company->>'seq')::integer;
    if v_share not between 0 and 100 or v_cap<0 or v_pay not between 1 and 365 or v_seq not between 1 and 99 or v_seq=any(v_sequences) then
      raise exception using errcode='22023', message='INVALID_COMPANY_SETTINGS';
    end if;
    v_sequences := array_append(v_sequences,v_seq);
    v_calc := floor(v_t*v_share/100+0.000000001);
    if v_company->>'override' is null or v_company->>'override'='' then v_applied := least(v_calc,v_cap);
    elsif jsonb_typeof(v_company->'override')='number' and (v_company->>'override') ~ '^[0-9]+$' then v_applied := (v_company->>'override')::numeric;
    else raise exception using errcode='22023', message='INVALID_OVERRIDE'; end if;
    if v_applied>9007199254740991 then raise exception using errcode='22023',message='INVALID_OVERRIDE'; end if;
    if v_company->>'enabled'='true' and p_require_ready and (v_applied>v_calc or v_applied>v_cap) then
      raise exception using errcode='22023', message='CALCULATION_WARNING';
    end if;
    v_supply := v_unit*v_applied;
    v_vat := floor(v_supply*0.1+0.000000001);
    v_total := v_supply+v_vat;
    if greatest(v_supply,v_vat,v_total)>9007199254740991 then raise exception using errcode='22023',message='INVALID_AMOUNT'; end if;
    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'companyId',v_company_id,'yearMonth',p_year::text||'-'||lpad(p_month::text,2,'0'),
      'totalCredit',v_t,'calculatedHeadcount',v_calc,'appliedHeadcount',v_applied,'unitPrice',v_unit,
      'supplyAmount',v_supply,'vatAmount',v_vat,'totalAmount',v_total,'reduced',v_applied<v_calc
    ));
  end loop;
  return v_result;
end;
$$;
alter function private.monthly_client_documents_calculate(integer,integer,jsonb,boolean) volatile;

create or replace function public.monthly_client_documents_copy_previous(p_year integer,p_month integer)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare prior_year integer; prior_month integer; prior_payload jsonb; next_payload jsonb; current_row public.monthly_client_document_sets%rowtype;
  additions jsonb;
  company jsonb;
  used_sequences integer[];
  free_sequence integer;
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

create or replace function public.monthly_client_documents_save_company_defaults(p_company_defaults jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare item jsonb; v_company_id text; v_expected_key text; v_ids text[]:=array[]::text[]; v_sequences integer[]:=array[]::integer[]; v_sequence integer;
begin
  if not public.private_actor_can('monthly_client_documents.manage') then raise exception using errcode='42501',message='FORBIDDEN'; end if;
  if jsonb_typeof(p_company_defaults) is distinct from 'array' or jsonb_array_length(p_company_defaults)<>(select count(*) from public.monthly_client_document_company_defaults) then raise exception using errcode='22023',message='INVALID_COMPANY_DEFAULTS'; end if;
  for item in select value from jsonb_array_elements(p_company_defaults) loop
    v_company_id:=item->>'id';
    select company_key into v_expected_key from public.monthly_client_document_company_defaults d where d.company_id=v_company_id;
    if v_company_id is null or v_company_id=any(v_ids)
      or v_expected_key is null or item->>'key' is distinct from v_expected_key
      or jsonb_typeof(item->'share') is distinct from 'number' or jsonb_typeof(item->'cap') is distinct from 'number'
      or jsonb_typeof(item->'pay') is distinct from 'number' or jsonb_typeof(item->'seq') is distinct from 'number'
      or jsonb_typeof(item->'name') is distinct from 'string' or trim(coalesce(item->>'name',''))='' or (item->>'share') !~ '^[0-9]+(\.[0-9]+)?$'
      or (item->>'cap') !~ '^[0-9]+$' or (item->>'pay') !~ '^[0-9]+$' or (item->>'seq') !~ '^[0-9]+$'
      or (item->'override' is not null and jsonb_typeof(item->'override') not in ('null','number','string'))
      or (jsonb_typeof(item->'override')='string' and item->>'override'<>'')
      or (jsonb_typeof(item->'override')='number' and (item->>'override') !~ '^[0-9]+$') then
      raise exception using errcode='22023',message='INVALID_COMPANY_DEFAULTS';
    end if;
    v_sequence:=(item->>'seq')::integer;
    if v_sequence not between 1 and 99 or v_sequence=any(v_sequences) then raise exception using errcode='22023',message='INVALID_COMPANY_DEFAULTS'; end if;
    v_ids:=array_append(v_ids,v_company_id); v_sequences:=array_append(v_sequences,v_sequence);
    update public.monthly_client_document_company_defaults set legal_name=item->>'name',equity_share=(item->>'share')::numeric,
      contract_cap=(item->>'cap')::integer,applied_override=nullif(item->>'override','')::integer,
      payment_days=(item->>'pay')::integer,document_sequence=(item->>'seq')::integer,updated_by=auth.uid(),updated_at=now()
      where monthly_client_document_company_defaults.company_id=v_company_id;
    if not found then raise exception using errcode='22023',message='UNKNOWN_COMPANY'; end if;
  end loop;
  return public.monthly_client_documents_company_defaults();
end; $$;

alter table private.erp_parent_prospects add column document_company_id text unique
  references public.monthly_client_document_company_defaults(company_id);

create function private.erp_parent_documents_allowed() returns boolean
language sql stable set search_path='' as $$
  select coalesce(public.private_actor_can('monthly_client_documents.manage'), false)
    and not public.private_menu_denied('monthly_client_documents.manage')
$$;

-- 새 회사가 들어갈 수 있는 첫 달: 이번 달, 또는 확정·단계 진행·발송 기록이 있는 마지막 달의 다음 달.
create function private.monthly_client_document_open_month() returns date
language sql stable set search_path='' as $$
  select greatest(date_trunc('month', now() at time zone 'Asia/Seoul')::date, (
    select (max(make_date(s.year, s.month, 1)) + interval '1 month')::date
    from public.monthly_client_document_sets s
    where s.status = 'confirmed' or s.stage in ('performed','result','closed')
      or exists(select 1 from public.monthly_client_document_dispatches where set_id = s.id)
      or exists(select 1 from private.monthly_dispatch_receipts where set_id = s.id)
      or exists(select 1 from private.monthly_report_parts where set_id = s.id)))
$$;

create or replace function private.erp_parent_row(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id', p.id, 'name', coalesce(party.name, p.name), 'party_id', p.party_id,
    'status', p.status, 'status_note', p.status_note, 'counterpart', p.counterpart,
    'next_action', p.next_action, 'next_action_on', p.next_action_on, 'memo', p.memo,
    'revision', p.revision,
    'document_company_id', p.document_company_id,
    'document_start_month', (select to_char(d.start_month, 'YYYY-MM')
      from public.monthly_client_document_company_defaults d where d.company_id = p.document_company_id),
    'contact_count', a.contact_count, 'last_contact_at', a.last_contact_at,
    'last_salesperson', latest.salesperson,
    'stages', coalesce((select jsonb_object_agg(s.stage,
        jsonb_build_object('state', s.state, 'on', s.stage_on, 'note', s.note))
      from private.erp_parent_stages s where s.prospect_id = p.id), '{}'::jsonb))
  from private.erp_parent_prospects p
  left join public.erp_sales_parties party on party.id = p.party_id
  cross join lateral (
    select count(*) as contact_count, max(occurred_at) as last_contact_at
    from private.erp_parent_activities where prospect_id = p.id
  ) a
  left join lateral (
    select salesperson from private.erp_parent_activities where prospect_id = p.id
    order by occurred_at desc, recorded_at desc, id desc limit 1
  ) latest on true
  where p.id = p_id and p.organization_key = 'taejang'
$$;

create or replace function public.erp_sales_parent_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'today', (now() at time zone 'Asia/Seoul')::date,
    'can_write', public.erp_sales_can('write'),
    'documents', case when private.erp_parent_documents_allowed() then (select jsonb_build_object(
        'next_sequence', max(document_sequence) + 1, 'share_total', sum(equity_share),
        'start_month', to_char(private.monthly_client_document_open_month(), 'YYYY-MM'))
      from public.monthly_client_document_company_defaults) end,
    'items', coalesce((select jsonb_agg(private.erp_parent_row(p.id) order by p.name, p.id)
      from private.erp_parent_prospects p where p.organization_key = 'taejang'), '[]'::jsonb),
    'parties', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name, c.id)
      from public.erp_sales_parties c
      where c.organization_key = 'taejang' and c.kind = 'company' and c.active), '[]'::jsonb),
    'salespeople', coalesce((select jsonb_agg(names.name order by names.name) from (
        select salesperson as name from private.erp_parent_activities
        union select name from public.erp_sales_agents where organization_key = 'taejang' and active
      ) names), '[]'::jsonb));
end $$;

-- 등재된 뒤에는 완료 근거와 거래처 연결이 월간 서류와 어긋나지 않게 한다.
create function private.erp_parent_registered_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_table_name = 'erp_parent_stages' then
    if not exists(select 1 from private.erp_parent_prospects
      where id = new.prospect_id and document_company_id is not null) then return new; end if;
  elsif tg_table_name = 'erp_sales_parties' then
    if not exists(select 1 from private.erp_parent_prospects
      where document_company_id = old.document_company_id) then return new; end if;
  end if;
  raise exception 'ERP_PARENT_REGISTERED_LOCKED';
end $$;
create trigger erp_parent_registered_stage before insert or update on private.erp_parent_stages
  for each row when (new.stage in ('contract','payment','register') and new.state <> 'confirmed')
  execute function private.erp_parent_registered_guard();
create trigger erp_parent_registered_party before update on private.erp_parent_prospects
  for each row when (old.document_company_id is not null
    and (old.party_id, old.document_company_id) is distinct from (new.party_id, new.document_company_id))
  execute function private.erp_parent_registered_guard();
create trigger erp_parent_registered_document_link before update on public.erp_sales_parties
  for each row when (old.document_company_id is not null
    and old.document_company_id is distinct from new.document_company_id)
  execute function private.erp_parent_registered_guard();

create function public.erp_sales_parent_register_client(p_id uuid, p_revision integer, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_prospects;
  v_party public.erp_sales_parties;
  v_company public.monthly_client_document_company_defaults;
  v_before jsonb;
  v_after jsonb;
  v_id text := 'parent-' || p_id::text;
  v_key text;
  v_name text;
  v_share numeric;
  v_cap integer;
  v_pay integer;
  v_seq integer;
  v_start date;
begin
  perform private.erp_sales_guard('write');
  if not private.erp_parent_documents_allowed() then
    raise exception using errcode = '42501', message = 'ERP_DOCUMENT_LINK_FORBIDDEN';
  end if;
  if p_id is null or p_revision is null or jsonb_typeof(p_data) is distinct from 'object'
     or octet_length(p_data::text) > 4000 then raise exception 'ERP_INVALID_INPUT'; end if;
  v_key := btrim(coalesce(p_data->>'key', ''));
  v_name := btrim(coalesce(p_data->>'name', ''));
  -- 약칭은 파일 이름에, 법인명은 한 줄 40자 양식에 들어간다.
  if length(v_key) not between 1 and 20 or v_key ~ '[[:cntrl:]\\/:*?"<>|]'
     or length(v_name) > 40 or v_name ~ '[[:cntrl:]]'
     or coalesce(p_data->>'share', '') !~ '^[0-9]{1,3}([.][0-9]{1,3})?$'
     or coalesce(p_data->>'cap', '') !~ '^[0-9]{1,4}$'
     or coalesce(p_data->>'pay', '') !~ '^[0-9]{1,3}$'
     or coalesce(p_data->>'seq', '') !~ '^[0-9]{0,2}$'
     or coalesce(p_data->>'start', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  then raise exception 'ERP_PARENT_REGISTER_INVALID'; end if;
  v_share := (p_data->>'share')::numeric;
  v_cap := (p_data->>'cap')::integer;
  v_pay := (p_data->>'pay')::integer;
  v_seq := nullif(p_data->>'seq', '')::integer;
  v_start := to_date(p_data->>'start', 'YYYY-MM');
  if v_share <= 0 or v_share > 100 or v_cap < 1 or v_pay not between 1 and 365 or v_seq < 1
  then raise exception 'ERP_PARENT_REGISTER_INVALID'; end if;

  select * into v_old from private.erp_parent_prospects
    where id = p_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_party from public.erp_sales_parties where id = v_old.party_id for update;
  if v_name = '' then v_name := btrim(coalesce(v_party.name, '')); end if;
  if length(v_name) > 40 then raise exception 'ERP_PARENT_REGISTER_INVALID'; end if;

  -- 응답을 잃은 같은 요청의 재전송은 이미 등재된 결과를 돌려준다.
  if v_old.document_company_id is not null then
    select * into v_company from public.monthly_client_document_company_defaults
      where company_id = v_old.document_company_id;
    if (v_company.company_key, v_company.legal_name, v_company.equity_share, v_company.contract_cap,
        v_company.payment_days, v_company.document_sequence, v_company.start_month)
       is distinct from (v_key, v_name, v_share, v_cap, v_pay, coalesce(v_seq, v_company.document_sequence), v_start)
    then raise exception 'ERP_PARENT_ALREADY_REGISTERED'; end if;
    return private.erp_parent_row(p_id);
  end if;
  if v_old.revision <> p_revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  if v_old.status <> 'active' or (select count(*) from private.erp_parent_stages
      where prospect_id = p_id and stage in ('contract','payment','register') and state = 'confirmed') <> 3
  then raise exception 'ERP_PARENT_NOT_COMPLETE'; end if;
  if v_party.id is null then raise exception 'ERP_PARENT_PARTY_REQUIRED'; end if;
  if v_party.document_company_id is not null then raise exception 'ERP_PARENT_PARTY_LINKED'; end if;

  -- 같은 시각의 월 저장·확정과 다른 등재를 순서대로 처리한다.
  lock table public.monthly_client_document_company_defaults in access exclusive mode;
  if exists(select 1 from public.monthly_client_document_company_defaults
    where lower(regexp_replace(company_key, '[[:space:]]', '', 'g')) = lower(regexp_replace(v_key, '[[:space:]]', '', 'g'))
      or lower(regexp_replace(legal_name, '[[:space:]]', '', 'g')) = lower(regexp_replace(v_name, '[[:space:]]', '', 'g')))
  then raise exception 'ERP_PARENT_CLIENT_DUPLICATE'; end if;
  if v_seq is null then
    select max(document_sequence) + 1 into v_seq from public.monthly_client_document_company_defaults;
  end if;
  if v_seq > 99 or exists(select 1 from public.monthly_client_document_company_defaults where document_sequence = v_seq)
  then raise exception 'ERP_PARENT_SEQUENCE_TAKEN'; end if;
  if (select sum(equity_share) from public.monthly_client_document_company_defaults) + v_share > 100
  then raise exception 'ERP_PARENT_SHARE_EXCEEDED'; end if;
  if v_start < date_trunc('month', now() at time zone 'Asia/Seoul')::date then raise exception 'ERP_PARENT_START_PAST'; end if;
  if v_start < private.monthly_client_document_open_month() then raise exception 'ERP_PARENT_MONTH_LOCKED'; end if;

  -- 등재 전 두 연결은 모두 비어 있다. ERP 이력에는 연결 식별자만 남긴다.
  v_before := jsonb_build_object('document_company_id', null);
  v_after := jsonb_build_object('document_company_id', v_id);
  insert into public.monthly_client_document_company_defaults(company_id, company_key, legal_name, equity_share,
    contract_cap, payment_days, document_sequence, start_month, updated_by)
  values (v_id, v_key, v_name, v_share, v_cap, v_pay, v_seq, v_start, auth.uid());
  update public.erp_sales_parties set document_company_id = v_id, revision = revision + 1,
    updated_by = auth.uid(), updated_at = now() where id = v_party.id;
  update private.erp_parent_prospects set document_company_id = v_id, revision = revision + 1,
    updated_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.erp_sales_history('party', v_party.id, 'update', v_before, v_after);
  perform private.erp_sales_history('parent_prospect', p_id, 'register_client', v_before, v_after);
  return private.erp_parent_row(p_id);
end $$;

revoke all on function private.erp_parent_documents_allowed(), private.monthly_client_document_open_month(),
  private.erp_parent_registered_guard() from public, anon, authenticated;
revoke all on function public.erp_sales_parent_register_client(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.erp_sales_parent_register_client(uuid, integer, jsonb) to authenticated;

commit;
