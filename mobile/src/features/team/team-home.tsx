import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text } from 'react-native';

import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import { type Inbox, loadInbox } from './desk';

export function TeamHome({ client }: { client: PlatformSupabaseClient }) {
  const router = useRouter();
  const [summary, setSummary] = useState<Inbox | null>(null);

  useFocusEffect(useCallback(() => {
    let request = 0;
    let state = AppState.currentState;
    const refresh = async () => {
      const token = ++request;
      try {
        const inbox = await loadInbox(client);
        if (request === token) setSummary(inbox);
      } catch {
        if (request === token) setSummary(null);
      }
    };
    if (state === 'active') void refresh();
    const subscription = AppState.addEventListener('change', next => {
      if (next === state) return;
      state = next;
      if (next === 'active') void refresh();
      else {
        request++;
        setSummary(null);
      }
    });
    return () => {
      request++;
      subscription.remove();
      setSummary(null);
    };
  }, [client]));

  if (!summary) return null;
  const action = `처리할 일 ${summary.action}건`;
  const late = [
    summary.purchases && '구매 승인 '+summary.purchases+'건',
    summary.decisions && '결정·검토 '+summary.decisions+'건',
    summary.fresh && '인수 대기 '+summary.fresh+'건',
    summary.today && '오늘 마감 '+summary.today+'건',
    summary.late && '기한 초과 '+summary.late+'건',
  ].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={['팀 업무', action, late, '열기'].filter(Boolean).join(', ')}
      onPress={() => router.push('/team')}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <Text style={styles.title}>팀 업무</Text>
      <Text style={styles.detail}>{action}</Text>
      {late ? <Text style={styles.late}>{late}</Text> : null}
      <Text style={styles.open}>열기 ›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 64, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    gap: 8, paddingVertical: 14, paddingHorizontal: 18, borderRadius: 20, backgroundColor: '#173f31',
  },
  pressed: { opacity: 0.86 },
  title: { color: '#ffffff', fontWeight: '900', fontSize: 19 },
  detail: { color: '#e1f2e7', fontWeight: '700', fontSize: 15 },
  late: { color: '#ffda99', fontWeight: '800', fontSize: 15 },
  open: { color: '#ffffff', marginLeft: 'auto', fontWeight: '800', fontSize: 15 },
});
