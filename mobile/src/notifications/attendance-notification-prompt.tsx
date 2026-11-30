import { useFocusEffect } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useCallback, useRef } from 'react';
import { Alert, AppState, Linking, Platform } from 'react-native';

import { secureSessionStorage } from '@/src/platform/secure-storage';
import { usePlatform } from '@/src/providers/platform-provider';
import { attendanceNotificationAction } from './attendance-notification-policy';
import { nativeNotificationFoundation } from './native-notifications';
import { pushDeviceConfiguration, pushRegistrationMessage, registerCurrentPushDevice } from './push-registration';

const PROMPT_KEY = 'taejang.mobile.attendance-notification-prompt.v1';

export function AttendanceNotificationPrompt() {
  const { client, session } = usePlatform();
  const userId = session?.user.id;
  const busy = useRef(false);
  const returningFromSettings = useRef(false);

  useFocusEffect(useCallback(() => {
    if (!client || !userId || Platform.OS !== 'android' || pushDeviceConfiguration().status !== 'ready') return;
    let focused = true;

    async function check() {
      if (!client || !focused || AppState.currentState !== 'active' || busy.current) return;
      busy.current = true;
      try {
        const [permission, channel, lastPromptAt] = await Promise.all([
          Notifications.getPermissionsAsync(),
          Notifications.getNotificationChannelAsync(nativeNotificationFoundation.channelId),
          secureSessionStorage.getItem(PROMPT_KEY),
        ]);
        if (!focused || AppState.currentState !== 'active') return;
        const channelBlocked = channel?.importance === Notifications.AndroidImportance.NONE;
        if (returningFromSettings.current) {
          returningFromSettings.current = false;
          if (permission.granted && !channelBlocked) {
            const { data } = await client.auth.getSession();
            if (focused && data.session?.user.id === userId) await registerCurrentPushDevice(client, { requestPermission: false });
          }
          return;
        }

        const now = Date.now();
        const action = attendanceNotificationAction({ ...permission, channelBlocked, lastPromptAt, now });
        if (!action) return;
        const { data } = await client.auth.getSession();
        if (!focused || AppState.currentState !== 'active' || data.session?.user.id !== userId) return;
        await secureSessionStorage.setItem(PROMPT_KEY, String(now));
        if (!focused || AppState.currentState !== 'active') return;

        async function enable() {
          if (!client || !focused) return;
          const { data: current } = await client.auth.getSession();
          if (!focused || current.session?.user.id !== userId) return;
          if (action === 'settings') {
            returningFromSettings.current = true;
            try {
              await Linking.openSettings();
            } catch {
              returningFromSettings.current = false;
              throw new Error('Notification settings could not be opened');
            }
            return;
          }
          const result = await registerCurrentPushDevice(client, { requestPermission: true });
          if (focused && !['registered', 'permission_required', 'session_required'].includes(result.status)) {
            Alert.alert('알림 설정', pushRegistrationMessage(result.status));
          }
        }

        Alert.alert(
          '출퇴근 알림을 켤까요?',
          action === 'settings'
            ? '휴대폰 설정에서 태장 앱 알림과 ‘태장 중요공지’를 켜주세요. 알림을 켜지 않아도 출퇴근할 수 있어요.'
            : '출근이나 퇴근 기록을 잊었을 때 알려드려요. 알림을 켜지 않아도 출퇴근할 수 있어요.',
          [
            { text: '나중에', style: 'cancel' },
            {
              text: action === 'settings' ? '설정 열기' : '알림 켜기',
              onPress: () => void enable().catch(() => {
                if (focused) Alert.alert('알림 설정', '알림 설정을 완료하지 못했어요. 앱의 설정 메뉴에서 다시 시도해주세요.');
              }),
            },
          ],
          { cancelable: true },
        );
      } finally {
        busy.current = false;
      }
    }

    // Run only on the active, signed-in attendance home; never during login or signup.
    const initial = setTimeout(() => void check().catch(() => undefined), 500);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void check().catch(() => undefined);
    });
    return () => {
      focused = false;
      clearTimeout(initial);
      subscription.remove();
    };
  }, [client, userId]));

  return null;
}
