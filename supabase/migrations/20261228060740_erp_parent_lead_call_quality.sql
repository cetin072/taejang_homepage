-- 발굴 명단의 공표 기준, 전화 검증 상태, 신규 영업 대상 판단을 분리한다.
-- 2026.12.18 고용노동부 공고 제2026-583호 민간기업 원문과 대조한 값만 날짜를 붙인다.
begin;
set local lock_timeout = '5s';

alter table private.erp_parent_leads
  add column employment_basis_period text check (employment_basis_period is null or employment_basis_period in ('2025-12','2025-AVG')),
  add column publication_date date check (publication_date is null or isfinite(publication_date)),
  add column phone_status text not null default 'unknown' check (phone_status in ('unknown','public','review','confirmed')),
  add column phone_kind text not null default 'unknown' check (phone_kind in ('unknown','main','site','department','direct','fax')),
  add column phone_checked_on date check (phone_checked_on is null or isfinite(phone_checked_on)),
  add column phone_source text not null default '' check (length(phone_source)<=300);

-- 이 표식은 민간기업 240곳(2025.12 기준)과 값이 대조된 표식이다.
-- 기존 public_body는 출자 곤란 사업장을 뜻하므로 공공기관 고용기준 분류로 사용하지 않는다.
-- 공공 목록(2025 월평균)은 현재 명단에 수집되지 않았고 기간을 임의 입력하지 않는다.
create function private.erp_parent_lead_publication_period(p_source text, p_employee_basis text, p_employee integer, p_duty integer, p_disabled integer)
returns text language sql immutable set search_path='' as $$
  select case when split_part(split_part(p_source,' | ',1),' · ',1)='고용노동부 2026.12.18 공표(2025.12 기준)'
    and p_employee_basis='full' and p_employee>=300 and p_duty is not null and p_disabled is not null then '2025-12'
  end
$$;
revoke all on function private.erp_parent_lead_publication_period(text,text,integer,integer,integer) from public,anon,authenticated;

update private.erp_parent_leads
set employment_basis_period=private.erp_parent_lead_publication_period(source,employee_basis,employee_count,duty_count,disabled_count),
    publication_date=case when private.erp_parent_lead_publication_period(source,employee_basis,employee_count,duty_count,disabled_count) is not null then date '2026-12-18' end,
    phone_status=case when phone='' then 'unknown' else 'review' end,
    phone_checked_on=case when phone<>'' and source like '%2026.12.28 공개자료 조사%' and source like '%| 전화: 확인 필요%' then date '2026-12-28' end,
    phone_source=case when phone<>'' and source like '%2026.12.28 공개자료 조사%' and source like '%| 전화: 확인 필요%' then '2026.12.28 공개자료 조사 · 전화: 확인 필요' else '' end;

alter table private.erp_parent_leads
  add constraint erp_parent_lead_publication_consistent check ((employment_basis_period is null)=(publication_date is null)),
  add constraint erp_parent_lead_phone_consistent check (
    (phone='' and phone_status='unknown' and phone_kind='unknown' and phone_checked_on is null and phone_source='')
    or (phone<>'' and phone_status<>'unknown' and
      (phone_status not in ('public','confirmed') or (phone_checked_on is not null and btrim(phone_source)<>''))));

-- 명단 올리기와 기존 클라이언트가 쓰는 입력 형식을 유지한다.
-- 신규/원문 표식 변경 시만 공표일을 구조화한다. 같은 날짜의 원문을 유지한 채 숫자가 달라지면 근거 확인 전에는 기준을 미상으로 돌린다.
create function private.erp_parent_lead_quality_input()
returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.phone<>'' and new.phone_status='unknown' then new.phone_status:='review'; end if;
    new.employment_basis_period:=private.erp_parent_lead_publication_period(new.source,new.employee_basis,new.employee_count,new.duty_count,new.disabled_count);
    new.publication_date:=case when new.employment_basis_period is not null then date '2026-12-18' end;
  elsif (new.employee_basis,new.employee_count,new.duty_count,new.disabled_count) is distinct from
        (old.employee_basis,old.employee_count,old.duty_count,old.disabled_count)
      and split_part(split_part(new.source,' | ',1),' · ',1)=split_part(split_part(old.source,' | ',1),' · ',1) then
    new.employment_basis_period:=null;
    new.publication_date:=null;
  elsif split_part(split_part(new.source,' | ',1),' · ',1) is distinct from split_part(split_part(old.source,' | ',1),' · ',1) then
    new.employment_basis_period:=private.erp_parent_lead_publication_period(new.source,new.employee_basis,new.employee_count,new.duty_count,new.disabled_count);
    new.publication_date:=case when new.employment_basis_period is not null then date '2026-12-18' end;
  end if;
  return new;
end $$;
revoke all on function private.erp_parent_lead_quality_input() from public,anon,authenticated;
create trigger erp_parent_lead_quality_input before insert or update on private.erp_parent_leads
  for each row execute function private.erp_parent_lead_quality_input();

-- 신규 발굴 전화 대상과 기존 후보 후속 연락은 구분한다.
-- 번호 미확인은 조사할 대상에서 없애지 않는다. 고용충족 추정/부족 미상은 현재 고용 충족과 동일하지 않다.
create function private.erp_parent_lead_call_block(p_lead private.erp_parent_leads,p_place text,p_linked jsonb)
returns text language sql immutable set search_path='' as $$
  select case
    when coalesce((p_linked->>'existing')::boolean,false) then '기존 모회사'
    when p_linked->>'employment_status'='fulfilled' or p_place='fulfilled' then '고용 충족'
    when p_lead.disposition='fulfilled' then '고용 재확인'
    when p_linked->>'status'='hold' then '보류'
    when p_linked->>'status'='closed' then '종료'
    when p_lead.disposition='excluded' or p_place='excluded' then '제외'
    when p_place='linked' or p_lead.prospect_id is not null then '기존 후보'
    when p_lead.public_body then '공공·학교·병원'
  end
$$;
revoke all on function private.erp_parent_lead_call_block(private.erp_parent_leads,text,jsonb) from public,anon,authenticated;

-- 기존 RPC 결과/필터/권한은 그대로 두고 새 항목만 반환한다.
do $patch$
declare
  v_patch record;
  v_source text;
begin
  for v_patch in select * from (values
    ('private.erp_parent_lead_rows()',
      $q$'{"levy_paid":null,"source":"","employee_basis":null}'$q$,
      $q$'{"levy_paid":null,"source":"","employee_basis":null,"employment_basis_period":null,"publication_date":null,"phone_source":""}'$q$),
    ('private.erp_parent_lead_json(private.erp_parent_leads,integer,bigint,bigint,text,integer,jsonb)',
      $q$'phone', p_lead.phone,$q$,
      $q$'phone', p_lead.phone, 'phone_status', p_lead.phone_status,'phone_kind',p_lead.phone_kind,
        'phone_checked_on',p_lead.phone_checked_on,'phone_source',p_lead.phone_source,
        'publication_date',p_lead.publication_date,'employment_basis_period',p_lead.employment_basis_period,
        'call_eligible',private.erp_parent_lead_call_block(p_lead,p_place,p_linked) is null,
        'call_block_reason',private.erp_parent_lead_call_block(p_lead,p_place,p_linked),$q$),
    ('public.erp_sales_parent_lead_import(jsonb)',
      $q$phone = excluded.phone,$q$,
      $q$phone = excluded.phone,
        phone_status=case when excluded.phone is distinct from l.phone then excluded.phone_status else l.phone_status end,
        phone_kind=case when excluded.phone is distinct from l.phone then 'unknown' else l.phone_kind end,
        phone_checked_on=case when excluded.phone is distinct from l.phone then null else l.phone_checked_on end,
        phone_source=case when excluded.phone is distinct from l.phone then '' else l.phone_source end,$q$),
    -- 후보 CRM이 받는 발굴 표식에도 기존 모회사/후보 상태를 명시한다.
    ('private.erp_parent_lead_marks()',
      $q$r.place, r.grade, null)$q$,
      $q$r.place, r.grade, r.linked)$q$)
  ) as p(target, anchor, replacement) loop
    v_source := pg_catalog.pg_get_functiondef(v_patch.target::regprocedure);
    if length(v_source)-length(replace(v_source,v_patch.anchor,''))<>length(v_patch.anchor) then
      raise exception 'ERP_PARENT_LEAD_QUALITY_PATCH: %', v_patch.target;
    end if;
    execute replace(v_source,v_patch.anchor,v_patch.replacement);
  end loop;
end $patch$;

-- 명단 올리기와 동일한 운영총괄 권한. 번호·검증정보만 수정하며 화면 사이의 다른 변경과 충돌을 검출한다.
create function public.erp_sales_parent_lead_set_phone(p_id uuid,p_phone text,p_status text,p_kind text,p_checked_on date,p_source text,
    p_expected_phone text,p_expected_status text,p_expected_kind text,p_expected_checked_on date,p_expected_source text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_leads;
  v_phone text:=btrim(coalesce(p_phone,''));
  v_source text:=btrim(coalesce(p_source,''));
  v_today date:=(now() at time zone 'Asia/Seoul')::date;
begin
  perform private.erp_sales_guard('write');
  if p_id is null or length(v_phone)>100 or length(v_source)>300
      or p_status is null or p_status not in ('unknown','public','review','confirmed')
      or p_kind is null or p_kind not in ('unknown','main','site','department','direct','fax')
      or (p_checked_on is not null and (not isfinite(p_checked_on) or p_checked_on>v_today))
      or (v_phone='' and (p_status<>'unknown' or p_kind<>'unknown' or p_checked_on is not null or v_source<>''))
      or (v_phone<>'' and p_status='unknown')
      or (p_status in ('public','confirmed') and (p_checked_on is null or v_source=''))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  select * into v_old from private.erp_parent_leads where id=p_id for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  if (v_old.phone,v_old.phone_status,v_old.phone_kind,v_old.phone_checked_on,v_old.phone_source)
      is distinct from (p_expected_phone,p_expected_status,p_expected_kind,p_expected_checked_on,p_expected_source)
  then raise exception using errcode='40001',message='ERP_REVISION_CONFLICT'; end if;
  if (v_old.phone,v_old.phone_status,v_old.phone_kind,v_old.phone_checked_on,v_old.phone_source)
      is distinct from (v_phone,p_status,p_kind,p_checked_on,v_source) then
    update private.erp_parent_leads set phone=v_phone,phone_status=p_status,phone_kind=p_kind,phone_checked_on=p_checked_on,phone_source=v_source,
      updated_by=auth.uid(),updated_at=now() where id=p_id;
    perform private.erp_sales_history('parent_lead',p_id,'phone_update',null,jsonb_build_object('status',p_status,'kind',p_kind,'checked_on',p_checked_on));
  end if;
  return jsonb_build_object('phone',v_phone,'phone_status',p_status,'phone_kind',p_kind,'phone_checked_on',p_checked_on,'phone_source',v_source);
end $$;
revoke all on function public.erp_sales_parent_lead_set_phone(uuid,text,text,text,date,text,text,text,text,date,text) from public,anon;
grant execute on function public.erp_sales_parent_lead_set_phone(uuid,text,text,text,date,text,text,text,text,date,text) to authenticated;

-- 실제 통화에서 고용 충족을 확인하면 통화 이력과 후보 상태를 한 트랜잭션에 기록한다.
-- 동일 요청 UUID 재전송을 통화 기록과 결합하고, 일반 통화 요청의 UUID와 혼용하지 않는다.
alter table private.erp_parent_quick_records add column fulfillment_request text not null default '' check (length(fulfillment_request)<=32);

create function public.erp_sales_parent_quick_fulfilled(p_id uuid,p_prospect_id uuid,p_revision integer,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_old private.erp_parent_prospects;
  v_record private.erp_parent_quick_records;
  v_today date:=(now() at time zone 'Asia/Seoul')::date;
  v_verified date;
  v_recheck date;
  v_duty integer;
  v_disabled integer;
  v_contact text;
  v_note text;
  v_history text;
  v_request text;
begin
  perform private.erp_parent_guard('write');
  if p_id is null or p_prospect_id is null or p_revision is null or p_revision<1
     or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16000
     or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('counterpart','verified_on','duty_count','disabled_count','recheck_on','note'))
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_contact:=btrim(coalesce(p_data->>'counterpart',''));
  v_note:=btrim(coalesce(p_data->>'note',''));
  begin
    v_verified:=(p_data->>'verified_on')::date;
    v_recheck:=(p_data->>'recheck_on')::date;
    v_duty:=(p_data->>'duty_count')::integer;
    v_disabled:=(p_data->>'disabled_count')::integer;
  exception when data_exception then raise exception 'ERP_INVALID_INPUT'; end;
  if v_verified is null or v_recheck is null or not isfinite(v_verified) or not isfinite(v_recheck)
     or v_recheck<v_verified or v_duty is null or v_disabled is null or v_duty<0 or v_disabled<v_duty
     or length(v_contact) not between 1 and 300
  then raise exception 'ERP_INVALID_INPUT'; end if;
  v_history:='직접 통화 '||v_verified||' · '||v_contact||' · 의무 '||v_duty||'명 · 장애인근로자 '||v_disabled||'명'
    ||case when v_note<>'' then ' · '||v_note else '' end;
  if length(v_history)>490 then raise exception 'ERP_INVALID_INPUT'; end if;
  v_request:=md5(jsonb_build_array(v_contact,v_verified,v_duty,v_disabled,v_recheck,v_note)::text);

  select * into v_old from private.erp_parent_prospects where id=p_prospect_id and organization_key='taejang' for update;
  if not found then raise exception 'ERP_NOT_FOUND'; end if;
  select * into v_record from private.erp_parent_quick_records where id=p_id;
  if found then
    if v_record.prospect_id<>p_prospect_id or v_record.recorded_by<>auth.uid() or v_record.fulfillment_request<>v_request
    then raise exception 'ERP_REQUEST_REUSE'; end if;
    if v_record.undone_at is not null then raise exception 'ERP_PARENT_QUICK_UNDONE'; end if;
    return private.erp_parent_row(p_prospect_id);
  end if;
  if v_old.revision<>p_revision then raise exception using errcode='40001', message='ERP_REVISION_CONFLICT'; end if;
  if v_verified<>v_today or v_recheck<v_today or v_old.status<>'active' or v_old.employment_status='fulfilled'
      or btrim(v_old.status_note) like '기존 모회사%' or coalesce(v_old.document_company_id<>'parent-'||v_old.id,false)
  then raise exception 'ERP_INVALID_INPUT'; end if;
  perform public.erp_sales_parent_quick_record(p_id,p_prospect_id,p_revision,
    jsonb_build_object('result','talked','note',v_history,'counterpart',v_contact));
  select * into strict v_old from private.erp_parent_prospects where id=p_prospect_id;
  perform public.erp_sales_parent_save(p_prospect_id,v_old.revision,jsonb_build_object(
    'party_id',v_old.party_id,'name',v_old.name,'phone',v_old.phone,'counterpart',v_contact,'memo',v_old.memo,
    'status','hold','status_note','고용 충족 확인 · '||v_history,'employment_status','fulfilled','verified_on',v_verified,
    'next_action','고용 충족 여부 재확인','next_action_on',v_recheck));
  update private.erp_parent_quick_records set fulfillment_request=v_request where id=p_id;
  return private.erp_parent_row(p_prospect_id);
end $$;
revoke all on function public.erp_sales_parent_quick_fulfilled(uuid,uuid,integer,jsonb) from public,anon;
grant execute on function public.erp_sales_parent_quick_fulfilled(uuid,uuid,integer,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
