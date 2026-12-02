begin;

create table logistics_private.storage_items (
  id uuid primary key,
  customer_id uuid not null references logistics_private.customers(id),
  item_name text not null check (length(btrim(item_name)) between 1 and 120),
  quantity integer not null check (quantity between 1 and 1000000),
  shelf text not null check (length(btrim(shelf)) between 1 and 80),
  started_on date not null,
  expected_on date check (expected_on >= started_on),
  note text not null default '' check (length(note) <= 500),
  revision bigint not null default 1,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  released_by uuid references public.profiles(id),
  released_at timestamptz,
  check ((released_at is null) = (released_by is null))
);
create index logistics_storage_order
  on logistics_private.storage_items(released_at desc, started_on desc, id desc);

alter table logistics_private.storage_items enable row level security;
revoke all on logistics_private.storage_items from public, anon, authenticated;

create function logistics_private.read_storage(p_released boolean, p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  items jsonb;
begin
  perform logistics_private.assert_access();
  if p_released is null or p_page is null or p_page not between 0 and 100000 then
    raise exception 'LOGISTICS_INVALID';
  end if;

  select coalesce(jsonb_agg(to_jsonb(item) order by item.released_at desc, item.started_on desc, item.id desc), '[]'::jsonb)
    into items
    from (
      select s.id, s.customer_id, c.name as customer_name, s.item_name, s.quantity,
        s.shelf, s.started_on, s.expected_on, s.note, s.revision, s.released_at
      from logistics_private.storage_items s
      join logistics_private.customers c on c.id = s.customer_id
      where (s.released_at is not null) = p_released
      order by s.released_at desc, s.started_on desc, s.id desc
      limit 51 offset p_page * 50
    ) item;
  return jsonb_build_object('items', items - 50, 'more', jsonb_array_length(items) > 50);
end $$;

create function logistics_private.mutate_storage(p_request_id uuid, p_action text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := logistics_private.assert_access();
  prior logistics_private.audit%rowtype;
  saved logistics_private.storage_items%rowtype;
  item_id uuid;
  customer uuid;
  new_name text;
  new_quantity integer;
  new_shelf text;
  started date;
  expected date;
  new_note text;
  expected_revision bigint;
  result jsonb;
begin
  if p_request_id is null or p_action is null or p_action not in ('storage.save', 'storage.release')
    or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text) > 8000 then
    raise exception 'LOGISTICS_INVALID';
  end if;

  -- Use the workspace request lock and audit so cross-endpoint request IDs stay unique.
  perform pg_advisory_xact_lock(hashtextextended('logistics:' || p_request_id::text, 0));
  select * into prior from logistics_private.audit where request_id = p_request_id;
  if found then
    if prior.actor_id <> actor or prior.action <> p_action or prior.payload <> p_payload then
      raise exception 'LOGISTICS_REQUEST_REUSE';
    end if;
    return prior.result;
  end if;

  item_id := nullif(p_payload->>'id', '')::uuid;
  if item_id is not null then
    expected_revision := logistics_private.whole(p_payload->'revision', 1);
  end if;

  if p_action = 'storage.save' then
    customer := nullif(p_payload->>'customerId', '')::uuid;
    if not exists (select 1 from logistics_private.customers where id = customer) then
      raise exception 'LOGISTICS_CUSTOMER';
    end if;
    new_name := btrim(p_payload->>'itemName');
    new_quantity := logistics_private.whole(p_payload->'quantity', 1, 1000000);
    new_shelf := btrim(p_payload->>'shelf');
    new_note := btrim(coalesce(p_payload->>'note', ''));
    if coalesce(p_payload->>'startedOn', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(p_payload->>'expectedOn', '') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' then
      raise exception 'LOGISTICS_INVALID';
    end if;
    started := (p_payload->>'startedOn')::date;
    expected := nullif(p_payload->>'expectedOn', '')::date;
    if started > (now() at time zone 'Asia/Seoul')::date then
      raise exception 'LOGISTICS_INVALID';
    end if;

    if item_id is null then
      insert into logistics_private.storage_items
        (id, customer_id, item_name, quantity, shelf, started_on, expected_on, note, created_by)
        values (p_request_id, customer, new_name, new_quantity, new_shelf, started, expected, new_note, actor)
        returning * into saved;
    else
      update logistics_private.storage_items as s
        set customer_id = customer, item_name = new_name, quantity = new_quantity, shelf = new_shelf,
          started_on = started, expected_on = expected, note = new_note, revision = s.revision + 1
        where s.id = item_id and s.revision = expected_revision and s.released_at is null
        returning * into saved;
    end if;
  else
    if item_id is null then raise exception 'LOGISTICS_INVALID'; end if;
    update logistics_private.storage_items as s
      set released_at = now(), released_by = actor, revision = s.revision + 1
      where s.id = item_id and s.revision = expected_revision and s.released_at is null
      returning * into saved;
  end if;

  if saved.id is null then raise exception 'LOGISTICS_CONFLICT'; end if;
  result := jsonb_build_object('id', saved.id, 'revision', saved.revision);
  insert into logistics_private.audit(request_id, actor_id, action, payload, result)
    values (p_request_id, actor, p_action, p_payload, result);
  return result;
exception
  when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'LOGISTICS_INVALID' using errcode='22023';
end $$;

create function public.get_logistics_storage(p_released boolean default false, p_page integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  select logistics_private.read_storage(p_released, p_page)
$$;

create function public.mutate_logistics_storage(p_request_id uuid, p_action text, p_payload jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select logistics_private.mutate_storage(p_request_id, p_action, p_payload)
$$;

revoke all on function
  logistics_private.read_storage(boolean, integer), logistics_private.mutate_storage(uuid, text, jsonb),
  public.get_logistics_storage(boolean, integer), public.mutate_logistics_storage(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function
  logistics_private.read_storage(boolean, integer), logistics_private.mutate_storage(uuid, text, jsonb),
  public.get_logistics_storage(boolean, integer), public.mutate_logistics_storage(uuid, text, jsonb)
  to authenticated;

commit;
