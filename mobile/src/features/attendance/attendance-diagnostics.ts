import { secureSessionStorage } from '@/src/platform/secure-storage';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import type { AttendanceEventType } from './attendance-api';

const reasons = [
  'READ_FAILED', 'UNCONFIRMED', 'PERMISSION_DENIED', 'LOCATION_DISABLED', 'POSITION_UNAVAILABLE',
  'TIMEOUT', 'LOCATION_UNCERTAIN', 'INVALID_LOCATION', 'OUTSIDE_GEOFENCE',
  'ATTENDANCE_LOCATION_UNAVAILABLE', 'FIELD_WORK_OUTSIDE_WINDOW', 'EXCEPTION_FAILED', 'OTHER',
];
type Report = { action: AttendanceEventType | 'lookup'; reason: string; attempted_at: string };

// Serialize secure-store updates across foreground refreshes and screen remounts.
// Never await telemetry on the attendance path or replay a clock action.
let pending = Promise.resolve();
export function syncAttendanceDiagnostics(
  client: PlatformSupabaseClient, owner: string,
  action?: Report['action'], code?: string,
) {
  const key = 'attendance-failures-' + owner;
  const attempt = new Date().toISOString();
  pending = pending.then(async () => {
    const saved = await secureSessionStorage.getItem(key);
    let parsed: unknown;
    try { parsed = JSON.parse(saved || '[]'); } catch { parsed = []; }
    const reports: Report[] = [];
    if (Array.isArray(parsed)) {
      for (const row of parsed) {
        if (!['clock_in', 'clock_out', 'lookup'].includes(row?.action) || !reasons.includes(row.reason)
          || typeof row.attempted_at !== 'string' || !(Math.abs(Date.now() - Date.parse(row.attempted_at)) < 48 * 3600000)) continue;
        reports.push({ action: row.action, reason: row.reason, attempted_at: row.attempted_at });
      }
    }
    if (action) {
      reports.push({ action, reason: code && reasons.includes(code) ? code : 'OTHER', attempted_at: attempt });
      reports.splice(0, Math.max(0, reports.length - 8));
      await secureSessionStorage.setItem(key, JSON.stringify(reports));
    }
    if (!reports.length) {
      if (saved) await secureSessionStorage.removeItem(key);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const { data, error } = await client.rpc('report_attendance_app_failures', {
        p_owner: owner, p_reports: reports,
      }).abortSignal(controller.signal);
      if (!error && data === true) await secureSessionStorage.removeItem(key);
    } finally {
      clearTimeout(timer);
    }
  }).catch(() => { /* Best effort. Retry saved diagnostics on the next successful read. */ });
  return pending;
}
