import type { AppStateStatus } from 'react-native';

type AppStateSource = {
  currentState: AppStateStatus | null;
  addEventListener(event: 'change', listener: (next: AppStateStatus) => void): { remove(): void };
};

export function watchAuthForeground(
  source: AppStateSource,
  { start, stop, refresh }: { start(): void; stop(): void; refresh(): void },
) {
  let previous = source.currentState;
  // The caller just restored the session with getSession(). Do not force a
  // second network refresh during cold launch, even if AppState starts null.
  if (previous === 'active') start();
  return source.addEventListener('change', state => {
    if (state === previous) return;
    const prior = previous;
    previous = state;
    if (state !== 'active') {
      stop();
      return;
    }
    start();
    if (prior === 'background' || prior === 'inactive') refresh();
  });
}
