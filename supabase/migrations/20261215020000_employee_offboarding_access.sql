begin;

create function public.private_sync_employee_departure()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  linked_profile uuid;
  result jsonb;
begin
  -- Use the account status RPC's lock before reading its current state.
  perform pg_catalog.pg_advisory_xact_lock(77134001);
  select p.id into linked_profile from public.account_person_links l
  join public.profiles p on p.id=l.profile_id
  where l.person_id=new.person_id and l.revoked_at is null
    and p.account_status not in ('departed','deleted');
  if linked_profile is null then return new; end if;

  -- Reuse the existing account authority, self-lockout, last-admin and audit checks.
  result := public.change_account_status(linked_profile,'departed','기본 인사정보 퇴사 처리');
  if (result->>'ok') is distinct from 'true' then
    raise exception using errcode='42501', message='EMPLOYEE_DEPARTURE_ACCOUNT_BLOCK_FAILED',
      detail=coalesce(result->>'code','FORBIDDEN');
  end if;
  return new;
end;
$$;

create trigger sync_employee_departure_account
after update of employment_status,departed_on on public.employees
for each row when (new.employment_status='departed' and old.archived_at is null and new.archived_at is null)
execute function public.private_sync_employee_departure();

create function public.private_handle_departed_account_status()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.account_status='departed' then
    -- Supabase Auth cascades session deletion to session-bound refresh tokens.
    delete from auth.sessions where user_id=new.id;
  elsif exists(
    select 1 from public.account_person_links l join public.employees e on e.person_id=l.person_id
    where l.profile_id=new.id and l.revoked_at is null
      and e.archived_at is null and e.employment_status='departed'
  ) then
    raise exception using errcode='22023', message='DEPARTED_EMPLOYEE_ACCOUNT_ACTIVATION_FORBIDDEN';
  end if;
  return new;
end;
$$;

create trigger handle_departed_account_status
before update of account_status on public.profiles
for each row when (old.account_status is distinct from new.account_status and new.account_status in ('active','departed'))
execute function public.private_handle_departed_account_status();

create function public.private_check_departed_employee_account_link()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  -- Serialize link creation with offboarding so neither misses the other.
  perform pg_catalog.pg_advisory_xact_lock(77134001);
  if exists(select 1 from public.employees e where e.person_id=new.person_id
    and e.archived_at is null and e.employment_status='departed') then
    raise exception using errcode='22023', message='DEPARTED_EMPLOYEE_ACCOUNT_LINK_FORBIDDEN';
  end if;
  return new;
end;
$$;

create trigger check_departed_employee_account_link
before insert or update of person_id,profile_id,revoked_at on public.account_person_links
for each row when (new.revoked_at is null)
execute function public.private_check_departed_employee_account_link();

revoke all on function public.private_sync_employee_departure(), public.private_handle_departed_account_status(),
  public.private_check_departed_employee_account_link()
  from public, anon, authenticated;

commit;
