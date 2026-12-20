begin;

-- Read the same effective clock-in as the staff app, including a valid manual backfill.
create function private.attendance_has_completed_clock_in(p_profile_id uuid, p_work_date date)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(
    (clock_in ->> 'status') in ('recorded', 'exception_approved', 'corrected')
      and (clock_in ->> 'event_at')::timestamptz <= now(),
    false
  )
  from (select public.private_attendance_effective_event(
    public.private_attendance_employee_uuid_for_profile(p_profile_id), p_work_date, 'clock_in'
  ) as clock_in) as effective;
$$;
revoke all on function private.attendance_has_completed_clock_in(uuid,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.private_validate_attendance_attempt(p_event_type text, p_latitude double precision, p_longitude double precision, p_accuracy_m double precision, p_virtual_clock_in boolean DEFAULT false, p_allow_non_workday boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  remote_allowed boolean := public.private_remote_attendance_enabled(auth.uid());
  actor_id uuid := auth.uid();
  work_day date := (now() at time zone 'Asia/Seoul')::date;
  office public.attendance_locations%rowtype;
  distance_value double precision;
  is_workday boolean;
begin
  if actor_id is null or not public.current_profile_is_active() then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;

  if p_event_type not in ('clock_in', 'clock_out') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_EVENT_TYPE');
  end if;

  if not remote_allowed and (p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180
     or p_accuracy_m is null or p_accuracy_m < 0 or p_accuracy_m > 5000) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_LOCATION');
  end if;

  is_workday := public.private_attendance_is_workday(work_day);
  if not is_workday and not coalesce(p_allow_non_workday, false) then
    return jsonb_build_object(
      'ok', false,
      'code', 'NON_WORKDAY',
      'work_date', work_day,
      'is_workday', false
    );
  end if;

  if not remote_allowed then
  office := public.private_attendance_location_for_attempt(actor_id, p_latitude, p_longitude);

  if office.id is null then
    return jsonb_build_object('ok', false, 'code', 'ATTENDANCE_LOCATION_UNAVAILABLE');
  end if;

  distance_value := public.private_attendance_distance_m(
    p_latitude,
    p_longitude,
    office.latitude,
    office.longitude
  );

  if p_accuracy_m > 80 then
    return jsonb_build_object(
      'ok', false,
      'code', 'LOCATION_UNCERTAIN',
      'can_request_exception', true,
      'work_date', work_day,
      'is_workday', is_workday,
      'accuracy_m', p_accuracy_m,
      'distance_m', distance_value
    );
  end if;

  if distance_value > office.radius_m then
    return jsonb_build_object(
      'ok', false,
      'code', 'OUTSIDE_GEOFENCE',
      'can_request_exception', false,
      'work_date', work_day,
      'is_workday', is_workday,
      'accuracy_m', p_accuracy_m,
      'distance_m', distance_value
    );
  end if;

  else
    p_latitude:=null; p_longitude:=null; p_accuracy_m:=null;
  end if;

  if p_event_type = 'clock_out'
     and not p_virtual_clock_in
     and not private.attendance_has_completed_clock_in(actor_id, work_day) then
    return jsonb_build_object(
      'ok', false,
      'code', 'CLOCK_IN_REQUIRED',
      'work_date', work_day,
      'is_workday', is_workday,
      'accuracy_m', p_accuracy_m,
      'distance_m', distance_value
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'code', 'ATTENDANCE_VALIDATED',
    'work_date', work_day,
    'event_type', p_event_type,
    'is_workday', is_workday,
    'server_time', now(),
    'accuracy_m', p_accuracy_m,
    'distance_m', distance_value,
    'location_code', office.code
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.private_record_attendance_event_pre149(p_event_type text, p_latitude double precision, p_longitude double precision, p_accuracy_m double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  remote_allowed boolean := public.private_remote_attendance_enabled(auth.uid());
  actor_id uuid := (select auth.uid());
  work_day date := (now() at time zone 'Asia/Seoul')::date;
  office public.attendance_locations%rowtype;
  existing public.attendance_events%rowtype;
  distance_value double precision;
  created public.attendance_events%rowtype;
  reuse_rejected boolean := false;
begin
  if actor_id is null or not public.current_profile_is_active() then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;
  if not public.private_attendance_is_workday(work_day) then
    return jsonb_build_object('ok', false, 'code', 'NON_WORKDAY');
  end if;
  if p_event_type not in ('clock_in', 'clock_out') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_EVENT_TYPE');
  end if;
  if not remote_allowed and (p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180
     or p_accuracy_m is null or p_accuracy_m < 0 or p_accuracy_m > 5000) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_LOCATION');
  end if;

  select * into existing
  from public.attendance_events e
  where e.profile_id = actor_id and e.work_date = work_day and e.event_type = p_event_type;
  if found then
    if existing.status <> 'exception_rejected' then
      return public.private_attendance_existing_result(existing);
    end if;
    reuse_rejected := true;
  end if;

  if p_event_type = 'clock_out' and not private.attendance_has_completed_clock_in(actor_id, work_day) then
    return jsonb_build_object('ok', false, 'code', 'CLOCK_IN_REQUIRED');
  end if;

  if not remote_allowed then
  office := public.private_attendance_location_for_attempt(actor_id, p_latitude, p_longitude);
  if office.id is null then
    return jsonb_build_object('ok', false, 'code', 'ATTENDANCE_LOCATION_UNAVAILABLE');
  end if;

  distance_value := public.private_attendance_distance_m(
    p_latitude, p_longitude, office.latitude, office.longitude
  );
  if p_accuracy_m > 80 then
    return jsonb_build_object('ok', false, 'code', 'LOCATION_UNCERTAIN', 'can_request_exception', true);
  end if;
  if distance_value > office.radius_m then
    return jsonb_build_object('ok', false, 'code', 'OUTSIDE_GEOFENCE', 'can_request_exception', false);
  end if;

  else
    p_latitude:=null; p_longitude:=null; p_accuracy_m:=null;
  end if;

  if reuse_rejected then
    update public.attendance_events
    set status = 'recorded', remote_work = remote_allowed,
        event_at = now(),
        requested_at = now(),
        latitude = p_latitude,
        longitude = p_longitude,
        accuracy_m = p_accuracy_m,
        distance_m = distance_value,
        location_id = office.id,
        failure_code = null,
        reviewed_by = null,
        reviewed_at = null,
        updated_at = now()
    where id = existing.id
    returning * into created;
  else
    insert into public.attendance_events (
      profile_id, work_date, event_type, status, event_at, requested_at,
      latitude, longitude, accuracy_m, distance_m, location_id, remote_work
    ) values (
      actor_id, work_day, p_event_type, 'recorded', now(), now(),
      p_latitude, p_longitude, p_accuracy_m, distance_value, office.id, remote_allowed
    ) returning * into created;
  end if;

  perform public.private_append_audit(
    actor_id, 'attendance_recorded', 'attendance_event', created.id::text, 'success',
    case p_event_type when 'clock_in' then 'GPS 출근 기록' else 'GPS 퇴근 기록' end,
    jsonb_build_object('event_type', p_event_type, 'work_date', work_day, 'after_rejected_exception', reuse_rejected, 'remote_work', remote_allowed)
  );

  return jsonb_build_object(
    'ok', true,
    'code', 'ATTENDANCE_RECORDED',
    'event_type', p_event_type,
    'status', created.status,
    'event_at', created.event_at
  );
exception
  when unique_violation then
    select * into existing
    from public.attendance_events e
    where e.profile_id = actor_id and e.work_date = work_day and e.event_type = p_event_type;
    return public.private_attendance_existing_result(existing);
end;
$function$;

CREATE OR REPLACE FUNCTION public.private_request_attendance_exception_pre149(p_event_type text, p_failure_code text, p_latitude double precision DEFAULT NULL::double precision, p_longitude double precision DEFAULT NULL::double precision, p_accuracy_m double precision DEFAULT NULL::double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor_id uuid := (select auth.uid());
  work_day date := (now() at time zone 'Asia/Seoul')::date;
  office public.attendance_locations%rowtype;
  existing public.attendance_events%rowtype;
  distance_value double precision;
  created public.attendance_events%rowtype;
  normalized_failure text := upper(coalesce(nullif(trim(p_failure_code), ''), 'POSITION_UNAVAILABLE'));
begin
  if actor_id is null or not public.current_profile_is_active() then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;
  if not public.private_attendance_is_workday(work_day) then
    return jsonb_build_object('ok', false, 'code', 'NON_WORKDAY');
  end if;
  if p_event_type not in ('clock_in', 'clock_out') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_EVENT_TYPE');
  end if;
  if normalized_failure = 'PERMISSION_DENIED' then
    return jsonb_build_object('ok', false, 'code', 'LOCATION_PERMISSION_REQUIRED');
  end if;
  if normalized_failure not in ('POSITION_UNAVAILABLE', 'TIMEOUT', 'LOCATION_UNCERTAIN') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_FAILURE_CODE');
  end if;

  if p_event_type = 'clock_out' then
    perform pg_advisory_xact_lock(hashtextextended('attendance-confirm:'||work_day::text,0));
  end if;

  select * into existing
  from public.attendance_events e
  where e.profile_id = actor_id and e.work_date = work_day and e.event_type = p_event_type;
  if found then return public.private_attendance_existing_result(existing); end if;

  if p_event_type = 'clock_out' and not private.attendance_has_completed_clock_in(actor_id, work_day) then
    return jsonb_build_object('ok', false, 'code', 'CLOCK_IN_REQUIRED');
  end if;

  office := public.private_attendance_location_for_attempt(actor_id, p_latitude, p_longitude);

  if p_latitude is not null and p_longitude is not null and office.id is not null then
    if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
      return jsonb_build_object('ok', false, 'code', 'INVALID_LOCATION');
    end if;
    distance_value := public.private_attendance_distance_m(
      p_latitude, p_longitude, office.latitude, office.longitude
    );
    if coalesce(p_accuracy_m, 0) <= 80 and distance_value > office.radius_m then
      return jsonb_build_object('ok', false, 'code', 'OUTSIDE_GEOFENCE_NO_EXCEPTION');
    end if;
  end if;

  insert into public.attendance_events (
    profile_id, work_date, event_type, status, requested_at,
    latitude, longitude, accuracy_m, distance_m, location_id, failure_code
  ) values (
    actor_id, work_day, p_event_type, 'exception_pending', now(),
    p_latitude, p_longitude, p_accuracy_m, distance_value, office.id, normalized_failure
  ) returning * into created;

  perform public.private_append_audit(
    actor_id, 'attendance_exception_requested', 'attendance_event', created.id::text, 'success',
    '출퇴근 GPS 예외 확인 요청',
    jsonb_build_object('event_type', p_event_type, 'work_date', work_day, 'failure_code', normalized_failure)
  );

  return jsonb_build_object(
    'ok', true,
    'code', 'EXCEPTION_REQUESTED',
    'status', 'exception_pending',
    'requested_at', created.requested_at
  );
exception
  when unique_violation then
    select * into existing
    from public.attendance_events e
    where e.profile_id = actor_id and e.work_date = work_day and e.event_type = p_event_type;
    return public.private_attendance_existing_result(existing);
end;
$function$;

create or replace function public.create_attendance_correction(
  p_employee_uuid uuid,
  p_work_date date,
  p_event_type text,
  p_action text,
  p_corrected_event_at timestamptz default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.private_actor_can('attendance.correct') then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;
  -- Share the day lock with the employee writer to serialize a punch and an invalidation.
  perform pg_advisory_xact_lock(hashtextextended('attendance-confirm:'||p_work_date::text,0));
  if p_work_date is not null and exists (
    select 1 from public.employees e where e.id = p_employee_uuid
  ) and coalesce(public.private_attendance_effective_status(
    p_employee_uuid, p_work_date
  ) ->> 'status', 'work') in ('paid_leave', 'unpaid_absence', 'paid_holiday') then
    return jsonb_build_object('ok', false, 'code', 'DAY_STATUS_NOT_WORK');
  end if;
  return public.private_create_attendance_correction_pre148(
    p_employee_uuid, p_work_date, p_event_type, p_action,
    p_corrected_event_at, p_reason
  );
end;
$$;

commit;
