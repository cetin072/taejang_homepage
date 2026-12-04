begin;

create or replace function public.get_operations_public_promotion_edit(p_content_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not public.private_can_operations_edit_public_promotion(p_content_id) then
  raise exception using errcode='42501',message='PROMOTION_OPERATIONS_PUBLIC_EDIT_FORBIDDEN';
 end if;
 select jsonb_build_object(
  'content_id',c.id,'revision_id',r.id,'title',r.title,'summary',r.summary,
  'public_body',r.public_body,'public_media',r.public_media,'hero_image_url',r.hero_image_url
 ) into result
 from public.promotion_contents c
 join public.promotion_content_revisions r on r.id=c.current_revision_id and r.content_id=c.id
 where c.id=p_content_id;
 return result;
end; $$;

commit;
