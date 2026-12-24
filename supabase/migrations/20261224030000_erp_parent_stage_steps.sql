-- 모회사 유치 단계에 산입 시작과 세부 상태를 더한다. 기존 행은 바꾸거나 지우지 않는다.
-- material은 화면 단계에서 빠지지만 자료 발송·수신 근거로 계속 저장한다.
begin;

alter table private.erp_parent_stages
  drop constraint erp_parent_stages_stage_check,
  add constraint erp_parent_stages_stage_check
    check (stage in ('contact','material','review','verbal','contract','payment','register','inclusion')),
  add column step text not null default '',
  add constraint erp_parent_stages_step_check check (step = ''
    or (stage = 'contract' and state = 'progress' and step in ('draft','negotiating','final'))
    or (stage = 'payment' and state = 'confirmed' and step in ('first','full'))),
  -- 활동에서 바뀐 단계는 활동 시각, 직접 바꾼 단계는 저장 시각이다.
  add column effective_at timestamptz;

alter table private.erp_parent_activities
  drop constraint erp_parent_activities_stage_check,
  add constraint erp_parent_activities_stage_check
    check (stage in ('','contact','material','review','verbal','contract','payment','register','inclusion')),
  drop constraint erp_parent_activities_outcome_check,
  add constraint erp_parent_activities_outcome_check
    check (outcome in ('','attempt','sent','received','connected','discussion','connected_received','meeting_received',
      'notice','verbal_confirmed','contract_draft','contract_negotiating','contract_final',
      'payment_requested','register_prep','inclusion_filed'));

-- 상대와 실제로 대화한 활동만 접촉으로 센다. 한쪽의 발송·요청과 내부 준비는 제외한다.
create function private.erp_parent_is_contact(p_kind text, p_outcome text) returns boolean
language sql immutable set search_path='' as $$
  select p_kind not in ('introduction','report','handoff')
    and p_outcome not in ('attempt','notice','sent','received','contract_draft','payment_requested','register_prep','inclusion_filed')
$$;
revoke all on function private.erp_parent_is_contact(text, text) from public, anon, authenticated;

create or replace function private.erp_parent_row(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id', p.id, 'name', coalesce(party.name, p.name), 'party_id', p.party_id,
    'status', p.status, 'status_note', p.status_note, 'counterpart', p.counterpart,
    'next_action', p.next_action, 'next_action_on', p.next_action_on, 'memo', p.memo,
    'revision', p.revision, 'crm_version', 2, 'stage_model', 7,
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
        jsonb_build_object('state', s.state, 'on', s.stage_on, 'note', s.note, 'step', s.step))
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
      select *, private.erp_parent_is_contact(kind, outcome) as external_contact
      from private.erp_parent_activities where prospect_id = p.id
    ) events
  ) a
  where p.id = p_id and p.organization_key = 'taejang'
$$;

create or replace function private.erp_parent_history_state(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('revision', p.revision, 'party_id', p.party_id,
    'document_company_id', p.document_company_id, 'status', p.status,
    'stages', coalesce((select jsonb_object_agg(s.stage,
        jsonb_build_object('state', s.state, 'on', s.stage_on, 'step', s.step))
      from private.erp_parent_stages s where s.prospect_id = p.id), '{}'::jsonb))
  from private.erp_parent_prospects p where p.id = p_id and p.organization_key = 'taejang'
$$;

create or replace function public.erp_sales_parent_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'crm_version', 2, 'activity_results', true, 'stage_model', 7, 'today', (now() at time zone 'Asia/Seoul')::date,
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

-- 인자가 다른 두 함수가 남으면 이전 화면의 호출이 모호해지므로 교체한다.
-- 이전 화면은 p_step 없이 호출하며, 이때 상태가 그대로면 세부 상태를 유지한다.
drop function public.erp_sales_parent_save_stage(uuid, integer, text, text, date, text);
create function public.erp_sales_parent_save_stage(
  p_id uuid, p_revision integer, p_stage text, p_state text, p_on date, p_note text, p_step text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_revision integer;
  v_before jsonb;
  v_step text;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform private.erp_sales_guard('write');
  if p_stage is null
     or p_stage not in ('contact','material','review','verbal','contract','payment','register','inclusion')
     or p_state is null or p_state not in ('none','progress','confirmed') or length(v_note) > 1000
     or not coalesce(isfinite(p_on), true)
     or not (coalesce(p_step, '') = ''
       or (p_stage = 'contract' and p_state = 'progress' and p_step in ('draft','negotiating','final'))
       or (p_stage = 'payment' and p_state = 'confirmed' and p_step in ('first','full')))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if p_state = 'confirmed' and (p_on is null or v_note = '' or p_on > (now() at time zone 'Asia/Seoul')::date)
  then raise exception 'ERP_PARENT_EVIDENCE_REQUIRED'; end if;
  select revision into v_revision from private.erp_parent_prospects
    where id = p_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if p_revision is null or v_revision <> p_revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  v_before := private.erp_parent_history_state(p_id);
  v_step := coalesce(p_step, (select s.step from private.erp_parent_stages s
    where s.prospect_id = p_id and s.stage = p_stage and s.state = p_state), '');
  insert into private.erp_parent_stages(prospect_id, stage, state, stage_on, note, step, updated_by, effective_at)
  values (p_id, p_stage, p_state, p_on, v_note, v_step, auth.uid(), now())
  on conflict (prospect_id, stage) do update set state = excluded.state, stage_on = excluded.stage_on,
    note = excluded.note, step = excluded.step, updated_by = excluded.updated_by, updated_at = now(),
    effective_at = excluded.effective_at;
  update private.erp_parent_prospects set revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = p_id;
  perform private.erp_sales_history('parent_prospect', p_id, 'stage:' || p_stage, v_before, private.erp_parent_history_state(p_id));
  return private.erp_parent_row(p_id);
end $$;
revoke all on function public.erp_sales_parent_save_stage(uuid, integer, text, text, date, text, text)
  from public, anon, authenticated;
grant execute on function public.erp_sales_parent_save_stage(uuid, integer, text, text, date, text, text)
  to authenticated;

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
     or v_stage not in ('','contact','material','review','verbal','contract','payment','register','inclusion')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if v_result not in ('','attempt','sent','received','connected','discussion','connected_received','meeting_received',
    'notice','verbal_confirmed','contract_draft','contract_negotiating','contract_final','payment_requested','register_prep','inclusion_filed')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if not (case v_kind
    when 'report' then v_result in ('','sent','received')
    when 'first_material' then v_result in ('','sent')
    when 'reply' then v_result not in ('attempt','notice','sent','received')
    when 'meeting' then v_result not in ('attempt','notice','sent','received')
    when 'contact' then v_result <> 'received'
    when 'followup' then v_result <> 'received'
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
    private.erp_parent_is_contact(v_kind, v_result) and v_counterpart <> ''
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at
          and private.erp_parent_is_contact(kind, outcome)) as external_contact
  ) latest
  where p.id = p_prospect_id;
  -- 활동 원문과 상대방 정보는 활동 표에만 저장하고 감사에는 식별자와 분류만 남긴다.
  perform private.erp_sales_history('parent_activity', p_id, 'create', null,
    jsonb_build_object('prospect_id', p_prospect_id, 'kind', v_kind, 'stage', v_stage));
  -- The prospect lock serializes every stage change. A failed stage rolls back the activity.
  for v_step in
    select * from (values
      ('contact', case when v_result='attempt' then 'progress'
        when v_result in ('connected','discussion','connected_received','meeting_received',
          'verbal_confirmed','contract_negotiating','contract_final') then 'confirmed' end, ''),
      ('material', case when v_result='sent' then 'progress'
        when v_result in ('received','connected_received','meeting_received') then 'confirmed' end, ''),
      ('review', case when v_result in ('discussion','meeting_received') then 'progress' end, ''),
      ('verbal', case when v_result='verbal_confirmed' then 'confirmed' end, ''),
      -- 날인·입금·등재·산입의 확인은 증빙이 필요하므로 활동만으로는 진행까지만 바꾼다.
      ('contract', case when v_result like 'contract!_%' escape '!' then 'progress' end,
        case v_result when 'contract_draft' then 'draft' when 'contract_negotiating' then 'negotiating'
          when 'contract_final' then 'final' else '' end),
      ('payment', case when v_result='payment_requested' then 'progress' end, ''),
      ('register', case when v_result='register_prep' then 'progress' end, ''),
      ('inclusion', case when v_result='inclusion_filed' then 'progress' end, '')
    ) as steps(key, goal, detail) where goal is not null
  loop
    if not exists (select 1 from private.erp_parent_stages s where s.prospect_id=p_prospect_id
      and s.stage=v_step.key and (s.state='confirmed'
         or (s.state=v_step.goal and (v_step.detail='' or s.step=v_step.detail))
         or s.stage_on>v_day
         -- 직접 되돌린 단계나 더 최근의 세부 상태를 지난 활동이 덮지 않는다.
         or ((s.state='none' or v_step.detail<>'')
           and coalesce(s.effective_at,s.updated_at)>=date_trunc('minute',v_at)+interval '1 minute'))) then
      perform public.erp_sales_parent_save_stage(p_prospect_id,
        (select revision from private.erp_parent_prospects where id=p_prospect_id),
        v_step.key,v_step.goal,v_day,'[활동] '||v_note,v_step.detail);
      update private.erp_parent_stages set effective_at=v_at
        where prospect_id=p_prospect_id and stage=v_step.key;
    end if;
  end loop;
  return private.erp_parent_row(p_prospect_id);
end $$;

notify pgrst, 'reload schema';

commit;
