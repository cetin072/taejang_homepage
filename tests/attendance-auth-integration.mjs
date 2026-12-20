#!/usr/bin/env node

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const apiUrl = process.env.SUPABASE_URL || process.env.API_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.ANON_KEY;
const projectId = process.env.SUPABASE_PROJECT_ID || 'taejang-homepage-phase1a';

assert.ok(apiUrl, 'SUPABASE_URL or API_URL is required');
assert.ok(publishableKey, 'SUPABASE_PUBLISHABLE_KEY or ANON_KEY is required');

let assertions = 0;
const check = (value, message) => { assert.ok(value, message); assertions += 1; };
const equal = (actual, expected, message) => { assert.equal(actual, expected, message); assertions += 1; };

async function api(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token || publishableKey}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { ok: response.ok, status: response.status, data };
}

async function signUp(email, displayName) {
  const result = await api('/auth/v1/signup', {
    method: 'POST',
    body: { email, password: 'Attendance-Test-Only-2026!', data: { display_name: displayName } },
  });
  check(result.ok, `signup failed for ${email}: ${JSON.stringify(result.data)}`);
  check(result.data?.user?.id, `signup did not return user for ${email}`);
  check(result.data?.access_token, `signup did not return token for ${email}`);
  return { id: result.data.user.id, token: result.data.access_token };
}

function databaseContainer() {
  const ids = execFileSync('docker', [
    'ps', '--filter', `name=supabase_db_${projectId}`, '--format', '{{.ID}}',
  ], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean);
  assert.equal(ids.length, 1, `expected one local Supabase database container for ${projectId}`);
  return ids[0];
}

function sql(statement) {
  return execFileSync('docker', [
    'exec', databaseContainer(), 'psql', '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-tA', '-c', statement,
  ], { encoding: 'utf8' }).trim();
}

async function rpc(name, token, parameters = {}) {
  return api(`/rest/v1/rpc/${name}`, { method: 'POST', token, body: parameters });
}

const admin = await signUp('attendance-admin@example.test', '근태 테스트 운영총괄');
sql(`update public.profiles
     set account_status='active', status_changed_at=now(), status_changed_by='${admin.id}'::uuid
     where id='${admin.id}'::uuid`);
sql(`insert into public.profile_roles(profile_id,role_id,scope_type,granted_by)
     select '${admin.id}'::uuid, r.id, 'company'::public.role_scope_type, '${admin.id}'::uuid
     from public.roles r where r.code='operations_manager'`);
equal(sql(`select public.current_profile_is_active()::text from public.profiles where id='${admin.id}'::uuid limit 1`), 'false', 'database fixture does not rely on request auth context');
equal(sql(`select count(*) from public.profile_roles pr join public.roles r on r.id=pr.role_id where pr.profile_id='${admin.id}'::uuid and pr.revoked_at is null and r.code='operations_manager'`), '1', 'test admin receives one operations-manager role assignment');

const departmentResult = await api('/rest/v1/departments?select=id&code=eq.operations', { token: admin.token });
const positionsResult = await api('/rest/v1/positions?select=id,code&code=in.(staff,operations_manager,ceo)', { token: admin.token });
check(departmentResult.ok && departmentResult.data?.[0]?.id, 'resolve attendance test department');
check(positionsResult.ok && positionsResult.data?.length >= 3, 'resolve attendance test positions');
const departmentId = departmentResult.data[0].id;
const positions = Object.fromEntries(positionsResult.data.map(row => [row.code, row.id]));
const approvalRoles = new Set(['general_worker', 'promotion_staff', 'promotion_lead']);

function grantFixtureRole(profileId, role, name) {
  sql(`insert into public.profile_roles(profile_id,role_id,scope_type,granted_by)
       select '${profileId}'::uuid, r.id, 'company'::public.role_scope_type, '${admin.id}'::uuid
       from public.roles r
       where r.code='${role}'
         and not exists (
           select 1 from public.profile_roles pr
           where pr.profile_id='${profileId}'::uuid
             and pr.role_id=r.id
             and pr.revoked_at is null
         )`);
  equal(
    sql(`select count(*) from public.profile_roles pr join public.roles r on r.id=pr.role_id where pr.profile_id='${profileId}'::uuid and pr.revoked_at is null and r.code='${role}'`),
    '1',
    `${name} receives ${role} fixture role`,
  );
}

async function createLinkedEmployee({ email, name, role, attendanceRequired, positionCode = 'staff' }) {
  const account = await signUp(email, name);
  const employee = await rpc('create_employee', admin.token, {
    p_full_name: name,
    p_hired_on: '2026-09-08',
    p_department_id: departmentId,
    p_position_id: positions[positionCode],
    p_attendance_required: attendanceRequired,
  });
  equal(employee.data?.code, 'EMPLOYEE_CREATED', `create Employee for ${name}`);

  // Production signup approval intentionally accepts only normal staff roles.
  // Executive fixtures first use that real link path with a normal role, then
  // receive the executive role directly in this isolated local test database.
  const approvalRole = approvalRoles.has(role) ? role : 'general_worker';
  const approval = await rpc('approve_signup_request_with_employee', admin.token, {
    p_target_profile_id: account.id,
    p_employee_uuid: employee.data.employee_uuid,
    p_role_code: approvalRole,
    p_reason_summary: `근태 통합테스트 ${name} 연결`,
  });
  equal(approval.data?.code, 'EMPLOYEE_ACCOUNT_APPROVED', `approve and link ${name}`);
  if (approvalRole !== role) grantFixtureRole(account.id, role, name);

  return { ...account, employeeUuid: employee.data.employee_uuid, employeeId: employee.data.employee_id };
}

sql(`insert into public.attendance_calendar_overrides(work_date,is_workday,reason,updated_by,updated_at)
     values ((now() at time zone 'Asia/Seoul')::date,true,'CI 강제 근무일','${admin.id}'::uuid,now())
     on conflict(work_date) do update set is_workday=true,reason='CI 강제 근무일',updated_by='${admin.id}'::uuid,updated_at=now()`);

const officeRaw = sql("select id::text || '|' || latitude::text || '|' || longitude::text || '|' || radius_m::text from public.attendance_locations where code='taejang_main' and active limit 1");
const [officeId, officeLatText, officeLongText, officeRadiusText] = officeRaw.split('|');
const [officeLat, officeLong, officeRadius] = [officeLatText, officeLongText, officeRadiusText].map(Number);
check(Number.isFinite(officeLat) && Number.isFinite(officeLong), 'resolve attendance office coordinates');
equal(officeRadius, 60, 'existing 60m attendance geofence remains unchanged');
const workDate = sql("select (now() at time zone 'Asia/Seoul')::date::text");

const correctClockIn = (employee, action = 'set_time') => rpc('create_attendance_correction', admin.token, {
  p_employee_uuid: employee.employeeUuid, p_work_date: workDate,
  p_event_type: 'clock_in', p_action: action,
  p_corrected_event_at: action === 'set_time' ? `${workDate}T00:00:00+09:00` : null,
  p_reason: '가상 출근 누락 보정 검증',
});

const backfilledWorker = await createLinkedEmployee({
  email: 'attendance-backfill-checkout@example.test', name: '관리자 보정 후 퇴근 검증',
  role: 'general_worker', attendanceRequired: true,
});
// Failure hints are separate from the time ledger, even after an acknowledgement is lost.
const failure = { action: 'clock_in', reason: 'TIMEOUT', attempted_at: new Date().toISOString() };
const report = (owner, item = failure) => rpc('report_attendance_app_failures', backfilledWorker.token, {
  p_owner: owner, p_reports: [item],
});
const diagnostics = token => rpc('get_attendance_app_failures', token, { p_work_date: workDate });
equal((await report(admin.id)).ok, false, 'stale queue cannot report under another session');
equal((await report(backfilledWorker.id, { ...failure, reason: 'raw text' })).ok, false, 'unlisted reasons rejected');
equal((await report(backfilledWorker.id)).data, true, 'attendance subject can report own failure');
equal((await report(backfilledWorker.id)).data, true, 'repeat report acknowledged');
equal((await diagnostics(backfilledWorker.token)).ok, false, 'employee cannot read admin diagnostics');
const reported = await diagnostics(admin.token);
check(reported.ok && Array.isArray(reported.data), 'administrator can review device reports');
const mine = reported.data.filter(row => row.employee_uuid === backfilledWorker.employeeUuid);
equal(mine.length, 1, 'duplicate device reports collapse');
equal(mine[0].reason, 'TIMEOUT', 'administrator sees the failure category');
assert.deepEqual(Object.keys(mine[0]).sort(), ['action','attempted_at','employee_uuid','reason']);

const clockOut = (latitude = officeLat) => rpc('record_attendance_event', backfilledWorker.token, {
  p_event_type: 'clock_out', p_latitude: latitude, p_longitude: officeLong, p_accuracy_m: 10,
});
equal((await clockOut()).data?.code, 'CLOCK_IN_REQUIRED', 'a worker with no effective clock-in still cannot clock out');
equal((await correctClockIn(backfilledWorker)).data?.mode, 'manual_backfill', 'admin can backfill a missed clock-in');
const correctedToday = await rpc('get_my_attendance_today', backfilledWorker.token);
equal(correctedToday.data?.clock_in?.status, 'corrected', 'the app shows the administrator’s clock-in');
equal((await clockOut(officeLat + 0.01)).data?.code, 'OUTSIDE_GEOFENCE', 'admin clock-in preserves the checkout geofence');
equal((await correctClockIn(backfilledWorker, 'invalidate')).data?.effective?.status, 'correction_invalidated', 'admin can invalidate the backfill before checkout');
equal((await clockOut()).data?.code, 'CLOCK_IN_REQUIRED', 'an invalidated clock-in cannot unlock checkout');
equal((await correctClockIn(backfilledWorker)).data?.code, 'ATTENDANCE_CORRECTED', 'admin can restore the effective clock-in');
equal((await clockOut()).data?.code, 'ATTENDANCE_RECORDED', 'worker can directly clock out after a corrected clock-in');
equal((await clockOut()).data?.code, 'ALREADY_RECORDED', 'retrying checkout does not duplicate the entry');
const checkedOutToday = await rpc('get_my_attendance_today', backfilledWorker.token);
equal(checkedOutToday.data?.clock_in?.event_at, correctedToday.data?.clock_in?.event_at, 'clock-out leaves the corrected clock-in timestamp intact');
equal(checkedOutToday.data?.clock_out?.status, 'recorded', 'direct checkout is shown as the employee’s own record');
equal(sql(`select count(*) from public.attendance_events where profile_id='${backfilledWorker.id}'::uuid and event_type='clock_in'`), '0', 'the server does not manufacture a raw clock-in');

const lead = await createLinkedEmployee({
  email: 'attendance-lead@example.test', name: '근태 테스트 운영팀장', role: 'promotion_lead', attendanceRequired: true,
});
const leadToday = await rpc('get_my_attendance_today', lead.token, {});
equal(leadToday.data?.attendance_required, true, 'attendance-required promotion lead is an attendance subject regardless of role');

equal((await correctClockIn(lead)).data?.mode, 'manual_backfill', 'admin can backfill the attendance lead’s clock-in');

const ownException = await rpc('request_attendance_exception', lead.token, {
  p_event_type: 'clock_out', p_failure_code: 'POSITION_UNAVAILABLE',
  p_latitude: null, p_longitude: null, p_accuracy_m: null,
});
equal(ownException.data?.code, 'EXCEPTION_REQUESTED', 'attendance subject can request a GPS clock-out exception after a corrected clock-in');
const leadEventId = sql(`select id::text from public.attendance_events where profile_id='${lead.id}'::uuid and event_type='clock_out' order by created_at desc limit 1`);
check(Boolean(leadEventId), 'resolve pending self-review event');

const selfReview = await rpc('review_attendance_exception', lead.token, {
  p_event_id: leadEventId, p_approve: true,
});
equal(selfReview.data?.code, 'SELF_REVIEW_FORBIDDEN', 'reviewer cannot approve their own attendance exception');
equal(sql(`select status from public.attendance_events where id='${leadEventId}'::uuid`), 'exception_pending', 'self-review denial leaves the exception pending');
equal(sql(`select count(*) from public.audit_logs where action='attendance_exception_self_review_denied' and target_id='${leadEventId}'`), '1', 'self-review denial is audited');

const otherReview = await rpc('review_attendance_exception', admin.token, {
  p_event_id: leadEventId, p_approve: true,
});
equal(otherReview.data?.code, 'APPROVED', 'authorized different reviewer can approve the attendance exception');
equal(sql(`select reviewed_by::text from public.attendance_events where id='${leadEventId}'::uuid`), admin.id, 'approved exception records the actual reviewer');

const noAttendance = await createLinkedEmployee({
  email: 'attendance-not-required@example.test', name: '근태 비대상 직원', role: 'general_worker', attendanceRequired: false,
});
const noAttendanceToday = await rpc('get_my_attendance_today', noAttendance.token, {});
equal(noAttendanceToday.data?.attendance_required, false, 'attendance_required=false is exposed to the employee UI');
const noAttendanceRecord = await rpc('record_attendance_event', noAttendance.token, {
  p_event_type: 'clock_in', p_latitude: officeLat, p_longitude: officeLong, p_accuracy_m: 10,
});
equal(noAttendanceRecord.data?.code, 'ATTENDANCE_NOT_REQUIRED', 'attendance_required=false account cannot record attendance even with valid GPS');

const executive = await createLinkedEmployee({
  email: 'attendance-executive@example.test', name: '근태 대상 운영총괄', role: 'operations_manager', attendanceRequired: true, positionCode: 'operations_manager',
});
const executiveToday = await rpc('get_my_attendance_today', executive.token, {});
equal(executiveToday.data?.attendance_required, true, 'operations-manager role does not override Employee.attendance_required=true');
const executiveRecord = await rpc('record_attendance_event', executive.token, {
  p_event_type: 'clock_in', p_latitude: officeLat, p_longitude: officeLong, p_accuracy_m: 10,
});
equal(
  executiveRecord.data?.code,
  executiveToday.data?.clock_in_available ? 'ATTENDANCE_RECORDED' : 'CLOCK_IN_TOO_EARLY',
  'attendance-required operations manager follows the same server-authoritative clock-in opening rule',
);

const ceo = await createLinkedEmployee({
  email: 'attendance-ceo@example.test', name: '근태 대상 대표이사', role: 'ceo', attendanceRequired: true, positionCode: 'ceo',
});
const ceoToday = await rpc('get_my_attendance_today', ceo.token, {});
equal(ceoToday.data?.attendance_required, true, 'CEO role does not override Employee.attendance_required=true');

const qaExecutive = await createLinkedEmployee({
  email: 'attendance-qa-executive@example.test', name: '근태 QA 운영총괄', role: 'operations_manager', attendanceRequired: false, positionCode: 'operations_manager',
});
const qaBefore = sql(`select count(*) from public.attendance_events where profile_id='${qaExecutive.id}'::uuid`);
const qaCorrectionsBefore = sql(`select count(*) from public.attendance_corrections where employee_uuid='${qaExecutive.employeeUuid}'::uuid`);
const qaConfirmationsBefore = sql('select count(*) from public.attendance_confirmation_revisions');
const qaPayrollSnapshotsBefore = sql('select count(*) from public.payroll_confirmed_attendance_snapshots');
const qaPayrollRunsBefore = sql('select count(*) from public.payroll_calculation_runs');
const qaTodayBefore = await rpc('get_my_attendance_today', qaExecutive.token, {});
equal(qaTodayBefore.data?.attendance_required, false, 'QA operations manager remains an excluded attendance subject before validation');
const qaClockIn = await rpc('qa_validate_attendance_event', qaExecutive.token, {
  p_event_type: 'clock_in',
  p_latitude: officeLat,
  p_longitude: officeLong,
  p_accuracy_m: 10,
  p_has_qa_clock_in: false,
});
equal(qaClockIn.data?.code, 'QA_ATTENDANCE_VALIDATED', 'operations manager can run no-write clock-in QA even when attendance_required=false');
equal(qaClockIn.data?.writes_attendance, false, 'attendance QA explicitly reports that it does not write attendance');
const qaClockOut = await rpc('qa_validate_attendance_event', qaExecutive.token, {
  p_event_type: 'clock_out',
  p_latitude: officeLat,
  p_longitude: officeLong,
  p_accuracy_m: 10,
  p_has_qa_clock_in: true,
});
equal(qaClockOut.data?.code, 'QA_ATTENDANCE_VALIDATED', 'operations manager can continue the no-write QA flow through clock-out');
equal(sql(`select count(*) from public.attendance_events where profile_id='${qaExecutive.id}'::uuid`), qaBefore, 'operations attendance QA creates zero raw attendance rows');
equal(sql(`select count(*) from public.attendance_corrections where employee_uuid='${qaExecutive.employeeUuid}'::uuid`), qaCorrectionsBefore, 'operations attendance QA creates zero correction rows');
equal(sql('select count(*) from public.attendance_confirmation_revisions'), qaConfirmationsBefore, 'operations attendance QA creates zero confirmation revisions');
equal(sql('select count(*) from public.payroll_confirmed_attendance_snapshots'), qaPayrollSnapshotsBefore, 'operations attendance QA creates zero payroll attendance snapshots');
equal(sql('select count(*) from public.payroll_calculation_runs'), qaPayrollRunsBefore, 'operations attendance QA creates zero payroll calculation runs');
const qaTodayAfter = await rpc('get_my_attendance_today', qaExecutive.token, {});
equal(qaTodayAfter.data?.attendance_required, qaTodayBefore.data?.attendance_required, 'QA leaves employee attendance eligibility unchanged');
equal(qaTodayAfter.data?.clock_in ?? null, qaTodayBefore.data?.clock_in ?? null, 'QA leaves real clock-in state unchanged');
equal(qaTodayAfter.data?.clock_out ?? null, qaTodayBefore.data?.clock_out ?? null, 'QA leaves real clock-out state unchanged');

const leadQaDenied = await rpc('qa_validate_attendance_event', lead.token, {
  p_event_type: 'clock_in',
  p_latitude: officeLat,
  p_longitude: officeLong,
  p_accuracy_m: 10,
  p_has_qa_clock_in: false,
});
equal(leadQaDenied.data?.code, 'FORBIDDEN', 'promotion lead cannot execute operations-only attendance QA');

const noAttendanceQaDenied = await rpc('qa_validate_attendance_event', noAttendance.token, {
  p_event_type: 'clock_in',
  p_latitude: officeLat,
  p_longitude: officeLong,
  p_accuracy_m: 10,
  p_has_qa_clock_in: false,
});
equal(noAttendanceQaDenied.data?.code, 'FORBIDDEN', 'ordinary employee cannot execute operations-only attendance QA');

const worker = await createLinkedEmployee({
  email: 'attendance-worker@example.test', name: '근태 대상 직원', role: 'general_worker', attendanceRequired: true,
});
const workerToday = await rpc('get_my_attendance_today', worker.token, {});
equal(workerToday.data?.attendance_required, true, 'active linked attendance-required Employee can record attendance');
const clockInOpen = workerToday.data?.clock_in_available === true;

const outside = await rpc('record_attendance_event', worker.token, {
  p_event_type: 'clock_in', p_latitude: officeLat + 0.01, p_longitude: officeLong, p_accuracy_m: 10,
});
equal(
  outside.data?.code,
  clockInOpen ? 'OUTSIDE_GEOFENCE' : 'CLOCK_IN_TOO_EARLY',
  'Employee clock-in enforces the opening rule before the existing geofence validation',
);

const validRecord = await rpc('record_attendance_event', worker.token, {
  p_event_type: 'clock_in', p_latitude: officeLat, p_longitude: officeLong, p_accuracy_m: 10,
});
equal(
  validRecord.data?.code,
  clockInOpen ? 'ATTENDANCE_RECORDED' : 'CLOCK_IN_TOO_EARLY',
  'eligible Employee clock-in keeps the server-authoritative opening rule',
);

// Corrections below require one raw clock-in. When the production rule correctly
// blocks a real clock-in before 06:00, create only this isolated DB fixture;
// production clock-in behavior remains asserted above.
if (!clockInOpen) {
  sql(`insert into public.attendance_events (
      profile_id, work_date, event_type, status, event_at, requested_at,
      latitude, longitude, accuracy_m, distance_m, location_id
    ) values (
      '${worker.id}'::uuid, (now() at time zone 'Asia/Seoul')::date, 'clock_in', 'recorded', now(), now(),
      ${officeLat}, ${officeLong}, 10, 0, '${officeId}'::uuid
    )`);
}
const safeEffectiveTime = sql(`select to_char(event_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from public.attendance_events
  where profile_id='${worker.id}'::uuid
    and work_date=(now() at time zone 'Asia/Seoul')::date
    and event_type='clock_in'`);
check(safeEffectiveTime, 'correction fixture has a server-time raw clock-in event');
const correction = await rpc('create_attendance_correction', admin.token, {
  p_employee_uuid: worker.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_in',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: '현장 확인 후 출근시간 정정',
});
equal(correction.data?.code, 'ATTENDANCE_CORRECTED', 'operations manager can append a correction without rewriting the raw GPS event');
equal(correction.data?.effective?.status, 'corrected', 'latest correction becomes the effective attendance value');
equal(sql(`select count(*) from public.attendance_events where profile_id='${worker.id}'::uuid and work_date='${workDate}'::date and event_type='clock_in'`), '1', 'raw GPS event remains present after correction');
equal(sql(`select count(*) from public.attendance_corrections where employee_uuid='${worker.employeeUuid}'::uuid and work_date='${workDate}'::date and event_type='clock_in'`), '1', 'correction is stored as a separate append-only ledger row');

const backfillOut = await rpc('create_attendance_correction', admin.token, {
  p_employee_uuid: worker.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_out',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: '퇴근 누락 확인 후 관리자 보정',
});
equal(backfillOut.data?.code, 'ATTENDANCE_CORRECTED', 'operations manager can backfill a missing clock-out after an effective clock-in exists');

const invalidateOut = await rpc('create_attendance_correction', admin.token, {
  p_employee_uuid: worker.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_out',
  p_action: 'invalidate',
  p_corrected_event_at: null,
  p_reason: '잘못 추가된 퇴근시간 무효 처리',
});
equal(invalidateOut.data?.code, 'ATTENDANCE_CORRECTED', 'operations manager can invalidate an effective correction by appending another ledger row');
equal(invalidateOut.data?.effective?.status, 'correction_invalidated', 'latest invalidation is reflected without deleting prior correction history');
equal(sql(`select count(*) from public.attendance_corrections where employee_uuid='${worker.employeeUuid}'::uuid and work_date='${workDate}'::date and event_type='clock_out'`), '2', 'backfill and invalidation remain in immutable history');

const leadCorrection = await rpc('create_attendance_correction', lead.token, {
  p_employee_uuid: worker.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_in',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: '권한 차단 검증을 위한 시도',
});
equal(leadCorrection.data?.code, 'ATTENDANCE_CORRECTED', 'promotion lead can correct an existing attendance time when a reason is supplied');

const leadExistingWithoutReason = await rpc('create_attendance_correction', lead.token, {
  p_employee_uuid: worker.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_in',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: null,
});
equal(leadExistingWithoutReason.data?.code, 'REASON_REQUIRED', 'promotion lead must give a reason when changing an existing effective time');

const executiveCorrection = await rpc('create_attendance_correction', admin.token, {
  p_employee_uuid: executive.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_in',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: '근태 대상 운영총괄 보정 검증',
});
equal(executiveCorrection.data?.code, 'ATTENDANCE_CORRECTED', 'attendance-required operations manager can receive manual attendance corrections');

const excludedExecutiveCorrection = await rpc('create_attendance_correction', admin.token, {
  p_employee_uuid: qaExecutive.employeeUuid,
  p_work_date: workDate,
  p_event_type: 'clock_in',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: '근태 제외 운영총괄 보정 차단 검증',
});
equal(excludedExecutiveCorrection.data?.code, 'ATTENDANCE_NOT_REQUIRED', 'attendance_required=false operations manager cannot receive manual attendance corrections');

const unlinkedEmployee = await rpc('create_employee', admin.token, {
  p_full_name: '계정 미연결 근태 대상', p_hired_on: '2026-09-08',
  p_department_id: departmentId, p_position_id: positions.staff, p_attendance_required: true,
});
equal(unlinkedEmployee.data?.code, 'EMPLOYEE_CREATED', 'create unlinked attendance-required Employee');

const leadMissingBackfill = await rpc('create_attendance_correction', lead.token, {
  p_employee_uuid: unlinkedEmployee.data.employee_uuid,
  p_work_date: workDate,
  p_event_type: 'clock_in',
  p_action: 'set_time',
  p_corrected_event_at: safeEffectiveTime,
  p_reason: null,
});
equal(leadMissingBackfill.data?.code, 'ATTENDANCE_CORRECTED', 'promotion lead can backfill a missing effective time without typing a reason');
equal(leadMissingBackfill.data?.mode, 'manual_backfill', 'missing-time correction is explicitly classified as manual_backfill');

const fingerprintValue = 'a'.repeat(64);
const fingerprintRows = [
  {
    source_employee_key: worker.employeeId,
    source_display_name: '지문 자동매칭 직원',
    work_date: workDate,
    clock_in: '09:00',
    clock_out: '18:00',
    source_row_number: 2,
  },
  {
    source_employee_key: 'FP-UNMAPPED-001',
    source_display_name: '지문 미매칭 직원',
    work_date: workDate,
    clock_in: '09:02',
    clock_out: '18:01',
    source_row_number: 3,
  },
];

const fingerprintImport = await rpc('import_attendance_external_evidence', lead.token, {
  p_source_system: 'fingerprint_excel',
  p_source_file_name: 'attendance-fingerprint-ci.xlsx',
  p_source_fingerprint: fingerprintValue,
  p_source_sheet: 'daily',
  p_rows: fingerprintRows,
});
equal(fingerprintImport.data?.code, 'ATTENDANCE_EVIDENCE_IMPORTED', 'promotion lead can import fingerprint attendance evidence');
equal(fingerprintImport.data?.matched_count, 1, 'exact canonical employee id is safely auto-matched');
equal(fingerprintImport.data?.unmatched_count, 1, 'unknown fingerprint employee remains visibly unmatched');
equal(
  sql(`select count(*) from public.attendance_external_evidence where batch_id='${fingerprintImport.data.batch_id}'::uuid`),
  '2',
  'fingerprint import persists immutable source evidence rows',
);

const duplicateFingerprintImport = await rpc('import_attendance_external_evidence', lead.token, {
  p_source_system: 'fingerprint_excel',
  p_source_file_name: 'attendance-fingerprint-ci-copy.xlsx',
  p_source_fingerprint: fingerprintValue,
  p_source_sheet: 'daily',
  p_rows: fingerprintRows,
});
equal(duplicateFingerprintImport.data?.code, 'DUPLICATE_IMPORT', 'same fingerprint file is idempotently rejected as a duplicate');
equal(duplicateFingerprintImport.data?.batch_id, fingerprintImport.data?.batch_id, 'duplicate import returns the original batch');

const workerImportDenied = await rpc('import_attendance_external_evidence', worker.token, {
  p_source_system: 'fingerprint_excel',
  p_source_file_name: 'worker-forbidden.xlsx',
  p_source_fingerprint: 'b'.repeat(64),
  p_source_sheet: 'daily',
  p_rows: [fingerprintRows[0]],
});
equal(workerImportDenied.data?.code, 'FORBIDDEN', 'general worker cannot import external attendance evidence');

const evidenceBeforeMapping = await rpc('get_attendance_external_evidence', lead.token, {
  p_work_date: workDate,
});
check(evidenceBeforeMapping.ok && Array.isArray(evidenceBeforeMapping.data?.rows), 'promotion lead can read protected attendance evidence model');
const matchedFingerprintRow = evidenceBeforeMapping.data.rows.find(row => row.source_employee_key === worker.employeeId);
const unmatchedFingerprintRow = evidenceBeforeMapping.data.rows.find(row => row.source_employee_key === 'FP-UNMAPPED-001');
equal(matchedFingerprintRow?.employee_uuid, worker.employeeUuid, 'evidence read model resolves canonical employee for exact employee id');
equal(unmatchedFingerprintRow?.employee_uuid, null, 'unknown fingerprint identity stays unmatched until reviewed mapping');
const confirmationBeforeMapping = await rpc('get_attendance_confirmation_status', lead.token, { p_work_date: workDate });
check(
  confirmationBeforeMapping.data?.blockers?.some(item => item.type === 'external_identity_unmatched'),
  'confirmation blocker reports an imported fingerprint row as unmatched before reviewed identity mapping',
);

const fingerprintMapping = await rpc('save_attendance_source_identity_mapping', lead.token, {
  p_source_system: 'fingerprint_excel',
  p_source_employee_key: 'FP-UNMAPPED-001',
  p_employee_uuid: unlinkedEmployee.data.employee_uuid,
  p_reason: 'CI 지문 사번 직원 연결',
});
equal(fingerprintMapping.data?.code, 'IDENTITY_MAPPING_SAVED', 'promotion lead can review and save a fingerprint employee mapping');

const workerMappingDenied = await rpc('save_attendance_source_identity_mapping', worker.token, {
  p_source_system: 'fingerprint_excel',
  p_source_employee_key: 'FP-WORKER-DENIED',
  p_employee_uuid: unlinkedEmployee.data.employee_uuid,
  p_reason: '권한 차단 검증',
});
equal(workerMappingDenied.data?.code, 'FORBIDDEN', 'general worker cannot alter external attendance identity mappings');

const evidenceAfterMapping = await rpc('get_attendance_external_evidence', lead.token, {
  p_work_date: workDate,
});
const remappedFingerprintRow = evidenceAfterMapping.data.rows.find(row => row.source_employee_key === 'FP-UNMAPPED-001');
equal(remappedFingerprintRow?.employee_uuid, unlinkedEmployee.data.employee_uuid, 'reviewed mapping resolves prior immutable evidence without rewriting raw row');
equal(
  sql(`select employee_uuid_at_import is null from public.attendance_external_evidence where id='${remappedFingerprintRow.id}'::uuid`),
  't',
  'late identity mapping does not rewrite employee_uuid_at_import on raw evidence',
);
const confirmationAfterMapping = await rpc('get_attendance_confirmation_status', lead.token, { p_work_date: workDate });
check(
  !confirmationAfterMapping.data?.blockers?.some(item => item.type === 'external_identity_unmatched'),
  'confirmation blocker uses the reviewed mapping instead of stale import-time unmatched state',
);
check(
  !confirmationAfterMapping.data?.blockers?.some(item => item.type === 'fingerprint_missing' && item.employee_uuid === unlinkedEmployee.data.employee_uuid),
  'late-mapped fingerprint evidence is associated with the mapped employee for confirmation comparison without reimport',
);

const adminRoster = await rpc('get_attendance_admin_today', admin.token, {});
check(adminRoster.ok && Array.isArray(adminRoster.data?.rows), 'operations manager can load Employee-based attendance roster');
const unlinkedRow = adminRoster.data.rows.find(row => row.employee_uuid === unlinkedEmployee.data.employee_uuid);
check(Boolean(unlinkedRow), 'attendance roster includes attendance-required Employee before account linking');
equal(unlinkedRow?.account_linked, false, 'unlinked attendance-required Employee is explicitly marked as not linked');
check(!adminRoster.data.rows.some(row => row.employee_uuid === noAttendance.employeeUuid), 'attendance roster excludes attendance_required=false Employee');
check(!adminRoster.data.rows.some(row => row.employee_uuid === executive.employeeUuid), 'attendance roster excludes operations manager');
check(!adminRoster.data.rows.some(row => row.employee_uuid === ceo.employeeUuid), 'attendance roster excludes CEO');
const workerRow = adminRoster.data.rows.find(row => row.employee_uuid === worker.employeeUuid);
equal(workerRow?.clock_in?.status, 'corrected', 'admin roster shows corrected effective clock-in');
equal(workerRow?.clock_out?.status, 'correction_invalidated', 'admin roster shows latest invalidated clock-out state');

const archiveTarget = await createLinkedEmployee({
  email: 'attendance-archive@example.test', name: '근태 퇴사 테스트 직원', role: 'general_worker', attendanceRequired: true,
});
const archiveResult = await rpc('archive_employee', admin.token, {
  p_employee_uuid: archiveTarget.employeeUuid, p_reason: '근태 대상 제외 검증',
});
equal(archiveResult.data?.code, 'EMPLOYEE_DELETED', 'operations manager archives attendance subject');
const rosterAfterArchive = await rpc('get_attendance_admin_today', admin.token, {});
check(!rosterAfterArchive.data.rows.some(row => row.employee_uuid === archiveTarget.employeeUuid), 'archived/departed Employee disappears from attendance roster');
const archivedRecord = await rpc('record_attendance_event', archiveTarget.token, {
  p_event_type: 'clock_in', p_latitude: officeLat, p_longitude: officeLong, p_accuracy_m: 10,
});
check(archivedRecord.data?.code !== 'ATTENDANCE_RECORDED', 'archived/departed Employee cannot record new attendance');

console.log(`Attendance Auth/Data API assertions passed: ${assertions}`);
