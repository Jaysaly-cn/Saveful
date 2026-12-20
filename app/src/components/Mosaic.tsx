// Up to 3 covers of a shared collection, side by side.
import { Ionicons } from '@expo/vector-icons';
import { Image, View } from 'react-native';

import { mediaUrl } from '../lib/api';
import { useTheme } from '../lib/theme';

/** 1-3 covers as a mosaic. */
export function Mosaic({ covers, height }: { covers: string[]; height: number }) {
  const { c } = useTheme();
  const img = (u: string, style: object) => <Image key={u} source={{ uri: mediaUrl(u) }} style={[{ backgroundColor: c.fill }, style]} />;
  if (covers.length === 0) {
    return <View style={{ height, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="albums" size={32} color={c.faint} /></View>;
  }
  if (covers.length === 1) return img(covers[0], { height, width: '100%' });
  if (covers.length === 2) {
    return <View style={{ height, flexDirection: 'row', gap: 2 }}>{covers.map((u) => img(u, { flex: 1 }))}</View>;
  }
  return (
    <View style={{ height, flexDirection: 'row', gap: 2 }}>
      {img(covers[0], { flex: 1.4 })}
      <View style={{ flex: 1, gap: 2 }}>{covers.slice(1, 3).map((u) => img(u, { flex: 1 }))}</View>
    </View>
  );
}
