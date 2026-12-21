begin;

-- Sort only returned rows. Preserve the complete saved revision, amounts, and
-- tax reply order. Never drop a historical employee with no current position.
create function private.month_end_roster_display(items jsonb, show_position boolean)
returns jsonb language sql stable strict security invoker set search_path='' as $$
  select coalesce(jsonb_agg(
    case when show_position and p.name is not null
      then r.item || jsonb_build_object('position_name',p.name) else r.item end
    order by p.sort_order nulls last,
      coalesce(nullif(r.item->>'hired_on',''), to_char(e.hired_on,'YYYY-MM-DD')) nulls last,
      r.item->>'employee_id',r.ord
  ),'[]'::jsonb)
  from jsonb_array_elements(items) with ordinality r(item,ord)
  left join public.employees e on e.employee_id=r.item->>'employee_id'
  left join public.positions p on p.id=e.position_id;
$$;
revoke all on function private.month_end_roster_display(jsonb,boolean) from public, anon, authenticated;

-- Keep the existing operator/issuer checks and write paths intact. Abort on
-- unexpected function text rather than silently replacing a newer contract.
do $migration$
declare
  source text := pg_get_functiondef('public.payroll_month_end(date,text,jsonb)'::regprocedure);
  draft_expr constant text := $d$to_jsonb(latest)-'slips'-'issued'$d$;
  attendance_expr constant text := $a$jsonb_build_object('rows',canonical)$a$;
begin
  if array_length(string_to_array(source,draft_expr),1) is distinct from 4
    or array_length(string_to_array(source,attendance_expr),1) is distinct from 2 then
    raise exception 'Unexpected payroll_month_end output expressions';
  end if;
  source := replace(source,draft_expr,
    $d$jsonb_set(to_jsonb(latest)-'slips'-'issued','{draft,rows}',private.month_end_roster_display(latest.draft->'rows',true),false)$d$);
  source := replace(source,attendance_expr,
    $a$jsonb_build_object('rows',private.month_end_roster_display(canonical,true))$a$);
  execute source;
end;
$migration$;

create or replace function public.private_month_end_publication(p_month date)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',id,'revision',revision,'confirmed_at',confirmed_at,'slips',private.month_end_roster_display(slips,false),
   'issued',(select coalesce(jsonb_object_agg(key,value->>'at'),'{}') from jsonb_each(issued)))
 from public.payroll_month_end_revisions
 where payroll_month=p_month and confirmed_at is not null
 order by revision desc limit 1;
$$;
commit;
