-- Retire only the ERP landing-page editor. Keep shared page workflows, public
-- reads, published posts, media and all review history intact.
begin;
set local lock_timeout = '3s';
lock table public.homepage_content_slots, public.homepage_change_requests,
  public.homepage_live_overrides in share row exclusive mode;

-- Public reads also consult slot.active. Never silently change a live page.
do $$
begin
  if exists (select 1 from public.homepage_live_overrides where slot_key like 'home.%')
     or exists (select 1 from public.homepage_change_requests
                where (page_key = 'home' or slot_key like 'home.%') and status = 'pending') then
    raise exception 'ERP_HOME_EDITOR_REVIEW_LIVE_VALUES_OR_PENDING_REQUESTS_FIRST';
  end if;
end $$;

-- Shared RPCs require an active slot. Do not revoke them for other pages.
update public.homepage_content_slots
set active = false, updated_at = now()
where page_key = 'home' and active;

-- These three legacy calls serve the dedicated editor, including link slots
-- that are not in the shared page list.
revoke execute on function public.save_homepage_live_override(text,text,text,text,text,text),
  public.delete_homepage_live_override(text),
  public.get_homepage_live_overrides_admin()
from public, anon, authenticated;
commit;
