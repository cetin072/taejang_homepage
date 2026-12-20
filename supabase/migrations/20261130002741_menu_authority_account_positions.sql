begin;

-- Return the assigned position of accounts already visible to the authority manager.
create or replace function public.get_menu_authority_administration()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.private_menu_authority_manager() then
   raise exception using errcode='42501',message='MENU_AUTHORITY_ADMIN_FORBIDDEN';
 end if;
 return jsonb_build_object(
   'menus',(select coalesce(jsonb_agg(to_jsonb(c) order by c.menu_key),'[]') from public.menu_authority_catalog c),
   'accounts',(select coalesce(jsonb_agg(jsonb_build_object(
     'id',p.id,'display_name',p.display_name,'account_status',p.account_status,
     'position',case when pos.id is not null then jsonb_build_object(
       'code',pos.code,'name',pos.name,'sort_order',pos.sort_order) end
   ) order by pos.sort_order nulls last,pos.code,p.display_name,p.id),'[]')
     from public.profiles p left join public.positions pos on pos.id=p.position_id
     where p.account_status in ('active','suspended','departed') and p.id<>auth.uid()
     and not exists(select 1 from public.profile_roles pr join public.roles r on r.id=pr.role_id
       where pr.profile_id=p.id and pr.revoked_at is null and r.active
         and r.code in ('operations_manager','super_admin'))),
   'decisions',(select coalesce(jsonb_agg(to_jsonb(g) order by g.profile_id,g.menu_key),'[]') from public.profile_menu_authority g));
end;
$$;

commit;
