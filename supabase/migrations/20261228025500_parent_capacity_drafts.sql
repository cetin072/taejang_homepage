-- One version chain per authenticated account. No write to monthly records.
create table public.parent_capacity_drafts (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  revision integer not null check (revision > 0),
  doc jsonb not null check (
    jsonb_typeof(doc) = 'object' and doc ?& array['added','changes','settings']
    and jsonb_typeof(doc->'added') = 'array'
    and jsonb_typeof(doc->'changes') = 'object'
    and jsonb_typeof(doc->'settings') = 'object'
    and octet_length(doc::text) <= 524288
  ),
  saved_at timestamptz not null default now(),
  primary key (profile_id, revision)
);
alter table public.parent_capacity_drafts enable row level security;
revoke all on public.parent_capacity_drafts from public, anon, authenticated;

create function public.monthly_client_documents_equity_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  return coalesce((select jsonb_build_object('revision',revision,'doc',doc,'saved_at',saved_at)
    from public.parent_capacity_drafts where profile_id=actor order by revision desc limit 1),
    jsonb_build_object('revision',0,'doc',null));
end;
$$;

create function public.monthly_client_documents_equity_save(p_expected_revision integer, p_doc jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null or public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  -- Only the immediate next version may be inserted. The PK arbitrates concurrent saves.
  insert into public.parent_capacity_drafts(profile_id,revision,doc)
    select actor,p_expected_revision+1,p_doc
    where p_expected_revision = coalesce((select max(revision) from public.parent_capacity_drafts where profile_id=actor),0)
    on conflict do nothing
    returning jsonb_build_object('revision',revision,'saved_at',saved_at) into result;
  return coalesce(result,jsonb_build_object('conflict',true));
end;
$$;
revoke all on function public.monthly_client_documents_equity_get(), public.monthly_client_documents_equity_save(integer,jsonb) from public,anon,authenticated;
grant execute on function public.monthly_client_documents_equity_get(), public.monthly_client_documents_equity_save(integer,jsonb) to authenticated;
