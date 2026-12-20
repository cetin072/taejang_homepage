const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function attendanceNotificationAction({
  granted, canAskAgain, channelBlocked, lastPromptAt, now,
}: {
  granted: boolean;
  canAskAgain: boolean;
  channelBlocked: boolean;
  lastPromptAt: string | null;
  now: number;
}) {
  if (granted && !channelBlocked) return null;
  const last = Number(lastPromptAt);
  if (last > 0 && last <= now && now - last < WEEK_MS) return null;
  return !granted && canAskAgain ? 'request' : 'settings';
}
