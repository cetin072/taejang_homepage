-- 쇼핑몰 가격 V1: 스마트스토어 상품의 매입가·경쟁가·마진 판단과 반영 기록. 네이버와 통신하지 않는다.
-- 대표는 모회사 유치 현황과 같은 판단(public.erp_sales_can)을, 물류팀장은 기존 물류 자리 판단
-- (team_desk.can_receive)을 재사용한다. 새 역할이나 메뉴 권한을 부여하지 않으며 기존 표를 바꾸지 않는다.
begin;

create table private.shop_price_products (
  product_no text primary key check (product_no ~ '^[0-9]{1,20}$'),
  -- 상품목록에서 온 값
  name text not null check (length(name) between 1 and 300),
  brand text not null default '' check (length(brand) <= 200),
  sale_status text not null check (length(sale_status) between 1 and 50),
  display_status text not null default '' check (length(display_status) <= 50),
  list_price integer not null check (list_price between 1 and 100000000),
  price integer not null check (price between 1 and 100000000),
  shipping_type text not null default '' check (length(shipping_type) <= 50),
  shipping_fee integer check (shipping_fee between 0 and 100000000),
  has_options boolean not null,
  in_list boolean not null default true,
  listed_at timestamptz not null default now(),
  -- 사람이 입력한 값. 상품목록 가져오기는 이 아래를 바꾸지 않는다.
  cost integer check (cost between 1 and 100000000),
  cost_source text not null default '' check (length(cost_source) <= 200),
  cost_on date,
  extra_cost integer not null default 0 check (extra_cost between 0 and 100000000),
  fee_rate integer not null default 5728 check (fee_rate between 0 and 50000),
  shipping_check boolean not null default false,
  search_query text not null default '' check (length(search_query) <= 200),
  memo text not null default '' check (length(memo) <= 4000),
  revision integer not null default 1,
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default now(),
  check ((cost is null and cost_source = '' and cost_on is null)
    or (cost is not null and cost_source <> '' and cost_on is not null))
);

-- 빈 문자열이면 비교할 수 있는 스마트스토어 상품 주소다. 화면의 competitorUrlError와 같은 규칙이다.
create function private.shop_price_url_error(p_url text) returns text
language sql immutable set search_path='' as $$
  select case
    when length(p_url) > 2000 or s.slug is null or s.slug in ('main','inflow') then 'ERP_SHOP_URL_INVALID'
    when s.slug = 'korea_o_s' then 'ERP_SHOP_URL_OWN' else '' end
  from (select lower(substring(p_url from
    '(?i)^https?://(?:m\.)?smartstore\.naver\.com/([a-z0-9_-]+)/products/[0-9]+(?:[/?#][^[:space:]<>"\\]*)?$')) as slug) s
$$;

create table private.shop_price_competitors (
  id uuid primary key,
  product_no text not null references private.shop_price_products(product_no),
  store_name text not null check (length(btrim(store_name)) between 1 and 200),
  url text not null check (private.shop_price_url_error(url) = ''),
  price integer not null check (price between 1 and 100000000),
  shipping_fee integer not null check (shipping_fee between 0 and 100000000),
  same_pack boolean not null,
  checked_at timestamptz not null,
  memo text not null default '' check (length(memo) <= 1000)
);
create index shop_price_competitors_product on private.shop_price_competitors (product_no);

-- 이전/이후 값의 이력. 추가만 한다.
create table private.shop_price_events (
  seq bigint generated always as identity primary key,
  id uuid not null unique default gen_random_uuid(),
  product_no text not null references private.shop_price_products(product_no),
  kind text not null check (kind in ('applied','edit','competitor','import')),
  before_data jsonb,
  after_data jsonb,
  detail jsonb not null default '{}',
  occurred_on date not null,
  reason text not null default '' check (length(reason) <= 500),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now()
);
create index shop_price_events_timeline on private.shop_price_events (product_no, seq desc);

create function private.shop_price_events_locked() returns trigger language plpgsql set search_path='' as $$
begin raise exception using errcode = '55000', message = 'ERP_HISTORY_IMMUTABLE'; end $$;
create trigger shop_price_events_locked before update or delete on private.shop_price_events
  for each row execute function private.shop_price_events_locked();
create trigger shop_price_events_no_truncate before truncate on private.shop_price_events
  for each statement execute function private.shop_price_events_locked();

alter table private.shop_price_products enable row level security;
alter table private.shop_price_competitors enable row level security;
alter table private.shop_price_events enable row level security;
revoke all on private.shop_price_products, private.shop_price_competitors, private.shop_price_events
  from public, anon, authenticated;

create function private.shop_price_can() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.current_profile_is_active(), false)
    and (coalesce(public.erp_sales_can('write'), false)
      or coalesce(team_desk.can_receive(auth.uid(), 'shipping'), false))
$$;

create function private.shop_price_guard() returns void
language plpgsql stable set search_path='' as $$
begin
  if not private.shop_price_can() then raise exception using errcode = '42501', message = 'ERP_FORBIDDEN'; end if;
end $$;

create function private.shop_price_today() returns date
language sql stable set search_path='' as $$ select (now() at time zone 'Asia/Seoul')::date $$;

-- 정수 문자열만 읽는다. 공란은 null, 읽을 수 없으면 예외다.
create function private.shop_price_won(p_value text) returns integer
language plpgsql immutable set search_path='' as $$
begin
  if p_value is null or p_value = '' then return null; end if;
  if p_value !~ '^[0-9]{1,9}$' then raise exception 'ERP_INVALID_INPUT'; end if;
  return p_value::integer;
end $$;

create function private.shop_price_day(p_value text) returns date
language plpgsql stable set search_path='' as $$
begin
  if p_value is null or p_value = '' then return null; end if;
  if p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or p_value::date > private.shop_price_today()
  then raise exception 'ERP_INVALID_INPUT'; end if;
  return p_value::date;
exception when datetime_field_overflow or invalid_datetime_format then raise exception 'ERP_INVALID_INPUT';
end $$;

-- 화면의 marginUnits, basisOf와 같은 결과여야 한다(tests/erp-shop-price-isolated.mjs).
create function private.shop_price_margin(p_price integer, p_cost integer, p_extra integer, p_fee integer) returns numeric
language sql immutable set search_path='' as $$
  select (p_price::numeric * (100000 - p_fee) - (p_cost::numeric + p_extra) * 100000) / 100000
$$;

create function private.shop_price_basis(p_product_no text, p_today date) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id', c.id, 'store_name', c.store_name, 'url', c.url, 'price', c.price,
    'shipping_fee', c.shipping_fee, 'checked_at', c.checked_at)
  from private.shop_price_competitors c
  where c.product_no = p_product_no and c.same_pack and p_today - (c.checked_at at time zone 'Asia/Seoul')::date < 14
  order by c.price + c.shipping_fee, c.price, c.checked_at desc, c.id limit 1
$$;

create function private.shop_price_row(p_product_no text) returns jsonb
language sql stable set search_path='' as $$
  select to_jsonb(p) - array['updated_by','updated_at','listed_at'] || jsonb_build_object(
    'competitors', coalesce((select jsonb_agg(to_jsonb(c) - 'product_no' order by c.price + c.shipping_fee, c.price, c.id)
      from private.shop_price_competitors c where c.product_no = p.product_no), '[]'::jsonb))
  from private.shop_price_products p where p.product_no = p_product_no
$$;

-- p_from에서 p_to와 다른 값만 남긴다.
create function private.shop_price_changed(p_from jsonb, p_to jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(jsonb_object_agg(f.key, f.value), '{}'::jsonb)
  from jsonb_each(p_from) f where f.value is distinct from p_to->f.key
$$;

create function private.shop_price_pick(p_row jsonb, p_keys text[]) returns jsonb
language sql immutable set search_path='' as $$ select jsonb_object_agg(k, p_row->k) from unnest(p_keys) k $$;

create function private.shop_price_log(p_product_no text, p_kind text, p_before jsonb, p_after jsonb, p_reason text)
returns void language sql set search_path='' as $$
  insert into private.shop_price_events(product_no, kind, before_data, after_data, reason, occurred_on, recorded_by)
  values (p_product_no, p_kind, p_before, p_after, p_reason, private.shop_price_today(), auth.uid())
$$;

-- 상품 행을 잠그고 화면이 본 값이 최신인지 확인한다.
create function private.shop_price_lock(p_product_no text, p_revision integer) returns private.shop_price_products
language plpgsql set search_path='' as $$
declare v private.shop_price_products;
begin
  select * into v from private.shop_price_products where product_no = p_product_no for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if p_revision is distinct from v.revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  return v;
end $$;

create function private.shop_price_touch(p_product_no text) returns jsonb
language sql set search_path='' as $$
  update private.shop_price_products set revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where product_no = p_product_no;
  select private.shop_price_row(p_product_no)
$$;

create function public.shop_price_access() returns boolean
language sql stable security definer set search_path='' as $$ select private.shop_price_can() $$;

create function public.shop_price_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.shop_price_guard();
  return jsonb_build_object('today', private.shop_price_today(),
    'listed_at', (select max(listed_at) from private.shop_price_products),
    'items', coalesce((select jsonb_agg(private.shop_price_row(p.product_no) order by p.name, p.product_no)
      from private.shop_price_products p), '[]'::jsonb));
end $$;

create function public.shop_price_detail(p_product_no text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_row jsonb;
begin
  perform private.shop_price_guard();
  v_row := private.shop_price_row(p_product_no);
  if v_row is null then raise exception 'ERP_NOT_FOUND'; end if;
  return jsonb_build_object('product', v_row, 'events', coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'before', e.before_data, 'after', e.after_data,
      'detail', e.detail, 'occurred_on', e.occurred_on, 'reason', e.reason, 'recorded_at', e.recorded_at,
      'recorded_by', u.display_name) order by e.seq desc)
    from private.shop_price_events e join public.profiles u on u.id = e.recorded_by
    where e.product_no = p_product_no), '[]'::jsonb));
end $$;

create function public.shop_price_save(p_product_no text, p_revision integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v private.shop_price_products;
  v_old jsonb;
  v_new jsonb;
  v_keys text[] := array['cost','cost_source','cost_on','extra_cost','fee_rate','shipping_check','search_query','memo'];
begin
  perform private.shop_price_guard();
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 20000 or not p_data ?& v_keys
    or jsonb_typeof(p_data->'shipping_check') is distinct from 'boolean' then raise exception 'ERP_INVALID_INPUT'; end if;
  v := private.shop_price_lock(p_product_no, p_revision);
  v_old := private.shop_price_pick(to_jsonb(v), v_keys);
  v.cost := private.shop_price_won(p_data->>'cost');
  v.cost_source := btrim(coalesce(p_data->>'cost_source', ''));
  v.cost_on := private.shop_price_day(p_data->>'cost_on');
  v.extra_cost := private.shop_price_won(p_data->>'extra_cost');
  v.fee_rate := private.shop_price_won(p_data->>'fee_rate');
  v.shipping_check := (p_data->>'shipping_check')::boolean;
  v.search_query := btrim(coalesce(p_data->>'search_query', ''));
  v.memo := btrim(coalesce(p_data->>'memo', ''));
  if (v.cost is null, v.cost_source = '', v.cost_on is null) not in ((true, true, true), (false, false, false))
  then raise exception 'ERP_SHOP_COST_BASIS'; end if;
  if v.cost not between 1 and 100000000 or v.extra_cost is null or v.extra_cost > 100000000
    or v.fee_rate is null or v.fee_rate > 50000 or length(v.cost_source) > 200
    or length(v.search_query) > 200 or length(v.memo) > 4000 then raise exception 'ERP_INVALID_INPUT'; end if;
  v_new := private.shop_price_pick(to_jsonb(v), v_keys);
  if v_new = v_old then return private.shop_price_row(p_product_no); end if;
  update private.shop_price_products set cost = v.cost, cost_source = v.cost_source, cost_on = v.cost_on,
    extra_cost = v.extra_cost, fee_rate = v.fee_rate, shipping_check = v.shipping_check,
    search_query = v.search_query, memo = v.memo where product_no = p_product_no;
  perform private.shop_price_log(p_product_no, 'edit', private.shop_price_changed(v_old, v_new),
    private.shop_price_changed(v_new, v_old), '');
  return private.shop_price_touch(p_product_no);
end $$;

-- p_data가 null이면 후보를 지운다. 지운 값은 이력에 남는다.
create function public.shop_price_save_competitor(p_product_no text, p_revision integer, p_id uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v private.shop_price_competitors;
  v_old private.shop_price_competitors;
  v_error text;
begin
  perform private.shop_price_guard();
  if p_id is null or octet_length(p_data::text) > 10000 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform private.shop_price_lock(p_product_no, p_revision);
  select * into v_old from private.shop_price_competitors where id = p_id;
  if v_old.product_no <> p_product_no then raise exception 'ERP_INVALID_INPUT'; end if;
  if p_data is null or jsonb_typeof(p_data) = 'null' then
    if v_old.id is null then raise exception 'ERP_NOT_FOUND'; end if;
    delete from private.shop_price_competitors where id = p_id;
    perform private.shop_price_log(p_product_no, 'competitor', to_jsonb(v_old) - 'product_no', null, '');
    return private.shop_price_touch(p_product_no);
  end if;
  if jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data->'same_pack') is distinct from 'boolean'
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v.id := p_id;
  v.product_no := p_product_no;
  v.store_name := btrim(coalesce(p_data->>'store_name', ''));
  v.url := btrim(coalesce(p_data->>'url', ''));
  v.price := private.shop_price_won(p_data->>'price');
  v.shipping_fee := private.shop_price_won(p_data->>'shipping_fee');
  v.same_pack := (p_data->>'same_pack')::boolean;
  v.memo := btrim(coalesce(p_data->>'memo', ''));
  begin v.checked_at := (p_data->>'checked_at')::timestamptz;
  exception when datetime_field_overflow or invalid_datetime_format or invalid_text_representation
    then raise exception 'ERP_INVALID_INPUT'; end;
  v_error := private.shop_price_url_error(v.url);
  if v_error <> '' then raise exception '%', v_error; end if;
  if length(v.store_name) not between 1 and 200 or v.price is null or v.price not between 1 and 100000000
    or v.shipping_fee is null or v.shipping_fee > 100000000 or length(v.memo) > 1000
    or v.checked_at is null or not isfinite(v.checked_at) or v.checked_at > now() + interval '5 minutes'
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if v is not distinct from v_old then return private.shop_price_row(p_product_no); end if;
  insert into private.shop_price_competitors select v.* on conflict (id) do update set store_name = excluded.store_name,
    url = excluded.url, price = excluded.price, shipping_fee = excluded.shipping_fee, same_pack = excluded.same_pack,
    checked_at = excluded.checked_at, memo = excluded.memo;
  perform private.shop_price_log(p_product_no, 'competitor',
    case when v_old.id is not null then to_jsonb(v_old) - 'product_no' end, to_jsonb(v) - 'product_no', '');
  return private.shop_price_touch(p_product_no);
end $$;

-- 사람이 네이버에서 저장한 값을 남긴다. 마진과 기준 경쟁사는 화면이 보낸 값이 아니라 서버가 계산한다.
create function public.shop_price_record_applied(p_id uuid, p_product_no text, p_revision integer, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v private.shop_price_products;
  v_saved private.shop_price_events;
  v_price integer;
  v_fee integer;
  v_on date;
  v_reason text := btrim(coalesce(p_data->>'reason', ''));
  v_corrects text := nullif(p_data->>'corrects', '');
begin
  perform private.shop_price_guard();
  if p_id is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'ERP_INVALID_INPUT'; end if;
  v_price := private.shop_price_won(p_data->>'price');
  v_fee := private.shop_price_won(p_data->>'shipping_fee');
  v_on := private.shop_price_day(p_data->>'applied_on');
  if v_price is null or v_price not between 1 and 100000000 or v_fee is null or v_fee > 100000000 or v_on is null
    or length(v_reason) not between 1 and 500 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform 1 from private.shop_price_products where product_no = p_product_no for update;
  select * into v_saved from private.shop_price_events where id = p_id;
  if found then
    if v_saved.kind <> 'applied' or v_saved.product_no is distinct from p_product_no or v_saved.occurred_on <> v_on
      or v_saved.reason <> v_reason or v_saved.detail->>'corrects' is distinct from v_corrects
      or v_saved.after_data <> jsonb_build_object('price', v_price, 'shipping_fee', v_fee)
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.shop_price_row(p_product_no);
  end if;
  v := private.shop_price_lock(p_product_no, p_revision);
  if v_corrects is not null and v_corrects is distinct from (select e.id::text from private.shop_price_events e
    where e.product_no = p_product_no and e.kind = 'applied' order by e.seq desc limit 1)
  then raise exception 'ERP_SHOP_CORRECT_LATEST'; end if;
  insert into private.shop_price_events(id, product_no, kind, before_data, after_data, detail, occurred_on, reason, recorded_by)
  values (p_id, p_product_no, 'applied', jsonb_build_object('price', v.price, 'shipping_fee', v.shipping_fee),
    jsonb_build_object('price', v_price, 'shipping_fee', v_fee),
    jsonb_build_object('cost', v.cost, 'extra_cost', v.extra_cost, 'fee_rate', v.fee_rate, 'corrects', v_corrects,
      'basis', private.shop_price_basis(p_product_no, private.shop_price_today()),
      'margin', case when v.cost is not null and not v.has_options
        then private.shop_price_margin(v_price, v.cost, v.extra_cost, v.fee_rate) end),
    v_on, v_reason, auth.uid());
  update private.shop_price_products set price = v_price, shipping_fee = v_fee where product_no = p_product_no;
  return private.shop_price_touch(p_product_no);
end $$;

-- 가져오기 두 종류는 p_token 없이 부르면 미리보기만 돌려준다. 저장할 때 다시 계산한 결과가
-- 미리보기와 다르면 멈춘다. 한 트랜잭션이라 전부 반영되거나 전부 취소된다.
create function public.shop_price_import(p_rows jsonb, p_token text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_item jsonb;
  v private.shop_price_products;
  v_found private.shop_price_products;
  v_old jsonb;
  v_new jsonb;
  v_rows jsonb[] := '{}';
  v_values jsonb[] := '{}';
  v_seen text[] := '{}';
  v_applied jsonb;
  v_missing integer;
  v_token text;
  v_keys text[] := array['product_no','name','brand','sale_status','display_status','list_price','price',
    'shipping_type','shipping_fee','has_options'];
begin
  perform private.shop_price_guard();
  if jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text) > 4000000 then raise exception 'ERP_INVALID_INPUT'; end if;
  if jsonb_array_length(p_rows) not between 1 and 3000 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('private.shop_price_products', 0));
  for v_item in select r.value from jsonb_array_elements(p_rows) with ordinality r(value, n) order by r.n loop
    v := null;
    begin
      if jsonb_typeof(v_item->'has_options') is distinct from 'boolean' then raise exception 'ERP_INVALID_INPUT'; end if;
      v.product_no := v_item->>'product_no';
      v.name := btrim(coalesce(v_item->>'name', ''));
      v.brand := btrim(coalesce(v_item->>'brand', ''));
      v.sale_status := btrim(coalesce(v_item->>'sale_status', ''));
      v.display_status := btrim(coalesce(v_item->>'display_status', ''));
      v.list_price := private.shop_price_won(v_item->>'list_price');
      v.price := private.shop_price_won(v_item->>'price');
      v.shipping_type := btrim(coalesce(v_item->>'shipping_type', ''));
      v.shipping_fee := private.shop_price_won(v_item->>'shipping_fee');
      v.has_options := (v_item->>'has_options')::boolean;
      if v.product_no is null or v.product_no !~ '^[0-9]{1,20}$' or length(v.name) not between 1 and 300 or length(v.brand) > 200
        or length(v.sale_status) not between 1 and 50 or length(v.display_status) > 50 or length(v.shipping_type) > 50
        or v.list_price is null or v.list_price not between 1 and 100000000
        or v.price is null or v.price not between 1 and 100000000 or v.shipping_fee > 100000000
      then raise exception 'ERP_INVALID_INPUT'; end if;
      if v.product_no = any(v_seen) then raise exception 'ERP_SHOP_DUPLICATE_ROW'; end if;
    exception when raise_exception then
      v_rows := array_append(v_rows, jsonb_build_object('status', 'error', 'error', sqlerrm));
      continue;
    end;
    v_seen := array_append(v_seen, v.product_no);
    v_new := private.shop_price_pick(to_jsonb(v), v_keys);
    v_values := array_append(v_values, v_new);
    select * into v_found from private.shop_price_products where product_no = v.product_no for update;
    if not found then v_rows := array_append(v_rows, '{"status":"new"}'); continue; end if;
    v_old := private.shop_price_pick(to_jsonb(v_found), v_keys);
    if v_old = v_new then v_rows := array_append(v_rows, '{"status":"same"}'); continue; end if;
    -- 반영 기록보다 오래된 파일을 올리면 현재가가 되돌아가므로 미리보기에서 알린다.
    v_applied := (select e.after_data || jsonb_build_object('on', e.occurred_on) from private.shop_price_events e
      where e.product_no = v.product_no and e.kind = 'applied' order by e.seq desc limit 1);
    if v_new @> (v_applied - 'on') then v_applied := null; end if;
    v_rows := array_append(v_rows, jsonb_build_object('status', 'changed',
      'before', private.shop_price_changed(v_old, v_new), 'applied', v_applied));
  end loop;
  select count(*) into v_missing from private.shop_price_products where not product_no = any(v_seen);
  v_token := md5(p_rows::text || to_jsonb(v_rows)::text || v_missing);
  if p_token is not null then
    if cardinality(v_seen) <> cardinality(v_rows) then raise exception 'ERP_SHOP_IMPORT_INVALID'; end if;
    if p_token <> v_token then raise exception using errcode = '40001', message = 'ERP_SHOP_PREVIEW_STALE'; end if;
    for i in 1 .. cardinality(v_rows) loop
      v := jsonb_populate_record(null::private.shop_price_products, v_values[i]);
      if v_rows[i]->>'status' = 'new' then
        insert into private.shop_price_products(product_no, name, brand, sale_status, display_status, list_price, price,
          shipping_type, shipping_fee, has_options, updated_by)
        values (v.product_no, v.name, v.brand, v.sale_status, v.display_status, v.list_price, v.price,
          v.shipping_type, v.shipping_fee, v.has_options, auth.uid());
        perform private.shop_price_log(v.product_no, 'import', null, v_values[i], '');
        continue;
      end if;
      update private.shop_price_products set name = v.name, brand = v.brand, sale_status = v.sale_status,
        display_status = v.display_status, list_price = v.list_price, price = v.price, shipping_type = v.shipping_type,
        shipping_fee = v.shipping_fee, has_options = v.has_options, in_list = true, listed_at = now()
      where product_no = v.product_no;
      if v_rows[i]->>'status' = 'changed' then
        perform private.shop_price_log(v.product_no, 'import', v_rows[i]->'before',
          private.shop_price_pick(v_values[i], array(select jsonb_object_keys(v_rows[i]->'before'))), '');
        perform private.shop_price_touch(v.product_no);
      end if;
    end loop;
    update private.shop_price_products set in_list = false where in_list and not product_no = any(v_seen);
  end if;
  return jsonb_build_object('committed', p_token is not null, 'token', v_token, 'missing', v_missing, 'rows', to_jsonb(v_rows));
end $$;

create function public.shop_price_import_costs(p_rows jsonb, p_token text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_item jsonb;
  v private.shop_price_products;
  v_cost integer;
  v_on date;
  v_source text;
  v_old jsonb;
  v_new jsonb;
  v_rows jsonb[] := '{}';
  v_values jsonb[] := '{}';
  v_seen text[] := '{}';
  v_token text;
  v_keys text[] := array['cost','cost_source','cost_on'];
begin
  perform private.shop_price_guard();
  if jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text) > 2000000 then raise exception 'ERP_INVALID_INPUT'; end if;
  if jsonb_array_length(p_rows) not between 1 and 3000 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('private.shop_price_products', 0));
  for v_item in select r.value from jsonb_array_elements(p_rows) with ordinality r(value, n) order by r.n loop
    begin
      v_cost := private.shop_price_won(v_item->>'cost');
      v_on := private.shop_price_day(v_item->>'cost_on');
      v_source := btrim(coalesce(v_item->>'cost_source', ''));
      if v_cost is null or v_cost not between 1 and 100000000 or v_on is null or length(v_source) not between 1 and 200
      then raise exception 'ERP_INVALID_INPUT'; end if;
      select * into v from private.shop_price_products where product_no = v_item->>'product_no' for update;
      if not found then raise exception 'ERP_SHOP_UNKNOWN_PRODUCT'; end if;
      if v.product_no = any(v_seen) then raise exception 'ERP_SHOP_DUPLICATE_ROW'; end if;
    exception when raise_exception then
      v_rows := array_append(v_rows, jsonb_build_object('status', 'error', 'error', sqlerrm));
      continue;
    end;
    v_seen := array_append(v_seen, v.product_no);
    v_old := private.shop_price_pick(to_jsonb(v), v_keys);
    v_new := jsonb_build_object('cost', v_cost, 'cost_source', v_source, 'cost_on', v_on);
    v_values := array_append(v_values, v_new);
    v_rows := array_append(v_rows, jsonb_build_object('name', v.name, 'before', v_old, 'status',
      case when v_old = v_new then 'same' when v.cost is null then 'new' else 'changed' end));
  end loop;
  v_token := md5(p_rows::text || to_jsonb(v_rows)::text);
  if p_token is not null then
    if cardinality(v_seen) <> cardinality(v_rows) then raise exception 'ERP_SHOP_IMPORT_INVALID'; end if;
    if p_token <> v_token then raise exception using errcode = '40001', message = 'ERP_SHOP_PREVIEW_STALE'; end if;
    for i in 1 .. cardinality(v_rows) loop
      if v_rows[i]->>'status' = 'same' then continue; end if;
      v_old := v_rows[i]->'before';
      update private.shop_price_products set cost = (v_values[i]->>'cost')::integer, cost_source = v_values[i]->>'cost_source',
        cost_on = (v_values[i]->>'cost_on')::date where product_no = v_seen[i];
      perform private.shop_price_log(v_seen[i], 'edit', private.shop_price_changed(v_old, v_values[i]),
        private.shop_price_changed(v_values[i], v_old), '매입가 일괄 입력');
      perform private.shop_price_touch(v_seen[i]);
    end loop;
  end if;
  return jsonb_build_object('committed', p_token is not null, 'token', v_token, 'rows', to_jsonb(v_rows));
end $$;

revoke all on function private.shop_price_url_error(text), private.shop_price_events_locked(), private.shop_price_can(),
  private.shop_price_guard(), private.shop_price_today(), private.shop_price_won(text), private.shop_price_day(text),
  private.shop_price_margin(integer, integer, integer, integer), private.shop_price_basis(text, date),
  private.shop_price_row(text), private.shop_price_changed(jsonb, jsonb), private.shop_price_pick(jsonb, text[]),
  private.shop_price_log(text, text, jsonb, jsonb, text), private.shop_price_lock(text, integer),
  private.shop_price_touch(text) from public, anon, authenticated;
revoke all on function public.shop_price_access(), public.shop_price_list(), public.shop_price_detail(text),
  public.shop_price_save(text, integer, jsonb), public.shop_price_save_competitor(text, integer, uuid, jsonb),
  public.shop_price_record_applied(uuid, text, integer, jsonb), public.shop_price_import(jsonb, text),
  public.shop_price_import_costs(jsonb, text) from public, anon, authenticated;
grant execute on function public.shop_price_access(), public.shop_price_list(), public.shop_price_detail(text),
  public.shop_price_save(text, integer, jsonb), public.shop_price_save_competitor(text, integer, uuid, jsonb),
  public.shop_price_record_applied(uuid, text, integer, jsonb), public.shop_price_import(jsonb, text),
  public.shop_price_import_costs(jsonb, text) to authenticated;
notify pgrst, 'reload schema';
commit;
