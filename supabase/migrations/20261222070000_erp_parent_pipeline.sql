-- 모회사 유치 현황 V1: 운영총괄이 여러 영업자의 활동을 모아 입력하는 유치 진행표.
-- 기존 ERP 권한(private.erp_sales_guard)과 감사 이력(private.erp_sales_history)을 재사용한다.
-- 거래처 원장은 읽기·연결만 하며 매출·계약·수금·월간 용역 서류 자료는 만들거나 변경하지 않는다.
begin;

-- 거래처 원장은 기업의 사업자등록번호가 필수라 접촉 단계의 후보를 담을 수 없다.
-- 원장에 있는 회사는 party_id로 연결하고, 없는 후보만 이 표에 이름을 둔다.
create table private.erp_parent_prospects (
  id uuid primary key,
  organization_key text not null default 'taejang' check (organization_key = 'taejang'),
  name text not null check (length(btrim(name)) between 1 and 200),
  party_id uuid unique references public.erp_sales_parties(id),
  status text not null default 'active' check (status in ('active','hold','closed')),
  status_note text not null default '' check (length(status_note) <= 1000),
  counterpart text not null default '' check (length(counterpart) <= 300),
  next_action text not null default '' check (length(next_action) <= 500),
  next_action_on date,
  next_action_as_of date,
  memo text not null default '' check (length(memo) <= 12000),
  source_ref text unique check (length(source_ref) <= 300),
  revision integer not null default 1,
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index erp_parent_prospects_name
  on private.erp_parent_prospects (organization_key, lower(regexp_replace(name, '[[:space:]]', '', 'g')));

-- 행이 없으면 미착수. 확인됨은 날짜와 근거 메모가 모두 있어야 한다.
create table private.erp_parent_stages (
  prospect_id uuid not null references private.erp_parent_prospects(id),
  stage text not null check (stage in ('contact','material','review','verbal','contract','payment','register')),
  state text not null check (state in ('none','progress','confirmed')),
  stage_on date,
  note text not null default '' check (length(note) <= 1000),
  updated_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (prospect_id, stage),
  check (state <> 'confirmed' or (stage_on is not null and length(btrim(note)) > 0))
);

create table private.erp_parent_activities (
  id uuid primary key,
  prospect_id uuid not null references private.erp_parent_prospects(id),
  channel text not null check (channel in ('visit','phone','mail','other')),
  occurred_at timestamptz not null,
  salesperson text not null check (length(btrim(salesperson)) between 1 and 60),
  counterpart text not null default '' check (length(counterpart) <= 300),
  note text not null check (length(btrim(note)) between 1 and 500),
  next_action text not null default '' check (length(next_action) <= 500),
  next_action_on date,
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now()
);
create index erp_parent_activities_timeline
  on private.erp_parent_activities (prospect_id, occurred_at desc, recorded_at desc);

alter table private.erp_parent_prospects enable row level security;
alter table private.erp_parent_stages enable row level security;
alter table private.erp_parent_activities enable row level security;
revoke all on private.erp_parent_prospects, private.erp_parent_stages, private.erp_parent_activities
  from public, anon, authenticated;

create function private.erp_parent_row(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id', p.id, 'name', coalesce(party.name, p.name), 'party_id', p.party_id,
    'status', p.status, 'status_note', p.status_note, 'counterpart', p.counterpart,
    'next_action', p.next_action, 'next_action_on', p.next_action_on, 'memo', p.memo,
    'revision', p.revision,
    'contact_count', a.contact_count, 'last_contact_at', a.last_contact_at,
    'last_salesperson', latest.salesperson,
    'stages', coalesce((select jsonb_object_agg(s.stage,
        jsonb_build_object('state', s.state, 'on', s.stage_on, 'note', s.note))
      from private.erp_parent_stages s where s.prospect_id = p.id), '{}'::jsonb))
  from private.erp_parent_prospects p
  left join public.erp_sales_parties party on party.id = p.party_id
  cross join lateral (
    select count(*) as contact_count, max(occurred_at) as last_contact_at
    from private.erp_parent_activities where prospect_id = p.id
  ) a
  left join lateral (
    select salesperson from private.erp_parent_activities where prospect_id = p.id
    order by occurred_at desc, recorded_at desc, id desc limit 1
  ) latest on true
  where p.id = p_id and p.organization_key = 'taejang'
$$;

create function public.erp_sales_parent_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'today', (now() at time zone 'Asia/Seoul')::date,
    'can_write', public.erp_sales_can('write'),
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

create function public.erp_sales_parent_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_row jsonb;
begin
  perform private.erp_sales_guard('read');
  v_row := private.erp_parent_row(p_id);
  if v_row is null then raise exception 'ERP_NOT_FOUND'; end if;
  return jsonb_build_object('prospect', v_row, 'activities', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'channel', a.channel, 'occurred_at', a.occurred_at,
      'salesperson', a.salesperson, 'counterpart', a.counterpart, 'note', a.note,
      'next_action', a.next_action, 'next_action_on', a.next_action_on)
      order by a.occurred_at desc, a.recorded_at desc, a.id desc)
    from private.erp_parent_activities a where a.prospect_id = p_id), '[]'::jsonb));
end $$;

-- p_revision 0은 새 회사. 같은 요청의 재전송은 기존 행을 돌려준다.
create function public.erp_sales_parent_save(p_id uuid, p_revision integer, p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_prospects;
  v_before jsonb;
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
      if (v_old.name, v_old.party_id, v_old.status, v_old.counterpart, v_old.next_action, v_old.memo)
         is distinct from (v_name, v_party, v_status, v_counterpart, v_next, v_memo)
      then raise exception 'ERP_REQUEST_REUSE'; end if;
      return private.erp_parent_row(p_id);
    end if;
    begin
      insert into private.erp_parent_prospects(id, name, party_id, status, status_note, counterpart,
        next_action, next_action_on, next_action_as_of, memo, created_by, updated_by)
      values (p_id, v_name, v_party, v_status, v_status_note, v_counterpart, v_next, v_next_on,
        case when v_next <> '' then (now() at time zone 'Asia/Seoul')::date end, v_memo, auth.uid(), auth.uid());
    exception when unique_violation then raise exception 'ERP_PARENT_DUPLICATE';
    end;
  else
    select * into v_old from private.erp_parent_prospects
      where id = p_id and organization_key = 'taejang' for update;
    if not found then raise exception 'ERP_NOT_FOUND'; end if;
    if v_old.revision <> p_revision then
      raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
    end if;
    v_before := private.erp_parent_row(p_id);
    begin
      update private.erp_parent_prospects set name = v_name, party_id = v_party, status = v_status,
        status_note = v_status_note, counterpart = v_counterpart, next_action = v_next,
        next_action_on = v_next_on,
        next_action_as_of = case when (v_old.next_action, v_old.next_action_on) is distinct from (v_next, v_next_on)
          then (now() at time zone 'Asia/Seoul')::date else v_old.next_action_as_of end,
        memo = v_memo, revision = revision + 1, updated_by = auth.uid(), updated_at = now()
      where id = p_id;
    exception when unique_violation then raise exception 'ERP_PARENT_DUPLICATE';
    end;
  end if;
  perform private.erp_sales_history('parent_prospect', p_id,
    case when p_revision = 0 then 'create' else 'update' end, v_before, private.erp_parent_row(p_id));
  return private.erp_parent_row(p_id);
end $$;

create function public.erp_sales_parent_save_stage(
  p_id uuid, p_revision integer, p_stage text, p_state text, p_on date, p_note text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_revision integer;
  v_before jsonb;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform private.erp_sales_guard('write');
  if p_stage is null or p_stage not in ('contact','material','review','verbal','contract','payment','register')
     or p_state is null or p_state not in ('none','progress','confirmed') or length(v_note) > 1000
     or not coalesce(isfinite(p_on), true) then raise exception 'ERP_INVALID_INPUT'; end if;
  if p_state = 'confirmed' and (p_on is null or v_note = '' or p_on > (now() at time zone 'Asia/Seoul')::date)
  then raise exception 'ERP_PARENT_EVIDENCE_REQUIRED'; end if;
  select revision into v_revision from private.erp_parent_prospects
    where id = p_id and organization_key = 'taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if p_revision is null or v_revision <> p_revision then
    raise exception using errcode = '40001', message = 'ERP_REVISION_CONFLICT';
  end if;
  v_before := private.erp_parent_row(p_id);
  insert into private.erp_parent_stages(prospect_id, stage, state, stage_on, note, updated_by)
  values (p_id, p_stage, p_state, p_on, v_note, auth.uid())
  on conflict (prospect_id, stage) do update set state = excluded.state, stage_on = excluded.stage_on,
    note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  update private.erp_parent_prospects set revision = revision + 1, updated_by = auth.uid(), updated_at = now()
    where id = p_id;
  perform private.erp_sales_history('parent_prospect', p_id, 'stage:' || p_stage, v_before, private.erp_parent_row(p_id));
  return private.erp_parent_row(p_id);
end $$;

-- 활동은 추가만 한다. 가장 최근 접촉 기록에 다음 행동이 있으면 회사에 반영한다.
-- 빈 다음 행동은 현재 행동을 정한 날 이후의 접촉일 때만 비운다(과거 기록이 최신 계획을 지우지 않음).
create function public.erp_sales_parent_record_activity(p_id uuid, p_prospect_id uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_prospect private.erp_parent_prospects;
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
      and channel = v_channel and occurred_at = v_at and salesperson = v_salesperson and note = v_note)
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;

  insert into private.erp_parent_activities(id, prospect_id, channel, occurred_at, salesperson,
    counterpart, note, next_action, next_action_on, recorded_by)
  values (p_id, p_prospect_id, v_channel, v_at, v_salesperson, v_counterpart, v_note, v_next, v_next_on, auth.uid());

  update private.erp_parent_prospects p set
    next_action = case when latest.yes then v_next else p.next_action end,
    next_action_on = case when latest.yes then v_next_on else p.next_action_on end,
    next_action_as_of = case when latest.yes then v_day else p.next_action_as_of end,
    counterpart = case when latest.yes and v_counterpart <> '' then v_counterpart else p.counterpart end,
    revision = p.revision + 1, updated_by = auth.uid(), updated_at = now()
  from (select (v_next <> '' or v_prospect.next_action_as_of is null or v_day >= v_prospect.next_action_as_of)
      and not exists(select 1 from private.erp_parent_activities
        where prospect_id = p_prospect_id and occurred_at > v_at) as yes) latest
  where p.id = p_prospect_id;
  return private.erp_parent_row(p_prospect_id);
end $$;

revoke all on function private.erp_parent_row(uuid) from public, anon, authenticated;
revoke all on function
  public.erp_sales_parent_list(), public.erp_sales_parent_detail(uuid),
  public.erp_sales_parent_save(uuid, integer, jsonb),
  public.erp_sales_parent_save_stage(uuid, integer, text, text, date, text),
  public.erp_sales_parent_record_activity(uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.erp_sales_parent_list(), public.erp_sales_parent_detail(uuid),
  public.erp_sales_parent_save(uuid, integer, jsonb),
  public.erp_sales_parent_save_stage(uuid, integer, text, text, date, text),
  public.erp_sales_parent_record_activity(uuid, uuid, jsonb)
  to authenticated;

commit;
