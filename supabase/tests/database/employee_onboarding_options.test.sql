begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select is((select name from public.positions where code='intern'), '인턴', 'intern is an employee position');
select ok(not exists(select 1 from public.roles where code='intern'), 'intern does not create an account role');
select is(public.private_employee_position_role((select id from public.positions where code='intern')),
 'general_worker', 'intern title recommends the existing non-privileged worker role');
select is((select count(*)::int from public.departments where active and code in ('bakery','minhwa','terrarium')),
 3, 'all requested departments are selectable');
select is((select count(*)::int from private.org_chart_sites where replace(name,' ','')='창원본사'
 or name in ('창원 베이커리 지사','창원 진전면 농장')), 3, 'registration shares the three chart worksites');
select col_is_fk('public','employees','worksite_id','an employee can only reference a registered worksite');
select ok(not has_function_privilege('anon','public.get_employee_registration_worksites()', 'EXECUTE'),
 'anonymous callers cannot load registration options');
select ok(not has_function_privilege('authenticated','public.private_employee_context_before_worksites()', 'EXECUTE'),
 'the roster predecessor is internal');
select ok(not has_function_privilege('authenticated','public.private_employee_org_chart_before_worksites()', 'EXECUTE'),
 'the chart predecessor is internal');

select * from finish();
rollback;
