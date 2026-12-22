begin;

-- The workspace has its own revision. Saving it never changes CRM or activity rows.
create table private.erp_parent_materials (
  prospect_id uuid primary key references private.erp_parent_prospects(id),
  revision integer not null default 0 check (revision >= 0),
  draft jsonb not null default '{}',
  documents jsonb not null default '[]'
);
alter table private.erp_parent_materials enable row level security;
revoke all on private.erp_parent_materials from public, anon, authenticated;

create function public.erp_sales_parent_materials(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  perform private.erp_sales_guard('read');
  select jsonb_build_object('revision', coalesce(m.revision, 0),
    'draft', coalesce(m.draft, '{}'), 'documents', coalesce(m.documents, '[]'))
  into v_result from private.erp_parent_prospects p
  left join private.erp_parent_materials m on m.prospect_id = p.id
  where p.id = p_id and p.organization_key = 'taejang';
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  return v_result;
end $$;

create function public.erp_sales_parent_save_materials(
  p_id uuid, p_revision integer, p_draft jsonb, p_document jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_row private.erp_parent_materials;
  v_draft jsonb;
  v_url text := coalesce(p_document->>'url', '');
begin
  perform private.erp_sales_guard('write');
  if p_revision is null or p_revision < 0 or p_draft is null
    or octet_length(p_draft::text) > 2048 or octet_length(p_document::text) > 32768
  then raise exception 'ERP_INVALID_INPUT'; end if;

  -- Validate both the editable draft and the document's immutable snapshot.
  foreach v_draft in array array[p_draft, p_document->'draft'] loop
    continue when v_draft is null or v_draft = '{}'::jsonb;
    if jsonb_typeof(v_draft) <> 'object' then raise exception 'ERP_INVALID_INPUT'; end if;
    if v_draft - array['template','year','people','share','fee'] <> '{}'
      or jsonb_typeof(v_draft->'template') is distinct from 'string'
      or length(v_draft->>'template') > 120
      or not (v_draft ?& array['year','people','share','fee'])
      or exists (select from jsonb_each(v_draft) where key <> 'template'
        and jsonb_typeof(value) not in ('number','null'))
    then raise exception 'ERP_INVALID_INPUT'; end if;
    if (v_draft->>'year')::numeric not between 2000 and 2100
      or (v_draft->>'people')::numeric not between 0 and 99999
      or (v_draft->>'share')::numeric not between 0 and 100
      or (v_draft->>'fee')::numeric not between 0 and 9999999
      or exists (select from jsonb_each_text(v_draft - 'template')
        where value::numeric <> round(value::numeric, case when key = 'share' then 2 else 0 end))
    then raise exception 'ERP_INVALID_INPUT'; end if;
  end loop;

  if p_document is not null then
    if jsonb_typeof(p_document) <> 'object' then raise exception 'ERP_INVALID_INPUT'; end if;
    if p_document - array['id','direction','name','version','date','url','notes','draft'] <> '{}'
      or not (p_document ?& array['id','direction','name','version','date','notes','draft'])
      or exists (select from jsonb_each(p_document - 'draft') where jsonb_typeof(value) <> 'string'
        and not (key = 'url' and value = 'null'::jsonb))
      or (p_document->>'id') !~ '^[a-zA-Z0-9_-]{1,128}$'
      or (p_document->>'direction') not in ('sent','received','prepared')
      or (p_document->>'name') !~ '[^[:space:]]' or length(p_document->>'name') > 200
      or length(p_document->>'version') > 60 or length(p_document->>'notes') > 2000
      or (p_document->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or length(v_url) > 2048
      or (v_url <> '' and v_url !~* '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]\\]*)?$')
    then raise exception 'ERP_INVALID_INPUT'; end if;
    begin
      perform (p_document->>'date')::date;
    exception when data_exception then raise exception 'ERP_INVALID_INPUT';
    end;
  end if;

  perform 1 from private.erp_parent_prospects where id = p_id and organization_key = 'taejang';
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  insert into private.erp_parent_materials(prospect_id) values(p_id) on conflict do nothing;
  select * into strict v_row from private.erp_parent_materials where prospect_id = p_id for update;
  if v_row.revision <> p_revision then
    raise exception using errcode='40001', message='ERP_REVISION_CONFLICT';
  end if;
  if p_document is not null and exists (select from jsonb_array_elements(v_row.documents)
    where value->>'id' = p_document->>'id') then raise exception 'ERP_REQUEST_REUSE'; end if;

  update private.erp_parent_materials set revision = revision + 1, draft = p_draft,
    documents = case when p_document is null then documents else jsonb_build_array(p_document) || documents end
  where prospect_id = p_id returning * into v_row;
  perform private.erp_sales_history('parent_materials', p_id, 'update', null,
    jsonb_build_object('revision', v_row.revision, 'direction', p_document->>'direction'));
  return to_jsonb(v_row) - 'prospect_id';
end $$;

revoke all on function public.erp_sales_parent_materials(uuid),
  public.erp_sales_parent_save_materials(uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.erp_sales_parent_materials(uuid),
  public.erp_sales_parent_save_materials(uuid,integer,jsonb,jsonb) to authenticated;

commit;
