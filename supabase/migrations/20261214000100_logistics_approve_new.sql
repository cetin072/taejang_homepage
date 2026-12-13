begin;

-- Hold the application until both the customer audit and the approval decision
-- have committed. A retry must never create a second customer or reactivate a block.
create function logistics_web.approve_new(member_uid uuid, customer_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare saved jsonb;
begin
 perform logistics_private.assert_access();
 perform 1 from logistics_web.members where uid=member_uid and status='pending' for update;
 if not found then raise exception 'STALE'; end if;

 saved:=logistics_private.mutate(gen_random_uuid(),'customer.save',
   jsonb_build_object('name',customer_name));
 return logistics_web.staff('approve',member_uid,saved#>>'{customer,id}') || saved;
end $$;
revoke all on function logistics_web.approve_new(uuid,text) from public,anon,authenticated;
grant execute on function logistics_web.approve_new(uuid,text) to authenticated;

create or replace function public.logistics_site_staff(p_action text,p_item uuid default null,p_proof text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select case when p_action='approve_new' then logistics_web.approve_new(p_item,p_proof)
             else logistics_web.staff(p_action,p_item,p_proof) end
$$;

commit;
