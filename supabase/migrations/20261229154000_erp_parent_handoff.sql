-- An owner transfer and optional reopening share one revision lock and transaction.
begin;
create function public.erp_sales_parent_handoff(p_id uuid, p_prospect_id uuid, p_revision integer,
  p_owner text, p_note text, p_group text default '', p_recheck boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_prospects;
  v_owner text := btrim(p_owner);
  v_note text := btrim(p_note);
  v_revision integer := p_revision;
  v_activity private.erp_parent_activities;
begin
  perform private.erp_parent_guard('write');
  if p_id is null or p_revision is null or p_group is null or p_group not in ('','mail','active')
     or p_recheck is null or coalesce(length(v_owner),0) not between 1 and 60
     or coalesce(length(v_note),0) not between 1 and 300 or v_note !~ '[^[:space:]]' or v_owner ~ '[[:cntrl:]]'
    then raise exception 'ERP_INVALID_INPUT'; end if;
  select * into v_old from private.erp_parent_prospects
    where id=p_prospect_id and organization_key='taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if v_old.document_company_id is not null or btrim(v_old.status_note) like '기존 모회사%'
    then raise exception 'ERP_PARENT_REGISTERED_LOCKED'; end if;
  v_note := (case p_group when 'mail' then '[전화 돌리기 재개] ' when 'active' then '[협의 재개] ' else '' end)
    || v_owner || '에게 인계 · ' || v_note;
  select * into v_activity from private.erp_parent_activities where id=p_id;
  if found then
    if v_activity.prospect_id <> p_prospect_id or v_activity.recorded_by is distinct from auth.uid()
      or v_activity.kind <> 'handoff' or v_activity.note <> v_note or v_activity.counterpart <> v_owner
      or v_old.owner <> v_owner then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;
  if v_old.revision <> p_revision then
    raise exception using errcode='40001', message='ERP_REVISION_CONFLICT';
  end if;
  if v_old.owner = v_owner then raise exception 'ERP_PARENT_SAME_OWNER'; end if;
  if p_group <> '' then
    if v_old.status not in ('hold','closed') then raise exception 'ERP_INVALID_INPUT'; end if;
    v_revision := (public.erp_sales_parent_set_group(p_prospect_id,p_revision,p_group,'',p_recheck)->>'revision')::integer;
  end if;
  -- Activity recording advances the revision. No channel outcome or plan is submitted.
  perform public.erp_sales_parent_record_activity(p_id,p_prospect_id,jsonb_build_object(
    'expected_revision',v_revision,'kind','handoff','channel','other','occurred_at',now(),
    'salesperson',coalesce((select left(nullif(btrim(display_name),''),60) from public.profiles where id=auth.uid()),'담당자'),
    'counterpart',v_owner,'note',v_note));
  update private.erp_parent_prospects set owner=v_owner where id=p_prospect_id;
  perform private.erp_sales_history('parent_prospect',p_prospect_id,'handoff',
    jsonb_build_object('revision',p_revision),jsonb_build_object('activity_id',p_id));
  return private.erp_parent_row(p_prospect_id);
end $$;
revoke all on function public.erp_sales_parent_handoff(uuid,uuid,integer,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.erp_sales_parent_handoff(uuid,uuid,integer,text,text,text,boolean) to authenticated;
commit;
