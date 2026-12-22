-- Unknown tax data stays NULL in the draft only. Eligibility comes from the server roster.
do $install$
declare
 rpc text:=pg_get_functiondef('public.payroll_month_end(date,text,jsonb)'::regprocedure);
 old_check text:=$old$   if exists(select 1 from jsonb_array_elements(input_rows) r
     where coalesce(r->>'tax_id','') !~ '^(0|[1-9][0-9]{0,15})$'
       or coalesce(r->>'gross','') !~ '^[0-9]{1,10}$'
       or coalesce(r->>'deduction','') !~ '^-?[0-9]{1,10}$'
       or length(coalesce(r->>'basis',''))>600)
      or (select count(distinct r->>'employee_id') from jsonb_array_elements(input_rows) r)<>jsonb_array_length(input_rows)
      or (select count(distinct r->>'tax_id') from jsonb_array_elements(input_rows) r)<>jsonb_array_length(input_rows) then$old$;
begin
 if strpos(rpc,old_check)=0 or strpos(rpc,'changes:=p_data->''changes'';')=0 then
   raise exception 'Unexpected payroll function version';
 end if;
 rpc:=replace(rpc,old_check,$draft$   if exists(select 1 from jsonb_array_elements(input_rows) r
     left join jsonb_array_elements(canonical) c on c->>'employee_id'=r->>'employee_id'
     where c is null or coalesce(r->>'gross','') !~ '^[0-9]{1,10}$'
       or r->>'tax_id' !~ '^(0|[1-9][0-9]{0,15})$'
       or r->>'deduction' !~ '^-?[0-9]{1,10}$'
       or ((r->>'tax_id' is null or r->>'deduction' is null)
           and date_trunc('month',(c->>'hired_on')::date)::date is distinct from p_month)
       or length(coalesce(r->>'basis',''))>600)
      or (select count(distinct r->>'employee_id') from jsonb_array_elements(input_rows) r)<>jsonb_array_length(input_rows)
      or exists(select 1 from jsonb_array_elements(input_rows) r where r->>'tax_id' is not null
          group by r->>'tax_id' having count(*)>1) then$draft$);
 rpc:=replace(rpc,'changes:=p_data->''changes'';',$guard$if exists(select 1 from jsonb_array_elements(latest.draft->'rows') r
     where r->>'tax_id' is null or r->>'deduction' is null) then
   raise exception using errcode='22023',message='PAYROLL_MONTH_END_TAX_PENDING';
 end if;
 changes:=p_data->'changes';$guard$);
 execute rpc;
end $install$;
