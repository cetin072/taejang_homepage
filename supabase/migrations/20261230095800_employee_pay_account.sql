-- Employee card only. The directory and payroll snapshots never carry account numbers.
begin;
create table private.employee_pay_accounts (
  employee_uuid uuid primary key references public.employees(id),
  secret_id uuid not null unique references vault.secrets(id),
  bank_code text not null,
  last_four text not null,
  revision integer not null
);
create table private.employee_pay_account_events (
  employee_uuid uuid not null,
  actor uuid not null,
  action text not null,
  revision integer not null,
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.employee_pay_accounts enable row level security;
alter table private.employee_pay_account_events enable row level security;
revoke all on private.employee_pay_accounts,private.employee_pay_account_events from public,anon,authenticated,service_role;

create function public.employee_pay_account(p_employee_uuid uuid, p_action text default 'summary',
  p_revision integer default null, p_bank text default null, p_number text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  item private.employee_pay_accounts;
  value text;
  result jsonb;
begin
  if actor is null or public.private_payroll_operator_allowed() is not true
    or public.private_menu_denied('payroll.manage') is not false
    or public.private_menu_operations('employee.manage') is not true
    or exists(select from public.role_simulation_modes where profile_id=actor and expires_at>now()) then
    raise exception using errcode='42501',message='PAY_ACCOUNT_FORBIDDEN';
  end if;
  perform 1 from public.employees where id=p_employee_uuid and archived_at is null for update;
  if not found then raise exception 'PAY_ACCOUNT_EMPLOYEE_MISSING'; end if;
  select * into item from private.employee_pay_accounts where employee_uuid=p_employee_uuid;
  if p_action='save' then
    if p_revision is distinct from coalesce(item.revision,0) then raise exception 'PAY_ACCOUNT_CHANGED'; end if;
    if p_bank is null or p_bank not in ('011','012','034','039','004','003','031','032','002','007','030','088',
      '089','071','037','023','035','020','081','027','054','045','048','055','050','060','061','057',
      '090','092','062','064','067','063') or p_number is null or p_number !~ '^[0-9]{8,16}$'
      or p_number ~ '^0+$' then raise exception 'PAY_ACCOUNT_INVALID'; end if;
    if item.secret_id is null then
      insert into private.employee_pay_accounts values
        (p_employee_uuid,vault.create_secret(p_number),p_bank,right(p_number,4),1) returning * into item;
    else
      perform vault.update_secret(item.secret_id,p_number);
      update private.employee_pay_accounts set bank_code=p_bank,last_four=right(p_number,4),revision=revision+1
        where employee_uuid=p_employee_uuid returning * into item;
    end if;
  elsif p_action='reveal' then
    if item.revision is null or p_revision is distinct from item.revision then raise exception 'PAY_ACCOUNT_CHANGED'; end if;
    select decrypted_secret into strict value from vault.decrypted_secrets where id=item.secret_id;
  elsif p_action is distinct from 'summary' then raise exception 'PAY_ACCOUNT_INVALID'; end if;
  if p_action in ('save','reveal') then
    insert into private.employee_pay_account_events(employee_uuid,actor,action,revision)
      values(p_employee_uuid,actor,p_action,item.revision);
  end if;
  result:=jsonb_build_object('revision',coalesce(item.revision,0),'bank',item.bank_code,'last_four',item.last_four);
  if p_action='reveal' then return result || jsonb_build_object('number',value); end if;
  return result;
end $$;

-- Roll back creation too if validation or Vault fails. No second submission of the employee.
create function public.create_employee_with_pay_account(p_full_name text,p_hired_on date,p_department_id uuid,
  p_position_id uuid,p_attendance_required boolean,p_bank text,p_number text,
  p_worksite_id uuid default null,p_concurrent_work_assistant boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  result:=public.create_employee_at_worksite(p_full_name,p_hired_on,p_department_id,p_position_id,
    p_attendance_required,p_worksite_id,false,p_concurrent_work_assistant);
  if result->>'ok'='true' then
    perform public.employee_pay_account((result->>'employee_uuid')::uuid,'save',0,p_bank,p_number);
  end if;
  return result;
end $$;
revoke all on function public.employee_pay_account(uuid,text,integer,text,text),
 public.create_employee_with_pay_account(text,date,uuid,uuid,boolean,text,text,uuid,boolean) from public,anon,service_role;
grant execute on function public.employee_pay_account(uuid,text,integer,text,text),
 public.create_employee_with_pay_account(text,date,uuid,uuid,boolean,text,text,uuid,boolean) to authenticated;
commit;
