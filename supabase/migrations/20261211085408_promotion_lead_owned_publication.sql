begin;

alter table public.promotion_content_revisions
  add column lead_direct_publication boolean not null default false;

create or replace function public.promotion_revision_is_fully_approved(p_content_id uuid, p_revision_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.private_promotion_revision_is_fully_approved_before_ops_owned(p_content_id, p_revision_id)
    or exists (
      select 1 from public.promotion_contents c
      join public.promotion_content_revisions r on r.id = c.current_revision_id and r.content_id = c.id
      where c.id = p_content_id and r.id = p_revision_id
        and r.locked_at is not null and c.owner_profile_id = r.author_profile_id
        and c.lifecycle in ('approved', 'scheduled')
        and (
          (r.operations_owned_publication
            and (
              greatest(c.minimum_review_stage, public.promotion_required_stage(c.content_type, r.byline_kind, r.number_or_amount)) < 'ceo'::public.promotion_review_stage
              or exists (select 1 from public.promotion_review_requests q where q.revision_id = r.id and q.stage = 'ceo' and q.decision = 'approved')
            )
            and coalesce((select q.decision = 'approved' from public.promotion_review_requests q
              where q.revision_id = r.id and q.stage = 'lead' order by q.created_at desc, q.id desc limit 1), true))
          or (r.lead_direct_publication and r.byline_kind = 'company'
            and c.minimum_review_stage = 'lead'
            and public.promotion_required_stage(c.content_type, r.byline_kind, r.number_or_amount) = 'lead')
        )
    );
$$;

create function public.publish_promotion_lead_owned_draft(
  p_draft jsonb,
  p_content_id uuid default null,
  p_expected_updated_at timestamptz default null,
  p_scheduled_for timestamptz default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  c public.promotion_contents%rowtype;
  r public.promotion_content_revisions%rowtype;
  content_type public.promotion_content_type := (p_draft->>'p_content_type')::public.promotion_content_type;
  draft_slug text := p_draft->>'p_slug';
  saved jsonb;
  result jsonb;
begin
  if actor_id is null or not public.current_profile_is_active()
     or not public.current_user_is_promotion_lead()
     or not ('promotion_lead' = any(public.private_actual_role_codes()))
     or not public.private_actor_can('promotion.queue_publication') then
    raise exception using errcode = '42501', message = 'PROMOTION_LEAD_DIRECT_FORBIDDEN';
  end if;
  if content_type is null or content_type not in ('homepage_article', 'external_content')
     or p_draft->>'p_byline_kind' is distinct from 'company'
     or p_draft->>'p_number_or_amount' is distinct from 'no' then
    raise exception using errcode = '42501', message = 'PROMOTION_LEAD_DIRECT_REQUIRES_REVIEW';
  end if;
  if p_scheduled_for is not null and p_scheduled_for <= now() then
    raise exception using errcode = '22023', message = 'PROMOTION_SCHEDULE_MUST_BE_FUTURE';
  end if;
  if draft_slug is null or draft_slug = '' then
    raise exception using errcode = '22023', message = 'PROMOTION_LEAD_DIRECT_SLUG_REQUIRED';
  end if;

  if p_content_id is not null then
    select * into c from public.promotion_contents where id = p_content_id for update;
    if not found or c.owner_profile_id <> actor_id then
      raise exception using errcode = '42501', message = 'PROMOTION_LEAD_DIRECT_FORBIDDEN';
    end if;
    if c.updated_at is distinct from p_expected_updated_at then
      raise exception using errcode = '40001', message = 'PROMOTION_LEAD_DIRECT_DRAFT_CHANGED';
    end if;
    select * into r from public.promotion_content_revisions
      where id = c.current_revision_id and content_id = c.id for update;
    if not found or r.author_profile_id <> actor_id or r.locked_at is not null
       or r.revision_no <> 1 or c.lifecycle <> 'draft' or c.published_at is not null
       or c.minimum_review_stage <> 'lead'
       or public.promotion_required_stage(c.content_type, r.byline_kind, r.number_or_amount) <> 'lead'
       or exists (select 1 from public.promotion_review_requests q where q.revision_id = r.id) then
      raise exception using errcode = '42501', message = 'PROMOTION_LEAD_DIRECT_REQUIRES_REVIEW';
    end if;
  else
    -- Serialise retries of a new post without writing a second draft.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor_id::text || ':' || draft_slug, 0));
    select post.* into c from public.promotion_contents post
      join public.promotion_content_revisions revision on revision.id = post.current_revision_id
      where post.owner_profile_id = actor_id and revision.author_profile_id = actor_id
        and revision.slug = draft_slug and revision.lead_direct_publication
      order by post.created_at desc limit 1;
    if found then
      return jsonb_build_object('ok', true, 'content_id', c.id, 'revision_id', c.current_revision_id, 'lifecycle', c.lifecycle);
    end if;
  end if;

  saved := public.save_promotion_draft(
    p_content_id => p_content_id, p_content_type => content_type,
    p_slug => draft_slug, p_title => p_draft->>'p_title',
    p_summary => p_draft->>'p_summary', p_public_body => p_draft->>'p_public_body',
    p_external_url => p_draft->>'p_external_url', p_byline => r.byline, p_byline_kind => 'company',
    p_related_organization => r.related_organization,
    p_source_reference_url => p_draft->>'p_external_url', p_hero_image_url => p_draft->>'p_hero_image_url',
    p_public_media => coalesce(p_draft->'p_public_media', '[]'::jsonb),
    p_people_photo => (p_draft->>'p_people_photo')::public.promotion_disclosure_answer,
    p_number_or_amount => 'no', p_requested_publish_date => (p_draft->>'p_requested_publish_date')::date,
    p_change_reason => '운영팀장 본인 작성글 공개·예약'
  );
  c.id := (saved->>'content_id')::uuid;
  r.id := (saved->>'revision_id')::uuid;
  update public.promotion_content_revisions
    set lead_direct_publication = true, submitted_at = now(), locked_at = now() where id = r.id;
  update public.promotion_contents set lifecycle = 'approved' where id = c.id;
  result := public.queue_promotion_revision(c.id, p_scheduled_for);
  perform public.private_append_audit(
    actor_id,
    case when p_scheduled_for is null then 'promotion_lead_direct_published' else 'promotion_lead_direct_scheduled' end,
    'promotion_content', c.id::text, 'success', '운영팀장 본인 작성글 공개·예약',
    jsonb_build_object('revision_id', r.id, 'scheduled_for', p_scheduled_for)
  );
  return result;
end;
$$;

revoke all on function public.publish_promotion_lead_owned_draft(jsonb, uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.publish_promotion_lead_owned_draft(jsonb, uuid, timestamptz, timestamptz)
  to authenticated;

commit;
