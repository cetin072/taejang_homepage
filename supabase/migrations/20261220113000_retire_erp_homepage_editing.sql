-- Retire the internal site editor only. Keep published values, public reads,
-- promotion media, post workflows and historical records unchanged.
begin;
set local lock_timeout = '3s';
lock table public.homepage_change_requests in share row exclusive mode;
do $$
begin
  if exists (select 1 from public.homepage_change_requests where status = 'pending') then
    raise exception 'REVIEW_PENDING_HOMEPAGE_REQUESTS_BEFORE_RETIREMENT';
  end if;
end $$;

revoke execute on function
  public.get_homepage_content_slots(),
  public.create_homepage_slot_change_request(text,text,text,text,text,text),
  public.get_homepage_change_requests(),
  public.review_homepage_change_request(uuid,text,text),
  public.save_homepage_slot_override(text,text,text,text,text),
  public.delete_homepage_slot_override(text,text),
  public.save_homepage_live_override(text,text,text,text,text,text),
  public.delete_homepage_live_override(text),
  public.get_homepage_live_overrides_admin()
from public, anon, authenticated;
commit;
