-- Keep the existing rate limit, enabled issuer and locked approved membership check.
-- Limit document access to the same latest/month selection as the statement.
do $migration$
declare
 original text := pg_get_functiondef('logistics_web.gateway(text,text,jsonb)'::regprocedure);
 anchor text := '  return (with ledger as (';
 addition text := $print$
  if payload ? 'printNumber' then
   return (with selected as (
    select q.id,q.number,q.snapshot,q.total from logistics_private.quotes q
    where q.customer_id=cid and (month_start is null or
     (q.number=payload->>'printNumber' and q.created_at>=month_start and
      q.created_at<((month_start at time zone 'Asia/Seoul')+interval '1 month') at time zone 'Asia/Seoul'))
    order by q.created_at desc,q.id desc limit 1
   )
   select jsonb_build_object('status','approved','document',(
    select jsonb_build_object(
     'number',q.number,'snapshot',q.snapshot-'customerId',
     'charged',exists(select 1 from logistics_private.entries e
       where e.customer_id=cid and e.quote_id=q.id and e.source='quote'),
     'balance',coalesce((select sum(case when e.type='deposit' then e.amount else -e.amount end)
       from logistics_private.entries e where e.customer_id=cid),0),
     'latest_debit',(select jsonb_build_object('amount',e.amount,'created_at',e.created_at)
       from logistics_private.entries e where e.customer_id=cid and e.type='debit' and e.source<>'reversal'
       and not exists(select 1 from logistics_private.entries r where r.reversal_of=e.id)
       order by e.created_at desc,e.id desc limit 1)
    ) from selected q where q.number=payload->>'printNumber'
      and q.snapshot#>>'{calculation,total}'=q.total::text
   )));
  end if;
$print$;
begin
 if array_length(string_to_array(original,anchor),1)<>2 or original like '%printNumber%'
    or position('if cid is null' in split_part(original,anchor,1))=0 then
  raise exception 'Unexpected logistics gateway version';
 end if;
 execute replace(original,anchor,addition||anchor);
end $migration$;
