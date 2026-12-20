import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

let pending: Promise<number | null> | undefined;

export function getAvailablePlayVersion() {
  if (Platform.OS !== 'android') return Promise.resolve(null);
  if (!pending) {
    pending = new Promise<number | null>(resolve => {
      const timeout = setTimeout(() => resolve(null), 5000);
      Promise.resolve().then(() => {
        const native = requireOptionalNativeModule<{ getAvailableVersionCode(): Promise<number | null> }>('TaejangPlayUpdate');
        return native?.getAvailableVersionCode();
      }).then(code => {
        resolve(typeof code === 'number' && Number.isSafeInteger(code) && code > 0 ? code : null);
      }, () => resolve(null)).finally(() => clearTimeout(timeout));
    }).finally(() => { pending = undefined; });
  }
  return pending;
}
