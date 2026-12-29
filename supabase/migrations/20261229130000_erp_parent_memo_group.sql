-- Independent internal notes reuse the activity ledger. Manual work groups are
-- separate from verified stages and call outcomes; existing rows stay automatic.
begin;

alter table private.erp_parent_prospects
  add column work_group text not null default '' check (work_group in ('','mail','active')),
  add column work_group_engaged integer not null default 0 check (work_group_engaged >= 0);

-- Preserve the deployed row function (including the access-scope patch). Expose
-- only two non-sensitive classification fields through the existing RPCs.
do $$
declare
  v_def text := pg_catalog.pg_get_functiondef('private.erp_parent_row(uuid)'::regprocedure);
  v_old text := $q$'status', p.status, 'status_note', p.status_note$q$;
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then
    raise exception 'ERP_PARENT_GROUP_ROW_MISMATCH';
  end if;
  execute replace(v_def, v_old, v_old || $q$, 'work_group', p.work_group,
    'work_group_engaged', p.work_group_engaged$q$);
end $$;

create function public.erp_sales_parent_memo_save(p_id uuid, p_prospect_id uuid, p_revision integer, p_note text, p_stage text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_prospect private.erp_parent_prospects;
  v_existing private.erp_parent_activities;
  v_note text := btrim(coalesce(p_note,''));
begin
  perform private.erp_parent_guard('write');
  if p_id is null or p_revision is null or p_stage is null or p_stage not in ('','contact','material','review','verbal','contract','payment','register','inclusion')
     or length(v_note) not between 1 and 490
    then raise exception 'ERP_INVALID_INPUT'; end if;
  select * into v_prospect from private.erp_parent_prospects
    where id=p_prospect_id and organization_key='taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_existing from private.erp_parent_activities where id=p_id;
  if found then
    if v_existing.prospect_id <> p_prospect_id or v_existing.recorded_by is distinct from auth.uid()
       or v_existing.note <> ('[메모] ' || v_note) or v_existing.kind <> 'handoff' or v_existing.stage <> p_stage
       or v_existing.channel <> 'other' or v_existing.call_result <> ''
      then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;
  if v_prospect.revision <> p_revision then
    raise exception using errcode='40001', message='ERP_REVISION_CONFLICT';
  end if;
  -- A handoff with no outcome, topic or next action cannot increment contact
  -- counts, alter stages, change the counterpart, or replace an appointment.
  return public.erp_sales_parent_record_activity(p_id,p_prospect_id,jsonb_build_object(
    'expected_revision',p_revision,'kind','handoff','stage',p_stage,'channel','other','occurred_at',now(),
    'salesperson',coalesce((select left(nullif(btrim(display_name),''),60)
      from public.profiles where id=auth.uid()),'담당자'),
    'note','[메모] ' || v_note));
end $$;

create function public.erp_sales_parent_set_group(p_id uuid, p_revision integer, p_group text,
  p_reason text, p_recheck boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_prospects;
  v_status text;
  v_reason text := btrim(coalesce(p_reason,''));
  v_group text;
  v_recheck boolean;
  v_row jsonb;
begin
  perform private.erp_parent_guard('write');
  if p_group is null or p_group not in ('mail','active','auto','hold','closed')
     or p_revision is null or p_recheck is null or length(v_reason)>1000
    then raise exception 'ERP_INVALID_INPUT'; end if;
  select * into v_old from private.erp_parent_prospects where id=p_id and organization_key='taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if v_old.revision<>p_revision then
    raise exception using errcode='40001', message='ERP_REVISION_CONFLICT';
  end if;
  -- This is a prospect work queue, not a way to deregister a parent company.
  if v_old.document_company_id is not null or btrim(v_old.status_note) like '기존 모회사%'
    then raise exception 'ERP_PARENT_REGISTERED_LOCKED'; end if;
  v_status := case when p_group in ('hold','closed') then p_group else 'active' end;
  v_group := case when p_group in ('mail','active') then p_group else '' end;
  if v_status<>'active' and v_reason='' then raise exception 'ERP_PARENT_REASON_REQUIRED'; end if;
  v_recheck := v_status='active' and v_old.employment_status='fulfilled';
  if v_recheck and not p_recheck then raise exception 'ERP_PARENT_RECHECK_REQUIRED'; end if;
  v_row := public.erp_sales_parent_save(p_id,p_revision,jsonb_build_object(
    'party_id',v_old.party_id,'name',v_old.name,'status',v_status,
    'status_note',case when v_status='active' then v_old.status_note else v_reason end,
    'counterpart',v_old.counterpart,'next_action',v_old.next_action,'next_action_on',v_old.next_action_on,
    'memo',v_old.memo,'employment_status',case when v_recheck then 'unknown' else v_old.employment_status end));
  update private.erp_parent_prospects set work_group=v_group,
    work_group_engaged=coalesce((v_row->>'engaged_count')::integer,0) where id=p_id;
  -- Previous employment confirmation and classification remain auditable; no
  -- past contact outcome or evidence is edited.
  perform private.erp_sales_history('parent_prospect',p_id,'work_group',
    jsonb_build_object('status',v_old.status,'work_group',v_old.work_group,'employment_status',v_old.employment_status),
    jsonb_build_object('status',v_status,'work_group',v_group,'employment_status',
      case when v_recheck then 'unknown' else v_old.employment_status end));
  return private.erp_parent_row(p_id);
end $$;

revoke all on function public.erp_sales_parent_memo_save(uuid,uuid,integer,text,text),
  public.erp_sales_parent_set_group(uuid,integer,text,text,boolean) from public,anon,authenticated;
grant execute on function public.erp_sales_parent_memo_save(uuid,uuid,integer,text,text),
  public.erp_sales_parent_set_group(uuid,integer,text,text,boolean) to authenticated;
commit;
