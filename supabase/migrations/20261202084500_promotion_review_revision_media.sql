-- Edit attachments and text in one immutable promotion revision.
begin;

create or replace function public.lead_replace_promotion_revision(
  p_content_id uuid,
  p_expected_revision_id uuid,
  p_title text,
  p_public_body text,
  p_summary text,
  p_external_url text,
  p_requested_publish_date date,
  p_public_media jsonb,
  p_hero_image_url text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  content_row public.promotion_contents%rowtype;
  old_revision public.promotion_content_revisions%rowtype;
  new_revision public.promotion_content_revisions%rowtype;
  pending_review public.promotion_review_requests%rowtype;
  next_revision_no integer;
  next_summary text;
  required_stage public.promotion_review_stage;
  next_hero text;
  next_media jsonb;
  next_people_photo public.promotion_disclosure_answer;
begin
  if actor_id is null or not public.current_profile_is_active()
     or not public.current_user_is_promotion_lead()
     or not public.private_actor_can('promotion.review_lead') then
    raise exception using errcode = '42501', message = 'PROMOTION_LEAD_EDIT_FORBIDDEN';
  end if;
  if p_title is null or btrim(p_title) = '' then
    raise exception using errcode = '22023', message = 'PROMOTION_TITLE_REQUIRED';
  end if;
  perform public.promotion_validate_url(nullif(btrim(coalesce(p_external_url, '')), ''), 'external_url');

  select * into content_row
  from public.promotion_contents
  where id = p_content_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROMOTION_CONTENT_NOT_FOUND'; end if;
  if (p_expected_revision_id is not null and content_row.current_revision_id is distinct from p_expected_revision_id)
     or (p_expected_revision_id is null and p_public_media is not null) then
    raise exception using errcode = '40001', message = 'PROMOTION_LEAD_EDIT_STALE';
  end if;
  if content_row.lifecycle <> 'review_pending' then
    raise exception using errcode = '55000', message = 'PROMOTION_LEAD_EDIT_NOT_PENDING';
  end if;

  select * into old_revision
  from public.promotion_content_revisions
  where id = content_row.current_revision_id;
  if not found or old_revision.locked_at is null or old_revision.operations_owned_publication then
    raise exception using errcode = '55000', message = 'PROMOTION_LEAD_EDIT_REVISION_INVALID';
  end if;

  select * into pending_review
  from public.promotion_review_requests
  where revision_id = old_revision.id
    and stage = 'lead'
    and decision = 'pending'
  order by created_at desc
  limit 1
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'PROMOTION_LEAD_EDIT_STAGE_INVALID';
  end if;

  next_media := old_revision.public_media;
  next_hero := old_revision.hero_image_url;
  next_people_photo := old_revision.people_photo;
  if p_public_media is not null then
    perform public.promotion_validate_public_media(p_public_media);
    perform public.promotion_validate_url(p_hero_image_url, 'hero_image_url');
    if p_hero_image_url is not null and not exists (
      select 1 from jsonb_array_elements(p_public_media) media where media ->> 'url' = p_hero_image_url
    ) then
      raise exception using errcode = '22023', message = 'PROMOTION_HERO_NOT_IN_MEDIA';
    end if;
    next_media := p_public_media;
    next_hero := coalesce(p_hero_image_url, p_public_media -> 0 ->> 'url');
    next_people_photo := case when jsonb_array_length(p_public_media) = 0 then 'no' else 'unsure' end;
  end if;

  update public.promotion_review_requests
  set decision = 'withdrawn',
      decided_by_profile_id = actor_id,
      decision_comment = '홍보팀장 직접 수정으로 새 수정본 생성',
      decided_at = now()
  where id = pending_review.id;

  select coalesce(max(revision_no), 0) + 1
  into next_revision_no
  from public.promotion_content_revisions
  where content_id = content_row.id;

  next_summary := nullif(left(regexp_replace(btrim(coalesce(p_summary, p_public_body, '')), '\s+', ' ', 'g'), 220), '');
  if starts_with(next_summary, 'TAEJANG_ARTICLE_V1') then
    next_summary := null;
  end if;

  insert into public.promotion_content_revisions (
    content_id, revision_no, author_profile_id, slug, title, summary, public_body,
    external_url, byline, byline_kind, related_organization, source_reference_url,
    hero_image_url, public_media, people_photo, number_or_amount,
    requested_publish_date, change_reason, submitted_at, locked_at
  ) values (
    content_row.id, next_revision_no, actor_id, old_revision.slug, btrim(p_title), next_summary,
    nullif(btrim(coalesce(p_public_body, '')), ''),
    nullif(btrim(coalesce(p_external_url, '')), ''),
    old_revision.byline, old_revision.byline_kind, old_revision.related_organization,
    old_revision.source_reference_url, next_hero, next_media,
    next_people_photo, old_revision.number_or_amount, p_requested_publish_date,
    '홍보팀장 직접 수정', now(), now()
  ) returning * into new_revision;

  -- The new revision is authored by the promotion lead, so it follows the same
  -- operations-first approval path as submit_promotion_revision.
  required_stage := greatest(
    content_row.minimum_review_stage,
    public.promotion_required_stage(content_row.content_type, new_revision.byline_kind, new_revision.number_or_amount),
    'operations'::public.promotion_review_stage
  );

  update public.promotion_contents
  set current_revision_id = new_revision.id,
      minimum_review_stage = required_stage,
      lifecycle = 'review_pending'
  where id = content_row.id;

  insert into public.promotion_review_requests (revision_id, stage, requested_by_profile_id)
  values (new_revision.id, 'operations', actor_id);

  perform public.private_append_audit(
    actor_id, 'promotion_lead_revision_replaced', 'promotion_content', content_row.id::text,
    'success', '홍보팀장 직접 수정본 생성',
    jsonb_build_object('from_revision_id', old_revision.id, 'to_revision_id', new_revision.id)
  );

  return jsonb_build_object(
    'ok', true,
    'code', 'PROMOTION_LEAD_REVISION_REPLACED',
    'content_id', content_row.id,
    'revision_id', new_revision.id,
    'required_stage', required_stage::text,
    'next_stage', 'operations'
  );
end;
$$;

revoke all on function public.lead_replace_promotion_revision(uuid,uuid,text,text,text,text,date,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.lead_replace_promotion_revision(uuid,uuid,text,text,text,text,date,jsonb,text)
  to authenticated;

-- Keep the pre-existing client contract during the web rollout.
create or replace function public.lead_replace_promotion_revision(
  p_content_id uuid,
  p_title text,
  p_public_body text default null,
  p_external_url text default null,
  p_requested_publish_date date default null
)
returns jsonb language sql security invoker set search_path = '' as $$
  select public.lead_replace_promotion_revision(
    p_content_id, null::uuid, p_title, p_public_body, null::text, p_external_url,
    p_requested_publish_date, null::jsonb, null::text
  );
$$;

commit;
