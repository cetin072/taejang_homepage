-- 영업 분류/후보 연결에 따라 정리 메모가 초기화돼도 발송 이력을 유지한다.
begin;
set local lock_timeout = '5s';
alter table private.erp_parent_leads
  add column mail2_target boolean not null default false,
  add column mail2_sent_on date,
  add constraint parent_mail2_target_date check (mail2_sent_on is null or (mail2_target and isfinite(mail2_sent_on)));

update private.erp_parent_leads set mail2_target=true
where disposition_note='[2차 등기 발송 예정]';

create function public.erp_sales_parent_mail_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.erp_parent_guard('read');
  return jsonb_build_object('today',(now() at time zone 'Asia/Seoul')::date,
    'can_write',private.erp_parent_can('write'),
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,
      'address',address,'region',region,'sent_on',mail2_sent_on,'revision',updated_at)
      order by name,id) from private.erp_parent_leads where mail2_target),'[]'::jsonb));
end $$;

create function public.erp_sales_parent_mail_record(p_rows jsonb,p_sent_on date) returns integer
language plpgsql security definer set search_path='' as $$
declare
  n integer := 0;
  r record;
begin
  perform private.erp_parent_guard('write');
  if jsonb_typeof(p_rows) is distinct from 'array' or p_sent_on is null or not isfinite(p_sent_on)
     or p_sent_on > (now() at time zone 'Asia/Seoul')::date or octet_length(p_rows::text)>120000
  then raise exception 'ERP_INVALID_INPUT'; end if;
  if jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'ERP_INVALID_INPUT'; end if;
  -- 같은 순서로 잠그고 누락, 중복, 이미 완료한 행이 하나라도 있으면 전체 취소.
  for r in
    select l.id from private.erp_parent_leads l
    where l.mail2_target and l.mail2_sent_on is null and exists (
      select 1 from jsonb_to_recordset(p_rows) x(id uuid,revision timestamptz)
      where x.id=l.id and x.revision=l.updated_at)
    order by l.id for update
  loop
    update private.erp_parent_leads set mail2_sent_on=p_sent_on,
      disposition_note=case when disposition_note='[2차 등기 발송 예정]'
        then '[2차 등기 발송 완료] '||to_char(p_sent_on,'YYYY-MM-DD') else disposition_note end,
      updated_at=now(), updated_by=auth.uid() where id=r.id;
    perform private.erp_sales_history('parent_lead',r.id,'mail2_sent',
      jsonb_build_object('sent_on',null),jsonb_build_object('sent_on',p_sent_on));
    n:=n+1;
  end loop;
  if n<>jsonb_array_length(p_rows) then raise exception 'ERP_PARENT_MAIL_CHANGED'; end if;
  return n;
end $$;
revoke all on function public.erp_sales_parent_mail_list(),public.erp_sales_parent_mail_record(jsonb,date) from public,anon;
grant execute on function public.erp_sales_parent_mail_list(),public.erp_sales_parent_mail_record(jsonb,date) to authenticated;
commit;
