-- Hosted only. Install after the retention migration. No grants on HTTP to API clients.
begin;
set local lock_timeout='3s';
create schema photo_transport;
revoke all on schema photo_transport from public,anon,authenticated,service_role;
create extension http with schema photo_transport;
revoke all on all functions in schema photo_transport from public,anon,authenticated,service_role;
do $$begin
 perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'team_photo_key');
end$$;
create function public.private_photo_authorize(candidate text) returns boolean language sql
 security definer stable set search_path='' as $$
 select exists(select from vault.decrypted_secrets where name='team_photo_key' and
  sha256(convert_to(decrypted_secret,'utf8'))=sha256(convert_to(candidate,'utf8')))
$$;
revoke all on function public.private_photo_authorize(text) from public,anon,authenticated;
grant execute on function public.private_photo_authorize(text) to service_role;

create or replace function team_desk.photo_io(mode text,k uuid,bytes bytea) returns bytea
 language plpgsql set search_path='' set http.curlopt_timeout_ms='12000'
 set http.curlopt_connecttimeout_ms='2500' as $$
declare result photo_transport.http_response; secret text;
begin
 select decrypted_secret into strict secret from vault.decrypted_secrets where name='team_photo_key';
 result:=photo_transport.http(('POST',
   'https://jgsxpdflgkqroecfjzxq.supabase.co/functions/v1/team-photo-storage',
   array[photo_transport.http_header('x-team-photo-key',secret)],'application/json',
   jsonb_build_object('op',mode,'id',k,'image',replace(encode(bytes,'base64'),chr(10),''))::text
 )::photo_transport.http_request);
 if result.status is distinct from 200 then raise exception 'PHOTO_TRANSPORT %',result.status;end if;
 if mode in ('remove','init') then
   if result.content is distinct from 'OK' then raise exception 'PHOTO_UNCONFIRMED';end if;
   return null;
 end if;
 return decode(result.content,'base64');
end $$;
revoke all on function team_desk.photo_io(text,uuid,bytea) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
