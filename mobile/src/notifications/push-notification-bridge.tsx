import { useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';

import { noticeDeepLinkPath } from '@/src/features/notices/notice-api';
import { scheduleDeepLinkPath } from '@/src/features/schedules/schedule-api';
import { registerCurrentPushDevice } from './push-registration';
import { isQaApp } from '@/src/platform/app-variant';
import { usePlatform } from '@/src/providers/platform-provider';

function deepLinkPathFromResponse(response: Notifications.NotificationResponse | null) {
  const data = response?.notification.request.content.data as {
    target?: unknown;
    eventId?: unknown;
    noticeId?: unknown;
    scheduleId?: unknown;
  } | undefined;
  if (data?.target === 'team' && !isQaApp && typeof data.eventId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.eventId)) {
    return { pathname: '/team' as const, params: { alert: data.eventId } };
  }
  if (data?.target === 'attendance') return '/' as const;
  if (data?.target === 'notice' && typeof data.noticeId === 'string' && data.noticeId) return noticeDeepLinkPath(data.noticeId);
  if (data?.target === 'schedule' && typeof data.scheduleId === 'string' && data.scheduleId) return scheduleDeepLinkPath(data.scheduleId);
  return null;
}

export function PushNotificationBridge() {
  const router = useRouter();
  const { client, session } = usePlatform();
  const opened = useRef(new Set<string>());

  useEffect(() => {
    if (!client || !session || isQaApp) return;
    void registerCurrentPushDevice(client, { requestPermission: false }).catch(() => undefined);
    const tokenSubscription = Notifications.addPushTokenListener(() => {
      void registerCurrentPushDevice(client, { requestPermission: false }).catch(() => undefined);
    });
    return () => tokenSubscription.remove();
  }, [client, session?.access_token]);

  useEffect(() => {
    const open = async (response: Notifications.NotificationResponse | null) => {
      if (!session) return; // Preserve the native pending response through login.
      const path = deepLinkPathFromResponse(response);
      if (!path) return;
      const key = [session.user.id, response?.notification.request.identifier, response?.actionIdentifier].join(':');
      if (opened.current.has(key)) return;
      opened.current.add(key);
      router.push(path);
      await Notifications.clearLastNotificationResponseAsync();
    };

    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener(response => {
      void open(response);
    });
    return () => subscription.remove();
  }, [router, session?.user.id]);

  return null;
}
