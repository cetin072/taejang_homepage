-- Add display-only metadata to the existing authorized roster.
-- Return no remote address, coordinates or private work-term fields.
begin;

create or replace function public.get_attendance_admin_today(p_work_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target_day date := coalesce(p_work_date,(now() at time zone 'Asia/Seoul')::date);
  prior_revision_id uuid;
begin
  if not public.private_actor_can('attendance.admin_view') then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;

  select rev.id into prior_revision_id
  from public.attendance_confirmation_revisions rev
  where rev.work_date=target_day
  order by rev.revision_no desc,rev.confirmed_at desc,rev.id desc
  limit 1;

  return jsonb_build_object(
    'work_date',target_day,
    'rows',coalesce((
      select jsonb_agg(jsonb_build_object(
        'employee_uuid',e.id,
        'employee_id',e.employee_id,
        'profile_id',p.id,
        'display_name',person.full_name,
        'position_order',position.sort_order,
        'roster_group',case
          when remote.remote_enabled or remote_location.active then 'remote'
          when assignment.roster_group is not null then assignment.roster_group
          -- A short morning shift ending at 13:00 is still a morning shift.
          when terms.starts_at < time '12:00' and terms.ends_at > time '13:00'
            and terms.ends_at - terms.starts_at >= interval '7 hours' then 'full_day'
          when terms.starts_at < time '12:00' then 'morning'
          when terms.starts_at >= time '12:00' then 'afternoon'
          else 'unassigned'
        end,
        'account_linked',apl.profile_id is not null,
        'account_active',coalesce(p.account_status='active',false),
        'attendance_status',public.private_attendance_effective_status(e.id,target_day),
        'clock_in',public.private_attendance_effective_event(e.id,target_day,'clock_in'),
        'clock_out',public.private_attendance_effective_event(e.id,target_day,'clock_out')
      ) order by person.full_name,e.employee_id)
      from public.employees e
      join public.people person on person.id=e.person_id
      left join public.account_person_links apl
        on apl.person_id=e.person_id and apl.revoked_at is null
      left join public.profiles p on p.id=apl.profile_id
      left join public.positions position on position.id=e.position_id
      left join public.employee_remote_work_locations remote on remote.employee_uuid=e.id
      left join public.attendance_locations remote_location on remote_location.id=remote.location_id
      left join lateral public.private_work_terms(e.id,target_day) terms on true
      left join lateral (
        select kind.roster_group
        from public.work_group_employee_memberships member
        join public.work_groups g on g.id=member.work_group_id and g.active
        join (values
          ('자택','remote',0),('자택근무','remote',0),('재택','remote',0),('재택근무','remote',0),
          ('종일','full_day',1),('종일반','full_day',1),('종일근무','full_day',1),
          ('오전반','morning',2),('오후반','afternoon',2)
        ) kind(name,roster_group,priority) on replace(g.name,' ','')=kind.name
        where member.employee_uuid=e.id and member.member_type='worker' and member.start_date<=target_day
          and (member.end_date is null or member.end_date>=target_day)
        order by kind.priority,member.start_date desc,g.sort_order,g.id
        limit 1
      ) assignment on true
      where (
        prior_revision_id is not null
        and exists (
          select 1
          from public.attendance_confirmed_records record
          where record.confirmation_revision_id=prior_revision_id
            and record.employee_uuid=e.id
        )
      ) or (
        prior_revision_id is null
        and public.private_employee_is_attendance_subject_on(e.id,target_day)
      )
    ),'[]'::jsonb)
  );
end;
$$;

commit;
