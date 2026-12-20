import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';

import { Card, Entry, Frame, mediaUrl } from '../lib/api';
import { planKey, proofItem } from '../lib/planSources';
import { useSavedEntries } from '../lib/savedStorage';
import { SavedEntryEditor } from './SavedEntryEditor';
import { router } from 'expo-router';
import { font, useTheme } from '../lib/theme';

export function previewOf(card: Card, entry: Entry) {
  if (card.depth !== 'caption' && entry.source === 'video' && entry.t) {
    return card.frames.find(f => f.t === entry.t && f.start_s === entry.start_s)?.url;
  }
  return card.video.thumbnail_url;
}

export function Preview({ path, size = 56 }: { path?: string | null; size?: number }) {
  const { c } = useTheme();
  const [broken, setBroken] = useState<string>();
  if (!path || path === broken) return null;
  return <Image source={{ uri: mediaUrl(path) }} onError={() => setBroken(path)}
    style={{ width: size, height: size, backgroundColor: c.fill, borderRadius: 14 }} />;
}

/** The frame exactly as captured: its own width:height (saved with the frame), never cropped or padded. */
function frameBox(f?: Frame) {
  const ratio = f?.width && f?.height ? f.width / f.height : 16 / 9;
  return ratio >= 1 ? { width: '100%' as const, aspectRatio: ratio }
    : { width: Math.round(420 * ratio), height: 420, alignSelf: 'center' as const };
}

export function VideoFrames({ card, initial, exactOnly }: { card: Card; initial?: Frame; exactOnly?: boolean }) {
  const { c } = useTheme();
  const [selected, setSelected] = useState<number>();
  const [saving, setSaving] = useState(false);
  const { entries } = useSavedEntries();
  const [missing, setMissing] = useState<string[]>([]);
  if (exactOnly && initial && missing.includes(initial.url)) {
    return <Text style={{ ...font.sub, marginTop: 10, color: c.warn }}>Frame at {initial.t} could not be loaded.</Text>;
  }
  const frames = exactOnly && initial ? [initial] : card.depth === 'caption' ? [] : card.frames.filter(f => !missing.includes(f.url));
  const current = frames.find(f => f.id === (selected ?? initial?.id)) ?? frames[0];
  const item = current ? proofItem(card, 'f' + card.frames.indexOf(current)) : null;
  const saved = item && entries?.some(entry => planKey(entry.source) === planKey(item));
  const path = current?.url || card.video.thumbnail_url;
  if (!path || missing.includes(path)) return null;
  return (
    <View style={{ gap: 8, marginTop: 14 }}>
      <Image source={{ uri: mediaUrl(path) }} resizeMode="contain"
        accessibilityLabel={current?.caption || (current ? 'Video frame' : 'Video cover')}
        onError={() => setMissing(list => [...list, path])}
        style={[{ borderRadius: 18 }, frameBox(current)]} />
      {current && (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
          <Ionicons name="scan-outline" size={17} color={c.accent} />
          <Text style={{ ...font.sub, flex: 1, color: c.sub }}>
            <Text style={{ fontWeight: '700', color: c.accent }}>Frame {current.t}  </Text>
            {current.reading?.trim() || current.caption}
          </Text>
          {item && <Pressable accessibilityRole="button" hitSlop={8}
            accessibilityLabel={saved ? 'View saved entries' : 'Save frame as entry'}
            onPress={() => saved ? router.navigate({ pathname: '/', params: { view: 'saved', nonce: String(Date.now()) } }) : setSaving(true)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 }}>
            <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={17} color={c.accent} />
            <Text style={{ ...font.sub, color: c.accent, fontWeight: '600' }}>{saved ? 'Saved' : 'Save'}</Text>
          </Pressable>}
        </View>
      )}
      {saving && item && <SavedEntryEditor source={item} card={card} onClose={() => setSaving(false)}
        onSaved={() => setSaving(false)} />}
      {frames.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {frames.map(f => (
            <Pressable key={f.id} accessibilityRole="button" accessibilityLabel={`View frame at ${f.t}`}
              accessibilityState={{ selected: f === current }} onPress={() => setSelected(f.id)}
              style={{ padding: 2, borderRadius: 14, borderWidth: 2, borderColor: f === current ? c.accent : 'transparent' }}>
              <Image source={{ uri: mediaUrl(f.url) }} style={{ width: f.width && f.height ? Math.round(50 * f.width / f.height) : 74, height: 50, borderRadius: 10, backgroundColor: c.fill }} />
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
