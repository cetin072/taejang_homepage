-- 모회사 유치 발굴 명단. 아직 접촉하지 않은 기업을 후보 원장과 섞지 않고 따로 둔다.
-- 명단 자료는 저장소에 넣지 않는다. 운영총괄이 화면에서 올린다.
begin;

-- 법인 표기와 띄어쓰기만 다른 이름을 같게 본다.
create function private.erp_parent_name_key(p_name text) returns text
language sql immutable set search_path='' as $$
  select coalesce(nullif(regexp_replace(lower(coalesce(p_name,'')),
    '주식회사|유한책임회사|유한회사|㈜|재단법인|사단법인|의료법인|학교법인|\([^)]*\)|[[:space:].·,-]', '', 'g'), ''), btrim(lower(coalesce(p_name,''))))
$$;

create table private.erp_parent_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  name_key text generated always as (private.erp_parent_name_key(name)) stored,
  region text not null check (length(region) between 1 and 20),
  city text not null default '' check (length(city) <= 40),
  industry text not null default '' check (length(industry) <= 60),
  industry_detail text not null default '' check (length(industry_detail) <= 200),
  address text not null default '' check (length(address) <= 300),
  employee_count integer check (employee_count >= 0),
  -- full은 상시근로자, pension은 국민연금 가입자다. 60세 이상이 빠져 서로 다르다.
  employee_basis text not null default 'full' check (employee_basis in ('full','pension')),
  -- 0명과 미상(null)은 뜻이 다르다.
  duty_count integer check (duty_count >= 0),
  disabled_count integer check (disabled_count >= 0),
  repeat_years integer check (repeat_years in (3,10)),
  levy_paid bigint check (levy_paid >= 0),
  source text not null default '' check (length(source) <= 300),
  prospect_id uuid references private.erp_parent_prospects(id),
  disposition text check (disposition in ('fulfilled','excluded')),
  disposition_note text not null default '' check (length(disposition_note) <= 300),
  recheck_on date check (isfinite(recheck_on)),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (recheck_on is null or disposition = 'fulfilled'),
  unique (name_key, region, city)
);
create index erp_parent_leads_prospect on private.erp_parent_leads (prospect_id) where prospect_id is not null;
alter table private.erp_parent_leads enable row level security;
revoke all on private.erp_parent_leads from public, anon, authenticated;

-- 중요도: 부담금을 낸 기록이나 고용 부족이 확인된 곳이 먼저, 그다음 지역이다. 같은 순위에서는 부담금 규모로 줄 세운다.
create function private.erp_parent_lead_grade(p_levy bigint, p_shortage integer, p_region text) returns integer
language sql immutable set search_path='' as $$
  select case when not (coalesce(p_levy,0) > 0 or coalesce(p_shortage,0) > 0) then 4
    when p_region = '경남' then 1 when p_region in ('부산','울산') then 2 else 3 end
$$;
-- 부담금 규모: 실제 납부액과 부족 인원으로 셈한 최소액 중 큰 값. 최소액은 2026년 부담기초액 월 1,295,000원 기준이다.
create function private.erp_parent_lead_scale(p_levy bigint, p_shortage integer) returns bigint
language sql immutable set search_path='' as $$
  select greatest(coalesce(p_levy,0), greatest(coalesce(p_shortage,0),0)::bigint * 1295000 * 12)
$$;

-- 명단 한 줄과 이미 있는 후보. 직접 연결이 먼저이고, 없으면 이름이 같은 후보를 찾는다.
create function private.erp_parent_lead_rows() returns table (
  lead private.erp_parent_leads, shortage integer, grade integer, scale bigint,
  linked_id uuid, linked_name text, linked_status text, linked_job text
) language sql stable set search_path='' as $$
  with p as materialized (
    select distinct on (private.erp_parent_name_key(coalesce(c.name, x.name))) x.id, private.erp_parent_name_key(coalesce(c.name, x.name)) as key
    from private.erp_parent_prospects x left join public.erp_sales_parties c on c.id = x.party_id
    where x.organization_key = 'taejang' order by private.erp_parent_name_key(coalesce(c.name, x.name)), x.created_at, x.id
  )
  select l, s.shortage, private.erp_parent_lead_grade(l.levy_paid, s.shortage, l.region),
    private.erp_parent_lead_scale(l.levy_paid, s.shortage), q.id, coalesce(qc.name, q.name), q.status, q.employment_status
  from private.erp_parent_leads l
  cross join lateral (select case when l.disabled_count is not null and l.duty_count is not null
    then greatest(l.duty_count - l.disabled_count, 0) end as shortage) s
  left join p on p.key = l.name_key
  left join private.erp_parent_prospects q on q.id = coalesce(l.prospect_id, p.id)
  left join public.erp_sales_parties qc on qc.id = q.party_id
$$;

create function private.erp_parent_lead_json(p_lead private.erp_parent_leads, p_shortage integer, p_grade integer, p_scale bigint,
  p_linked uuid, p_linked_name text, p_linked_status text, p_linked_job text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id', p_lead.id, 'name', p_lead.name, 'region', p_lead.region, 'city', p_lead.city,
    'industry', p_lead.industry, 'industry_detail', p_lead.industry_detail, 'address', p_lead.address,
    'employee_count', p_lead.employee_count, 'employee_basis', p_lead.employee_basis,
    'duty_count', p_lead.duty_count, 'disabled_count', p_lead.disabled_count, 'shortage', p_shortage,
    'rate', case when p_lead.employee_count > 0 and p_lead.disabled_count is not null
      then round(p_lead.disabled_count * 100.0 / p_lead.employee_count, 2) end,
    'repeat_years', p_lead.repeat_years, 'levy_paid', p_lead.levy_paid, 'source', p_lead.source,
    'grade', p_grade, 'scale', p_scale,
    'disposition', p_lead.disposition, 'disposition_note', p_lead.disposition_note, 'recheck_on', p_lead.recheck_on,
    'linked', case when p_linked is not null then jsonb_build_object('id', p_linked, 'name', p_linked_name,
      'status', p_linked_status, 'employment_status', p_linked_job) end)
$$;

-- 한 줄의 현재 자리. 재확인일이 되면 다시 볼 곳으로 돌아온다.
create function private.erp_parent_lead_place(p_lead private.erp_parent_leads, p_linked uuid) returns text
language sql stable set search_path='' as $$
  select case when p_linked is not null then 'linked'
    when p_lead.disposition = 'excluded' then 'excluded'
    when p_lead.disposition = 'fulfilled' and (p_lead.recheck_on is null or p_lead.recheck_on > (now() at time zone 'Asia/Seoul')::date) then 'fulfilled'
    else 'open' end
$$;

create function public.erp_sales_parent_leads(p_filter jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_place text;
  v_region text;
  v_search text;
  v_page integer;
  v_size constant integer := 50;
  v_result jsonb;
begin
  perform private.erp_parent_guard('read');
  if jsonb_typeof(f) <> 'object' or octet_length(f::text) > 4000 then raise exception 'ERP_INVALID_INPUT'; end if;
  v_place := coalesce(nullif(f->>'place',''), 'open');
  v_region := coalesce(f->>'region', '');
  v_search := private.erp_parent_name_key(f->>'search');
  if v_place not in ('open','linked','fulfilled','excluded','all') or coalesce(f->>'page','1') !~ '^[0-9]{1,4}$'
     or coalesce(f->>'grade','') !~ '^[1-4]?$' or coalesce(f->>'size','') not in ('','80','100','300','500','1000')
     or coalesce(f->>'job','') not in ('','zero','short','unknown') or coalesce(f->>'repeat','') not in ('','3','10')
     or coalesce(f->>'levy','') not in ('','any','50','100') or coalesce(f->>'sort','') not in ('','priority','levy','size','name')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_page := greatest(coalesce(f->>'page','1')::integer, 1);

  with every_row as materialized (
    select r.*, private.erp_parent_lead_place(r.lead, r.linked_id) as place from private.erp_parent_lead_rows() r
  ), base as materialized (
    select * from every_row e where
      (v_region = '' or (v_region = 'near' and (e.lead).region in ('경남','부산','울산'))
        or (v_region = 'far' and (e.lead).region not in ('경남','부산','울산')) or (e.lead).region = v_region)
      and (coalesce(f->>'city','') = '' or (e.lead).city = f->>'city')
      and (coalesce(f->>'industry','') = '' or (e.lead).industry = f->>'industry')
      and (coalesce(f->>'size','') = '' or case f->>'size'
        when '80' then (e.lead).employee_count < 100
        when '100' then (e.lead).employee_count between 100 and 299
        when '300' then (e.lead).employee_count between 300 and 499
        when '500' then (e.lead).employee_count between 500 and 999
        else (e.lead).employee_count >= 1000 end)
      and (coalesce(f->>'job','') = '' or case f->>'job'
        when 'zero' then (e.lead).disabled_count = 0
        when 'short' then e.shortage > 0
        else (e.lead).disabled_count is null end)
      and (coalesce(f->>'repeat','') = '' or (e.lead).repeat_years >= (f->>'repeat')::integer)
      and (coalesce(f->>'levy','') = '' or case f->>'levy' when 'any' then e.scale > 0
        when '50' then e.scale >= 50000000 else e.scale >= 100000000 end)
      and (btrim(coalesce(f->>'search','')) = '' or strpos((e.lead).name_key, v_search) > 0)
  ), placed as materialized (
    select * from base b where v_place = 'all' or b.place = v_place
  ), picked as materialized (
    select * from placed x where coalesce(f->>'grade','') = '' or x.grade = (f->>'grade')::integer
  ), ordered as (
    select x.*, row_number() over (order by
      case when coalesce(nullif(f->>'sort',''),'priority') = 'priority' then x.grade end,
      case when coalesce(nullif(f->>'sort',''),'priority') = 'priority' then
        case (x.lead).region when '경남' then 1 when '부산' then 2 when '울산' then 2 else 3 end end,
      case when coalesce(f->>'sort','') = 'name' then (x.lead).name end,
      case when coalesce(f->>'sort','') <> 'size' then x.scale end desc,
      (x.lead).employee_count desc nulls last, (x.lead).name, (x.lead).id) as place_no
    from picked x
  )
  select jsonb_build_object(
    'can_write', private.erp_parent_can('write'), 'can_import', coalesce(public.erp_sales_can('write'), false),
    'today', (now() at time zone 'Asia/Seoul')::date,
    'stored', (select count(*) from every_row), 'total', (select count(*) from picked), 'page', v_page, 'page_size', v_size,
    'places', (select jsonb_build_object('open', count(*) filter (where place='open'), 'linked', count(*) filter (where place='linked'),
      'fulfilled', count(*) filter (where place='fulfilled'), 'excluded', count(*) filter (where place='excluded'), 'all', count(*)) from base),
    'grades', (select jsonb_build_object('1', count(*) filter (where grade=1), '2', count(*) filter (where grade=2),
      '3', count(*) filter (where grade=3), '4', count(*) filter (where grade=4)) from placed),
    'cities', coalesce((select jsonb_agg(c.city order by c.city) from (select distinct (e.lead).city as city from every_row e
      where (e.lead).city <> '' and (e.lead).region = v_region) c), '[]'::jsonb),
    'industries', coalesce((select jsonb_agg(c.industry order by c.industry) from (select distinct (e.lead).industry as industry from every_row e
      where (e.lead).industry <> '') c), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(private.erp_parent_lead_json(o.lead, o.shortage, o.grade, o.scale, o.linked_id, o.linked_name,
        o.linked_status, o.linked_job) || jsonb_build_object('place', o.place) order by o.place_no)
      from ordered o where o.place_no > (v_page - 1) * v_size and o.place_no <= v_page * v_size), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- 등록하기 전에 이름이 비슷한 후보를 보여 준다.
create function private.erp_parent_lead_similar(p_key text) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'employee_count', s.employee_count) order by s.name, s.id), '[]'::jsonb)
  from (select p.id, coalesce(c.name, p.name) as name, p.status, p.employee_count, private.erp_parent_name_key(coalesce(c.name, p.name)) as key
    from private.erp_parent_prospects p left join public.erp_sales_parties c on c.id = p.party_id
    where p.organization_key = 'taejang') s
  where length(s.key) >= 2 and length(p_key) >= 2 and (strpos(s.key, p_key) > 0 or strpos(p_key, s.key) > 0)
$$;

create function public.erp_sales_parent_lead_check(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_key text;
begin
  perform private.erp_parent_guard('read');
  select name_key into v_key from private.erp_parent_leads where id = p_id;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  return private.erp_parent_lead_similar(v_key);
end $$;

-- p_link이 있으면 기존 후보에 연결하고, 없으면 새 후보를 만든다. 비슷한 후보가 있으면 p_new가 참일 때만 새로 만든다.
create function public.erp_sales_parent_lead_register(p_id uuid, p_prospect_id uuid, p_link uuid, p_new boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_lead private.erp_parent_leads;
  v_target uuid;
begin
  perform private.erp_parent_guard('write');
  select * into v_lead from private.erp_parent_leads where id = p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  -- 응답을 놓친 같은 요청은 다시 만들지 않는다.
  if v_lead.prospect_id is not null then
    if v_lead.prospect_id is distinct from coalesce(p_link, p_prospect_id) then raise exception 'ERP_PARENT_LEAD_LINKED'; end if;
    return private.erp_parent_row(v_lead.prospect_id);
  end if;
  if v_lead.disposition = 'excluded' then raise exception 'ERP_PARENT_LEAD_EXCLUDED'; end if;
  if p_link is not null then
    select id into v_target from private.erp_parent_prospects where id = p_link and organization_key = 'taejang';
    if not found then raise exception 'ERP_NOT_FOUND'; end if;
  else
    if p_prospect_id is null then raise exception 'ERP_INVALID_INPUT'; end if;
    -- 두 사람이 비슷한 회사를 동시에 등록하지 못하게 한 줄로 세운다.
    perform pg_advisory_xact_lock(hashtextextended('erp_parent_lead_register', 0));
    if p_new is not true and private.erp_parent_lead_similar(v_lead.name_key) <> '[]'::jsonb then
      raise exception 'ERP_PARENT_LEAD_SIMILAR';
    end if;
    -- 고용 상태는 미확인으로 둔다. 명단은 지난 기준일 자료라 지금과 다를 수 있다.
    perform public.erp_sales_parent_save(p_prospect_id, 0, jsonb_build_object('name', v_lead.name,
      'employee_count', v_lead.employee_count, 'info_source', left('발굴 명단 · ' || v_lead.source, 1000),
      'memo', case when v_lead.address <> '' then '주소: ' || v_lead.address else '' end));
    v_target := p_prospect_id;
  end if;
  update private.erp_parent_leads set prospect_id = v_target, disposition = null, disposition_note = '', recheck_on = null,
    updated_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.erp_sales_history('parent_lead', p_id, case when p_link is null then 'register' else 'link' end, null,
    jsonb_build_object('prospect_id', v_target, 'name', v_lead.name));
  return private.erp_parent_row(v_target);
end $$;

-- 고용 충족이나 제외로 정리한다. p_kind가 null이면 다시 볼 곳으로 돌린다.
create function public.erp_sales_parent_lead_settle(p_id uuid, p_kind text, p_note text, p_recheck date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_leads;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform private.erp_parent_guard('write');
  if (p_kind is not null and p_kind not in ('fulfilled','excluded')) or length(v_note) > 300
     or (p_recheck is not null and (p_kind is distinct from 'fulfilled' or not isfinite(p_recheck)
       or p_recheck <= (now() at time zone 'Asia/Seoul')::date))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if p_kind = 'excluded' and v_note = '' then raise exception 'ERP_PARENT_REASON_REQUIRED'; end if;
  select * into v_old from private.erp_parent_leads where id = p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if v_old.prospect_id is not null then raise exception 'ERP_PARENT_LEAD_LINKED'; end if;
  update private.erp_parent_leads set disposition = p_kind, disposition_note = case when p_kind is null then '' else v_note end,
    recheck_on = p_recheck, updated_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.erp_sales_history('parent_lead', p_id, coalesce(p_kind, 'reopen'),
    jsonb_build_object('disposition', v_old.disposition, 'note', v_old.disposition_note, 'recheck_on', v_old.recheck_on),
    jsonb_build_object('disposition', p_kind, 'note', v_note, 'recheck_on', p_recheck));
  return jsonb_build_object('id', p_id, 'disposition', p_kind);
end $$;

-- 명단 올리기. 같은 이름·지역·시군구는 갱신하고, 빈 값은 저장된 값을 지우지 않는다. 연결과 정리 결과는 그대로 둔다.
create function public.erp_sales_parent_lead_import(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_added integer;
  v_updated integer;
  v_total integer;
begin
  perform private.erp_sales_guard('write');
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'ERP_INVALID_INPUT'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total not between 1 and 500 or octet_length(p_rows::text) > 1000000 then raise exception 'ERP_INVALID_INPUT'; end if;
  begin
    with given as (
      select x.*
      from jsonb_to_recordset(p_rows) as x(name text, region text, city text, industry text, industry_detail text, address text,
        employee_count integer, employee_basis text, duty_count integer, disabled_count integer, repeat_years integer,
        levy_paid bigint, source text, prospect_name text, excluded_reason text)
    ), saved as (
      insert into private.erp_parent_leads as l (name, region, city, industry, industry_detail, address, employee_count, employee_basis,
        duty_count, disabled_count, repeat_years, levy_paid, source, prospect_id, disposition, disposition_note, updated_by)
      select btrim(g.name), btrim(g.region), btrim(coalesce(g.city,'')), coalesce(btrim(g.industry),''), coalesce(btrim(g.industry_detail),''), coalesce(btrim(g.address),''),
        g.employee_count, coalesce(nullif(g.employee_basis,''),'full'), g.duty_count, g.disabled_count, g.repeat_years, g.levy_paid,
        coalesce(btrim(g.source),''),
        (select p.id from private.erp_parent_prospects p where p.organization_key = 'taejang'
          and btrim(coalesce(g.prospect_name,'')) <> '' and p.name = btrim(g.prospect_name) order by p.created_at, p.id limit 1),
        case when btrim(coalesce(g.excluded_reason,'')) <> '' then 'excluded' end, btrim(coalesce(g.excluded_reason,'')), auth.uid()
      from given g
      on conflict (name_key, region, city) do update set
        name = excluded.name,
        industry = coalesce(nullif(excluded.industry,''), l.industry),
        industry_detail = coalesce(nullif(excluded.industry_detail,''), l.industry_detail),
        address = coalesce(nullif(excluded.address,''), l.address),
        employee_count = coalesce(excluded.employee_count, l.employee_count),
        employee_basis = case when excluded.employee_count is null then l.employee_basis else excluded.employee_basis end,
        duty_count = coalesce(excluded.duty_count, l.duty_count),
        disabled_count = coalesce(excluded.disabled_count, l.disabled_count),
        repeat_years = coalesce(excluded.repeat_years, l.repeat_years),
        levy_paid = coalesce(excluded.levy_paid, l.levy_paid),
        source = coalesce(nullif(excluded.source,''), l.source),
        prospect_id = coalesce(l.prospect_id, excluded.prospect_id),
        updated_by = excluded.updated_by, updated_at = now()
      returning (xmax = 0) as added
    )
    select count(*) filter (where added), count(*) filter (where not added) into v_added, v_updated from saved;
  exception
    when data_exception or check_violation or not_null_violation then raise exception 'ERP_INVALID_INPUT';
    when cardinality_violation then raise exception 'ERP_PARENT_LEAD_REPEATED';
  end;
  perform private.erp_sales_history('parent_lead', gen_random_uuid(), 'import', null,
    jsonb_build_object('added', v_added, 'updated', v_updated));
  return jsonb_build_object('added', v_added, 'updated', v_updated);
end $$;

-- 후보 목록에 붙이는 중요도. 후보 한 곳에 명단이 여러 줄이면 가장 앞선 줄을 쓴다.
create function private.erp_parent_lead_marks() returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(m.linked_id, m.mark), '{}'::jsonb) from (
    select distinct on (r.linked_id) r.linked_id, private.erp_parent_lead_json(r.lead, r.shortage, r.grade, r.scale, null, null, null, null) as mark
    from private.erp_parent_lead_rows() r where r.linked_id is not null
    order by r.linked_id, r.grade, r.scale desc, (r.lead).id) m
$$;

revoke all on function private.erp_parent_name_key(text), private.erp_parent_lead_grade(bigint, integer, text),
  private.erp_parent_lead_scale(bigint, integer), private.erp_parent_lead_rows(),
  private.erp_parent_lead_json(private.erp_parent_leads, integer, integer, bigint, uuid, text, text, text),
  private.erp_parent_lead_place(private.erp_parent_leads, uuid), private.erp_parent_lead_similar(text), private.erp_parent_lead_marks()
  from public, anon, authenticated;
revoke all on function public.erp_sales_parent_leads(jsonb), public.erp_sales_parent_lead_check(uuid),
  public.erp_sales_parent_lead_register(uuid, uuid, uuid, boolean), public.erp_sales_parent_lead_settle(uuid, text, text, date),
  public.erp_sales_parent_lead_import(jsonb) from public, anon, authenticated;
grant execute on function public.erp_sales_parent_leads(jsonb), public.erp_sales_parent_lead_check(uuid),
  public.erp_sales_parent_lead_register(uuid, uuid, uuid, boolean), public.erp_sales_parent_lead_settle(uuid, text, text, date),
  public.erp_sales_parent_lead_import(jsonb) to authenticated;

-- 목록 응답에 중요도만 더한다. 예상한 문장이 한 번이 아니면 전체를 되돌린다.
do $$
declare
  v_source text;
  v_from constant text := $q$'quick', true,$q$;
begin
  select prosrc into strict v_source from pg_catalog.pg_proc where oid = 'public.erp_sales_parent_list()'::regprocedure;
  if length(v_source) - length(replace(v_source, v_from, '')) <> length(v_from) then raise exception 'ERP_PARENT_LEADS_PATCH'; end if;
  execute replace(pg_catalog.pg_get_functiondef('public.erp_sales_parent_list()'::regprocedure), v_from,
    v_from || $q$ 'leads', private.erp_parent_lead_marks(),$q$);
end $$;

notify pgrst, 'reload schema';

commit;
