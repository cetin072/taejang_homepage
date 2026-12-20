import * as Location from 'expo-location';

export const MAX_ACCEPTABLE_ACCURACY_M = 80;
const IMPROVEMENT_NOTICE_MS = 6000;
const FINAL_TIMEOUT_MS = 14000;

export type AttendanceLocationFailureCode =
  | 'PERMISSION_DENIED'
  | 'POSITION_UNAVAILABLE'
  | 'LOCATION_UNCERTAIN'
  | 'TIMEOUT';

export class AttendanceLocationError extends Error {
  code: AttendanceLocationFailureCode;

  constructor(
    code: AttendanceLocationFailureCode,
    message: string,
    readonly settings?: 'app' | 'device',
    readonly canRequestPermission = false,
  ) {
    super(message);
    this.name = 'AttendanceLocationError';
    this.code = code;
  }
}

export type AttendancePosition = {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
};

function normalizePosition(location: Location.LocationObject, startedAt: number): AttendancePosition | null {
  const { latitude, longitude, accuracy } = location.coords;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90
    || !Number.isFinite(longitude) || Math.abs(longitude) > 180
    || accuracy === null || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 5000
    || !Number.isFinite(location.timestamp) || location.timestamp < startedAt - 1000) return null;
  return {
    latitude,
    longitude,
    accuracy,
    timestamp: location.timestamp,
  };
}

export async function getAttendanceLocationBlocker(requestPermission = false): Promise<AttendanceLocationError | null> {
  try {
    if (!await Location.hasServicesEnabledAsync()) {
      return new AttendanceLocationError('POSITION_UNAVAILABLE', '휴대폰 설정에서 위치를 켜 주세요.', 'device');
    }
    let permission = await Location.getForegroundPermissionsAsync();
    if (requestPermission && !permission.granted && permission.canAskAgain) {
      permission = await Location.requestForegroundPermissionsAsync();
    }
    if (!permission.granted) {
      return new AttendanceLocationError(
        'PERMISSION_DENIED', '앱에서 위치를 사용할 수 있도록 허용해 주세요.', 'app', permission.canAskAgain,
      );
    }
    if (permission.android?.accuracy === 'coarse' || permission.ios?.accuracy === 'reduced') {
      return new AttendanceLocationError('LOCATION_UNCERTAIN', '앱의 위치 권한에서 ‘정확한 위치’를 켜 주세요.', 'app');
    }
    return null;
  } catch {
    return new AttendanceLocationError('PERMISSION_DENIED', '위치 설정을 확인하지 못했습니다. 다시 확인해 주세요.');
  }
}

export async function getBestAttendancePosition(options: {
  onStage?: (stage: 'locating' | 'improving', accuracy?: number) => void;
  requestPermission?: boolean;
} = {}): Promise<AttendancePosition> {
  const blocker = await getAttendanceLocationBlocker(options.requestPermission ?? true);
  if (blocker) throw blocker;

  options.onStage?.('locating');
  const startedAt = Date.now();

  return new Promise<AttendancePosition>((resolve, reject) => {
    let settled = false;
    let best: AttendancePosition | null = null;
    let subscription: Location.LocationSubscription | null = null;
    let watchFailed = false;
    let retry: 'idle' | 'pending' | 'finished' = 'idle';

    const cleanup = () => {
      clearTimeout(improvementTimer);
      clearTimeout(finalTimer);
      subscription?.remove();
    };

    const finish = (position: AttendancePosition) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(position);
    };

    const fail = (error: AttendanceLocationError) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const accept = (location: Location.LocationObject) => {
      if (settled) return;
      const next = normalizePosition(location, startedAt);
      if (!next) return;
      if (!best || next.accuracy < best.accuracy) best = next;
      if (next.accuracy <= MAX_ACCEPTABLE_ACCURACY_M) finish(next);
      else options.onStage?.('improving', best.accuracy);
    };

    const finishAfterWatchFailure = () => {
      if (settled || !watchFailed || retry !== 'finished') return;
      if (best) finish(best);
      else fail(new AttendanceLocationError('POSITION_UNAVAILABLE', '휴대폰에서 현재 위치를 받지 못했습니다.'));
    };

    const retryCurrentPosition = () => {
      if (settled || retry !== 'idle') return;
      retry = 'pending';
      // A failed or slow subscription can still be recovered by asking for one fresh fix.
      void Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        timeInterval: 0,
        mayShowUserSettingsDialog: false,
      }).then(accept, () => undefined).finally(() => {
        retry = 'finished';
        finishAfterWatchFailure();
      });
    };

    const onWatchFailure = () => {
      watchFailed = true;
      retryCurrentPosition();
      finishAfterWatchFailure();
    };

    const improvementTimer = setTimeout(() => {
      if (settled) return;
      options.onStage?.('improving', best?.accuracy);
      retryCurrentPosition();
    }, IMPROVEMENT_NOTICE_MS);

    const finalTimer = setTimeout(() => {
      if (best) finish(best);
      else fail(new AttendanceLocationError('TIMEOUT', '현재 위치를 확인하지 못했습니다.'));
    }, FINAL_TIMEOUT_MS);

    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Highest,
        timeInterval: 800,
        distanceInterval: 0,
        mayShowUserSettingsDialog: true,
      },
      accept,
      onWatchFailure,
    ).then(nextSubscription => {
      subscription = nextSubscription;
      if (settled) subscription.remove();
    }).catch(onWatchFailure);
  });
}
