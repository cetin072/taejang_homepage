begin;

-- Provision the single WebP out of band. No image bytes in source control.
create table private.monthly_pdf_seal (
  singleton boolean primary key default true check (singleton),
  image bytea not null check (octet_length(image) between 32 and 262144
    and substring(image from 1 for 4)=decode('52494646','hex')
    and substring(image from 9 for 4)=decode('57454250','hex'))
);
alter table private.monthly_pdf_seal enable row level security;
revoke all on private.monthly_pdf_seal from public, anon, authenticated;

create function public.monthly_client_documents_pdf_seal(
  p_year integer, p_month integer, p_expected_revision integer, p_company_id text
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare result text;
begin
  if auth.uid() is null or public.private_actor_can('monthly_client_documents.manage') is not true
     or public.current_user_has_role('operations_manager') is not true
     or not exists (
       select 1 from public.profile_roles a join public.roles r on r.id=a.role_id
       where a.profile_id=auth.uid() and a.revoked_at is null and r.active and r.code='operations_manager'
     ) then
    raise exception using errcode='42501', message='FORBIDDEN';
  end if;
  if not exists (
    select 1 from public.monthly_client_document_sets s
    where s.year=p_year and s.month=p_month and s.status='confirmed'
      and s.revision=p_expected_revision
      and s.payload->'companies' @> jsonb_build_array(jsonb_build_object('id',p_company_id,'enabled',true))
  ) then
    raise exception using errcode='42501', message='MONTHLY_SEAL_NOT_CONFIRMED';
  end if;
  select encode(image,'base64') into result from private.monthly_pdf_seal where singleton;
  if result is null then raise exception 'MONTHLY_SEAL_UNAVAILABLE'; end if;
  return jsonb_build_object('webp',result);
end;
$$;
revoke all on function public.monthly_client_documents_pdf_seal(integer,integer,integer,text) from public, anon, authenticated;
grant execute on function public.monthly_client_documents_pdf_seal(integer,integer,integer,text) to authenticated;

commit;
