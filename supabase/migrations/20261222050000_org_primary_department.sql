begin;
-- The approved initial roster is reconciled separately, never by a public name list.
insert into public.departments(code,name,sort_order)
select v.* from (values ('packing','포장',45),('executive','경영진',1),('advisory','이사·고문',2)) v(code,name,sort_order)
where not exists(select from public.departments d where d.name=v.name and d.active);

-- Keep the existing editor and employee checks. Serialize moves for one person.
create or replace function public.save_employee_org_chart(p_action text, p_values jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  person uuid;
  emp public.employees%rowtype;
  target uuid;
  sole uuid;
begin
  if private.org_chart_access() is distinct from 'edit' then
    raise exception using errcode='42501',message='지정된 운영총괄만 조직도를 편집할 수 있습니다.';
  end if;
  if p_action='remove' then
    select person_id into person from private.org_chart_placements where id=(p_values->>'id')::uuid;
  elsif p_action in ('add','edit') then
    person := (p_values->>'person_id')::uuid;
  end if;
  if person is not null then
    select e.* into emp from public.employees e
      where e.person_id=person and e.archived_at is null and e.employment_status in ('active','leave')
      and exists(select from public.people p where p.id=e.person_id
        and p.full_name !~* '^\s*\[(PLAY-REVIEW|STAGING-QA|TEST)\]')
      for update;
  end if;
  perform private.save_employee_org_chart(p_action,p_values);
  if emp.id is null then return; end if;

  -- No placements: keep the existing HR fallback. Multiple: require manual selection.
  select (array_agg(a.unit_id))[1] into sole from private.org_chart_placements a
    where a.person_id=person having count(*)=1;
  if sole is null then return; end if;
  select (array_agg(d.id))[1] into target
    from private.org_chart_units u join public.departments d
      on d.active and u.name in (d.name,d.name||'팀')
    where u.id=sole having count(*)=1;
  if target is null or target=emp.department_id then return; end if;
  if public.private_menu_operations('employee.manage') is not true then
    raise exception using errcode='42501',message='주부서 변경 권한이 필요합니다.';
  end if;
  update public.employees set department_id=target,updated_at=clock_timestamp() where id=emp.id;
  perform public.private_append_audit(auth.uid(),'employee_updated','employee',emp.id::text,'success',
    '조직도 단일 배치에 따라 주부서 변경',jsonb_build_object('previous_department_id',emp.department_id,'department_id',target));
end $$;

-- Reject a stale HR form that would undo a move. No direct placement means HR owns the value.
create function private.check_org_primary_department() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from private.org_chart_placements a where a.person_id=new.person_id)
     and not exists(
       select from private.org_chart_placements a join private.org_chart_units u on u.id=a.unit_id
       join public.departments d on d.active and u.name in (d.name,d.name||'팀')
       where a.person_id=new.person_id and d.id=new.department_id
     ) then
    raise exception using errcode='23514',message='조직도에 배치된 부서를 선택하세요. 부서 이동은 조직도에서 진행하세요.';
  end if;
  return new;
end $$;
revoke all on function private.check_org_primary_department() from public,anon,authenticated;
create trigger check_org_primary_department before update of department_id on public.employees
for each row when (old.department_id is distinct from new.department_id
  and new.archived_at is null and new.employment_status in ('active','leave'))
execute function private.check_org_primary_department();
notify pgrst,'reload schema';
commit;
