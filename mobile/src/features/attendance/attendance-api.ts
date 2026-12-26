import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import type { AttendancePosition } from './attendance-location';

export type AttendanceEventType = 'clock_in' | 'clock_out';
export type AttendanceEventStatus =
  | 'recorded'
  | 'exception_pending'
  | 'exception_approved'
  | 'exception_rejected'
  | 'corrected'
  | 'correction_invalidated';

export type AttendanceEvent = {
  id?: string;
  status: AttendanceEventStatus;
  event_at: string | null;
  requested_at: string | null;
};

export type AttendanceToday = {
  work_date: string;
  employee_uuid?: string;
  attendance_required?: boolean;
  remote_work?: boolean;
  field_work?: { site: string; clock_in: boolean; clock_out: boolean; clock_out_opens_at: string };
  is_workday?: boolean;
  holiday_work_assigned?: boolean;
  public_holiday_name?: string | null;
  company_day_off?: boolean;
  day_reason?: string | null;
  server_time?: string;
  work_schedule?: { configured: boolean; is_workday?: boolean; starts_at?: string; ends_at?: string; leave_portion?: string | null; working_minutes?: number };
  clock_in_available?: boolean;
  clock_in_available_at?: string;
  clock_in: AttendanceEvent | null;
  clock_out: AttendanceEvent | null;
};

// Read-only company calendar response, independent of the logged-in employee's
// attendance_required flag. The server chooses the current date in Asia/Seoul.
export type AttendanceWorkdayStatus = {
  work_date: string;
  is_workday: boolean;
  reason: string | null;
  source?: string;
};

export type AttendanceResult = {
  ok?: boolean;
  code?: string;
  status?: string;
  event_at?: string;
  server_time?: string;
  can_request_exception?: boolean;
  qa_mode?: boolean;
  writes_attendance?: boolean;
  accuracy_m?: number;
  distance_m?: number;
  work_date?: string;
};

export async function loadMyAttendanceToday(client: PlatformSupabaseClient): Promise<AttendanceToday> {
  const { data, error } = await client.rpc('get_my_attendance_today');
  if (error) throw error;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('출퇴근 정보를 불러오지 못했습니다.');
  }
  return data as AttendanceToday;
}

export async function loadAttendanceWorkdayStatus(
  client: PlatformSupabaseClient,
): Promise<AttendanceWorkdayStatus> {
  const { data, error } = await client.rpc('get_attendance_workday_status');
  if (error) throw error;
  if (
    !data
    || typeof data !== 'object'
    || Array.isArray(data)
    || typeof data.work_date !== 'string'
    || typeof data.is_workday !== 'boolean'
    || (data.reason != null && typeof data.reason !== 'string')
  ) {
    throw new Error('서버 근무일 달력을 확인하지 못했습니다.');
  }
  return data as AttendanceWorkdayStatus;
}

export async function recordAttendanceEvent(
  client: PlatformSupabaseClient,
  eventType: AttendanceEventType,
  position: AttendancePosition | null,
): Promise<AttendanceResult> {
  const { data, error } = await client.rpc('record_attendance_event', {
    p_event_type: eventType,
    p_latitude: position?.latitude ?? null,
    p_longitude: position?.longitude ?? null,
    p_accuracy_m: position?.accuracy ?? null,
  });
  if (error) throw error;
  return (data || {}) as AttendanceResult;
}


export async function validateAttendanceQa(
  client: PlatformSupabaseClient,
  eventType: AttendanceEventType,
  position: AttendancePosition,
  hasQaClockIn: boolean,
): Promise<AttendanceResult> {
  const { data, error } = await client.rpc('qa_validate_attendance_event', {
    p_event_type: eventType,
    p_latitude: position.latitude,
    p_longitude: position.longitude,
    p_accuracy_m: position.accuracy,
    p_has_qa_clock_in: hasQaClockIn,
  });
  if (error) throw error;
  return (data || {}) as AttendanceResult;
}

export async function requestAttendanceException(
  client: PlatformSupabaseClient,
  eventType: AttendanceEventType,
  failureCode: 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'LOCATION_UNCERTAIN',
  position: AttendancePosition | null,
): Promise<AttendanceResult> {
  const { data, error } = await client.rpc('request_attendance_exception', {
    p_event_type: eventType,
    p_failure_code: failureCode,
    p_latitude: position?.latitude ?? null,
    p_longitude: position?.longitude ?? null,
    p_accuracy_m: position?.accuracy ?? null,
  });
  if (error) throw error;
  return (data || {}) as AttendanceResult;
}
