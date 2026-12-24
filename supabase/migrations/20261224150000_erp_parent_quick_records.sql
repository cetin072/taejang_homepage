-- 회사 첫 화면의 바로 기록: 대표번호 칸, 버튼 한 번으로 기록 저장, 방금 기록에 메모 더하기, 되돌리기.
-- 기존 메모·활동·단계는 바꾸지 않는다. 번호를 채워도 revision과 수정 시각은 그대로다.
begin;

alter table private.erp_parent_prospects
  add column phone text not null default '' check (length(phone) <= 100);
-- 메모의 '전화:' 줄이 하나일 때만 옮긴다. 없거나 여럿이면 사람이 직접 넣는다.
update private.erp_parent_prospects p set phone = btrim(found.lines[1], E' \t\r')
from (
  select id, array(select m[1] from regexp_matches(memo, '^전화:[ \t]*([^\n]*)$', 'gn') m) as lines
  from private.erp_parent_prospects
) found
where found.id = p.id and cardinality(found.lines) = 1 and length(btrim(found.lines[1], E' \t\r')) between 1 and 100;

-- 협의 전 회사에 건 첫 전화들의 결과다. 협의 중 회사의 전화는 비워 둔다.
alter table private.erp_parent_activities
  add column call_result text not null default '',
  add constraint erp_parent_activities_call_check
    check (call_result in ('','absent','talked','callback','interested','refused','wrong_number')
      and (call_result = '' or channel = 'phone'));

-- 되돌리기에 쓰는 저장 직전 값. 되돌린 기록의 원문은 활동에서 빼고 여기에만 남긴다.
create table private.erp_parent_quick_records (
  id uuid primary key,
  prospect_id uuid not null references private.erp_parent_prospects(id),
  result text not null,
  request text not null,
  before_data jsonb not null,
  revision integer not null,
  note_request uuid,
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  undone_by uuid references public.profiles(id),
  undone_at timestamptz,
  removed jsonb,
  check ((undone_at is null) = (undone_by is null) and (undone_at is null) = (removed is null))
);
create index erp_parent_quick_records_prospect on private.erp_parent_quick_records (prospect_id, recorded_at desc);
alter table private.erp_parent_quick_records enable row level security;
revoke all on private.erp_parent_quick_records from public, anon, authenticated;

create function private.erp_parent_quick_label(p_result text) returns text
language sql immutable set search_path='' as $$
  select case p_result when 'absent' then '부재중' when 'talked' then '전화 완료' when 'callback' then '다시 전화'
    when 'interested' then '관심 있음' when 'refused' then '거절' when 'wrong_number' then '번호 오류'
    when 'phone' then '전화' when 'kakao' then '카톡' when 'mail' then '메일' when 'meeting' then '미팅' when 'visit' then '방문' end
$$;

create function private.erp_parent_quick_summary(p_prospect_id uuid, p_revision integer) returns jsonb
language sql stable set search_path='' as $$
  with calls as (
    select a.id, a.call_result, a.occurred_at, a.recorded_at,
      (a.occurred_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date as today
    from private.erp_parent_activities a where a.prospect_id = p_prospect_id and a.call_result <> ''
  )
  select jsonb_build_object(
    'calls', jsonb_build_object('count', (select count(*) from calls),
      'today', coalesce((select jsonb_object_agg(t.call_result, t.n)
        from (select call_result, count(*) n from calls where today group by call_result) t), '{}'::jsonb),
      'last', (select jsonb_build_object('result', c.call_result, 'at', c.occurred_at)
        from calls c order by c.occurred_at desc, c.recorded_at desc, c.id desc limit 1)),
    'recent', (select jsonb_build_object('id', a.id, 'occurred_at', a.occurred_at, 'salesperson', a.salesperson,
        'counterpart', a.counterpart, 'channel', a.channel, 'kind', a.kind, 'side', a.side, 'outcome', a.outcome,
        'call_result', a.call_result, 'note', left(a.note, 300))
      from private.erp_parent_activities a where a.prospect_id = p_prospect_id
      order by a.occurred_at desc, a.recorded_at desc, a.id desc limit 1),
    -- 지금 사용자가 오늘 저장했고 그 뒤로 회사가 바뀌지 않은 기록만 메모를 더하거나 되돌린다.
    'quick', (select jsonb_build_object('id', q.id, 'result', q.result, 'at', q.recorded_at)
      from private.erp_parent_quick_records q where q.prospect_id = p_prospect_id and q.revision = p_revision
        and q.undone_at is null and q.recorded_by = auth.uid()
        and (q.recorded_at at time zone 'Asia/Seoul')::date = (now() at time zone 'Asia/Seoul')::date
      order by q.recorded_at desc limit 1))
$$;
revoke all on function private.erp_parent_quick_label(text), private.erp_parent_quick_summary(uuid, integer)
  from public, anon, authenticated;

create or replace function private.erp_parent_row(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id', p.id, 'name', coalesce(party.name, p.name), 'party_id', p.party_id,
    'status', p.status, 'status_note', p.status_note, 'counterpart', p.counterpart,
    'phone', p.phone, 'next_action', p.next_action, 'next_action_on', p.next_action_on, 'memo', p.memo,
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
    'contact_count', a.contact_count, 'engaged_count', a.engaged_count, 'last_contact_at', a.last_contact_at,
    'last_salesperson', a.last_salesperson,
    -- 검색용으로 진행 중인 회사 연결과 거래처 원장 담당의 이름·역할만 싣는다.
    'agents', coalesce((select jsonb_agg(distinct jsonb_build_object('name', g.name, 'role', l.role)) from (
        select s.agent_id, s.role, s.ends_on from private.erp_parent_assignments s where s.prospect_id = p.id
        union all
        select s.agent_id, case s.relationship when 'acquisition' then 'sales' else s.relationship end, s.ends_on
        from public.erp_sales_assignments s where s.party_id = p.party_id
      ) l join public.erp_sales_agents g on g.id = l.agent_id
      where l.ends_on is null or l.ends_on > (now() at time zone 'Asia/Seoul')::date), '[]'::jsonb),
    'stages', coalesce((select jsonb_object_agg(s.stage,
        jsonb_build_object('state', s.state, 'on', s.stage_on, 'note', s.note, 'step', s.step))
      from private.erp_parent_stages s where s.prospect_id = p.id), '{}'::jsonb),
    'topics', (select jsonb_build_object('ours', count(*) filter (where t.state = 'ours'),
        'waiting', count(*) filter (where t.state = 'waiting'), 'agreed', count(*) filter (where t.state = 'agreed'),
        'hold', count(*) filter (where t.state = 'hold')) from private.erp_parent_topic_rows(p.id) t))
    || private.erp_parent_quick_summary(p.id, p.revision)
  from private.erp_parent_prospects p
  left join public.erp_sales_parties party on party.id = p.party_id
  cross join lateral (
    select count(*) filter (where external_contact) as contact_count,
      -- 관심을 보이지 않은 콜드콜은 접촉이지만 협의 시작으로 보지 않는다.
      count(*) filter (where external_contact and call_result in ('','interested')) as engaged_count,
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

create or replace function public.erp_sales_parent_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'crm_version', 2, 'activity_results', true, 'stage_model', 7, 'topics', true, 'quick', true, 'today', (now() at time zone 'Asia/Seoul')::date,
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
      'next_action', a.next_action, 'next_action_on', a.next_action_on, 'topic_id', a.topic_id, 'side', a.side,
      'next_turn', a.next_turn, 'call_result', a.call_result)
      order by a.occurred_at desc, a.recorded_at desc, a.id desc)
    from private.erp_parent_activities a where a.prospect_id = p_id), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at, t.id)
      from private.erp_parent_topic_rows(p_id) t), '[]'::jsonb),
    'topic_events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'topic_id', e.topic_id,
        'from_status', e.from_status, 'status', e.status, 'turn', e.turn, 'title', e.title, 'conclusion', e.conclusion,
        'conclusion_changed', e.conclusion_changed, 'reason', e.reason, 'occurred_at', e.occurred_at,
        'by', coalesce(u.display_name, '')) order by e.id)
      from private.erp_parent_topic_events e join private.erp_parent_topics t on t.id = e.topic_id
      left join public.profiles u on u.id = e.recorded_by where t.prospect_id = p_id), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'agent_id', s.agent_id, 'name', g.name,
        'active', g.active, 'role', s.role, 'starts_on', s.starts_on, 'ends_on', s.ends_on, 'memo', s.memo)
        order by s.ends_on is not null, s.starts_on desc, g.name, s.id)
      from private.erp_parent_assignments s join public.erp_sales_agents g on g.id = s.agent_id
      where s.prospect_id = p_id), '[]'::jsonb),
    -- 거래처 원장의 담당은 읽기만 한다.
    'ledger_assignments', coalesce((select jsonb_agg(jsonb_build_object('agent_id', s.agent_id, 'name', g.name,
        'relationship', s.relationship, 'starts_on', s.starts_on, 'ends_on', s.ends_on)
        order by s.ends_on is not null, s.starts_on desc, g.name, s.id)
      from public.erp_sales_assignments s join public.erp_sales_agents g on g.id = s.agent_id
      where s.party_id = (v_row->>'party_id')::uuid), '[]'::jsonb),
    'agreement_people', coalesce((select jsonb_agg(jsonb_build_object('agent_id', x.agent_id, 'name', g.name,
        'status', x.status, 'roles', x.roles) order by x.status, g.name, x.agent_id)
      from private.erp_parent_agreement_people() x join public.erp_sales_agents g on g.id = x.agent_id
      where x.prospect_id = p_id), '[]'::jsonb),
    'referrer_matches', (select count(*) from public.erp_sales_agents g where g.organization_key = 'taejang'
      and btrim(g.name) = btrim(v_row->>'referrer')),
    -- 이름이 정확히 같은 활성 영업자가 한 명일 때만 제안한다. 자동으로 연결하지 않는다.
    'referrer_agent', (select case when count(*) = 1 then jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name))->0 end
      from public.erp_sales_agents g where g.organization_key = 'taejang' and g.active
        and btrim(g.name) = btrim(v_row->>'referrer')));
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
      'verified_on', v_old.verified_on, 'recontact_condition', v_old.recontact_condition, 'phone', v_old.phone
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
  v_crm.phone := btrim(coalesce(p_data->>'phone',''));
  if length(v_crm.phone)>100 then raise exception 'ERP_INVALID_INPUT'; end if;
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
          v_old.verified_on, v_old.recontact_condition, v_old.phone)
         is distinct from (v_name, v_party, v_status, v_counterpart, v_next, v_memo,
          v_status_note, v_next_on, v_crm.referrer, v_crm.owner, v_crm.reward_candidate, v_crm.employee_count,
          v_crm.employment_status, v_crm.provider, v_crm.provider_end_on, v_crm.info_source,
          v_crm.verified_on, v_crm.recontact_condition, v_crm.phone)
      then raise exception 'ERP_REQUEST_REUSE'; end if;
      return private.erp_parent_row(p_id);
    end if;
    begin
      insert into private.erp_parent_prospects(id, name, party_id, status, status_note, counterpart,
        next_action, next_action_on, next_action_as_of, memo, created_by, updated_by, next_action_at,
        referrer, owner, reward_candidate, employee_count, employment_status, provider, provider_end_on,
        info_source, verified_on, recontact_condition, phone)
      values (p_id, v_name, v_party, v_status, v_status_note, v_counterpart, v_next, v_next_on,
        case when v_next <> '' or v_next_on is not null then (now() at time zone 'Asia/Seoul')::date end, v_memo, auth.uid(), auth.uid(),
        case when v_next <> '' or v_next_on is not null then date_trunc('minute', now()) end,
        v_crm.referrer, v_crm.owner, v_crm.reward_candidate, v_crm.employee_count, v_crm.employment_status, v_crm.provider,
        v_crm.provider_end_on, v_crm.info_source, v_crm.verified_on, v_crm.recontact_condition, v_crm.phone);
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
        verified_on = v_crm.verified_on, recontact_condition = v_crm.recontact_condition, phone = v_crm.phone,
        memo = v_memo, revision = revision + 1, updated_by = auth.uid(), updated_at = now()
      where id = p_id;
    exception when unique_violation then raise exception 'ERP_PARENT_DUPLICATE';
    end;
  end if;
  perform private.erp_sales_history('parent_prospect', p_id,
    case when p_revision = 0 then 'create' else 'update' end, v_before, private.erp_parent_history_state(p_id));
  return private.erp_parent_row(p_id);
end $$;

-- 활동·접촉 단계·다음 일정·상대 창구를 한 번에 저장한다. 수행자는 로그인한 사람, 시각은 서버의 지금이다.
create function public.erp_sales_parent_quick_record(p_id uuid, p_prospect_id uuid, p_revision integer, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_result text;
  v_label text;
  v_call boolean;
  v_note text;
  v_contact text;
  v_on date;
  v_old private.erp_parent_prospects;
  v_quick private.erp_parent_quick_records;
  v_before jsonb;
  v_next text;
  v_next_on date;
  v_request text;
begin
  perform private.erp_sales_guard('write');
  if p_id is null or p_revision is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 16000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if exists(select 1 from jsonb_object_keys(p_data) k where k not in ('result','note','counterpart','next_action_on'))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_result := p_data->>'result';
  v_label := private.erp_parent_quick_label(v_result);
  v_call := v_result in ('absent','talked','callback','interested','refused','wrong_number');
  v_note := btrim(coalesce(p_data->>'note', ''));
  v_contact := btrim(coalesce(p_data->>'counterpart', ''));
  begin
    v_on := nullif(p_data->>'next_action_on', '')::date;
  exception when data_exception then raise exception 'ERP_INVALID_INPUT'; end;
  if v_label is null or length(v_note) > 490 or length(v_contact) > 300
     or (v_result = 'callback') <> (v_on is not null) or not coalesce(isfinite(v_on), true)
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_request := md5(jsonb_build_array(v_result, v_note, v_contact, v_on)::text);

  select * into v_old from private.erp_parent_prospects
    where id = p_prospect_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_quick from private.erp_parent_quick_records where id = p_id;
  if found then
    if v_quick.prospect_id <> p_prospect_id or v_quick.request <> v_request or v_quick.recorded_by <> auth.uid()
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    if v_quick.undone_at is not null then raise exception 'ERP_PARENT_QUICK_UNDONE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;
  if exists(select 1 from private.erp_parent_activities where id = p_id) then raise exception 'ERP_REQUEST_REUSE'; end if;
  if v_old.revision <> p_revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  if v_on < v_today then raise exception 'ERP_PARENT_QUICK_DATE'; end if;

  v_next := v_old.next_action;
  v_next_on := v_old.next_action_on;
  if v_result = 'callback' then
    -- 고객과 확정한 약속은 전화 일정으로 덮지 않는다.
    if v_next ~ '^\[(고객 약속 확정|고객 확정|일정 확정|약속 확정|확정)\]' then raise exception 'ERP_PARENT_QUICK_PROMISED'; end if;
    v_next := '다시 전화';
    v_next_on := v_on;
  elsif v_call and v_result <> 'absent' and v_next = '다시 전화' then
    -- 다시 걸기로 한 전화를 마쳤다. 부재중이면 일정을 남긴다.
    v_next := '';
    v_next_on := null;
  end if;
  if v_result = 'interested' and v_next = '' and v_next_on is null then
    v_next := '자료 발송 · 후속 연락';
    v_next_on := v_today;
  end if;

  v_before := jsonb_build_object('counterpart', v_old.counterpart, 'next_action', v_old.next_action,
    'next_action_on', v_old.next_action_on, 'next_action_as_of', v_old.next_action_as_of, 'next_action_at', v_old.next_action_at,
    'contact', (select to_jsonb(s) from private.erp_parent_stages s where s.prospect_id = p_prospect_id and s.stage = 'contact'));
  perform public.erp_sales_parent_record_activity(p_id, p_prospect_id, jsonb_build_object('expected_revision', p_revision,
    'kind', case when v_result in ('meeting','visit') then 'meeting' when v_call then 'contact' else 'followup' end,
    'stage', case when v_call then 'contact' else '' end,
    'channel', case when v_call or v_result = 'phone' then 'phone' when v_result in ('mail','visit') then v_result else 'other' end,
    'occurred_at', now(),
    -- 메일은 보낸 것으로 보고 접촉 횟수에서 뺀다.
    'outcome', case when v_result in ('absent','wrong_number') then 'attempt' when v_call then 'connected' when v_result = 'mail' then 'notice' else '' end,
    'salesperson', coalesce((select left(nullif(btrim(display_name), ''), 60) from public.profiles where id = auth.uid()), '담당자'),
    'counterpart', v_contact,
    'note', case v_result when 'kakao' then '[카톡] ' when 'meeting' then '[미팅] ' else '' end || coalesce(nullif(v_note, ''), v_label),
    'next_action', v_next, 'next_action_on', v_next_on));
  if v_call then update private.erp_parent_activities set call_result = v_result where id = p_id; end if;
  -- 부재중이어도 알아낸 담당자·직통번호는 다음 통화에 쓴다.
  update private.erp_parent_prospects set counterpart = v_contact where id = p_prospect_id and v_contact <> '';
  insert into private.erp_parent_quick_records(id, prospect_id, result, request, before_data, revision, recorded_by)
  values (p_id, p_prospect_id, v_result, v_request, v_before,
    (select revision from private.erp_parent_prospects where id = p_prospect_id), auth.uid());
  return private.erp_parent_row(p_prospect_id);
end $$;

-- 메모 더하기와 되돌리기가 함께 쓰는 확인. 회사 행을 잠그고, 이미 되돌린 기록은 부른 쪽이 판단한다.
create function private.erp_parent_quick_lock(p_id uuid) returns private.erp_parent_quick_records
language plpgsql set search_path='' as $$
declare
  v_quick private.erp_parent_quick_records;
  v_revision integer;
begin
  select * into v_quick from private.erp_parent_quick_records where id = p_id;
  select revision into v_revision from private.erp_parent_prospects
    where id = v_quick.prospect_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_quick from private.erp_parent_quick_records where id = p_id;
  if v_quick.recorded_by <> auth.uid() or v_quick.undone_at is null and (v_quick.revision <> v_revision
     or (v_quick.recorded_at at time zone 'Asia/Seoul')::date <> (now() at time zone 'Asia/Seoul')::date)
  then raise exception 'ERP_PARENT_QUICK_LOCKED'; end if;
  return v_quick;
end $$;
revoke all on function private.erp_parent_quick_lock(uuid) from public, anon, authenticated;

-- 방금 기록에 메모를 잇는다. 새 활동을 만들지 않으므로 접촉 횟수는 그대로다.
create function public.erp_sales_parent_quick_note(p_id uuid, p_request uuid, p_note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_quick private.erp_parent_quick_records;
  v_note text := btrim(coalesce(p_note, ''));
  v_old text;
  v_label text;
begin
  perform private.erp_sales_guard('write');
  if p_request is null or v_note = '' then raise exception 'ERP_INVALID_INPUT'; end if;
  v_quick := private.erp_parent_quick_lock(p_id);
  if v_quick.undone_at is not null then raise exception 'ERP_PARENT_QUICK_UNDONE'; end if;
  -- 응답을 받지 못한 같은 요청은 한 번만 붙인다.
  if v_quick.note_request = p_request then return private.erp_parent_row(v_quick.prospect_id); end if;
  select note into v_old from private.erp_parent_activities where id = p_id;
  v_label := private.erp_parent_quick_label(v_quick.result);
  -- 버튼 이름만 저장된 기록이면 그 자리에 메모를 넣는다.
  v_note := case when v_old = v_label then v_note when v_old = '[' || v_label || '] ' || v_label then '[' || v_label || '] ' || v_note
    else v_old || E'\n' || v_note end;
  if length(v_note) > 2000 then raise exception 'ERP_PARENT_QUICK_LONG'; end if;
  update private.erp_parent_activities set note = v_note where id = p_id;
  update private.erp_parent_prospects set revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = v_quick.prospect_id;
  update private.erp_parent_quick_records set revision = revision + 1, note_request = p_request where id = p_id;
  perform private.erp_sales_history('parent_activity', p_id, 'append_note', jsonb_build_object('note_length', length(v_old)),
    jsonb_build_object('prospect_id', v_quick.prospect_id, 'note_length', length(v_note)));
  return private.erp_parent_row(v_quick.prospect_id);
end $$;

-- 저장 직전 값으로 되돌린다. revision은 되돌리지 않고 올려 다른 화면의 저장을 막는다.
create function public.erp_sales_parent_quick_undo(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_quick private.erp_parent_quick_records;
  v_before private.erp_parent_prospects;
  v_contact private.erp_parent_stages;
  v_state jsonb;
begin
  perform private.erp_sales_guard('write');
  v_quick := private.erp_parent_quick_lock(p_id);
  if v_quick.undone_at is not null then return private.erp_parent_row(v_quick.prospect_id); end if;
  v_state := private.erp_parent_history_state(v_quick.prospect_id);
  v_before := jsonb_populate_record(null::private.erp_parent_prospects, v_quick.before_data);
  if v_quick.before_data->'contact' = 'null'::jsonb then
    delete from private.erp_parent_stages where prospect_id = v_quick.prospect_id and stage = 'contact';
  else
    v_contact := jsonb_populate_record(null::private.erp_parent_stages, v_quick.before_data->'contact');
    update private.erp_parent_stages set state = v_contact.state, stage_on = v_contact.stage_on, note = v_contact.note,
      step = v_contact.step, updated_by = v_contact.updated_by, updated_at = v_contact.updated_at,
      effective_at = v_contact.effective_at where prospect_id = v_quick.prospect_id and stage = 'contact';
  end if;
  update private.erp_parent_quick_records set undone_by = auth.uid(), undone_at = now(),
    removed = (select to_jsonb(a) from private.erp_parent_activities a where a.id = p_id) where id = p_id;
  delete from private.erp_parent_activities where id = p_id;
  update private.erp_parent_prospects set counterpart = v_before.counterpart, next_action = v_before.next_action,
    next_action_on = v_before.next_action_on, next_action_as_of = v_before.next_action_as_of,
    next_action_at = v_before.next_action_at, revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = v_quick.prospect_id;
  perform private.erp_sales_history('parent_activity', p_id, 'undo_quick', v_state,
    private.erp_parent_history_state(v_quick.prospect_id) || jsonb_build_object('prospect_id', v_quick.prospect_id));
  return private.erp_parent_row(v_quick.prospect_id);
end $$;

revoke all on function public.erp_sales_parent_quick_record(uuid, uuid, integer, jsonb),
  public.erp_sales_parent_quick_note(uuid, uuid, text), public.erp_sales_parent_quick_undo(uuid) from public, anon, authenticated;
grant execute on function public.erp_sales_parent_quick_record(uuid, uuid, integer, jsonb),
  public.erp_sales_parent_quick_note(uuid, uuid, text), public.erp_sales_parent_quick_undo(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
