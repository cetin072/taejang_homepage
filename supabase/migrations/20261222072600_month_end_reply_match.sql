-- Use the same validated reply for preview, review and confirmation.
-- An operator never supplies the employee-to-tax mapping.
do $install$
declare
 rpc text:=pg_get_functiondef('public.payroll_month_end(date,text,jsonb)'::regprocedure);
 guard text:=$guard$ if exists(select 1 from jsonb_array_elements(latest.draft->'rows') r
     where r->>'tax_id' is null or r->>'deduction' is null) then
   raise exception using errcode='22023',message='PAYROLL_MONTH_END_TAX_PENDING';
 end if;$guard$;
begin
 if strpos(rpc,guard)=0 or strpos(rpc,'reviewed:=jsonb_build_object(')=0 then
   raise exception 'Unexpected payroll review version';
 end if;
 rpc:=replace(rpc,guard,'');
 rpc:=replace(rpc,'p_action not in (''save_review'',''finalize'')','p_action not in (''match_reply'',''save_review'',''finalize'')');
 rpc:=replace(rpc,' reviewed jsonb;', $decl$ reviewed jsonb;
 auto_tax jsonb:='{}';
 pending_row jsonb;
 matched jsonb;
 norm_name text;$decl$);
 rpc:=replace(rpc,' reviewed:=jsonb_build_object(', $match$
 for pending_row in select value from jsonb_array_elements(latest.draft->'rows')
    where value->>'tax_id' is null or value->>'deduction' is null
 loop
   norm_name:=regexp_replace(normalize(pending_row->>'name'),'[[:space:]]','','g');
   select jsonb_agg(r) into matched from jsonb_array_elements(reply) r
     where regexp_replace(normalize(r->>'name'),'[[:space:]]','','g')=norm_name;
   if date_trunc('month',(pending_row->>'hired_on')::date)::date is distinct from p_month
      or coalesce(norm_name,'')='' or jsonb_array_length(matched) is distinct from 1
      or (select count(*) from jsonb_array_elements(latest.draft->'rows') d
        where regexp_replace(normalize(d->>'name'),'[[:space:]]','','g')=norm_name)<>1 then
     raise exception 'PAYROLL_MONTH_END_TAX_PENDING';
   end if;
   matched:=matched->0;
   if (matched->>'gross')::bigint is distinct from (pending_row->>'gross')::bigint
     or (pending_row->>'tax_id' is not null and pending_row->>'tax_id'<>matched->>'tax_id')
     or matched->>'tax_id'='0'
     or exists(select from jsonb_array_elements(latest.draft->'rows') d
       where d->>'employee_id'<>pending_row->>'employee_id' and d->>'tax_id'=matched->>'tax_id')
     or exists(select from private.month_end_reference m join public.employees e on e.id=m.employee_uuid
       where m.tax_id=matched->>'tax_id' and e.employee_id<>pending_row->>'employee_id')
     or exists(select from public.payroll_month_end_revisions v cross join lateral jsonb_array_elements(v.draft->'rows') d
       where v.confirmed_at is not null and d->>'tax_id'=matched->>'tax_id' and d->>'employee_id'<>pending_row->>'employee_id') then
     raise exception 'PAYROLL_MONTH_END_TAX_PENDING';
   end if;
   auto_tax:=auto_tax||jsonb_build_object(pending_row->>'employee_id',jsonb_strip_nulls(jsonb_build_object(
     'tax_id',case when pending_row->>'tax_id' is null then matched->>'tax_id' end,
     'deduction',case when pending_row->>'deduction' is null then (matched->>'deduction')::bigint end)));
 end loop;
 if p_action='match_reply' then return auto_tax; end if;
 -- Preserve the sent snapshot through file changes. Materialize only upon confirmation.
 if p_action='finalize' and auto_tax<>'{}'::jsonb then
   latest.draft:=jsonb_set(latest.draft,'{rows}',(select jsonb_agg(r||coalesce(auto_tax->(r->>'employee_id'),'{}') order by ord)
      from jsonb_array_elements(latest.draft->'rows') with ordinality t(r,ord)));
 end if;
 reviewed:=jsonb_build_object('auto_tax',auto_tax,$match$);
 rpc:=replace(rpc,'set review=reviewed,updated_at=', 'set draft=latest.draft,review=reviewed,updated_at=');
 if strpos(rpc,'auto_tax jsonb')=0 or strpos(rpc,'not in (''match_reply''')=0 or strpos(rpc,'set draft=latest.draft')=0 then
   raise exception 'Unexpected payroll function version';
 end if;
 execute rpc;
end $install$;
