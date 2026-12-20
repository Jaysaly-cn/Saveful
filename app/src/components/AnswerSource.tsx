import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Linking, Pressable, ScrollView, Text, View } from 'react-native';

import { api, AskAsset, Card, Citation, mediaUrl } from '../lib/api';
import { momentItem, resolvePlanSource } from '../lib/planSources';
import type { PlanItem } from '../lib/plans';
import { MomentPicker } from './PlanPicker';
import { font, useTheme } from '../lib/theme';
import { Pill } from './ui';

type Props = { citations: Citation[]; photos: AskAsset[]; cards: Card[] };

export function AnswerSource({ citations, photos, cards }: Props) {
  const { c } = useTheme();
  const [index, select] = useState(0);
  const [photo, setPhoto] = useState<number>();
  const [broken, setBroken] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [picker, setPicker] = useState<{ card: Card; item: PlanItem }>();
  const hit = citations[index];
  const valid = (card?: Card) => !!card && !!hit.source_version && hit.source_version === card.source_version
    && hit.kind !== 'unverified' && (!hit.entry_id || card.entries?.some(e => e.id === hit.entry_id));
  const current = cards.find(card => card.id === hit.item_id);
  const available = valid(current);
  const moment = current && momentItem(current, hit);
  const timed = available && !!hit.t && hit.start_s != null;
  const exact = timed && hit.frame_url && !broken.includes(hit.frame_url) ? mediaUrl(hit.frame_url) : undefined;
  const image = photo == null ? exact : photos[photo]?.uri;
  const external = timed && hit.seekable && /^https?:\/\//i.test(hit.open_url ?? '');

  async function open(action: 'check' | 'original' | 'plan' = 'check') {
    if (checking || !available) return;
    setChecking(true);
    setError('');
    try {
      const card = await api.get(hit.item_id);
      if (!valid(card)) {
        setError('This source changed. Ask again to check it.');
        return;
      }
      const source = moment && resolvePlanSource(moment, card);
      if (action === 'plan') {
        if (moment && source) setPicker({ card, item: moment });
        else setError('This moment is no longer available. Ask again.');
      } else if (action === 'original' && external) await Linking.openURL(hit.open_url!);
      else router.push({ pathname: '/item/[id]', params: source?.params ?? {
        id: String(hit.item_id), version: hit.source_version,
        ...(timed ? { moment: hit.t! } : {}), ...(hit.entry_id ? { entryId: hit.entry_id } : {}) } });
    } catch {
      setError('Source unavailable. Check your library or try again.');
    } finally { setChecking(false); }
  }

  return (
    <View style={{ borderTopWidth: 1, borderColor: c.line, marginTop: 14, paddingTop: 12, gap: 10 }}>
      {citations.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 7 }}>
        {citations.map((item, i) => <Pill key={i} text={(i + 1) + ' · ' + (item.t || 'Overview')}
          selected={index === i} tone={index === i ? 'accent' : 'neutral'}
          onPress={() => { if (!checking) { select(i); setPhoto(undefined); setError(''); } }} />)}
      </ScrollView>}
      <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }} numberOfLines={2}>{hit.title}</Text>
      {!available ? <Text style={{ ...font.sub, color: c.warn }}>This source changed or is unavailable. Ask again.</Text> : <>
        {photos.length > 0 && <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <Pill text="Source" selected={photo == null} onPress={() => setPhoto(undefined)} />
          {photos.map((p, i) => <Pill key={i} text={'Your photo' + (photos.length > 1 ? ' ' + (i + 1) : '')}
            selected={i === photo} onPress={() => setPhoto(i)} />)}
        </View>}
        {!!image && <Pressable disabled={photo != null || checking} onPress={() => open()}
          accessibilityRole={photo == null ? 'button' : 'image'} accessibilityLabel={photo == null ? 'Inspect saved frame' : 'Your photo'}>
          <Image key={image} source={{ uri: image }} resizeMode="contain"
            onError={() => { if (photo == null && hit.frame_url) setBroken(prev => [...prev, hit.frame_url!]); }}
            style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: c.fill }} />
        </Pressable>}
        {photo != null ? <Text style={{ ...font.caption, color: c.sub }}>Your input · Temporary photo</Text> : <>
          <Pressable accessibilityRole="button" disabled={checking} onPress={() => open()}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34 }}>
            <Ionicons name={timed ? 'time-outline' : 'document-text-outline'} size={17} color={c.accent} />
            {timed && <Text style={{ ...font.callout, fontWeight: '700', color: c.accent }}>{hit.t}</Text>}
            <Text style={{ ...font.sub, color: c.accent, flex: 1 }}>{checking ? 'Checking…' : timed ? 'Check moment' : 'View saved card'}</Text>
            <Ionicons name="chevron-forward" size={16} color={c.accent} />
          </Pressable>
          {timed && !exact && <Text style={{ ...font.caption, color: c.sub }}>No saved frame at this time.</Text>}
          {hit.note !== hit.title && <Text selectable style={{ ...font.sub, color: c.sub }}>
            {hit.kind === 'visual' ? 'Frame description' : hit.kind === 'entry' ? 'Entry' : 'Saved detail'} · {hit.note}
          </Text>}
          {(moment || external) && <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            {moment && <Pill text="Add moment to plan" icon="add" tone="accent" onPress={() => open('plan')} />}
            {external && <Pill text="Open original at this time" icon="open-outline" onPress={() => open('original')} />}
          </View>}
          {picker && <MomentPicker card={picker.card} item={picker.item} onClose={() => setPicker(undefined)} />}
        </>}
        {!!error && <Text accessibilityRole="alert" style={{ ...font.sub, color: c.bad }}>{error}</Text>}
      </>}
    </View>
  );
}
