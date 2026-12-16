import * as Linking from 'expo-linking';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

const CHANNELS = [
  {
    label: '태장 홈페이지',
    url: 'https://taejang.co.kr',
    icon: require('../../../assets/taejang-favicon.png'),
  },
  {
    label: '공식 블로그',
    url: 'https://blog.naver.com/taejang-official',
    icon: require('../../../assets/naver-blog.png'),
  },
  {
    label: '공식 유튜브',
    url: 'https://youtube.com/@taejangofficial',
    icon: require('../../../assets/youtube.png'),
  },
] as const;

export function OfficialChannelsFooter() {
  return (
    <View style={styles.wrap}>
      <View style={styles.links}>
        {CHANNELS.map(channel => (
          <Pressable
            key={channel.url}
            accessibilityRole="link"
            accessibilityLabel={`${channel.label} 열기`}
            onPress={() => void Linking.openURL(channel.url)}
            style={({ pressed }) => [styles.item, pressed ? styles.pressed : null]}
          >
            <View style={styles.iconFrame}>
              <Image source={channel.icon} style={styles.icon} resizeMode="contain" />
            </View>
            <Text style={styles.label}>{channel.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingTop: 12, paddingBottom: 2 },
  links: { width: '100%', maxWidth: 390, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  item: { flexGrow: 1, flexBasis: 80, maxWidth: '100%', alignItems: 'center', gap: 8 },
  pressed: { opacity: 0.7 },
  iconFrame: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#d9ded9',
    overflow: 'hidden',
  },
  icon: { width: 48, height: 48 },
  label: { color: '#465c50', fontSize: 14, fontWeight: '800', textAlign: 'center' },
});