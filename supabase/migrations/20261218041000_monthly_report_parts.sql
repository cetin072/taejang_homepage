begin;

-- One row per planned activity. Several rows may refer to the same sent PDF.
-- Positions are stable within a confirmed revision, even if actual dates change.
create table private.monthly_report_parts (
  set_id uuid not null references public.monthly_client_document_sets(id),
  revision integer not null,
  company_id text not null,
  position integer not null check (position between 1 and 4),
  actual_date date not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  sent_at timestamptz not null default now(),
  sent_by uuid not null,
  primary key(set_id,revision,company_id,position)
);
alter table private.monthly_report_parts enable row level security;
revoke all on private.monthly_report_parts from public,anon,authenticated;

-- Keep the original receipt as the round completion marker. Older clients
-- must never assemble just the last report of a split dispatch.
alter function public.monthly_dispatch_status(integer,integer,integer) set schema private;
alter function public.monthly_dispatch_complete(integer,integer,integer,text,integer,text) set schema private;
revoke all on function private.monthly_dispatch_status(integer,integer,integer),
  private.monthly_dispatch_complete(integer,integer,integer,text,integer,text) from public,anon,authenticated;

create function public.monthly_dispatch_status(p_year integer,p_month integer,p_expected_revision integer,
  p_with_parts boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; parts jsonb;
begin
  result:=private.monthly_dispatch_status(p_year,p_month,p_expected_revision);
  if result is null then return null; end if;
  select jsonb_agg(jsonb_build_object('company',d.company_id,'position',d.position,
    'date',d.actual_date,'digest',d.digest,'sent',d.sent_at) order by d.actual_date,d.position)
    into parts from private.monthly_report_parts d join public.monthly_client_document_sets s on s.id=d.set_id
    where s.year=p_year and s.month=p_month and d.revision=p_expected_revision;
  if parts is not null and p_with_parts is not true then raise exception 'REFRESH_REQUIRED'; end if;
  return result || jsonb_build_object('parts',coalesce(parts,'[]'::jsonb));
end $$;

create function public.monthly_dispatch_complete(p_year integer,p_month integer,p_expected_revision integer,
  p_company text,p_step integer,p_digest text,p_parts jsonb default null)
returns void language plpgsql security definer set search_path='' as $$
declare s public.monthly_client_document_sets; total integer; path text; part jsonb; pos integer; performed date;
begin
  if auth.uid() is null or public.private_actor_can('monthly_client_documents.manage') is not true then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  select * into s from public.monthly_client_document_sets where year=p_year and month=p_month for update;
  if not found or s.status is distinct from 'confirmed' or s.revision is distinct from p_expected_revision
    or (s.payload->'companies' @> jsonb_build_array(jsonb_build_object('id',p_company,'enabled',true))) is not true
    or coalesce(p_company,'') !~ '^[a-z0-9-]+$' or coalesce(p_digest,'') !~ '^[0-9a-f]{64}$'
    or coalesce(p_step,0) not between 1 and 3 then raise exception 'DISPATCH_UNAVAILABLE'; end if;
  if p_step=2 and jsonb_typeof(s.payload#>'{common,activities}')='array' then
    total:=jsonb_array_length(s.payload#>'{common,activities}');
    if total not between 1 and 4 or jsonb_typeof(p_parts) is distinct from 'array'
      or jsonb_array_length(p_parts) not between 1 and total then raise exception 'INVALID_PARTS'; end if;
    if not exists(select from private.monthly_dispatch_receipts where set_id=s.id and revision=s.revision
      and company_id=p_company and step=1) then raise exception 'PREVIOUS_DISPATCH_REQUIRED'; end if;
    if exists(select from private.monthly_report_parts where set_id=s.id and revision=s.revision
      and company_id=p_company and digest=p_digest) then
      if (select jsonb_agg(jsonb_build_object('position',position,'date',actual_date) order by position)
        from private.monthly_report_parts where set_id=s.id and revision=s.revision
        and company_id=p_company and digest=p_digest)=p_parts then return; end if;
      raise exception 'DISPATCH_CONFLICT';
    end if;
    if exists(select from private.monthly_dispatch_receipts where set_id=s.id and revision=s.revision
      and company_id=p_company and step=2) then raise exception 'DISPATCH_CONFLICT'; end if;
    path:='sent/'||p_year||'-'||lpad(p_month::text,2,'0')||'/'||p_company||'/'||s.revision||'/2/'||p_digest||'.pdf';
    if not exists(select from storage.objects o where o.bucket_id='monthly-client-documents'
      and o.name=path and o.metadata->>'mimetype'='application/pdf'
      and (o.metadata->>'size')::bigint between 1 and 26214400) then raise exception 'MISSING_DISPATCH_FILE'; end if;
    for part in select value from jsonb_array_elements(p_parts) loop
      pos:=(part->>'position')::integer;
      performed:=(part->>'date')::date;
      if pos is null or pos not between 1 and total or performed is null or not isfinite(performed)
        or performed>(now() at time zone 'Asia/Seoul')::date
        or date_trunc('month',performed::timestamp)::date<>make_date(p_year,p_month,1)
        then raise exception 'INVALID_ACTIVITY'; end if;
      insert into private.monthly_report_parts(set_id,revision,company_id,position,actual_date,digest,sent_by)
        values(s.id,s.revision,p_company,pos,performed,p_digest,auth.uid());
    end loop;
    if (select count(*) from private.monthly_report_parts where set_id=s.id and revision=s.revision
      and company_id=p_company)<total then return; end if;
  elsif p_parts is not null then raise exception 'INVALID_PARTS';
  end if;
  perform private.monthly_dispatch_complete(p_year,p_month,p_expected_revision,p_company,p_step,p_digest);
end $$;
revoke all on function public.monthly_dispatch_status(integer,integer,integer,boolean),
  public.monthly_dispatch_complete(integer,integer,integer,text,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.monthly_dispatch_status(integer,integer,integer,boolean),
  public.monthly_dispatch_complete(integer,integer,integer,text,integer,text,jsonb) to authenticated;
commit;
