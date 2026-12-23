begin;

-- A nomination is not a payment authorization or a registered agent id.
alter table private.erp_parent_prospects add column reward_candidate text not null default '' check(length(reward_candidate)<=60);
alter table private.erp_parent_activities add column outcome text not null default ''
  check(outcome in ('','attempt','sent','received','connected','discussion','connected_received','meeting_received'));

create or replace function private.erp_parent_row(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id', p.id, 'name', coalesce(party.name, p.name), 'party_id', p.party_id,
    'status', p.status, 'status_note', p.status_note, 'counterpart', p.counterpart,
    'next_action', p.next_action, 'next_action_on', p.next_action_on, 'memo', p.memo,
    'revision', p.revision, 'crm_version', 2,
    'reward_candidate', p.reward_candidate, 'referrer', p.referrer, 'owner', p.owner, 'employee_count', p.employee_count,
    'employment_status', p.employment_status, 'provider', p.provider, 'provider_end_on', p.provider_end_on,
    'info_source', p.info_source, 'verified_on', p.verified_on, 'recontact_condition', p.recontact_condition,
    'contact_people', cardinality(a.people), 'people', a.people, 'salespeople', a.salespeople,
    'kind_counts', coalesce((select jsonb_object_agg(k.kind, k.n) from (
      select kind, count(*) n from private.erp_parent_activities where prospect_id = p.id group by kind
    ) k), '{}'::jsonb),
    'document_company_id', p.document_company_id,
    'document_start_month', (select to_char(d.start_month, 'YYYY-MM')
      from public.monthly_client_document_company_defaults d where d.company_id = p.document_company_id),
    'contact_count', a.contact_count, 'last_contact_at', a.last_contact_at,
    'last_salesperson', a.last_salesperson,
    'stages', coalesce((select jsonb_object_agg(s.stage,
        jsonb_build_object('state', s.state, 'on', s.stage_on, 'note', s.note))
      from private.erp_parent_stages s where s.prospect_id = p.id), '{}'::jsonb))
  from private.erp_parent_prospects p
  left join public.erp_sales_parties party on party.id = p.party_id
  cross join lateral (
    select count(*) filter (where external_contact) as contact_count,
      max(occurred_at) filter (where external_contact) as last_contact_at,
      coalesce(array_agg(distinct counterpart order by counterpart)
        filter (where external_contact and counterpart <> ''), '{}'::text[]) as people,
      coalesce(array_agg(distinct salesperson order by salesperson), '{}'::text[]) as salespeople,
      (array_agg(salesperson order by occurred_at desc, recorded_at desc, id desc)
        filter (where external_contact))[1] as last_salesperson
    from (
      select *, kind not in ('introduction','report','handoff') and outcome not in ('attempt','sent','received') as external_contact
      from private.erp_parent_activities where prospect_id = p.id
    ) events
  ) a
  where p.id = p_id and p.organization_key = 'taejang'
$$;

create or replace function public.erp_sales_parent_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'crm_version', 2, 'activity_results', true, 'today', (now() at time zone 'Asia/Seoul')::date,
    'can_write', public.erp_sales_can('write'),
    'documents', case when private.erp_parent_documents_allowed() then (select jsonb_build_object(
        'next_sequence', max(document_sequence) + 1, 'share_total', sum(equity_share),
        'start_month', to_char(private.monthly_client_document_open_month(), 'YYYY-MM'))
      from public.monthly_client_document_company_defaults) end,
    'items', coalesce((select jsonb_agg(private.erp_parent_row(p.id) order by p.name, p.id)
      from private.erp_parent_prospects p where p.organization_key = 'taejang'), '[]'::jsonb),
    'parties', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name, c.id)
      from public.erp_sales_parties c
      where c.organization_key = 'taejang' and c.kind = 'company' and c.active), '[]'::jsonb),
    'salespeople', coalesce((select jsonb_agg(names.name order by names.name) from (
        select salesperson as name from private.erp_parent_activities
        union select name from public.erp_sales_agents where organization_key = 'taejang' and active
      ) names), '[]'::jsonb));
end $$;

create or replace function public.erp_sales_parent_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_row jsonb;
begin
  perform private.erp_sales_guard('read');
  v_row := private.erp_parent_row(p_id);
  if v_row is null then raise exception 'ERP_NOT_FOUND'; end if;
  return jsonb_build_object('prospect', v_row, 'activities', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'channel', a.channel,
      'outcome',a.outcome,'kind', a.kind, 'stage', a.stage, 'occurred_at', a.occurred_at,
      'salesperson', a.salesperson, 'counterpart', a.counterpart, 'note', a.note,
      'next_action', a.next_action, 'next_action_on', a.next_action_on)
      order by a.occurred_at desc, a.recorded_at desc, a.id desc)
    from private.erp_parent_activities a where a.prospect_id = p_id), '[]'::jsonb));
end $$;

create or replace function public.erp_sales_parent_save(p_id uuid, p_revision integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_prospects;
  v_before jsonb;
  v_crm private.erp_parent_prospects;
  v_party uuid;
  v_name text;
  v_status text;
  v_status_note text;
  v_counterpart text;
  v_next text;
  v_next_on date;
  v_memo text;
begin
  perform private.erp_sales_guard('write');
  if p_id is null or p_revision is null or p_revision < 0 or jsonb_typeof(p_data) is distinct from 'object'
     or octet_length(p_data::text) > 60000 then raise exception 'ERP_INVALID_INPUT'; end if;
  if p_revision > 0 then
    select * into v_old from private.erp_parent_prospects
      where id = p_id and organization_key = 'taejang' for update;
    if not found then raise exception 'ERP_NOT_FOUND'; end if;
    if v_old.revision <> p_revision then
      raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
    end if;
    -- 기존 화면이 생략한 CRM 필드만 보존한다. 기존 필드의 기본값 계약은 유지한다.
    p_data := jsonb_build_object(
      'reward_candidate', v_old.reward_candidate, 'referrer', v_old.referrer, 'owner', v_old.owner, 'employee_count', v_old.employee_count,
      'employment_status', v_old.employment_status, 'provider', v_old.provider,
      'provider_end_on', v_old.provider_end_on, 'info_source', v_old.info_source,
      'verified_on', v_old.verified_on, 'recontact_condition', v_old.recontact_condition
    ) || p_data;
  end if;
  begin
    v_crm.employee_count := nullif(p_data->>'employee_count','')::integer;
    v_crm.provider_end_on := nullif(p_data->>'provider_end_on','')::date;
    v_crm.verified_on := nullif(p_data->>'verified_on','')::date;
  exception when data_exception then raise exception 'ERP_INVALID_INPUT';
  end;
  v_crm.employment_status := coalesce(p_data->>'employment_status','unknown');
  v_crm.reward_candidate := btrim(coalesce(p_data->>'reward_candidate',''));
  if length(v_crm.reward_candidate)>60 then raise exception 'ERP_INVALID_INPUT'; end if;
  v_crm.referrer := btrim(coalesce(p_data->>'referrer',''));
  v_crm.owner := btrim(coalesce(p_data->>'owner',''));
  v_crm.provider := btrim(coalesce(p_data->>'provider',''));
  v_crm.info_source := btrim(coalesce(p_data->>'info_source',''));
  v_crm.recontact_condition := btrim(coalesce(p_data->>'recontact_condition',''));
  if v_crm.employee_count < 0 or v_crm.employment_status not in ('unknown','fulfilled','shortfall')
     or not isfinite(v_crm.provider_end_on) or not isfinite(v_crm.verified_on)
     or length(v_crm.referrer) > 300 or length(v_crm.owner) > 300 or length(v_crm.provider) > 300
     or length(v_crm.info_source) > 1000 or length(v_crm.recontact_condition) > 1000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_party := nullif(p_data->>'party_id', '')::uuid;
  v_name := btrim(coalesce(p_data->>'name', ''));
  v_status := coalesce(p_data->>'status', 'active');
  v_status_note := btrim(coalesce(p_data->>'status_note', ''));
  v_counterpart := btrim(coalesce(p_data->>'counterpart', ''));
  v_next := btrim(coalesce(p_data->>'next_action', ''));
  v_next_on := nullif(p_data->>'next_action_on', '')::date;
  v_memo := btrim(coalesce(p_data->>'memo', ''));
  if v_party is not null then
    select name into v_name from public.erp_sales_parties
      where id = v_party and organization_key = 'taejang' and kind = 'company';
    if not found then raise exception 'ERP_INVALID_INPUT'; end if;
  end if;
  if length(v_name) not between 1 and 200 or v_status not in ('active','hold','closed')
     or length(v_status_note) > 1000 or length(v_counterpart) > 300 or length(v_next) > 500
     or length(v_memo) > 12000 or not coalesce(isfinite(v_next_on), true)
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if v_status <> 'active' and v_status_note = '' then raise exception 'ERP_PARENT_REASON_REQUIRED'; end if;

  if p_revision = 0 then
    select * into v_old from private.erp_parent_prospects where id = p_id;
    if found then
      if (v_old.name, v_old.party_id, v_old.status, v_old.counterpart, v_old.next_action, v_old.memo,
          v_old.status_note, v_old.next_action_on, v_old.referrer, v_old.owner, v_old.reward_candidate, v_old.employee_count,
          v_old.employment_status, v_old.provider, v_old.provider_end_on, v_old.info_source,
          v_old.verified_on, v_old.recontact_condition)
         is distinct from (v_name, v_party, v_status, v_counterpart, v_next, v_memo,
          v_status_note, v_next_on, v_crm.referrer, v_crm.owner, v_crm.reward_candidate, v_crm.employee_count,
          v_crm.employment_status, v_crm.provider, v_crm.provider_end_on, v_crm.info_source,
          v_crm.verified_on, v_crm.recontact_condition)
      then raise exception 'ERP_REQUEST_REUSE'; end if;
      return private.erp_parent_row(p_id);
    end if;
    begin
      insert into private.erp_parent_prospects(id, name, party_id, status, status_note, counterpart,
        next_action, next_action_on, next_action_as_of, memo, created_by, updated_by, next_action_at,
        referrer, owner, reward_candidate, employee_count, employment_status, provider, provider_end_on,
        info_source, verified_on, recontact_condition)
      values (p_id, v_name, v_party, v_status, v_status_note, v_counterpart, v_next, v_next_on,
        case when v_next <> '' or v_next_on is not null then (now() at time zone 'Asia/Seoul')::date end, v_memo, auth.uid(), auth.uid(),
        case when v_next <> '' or v_next_on is not null then date_trunc('minute', now()) end,
        v_crm.referrer, v_crm.owner, v_crm.reward_candidate, v_crm.employee_count, v_crm.employment_status, v_crm.provider,
        v_crm.provider_end_on, v_crm.info_source, v_crm.verified_on, v_crm.recontact_condition);
    exception when unique_violation then raise exception 'ERP_PARENT_DUPLICATE';
    end;
  else
    v_before := private.erp_parent_history_state(p_id);
    begin
      update private.erp_parent_prospects set name = v_name, party_id = v_party, status = v_status,
        status_note = v_status_note, counterpart = v_counterpart, next_action = v_next,
        next_action_on = v_next_on,
        next_action_as_of = case when (v_old.next_action, v_old.next_action_on) is distinct from (v_next, v_next_on)
          then (now() at time zone 'Asia/Seoul')::date else v_old.next_action_as_of end,
        next_action_at = case when (v_old.next_action, v_old.next_action_on) is distinct from (v_next, v_next_on)
          then date_trunc('minute', now()) else v_old.next_action_at end,
        reward_candidate = v_crm.reward_candidate, referrer = v_crm.referrer, owner = v_crm.owner, employee_count = v_crm.employee_count,
        employment_status = v_crm.employment_status, provider = v_crm.provider,
        provider_end_on = v_crm.provider_end_on, info_source = v_crm.info_source,
        verified_on = v_crm.verified_on, recontact_condition = v_crm.recontact_condition,
        memo = v_memo, revision = revision + 1, updated_by = auth.uid(), updated_at = now()
      where id = p_id;
    exception when unique_violation then raise exception 'ERP_PARENT_DUPLICATE';
    end;
  end if;
  perform private.erp_sales_history('parent_prospect', p_id,
    case when p_revision = 0 then 'create' else 'update' end, v_before, private.erp_parent_history_state(p_id));
  return private.erp_parent_row(p_id);
end $$;

create or replace function public.erp_sales_parent_record_activity(p_id uuid, p_prospect_id uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_prospect private.erp_parent_prospects;
  v_result text := coalesce(p_data->>'outcome','');
  v_step record;
  v_kind text;
  v_stage text;
  v_channel text;
  v_at timestamptz;
  v_day date;
  v_salesperson text;
  v_counterpart text;
  v_note text;
  v_next text;
  v_next_on date;
begin
  perform private.erp_sales_guard('write');
  if p_id is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 16000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_kind := coalesce(p_data->>'kind','contact');
  v_stage := coalesce(p_data->>'stage','');
  if v_kind not in ('contact','introduction','report','first_material','followup','reply','meeting','handoff')
     or v_stage not in ('','contact','material','review','verbal','contract','payment','register')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if not (case v_kind
    when 'report' then v_result in ('','sent','received')
    when 'first_material' then v_result in ('','sent')
    when 'reply' then v_result in ('','connected','discussion','connected_received','meeting_received')
    when 'meeting' then v_result in ('','connected','discussion','connected_received','meeting_received')
    when 'contact' then v_result in ('','attempt','connected','discussion','connected_received','meeting_received')
    when 'followup' then v_result in ('','attempt','connected','discussion','connected_received','meeting_received')
    else v_result='' end) then raise exception 'ERP_INVALID_INPUT'; end if;
  v_channel := p_data->>'channel';
  v_at := (p_data->>'occurred_at')::timestamptz;
  v_day := (v_at at time zone 'Asia/Seoul')::date;
  v_salesperson := btrim(coalesce(p_data->>'salesperson', ''));
  v_counterpart := btrim(coalesce(p_data->>'counterpart', ''));
  v_note := btrim(coalesce(p_data->>'note', ''));
  v_next := btrim(coalesce(p_data->>'next_action', ''));
  v_next_on := nullif(p_data->>'next_action_on', '')::date;
  if v_channel is null or v_channel not in ('visit','phone','mail','other') or v_at is null
     or not isfinite(v_at) or v_at > now() + interval '5 minutes'
     or length(v_salesperson) not between 1 and 60 or length(v_counterpart) > 300
     or length(v_note) not between 1 and 500 or length(v_next) > 500
     or not coalesce(isfinite(v_next_on), true)
  then raise exception 'ERP_INVALID_INPUT'; end if;

  select * into v_prospect from private.erp_parent_prospects
    where id = p_prospect_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if exists(select 1 from private.erp_parent_activities where id = p_id) then
    if not exists(select 1 from private.erp_parent_activities where id = p_id and prospect_id = p_prospect_id
      and channel = v_channel and occurred_at = v_at and salesperson = v_salesperson and note = v_note
      and outcome = v_result and kind = v_kind and stage = v_stage and counterpart = v_counterpart
      and next_action = v_next and next_action_on is not distinct from v_next_on)
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;

  -- Check the locked revision only after returning identical retries.
  if p_data ? 'expected_revision' and p_data->'expected_revision' is distinct from to_jsonb(v_prospect.revision) then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;

  insert into private.erp_parent_activities(id, prospect_id, outcome, kind, stage, channel, occurred_at, salesperson,
    counterpart, note, next_action, next_action_on, recorded_by)
  values (p_id, p_prospect_id, v_result, v_kind, v_stage, v_channel, v_at, v_salesperson, v_counterpart, v_note, v_next, v_next_on, auth.uid());

  update private.erp_parent_prospects p set
    next_action = case when latest.plan then v_next else p.next_action end,
    next_action_on = case when latest.plan then v_next_on else p.next_action_on end,
    next_action_as_of = case when latest.plan then v_day else p.next_action_as_of end,
    next_action_at = case when latest.plan then v_at else p.next_action_at end,
    counterpart = case when latest.external_contact then v_counterpart else p.counterpart end,
    revision = p.revision + 1, updated_by = auth.uid(), updated_at = now()
  -- 내부 활동은 일정이 있을 때만 계획에 반영하며 외부 창구의 기준 시각에는 영향을 주지 않는다.
  from (select
    (v_kind not in ('introduction','report','handoff') or v_next <> '' or v_next_on is not null)
      and (v_prospect.next_action_at is null or v_at >= v_prospect.next_action_at)
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at
          and (kind not in ('introduction','report','handoff') or next_action <> '' or next_action_on is not null)) as plan,
    v_kind not in ('introduction','report','handoff') and v_counterpart <> ''
      and v_result not in ('attempt','sent','received')
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at
          and kind not in ('introduction','report','handoff') and outcome not in ('attempt','sent','received')) as external_contact
  ) latest
  where p.id = p_prospect_id;
  -- 활동 원문과 상대방 정보는 활동 표에만 저장하고 감사에는 식별자와 분류만 남긴다.
  perform private.erp_sales_history('parent_activity', p_id, 'create', null,
    jsonb_build_object('prospect_id', p_prospect_id, 'kind', v_kind, 'stage', v_stage));
  -- The prospect lock serializes every stage change. A failed stage rolls back the activity.
  for v_step in
    select * from (values
      ('contact', case when v_result='attempt' then 'progress'
        when v_result in ('connected','discussion','connected_received','meeting_received') then 'confirmed' end),
      ('material', case when v_result='sent' then 'progress'
        when v_result in ('received','connected_received','meeting_received') then 'confirmed' end),
      ('review', case when v_result in ('discussion','meeting_received') then 'progress' end)
    ) as steps(key, goal) where goal is not null
  loop
    if not exists (select 1 from private.erp_parent_stages s where s.prospect_id=p_prospect_id
      and s.stage=v_step.key and (s.state in ('confirmed',v_step.goal) or s.stage_on>v_day
         or (s.state='none' and s.updated_at>=date_trunc('minute',v_at)+interval '1 minute'))) then
      perform public.erp_sales_parent_save_stage(p_prospect_id,
        (select revision from private.erp_parent_prospects where id=p_prospect_id),
        v_step.key,v_step.goal,v_day,'[활동] '||v_note);
    end if;
  end loop;
  return private.erp_parent_row(p_prospect_id);
end $$;

commit;
