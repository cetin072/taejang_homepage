-- 모회사 유치 발굴 명단. 아직 접촉하지 않은 기업을 후보 원장과 섞지 않고 따로 둔다.
-- 명단 자료는 저장소에 넣지 않는다. 운영총괄이 화면에서 올린다.
begin;
set local lock_timeout = '5s';

-- 법인 표기와 띄어쓰기만 다른 이름을 같게 본다. 공장·지점과 하이픈은 다른 곳일 수 있어 남긴다. 화면의 nameKey와 규칙이 같아야 한다.
create function private.erp_parent_name_key(p_name text) returns text
language sql immutable set search_path='' as $$
  select coalesce(nullif(regexp_replace(lower(coalesce(p_name,'')),
    '주식회사|유한책임회사|유한회사|㈜|재단법인|사단법인|의료법인|학교법인|[(（](주|유|재|사|의|학|합)[)）]|[[:space:].·,]', '', 'g'), ''), btrim(lower(coalesce(p_name,''))))
$$;

-- 비슷한 후보를 찾을 때만 괄호와 공장·지점 이름을 뗀다.
create function private.erp_parent_name_core(p_key text) returns text
language sql immutable set search_path='' as $$
  select coalesce(nullif(regexp_replace(regexp_replace(p_key, '\([^)]*\)', '', 'g'),
    '(경남|부산|울산|창원|마산|진해|김해|양산|진주|사천|거제|통영|밀양|함안)?제?[0-9]*(공장|지점|지사|사업장|본사|본점)$', ''), ''), p_key)
$$;

create table private.erp_parent_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  name_key text generated always as (private.erp_parent_name_key(name)) stored,
  region text not null check (region in ('경남','부산','울산','서울','대구','인천','광주','대전','세종','경기','강원','충북','충남','전북','전남','경북','제주','전남광주')),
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
  -- 공공기관·학교·병원처럼 출자가 어려운 곳.
  public_body boolean not null default false,
  source text not null default '' check (length(source) <= 300),
  prospect_id uuid references private.erp_parent_prospects(id),
  -- 사람이 연결을 푼 곳은 이름이 같아도 다시 잇지 않는다.
  link_off boolean not null default false,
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

-- 명단 한 줄의 현재 자리와 순위. 고용을 채웠거나 이미 모회사인 곳은 순위를 0으로 두어 줄 세우지 않는다.
-- 보기만 하는 사람에게는 납부 기록을 빼고, 순위도 공개 자료만으로 셈한다. 출처와 인원 기준은 납부 업체를 가려낼 단서라 모든 줄에서 똑같이 뺀다.
-- 시군구·업종·주소가 빈 줄도 내부 자료에서만 온 곳이라는 단서가 되므로 보이지 않는다.
-- 부담금은 상시근로자 100명부터라 그보다 작은 곳의 부족 인원은 근거로 쓰지 않는다.
create function private.erp_parent_lead_rows() returns table (
  lead private.erp_parent_leads, shortage integer, estimate bigint, scale bigint, place text, grade integer, linked jsonb
) language sql stable set search_path='' as $$
  -- 권한은 줄마다가 아니라 한 번만 확인한다.
  with v as materialized (select private.erp_parent_can('write') as levy),
  base as materialized (
    select case when v.levy then raw
      else jsonb_populate_record(raw, '{"levy_paid":null,"source":"","employee_basis":null}'::jsonb) end as t
    from private.erp_parent_leads raw cross join v
    where v.levy or (raw.city <> '' and raw.industry <> '' and raw.address <> '')
  )
  select b.t, s.shortage, private.erp_parent_lead_scale(0, w.owed), private.erp_parent_lead_scale(l.levy_paid, w.owed), a.place,
    case when a.place = 'fulfilled' or k.existing then 0 else private.erp_parent_lead_grade(l.levy_paid, w.owed, l.region) end,
    case when q.id is not null then jsonb_build_object('id', q.id, 'name', coalesce(c.name, q.name), 'status', q.status,
      'employment_status', q.employment_status, 'existing', k.existing) end
  from base b cross join lateral (select (b.t).*) l
  cross join lateral (select case when l.disabled_count is not null and l.duty_count is not null
    then greatest(l.duty_count - l.disabled_count, 0) end as shortage) s
  cross join lateral (select case when l.employee_count < 100 then 0 else s.shortage end as owed) w
  left join private.erp_parent_prospects q on q.id = l.prospect_id
  left join public.erp_sales_parties c on c.id = q.party_id
  cross join lateral (select q.id is not null and (btrim(q.status_note) like '기존 모회사%'
    or coalesce(q.document_company_id <> 'parent-' || q.id, false)) as existing) k
  -- 재확인일이 되면 다시 볼 곳으로 돌아온다.
  cross join lateral (select case when q.employment_status = 'fulfilled' and not k.existing then 'fulfilled'
    when q.id is not null then 'linked' when l.disposition = 'excluded' then 'excluded'
    when l.disposition = 'fulfilled' and (l.recheck_on is null or l.recheck_on > (now() at time zone 'Asia/Seoul')::date) then 'fulfilled'
    else 'open' end as place) a
$$;

create function private.erp_parent_lead_json(p_lead private.erp_parent_leads, p_shortage integer, p_estimate bigint, p_scale bigint,
  p_place text, p_grade integer, p_linked jsonb) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id', p_lead.id, 'name', p_lead.name, 'region', p_lead.region, 'city', p_lead.city,
    'industry', p_lead.industry, 'industry_detail', p_lead.industry_detail, 'address', p_lead.address,
    'employee_count', p_lead.employee_count, 'employee_basis', p_lead.employee_basis, 'public_body', p_lead.public_body,
    'duty_count', p_lead.duty_count, 'disabled_count', p_lead.disabled_count, 'shortage', p_shortage,
    'rate', case when p_lead.employee_count > 0 and p_lead.disabled_count is not null
      then round(p_lead.disabled_count * 100.0 / p_lead.employee_count, 2) end,
    'repeat_years', p_lead.repeat_years, 'levy_paid', p_lead.levy_paid, 'estimate', p_estimate, 'source', p_lead.source,
    'grade', p_grade, 'scale', p_scale, 'place', p_place, 'linked', p_linked,
    'disposition', p_lead.disposition, 'disposition_note', p_lead.disposition_note, 'recheck_on', p_lead.recheck_on)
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
     or coalesce(f->>'job','') not in ('','zero','short','fit','unknown') or coalesce(f->>'kind','') not in ('','company','public') or coalesce(f->>'repeat','') not in ('','3','10')
     or coalesce(f->>'levy','') not in ('','any','50','100') or coalesce(f->>'sort','') not in ('','priority','levy','size','name')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_page := greatest(coalesce(f->>'page','1')::integer, 1);

  with every_row as materialized (
    select r.* from private.erp_parent_lead_rows() r
  ), wide as materialized (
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
        when 'fit' then e.shortage between 2 and 7
        else (e.lead).disabled_count is null end)
      and (coalesce(f->>'repeat','') = '' or (e.lead).repeat_years >= (f->>'repeat')::integer)
      and (coalesce(f->>'levy','') = '' or case f->>'levy' when 'any' then e.scale > 0
        when '50' then e.scale >= 50000000 else e.scale >= 100000000 end)
      and (btrim(coalesce(f->>'search','')) = '' or strpos((e.lead).name_key, v_search) > 0)
  ), base as materialized (
    select * from wide w where coalesce(f->>'kind','') = '' or (w.lead).public_body = (f->>'kind' = 'public')
  ), placed as materialized (
    select * from base b where v_place = 'all' or b.place = v_place
  ), picked as materialized (
    select * from placed x where coalesce(f->>'grade','') = '' or x.grade = (f->>'grade')::integer
  ), ordered as (
    select x.*, row_number() over (order by
      case when coalesce(nullif(f->>'sort',''),'priority') = 'priority' then nullif(x.grade, 0) end,
      case when coalesce(nullif(f->>'sort',''),'priority') = 'priority' then
        case (x.lead).region when '경남' then 1 when '부산' then 2 when '울산' then 2 else 3 end end,
      case when coalesce(f->>'sort','') = 'name' then (x.lead).name end,
      case when coalesce(f->>'sort','') <> 'size' then x.scale end desc,
      (x.lead).employee_count desc nulls last, (x.lead).name, (x.lead).id) as place_no
    from picked x
  )
  select jsonb_build_object(
    'can_write', private.erp_parent_can('write'), 'levy_hidden', not private.erp_parent_can('write'), 'can_import', coalesce(public.erp_sales_can('write'), false),
    'today', (now() at time zone 'Asia/Seoul')::date,
    'stored', (select count(*) from every_row), 'total', (select count(*) from picked), 'page', v_page, 'page_size', v_size,
    'places', (select jsonb_build_object('open', count(*) filter (where place='open'), 'linked', count(*) filter (where place='linked'),
      'fulfilled', count(*) filter (where place='fulfilled'), 'excluded', count(*) filter (where place='excluded'), 'all', count(*)) from base),
    'grades', (select jsonb_build_object('1', count(*) filter (where grade=1), '2', count(*) filter (where grade=2),
      '3', count(*) filter (where grade=3), '4', count(*) filter (where grade=4)) from placed),
    'public_bodies', (select count(*) from wide w where (w.lead).public_body and (v_place = 'all' or w.place = v_place)),
    'cities', coalesce((select jsonb_agg(c.city order by c.city) from (select distinct (e.lead).city as city from every_row e
      where (e.lead).city <> '' and (e.lead).region = v_region) c), '[]'::jsonb),
    'industries', coalesce((select jsonb_agg(c.industry order by c.industry) from (select distinct (e.lead).industry as industry from every_row e
      where (e.lead).industry <> '') c), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(private.erp_parent_lead_json(o.lead, o.shortage, o.estimate, o.scale, o.place, o.grade, o.linked) order by o.place_no)
      from ordered o where o.place_no > (v_page - 1) * v_size and o.place_no <= v_page * v_size), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $$;

-- 등록하기 전에 이름이 비슷한 후보를 보여 준다.
create function private.erp_parent_lead_similar(p_key text) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'employee_count', s.employee_count) order by s.name, s.id), '[]'::jsonb)
  from (select p.id, coalesce(c.name, p.name) as name, p.status, p.employee_count,
      private.erp_parent_name_core(private.erp_parent_name_key(coalesce(c.name, p.name))) as key, private.erp_parent_name_core(p_key) as wanted
    from private.erp_parent_prospects p left join public.erp_sales_parties c on c.id = p.party_id
    where p.organization_key = 'taejang') s
  where length(s.key) >= 2 and length(s.wanted) >= 2 and (strpos(s.key, s.wanted) > 0 or strpos(s.wanted, s.key) > 0)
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
  v_name text;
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
    -- 이름이 같은 다른 회사는 지역을 붙여 구분한다.
    v_name := v_lead.name;
    if exists (select 1 from private.erp_parent_prospects p left join public.erp_sales_parties c on c.id = p.party_id
      where p.organization_key = 'taejang' and v_lead.name_key in (private.erp_parent_name_key(p.name), private.erp_parent_name_key(c.name)))
    then v_name := left(v_name, 150) || ' (' || btrim(v_lead.region || ' ' || v_lead.city) || ')'; end if;
    -- 자세한 출처는 납부 업체를 드러내므로 보기만 하는 사람도 보는 후보 정보에 옮기지 않는다.
    -- 고용 상태는 미확인으로 둔다. 명단은 지난 기준일 자료라 지금과 다를 수 있다.
    perform public.erp_sales_parent_save(p_prospect_id, 0, jsonb_build_object('name', v_name,
      'employee_count', v_lead.employee_count, 'info_source', '발굴 명단',
      'memo', concat_ws(E'\n', case when v_lead.address <> '' then '주소: ' || v_lead.address end,
        case when v_lead.disposition = 'fulfilled' then '고용 충족으로 정리했던 회사' || case when v_lead.disposition_note <> '' then ': ' || v_lead.disposition_note else '' end end)));
    v_target := p_prospect_id;
  end if;
  update private.erp_parent_leads set prospect_id = v_target, disposition = null, disposition_note = '', recheck_on = null,
    link_off = false, updated_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.erp_sales_history('parent_lead', p_id, case when p_link is null then 'register' else 'link' end, null,
    jsonb_build_object('prospect_id', v_target, 'name', v_lead.name));
  return private.erp_parent_row(v_target);
end $$;

-- 잘못 이은 후보를 푼다. 후보와 그 기록은 그대로 둔다.
create function public.erp_sales_parent_lead_unlink(p_id uuid, p_prospect_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_lead private.erp_parent_leads;
begin
  perform private.erp_parent_guard('write');
  select * into v_lead from private.erp_parent_leads where id = p_id for update;
  if not found or p_prospect_id is null then raise exception 'ERP_NOT_FOUND'; end if;
  if v_lead.prospect_id is null then return jsonb_build_object('id', p_id); end if;
  if v_lead.prospect_id <> p_prospect_id then raise exception 'ERP_PARENT_LEAD_LINKED'; end if;
  update private.erp_parent_leads set prospect_id = null, link_off = true, updated_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.erp_sales_history('parent_lead', p_id, 'unlink', jsonb_build_object('prospect_id', p_prospect_id), null);
  return jsonb_build_object('id', p_id);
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

-- 이름이 같은 후보를 잇는다. 명단과 후보에 그 이름이 하나씩만 있고 경남·부산·울산일 때만 잇고, 나머지는 사람이 등록하면서 고른다.
create function private.erp_parent_lead_attach(p_actor uuid) returns void
language sql set search_path='' as $$
  with p as materialized (
    select private.erp_parent_name_key(coalesce(c.name, x.name)) as key, (array_agg(x.id))[1] as id
    from private.erp_parent_prospects x left join public.erp_sales_parties c on c.id = x.party_id
    where x.organization_key = 'taejang' group by 1 having count(*) = 1
  ), single as materialized (
    select name_key from private.erp_parent_leads group by name_key having count(*) = 1
  )
  update private.erp_parent_leads l set prospect_id = p.id, updated_by = p_actor, updated_at = now()
  from p, single where p.key = l.name_key and single.name_key = l.name_key and l.prospect_id is null and not l.link_off
    and l.disposition is null and l.region in ('경남','부산','울산')
$$;

-- 명단 올리기. 같은 이름·지역·시군구는 갱신한다. 파일에 있는 칸은 빈칸도 그대로 반영하고, 없는 칸은 저장된 값을 지킨다.
-- 연결과 정리 결과는 바꾸지 않는다.
create function public.erp_sales_parent_lead_import(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_added integer;
  v_updated integer;
  v_unmatched integer;
  v_total integer;
begin
  perform private.erp_sales_guard('write');
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'ERP_INVALID_INPUT'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total not between 1 and 500 or octet_length(p_rows::text) > 1000000 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('erp_parent_lead_import', 0));
  begin
    with given as (
      select r.value as raw, x.*, btrim(x.name) as clean_name, btrim(x.region) as clean_region, btrim(coalesce(x.city,'')) as clean_city,
        (select p.id from private.erp_parent_prospects p where p.organization_key = 'taejang'
          and btrim(coalesce(x.prospect_name,'')) <> '' and p.name = btrim(x.prospect_name) order by p.created_at, p.id limit 1) as target
      from jsonb_array_elements(p_rows) r cross join lateral jsonb_to_record(r.value) as x(name text, region text, city text, industry text,
        industry_detail text, address text, employee_count integer, employee_basis text, duty_count integer, disabled_count integer,
        repeat_years integer, levy_paid bigint, public_body boolean, source text, prospect_name text, excluded_reason text)
    ), saved as (
      insert into private.erp_parent_leads as l (name, region, city, industry, industry_detail, address, employee_count, employee_basis,
        duty_count, disabled_count, repeat_years, levy_paid, public_body, source, prospect_id, disposition, disposition_note, updated_by)
      select g.clean_name, g.clean_region, g.clean_city,
        case when g.raw ? 'industry' then coalesce(btrim(g.industry),'') else coalesce(o.industry,'') end,
        case when g.raw ? 'industry_detail' then coalesce(btrim(g.industry_detail),'') else coalesce(o.industry_detail,'') end,
        case when g.raw ? 'address' then coalesce(btrim(g.address),'') else coalesce(o.address,'') end,
        case when g.raw ? 'employee_count' then g.employee_count else o.employee_count end,
        case when g.raw ? 'employee_count' or g.raw ? 'employee_basis' then coalesce(nullif(g.employee_basis,''),'full') else coalesce(o.employee_basis,'full') end,
        case when g.raw ? 'duty_count' then g.duty_count else o.duty_count end,
        case when g.raw ? 'disabled_count' then g.disabled_count else o.disabled_count end,
        case when g.raw ? 'repeat_years' then g.repeat_years else o.repeat_years end,
        case when g.raw ? 'levy_paid' then g.levy_paid else o.levy_paid end,
        case when g.raw ? 'public_body' then coalesce(g.public_body,false) else coalesce(o.public_body,false) end,
        case when g.raw ? 'source' then coalesce(btrim(g.source),'') else coalesce(o.source,'') end,
        g.target, case when g.target is null and btrim(coalesce(g.excluded_reason,'')) <> '' then 'excluded' end,
        case when g.target is null then btrim(coalesce(g.excluded_reason,'')) else '' end, auth.uid()
      from given g left join private.erp_parent_leads o on o.name_key = private.erp_parent_name_key(g.clean_name)
        and o.region = g.clean_region and o.city = g.clean_city
      on conflict (name_key, region, city) do update set
        name = excluded.name, industry = excluded.industry, industry_detail = excluded.industry_detail, address = excluded.address,
        employee_count = excluded.employee_count, employee_basis = excluded.employee_basis, duty_count = excluded.duty_count,
        disabled_count = excluded.disabled_count, repeat_years = excluded.repeat_years, levy_paid = excluded.levy_paid,
        public_body = excluded.public_body, source = excluded.source,
        prospect_id = coalesce(l.prospect_id, case when not l.link_off and l.disposition is null then excluded.prospect_id end),
        updated_by = excluded.updated_by, updated_at = now()
      returning (xmax = 0) as added
    )
    select count(*) filter (where added), count(*) filter (where not added),
      (select count(*) from given where btrim(coalesce(prospect_name,'')) <> '' and target is null)
      into v_added, v_updated, v_unmatched from saved;
  exception
    when data_exception or check_violation or not_null_violation then raise exception 'ERP_PARENT_LEAD_VALUE';
    when cardinality_violation then raise exception 'ERP_PARENT_LEAD_REPEATED';
  end;
  perform private.erp_parent_lead_attach(auth.uid());
  perform private.erp_sales_history('parent_lead', gen_random_uuid(), 'import', null,
    jsonb_build_object('added', v_added, 'updated', v_updated));
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'unmatched', v_unmatched);
end $$;

-- 후보 목록에 붙이는 중요도. 후보 한 곳에 명단이 여러 줄이면 가장 앞선 줄을 쓴다.
create function private.erp_parent_lead_marks() returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(m.id, m.mark), '{}'::jsonb) from (
    select distinct on (r.linked->>'id') r.linked->>'id' as id,
      private.erp_parent_lead_json(r.lead, r.shortage, r.estimate, r.scale, r.place, r.grade, null) as mark
    from private.erp_parent_lead_rows() r where r.linked is not null
    order by r.linked->>'id', r.grade, r.scale desc, (r.lead).id) m
$$;

revoke all on function private.erp_parent_name_key(text), private.erp_parent_name_core(text), private.erp_parent_lead_grade(bigint, integer, text),
  private.erp_parent_lead_scale(bigint, integer), private.erp_parent_lead_rows(),
  private.erp_parent_lead_json(private.erp_parent_leads, integer, bigint, bigint, text, integer, jsonb),
  private.erp_parent_lead_similar(text), private.erp_parent_lead_attach(uuid), private.erp_parent_lead_marks()
  from public, anon, authenticated;
revoke all on function public.erp_sales_parent_leads(jsonb), public.erp_sales_parent_lead_check(uuid),
  public.erp_sales_parent_lead_register(uuid, uuid, uuid, boolean), public.erp_sales_parent_lead_settle(uuid, text, text, date),
  public.erp_sales_parent_lead_unlink(uuid, uuid),
  public.erp_sales_parent_lead_import(jsonb) from public, anon, authenticated;
grant execute on function public.erp_sales_parent_leads(jsonb), public.erp_sales_parent_lead_check(uuid),
  public.erp_sales_parent_lead_register(uuid, uuid, uuid, boolean), public.erp_sales_parent_lead_settle(uuid, text, text, date),
  public.erp_sales_parent_lead_unlink(uuid, uuid),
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
