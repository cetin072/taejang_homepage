-- 모회사 협의를 안건별로 정리하고 등록 영업자를 회사에 연결한다.
-- 협의 기록은 기존 활동 한 건이며 안건과 방향만 더한다. 기존 활동·단계·약정·거래처 담당은 바꾸지 않는다.
begin;

create table private.erp_parent_topics (
  id uuid primary key,
  prospect_id uuid not null references private.erp_parent_prospects(id),
  title text not null check (length(btrim(title)) between 1 and 60),
  conclusion text not null default '' check (length(conclusion) <= 300),
  -- 우리 차례·답 기다림은 저장하지 않고 열린 안건의 마지막 기록과 직접 바꾼 차례에서 계산한다.
  status text not null default 'open' check (status in ('open','agreed','hold')),
  revision integer not null default 1,
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (prospect_id, id),
  check (status <> 'agreed' or length(btrim(conclusion)) > 0)
);
create unique index erp_parent_topics_title
  on private.erp_parent_topics (prospect_id, lower(regexp_replace(title, '[[:space:]]', '', 'g')));

alter table private.erp_parent_activities
  drop constraint erp_parent_activities_note_check,
  add constraint erp_parent_activities_note_check check (length(btrim(note)) between 1 and 2000),
  add column topic_id uuid,
  add column side text not null default '',
  -- 비어 있으면 방향으로 정한다. 상대가 '다음 주에 답 주겠다'고 한 기록처럼 다를 때만 저장한다.
  add column next_turn text not null default '',
  add constraint erp_parent_activities_turn_check
    check (next_turn in ('','ours','waiting') and (next_turn = '' or side in ('them','us'))),
  add constraint erp_parent_activities_side_check
    check (side in ('','them','us','internal') and (topic_id is null) = (side = '')),
  add constraint erp_parent_activities_topic_fkey
    foreign key (prospect_id, topic_id) references private.erp_parent_topics(prospect_id, id);
create index erp_parent_activities_topic
  on private.erp_parent_activities (topic_id, occurred_at desc, recorded_at desc) where topic_id is not null;

-- 합의·재협의·보류·차례·문구가 바뀐 사실을 쌓기만 한다. 안건 표에는 현재 값만 남는다.
create table private.erp_parent_topic_events (
  id bigint generated always as identity primary key,
  topic_id uuid not null references private.erp_parent_topics(id),
  revision integer not null,
  from_status text not null check (from_status in ('','open','agreed','hold')),
  status text not null check (status in ('open','agreed','hold')),
  turn text not null default '' check (turn in ('','ours','waiting')),
  title text not null default '' check (length(title) <= 60),
  conclusion text not null default '' check (length(conclusion) <= 300),
  conclusion_changed boolean not null,
  reason text not null default '' check (length(reason) <= 300),
  -- 활동과 함께 바꿨으면 그 활동의 시각이다.
  occurred_at timestamptz not null,
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now()
);
create index erp_parent_topic_events_topic on private.erp_parent_topic_events (topic_id, id desc);
create function private.erp_parent_topic_events_locked() returns trigger language plpgsql set search_path='' as $$
begin raise exception using errcode = '55000', message = 'ERP_HISTORY_IMMUTABLE'; end $$;
create trigger erp_parent_topic_events_locked before update or delete on private.erp_parent_topic_events
  for each row execute function private.erp_parent_topic_events_locked();

-- 회사 ID가 유치 전후와 월간 서류 등재 뒤에도 같으므로 연결도 그대로 이어진다. 삭제하지 않고 종료한다.
create table private.erp_parent_assignments (
  id uuid primary key,
  prospect_id uuid not null references private.erp_parent_prospects(id),
  agent_id uuid not null references public.erp_sales_agents(id),
  role text not null check (role in ('referral','sales','management')),
  starts_on date not null,
  ends_on date,
  memo text not null default '' check (length(memo) <= 500),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  ended_by uuid references public.profiles(id),
  ended_at timestamptz,
  check (ends_on is null or ends_on >= starts_on),
  check ((ends_on is null) = (ended_by is null) and (ends_on is null) = (ended_at is null))
);
create unique index erp_parent_assignments_open
  on private.erp_parent_assignments (prospect_id, agent_id, role) where ends_on is null;
create index erp_parent_assignments_agent on private.erp_parent_assignments (agent_id);

alter table private.erp_parent_topics enable row level security;
alter table private.erp_parent_topic_events enable row level security;
alter table private.erp_parent_assignments enable row level security;
revoke all on private.erp_parent_topics, private.erp_parent_topic_events, private.erp_parent_assignments from public, anon, authenticated;

create function private.erp_parent_topic_rows(p_prospect_id uuid)
returns table (id uuid, title text, conclusion text, status text, revision integer, state text, turn text, turn_at timestamptz,
  last_side text, last_at timestamptz, agreed_at timestamptz, created_at timestamptz, updated_at timestamptz)
language sql stable set search_path='' as $$
  select t.id, t.title, t.conclusion, t.status, t.revision,
    case when t.status <> 'open' then t.status else now_turn.turn end, now_turn.turn,
    case when now_turn.manual then manual.occurred_at else latest.occurred_at end,
    latest.side, latest.occurred_at,
    case when t.status = 'agreed' then (select e.occurred_at from private.erp_parent_topic_events e
      where e.topic_id = t.id and e.status = 'agreed' and e.from_status <> 'agreed' order by e.id desc limit 1) end,
    t.created_at, t.updated_at
  from private.erp_parent_topics t
  left join lateral (
    select a.side, a.next_turn, a.occurred_at, a.recorded_at from private.erp_parent_activities a
    where a.topic_id = t.id and a.side in ('them','us')
    order by a.occurred_at desc, a.recorded_at desc, a.id desc limit 1
  ) latest on true
  left join lateral (
    select e.turn, e.occurred_at, e.recorded_at from private.erp_parent_topic_events e
    where e.topic_id = t.id and e.turn <> '' order by e.id desc limit 1
  ) manual on true
  -- 직접 바꾼 차례는 그 뒤의 새 상대·우리 기록이 있을 때까지 유지한다.
  cross join lateral (select manual.turn is not null and (latest.side is null
    or latest.occurred_at <= manual.occurred_at or latest.recorded_at <= manual.recorded_at) as manual) pick
  cross join lateral (select pick.manual, case when pick.manual then manual.turn
    when latest.next_turn <> '' then latest.next_turn
    when latest.side = 'us' then 'waiting' else 'ours' end as turn) now_turn
  where t.prospect_id = p_prospect_id
$$;

-- 회사 행을 잠근 호출자만 쓴다. null은 그대로 둔다는 뜻이다. 감사에는 안건 원문을 넣지 않는다.
create function private.erp_parent_topic_put(p_id uuid, p_prospect_id uuid, p_create boolean,
  p_title text, p_conclusion text, p_status text, p_at timestamptz, p_turn text default null, p_reason text default null)
returns void language plpgsql set search_path='' as $$
declare
  v_old private.erp_parent_topics;
  v_new private.erp_parent_topics;
  v_turn text := '';
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into v_old from private.erp_parent_topics where id = p_id for update;
  if p_create and v_old.id is not null then raise exception 'ERP_REQUEST_REUSE'; end if;
  if not p_create and v_old.prospect_id is distinct from p_prospect_id then raise exception 'ERP_NOT_FOUND'; end if;
  v_new := v_old;
  v_new.title := btrim(coalesce(p_title, v_old.title, ''));
  v_new.conclusion := btrim(coalesce(p_conclusion, v_old.conclusion, ''));
  v_new.status := coalesce(p_status, v_old.status, 'open');
  if length(v_new.title) not between 1 and 60 or length(v_new.conclusion) > 300
     or v_new.status not in ('open','agreed','hold') or length(v_reason) > 300
     or p_turn is not null and (p_turn not in ('ours','waiting') or v_new.status <> 'open')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if v_new.status = 'agreed' and v_new.conclusion = '' then raise exception 'ERP_PARENT_CONCLUSION_REQUIRED'; end if;
  if p_turn is not null then
    select case when t.turn <> p_turn then p_turn else '' end into v_turn
      from private.erp_parent_topic_rows(p_prospect_id) t where t.id = p_id;
  end if;
  if v_turn = '' and (v_new.title, v_new.conclusion, v_new.status) is not distinct from (v_old.title, v_old.conclusion, v_old.status)
  then
    -- 사유만 적고 바뀐 것이 없으면 조용히 버리지 않는다.
    if v_reason <> '' then raise exception 'ERP_PARENT_TOPIC_UNCHANGED'; end if;
    return;
  end if;
  begin
    if p_create then
      insert into private.erp_parent_topics(id, prospect_id, title, conclusion, status, created_by, updated_by)
      values (p_id, p_prospect_id, v_new.title, v_new.conclusion, v_new.status, auth.uid(), auth.uid());
    else
      update private.erp_parent_topics set title = v_new.title, conclusion = v_new.conclusion, status = v_new.status,
        revision = revision + 1, updated_by = auth.uid(), updated_at = now() where id = p_id;
    end if;
  exception when unique_violation then raise exception 'ERP_PARENT_TOPIC_DUPLICATE'; end;
  -- 협의 중인 새 안건은 첫 기록이 시작을 알리므로 변경 줄을 만들지 않는다.
  if not p_create or v_new.status <> 'open' then
    insert into private.erp_parent_topic_events(topic_id, revision, from_status, status, turn, title,
      conclusion, conclusion_changed, reason, occurred_at, recorded_by)
    values (p_id, coalesce(v_old.revision, 0) + 1, coalesce(v_old.status, ''), v_new.status, v_turn,
      case when v_new.title is distinct from v_old.title and not p_create then v_new.title else '' end,
      v_new.conclusion, v_new.conclusion is distinct from coalesce(v_old.conclusion, ''), v_reason, p_at, auth.uid());
  end if;
  perform private.erp_sales_history('parent_topic', p_id, case when p_create then 'create' else 'update' end,
    case when not p_create then jsonb_build_object('status', v_old.status, 'revision', v_old.revision) end,
    jsonb_build_object('prospect_id', p_prospect_id, 'status', v_new.status, 'revision', coalesce(v_old.revision, 0) + 1,
      'turn', v_turn, 'title_changed', v_new.title is distinct from v_old.title,
      'conclusion_changed', v_new.conclusion is distinct from coalesce(v_old.conclusion, '')));
end $$;
revoke all on function private.erp_parent_topic_rows(uuid),
  private.erp_parent_topic_put(uuid, uuid, boolean, text, text, text, timestamptz, text, text),
  private.erp_parent_topic_events_locked() from public, anon, authenticated;

-- 약정 참여자의 유무와 역할만 알린다. 금액은 약정 조회에서만 본다.
create function private.erp_parent_agreement_people()
returns table (prospect_id uuid, agent_id uuid, status text, roles jsonb)
language sql stable set search_path='' as $$
  select distinct t.prospect_id, (person->>'agent_id')::uuid, t.status, person->'roles'
  from (
    select a.prospect_id, a.status, a.terms from private.erp_parent_active_agreements a
    union all
    select latest.prospect_id, latest.status, latest.terms from (
      select distinct on (group_id) * from private.erp_parent_agreements order by group_id, version desc
    ) latest where latest.status = 'draft'
  ) t cross join lateral jsonb_array_elements(t.terms->'participants') person
$$;
revoke all on function private.erp_parent_agreement_people() from public, anon, authenticated;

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

create or replace function public.erp_sales_parent_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'crm_version', 2, 'activity_results', true, 'stage_model', 7, 'topics', true, 'today', (now() at time zone 'Asia/Seoul')::date,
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
      'next_turn', a.next_turn)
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
  v_topic uuid;
  v_side text;
  v_turn text;
  v_plan boolean;
  v_request text;
begin
  perform private.erp_sales_guard('write');
  if p_id is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 16000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_kind := coalesce(p_data->>'kind','contact');
  v_stage := coalesce(p_data->>'stage','');
  if v_kind not in ('contact','introduction','report','first_material','followup','reply','meeting','handoff')
     or v_stage not in ('','contact','material','review','verbal','contract','payment','register','inclusion')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_topic := nullif(p_data->>'topic_id','')::uuid;
  v_side := coalesce(p_data->>'side','');
  v_turn := coalesce(p_data->>'next_turn','');
  if v_turn not in ('','ours','waiting') or (v_turn <> '' and v_side not in ('them','us'))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if (v_topic is null) <> (v_side = '') or v_side not in ('','them','us','internal')
     or (v_topic is null and p_data ?| array['topic_title','topic_status','topic_conclusion'])
     -- 내부 메모는 접촉으로 세지 않는 활동 종류로만 남긴다.
     or (v_side <> '' and (v_side = 'internal') <> (v_kind in ('introduction','report','handoff')))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  -- 우리 쪽에서 보내기만 한 답변은 접촉이 아니다. 통화·면담은 결과를 고르지 않아도 접촉이다.
  if v_side = 'us' and v_result = '' and v_kind in ('contact','followup') and p_data->>'channel' in ('mail','other')
  then v_result := 'notice'; end if;
  if v_side = 'them' and not private.erp_parent_is_contact(v_kind, v_result)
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
  -- 협의 기록은 다음 할 일을 함께 보냈을 때만 계획을 바꾼다.
  v_plan := v_topic is null or p_data ?| array['next_action','next_action_on'];
  v_request := case when v_topic is not null then md5(jsonb_build_array(p_data->'topic_title',
    p_data->'topic_status', p_data->'topic_conclusion')::text) end;
  if v_channel is null or v_channel not in ('visit','phone','mail','other') or v_at is null
     or not isfinite(v_at) or v_at > now() + interval '5 minutes'
     or length(v_salesperson) not between 1 and 60 or length(v_counterpart) > 300
     or length(v_note) not between 1 and (case when v_topic is null then 500 else 2000 end) or length(v_next) > 500
     or not coalesce(isfinite(v_next_on), true)
  then raise exception 'ERP_INVALID_INPUT'; end if;

  select * into v_prospect from private.erp_parent_prospects
    where id = p_prospect_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if exists(select 1 from private.erp_parent_activities where id = p_id) then
    if not exists(select 1 from private.erp_parent_activities where id = p_id and prospect_id = p_prospect_id
      and channel = v_channel and occurred_at = v_at and salesperson = v_salesperson and note = v_note
      and outcome = v_result and kind = v_kind and stage = v_stage and counterpart = v_counterpart
      and next_action = v_next and next_action_on is not distinct from v_next_on
      and topic_id is not distinct from v_topic and side = v_side and next_turn = v_turn)
      -- 안건 제목·상태·결론까지 같은 요청인지 원문 없이 대조한다.
      or (v_topic is not null and not exists(select 1 from public.erp_sales_history
        where entity_kind = 'parent_activity' and entity_id = p_id and action = 'create'
          and after_data->>'topic_request' = v_request))
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;

  -- Check the locked revision only after returning identical retries.
  if p_data ? 'expected_revision' and p_data->'expected_revision' is distinct from to_jsonb(v_prospect.revision) then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;

  if v_topic is not null then
    perform private.erp_parent_topic_put(v_topic, p_prospect_id, p_data ? 'topic_title',
      p_data->>'topic_title', p_data->>'topic_conclusion', p_data->>'topic_status', v_at);
  end if;

  insert into private.erp_parent_activities(id, prospect_id, topic_id, side, next_turn, outcome, kind, stage, channel, occurred_at, salesperson,
    counterpart, note, next_action, next_action_on, recorded_by)
  values (p_id, p_prospect_id, v_topic, v_side, v_turn, v_result, v_kind, v_stage, v_channel, v_at, v_salesperson, v_counterpart, v_note, v_next, v_next_on, auth.uid());

  update private.erp_parent_prospects p set
    next_action = case when latest.plan then v_next else p.next_action end,
    next_action_on = case when latest.plan then v_next_on else p.next_action_on end,
    next_action_as_of = case when latest.plan then v_day else p.next_action_as_of end,
    next_action_at = case when latest.plan then v_at else p.next_action_at end,
    counterpart = case when latest.external_contact then v_counterpart else p.counterpart end,
    revision = p.revision + 1, updated_by = auth.uid(), updated_at = now()
  -- 내부 활동은 일정이 있을 때만 계획에 반영하며 외부 창구의 기준 시각에는 영향을 주지 않는다.
  from (select
    v_plan and (v_kind not in ('introduction','report','handoff') or v_next <> '' or v_next_on is not null)
      and (v_prospect.next_action_at is null or v_at >= v_prospect.next_action_at)
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at
          and (kind not in ('introduction','report','handoff') or next_action <> '' or next_action_on is not null)
          and (topic_id is null or next_action <> '' or next_action_on is not null)) as plan,
    private.erp_parent_is_contact(v_kind, v_result) and v_counterpart <> ''
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at
          and private.erp_parent_is_contact(kind, outcome)) as external_contact
  ) latest
  where p.id = p_prospect_id;
  -- 활동 원문과 상대방 정보는 활동 표에만 저장하고 감사에는 식별자와 분류만 남긴다.
  perform private.erp_sales_history('parent_activity', p_id, 'create', null,
    jsonb_build_object('prospect_id', p_prospect_id, 'kind', v_kind, 'stage', v_stage)
      || case when v_topic is null then '{}'::jsonb
        else jsonb_build_object('topic_id', v_topic, 'side', v_side, 'topic_request', v_request) end);
  -- The prospect lock serializes every stage change. A failed stage rolls back the activity.
  for v_step in
    select * from (values
      ('contact', case when v_result='attempt' then 'progress'
        when v_result in ('connected','discussion','connected_received','meeting_received',
          'verbal_confirmed','contract_negotiating','contract_final') then 'confirmed' end, ''),
      ('material', case when v_result='sent' then 'progress'
        when v_result in ('received','connected_received','meeting_received') then 'confirmed' end, ''),
      ('review', case when v_result in ('discussion','meeting_received') or v_topic is not null then 'progress' end, ''),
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
        v_step.key,v_step.goal,v_day,'[활동] '||left(v_note, 900),v_step.detail);
      update private.erp_parent_stages set effective_at=v_at
        where prospect_id=p_prospect_id and stage=v_step.key;
    end if;
  end loop;
  return private.erp_parent_row(p_prospect_id);
end $$;

-- 안건의 제목·결론·상태·차례만 고친다. 새 안건은 첫 기록 또는 기존 활동 연결과 함께만 만든다.
create function public.erp_sales_parent_save_topic(p_id uuid, p_revision integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_prospect uuid;
  v_old private.erp_parent_topics;
begin
  perform private.erp_sales_guard('write');
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 16000
     or p_data = '{}'::jsonb or exists(select 1 from jsonb_each(p_data) d
       where d.key not in ('title','conclusion','status','turn','reason') or jsonb_typeof(d.value) <> 'string')
  then raise exception 'ERP_INVALID_INPUT'; end if;
  select prospect_id into v_prospect from private.erp_parent_topics where id = p_id;
  perform 1 from private.erp_parent_prospects where id = v_prospect and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_old from private.erp_parent_topics where id = p_id;
  if p_revision is distinct from v_old.revision then
    -- 응답을 받지 못한 같은 요청은 저장된 결과를 돌려준다.
    if v_old.revision = p_revision + 1 and v_old.updated_by = auth.uid()
       and v_old.title = btrim(coalesce(p_data->>'title', v_old.title))
       and v_old.conclusion = btrim(coalesce(p_data->>'conclusion', v_old.conclusion))
       and v_old.status = coalesce(p_data->>'status', v_old.status)
       and (p_data->>'turn' is null or p_data->>'turn' = (select t.turn from private.erp_parent_topic_rows(v_prospect) t where t.id = p_id))
       and exists(select 1 from private.erp_parent_topic_events e where e.topic_id = p_id and e.revision = v_old.revision
         and e.reason = btrim(coalesce(p_data->>'reason', '')))
    then return private.erp_parent_row(v_prospect); end if;
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  perform private.erp_parent_topic_put(p_id, v_prospect, false, p_data->>'title', p_data->>'conclusion', p_data->>'status',
    now(), p_data->>'turn', p_data->>'reason');
  update private.erp_parent_prospects set revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = v_prospect;
  return private.erp_parent_row(v_prospect);
end $$;

-- 활동 원문과 집계는 바꾸지 않고 안건·방향만 연결하거나 푼다. p_title이 있으면 새 안건을 함께 만든다.
create function public.erp_sales_parent_link_activity(p_activity_id uuid, p_revision integer, p_topic_id uuid,
  p_side text, p_title text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_activities;
  v_revision integer;
  v_side text := coalesce(p_side, '');
begin
  perform private.erp_sales_guard('write');
  if v_side not in ('','them','us','internal') or (p_topic_id is null) <> (v_side = '')
     or (p_topic_id is null and p_title is not null) then raise exception 'ERP_INVALID_INPUT'; end if;
  select * into v_old from private.erp_parent_activities where id = p_activity_id;
  select revision into v_revision from private.erp_parent_prospects
    where id = v_old.prospect_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_old from private.erp_parent_activities where id = p_activity_id;
  if v_old.topic_id is not distinct from p_topic_id and v_old.side = v_side
     and (p_title is null or exists(select 1 from private.erp_parent_topics where id = p_topic_id and title = btrim(p_title)))
  then return private.erp_parent_row(v_old.prospect_id); end if;
  if p_revision is distinct from v_revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  if p_title is not null then
    perform private.erp_parent_topic_put(p_topic_id, v_old.prospect_id, true, p_title, null, null, now());
  elsif p_topic_id is not null and not exists(select 1 from private.erp_parent_topics
    where id = p_topic_id and prospect_id = v_old.prospect_id) then raise exception 'ERP_NOT_FOUND';
  end if;
  update private.erp_parent_activities set topic_id = p_topic_id, side = v_side,
    next_turn = case when side = v_side then next_turn else '' end where id = p_activity_id;
  update private.erp_parent_prospects set revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = v_old.prospect_id;
  perform private.erp_sales_history('parent_activity', p_activity_id, 'link_topic',
    jsonb_build_object('topic_id', v_old.topic_id, 'side', v_old.side, 'next_turn', v_old.next_turn),
    jsonb_build_object('prospect_id', v_old.prospect_id, 'topic_id', p_topic_id, 'side', v_side));
  return private.erp_parent_row(v_old.prospect_id);
end $$;

-- 연결은 담당 표시일 뿐이다. 보상 약정이나 거래처 원장의 담당을 만들거나 바꾸지 않는다.
create function public.erp_sales_parent_assign(p_id uuid, p_prospect_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_agent uuid;
  v_role text;
  v_start date;
  v_memo text;
  v_old private.erp_parent_assignments;
begin
  perform private.erp_sales_guard('write');
  if p_id is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 16000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_agent := nullif(p_data->>'agent_id','')::uuid;
  v_role := coalesce(p_data->>'role','');
  v_start := nullif(p_data->>'starts_on','')::date;
  v_memo := btrim(coalesce(p_data->>'memo',''));
  if v_role not in ('referral','sales','management') or v_agent is null or v_start is null or not isfinite(v_start)
     or v_start > v_today or length(v_memo) > 500 then raise exception 'ERP_INVALID_INPUT'; end if;
  perform 1 from private.erp_parent_prospects where id = p_prospect_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_old from private.erp_parent_assignments where id = p_id;
  if found then
    if (v_old.prospect_id, v_old.agent_id, v_old.role, v_old.starts_on, v_old.memo)
      is distinct from (p_prospect_id, v_agent, v_role, v_start, v_memo) then raise exception 'ERP_REQUEST_REUSE'; end if;
    return public.erp_sales_parent_detail(p_prospect_id);
  end if;
  if not exists(select 1 from public.erp_sales_agents where id = v_agent and organization_key = 'taejang' and active)
  then raise exception 'ERP_PARENT_AGENT'; end if;
  begin
    insert into private.erp_parent_assignments(id, prospect_id, agent_id, role, starts_on, memo, created_by)
    values (p_id, p_prospect_id, v_agent, v_role, v_start, v_memo, auth.uid());
  exception when unique_violation then raise exception 'ERP_PARENT_ASSIGNMENT_DUPLICATE'; end;
  perform private.erp_sales_history('parent_assignment', p_id, 'create', null,
    jsonb_build_object('prospect_id', p_prospect_id, 'agent_id', v_agent, 'role', v_role, 'starts_on', v_start));
  return public.erp_sales_parent_detail(p_prospect_id);
end $$;

create function public.erp_sales_parent_end_assignment(p_id uuid, p_on date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_old private.erp_parent_assignments;
begin
  perform private.erp_sales_guard('write');
  select * into v_old from private.erp_parent_assignments where id = p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if v_old.ends_on is not null then
    if v_old.ends_on is distinct from p_on then raise exception 'ERP_PARENT_ASSIGNMENT_ENDED'; end if;
    return public.erp_sales_parent_detail(v_old.prospect_id);
  end if;
  if p_on is null or p_on < v_old.starts_on or p_on > (now() at time zone 'Asia/Seoul')::date
  then raise exception 'ERP_PARENT_ASSIGNMENT_DATE'; end if;
  update private.erp_parent_assignments set ends_on = p_on, ended_by = auth.uid(), ended_at = now() where id = p_id;
  perform private.erp_sales_history('parent_assignment', p_id, 'end', jsonb_build_object('ends_on', null),
    jsonb_build_object('prospect_id', v_old.prospect_id, 'agent_id', v_old.agent_id, 'role', v_old.role, 'ends_on', p_on));
  return public.erp_sales_parent_detail(v_old.prospect_id);
end $$;

-- 역할 변경은 종료와 새 연결을 한 번에 저장한다. 어느 한쪽이 실패하면 둘 다 남지 않는다.
create function public.erp_sales_parent_change_assignment(p_id uuid, p_new_id uuid, p_role text, p_on date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_old private.erp_parent_assignments;
begin
  perform private.erp_sales_guard('write');
  select * into v_old from private.erp_parent_assignments where id = p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if p_new_id is null or p_role is not distinct from v_old.role then raise exception 'ERP_INVALID_INPUT'; end if;
  if v_old.ends_on is not null and not exists(select 1 from private.erp_parent_assignments where id = p_new_id)
  then raise exception 'ERP_PARENT_ASSIGNMENT_ENDED'; end if;
  perform public.erp_sales_parent_end_assignment(p_id, p_on);
  return public.erp_sales_parent_assign(p_new_id, v_old.prospect_id,
    jsonb_build_object('agent_id', v_old.agent_id, 'role', p_role, 'starts_on', p_on, 'memo', v_old.memo));
end $$;

-- 영업자별 회사 묶음의 재료. 출처를 구분해 돌려주고 약정은 유무와 역할만 알린다. 금액은 약정 조회에서만 본다.
create function public.erp_sales_parent_agents() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'agents', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'phone', g.phone, 'memo', g.memo,
        'active', g.active, 'revision', g.revision,
        -- 활동의 수행자는 이름 글자다. 동명이인이 있으면 누구의 활동인지 알 수 없어 비워 둔다.
        'last_activity_at', case when (select count(*) from public.erp_sales_agents n
            where n.organization_key = 'taejang' and btrim(n.name) = btrim(g.name)) = 1
          then (select max(a.occurred_at) from private.erp_parent_activities a where a.salesperson = btrim(g.name)) end)
        order by g.active desc, g.name, g.id)
      from public.erp_sales_agents g where g.organization_key = 'taejang'), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(to_jsonb(l) order by l.starts_on desc, l.source, l.agent_id) from (
        select 'company' as source, s.prospect_id, null::text as party_name, s.agent_id, s.role, s.starts_on, s.ends_on
        from private.erp_parent_assignments s
        union all
        select 'ledger', p.id, c.name, s.agent_id,
          case s.relationship when 'acquisition' then 'sales' else s.relationship end, s.starts_on, s.ends_on
        from public.erp_sales_assignments s
        join public.erp_sales_parties c on c.id = s.party_id and c.organization_key = 'taejang'
        left join private.erp_parent_prospects p on p.party_id = c.id
        -- 상품 거래처의 담당은 모회사 영업이 아니다.
        where p.id is not null or c.document_company_id is not null
      ) l), '[]'::jsonb),
    'agreements', coalesce((select jsonb_agg(to_jsonb(x)) from private.erp_parent_agreement_people() x), '[]'::jsonb));
end $$;

revoke all on function public.erp_sales_parent_save_topic(uuid, integer, jsonb),
  public.erp_sales_parent_link_activity(uuid, integer, uuid, text, text),
  public.erp_sales_parent_assign(uuid, uuid, jsonb), public.erp_sales_parent_end_assignment(uuid, date),
  public.erp_sales_parent_change_assignment(uuid, uuid, text, date), public.erp_sales_parent_agents() from public, anon, authenticated;
grant execute on function public.erp_sales_parent_save_topic(uuid, integer, jsonb),
  public.erp_sales_parent_link_activity(uuid, integer, uuid, text, text),
  public.erp_sales_parent_assign(uuid, uuid, jsonb), public.erp_sales_parent_end_assignment(uuid, date),
  public.erp_sales_parent_change_assignment(uuid, uuid, text, date), public.erp_sales_parent_agents() to authenticated;

notify pgrst, 'reload schema';

commit;
