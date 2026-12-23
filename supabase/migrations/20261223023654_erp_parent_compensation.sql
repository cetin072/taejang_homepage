begin;

-- Each decision is a new version. Drafting a revision does not suspend the
-- currently approved terms. The payout ledger below is the only money ledger.
create table private.erp_parent_agreements (
  id uuid primary key,
  group_id uuid not null,
  version integer not null check (version > 0),
  previous_id uuid unique references private.erp_parent_agreements(id),
  status text not null check (status in ('draft','approved','cancelled')),
  prospect_id uuid not null references private.erp_parent_prospects(id),
  contract_id uuid references public.erp_sales_contracts(id),
  start_month date not null,
  end_month date not null,
  terms jsonb not null,
  stage_evidence jsonb,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles(id),
  approved_by uuid references public.profiles(id),
  unique(group_id,version)
);
alter table private.erp_parent_agreements enable row level security;
revoke all on private.erp_parent_agreements from public,anon,authenticated;
create trigger erp_parent_agreement_immutable before update or delete on private.erp_parent_agreements
  for each row execute function private.erp_sales_receipts_immutable();

create view private.erp_parent_active_agreements as
  select * from (
    select distinct on (group_id) a.* from private.erp_parent_agreements a
    where status <> 'draft' order by group_id,version desc
  ) latest where status='approved';
revoke all on private.erp_parent_active_agreements from public,anon,authenticated;

-- A distinct kind keeps legacy salesperson offsets and product totals isolated.
alter table public.erp_sales_payouts
  drop constraint erp_sales_payouts_kind_check,
  add column agreement_id uuid references private.erp_parent_agreements(id),
  add column agent_id uuid references public.erp_sales_agents(id),
  add column tax_category text,
  add column direction text,
  add column calculation jsonb,
  add constraint erp_sales_payouts_kind_check check (
    (kind in ('commission','supplier') and agreement_id is null and agent_id is null
      and tax_category is null and direction is null and calculation is null)
    or (kind='parent_commission' and agreement_id is not null and agent_id is not null
      and tax_category is not null and length(btrim(tax_category)) between 1 and 100
      and direction is not null and direction in ('pay','recover') and calculation is not null)
  );
create unique index erp_parent_pending_agent on public.erp_sales_payouts(agreement_id,sale_id,agent_id)
  where agreement_id is not null and outcome is null;

create function private.erp_parent_managed_sale(p_sale_id uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from public.erp_sales_transactions s join private.erp_parent_active_agreements a
      on a.contract_id=s.contract_id and s.sales_month between a.start_month and a.end_month
    where s.id=p_sale_id and s.kind='service'
  )
$$;

create function private.erp_parent_legacy_guard() returns trigger language plpgsql set search_path='' as $$
declare v_contract uuid;
begin
  select contract_id into v_contract from public.erp_sales_transactions where id=new.sale_id;
  if v_contract is not null then
    perform pg_advisory_xact_lock(hashtextextended('parent-contract:'||v_contract,0));
    if private.erp_parent_managed_sale(new.sale_id) then
      raise exception 'ERP_PARENT_MANAGED_COMMISSION';
    end if;
  end if;
  return new;
end;
$$;
create trigger erp_parent_legacy_guard before insert or update on public.erp_sales_payouts
  for each row when (new.kind='commission' and new.outcome is distinct from 'cancelled')
  execute function private.erp_parent_legacy_guard();

create or replace function public.erp_sales_get_payouts(p_sale_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_sales_guard('read');
  return jsonb_build_object(
    'commission', private.erp_sales_payout_summary(p_sale_id, 'commission'),
    'supplier', private.erp_sales_payout_summary(p_sale_id, 'supplier'),
    'parent_compensation', private.erp_parent_managed_sale(p_sale_id)
  );
end;
$$;

create or replace function public.erp_sales_finish_payout(
  p_sale_id uuid, p_payout_id uuid, p_outcome text, p_on date, p_evidence text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.erp_sales_payouts;
  v_summary jsonb;
  v_evidence text := btrim(coalesce(p_evidence, ''));
begin
  perform private.erp_sales_guard('write');
  perform private.erp_sales_guard('confirm');
  perform private.erp_sales_guard('read');

  perform 1 from public.erp_sales_transactions
    where id = p_sale_id and organization_key = 'taejang' and status = 'confirmed' for update;
  if not found then
    raise exception using errcode = '22023', message = 'ERP_RECEIPT_CONFIRMED_REQUIRED';
  end if;
  select * into v_entry from public.erp_sales_payouts where id = p_payout_id and sale_id = p_sale_id and agreement_id is null;
  if not found then
    raise exception using errcode = '22023', message = 'ERP_PAYOUT_NOT_FOUND';
  end if;
  if p_outcome is null or p_outcome not in ('paid', 'cancelled')
     or p_on is null or p_on < (v_entry.approved_at at time zone 'Asia/Seoul')::date
     or p_on > (now() at time zone 'Asia/Seoul')::date or length(v_evidence) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'ERP_PAYOUT_INVALID_INPUT';
  end if;
  if v_entry.outcome is not null then
    if (v_entry.outcome, v_entry.outcome_on, v_entry.outcome_evidence) is distinct from (p_outcome, p_on, v_evidence) then
      raise exception using errcode = '55000', message = 'ERP_PAYOUT_ALREADY_FINISHED';
    end if;
    return public.erp_sales_get_payouts(p_sale_id);
  end if;
  if p_outcome = 'paid' then
    v_summary := private.erp_sales_payout_summary(p_sale_id, v_entry.kind);
    if v_entry.amount + (v_summary->>'paid')::numeric > (v_summary->>'allowed')::numeric then
      raise exception using errcode = '22023', message = 'ERP_PAYOUT_OVER_LIMIT';
    end if;
  end if;
  update public.erp_sales_payouts set
    outcome = p_outcome, outcome_on = p_on, outcome_evidence = v_evidence, outcome_by = auth.uid(), outcome_at = now()
    where id = p_payout_id;
  perform private.erp_sales_history('payout', p_payout_id,
    case when p_outcome = 'paid' then 'payout_paid' else 'payout_cancelled' end, null,
    jsonb_build_object('sale_id', p_sale_id, 'amount', v_entry.amount, 'outcome_on', p_on));
  return public.erp_sales_get_payouts(p_sale_id);
end;
$$;
create or replace function public.erp_sales_list_pending_payouts(
  p_kind text default null, p_due_to date default null
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform private.erp_sales_guard('read');
  if (p_kind is not null and p_kind not in ('commission','supplier'))
     or (p_due_to is not null and not isfinite(p_due_to)) then
    raise exception using errcode='22023',message='ERP_PAYOUT_INVALID_INPUT';
  end if;
  with pending as (
    select p.id,p.sale_id,p.kind,p.due_on,p.cycle,p.amount,
      offsets.amount as offset_amount,p.amount-offsets.amount as cash_amount,
      s.sales_date,s.party_snapshot->>'name' as party_name,
      case when p.kind='commission' then s.agent_snapshot->>'name'
        else s.supplier_snapshot->>'name' end as payee_name,
      exists(select 1 from public.erp_sales_adjustments a
        join public.erp_sales_adjustment_events e on e.adjustment_id=a.id and e.action='approve'
        where a.sale_id=s.id and a.kind='cancel_order') as cancelled_sale
    from public.erp_sales_payouts p
    join public.erp_sales_transactions s on s.id=p.sale_id
    cross join lateral (
      select coalesce(sum(o.amount),0) as amount
      from public.erp_sales_commission_offsets o where o.payout_id=p.id
    ) offsets
    where s.organization_key='taejang' and s.status='confirmed' and p.outcome is null and p.agreement_id is null
      and (p_kind is null or p.kind=p_kind)
      and (p_due_to is null or p.due_on<=p_due_to)
  )
  select jsonb_build_object(
    'total',count(*),'total_amount',coalesce(sum(amount),0)::text,
    'total_offset',coalesce(sum(offset_amount),0)::text,
    'total_cash',coalesce(sum(cash_amount),0)::text,'limit',200,
    'items',(select coalesce(jsonb_agg(to_jsonb(x) order by x.due_on,x.id),'[]'::jsonb)
      from (select * from pending order by due_on,id limit 200) x)
  ) into v_result from pending;
  return v_result;
end;
$$;

create function private.erp_parent_comp_guard(p_action text) returns void
language plpgsql set search_path='' as $$
begin
  if auth.uid() is null or public.erp_sales_can('read') is not true
     or public.erp_sales_can(p_action) is not true then
    raise exception using errcode='42501',message='ERP_FORBIDDEN';
  end if;
  perform private.erp_sales_guard(p_action);
end;
$$;

create function private.erp_parent_evidence(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(stage,jsonb_build_object('on',stage_on,'note',note)),'{}')
  from private.erp_parent_stages where prospect_id=p_id and stage in ('contract','payment','register')
    and state='confirmed' and stage_on <= (now() at time zone 'Asia/Seoul')::date and note ~ '[^[:space:]]'
$$;

create function private.erp_parent_has_text(v jsonb) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(jsonb_typeof(v)='string' and length(v#>>'{}')<=1000 and (v#>>'{}') ~ '[^[:space:]]',false)
$$;

-- An active target contract alone is not evidence of a pre-existing customer.
-- Recheck on payment too: a prior contract can be entered after approval.
create function private.erp_parent_eligible(p_prospect uuid,p_contract uuid,p_draft uuid,p_purpose text)
returns boolean language sql stable set search_path='' as $$
  select coalesce((
    select case when p_purpose='new' then
      r.status_note !~ '^[[:space:]]*기존[[:space:]]*모회사'
      and (q.document_company_id is null or
        (q.document_company_id='parent-'||r.id and r.document_company_id=q.document_company_id))
      and not exists(select from public.erp_sales_contracts k where k.party_id=q.id and k.id<>c.id
        and k.status<>'draft' and k.starts_on<=c.starts_on)
      and not exists(select from public.erp_sales_transactions s
        where s.party_id=q.id and s.status='confirmed' and s.kind='service'
          and s.sales_month<date_trunc('month',c.starts_on)::date)
    else exists(select from public.erp_sales_contracts prior where prior.party_id=q.id and prior.id<>c.id
      and prior.organization_key='taejang' and prior.status in ('active','ended') and prior.starts_on<c.starts_on
      and (p_purpose='renewal' or exists(
        select from public.erp_sales_transactions s where s.contract_id=prior.id and s.party_id=q.id
          and s.kind='service' and s.status='confirmed' and s.sales_month<date_trunc('month',c.starts_on)::date
      )))
    end
    from private.erp_parent_prospects r
    join public.erp_sales_parties q on q.id=r.party_id and q.organization_key='taejang' and q.active
    join public.erp_sales_contracts c on c.party_id=q.id and c.id=p_contract
    -- Approval freezes the immediately preceding draft, including revisions.
    join private.erp_parent_agreements d on d.id=p_draft and d.status='draft'
      and d.prospect_id=r.id and d.contract_id=c.id and d.terms->>'purpose'=p_purpose
    where r.id=p_prospect
      and not exists(
        select from public.erp_sales_transactions s
        join public.erp_sales_receipts pay on pay.sale_id=s.id
        where s.party_id=q.id and s.status='confirmed' and s.kind='service'
          and (p_purpose='new' or (s.contract_id=c.id and s.sales_month between d.start_month and d.end_month))
          and pay.reverses_id is null and pay.created_at<=d.created_at
      )
  ),false)
$$;

create function public.erp_sales_parent_agreement(p_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  act text:=p_data->>'action';
  prev private.erp_parent_agreements;
  replay private.erp_parent_agreements;
  a private.erp_parent_agreements;
  c public.erp_sales_contracts;
  party public.erp_sales_parties;
  t jsonb;
  member jsonb;
  agent uuid;
  agents uuid[]:='{}';
  total numeric:=0;
  service_on date;
  last_stage date;
begin
  perform private.erp_parent_comp_guard('write');
  if act is null or act not in ('draft','approve','cancel') or p_id is null
    or not private.erp_parent_has_text(p_data->'reason') then raise exception 'ERP_PARENT_AGREEMENT_INPUT'; end if;
  if act<>'draft' then perform private.erp_parent_comp_guard('confirm'); end if;
  perform pg_advisory_xact_lock(hashtextextended('parent-version:'||p_id,0));
  select * into replay from private.erp_parent_agreements where id=p_id;
  if found then
    if replay.status<>(case act when 'approve' then 'approved' when 'cancel' then 'cancelled' else 'draft' end)
      or replay.previous_id is distinct from (p_data->>'previous_id')::uuid
      or (case when act='draft' then replay.terms else jsonb_build_object('reason',replay.terms->'reason') end)
        is distinct from (p_data-array['action','previous_id']) then raise exception 'ERP_REQUEST_REUSE'; end if;
    return jsonb_build_object('id',replay.id,'group_id',replay.group_id,'version',replay.version,'status',replay.status);
  end if;
  if p_data->>'previous_id' is not null then
    select * into strict prev from private.erp_parent_agreements where id=(p_data->>'previous_id')::uuid;
  end if;
  if act<>'draft' and (prev.id is null or (act='approve' and prev.status<>'draft')
    or p_data-array['action','previous_id','reason'] <> '{}') then raise exception 'ERP_PARENT_DECISION_INPUT'; end if;
  t:=case when act='draft' then p_data-array['action','previous_id']
    else prev.terms||jsonb_build_object('reason',p_data->'reason') end;
  -- Reject relative dates (today, tomorrow, etc.) in immutable versions.
  if exists(select from jsonb_each_text(t) f where f.key in
    ('start_month','end_month','service_start_on','renewal_check_on')
    and f.value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then raise exception 'ERP_PARENT_DATE'; end if;
  a.id:=p_id;
  a.group_id:=coalesce(prev.group_id,p_id);
  a.previous_id:=prev.id;
  a.version:=coalesce(prev.version,0)+1;
  a.status:=case act when 'approve' then 'approved' when 'cancel' then 'cancelled' else 'draft' end;
  a.prospect_id:=(t->>'prospect_id')::uuid;
  a.contract_id:=(t->>'contract_id')::uuid;
  a.start_month:=(t->>'start_month')::date;
  a.end_month:=(t->>'end_month')::date;
  a.created_by:=auth.uid();
  a.created_at:=now();
  a.terms:=t;

  perform 1 from private.erp_parent_prospects where id=a.prospect_id and organization_key='taejang' for update;
  if not found or prev.status='cancelled' or (prev.id is not null and
    ((prev.prospect_id,prev.terms->>'purpose',prev.terms->>'group_type') is distinct from
     (a.prospect_id,t->>'purpose',t->>'group_type')
     or exists(select from private.erp_parent_agreements where previous_id=prev.id))) then
    raise exception 'ERP_PARENT_STALE_AGREEMENT';
  end if;
  if exists(
    select from private.erp_parent_active_agreements old join public.erp_sales_payouts p on p.agreement_id=old.id
    where old.group_id=a.group_id and p.outcome is distinct from 'cancelled'
  ) then raise exception 'ERP_PARENT_PAYOUT_EXISTS'; end if;

  if act<>'cancel' then
    if t-array['prospect_id','contract_id','group_type','purpose','participants','method','value','cycle','cap',
        'settlement_day','start_month','end_month','service_start_on','legal_evidence','tax_evidence','reason','renewal_check_on'] <> '{}'
      or (t->>'group_type' in ('internal','external') and t->>'purpose' in ('new','expansion','renewal')
        and t->>'method' in ('percent','fixed') and t->>'cycle' in ('monthly','lump')
        and jsonb_typeof(t->'value')='number' and (t->>'value')::numeric>0
        and case t->>'method' when 'percent' then (t->>'value')::numeric<=100
          else (t->>'value') ~ '^[0-9]+$' and (t->>'value')::numeric<=2000000000000 end
        and (t->>'cap' is null or ((t->>'cap') ~ '^[0-9]+$' and (t->>'cap')::numeric between 1 and 2000000000000))
        and (t->>'settlement_day') ~ '^[0-9]+$' and (t->>'settlement_day')::int between 1 and 31
        and jsonb_typeof(t->'participants')='array' and jsonb_array_length(t->'participants') between 1 and 100
        and extract(day from a.start_month)=1 and extract(day from a.end_month)=1 and a.end_month>=a.start_month
        and (t->>'renewal_check_on' is null or isfinite((t->>'renewal_check_on')::date))) is not true
      then raise exception 'ERP_PARENT_TERMS'; end if;

    for member in select value from jsonb_array_elements(t->'participants') loop
      agent:=(member->>'agent_id')::uuid;
      if agent=any(agents) or member-array['agent_id','roles','share','restricted','contribution'] <> '{}'
        or (jsonb_typeof(member->'roles')='array' and jsonb_array_length(member->'roles')>0
          and (member->'roles') <@ '["referral","sales","support","management","renewal"]'::jsonb
          and jsonb_typeof(member->'share')='number' and (member->>'share')::numeric>0
          and jsonb_typeof(member->'restricted')='boolean') is not true
        or (t->>'purpose'<>'new' and ((member->'roles') ? 'referral' or not private.erp_parent_has_text(member->'contribution')))
        or (act='approve' and (member->'restricted' is distinct from 'false'::jsonb
          or not private.erp_parent_has_text(member->'contribution')))
        then raise exception 'ERP_PARENT_PARTICIPANT'; end if;
      perform 1 from public.erp_sales_agents where id=agent and active and organization_key='taejang' for share;
      if not found then raise exception 'ERP_PARENT_AGENT'; end if;
      agents:=array_append(agents,agent);
      total:=total+(member->>'share')::numeric;
    end loop;
    if total<>100 then raise exception 'ERP_PARENT_SHARE'; end if;
    service_on:=(t->>'service_start_on')::date;
    if a.contract_id is not null then
      select q.* into strict party from private.erp_parent_prospects r join public.erp_sales_parties q on q.id=r.party_id
        where r.id=a.prospect_id and q.organization_key='taejang' and q.kind='company' and q.active for share of q;
      select * into strict c from public.erp_sales_contracts where id=a.contract_id and party_id=party.id
        and organization_key='taejang' for share;
      if a.start_month<date_trunc('month',c.starts_on)::date or a.end_month>c.ends_on then
        raise exception 'ERP_PARENT_CONTRACT_PERIOD'; end if;
    end if;
  end if;

  if act='approve' then
    if c.id is null or c.status='draft' or service_on is null or service_on not between c.starts_on and c.ends_on
      or a.start_month<date_trunc('month',service_on)::date
      or not private.erp_parent_has_text(t->'legal_evidence') or not private.erp_parent_has_text(t->'tax_evidence')
      then raise exception 'ERP_PARENT_APPROVAL_REQUIREMENTS'; end if;
    a.approved_by:=auth.uid();
    a.stage_evidence:=private.erp_parent_evidence(a.prospect_id);
    if t->>'purpose'='new' then
      select max((value->>'on')::date) into last_stage from jsonb_each(a.stage_evidence);
      if not (a.stage_evidence ?& array['contract','payment','register'])
        or a.start_month<date_trunc('month',last_stage)::date
        then raise exception 'ERP_PARENT_NEW_INELIGIBLE'; end if;
    end if;
    if not private.erp_parent_eligible(a.prospect_id,c.id,a.previous_id,t->>'purpose') then
      raise exception 'ERP_PARENT_CUSTOMER_INELIGIBLE';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('parent-contract:'||c.id,0));
    if exists(select from private.erp_parent_active_agreements x
      join public.erp_sales_contracts prior on prior.id=x.contract_id
      where x.group_id<>a.group_id and
      (((x.prospect_id=a.prospect_id or prior.party_id=c.party_id) and x.terms->>'purpose'='new' and t->>'purpose'='new')
       or (x.contract_id=c.id and x.start_month<=a.end_month and x.end_month>=a.start_month)))
      then raise exception 'ERP_PARENT_DUPLICATE_POOL'; end if;
    if exists(select from public.erp_sales_transactions s join public.erp_sales_payouts p on p.sale_id=s.id
      where s.contract_id=c.id and s.sales_month between a.start_month and a.end_month
        and p.kind='commission' and p.outcome is distinct from 'cancelled') then
      raise exception 'ERP_PARENT_LEGACY_PAYOUT'; end if;
  end if;
  insert into private.erp_parent_agreements select a.*;
  perform private.erp_sales_history('parent_agreement',a.id,'parent_'||act,null,
    jsonb_build_object('group_id',a.group_id,'version',a.version));
  return jsonb_build_object('id',a.id,'group_id',a.group_id,'version',a.version,'status',a.status);
exception when no_data_found then raise exception 'ERP_PARENT_AGREEMENT_NOT_FOUND';
end;
$$;

-- Recalculate from confirmed service months, including receipts posted later.
-- Sales deltas are VAT-inclusive; keep the original invoice's supply ratio.
create function private.erp_parent_lines(p_prospect uuid)
returns table(agreement_id uuid,sale_id uuid,agent_id uuid,sales_month date,
  supply_amount numeric,total_amount numeric,net_received numeric,basis_amount numeric,
  amount numeric,paid numeric,pending numeric,available numeric,overpaid numeric,due_on date,blocked text,
  calculation_inputs jsonb)
language sql stable set search_path='' as $$
with sales as (
  select a.id aid,a.terms t,a.start_month,a.end_month,s.id sid,s.sales_month m,
    s.supply_amount supply,s.total_amount invoice,pos.effective_total bill,pos.net_received received,
    coalesce(floor(s.supply_amount*greatest(0,least(pos.net_received,pos.effective_total,s.total_amount))
      /nullif(s.total_amount,0)),0) basis,
    pos.effective_total>0 and pos.net_received>=pos.effective_total collected,
    case when r.party_id is distinct from s.party_id or c.party_id<>s.party_id or c.status='draft'
        or c.starts_on>(a.terms->>'service_start_on')::date or c.ends_on<a.end_month then '계약 연결 확인'
      when not private.erp_parent_eligible(r.id,c.id,a.previous_id,a.terms->>'purpose') then '기존 거래·약정 시점 확인'
      when a.terms->>'purpose'='new' and private.erp_parent_evidence(r.id)<>a.stage_evidence then '유치 증빙 변경'
      when (a.terms->>'service_start_on')::date>(now() at time zone 'Asia/Seoul')::date
        or s.sales_month>(now() at time zone 'Asia/Seoul')::date then '용역 개시 전'
    end hold
  from private.erp_parent_active_agreements a
  join private.erp_parent_prospects r on r.id=a.prospect_id
  join public.erp_sales_contracts c on c.id=a.contract_id
  join public.erp_sales_transactions s on s.contract_id=c.id and s.sales_month between a.start_month and a.end_month
  cross join lateral private.erp_sales_customer_position(s.id) pos
  where (p_prospect is null or a.prospect_id=p_prospect)
    and s.organization_key='taejang' and s.status='confirmed' and s.kind='service'
), periods as (
  select *,case when t->>'cycle'='lump' then
      jsonb_agg(jsonb_build_array(sid,m,supply,invoice,bill,received,basis)) over
        (partition by aid order by m rows between unbounded preceding and unbounded following)
    else jsonb_build_array(sid,m,supply,invoice,bill,received,basis) end inputs,
    case when t->>'cycle'='lump' then
    bool_and(collected and basis>0) over w and count(*) over w =
      (extract(year from end_month)-extract(year from start_month))*12+
      extract(month from end_month)-extract(month from start_month)+1
    else collected end full_period,
    case when t->>'cycle'='lump' then sum(basis) over w else basis end period_basis
  from sales window w as (partition by aid)
), earnings as (
  select *,case when basis=0 or (t->>'cycle'='lump' and (m<>end_month or not full_period)) then 0
    when t->>'method'='fixed' then case when full_period then (t->>'value')::numeric else 0 end
    else floor(period_basis*(t->>'value')::numeric/100) end gross,
    (case when t->>'cycle'='lump' then end_month else m end + interval '1 month')::date next_month
  from periods
), capped as (
  select *,least(gross,greatest(0,(t->>'cap')::numeric-
    coalesce(sum(gross) over (partition by aid order by m rows between unbounded preceding and 1 preceding),0))) limited
  from earnings
), members as (
  select c.*,g.id gid,g.active,member.ordinality seq,(member.value->>'share')::numeric share,
    case when t->>'cap' is null then gross else limited end pool
  from capped c cross join lateral jsonb_array_elements(t->'participants') with ordinality member
  join public.erp_sales_agents g on g.id=(member.value->>'agent_id')::uuid
), allocation as (
  select *,sum(share) over (partition by aid,sid order by seq) cumulative from members
), balances as (
  -- Cumulative rounding distributes all whole won without exceeding the pool.
  select x.*,floor(pool*cumulative/100)-floor(pool*(cumulative-share)/100) entitlement,
    ledger.settled,ledger.waiting,ledger.stale
  from allocation x cross join lateral (
    select coalesce(sum(case p.direction when 'recover' then -p.amount else p.amount end)
             filter(where p.outcome='paid'),0) settled,
           coalesce(sum(p.amount) filter(where p.outcome is null),0) waiting,
           bool_or(p.calculation->'calculation_inputs' is distinct from x.inputs
             or (p.calculation->>'amount')::numeric is distinct from
               floor(x.pool*x.cumulative/100)-floor(x.pool*(x.cumulative-x.share)/100))
             filter(where p.outcome is null) stale
    from public.erp_sales_payouts p
    where p.agreement_id=x.aid and p.agent_id=x.gid and p.sale_id=x.sid
  ) ledger
), checked as (
  select *,case when settled>entitlement then null
    when hold is not null then hold
    when not active then '영업자 비활성'
    when bool_or(settled>entitlement) over (partition by aid) then '과지급 회수 필요'
    when t->>'cycle'='lump' and (not full_period or m<>end_month) then '기간 전체 수금 후 마지막 용역월에 일괄 정산'
    when basis=0 or (t->>'method'='fixed' and not full_period) then '수금 조건 미충족'
    when bool_or(stale or (waiting+settled>entitlement and waiting>0)) over (partition by aid)
      then '금액 변경으로 승인 취소 필요' end reason
  from balances
)
select aid,sid,gid,m,supply,bill,received,basis,entitlement,settled,waiting,
  case when reason is null then greatest(0,entitlement-settled-waiting) else 0 end,
  greatest(0,settled-entitlement),
  least(next_month+(t->>'settlement_day')::int-1,(next_month+interval '1 month')::date-1),reason,inputs
from checked
$$;

create function public.erp_sales_parent_compensation(p_prospect_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_parent_comp_guard('read');
  return jsonb_build_object(
    'agents',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'active',active) order by name,id)
      from public.erp_sales_agents where organization_key='taejang'),'[]'),
    'companies',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'name',r.name,'party_id',r.party_id,'party_name',q.name,
      'existing',r.status_note ~ '^[[:space:]]*기존[[:space:]]*모회사' or q.document_company_id is not null or exists(select from public.erp_sales_contracts c
        where c.party_id=r.party_id and c.status<>'draft' and c.organization_key='taejang' group by c.party_id having count(*)>1)
        or exists(select from public.erp_sales_transactions s where s.party_id=r.party_id and s.kind='service' and s.status='confirmed'),
      'contract_ready',e.stages ? 'contract','payment_ready',e.stages ? 'payment','register_ready',e.stages ? 'register'
      ) order by r.name,r.id) from private.erp_parent_prospects r
      left join public.erp_sales_parties q on q.id=r.party_id and q.organization_key='taejang'
      cross join lateral (select private.erp_parent_evidence(r.id) stages) e
      where p_prospect_id is null or r.id=p_prospect_id),'[]'),
    'contracts',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'party_id',c.party_id,'title',c.title,
      'starts_on',c.starts_on,'ends_on',c.ends_on,'status',c.status) order by c.starts_on desc,c.id)
      from public.erp_sales_contracts c
      where c.organization_key='taejang' and (
        exists(select from private.erp_parent_prospects r where r.party_id=c.party_id
          and (p_prospect_id is null or r.id=p_prospect_id))
        or exists(select from private.erp_parent_agreements a where a.contract_id=c.id
          and (p_prospect_id is null or a.prospect_id=p_prospect_id)))),'[]'),
    'agreements',coalesce((select jsonb_agg(a.terms||(to_jsonb(a)-'terms') order by a.created_at desc,a.version desc)
      from private.erp_parent_agreements a where p_prospect_id is null or a.prospect_id=p_prospect_id),'[]'),
    'lines',coalesce((select jsonb_agg(to_jsonb(l)-'calculation_inputs' order by l.sales_month,l.agreement_id,l.agent_id)
      from private.erp_parent_lines(p_prospect_id) l),'[]'),
    'payouts',coalesce((select jsonb_agg((to_jsonb(p)-'request_fingerprint')||jsonb_build_object('sales_month',s.sales_month)
      order by p.approved_at desc,p.id) from public.erp_sales_payouts p
      join private.erp_parent_agreements a on a.id=p.agreement_id
      join public.erp_sales_transactions s on s.id=p.sale_id where p_prospect_id is null or a.prospect_id=p_prospect_id),'[]')
  );
end;
$$;

create function public.erp_sales_parent_settle(p_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  act text:=p_data->>'action';
  evidence text:=btrim(p_data->>'evidence');
  booked date;
  p public.erp_sales_payouts;
  a private.erp_parent_agreements;
  l record;
begin
  perform private.erp_parent_comp_guard('write');
  perform private.erp_parent_comp_guard('confirm');
  if act is null or act not in ('approve','paid','cancel') or p_id is null
    or not private.erp_parent_has_text(p_data->'evidence') or length(evidence)>500 then
    raise exception 'ERP_PARENT_SETTLE_INPUT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('parent-payout:'||p_id,0));
  if act='approve' then
    select * into p from public.erp_sales_payouts where id=p_id;
    if found then
      if p.agreement_id is null or p.request_fingerprint<>('parent:'||p_data::text) then
        raise exception 'ERP_REQUEST_REUSE'; end if;
      return jsonb_build_object('id',p_id,'outcome',p.outcome);
    end if;
    if p_data-array['action','agreement_id','agent_id','sale_id','direction','tax_category','amount','evidence']<>'{}'
      or not private.erp_parent_has_text(p_data->'tax_category') or length(p_data->>'tax_category')>100
      or coalesce(p_data->>'direction','pay') not in ('pay','recover') then raise exception 'ERP_PARENT_TAX_DIRECTION'; end if;
    p.id:=p_id;
    p.agreement_id:=(p_data->>'agreement_id')::uuid;
    p.sale_id:=(p_data->>'sale_id')::uuid;
    p.agent_id:=(p_data->>'agent_id')::uuid;
    p.direction:=coalesce(p_data->>'direction','pay');
  else
    if (p_data->>'on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (act='paid' and p_data-array['action','on','evidence','amount']<>'{}')
      or (act='cancel' and p_data-array['action','on','evidence']<>'{}') then
      raise exception 'ERP_PARENT_OUTCOME_INPUT'; end if;
    select * into p from public.erp_sales_payouts where id=p_id and agreement_id is not null;
    if not found then raise exception 'ERP_PARENT_PAYOUT_NOT_FOUND'; end if;
    if p.outcome is not null then
      if p.outcome=(case act when 'paid' then 'paid' else 'cancelled' end)
        and p.outcome_on=(p_data->>'on')::date and p.outcome_evidence=evidence
        and (act='cancel' or to_jsonb(p.amount)=p_data->'amount') then
        return jsonb_build_object('id',p_id,'outcome',p.outcome);
      end if;
      raise exception 'ERP_PAYOUT_ALREADY_FINISHED';
    end if;
    booked:=(p_data->>'on')::date;
    if booked is null or booked not between (p.approved_at at time zone 'Asia/Seoul')::date
      and (now() at time zone 'Asia/Seoul')::date then raise exception 'ERP_PARENT_OUTCOME_DATE'; end if;
  end if;
  select * into strict a from private.erp_parent_agreements where id=p.agreement_id;
  -- Same prospect lock as version decisions. All months affect caps and lump
  -- payments. Receipt/adjustment RPCs hold these same transaction row locks.
  perform 1 from private.erp_parent_prospects where id=a.prospect_id for update;
  perform 1 from public.erp_sales_contracts where id=a.contract_id for share;
  perform 1 from public.erp_sales_agents where id=p.agent_id for share;
  perform 1 from public.erp_sales_transactions where contract_id=a.contract_id
    and sales_month between a.start_month and a.end_month order by sales_month for update;
  if act<>'approve' then
    select * into strict p from public.erp_sales_payouts where id=p_id and outcome is null for update;
  end if;
  if act<>'cancel' then
    select * into strict l from private.erp_parent_lines(a.prospect_id) x
      where x.agreement_id=a.id and x.sale_id=p.sale_id and x.agent_id=p.agent_id;
    if l.blocked is not null or (act='approve' and l.pending>0)
      or jsonb_typeof(p_data->'amount') is distinct from 'number'
      or (p_data->>'amount')::numeric<=0
      or (p_data->>'amount')::numeric is distinct from
        (case when p.direction='recover' then l.overpaid else l.amount-l.paid end)
      or (act='paid' and (p.amount<>(p_data->>'amount')::numeric
        or p.calculation->'calculation_inputs' is distinct from l.calculation_inputs
        or (p.calculation->>'paid')::numeric is distinct from l.paid
        or (p.calculation->>'amount')::numeric is distinct from l.amount))
      then raise exception 'ERP_PARENT_SETTLE_RECALCULATE'; end if;
  end if;
  if act='approve' then
    insert into public.erp_sales_payouts(id,request_fingerprint,sale_id,kind,basis_amount,amount,cycle,
      due_on,approval_evidence,approved_by,agreement_id,agent_id,tax_category,direction,calculation)
    values(p_id,'parent:'||p_data::text,p.sale_id,'parent_commission',greatest(l.paid,l.amount),
      (p_data->>'amount')::bigint,'transaction',l.due_on,evidence,auth.uid(),a.id,p.agent_id,
      btrim(p_data->>'tax_category'),p.direction,to_jsonb(l));
  else
    p.outcome:=case act when 'paid' then 'paid' else 'cancelled' end;
    update public.erp_sales_payouts set outcome=p.outcome,outcome_on=booked,outcome_evidence=evidence,
      outcome_by=auth.uid(),outcome_at=now() where id=p_id;
  end if;
  perform private.erp_sales_history('payout',p_id,'parent_payout_'||act,null,
    jsonb_build_object('sale_id',p.sale_id,'agreement_id',a.id,'direction',p.direction));
  return jsonb_build_object('id',p_id,'outcome',p.outcome);
exception when no_data_found then raise exception 'ERP_PARENT_SETTLEMENT_NOT_FOUND';
end;
$$;

revoke all on function private.erp_parent_managed_sale(uuid),private.erp_parent_legacy_guard(),
  private.erp_parent_comp_guard(text),private.erp_parent_evidence(uuid),private.erp_parent_has_text(jsonb),
  private.erp_parent_eligible(uuid,uuid,uuid,text),private.erp_parent_lines(uuid),public.erp_sales_parent_compensation(uuid),
  public.erp_sales_parent_agreement(uuid,jsonb),public.erp_sales_parent_settle(uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.erp_sales_parent_compensation(uuid),public.erp_sales_parent_agreement(uuid,jsonb),
  public.erp_sales_parent_settle(uuid,jsonb) to authenticated;
commit;
