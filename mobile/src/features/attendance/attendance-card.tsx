import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Animated, AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  loadMyAttendanceToday,
  loadAttendanceWorkdayStatus,
  recordAttendanceEvent,
  requestAttendanceException,
  validateAttendanceQa,
  type AttendanceEvent,
  type AttendanceEventType,
  type AttendanceResult,
  type AttendanceToday,
} from './attendance-api';
import {
  AttendanceLocationError,
  getAttendanceLocationBlocker,
  getBestAttendancePosition,
  type AttendancePosition,
} from './attendance-location';
import { usePlatform } from '@/src/providers/platform-provider';
import { buildQaPreviewDay, type QaDayScenario } from '@/src/features/qa/qa-preview-state';

import { syncAttendanceDiagnostics } from './attendance-diagnostics';
import { useAttendanceFeedback } from './attendance-feedback';

type ExceptionFailureCode = 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'LOCATION_UNCERTAIN';
export type AttendanceCardMode = 'record' | 'qa' | 'preview';

function formatTime(value: string | null | undefined) {
  if (!value) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Seoul',
  }).format(new Date(value));
}

function completed(event: AttendanceEvent | null) {
  return Boolean(event && ['recorded', 'exception_approved', 'corrected'].includes(event.status));
}

function needsAttendanceLocation(day: AttendanceToday, eventType: AttendanceEventType) {
  return day.remote_work !== true && day.field_work?.[eventType] !== true;
}

function attendanceLine(event: AttendanceEvent | null) {
  if (!event) return { time: '아직 기록 없음', status: '' };

  const requestedAt = formatTime(event.requested_at);
  const effectiveTime = formatTime(event.event_at);

  switch (event.status) {
    case 'recorded':
      return { time: effectiveTime || '기록 확인 중', status: '기록됨' };
    case 'exception_pending':
      return { time: requestedAt || '요청 시각 확인 중', status: '관리자 확인 중' };
    case 'exception_approved':
      return { time: effectiveTime || requestedAt || '승인 시각 확인 중', status: '예외 승인' };
    case 'exception_rejected':
      return { time: requestedAt || '요청 시각 확인 중', status: '예외 반려됨' };
    case 'corrected':
      return { time: effectiveTime || '보정 시각 확인 중', status: '관리자 보정' };
    case 'correction_invalidated':
      return { time: '기록 없음', status: '관리자 보정으로 무효' };
  }
}

export function AttendanceCard({
  minHeight = 164,
  mode = 'record',
  previewScenario = 'today',
}: {
  minHeight?: number;
  mode?: AttendanceCardMode;
  previewScenario?: QaDayScenario;
}) {
  const { client, session } = usePlatform();
  const [today, setToday] = useState<AttendanceToday | null>(null);
  const [qaClockInAt, setQaClockInAt] = useState<string | null>(null);
  const [qaClockOutAt, setQaClockOutAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [locationSettings, setLocationSettings] = useState<AttendanceLocationError['settings']>();
  const [clockInLocationBlocker, setClockInLocationBlocker] = useState<AttendanceLocationError | null>();
  const [exceptionTarget, setExceptionTarget] = useState<{
    eventType: AttendanceEventType;
    failureCode: ExceptionFailureCode;
    position: AttendancePosition | null;
  } | null>(null);
  const attempts = useRef<Record<AttendanceEventType, number>>({ clock_in: 0, clock_out: 0 });
  const readSequence = useRef(0);
  const lastWorkDate = useRef<string | null>(null);
  const hasConfirmationMessage = useRef(false);
  const operation = useRef(false);
  const confirmationOpen = useRef(false);
  const feedback = useAttendanceFeedback();
  const previewMode = mode === 'preview';

  const diagnostics = useCallback((action?: AttendanceEventType | 'lookup', reason?: string) => {
    if (mode === 'record' && client && session?.user?.id) {
      void syncAttendanceDiagnostics(client, session.user.id, action, reason);
    }
  }, [mode, client, session]);

  const markReadFailed = useCallback(() => {
    // A stale day must not offer a write, a location fix or a previous exception request.
    setToday(null);
    setClockInLocationBlocker(undefined);
    setLocationSettings(undefined);
    setExceptionTarget(null);
    hasConfirmationMessage.current = true;
    setMessage('출퇴근 정보를 불러오지 못했습니다. 연결 상태를 확인해 주세요.');
    setMessageError(true);
  }, []);

  const refresh = useCallback(async () => {
    const requestId = ++readSequence.current;
    if (!client || !session) return null;
    setLoading(true);
    try {
      let next: AttendanceToday;
      if (mode === 'preview') {
        if (previewScenario === 'today') {
          // Both RPCs are read-only. Server owns the KST date, holiday policy,
          // and 06:00 opening rule even when the operator has no attendance duty.
          const [calendar, actualToday] = await Promise.all([
            loadAttendanceWorkdayStatus(client),
            loadMyAttendanceToday(client),
          ]);
          if (
            calendar.work_date !== actualToday.work_date
            || typeof actualToday.clock_in_available !== 'boolean'
          ) {
            throw new Error('서버 근무일 기준을 확인하지 못했습니다.');
          }
          next = {
            ...buildQaPreviewDay('today', calendar),
            clock_in_available: actualToday.clock_in_available,
            clock_in_available_at: actualToday.clock_in_available_at,
            server_time: actualToday.server_time,
          };
        } else {
          next = buildQaPreviewDay(previewScenario);
        }
      } else {
        next = await loadMyAttendanceToday(client);
      }
      const checkLocation = mode === 'record' && next.attendance_required !== false && next.is_workday !== false
        && next.clock_in_available !== false && (!next.clock_in || next.clock_in.status === 'exception_rejected')
        && needsAttendanceLocation(next, 'clock_in');
      if (requestId !== readSequence.current) return null;
      const blocker = checkLocation ? await getAttendanceLocationBlocker() : null;
      if (requestId !== readSequence.current) return null;
      diagnostics();
      if (lastWorkDate.current && lastWorkDate.current !== next.work_date) {
        attempts.current = { clock_in: 0, clock_out: 0 };
        setExceptionTarget(null);
        setLocationSettings(undefined);
        setMessage('');
      }
      lastWorkDate.current = next.work_date;
      setClockInLocationBlocker(blocker);
      if (hasConfirmationMessage.current) {
        hasConfirmationMessage.current = false;
        setMessage('');
      }
      if (blocker) {
        attempts.current.clock_in = 0;
        setExceptionTarget(current => current?.eventType === 'clock_in' ? null : current);
        setMessage('');
      }
      if (mode === 'preview') {
        // Simulated attendance must survive background → foreground on the
        // same simulated workday, just as a real employee's saved clock does.
        // A new workday or changed holiday policy always resets it.
        setToday(current => (
          current && current.work_date === next.work_date
            && current.is_workday === true && next.is_workday === true
            ? { ...next, clock_in: current.clock_in, clock_out: current.clock_out }
            : next
        ));
      } else {
        setToday(next);
      }
      return next;
    } catch {
      if (requestId !== readSequence.current) return null;
      if (mode === 'record') {
        markReadFailed();
        return null;
      }
      if (mode === 'preview') setToday(null);
      setMessage(mode === 'preview'
        ? '서버 근무일 상태를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.'
        : '출퇴근 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      setMessageError(true);
      return null;
    } finally {
      if (requestId === readSequence.current) setLoading(false);
    }
  }, [client, session, mode, previewScenario, markReadFailed, diagnostics]);

  useEffect(() => {
    // A new QA scenario never inherits the previous scenario's simulated clock.
    feedback.cancel();
    setQaClockInAt(null);
    setQaClockOutAt(null);
    setExceptionTarget(null);
    setLocationSettings(undefined);
    attempts.current = { clock_in: 0, clock_out: 0 };
    if (mode === 'preview') {
      setToday(null);
      setMessage('');
      setMessageError(false);
    }
  }, [mode, previewScenario]);

  useEffect(() => {
    if (!client || !session) return;
    void refresh();
  }, [client, session, refresh]);

  useEffect(() => {
    let blurredWhileActive = false;
    const subscription = AppState.addEventListener('change', nextState => {
      blurredWhileActive = false;
      if (nextState === 'active') void refresh();
    });
    // Android's notification shade can change location without leaving the active state.
    const blur = mode === 'record' && Platform.OS === 'android'
      ? AppState.addEventListener('blur', () => { blurredWhileActive = AppState.currentState === 'active'; })
      : null;
    const focus = blur && AppState.addEventListener('focus', () => {
      if (!blurredWhileActive) return;
      blurredWhileActive = false;
      void refresh();
    });
    return () => {
      subscription.remove();
      blur?.remove();
      focus?.remove();
    };
  }, [mode, refresh]);

  useEffect(() => {
    if (mode === 'qa' || (mode === 'preview' && previewScenario !== 'today') || !today?.server_time) return;
    // The server's Korean work date and clock stay independent of device timezone and clock skew.
    const midnight = Date.parse(today.work_date + 'T00:00:00+09:00') + 86_400_000;
    const waitMs = midnight - Date.parse(today.server_time);
    if (!Number.isFinite(waitMs) || waitMs <= 0 || waitMs > 86_400_000) return;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') void refresh();
    }, waitMs + 250);
    return () => clearTimeout(timer);
  }, [mode, previewScenario, today?.work_date, today?.server_time, refresh]);

  useEffect(() => {
    if (
      mode === 'preview' && previewScenario !== 'today'
      || !today
      || today.is_workday === false
      || today.clock_in_available !== false
      || !today.server_time
      || !today.clock_in_available_at
    ) return;

    const serverNow = new Date(today.server_time).getTime();
    const availableAt = new Date(today.clock_in_available_at).getTime();
    const waitMs = availableAt - serverNow;
    if (!Number.isFinite(waitMs) || waitMs <= 0) return;

    const timer = setTimeout(() => void refresh(), waitMs + 250);
    return () => clearTimeout(timer);
  }, [
    refresh,
    mode,
    previewScenario,
    today?.clock_in_available,
    today?.clock_in_available_at,
    today?.is_workday,
    today?.server_time,
  ]);

  function show(text: string, error = false, untilRefresh = false) {
    hasConfirmationMessage.current = untilRefresh;
    setMessage(text);
    setMessageError(error);
  }

  function allowException(
    eventType: AttendanceEventType,
    failureCode: ExceptionFailureCode,
    position: AttendancePosition | null,
  ) {
    if (mode !== 'record' || attempts.current[eventType] < 2) return;
    setExceptionTarget({ eventType, failureCode, position });
  }

  async function record(eventType: AttendanceEventType) {
    if (operation.current || feedback.locked.current) return;
    if (previewMode) {
      // No network, GPS or mutation can be reached by the in-memory employee
      // scenario. The same real employee card renders the simulated result.
      if (!today || today.attendance_required !== true || today.is_workday !== true || busy) return;
      if (eventType === 'clock_in' && (today.clock_in_available === false || today.clock_in)) return;
      if (eventType === 'clock_out' && (!completed(today.clock_in) || today.clock_out)) return;
      operation.current = true;
      const timestamp = new Date().toISOString();
      setToday(current => current ? {
        ...current,
        [eventType]: { status: 'recorded', event_at: timestamp, requested_at: timestamp },
      } : current);
      show(eventType === 'clock_in'
        ? '출근 화면 체험 완료 · 실제 근태는 저장되지 않았습니다.'
        : '퇴근 화면 체험 완료 · 실제 근태는 저장되지 않았습니다.');
      feedback.success(eventType, { title, subtitle });
      operation.current = false;
      return;
    }
    if (!client || busy) return;
    operation.current = true;
    setBusy('기록 확인 중');
    show('');
    setExceptionTarget(null);
    setLocationSettings(undefined);
    attempts.current[eventType] += 1;
    let position: AttendancePosition | null = null;

    try {
      const latest = await loadMyAttendanceToday(client).catch(() => null);
      if (!latest) {
        diagnostics(eventType, 'READ_FAILED');
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        if (mode === 'record') markReadFailed();
        else show('검수 서버와 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.', true);
        return;
      }
      setToday(latest);

      const qaAttempt = mode === 'qa' && latest.attendance_required === false;

      if (mode === 'qa' && !qaAttempt) {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('QA 앱에서는 실제 근태를 기록하지 않습니다. 출퇴근 검수 권한 계정으로 확인해주세요.', true);
        return;
      }

      if (!qaAttempt && latest.attendance_required === false) {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('근태 기록 제외 대상입니다.', true);
        return;
      }

      if (!qaAttempt && latest.is_workday === false) {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('오늘은 출근일이 아닙니다.', true);
        return;
      }

      const label = eventType === 'clock_in' ? '출근' : '퇴근';
      if (!qaAttempt && completed(latest[eventType])) {
        attempts.current[eventType] = 0;
        show(`이미 ${label} 기록이 있습니다. 기록 시간을 확인해 주세요.`, false, true);
        return;
      }

      if (!qaAttempt && eventType === 'clock_in' && latest.clock_in_available === false) {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show(latest.field_work?.clock_in ? formatTime(latest.clock_in_available_at) + '부터 현장 출근할 수 있습니다.' : '오전 6시부터 출근할 수 있습니다.', true);
        return;
      }

      position = !qaAttempt && !needsAttendanceLocation(latest, eventType) ? null : await getBestAttendancePosition({
        requestPermission: mode !== 'record' || eventType !== 'clock_in',
        onStage: stage => {
          setBusy(stage === 'improving' ? '위치 정확도 확인 중' : '위치 확인 중');
        },
      });

      setBusy(qaAttempt ? '검수 서버 확인 중' : '기록 확인 중');

      // A lost response can follow a committed write. Read once, never replay the write.
      const result: AttendanceResult = qaAttempt
        ? await validateAttendanceQa(client, eventType, position!, Boolean(qaClockInAt))
        : await recordAttendanceEvent(client, eventType, position).catch(() => ({}));

      const existing = ['ALREADY_RECORDED', 'EXCEPTION_APPROVED'].includes(result.code || '');
      const missingResponse = result.ok == null && !result.code;
      if (result.ok || (!qaAttempt && (existing || missingResponse))) {
        attempts.current[eventType] = 0;

        if (qaAttempt) {
          if (result.writes_attendance !== false) {
            throw new Error('QA_WRITE_GUARD_FAILED');
          }
          const checkedAt = result.server_time || new Date().toISOString();
          if (eventType === 'clock_in') setQaClockInAt(checkedAt);
          else setQaClockOutAt(checkedAt);
          show(
            eventType === 'clock_in'
              ? '검수 출근 정상 · GPS와 서버 경로가 정상이며 실제 근태에는 반영되지 않았습니다.'
              : '검수 퇴근 정상 · 출근·퇴근 검수 흐름이 정상이며 실제 근태에는 반영되지 않았습니다.',
          );
          feedback.success(eventType, { title, subtitle });
          return;
        }

        const confirmed = await refresh();
        if (!latest.work_date || confirmed?.work_date !== latest.work_date
          || (result.work_date && result.work_date !== latest.work_date)
          || (latest.employee_uuid && latest.employee_uuid !== confirmed.employee_uuid)
          || !completed(confirmed[eventType])) {
          diagnostics(eventType, 'UNCONFIRMED');
          if (confirmed && !confirmed[eventType]) markReadFailed();
          const hint = confirmed?.[eventType] ? '현재 기록 상태를 확인해 주세요.' : '‘기록 다시 확인’을 눌러 주세요.';
          show(`${label} 기록을 확인하지 못했습니다. ${hint}`, true, true);
          return;
        }
        show(`✓ ${label} 기록을 확인했습니다.`, false, true);
        if (result.ok && !existing) feedback.success(eventType, { title, subtitle });
        return;
      }

      diagnostics(eventType, result.code);
      if (result.code === 'FIELD_WORK_OUTSIDE_WINDOW') {
        show('현장 기록 가능 시간이 아닙니다. 담당자에게 확인해주세요.', true);
      } else if (result.code === 'INVALID_LOCATION') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('위치 정보를 확인할 수 없습니다. 위치 설정을 확인한 뒤 다시 시도해 주세요.', true);
      } else if (result.code === 'LOCATION_UNCERTAIN') {
        show(
          attempts.current[eventType] < 2
            ? '위치가 정확하지 않습니다. 창가나 건물 입구에서 다시 눌러주세요.'
            : '위치를 두 번 확인했지만 정확하지 않습니다. 필요하면 관리자에게 확인을 요청하세요.',
          true,
        );
        allowException(eventType, 'LOCATION_UNCERTAIN', position);
      } else if (result.code === 'OUTSIDE_GEOFENCE') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('등록된 근무지에서만 출퇴근할 수 있습니다.', true);
      } else if (result.code === 'CLOCK_IN_REQUIRED') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show(qaAttempt ? '먼저 검수 출근을 완료해주세요.' : '먼저 출근 처리가 완료되어야 합니다.', true);
      } else if (result.code === 'CLOCK_IN_TOO_EARLY') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('오전 6시부터 출근할 수 있습니다.', true);
        await refresh();
      } else if (result.code === 'NON_WORKDAY') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('오늘은 휴일입니다. 휴일근무가 지정된 직원만 출퇴근할 수 있습니다.', true);
      } else if (result.code === 'ATTENDANCE_NOT_REQUIRED' || result.code === 'FORBIDDEN') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show(
          qaAttempt
            ? '현재 계정에는 출퇴근 검수 권한이 없습니다.'
            : '현재 계정으로는 출퇴근을 등록할 수 없습니다.',
          true,
        );
      } else if (result.code === 'ATTENDANCE_LOCATION_UNAVAILABLE') {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show('회사 출근 위치 설정을 확인하지 못했습니다.', true);
      } else {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        show(
          qaAttempt
            ? '출퇴근 검수 경로를 확인하지 못했습니다. 네트워크와 서버 상태를 확인해주세요.'
            : '출퇴근 기록을 처리하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.',
          true,
        );
      }
    } catch (error) {
      if (error instanceof AttendanceLocationError) {
        diagnostics(eventType, error.settings === 'device' ? 'LOCATION_DISABLED' : error.code);
        if (mode === 'record' && eventType === 'clock_in' && (error.settings || error.code === 'PERMISSION_DENIED')) {
          blockClockIn(error);
        } else if (error.code === 'PERMISSION_DENIED') {
          setLocationSettings(error.settings);
          attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
          show(error.message, true);
        } else {
          setLocationSettings(error.settings);
          show(
            error.settings ? error.message : `${error.message} 창가나 건물 입구에서 다시 눌러주세요.`,
            true,
          );
          allowException(eventType, error.code, position);
        }
      } else if (error instanceof Error && error.message === 'QA_WRITE_GUARD_FAILED') {
        show('안전 검수 조건을 확인하지 못해 중단했습니다. 실제 근태 저장은 실행하지 않았습니다.', true);
      } else {
        attempts.current[eventType] = Math.max(0, attempts.current[eventType] - 1);
        diagnostics(eventType, 'OTHER');
        show(
          mode === 'qa'
            ? '검수 서버와 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.'
            : '서버와 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.',
          true,
        );
      }
    } finally {
      operation.current = false;
      setBusy(null);
    }
  }

  function blockClockIn(blocker: AttendanceLocationError) {
    setClockInLocationBlocker(blocker);
    setExceptionTarget(null);
    attempts.current.clock_in = 0;
    show('');
  }

  async function openLocationSettings() {
    if (operation.current) return;
    operation.current = true;
    try {
      if (clockInNeedsLocation && clockInLocationBlocker?.canRequestPermission) {
        await getAttendanceLocationBlocker(true);
        await refresh();
      } else if (activeLocationSettings === 'device' && Platform.OS === 'android') {
        await Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS');
      } else if (activeLocationSettings === 'app') {
        await Linking.openSettings();
      } else {
        await refresh();
      }
    } catch {
      show('휴대폰 설정에서 위치가 켜져 있고 앱이 정확한 위치를 사용할 수 있는지 확인해주세요.', true);
    } finally {
      operation.current = false;
    }
  }

  async function requestException() {
    if (mode !== 'record' || !client || !exceptionTarget || busy || loading || clockInLocationBlocked || operation.current) return;
    operation.current = true;
    setBusy('관리자 요청 중');
    try {
      if (exceptionTarget.eventType === 'clock_in') {
        const blocker = await getAttendanceLocationBlocker();
        if (blocker) {
          blockClockIn(blocker);
          return;
        }
      }
      const result = await requestAttendanceException(
        client,
        exceptionTarget.eventType,
        exceptionTarget.failureCode,
        exceptionTarget.position,
      );
      if (!result.ok && result.code !== 'EXCEPTION_PENDING') {
        throw new Error(result.code || 'REQUEST_FAILED');
      }
      show('관리자에게 확인을 요청했습니다.');
      setLocationSettings(undefined);
      attempts.current[exceptionTarget.eventType] = 0;
      setExceptionTarget(null);
      await refresh();
    } catch {
      diagnostics(exceptionTarget.eventType, 'EXCEPTION_FAILED');
      show('관리자 확인 요청을 처리하지 못했습니다.', true);
    } finally {
      operation.current = false;
      setBusy(null);
    }
  }

  const qaMode = mode === 'qa';
  const clockIn = today?.clock_in || null;
  const clockOut = today?.clock_out || null;
  const clockedIn = completed(clockIn);
  const clockedOut = completed(clockOut);
  const pending = clockIn?.status === 'exception_pending' || clockOut?.status === 'exception_pending';
  const invalidated = clockIn?.status === 'correction_invalidated'
    || clockOut?.status === 'correction_invalidated';
  const clockInLine = attendanceLine(clockIn);
  const clockOutLine = attendanceLine(clockOut);

  let action: AttendanceEventType | null = 'clock_in';
  let title = '출근하기';
  let subtitle = '회사에서 눌러주세요.';

  const retryRead = mode === 'record' && !today;
  if (retryRead) {
    action = null;
    title = '기록 다시 확인';
    subtitle = loading ? '' : '오늘 기록만 조회합니다';
  } else if (previewMode && !today) {
    action = null;
    title = '근무일 상태 확인 중';
    subtitle = '근무일 정보를 확인할 수 있을 때 체험할 수 있습니다';
  } else if (qaMode) {
    if (today?.attendance_required !== false) {
      action = null;
      title = 'QA 출퇴근 검수 전용';
      subtitle = '실제 근태는 기록하지 않습니다 · 검수 권한 계정으로 확인해주세요';
    } else if (qaClockOutAt) {
      action = null;
      title = '검수 완료';
      subtitle = `${formatTime(qaClockInAt)} – ${formatTime(qaClockOutAt)} · 실제 근태 미반영`;
    } else if (qaClockInAt) {
      action = 'clock_out';
      title = '퇴근하기';
      subtitle = `검수 출근 ${formatTime(qaClockInAt)} · 실제 근태 미반영`;
    } else {
      action = 'clock_in';
      title = '출근하기';
      subtitle = '검수용 버튼 · 실제 근태에 반영되지 않음';
    }
  } else if (today?.attendance_required === false) {
    action = null;
    title = '근태 기록 제외 대상';
    subtitle = '근태 기록 제외 대상입니다.';
  } else if (pending) {
    action = null;
    title = '관리자 확인 중';
    subtitle = '요청한 출퇴근 기록을 확인하고 있습니다';
  } else if (invalidated) {
    action = null;
    title = '관리자 보정 확인 필요';
    subtitle = '오늘 기록이 무효 처리되었습니다. 담당자에게 문의해주세요';
  } else if (clockedOut) {
    action = null;
    title = '✓ 오늘 근무 완료';
    subtitle = '';
  } else if (clockedIn) {
    action = 'clock_out';
    title = '퇴근하기';
    subtitle = `✓ 출근 완료 ${formatTime(clockIn?.event_at)}`;
  } else if (today?.is_workday === false) {
    action = null;
    if (today.work_schedule?.configured === true
      && today.work_schedule.is_workday === false
      && today.work_schedule.leave_portion === 'full') {
      title = '오늘은 연차입니다';
      subtitle = '';
    } else if (today.company_day_off) {
      title = '오늘은 회사 휴무일입니다';
      subtitle = '';
    } else if (today.public_holiday_name) {
      title = `오늘은 ${today.public_holiday_name}입니다 🎉`;
      subtitle = '공휴일로 출근하지 않습니다.';
    } else {
      title = '오늘은 출근일이 아닙니다';
      subtitle = today.day_reason || '휴일입니다';
    }
  } else if (today?.clock_in_available === false) {
    action = null;
    title = '출근 전입니다';
    subtitle = today.field_work?.clock_in ? formatTime(today.clock_in_available_at) + '부터 현장 출근할 수 있습니다' : '오전 6시부터 출근할 수 있습니다';
  } else if (today?.remote_work) {
    subtitle = '재택근무 출근을 기록해 주세요.';
  }

  if (!qaMode && action && today?.field_work?.[action]) {
    subtitle = `현장근무 · ${today.field_work.site}`;
  }

  if (!qaMode && today?.is_workday && today.holiday_work_assigned && !clockedIn && !pending && !invalidated
    && today.attendance_required !== false) {
    subtitle = `오늘은 휴일 근무일입니다\n${subtitle}`;
  }

  const clockInNeedsLocation = mode === 'record' && action === 'clock_in'
    && (!today || needsAttendanceLocation(today, 'clock_in'));
  const clockInLocationBlocked = clockInNeedsLocation && clockInLocationBlocker !== null;
  const activeLocationSettings = clockInNeedsLocation ? clockInLocationBlocker?.settings : locationSettings;
  const showLocationAction = action && !loading && (
    clockInLocationBlocked || activeLocationSettings === 'app'
      || (activeLocationSettings === 'device' && Platform.OS === 'android')
  );
  const actionDisabled = loading || Boolean(busy) || feedback.turning || (!action && !retryRead) || clockInLocationBlocked;
  if (clockInLocationBlocked) {
    subtitle = clockInLocationBlocker?.message ?? '위치 설정을 다시 확인해 주세요.';
  }

  const progress = busy || (loading ? '출퇴근 확인 중' : null);
  const field = mode === 'record' && action && today?.field_work?.clock_out ? today.field_work : null;
  const fieldTime = field && Number.isFinite(Date.parse(field.clock_out_opens_at))
    ? formatTime(field.clock_out_opens_at) : '';
  const fieldNotice = fieldTime ? `현장 퇴근 ${fieldTime}부터` : '';

  function handleAction() {
    if (actionDisabled || operation.current || feedback.locked.current || confirmationOpen.current) return;
    if (retryRead) {
      operation.current = true;
      void refresh().then(day => {
        if (!day) diagnostics('lookup', 'READ_FAILED');
      }).finally(() => { operation.current = false; });
      return;
    }
    if (!action) return;
    if (action === 'clock_out') {
      confirmationOpen.current = true;
      Alert.alert(
        qaMode ? '검수 퇴근 확인' : '퇴근 확인',
        qaMode
          ? '검수용 퇴근 흐름을 확인합니다. 실제 근태에는 반영되지 않습니다.'
          : '정말 퇴근하시겠습니까?',
        [
          { text: '취소', style: 'cancel', onPress: () => { confirmationOpen.current = false; } },
          {
            text: qaMode ? '검수 계속' : '퇴근하기',
            style: qaMode ? 'default' : 'destructive',
            onPress: () => { confirmationOpen.current = false; void record('clock_out'); },
          },
        ],
        { cancelable: true, onDismiss: () => { confirmationOpen.current = false; } },
      );
      return;
    }
    void record(action);
  }

  function resetPreview() {
    if (busy || feedback.locked.current || !previewMode) return;
    feedback.cancel();
    setToday(current => current ? { ...current, clock_in: null, clock_out: null } : current);
    setMessage('');
    setMessageError(false);
  }

  function resetQa() {
    if (busy || feedback.locked.current) return;
    setQaClockInAt(null);
    setQaClockOutAt(null);
    setExceptionTarget(null);
    attempts.current = { clock_in: 0, clock_out: 0 };
    show('출퇴근 검수를 다시 시작할 수 있습니다.');
  }

  return (
    <View style={styles.wrap}>
      {previewMode ? (
        <Text style={styles.qaBadge}>가상 체험 · GPS 위치 검사 안 함 · 실제 근태 저장 안 함</Text>
      ) : qaMode ? (
        <Text style={styles.qaBadge}>검수 모드 · 실제 근태에 반영되지 않음 · GPS·서버 위치 검사</Text>
      ) : null}

      <Animated.View style={{ transform: [{ perspective: 1000 }, { rotateY: feedback.angle.interpolate({ inputRange: [-90, 90], outputRange: ['-90deg', '90deg'] }) }] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={progress || feedback.face?.title || title}
          accessibilityState={{ disabled: actionDisabled, busy: loading || Boolean(busy) || feedback.turning }}
          accessibilityLiveRegion="polite"
          accessibilityHint={progress ? undefined : retryRead || clockInLocationBlocked ? subtitle : action === 'clock_out' ? '퇴근 확인창을 엽니다' : undefined}
          disabled={actionDisabled}
          onPress={handleAction}
          style={({ pressed }) => [
            styles.action,
            { minHeight },
            ((!action && !retryRead) || loading || clockInLocationBlocked) ? styles.actionInactive : null,
            pressed && !actionDisabled ? styles.actionPressed : null,
          ]}
        >
          <Text textBreakStrategy="balanced" style={[styles.actionTitle, clockedOut && !progress ? styles.completedTitle : null]}>
            {progress || feedback.face?.title || title}
          </Text>
          {!progress && (feedback.face?.subtitle || subtitle) ? <Text style={styles.actionSubtitle}>{feedback.face?.subtitle || subtitle}</Text> : null}
        </Pressable>
      </Animated.View>

      {fieldNotice && !progress ? <Text style={styles.fieldNotice}>{fieldNotice}</Text> : null}
      {!previewMode && today?.work_schedule?.configured && today.work_schedule.is_workday && today.work_schedule.leave_portion ? (
        <Text style={styles.todaySummaryTitle}>승인 반차 · 오늘 근무 {new Date(today.work_schedule.starts_at!).toLocaleTimeString('ko-KR', {timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false})}~{new Date(today.work_schedule.ends_at!).toLocaleTimeString('ko-KR', {timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false})}</Text>
      ) : null}
      {!qaMode && today && today.attendance_required !== false && (clockIn || clockOut) ? (
        <View accessibilityLabel={previewMode ? "가상 출퇴근 기록" : "오늘 출퇴근 기록"} style={styles.todaySummary}>
          {previewMode ? <Text style={styles.todaySummaryTitle}>가상 출퇴근 내역 · 실제 기록 아님</Text> : null}
          <View style={styles.todaySummaryChips}>
            {([{ event: clockIn, label: '출근', line: clockInLine }, { event: clockOut, label: '퇴근', line: clockOutLine }]).map(item => item.event ? (
              <View
                key={item.label}
                accessible
                accessibilityLabel={`${previewMode ? '가상 ' : ''}${item.label} ${item.line.time}${previewMode ? ', 실제 기록 아님' : item.line.status ? `, ${item.line.status}` : ''}`}
                style={styles.recordChip}
              >
                <Text style={styles.recordChipText}>{item.label} {item.line.time}</Text>
                {!previewMode && item.line.status && item.line.status !== '기록됨' ? (
                  <Text style={styles.recordChipStatus}>{item.line.status}</Text>
                ) : null}
              </View>
            ) : null)}
          </View>
        </View>
      ) : null}

      {message ? <Text accessibilityLiveRegion="polite" style={messageError ? styles.error : styles.message}>{message}</Text> : null}

      {showLocationAction ? (
        <Pressable accessibilityRole="button" disabled={Boolean(busy)} onPress={() => void openLocationSettings()}
          style={styles.qaResetButton}>
          <Text style={styles.qaResetText}>
            {clockInNeedsLocation && clockInLocationBlocker?.canRequestPermission ? '위치 권한 허용'
              : activeLocationSettings === 'app' ? '앱 위치 권한 열기'
                : activeLocationSettings === 'device' && Platform.OS === 'android' ? '휴대폰 위치 설정 열기' : '위치 설정 다시 확인'}
          </Text>
        </Pressable>
      ) : null}

      {previewMode && clockedOut ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="직원 화면 체험 다시 시작"
          onPress={resetPreview}
          style={styles.qaResetButton}
        >
          <Text style={styles.qaResetText}>다시 체험</Text>
        </Pressable>
      ) : null}

      {qaMode && qaClockOutAt ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="출퇴근 검수 다시 시작"
          disabled={Boolean(busy)}
          onPress={resetQa}
          style={styles.qaResetButton}
        >
          <Text style={styles.qaResetText}>다시 검수</Text>
        </Pressable>
      ) : null}

      {!qaMode && exceptionTarget && !clockInLocationBlocked && !loading ? (
        <Pressable
          accessibilityRole="button"
          disabled={Boolean(busy)}
          onPress={() => void requestException()}
          style={styles.exceptionButton}
        >
          <Text style={styles.exceptionText}>{busy ? '요청 중…' : '관리자 확인 요청'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 9 },
  fieldNotice: {
    color: '#194d41', backgroundColor: '#e4f3ed', borderRadius: 12,
    padding: 12, fontSize: 17, fontWeight: '700', textAlign: 'center',
  },
  todaySummary: { gap: 7 },
  todaySummaryTitle: { color: '#52685d', fontSize: 15, fontWeight: '600' },
  todaySummaryChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recordChip: {
    flexGrow: 1,
    flexBasis: 138,
    maxWidth: '100%',
    flexShrink: 1,
    gap: 3,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#d9e2d9',
    borderRadius: 12,
    backgroundColor: '#f1f4f0',
  },
  recordChipText: { color: '#173f31', fontSize: 19, fontWeight: '800', flexShrink: 1 },
  recordChipStatus: { color: '#52685d', fontSize: 15, fontWeight: '600', flexShrink: 1 },
  qaBadge: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#fff4d8',
    color: '#795b12',
    fontSize: 15,
    fontWeight: '900',
    textAlign: 'center',
  },
  action: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 24,
    borderRadius: 28,
    backgroundColor: '#173f31',
  },
  actionInactive: { backgroundColor: '#4b6355' },
  actionPressed: { opacity: 0.88, transform: [{ scale: 0.99 }] },
  actionTitle: { color: '#ffffff', fontSize: 31, fontWeight: '900', letterSpacing: -0.6, textAlign: 'center' },
  completedTitle: { fontSize: 27 },
  actionSubtitle: { color: '#e4efe8', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  message: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: '#e6f0e9',
    color: '#214b35',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  error: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: '#fff0ed',
    color: '#8b2f2f',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  qaResetButton: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#cfb46e',
    backgroundColor: '#fffaf0',
  },
  qaResetText: { color: '#6b5314', fontSize: 16, fontWeight: '900' },
  exceptionButton: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: '#eef1ec',
  },
  exceptionText: { textAlign: 'center', color: '#173f31', fontSize: 16, fontWeight: '800' },
});
