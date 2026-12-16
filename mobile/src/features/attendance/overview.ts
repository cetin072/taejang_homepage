import type { PlatformSupabaseClient } from '@/src/platform/supabase';

export const groups = {
  remote: '자택근무', full_day: '종일근무', morning: '오전반', afternoon: '오후반', unassigned: '근무반 미지정',
};
export const states = {
  working: '근무 중', missing: '미출근', finished: '퇴근', leave: '연차·유급휴가',
  waiting: '출근 대기', review: '확인 필요', off: '휴무', absent: '결근',
};
export type Status = keyof typeof states;
export type Entry = {
  name: string; group: keyof typeof groups; state: Status; times: string;
};
export type Overview = { day: string; asOf: string; refreshMs: number; rows: Entry[] };

function kst(value: string) {
  return new Date(Date.parse(value) + 9 * 3600000).toISOString();
}

function entry(row: Record<string, unknown>): Entry {
  const { name, group, state, portion } = row;
  if (typeof name !== 'string' || !name.trim() || typeof group !== 'string' ||
      !Object.hasOwn(groups, group) || typeof state !== 'string' || !Object.hasOwn(states, state)) {
    throw new Error('INVALID_ROSTER');
  }
  const times = [
    portion === 'first_half' && '전반 반차', portion === 'second_half' && '후반 반차',
    ...(['start', 'in', 'out'] as const).map(key => {
      const value = row[key];
      if (value == null) return '';
      if (typeof value !== 'string') throw new Error('INVALID_TIME');
      return { start: '출근 예정 ', in: '출근 ', out: '퇴근 ' }[key] + kst(value).slice(11, 16);
    }),
  ].filter(Boolean).join(' · ');
  return { name, group: group as Entry['group'], state: state as Status, times };
}

export async function loadOverview(client: PlatformSupabaseClient): Promise<Overview | null> {
  const { data, error } = await client.rpc('get_staff_attendance_overview');
  if (error?.code === '42501') return null;
  if (error || !Array.isArray(data?.rows) || typeof data.as_of !== 'string' ||
      data.day !== kst(data.as_of).slice(0, 10)) throw new Error('OVERVIEW_UNAVAILABLE');
  const next = Date.parse(data.next_due_at) - Date.parse(data.as_of);
  return {
    day: data.day, asOf: kst(data.as_of).slice(11, 16),
    refreshMs: next > 0 ? Math.min(60000, Math.max(1000, next + 100)) : 60000,
    rows: data.rows.map(entry),
  };
}
