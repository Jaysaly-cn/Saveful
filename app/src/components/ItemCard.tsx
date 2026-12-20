import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';

import { Card, mediaUrl, TYPE_ICON } from '../lib/api';
import { fmtDuration, platformStyle } from '../lib/platform';
import { imageCandidates, saveStatus } from '../lib/saveStatus';
import { font, Palette, shadow, useStyles, useTheme } from '../lib/theme';
import { LinearGradient } from 'expo-linear-gradient';
import { IconName, PlatformTag, PressableScale } from './ui';

export const COVER_RATIO = 0.78;

const progress: Partial<Record<Card['status'], string>> = {
  queued: 'In queue', fetching: 'Getting video', analyzing: 'Finding moments',
};

export function videoTitle(card: Card) {
  return card.title.trim() || card.video.title?.trim() || 'Untitled video';
}

// A missing frame should never silently substitute a different moment.
/** cover: the card's own cover (progress, duration, source site). selected: undefined = normal;
 * true/false = picking mode, with a check circle on the cover. */
export function LibraryImage({ card, frame, time, width, height, cover = false, selected }: {
  card: Card; frame?: string | null; time?: string | null; width: number; height: number; cover?: boolean;
  selected?: boolean;
}) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [broken, setBroken] = useState<string[]>([]);
  const captionOnly = card.title_only || card.depth === 'caption' || card.status === 'partial';
  const candidates = imageCandidates(card, frame, time);
  const uri = candidates.map(mediaUrl).find(url => url && !broken.includes(url));
  const stage = cover && progress[card.status];
  const failed = cover && card.status === 'failed';
  const stamp = (!captionOnly && time) || (cover && fmtDuration(card.video.duration));
  return (
    <View style={[s.cover, { width, height }, selected && s.picked]}>
      {uri ? <Image key={uri} source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover"
        onError={() => setBroken(old => [...old, uri])} />
        : !stage && !failed && <>
          <LinearGradient pointerEvents="none" colors={[c.accentSoft, c.fill]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill} />
          <View style={[s.glyph, cover ? { width: 54, height: 54, borderRadius: 27 } : { width: 38, height: 38, borderRadius: 19 }]}>
            <Ionicons name={TYPE_ICON[card.type] as IconName || 'videocam-outline'} size={cover ? 26 : 19} color={c.accent} />
          </View>
        </>}
      {stage || failed ? (
        <View style={s.overlay}>
          {stage ? <ActivityIndicator color="#fff" /> : <Ionicons name="alert-circle-outline" size={26} color="#fff" />}
          <Text style={s.overlayText}>{stage || 'Analysis failed'}</Text>
        </View>
      ) : !!stamp && <View style={[s.stamp, { right: 7 }]}><Text style={s.time}>{stamp}</Text></View>}
      {cover && !!card.travel && !captionOnly && width >= 142 && <View style={[s.stamp, { left: 7, flexDirection: 'row', gap: 4, alignItems: 'center' }]}>
        <Ionicons name="map" color="white" size={12} />
        <Text style={s.time}>{card.travel.stops.length > 1 ? card.travel.stops.length + ' stops' : 'Trip'}</Text>
      </View>}
      {cover && !!card.recipes?.length && !captionOnly && width >= 142 && <View style={[s.stamp, { left: 7, flexDirection: 'row', gap: 4, alignItems: 'center' }]}>
        <Ionicons name="restaurant" color="white" size={12} />
        <Text style={s.time}>{card.recipes.length > 1 ? card.recipes.length + ' dishes' : 'Recipe'}</Text>
      </View>}
      {cover && <View style={s.site}><PlatformTag platform={card.video.platform} small onImage /></View>}
      {selected !== undefined && (
        <View style={[s.check, selected && { backgroundColor: c.accent, borderColor: c.accent }]}>
          {selected && <Ionicons name="checkmark" size={16} color="#fff" />}
        </View>
      )}
    </View>
  );
}

export function ItemCard({ card, width, compact, onPress, onLongPress, selected }: {
  card: Card; width: number; compact?: boolean; onPress: () => void; onLongPress?: () => void; selected?: boolean;
}) {
  const s = useStyles(styles);
  const review = card.collections.some(x => !x.confirmed);
  const author = card.video.author?.replace(/^@/, '');
  const source = platformStyle(card.video.platform).label;
  const labels = card.collections.map(x => x.name).join(', ');
  const byline = author ? (card.video.platform === 'web' ? author : '@' + author) : source;
  const status = saveStatus(card);
  const limited = status.kind === 'title' || status.kind === 'caption';
  return (
    <PressableScale onPress={onPress} onLongPress={onLongPress} delayLongPress={400} accessibilityLabel={videoTitle(card)}
      accessibilityHint={status.detail}
      accessibilityState={selected === undefined ? undefined : { selected }} style={{ width }}>
      <LibraryImage card={card} width={width} height={width * (compact ? 1.13 : COVER_RATIO)} cover selected={selected} />
      <Text style={compact ? s.compact : s.title} numberOfLines={compact ? 1 : 2}>{videoTitle(card)}</Text>
      {limited && <Text style={s.warning}>{status.label} · add file</Text>}
      {status.kind === 'failed' && <Text style={s.warning}>{card.video.platform === 'upload' ? 'Choose file again' : 'Open to retry'}</Text>}
      {status.kind === 'saved' && <Text numberOfLines={1} style={s.source}>Saved · Not analyzed</Text>}
      {(status.kind === 'timed' || status.kind === 'notes') &&
        <Text numberOfLines={1} style={review ? s.warning : s.source}>
          {review ? 'Review · ' : ''}{status.label}{!compact && ' · ' + (labels || byline)}{!!labels && !review && !compact && '  /  ' + byline}
        </Text>}
    </PressableScale>
  );
}

const styles = (c: Palette) => ({
  cover: { overflow: 'hidden' as const, borderRadius: 14, backgroundColor: c.accentSoft,
    alignItems: 'center' as const, justifyContent: 'center' as const },
  stamp: { position: 'absolute' as const, bottom: 7, backgroundColor: 'rgba(12,14,29,0.72)',
    borderRadius: 7, paddingHorizontal: 7, paddingVertical: 2 },
  glyph: { backgroundColor: c.card, alignItems: 'center' as const, justifyContent: 'center' as const, ...shadow(c) },
  time: { color: '#fff', fontSize: 12, fontWeight: '600' as const, fontVariant: ['tabular-nums' as const] },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(22,26,49,0.76)',
    alignItems: 'center' as const, justifyContent: 'center' as const, gap: 8 },
  overlayText: { color: '#fff', ...font.sub, fontWeight: '600' as const, textAlign: 'center' as const },
  title: { fontSize: 15, lineHeight: 19, letterSpacing: -0.15, fontWeight: '600' as const, color: c.text, marginTop: 7 },
  compact: { ...font.caption, fontWeight: '600' as const, marginTop: 5, color: c.text },
  source: { ...font.caption, color: c.sub, marginTop: 3 },
  warning: { ...font.caption, color: c.warn, marginTop: 2 },
  site: { position: 'absolute' as const, top: 7, left: 7 },
  picked: { borderWidth: 3, borderColor: c.accent },
  check: { position: 'absolute' as const, top: 7, right: 7, width: 26, height: 26, borderRadius: 13, borderWidth: 2,
    borderColor: '#fff', backgroundColor: 'rgba(0,0,0,0.25)', alignItems: 'center' as const, justifyContent: 'center' as const },
});
