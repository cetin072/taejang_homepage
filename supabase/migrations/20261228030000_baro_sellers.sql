-- 바로물류 영업 V1: 소량 택배 대행을 제안할 스마트스토어 판매자 관리.
-- 대표는 모회사 유치 현황과 같은 판단(public.erp_sales_can)을, 물류팀장은 기존 물류 자리 판단
-- (team_desk.can_receive)을 재사용한다. 새 역할이나 메뉴 권한을 부여하지 않으며 기존 표를 바꾸지 않는다.
begin;

create function private.baro_url_ok(p_url text) returns boolean
language sql immutable set search_path='' as $$
  select p_url = '' or (length(p_url) <= 2000 and p_url ~*
    '^https?://([^[:space:]/?#@\\:<>".]+\.)+[^[:space:]/?#@\\:<>".]+(:[0-9]{1,5})?([/?#][^[:space:]<>"\\]*)?$')
$$;

-- 모바일·PC, 쿼리, 끝 슬래시, 상품 경로가 달라도 같은 스토어는 같은 값이 된다. 스토어를 알 수 없으면 null.
create function private.baro_store_key(p_url text) returns text
language plpgsql immutable set search_path='' as $$
declare
  v_rest text := regexp_replace(regexp_replace(p_url, '^https?://', '', 'i'), '[?#].*$', '');
  v_host text := regexp_replace(regexp_replace(lower(split_part(v_rest, '/', 1)), ':(80|443)$', ''), '^(www|m)\.', '');
  v_path text := regexp_replace(substr(v_rest, length(split_part(v_rest, '/', 1)) + 1), '/+$', '');
  v_slug text;
begin
  if v_host = '' then return null; end if;
  if v_host in ('smartstore.naver.com', 'brand.naver.com') then
    v_slug := lower(split_part(v_path, '/', 2));
    -- 네이버가 스토어를 찾기 전에 쓰는 공용 경로라 스토어를 구분할 수 없다.
    if v_slug in ('', 'main', 'inflow') then return null; end if;
    return v_host || '/' || v_slug;
  end if;
  return v_host || regexp_replace(v_path, '/(products?|goods|items?)(/.*)?$', '', 'i');
end $$;

create function private.baro_name_key(p_name text) returns text
language sql immutable set search_path='' as $$
  select lower(regexp_replace(p_name, '[[:space:]]', '', 'g'))
$$;

create table private.baro_sellers (
  id uuid primary key,
  name text not null check (length(btrim(name)) between 1 and 200),
  kind text not null check (kind in ('subscription','preorder','funding','overseas','other')),
  priority text not null check (priority in ('A','B','C')),
  stage text not null default 'candidate'
    check (stage in ('candidate','checked','contact','reply','quote','first_shipment','regular')),
  status text not null default 'active' check (status in ('active','hold','excluded')),
  status_note text not null default '' check (length(status_note) <= 1000),
  store_url text not null default '' check (private.baro_url_ok(store_url)),
  store_key text generated always as (case when store_url <> '' then private.baro_store_key(store_url) end) stored,
  name_key text not null generated always as (private.baro_name_key(name)) stored,
  products text not null default '' check (length(products) <= 1000),
  fit_reason text not null default '' check (length(fit_reason) <= 4000),
  evidence_urls text[] not null default '{}' check (cardinality(evidence_urls) <= 20),
  inquiry_label text not null default '' check (length(inquiry_label) <= 100),
  inquiry_url text not null default '' check (private.baro_url_ok(inquiry_url)),
  pitch text not null default '' check (length(pitch) <= 2000),
  verified boolean not null default false,
  verified_on date,
  next_on date,
  opt_out boolean not null default false,
  memo text not null default '' check (length(memo) <= 12000),
  revision integer not null default 1,
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status = 'active' or length(btrim(status_note)) > 0),
  check (store_url = '' or store_key is not null)
);
create unique index baro_sellers_store on private.baro_sellers (store_key);
create unique index baro_sellers_name_without_store on private.baro_sellers (name_key) where store_key is null;

-- 활동은 추가만 한다.
create table private.baro_seller_activities (
  id uuid primary key,
  seller_id uuid not null references private.baro_sellers(id),
  occurred_on date not null,
  channel text not null check (channel in ('talktalk','email','instagram','phone','kakao','other')),
  direction text not null check (direction in ('out','in')),
  content text not null check (length(btrim(content)) between 1 and 2000),
  result text not null default '' check (length(result) <= 500),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now()
);
create index baro_seller_activities_timeline
  on private.baro_seller_activities (seller_id, occurred_on desc, recorded_at desc);

alter table private.baro_sellers enable row level security;
alter table private.baro_seller_activities enable row level security;
revoke all on private.baro_sellers, private.baro_seller_activities from public, anon, authenticated;

create function private.baro_seller_can() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.current_profile_is_active(), false)
    and (coalesce(public.erp_sales_can('write'), false)
      or coalesce(team_desk.can_receive(auth.uid(), 'shipping'), false))
$$;

create function private.baro_seller_guard() returns void
language plpgsql stable set search_path='' as $$
begin
  if not private.baro_seller_can() then raise exception using errcode = '42501', message = 'ERP_FORBIDDEN'; end if;
end $$;

create function private.baro_seller_row(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select to_jsonb(s) - array['store_key','name_key','created_by','updated_by','created_at','updated_at']
  from private.baro_sellers s where s.id = p_id
$$;

-- 화면 저장과 가져오기가 같은 규칙으로 값을 다듬고 검사한다.
create function private.baro_seller_clean(p_data jsonb) returns private.baro_sellers
language plpgsql stable set search_path='' as $$
declare
  v private.baro_sellers;
begin
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 80000
    or jsonb_typeof(coalesce(p_data->'evidence_urls', '[]')) <> 'array' then raise exception 'ERP_INVALID_INPUT'; end if;
  v.name := btrim(coalesce(p_data->>'name', ''));
  v.kind := p_data->>'kind';
  v.priority := p_data->>'priority';
  v.stage := coalesce(p_data->>'stage', 'candidate');
  v.store_url := btrim(coalesce(p_data->>'store_url', ''));
  v.products := btrim(coalesce(p_data->>'products', ''));
  v.fit_reason := btrim(coalesce(p_data->>'fit_reason', ''));
  v.evidence_urls := array(select btrim(e.value) from jsonb_array_elements_text(coalesce(p_data->'evidence_urls', '[]'))
    with ordinality e(value, n) where btrim(e.value) <> '' order by e.n);
  v.inquiry_label := btrim(coalesce(p_data->>'inquiry_label', ''));
  v.inquiry_url := btrim(coalesce(p_data->>'inquiry_url', ''));
  v.pitch := btrim(coalesce(p_data->>'pitch', ''));
  v.verified := coalesce((p_data->>'verified')::boolean, false);
  v.verified_on := nullif(p_data->>'verified_on', '')::date;
  v.next_on := nullif(p_data->>'next_on', '')::date;
  v.opt_out := coalesce((p_data->>'opt_out')::boolean, false);
  v.memo := btrim(coalesce(p_data->>'memo', ''));
  if not private.baro_url_ok(v.store_url) or not private.baro_url_ok(v.inquiry_url)
    or exists(select 1 from unnest(v.evidence_urls) u where not private.baro_url_ok(u))
  then raise exception 'ERP_BARO_URL_INVALID'; end if;
  if v.store_url <> '' and private.baro_store_key(v.store_url) is null then raise exception 'ERP_BARO_STORE_UNKNOWN'; end if;
  if length(v.name) not between 1 and 200
    or v.kind is null or v.kind not in ('subscription','preorder','funding','overseas','other')
    or v.priority is null or v.priority not in ('A','B','C')
    or v.stage not in ('candidate','checked','contact','reply','quote','first_shipment','regular')
    or length(v.products) > 1000 or length(v.fit_reason) > 4000 or cardinality(v.evidence_urls) > 20
    or length(v.inquiry_label) > 100 or length(v.pitch) > 2000 or length(v.memo) > 12000
    or not coalesce(isfinite(v.verified_on), true) or v.verified_on > (now() at time zone 'Asia/Seoul')::date
    or not coalesce(isfinite(v.next_on), true)
  then raise exception 'ERP_INVALID_INPUT'; end if;
  return v;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'ERP_INVALID_INPUT';
end $$;

-- 주소가 있으면 주소로, 어느 한쪽에 주소가 없으면 이름으로 같은 스토어를 찾는다.
create function private.baro_seller_duplicate(p_url text, p_name text, p_except uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from private.baro_sellers s
    where s.id is distinct from p_except and (s.store_key = k.store
      or ((s.store_key is null or k.store is null) and s.name_key = private.baro_name_key(p_name))))
  from (select case when p_url <> '' then private.baro_store_key(p_url) end as store) k
$$;

create function public.baro_seller_access() returns boolean
language sql stable security definer set search_path='' as $$ select private.baro_seller_can() $$;

create function public.baro_seller_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.baro_seller_guard();
  return jsonb_build_object('today', (now() at time zone 'Asia/Seoul')::date,
    'items', coalesce((select jsonb_agg(private.baro_seller_row(s.id) order by s.name, s.id)
      from private.baro_sellers s), '[]'::jsonb));
end $$;

create function public.baro_seller_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_row jsonb;
begin
  perform private.baro_seller_guard();
  v_row := private.baro_seller_row(p_id);
  if v_row is null then raise exception 'ERP_NOT_FOUND'; end if;
  return jsonb_build_object('seller', v_row, 'activities', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'occurred_on', a.occurred_on, 'channel', a.channel,
      'direction', a.direction, 'content', a.content, 'result', a.result, 'recorded_by', p.display_name)
      order by a.occurred_on desc, a.recorded_at desc, a.id desc)
    from private.baro_seller_activities a join public.profiles p on p.id = a.recorded_by
    where a.seller_id = p_id), '[]'::jsonb));
end $$;

-- p_revision 0은 새 스토어다. 같은 요청의 재전송은 기존 행을 돌려준다. 단계와 상태는 save_stage만 바꾼다.
create function public.baro_seller_save(p_id uuid, p_revision integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v private.baro_sellers;
  v_old private.baro_sellers;
  v_before jsonb;
  v_meta text[] := array['id','stage','status','status_note','store_key','name_key','revision','created_by','updated_by','created_at','updated_at'];
begin
  perform private.baro_seller_guard();
  if p_id is null or p_revision is null or p_revision < 0 then raise exception 'ERP_INVALID_INPUT'; end if;
  v := private.baro_seller_clean(p_data);
  perform pg_advisory_xact_lock(hashtextextended('private.baro_sellers', 0));
  select * into v_old from private.baro_sellers where id = p_id for update;
  if p_revision = 0 and v_old.id is not null then
    if to_jsonb(v_old) - v_meta is distinct from to_jsonb(v) - v_meta then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.baro_seller_row(p_id);
  elsif p_revision > 0 then
    if v_old.id is null then raise exception 'ERP_NOT_FOUND'; end if;
    if v_old.revision <> p_revision then raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT'; end if;
    v_before := private.baro_seller_row(p_id);
  end if;
  if private.baro_seller_duplicate(v.store_url, v.name, p_id) then raise exception 'ERP_BARO_DUPLICATE'; end if;
  if p_revision = 0 then
    insert into private.baro_sellers(id, name, kind, priority, store_url, products, fit_reason, evidence_urls,
      inquiry_label, inquiry_url, pitch, verified, verified_on, next_on, opt_out, memo, created_by, updated_by)
    values (p_id, v.name, v.kind, v.priority, v.store_url, v.products, v.fit_reason, v.evidence_urls,
      v.inquiry_label, v.inquiry_url, v.pitch, v.verified, v.verified_on, v.next_on, v.opt_out, v.memo, auth.uid(), auth.uid());
  else
    update private.baro_sellers set name = v.name, kind = v.kind, priority = v.priority, store_url = v.store_url,
      products = v.products, fit_reason = v.fit_reason, evidence_urls = v.evidence_urls, inquiry_label = v.inquiry_label,
      inquiry_url = v.inquiry_url, pitch = v.pitch, verified = v.verified, verified_on = v.verified_on,
      next_on = v.next_on, opt_out = v.opt_out, memo = v.memo,
      revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = p_id;
  end if;
  perform private.erp_sales_history('baro_seller', p_id,
    case when p_revision = 0 then 'create' else 'update' end, v_before, private.baro_seller_row(p_id));
  return private.baro_seller_row(p_id);
end $$;

create function public.baro_seller_save_stage(p_id uuid, p_revision integer, p_stage text, p_status text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_revision integer;
  v_before jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.baro_seller_guard();
  if p_stage is null or p_stage not in ('candidate','checked','contact','reply','quote','first_shipment','regular')
    or p_status is null or p_status not in ('active','hold','excluded') or length(v_reason) > 1000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if p_status <> 'active' and v_reason = '' then raise exception 'ERP_BARO_REASON_REQUIRED'; end if;
  select revision into v_revision from private.baro_sellers where id = p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if p_revision is distinct from v_revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  v_before := private.baro_seller_row(p_id);
  update private.baro_sellers set stage = p_stage, status = p_status,
    status_note = case when p_status = 'active' then '' else v_reason end,
    revision = revision + 1, updated_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.erp_sales_history('baro_seller', p_id, 'stage:' || p_stage, v_before, private.baro_seller_row(p_id));
  return private.baro_seller_row(p_id);
end $$;

-- 보낸 활동은 접촉, 받은 활동은 답장까지 단계를 올린다. 앞선 단계는 되돌리지 않는다.
create function public.baro_seller_record_activity(p_id uuid, p_seller_id uuid, p_revision integer, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_seller private.baro_sellers;
  v_saved private.baro_seller_activities;
  v_on date;
  v_next date;
  v_channel text;
  v_direction text;
  v_content text;
  v_result text;
  v_opt_out boolean;
  v_before jsonb;
  v_reached text;
  v_order text[] := array['candidate','checked','contact','reply','quote','first_shipment','regular'];
begin
  perform private.baro_seller_guard();
  if p_id is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 16000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  begin
    v_on := nullif(p_data->>'occurred_on', '')::date;
    v_next := nullif(p_data->>'next_on', '')::date;
    v_opt_out := coalesce((p_data->>'opt_out')::boolean, false);
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'ERP_INVALID_INPUT';
  end;
  v_channel := p_data->>'channel';
  v_direction := p_data->>'direction';
  v_content := btrim(coalesce(p_data->>'content', ''));
  v_result := btrim(coalesce(p_data->>'result', ''));
  if v_on is null or not isfinite(v_on) or v_on > (now() at time zone 'Asia/Seoul')::date
    or not coalesce(isfinite(v_next), true)
    or v_channel is null or v_channel not in ('talktalk','email','instagram','phone','kakao','other')
    or v_direction is null or v_direction not in ('out','in')
    or length(v_content) not between 1 and 2000 or length(v_result) > 500
  then raise exception 'ERP_INVALID_INPUT'; end if;
  select * into v_seller from private.baro_sellers where id = p_seller_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_saved from private.baro_seller_activities where id = p_id;
  if found then
    if (v_saved.seller_id, v_saved.occurred_on, v_saved.channel, v_saved.direction, v_saved.content, v_saved.result)
      is distinct from (p_seller_id, v_on, v_channel, v_direction, v_content, v_result)
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.baro_seller_row(p_seller_id);
  end if;
  if p_revision is distinct from v_seller.revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  v_before := private.baro_seller_row(p_seller_id);
  insert into private.baro_seller_activities(id, seller_id, occurred_on, channel, direction, content, result, recorded_by)
  values (p_id, p_seller_id, v_on, v_channel, v_direction, v_content, v_result, auth.uid());
  v_reached := case v_direction when 'out' then 'contact' else 'reply' end;
  update private.baro_sellers set next_on = v_next, opt_out = opt_out or v_opt_out,
    stage = case when array_position(v_order, stage) < array_position(v_order, v_reached) then v_reached else stage end,
    revision = revision + 1, updated_by = auth.uid(), updated_at = now() where id = p_seller_id;
  perform private.erp_sales_history('baro_seller', p_seller_id, 'activity', v_before, private.baro_seller_row(p_seller_id));
  return private.baro_seller_row(p_seller_id);
end $$;

-- p_commit=false는 저장하지 않고 신규·중복·오류만 돌려준다. 저장은 한 트랜잭션이라 전부 반영되거나 전부 취소된다.
create function public.baro_seller_import(p_rows jsonb, p_commit boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_item jsonb;
  v private.baro_sellers;
  v_new private.baro_sellers[] := '{}';
  v_rows jsonb := '[]';
  v_key text;
  v_name text;
  v_stores text[] := '{}';
  v_names text[] := '{}';
  v_names_only text[] := '{}';
  v_error text;
  v_duplicates integer := 0;
  v_errors integer := 0;
begin
  perform private.baro_seller_guard();
  if jsonb_typeof(p_rows) is distinct from 'array' or p_commit is null or octet_length(p_rows::text) > 2000000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if jsonb_array_length(p_rows) not between 1 and 200 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('private.baro_sellers', 0));
  for v_item in select r.value from jsonb_array_elements(p_rows) with ordinality r(value, n) order by r.n loop
    v_error := null;
    begin
      v := private.baro_seller_clean(v_item);
    exception when raise_exception then v_error := sqlerrm;
    end;
    if v_error is not null then
      v_errors := v_errors + 1;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('status', 'error', 'error', v_error));
      continue;
    end if;
    v_key := case when v.store_url <> '' then private.baro_store_key(v.store_url) end;
    v_name := private.baro_name_key(v.name);
    if private.baro_seller_duplicate(v.store_url, v.name, null) or v_key = any(v_stores)
      or v_name = any(v_names_only) or (v_key is null and v_name = any(v_names)) then
      v_duplicates := v_duplicates + 1;
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('status', 'duplicate'));
      continue;
    end if;
    if v_key is null then v_names_only := array_append(v_names_only, v_name);
    else v_stores := array_append(v_stores, v_key); end if;
    v_names := array_append(v_names, v_name);
    v.id := gen_random_uuid();
    v_new := array_append(v_new, v);
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('status', 'new'));
  end loop;
  if p_commit then
    if v_errors > 0 then raise exception 'ERP_BARO_IMPORT_INVALID'; end if;
    insert into private.baro_sellers(id, name, kind, priority, stage, store_url, products, fit_reason, evidence_urls,
      inquiry_label, inquiry_url, pitch, verified, verified_on, next_on, opt_out, memo, created_by, updated_by)
    select n.id, n.name, n.kind, n.priority, n.stage, n.store_url, n.products, n.fit_reason, n.evidence_urls,
      n.inquiry_label, n.inquiry_url, n.pitch, n.verified, n.verified_on, n.next_on, n.opt_out, n.memo, auth.uid(), auth.uid()
    from unnest(v_new) n;
    perform private.erp_sales_history('baro_seller', n.id, 'import', null, private.baro_seller_row(n.id)) from unnest(v_new) n;
  end if;
  return jsonb_build_object('committed', p_commit, 'created', cardinality(v_new), 'duplicates', v_duplicates,
    'errors', v_errors, 'rows', v_rows);
end $$;

revoke all on function private.baro_url_ok(text), private.baro_store_key(text), private.baro_name_key(text),
  private.baro_seller_can(), private.baro_seller_guard(), private.baro_seller_row(uuid), private.baro_seller_clean(jsonb),
  private.baro_seller_duplicate(text, text, uuid) from public, anon, authenticated;
revoke all on function public.baro_seller_access(), public.baro_seller_list(), public.baro_seller_detail(uuid),
  public.baro_seller_save(uuid, integer, jsonb), public.baro_seller_save_stage(uuid, integer, text, text, text),
  public.baro_seller_record_activity(uuid, uuid, integer, jsonb), public.baro_seller_import(jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.baro_seller_access(), public.baro_seller_list(), public.baro_seller_detail(uuid),
  public.baro_seller_save(uuid, integer, jsonb), public.baro_seller_save_stage(uuid, integer, text, text, text),
  public.baro_seller_record_activity(uuid, uuid, integer, jsonb), public.baro_seller_import(jsonb, boolean)
  to authenticated;
notify pgrst, 'reload schema';
commit;
