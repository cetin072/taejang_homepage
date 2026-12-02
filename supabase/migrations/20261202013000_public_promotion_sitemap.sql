-- The public feed intentionally exposes publication time, not editorial modification time.
-- Reuse its publication gate and expose only the timestamp needed by the sitemap.
begin;
create function public.list_public_promotion_sitemap()
returns table(content_id uuid, last_modified timestamptz)
language sql security definer set search_path = '' as $$
  select f.content_id, greatest(c.updated_at, c.published_at, r.created_at)
  from public.list_public_promotion_feed() f
  join public.promotion_contents c on c.id = f.content_id
  join public.promotion_content_revisions r on r.id = c.current_revision_id
  where c.lifecycle = 'published' and c.published_at is not null;
$$;
alter function public.list_public_promotion_sitemap() owner to postgres;
revoke all on function public.list_public_promotion_sitemap() from public;
grant execute on function public.list_public_promotion_sitemap() to anon, authenticated;
commit;
