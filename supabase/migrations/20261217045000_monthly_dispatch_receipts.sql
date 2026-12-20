begin;

-- Do not repurpose the legacy notice/result state machine.
create table private.monthly_dispatch_receipts (
  set_id uuid not null references public.monthly_client_document_sets(id),
  revision integer not null,
  company_id text not null,
  step integer not null check (step between 1 and 3),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  sent_at timestamptz not null default now(),
  sent_by uuid not null,
  primary key (set_id,revision,company_id,step)
);
alter table private.monthly_dispatch_receipts enable row level security;
revoke all on private.monthly_dispatch_receipts from public,anon,authenticated;

-- Only the first two sent PDFs go into the existing private bucket.
-- No object replacement or deletion is granted. Evidence stays on the device.
create function private.monthly_sent_path_allowed(path text, writing boolean)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and public.private_actor_can('monthly_client_documents.manage')
    and path ~ '^sent/[0-9]{4}-[0-9]{2}/[a-z0-9-]+/[0-9]+/[12]/[0-9a-f]{64}[.]pdf$'
    and exists (
      select from public.monthly_client_document_sets s
      where s.year::text||'-'||lpad(s.month::text,2,'0')=split_part(path,'/',2)
        and s.payload->'companies' @> jsonb_build_array(jsonb_build_object('id',split_part(path,'/',3),'enabled',true))
        and s.status='confirmed' and s.revision::text=split_part(path,'/',4)
        and (not writing or not exists (
          select from private.monthly_dispatch_receipts d where d.set_id=s.id and d.revision=s.revision
            and d.company_id=split_part(path,'/',3) and d.step::text=split_part(path,'/',5)
        ))
    )
$$;
revoke all on function private.monthly_sent_path_allowed(text,boolean) from public,anon,authenticated;
grant execute on function private.monthly_sent_path_allowed(text,boolean) to authenticated;
create policy monthly_sent_insert on storage.objects for insert to authenticated
  with check (bucket_id='monthly-client-documents' and private.monthly_sent_path_allowed(name,true));
create policy monthly_sent_read on storage.objects for select to authenticated
  using (bucket_id='monthly-client-documents' and private.monthly_sent_path_allowed(name,false));

create function public.monthly_dispatch_status(p_year integer,p_month integer,p_expected_revision integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  return (select jsonb_build_object('receipts',coalesce(jsonb_agg(jsonb_build_object(
    'company',d.company_id,'step',d.step,'digest',d.digest,'sent',d.sent_at
    ) order by d.company_id,d.step) filter(where d.step is not null),'[]'::jsonb))
    from public.monthly_client_document_sets s left join private.monthly_dispatch_receipts d
      on s.id=d.set_id and d.revision=s.revision
    where s.year=p_year and s.month=p_month and s.status='confirmed' and s.revision=p_expected_revision
    group by s.id);
end $$;

create function public.monthly_dispatch_complete(p_year integer,p_month integer,p_expected_revision integer,
  p_company text,p_step integer,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
declare s public.monthly_client_document_sets; path text;
begin
  if auth.uid() is null or public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  select * into s from public.monthly_client_document_sets where year=p_year and month=p_month for update;
  if not found or s.status<>'confirmed' or s.revision is distinct from p_expected_revision
    or not (s.payload->'companies' @> jsonb_build_array(jsonb_build_object('id',p_company,'enabled',true)))
    or p_company !~ '^[a-z0-9-]+$' or p_step not between 1 and 3 or p_digest !~ '^[0-9a-f]{64}$'
    then raise exception 'DISPATCH_UNAVAILABLE'; end if;
  if exists(select from private.monthly_dispatch_receipts where set_id=s.id and revision=s.revision
    and company_id=p_company and step=p_step and digest=p_digest) then return; end if;
  if (select count(*) from private.monthly_dispatch_receipts where set_id=s.id and revision=s.revision
    and company_id=p_company and step<p_step) <> p_step-1 then raise exception 'PREVIOUS_DISPATCH_REQUIRED'; end if;
  if p_step<3 then
    path:='sent/'||p_year||'-'||lpad(p_month::text,2,'0')||'/'||p_company||'/'||s.revision||'/'||p_step||'/'||p_digest||'.pdf';
    if not exists(select from storage.objects o where o.bucket_id='monthly-client-documents'
      and o.name=path and o.metadata->>'mimetype'='application/pdf'
      and (o.metadata->>'size')::bigint between 1 and 26214400)
      then raise exception 'MISSING_DISPATCH_FILE'; end if;
  end if;
  insert into private.monthly_dispatch_receipts(set_id,revision,company_id,step,digest,sent_by)
    values(s.id,s.revision,p_company,p_step,p_digest,auth.uid());
end $$;
revoke all on function public.monthly_dispatch_status(integer,integer,integer),
  public.monthly_dispatch_complete(integer,integer,integer,text,integer,text) from public,anon,authenticated;
grant execute on function public.monthly_dispatch_status(integer,integer,integer),
  public.monthly_dispatch_complete(integer,integer,integer,text,integer,text) to authenticated;
commit;
