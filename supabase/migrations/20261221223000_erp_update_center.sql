begin;
-- Narrow grant only: the existing RPCs already limit their response to the
-- matching roster and reject stale writes, fourth assignments and invalid targets.
insert into public.menu_authority_catalog(menu_key,label,scope_summary,sensitive_fields,capabilities,adapter_ready)
values ('employee.support_assignments','근로지원인 매칭',
 '재직 장애인 근로자와 근로지원인 성명·근무반·현재 배정 조회 및 매칭 변경만. 인사 상세·연차·급여·계정 변경 제외.',
 array['성명','근무반','매칭 대상 여부'],array[]::text[],false);

create or replace function private.assert_employee_support_manager()
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.current_profile_is_active()
   or public.private_menu_denied('employee.support_assignments')
   or exists(select 1 from public.role_simulation_modes where profile_id=auth.uid() and expires_at>now())
   or not (
     (public.private_menu_authority_manager()
       and public.private_actor_can('employee.view_all')
       and not public.private_menu_denied('employee.manage'))
     or public.private_menu_granted('employee.support_assignments')
   )
 then raise exception using errcode='42501',message='SUPPORT_ASSIGNMENT_FORBIDDEN'; end if;
end $$;

-- No sensitive data and no domain-task side effects. Completion is self-reported.
create table private.erp_update_receipts(
 profile_id uuid not null references public.profiles(id),
 update_key text not null check(update_key ~ '^[0-9]{8}-[a-z0-9-]{1,64}$'),
 acknowledged_at timestamptz not null default now(),
 completed_at timestamptz,
 primary key(profile_id,update_key),
 check(completed_at is null or completed_at>=acknowledged_at)
);
alter table private.erp_update_receipts enable row level security;
revoke all on private.erp_update_receipts from public,anon,authenticated;

create function private.erp_update_roles()
returns text[] language sql immutable set search_path='' as $$
 select array['operations_manager','ceo','super_admin','promotion_lead','department_lead',
 'field_lead','logistics_lead','worker_support_lead','promotion_staff']::text[]
$$;

create function private.assert_erp_update_reader()
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.current_profile_is_active()
   or not(public.private_actual_role_codes() && private.erp_update_roles())
   or exists(select 1 from public.role_simulation_modes where profile_id=auth.uid() and expires_at>now())
 then raise exception using errcode='42501',message='ERP_UPDATE_FORBIDDEN'; end if;
end $$;

create function public.get_erp_update_status(p_keys text[],p_team boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform private.assert_erp_update_reader();
 if p_keys is null or cardinality(p_keys)>200 or exists(
   select 1 from unnest(p_keys) k where k is null or k !~ '^[0-9]{8}-[a-z0-9-]{1,64}$')
 then raise exception using errcode='22023',message='ERP_UPDATE_INVALID'; end if;
 if p_team is true and not public.private_menu_authority_manager()
 then raise exception using errcode='42501',message='ERP_UPDATE_FORBIDDEN'; end if;
 select jsonb_build_object('own',coalesce(jsonb_agg(jsonb_build_object(
  'key',update_key,'acknowledged_at',acknowledged_at,'completed_at',completed_at)),'[]'::jsonb))
 into result from private.erp_update_receipts where profile_id=auth.uid() and update_key=any(p_keys);
 if p_team is true then
  result:=result||jsonb_build_object('team',coalesce((
   select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'roles',r.codes,
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('key',a.update_key,
     'acknowledged_at',a.acknowledged_at,'completed_at',a.completed_at))
     from private.erp_update_receipts a where a.profile_id=p.id and a.update_key=any(p_keys)),'[]'::jsonb))
    order by p.display_name,p.id)
   from public.profiles p
   cross join lateral (
    select array_agg(distinct x.code) codes from public.profile_roles pr
    join public.roles x on x.id=pr.role_id
    where pr.profile_id=p.id and pr.revoked_at is null and x.active
      and x.code=any(private.erp_update_roles())
   ) r
   where p.account_status='active' and r.codes is not null
    and coalesce(p.display_name,'') not like '[PLAY-REVIEW]%'
  ),'[]'::jsonb));
 end if;
 return result;
end $$;

create function public.acknowledge_erp_update(p_key text,p_done boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare receipt private.erp_update_receipts%rowtype;
begin
 perform private.assert_erp_update_reader();
 if p_key is null or p_key !~ '^[0-9]{8}-[a-z0-9-]{1,64}$' or p_done is null
 then raise exception using errcode='22023',message='ERP_UPDATE_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,212230));
 if not exists(select 1 from private.erp_update_receipts where profile_id=auth.uid() and update_key=p_key)
 and (select count(*) from private.erp_update_receipts where profile_id=auth.uid())>=1000
 then raise exception using errcode='22023',message='ERP_UPDATE_LIMIT'; end if;
 insert into private.erp_update_receipts(profile_id,update_key,acknowledged_at,completed_at)
 values(auth.uid(),p_key,now(),case when p_done then now() end)
 on conflict(profile_id,update_key) do update
 set completed_at=coalesce(private.erp_update_receipts.completed_at,excluded.completed_at)
 returning * into receipt;
 return jsonb_build_object('key',receipt.update_key,'acknowledged_at',receipt.acknowledged_at,'completed_at',receipt.completed_at);
end $$;
revoke all on function private.erp_update_roles(),private.assert_erp_update_reader(),
 public.get_erp_update_status(text[],boolean),public.acknowledge_erp_update(text,boolean) from public,anon,authenticated;
grant execute on function public.get_erp_update_status(text[],boolean),public.acknowledge_erp_update(text,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
