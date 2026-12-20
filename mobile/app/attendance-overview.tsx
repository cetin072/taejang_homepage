import { screenStyles } from '@/src/features/common/screen';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { groups, loadOverview, states, type Overview, type Status } from '@/src/features/attendance/overview';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import { usePlatform } from '@/src/providers/platform-provider';

export default function AttendanceOverview() {
  const { client, phase, session } = usePlatform();
  const router = useRouter();
  const inset = useSafeAreaInsets();
  return <View style={[s.page, { paddingTop: inset.top, paddingBottom: inset.bottom }]}>
    <View style={s.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="직원 홈으로" style={s.button}
        onPress={() => router.canGoBack() ? router.back() : router.replace('/')}>
        <Text style={s.action}>‹ 홈</Text>
      </Pressable>
      <Text accessibilityRole="header" style={s.title}>직원 근태 현황</Text>
    </View>
    {phase === 'ready' && session && client
      ? <Today key={session.user.id} client={client} />
      : <Text accessibilityRole="alert" style={s.message}>로그인 후 확인해 주세요.</Text>}
  </View>;
}

function Today({ client }: { client: PlatformSupabaseClient }) {
  const [data, setData] = useState<Overview | 'failed' | 'denied' | null>(null);
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const retry = useRef<() => void>(() => {});

  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setTimeout>;
    let sequence = 0;
    let active = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    const clear = () => {
      sequence++;
      clearTimeout(timer);
      setData(null);
      setQuery('');
      setBusy(false);
    };
    const refresh = async () => {
      if (!active) return;
      clearTimeout(timer);
      const request = ++sequence;
      setBusy(true);
      try {
        const result = await loadOverview(client);
        if (sequence !== request) return;
        setData(result ?? 'denied');
        if (result) timer = setTimeout(refresh, result.refreshMs);
        else setQuery('');
      } catch {
        if (sequence === request) setData('failed');
      } finally {
        if (sequence === request) setBusy(false);
      }
    };
    retry.current = refresh;
    void refresh();
    const subscription = AppState.addEventListener('change', next => {
      if (active === (next === 'active')) return;
      active = next === 'active';
      if (active) void refresh();
      else clear();
    });
    return () => {
      active = false;
      subscription.remove();
      clear();
    };
  }, [client]));

  if (data === 'denied') return <Text accessibilityRole="alert" style={s.message}>이 계정은 출근부를 조회할 수 없습니다.</Text>;
  const reload = <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }}
    disabled={busy} style={s.button} onPress={() => retry.current()}>
    <Text style={s.action}>{busy ? '조회 중…' : data === 'failed' ? '다시 시도' : '새로고침'}</Text>
  </Pressable>;
  if (!data || data === 'failed') return <View style={s.content}>
    <Text accessibilityLiveRegion="polite" style={s.body}>
      {data === 'failed' ? '근태 현황을 불러오지 못했습니다.' : '오늘 근태를 확인하고 있습니다.'}
    </Text>
    {data === 'failed' && reload}
  </View>;

  const rows = data.rows.filter(row => (filter === 'all' || filter === row.state) && row.name.includes(query.trim()));
  const filters = { all: '전체', ...states };
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
    <View style={s.line}>
      <Text style={s.body}>{data.day.slice(5).replace('-', '/')} · {data.asOf} 기준</Text>
      {reload}
    </View>
    <View style={s.options}>
      {(Object.keys(filters) as (keyof typeof filters)[]).map(key => {
        const count = key === 'all' ? data.rows.length : data.rows.filter(row => row.state === key).length;
        if (!count && filter !== key && ['off', 'absent', 'waiting', 'review'].includes(key)) return null;
        const selected = filter === key;
        return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={filters[key]+' '+count+'명'}
          onPress={() => setFilter(key)} style={[s.chip, selected && s.selected]}>
          <Text style={[s.action, key === 'missing' && count > 0 && s.alert, selected && s.white]}>
            {selected ? '✓ ' : ''}{filters[key]} {count}명
          </Text>
        </Pressable>;
      })}
    </View>
    <Text style={s.hint}>출근 예정 시각에서 5분이 지나도 기록이 없으면 미출근으로 표시합니다.</Text>
    <TextInput value={query} onChangeText={setQuery} accessibilityLabel="직원 이름 검색"
      placeholder="직원 이름 검색" placeholderTextColor="#56665e" autoCorrect={false} style={s.search} />
    <Text accessibilityLiveRegion="polite" style={s.body}>{filters[filter]} · {rows.length}명{query.trim() ? ' 검색됨' : ''}</Text>
    {!rows.length && <Text style={s.body}>{data.rows.length ? '조건에 맞는 직원이 없습니다.' : '오늘 근태 대상자가 없습니다.'}</Text>}
    {Object.entries(groups).map(([key, label]) => {
      const members = rows.filter(row => row.group === key);
      if (!members.length) return null;
      return <View key={key} style={s.section}>
        <Text style={s.heading} accessibilityRole="header">{label} · {members.length}명</Text>
        {members.map((row, i) => <View accessible key={i} style={s.member}>
          <View style={s.line}>
            <Text style={s.name}>{row.name}</Text>
            <Text style={[s.action, (row.state === 'missing' || row.state === 'review') && s.alert]}>
              {states[row.state]}
            </Text>
          </View>
          {!!row.times && <Text style={s.body}>{row.times}</Text>}
        </View>)}
      </View>;
    })}
  </ScrollView>;
}

const s = StyleSheet.create({
  page: screenStyles.page,
  header: { backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', paddingHorizontal: 14, gap: 8 },
  title: { maxWidth: '100%', fontSize: 21, fontWeight: '900', color: '#173f31' },
  message: { padding: 24, fontSize: 17, color: '#263a33' },
  content: { gap: 14, paddingHorizontal: 16, paddingBottom: 32, paddingTop: 8 },
  line: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, justifyContent: 'center', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: 16, borderWidth: 1, borderColor: '#c5d5cc', backgroundColor: '#fff' },
  selected: { backgroundColor: '#173f31', borderColor: '#173f31' },
  button: { maxWidth: '100%', minHeight: 48, minWidth: 48, padding: 8, justifyContent: 'center' },
  action: { maxWidth: '100%', color: '#165539', fontWeight: '800', fontSize: 16 },
  alert: { color: '#a13918' },
  white: { color: '#fff' },
  hint: { color: '#485b51', fontSize: 15, lineHeight: 22 },
  search: { backgroundColor: '#fff', borderRadius: 12, minHeight: 50, paddingHorizontal: 14,
    fontSize: 17, color: '#1e3229', borderWidth: 1, borderColor: '#9fb3a7' },
  section: { borderRadius: 18, backgroundColor: '#fff', overflow: 'hidden' },
  heading: { backgroundColor: '#dfeee5', color: '#173f31', padding: 14, fontWeight: '800', fontSize: 17 },
  member: { padding: 14, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#dfe7e2' },
  name: { maxWidth: '100%', color: '#142d22', fontWeight: '800', fontSize: 18 },
  body: { color: '#354b40', fontSize: 16 },
});
