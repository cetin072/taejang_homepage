begin;

create or replace function public.erp_sales_parent_record_activity(p_id uuid, p_prospect_id uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_prospect private.erp_parent_prospects;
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
      and kind = v_kind and stage = v_stage and counterpart = v_counterpart
      and next_action = v_next and next_action_on is not distinct from v_next_on)
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;

  -- Check the locked revision only after returning identical retries.
  if p_data ? 'expected_revision' and p_data->'expected_revision' is distinct from to_jsonb(v_prospect.revision) then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;

  insert into private.erp_parent_activities(id, prospect_id, kind, stage, channel, occurred_at, salesperson,
    counterpart, note, next_action, next_action_on, recorded_by)
  values (p_id, p_prospect_id, v_kind, v_stage, v_channel, v_at, v_salesperson, v_counterpart, v_note, v_next, v_next_on, auth.uid());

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
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at
          and kind not in ('introduction','report','handoff')) as external_contact
  ) latest
  where p.id = p_prospect_id;
  -- 활동 원문과 상대방 정보는 활동 표에만 저장하고 감사에는 식별자와 분류만 남긴다.
  perform private.erp_sales_history('parent_activity', p_id, 'create', null,
    jsonb_build_object('prospect_id', p_prospect_id, 'kind', v_kind, 'stage', v_stage));
  return private.erp_parent_row(p_prospect_id);
end $$;

commit;
