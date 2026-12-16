import { Pressable, StyleSheet, Text } from 'react-native';

// Content can grow vertically with the system font. Keep the action area usable
// even when a label is shorter than the minimum touch target.
export const screenStyles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f6f4ed' },
  scroll: { gap: 16, padding: 20, paddingBottom: 40 },
  back: { alignSelf: 'flex-start', maxWidth: '100%', minWidth: 48, minHeight: 48,
    justifyContent: 'center', paddingVertical: 8, paddingRight: 12 },
  backText: { color: '#24543e', fontSize: 17, fontWeight: '800' },
  title: { color: '#173f31', fontSize: 28, fontWeight: '900', lineHeight: 38 },
  card: { gap: 12, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: '#d7ded8', backgroundColor: '#fff' },
  primary: { minHeight: 54, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: '#173f31' },
  primaryText: { color: '#fff', fontSize: 17, fontWeight: '800', textAlign: 'center' },
});

const styles = StyleSheet.create({
  secondary: { backgroundColor: '#fff', borderColor: '#819b8c', borderWidth: 1 },
  secondaryText: { color: '#173f31' },
  pressed: { opacity: 0.8 },
  busy: { backgroundColor: '#485e51' },
});

export function ScreenButton({ title, onPress, busy = false, secondary = false }: {
  title: string; onPress: () => void; busy?: boolean; secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title}
    disabled={busy} accessibilityState={{ disabled: busy, busy }} onPress={onPress}
    style={({ pressed }) => [screenStyles.primary, secondary && styles.secondary, busy && styles.busy, pressed && styles.pressed]}>
    <Text style={[screenStyles.primaryText, secondary && !busy && styles.secondaryText]}>{title}</Text>
  </Pressable>;
}
