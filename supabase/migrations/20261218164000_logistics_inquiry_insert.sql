-- Existing label requests remain separate from the new printed-material insert option.
-- Extend the current gateway in place without altering roles, throttles or existing data.
do $migration$
declare
 original text := pg_get_functiondef('logistics_web.gateway(text,text,jsonb)'::regprocedure);
 keys_anchor text := $keys$req - array['mode','qty','box','ship','repack','height','label']$keys$;
 keys_updated text := $keys$req - array['mode','qty','box','ship','repack','height','label','insert']$keys$;
 type_anchor text := $types$jsonb_typeof(req->'label')='boolean',false)$types$;
 type_updated text := $types$jsonb_typeof(req->'label')='boolean' and
    (not (req ? 'insert') or jsonb_typeof(req->'insert')='boolean'),false)$types$;
begin
 if array_length(string_to_array(original,keys_anchor),1)<>2
    or array_length(string_to_array(original,type_anchor),1)<>2 then
  raise exception 'Unexpected logistics gateway version';
 end if;
 execute replace(replace(original,keys_anchor,keys_updated),type_anchor,type_updated);
end $migration$;
