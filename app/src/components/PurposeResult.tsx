import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { mediaUrl, type Card } from '../lib/api';
import { choosePair, frameChoices } from '../lib/frameStudy';
import type { Purpose } from '../lib/intent';
import { objectCandidates } from '../lib/objectStudy';
import { settingRows, settingPick, initialSetting } from '../lib/settingStudy';
import type { StudyPick } from '../lib/study';
import { font, useTheme } from '../lib/theme';
import { VideoFrames } from './VideoFrames';
import type { usePurpose } from './usePurpose';
import type { IconName } from './ui';

export const purposes: Record<Purpose, { name: string; icon: IconName }> = {
  objects: { name: 'Object list', icon: 'cube-outline' },
  frames: { name: 'Compare frames', icon: 'copy-outline' },
  frame: { name: 'View frames', icon: 'image-outline' },
  guide: { name: 'Follow along', icon: 'list-circle-outline' },
  compare: { name: 'Compare videos or items', icon: 'git-compare-outline' },
  moments: { name: 'Explore moments', icon: 'time-outline' },
  settings: { name: 'Camera settings', icon: 'options-outline' },
  replay: { name: 'Watch original', icon: 'play-outline' },
};

type State = ReturnType<typeof usePurpose>;

export function PurposeMenu({ state }: { state: State }) {
  const { c } = useTheme();
  const [expanded, expand] = useState(false);
  const { result: { primary, options, choice, unmet }, text, pinned, manual } = state;
  if (!options.length) return null;
  const label = pinned === primary && !manual && !state.temporary ? 'Default for this video' : manual ? 'This visit' :
    choice ? 'Choose a use' : unmet || state.temporary ? 'This request' : text ? 'Saved for' : undefined;
  return <>
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <View style={{ flex: 1 }}>
        {!!label && <Text style={{ ...font.caption, color: c.sub }}>{label}</Text>}
        <Text numberOfLines={2} style={{ ...font.callout, fontWeight: '600', color: c.text }}>
          {text && !manual && (state.temporary || pinned !== primary) ? text :
            unmet && state.preset ? purposes[state.preset].name : purposes[primary].name}
        </Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Change use" aria-expanded={expanded}
        onPress={() => { state.lock(); expand(!expanded); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44 }}>
        <Text style={{ ...font.callout, fontWeight: '600', color: c.accent }}>{expanded ? 'Done' : 'Change use'}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={c.accent} />
      </Pressable>
    </View>
    {expanded && <View style={{ paddingHorizontal: 14, borderRadius: 16, backgroundColor: c.card }}>
      {options.map(id => <Pressable key={id} accessibilityRole="radio" aria-checked={id === primary && !choice}
        accessibilityLabel={'Use ' + purposes[id].name} onPress={() => { state.choose(id); expand(false); }}
        style={{ minHeight: 46, flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <Ionicons name={purposes[id].icon} size={19} color={c.accent} />
        <Text style={{ ...font.callout, color: c.text, flex: 1 }}>{purposes[id].name}</Text>
        {pinned === id && <Text style={{ ...font.caption, color: c.sub }}>Default</Text>}
        {primary === id && !choice && <Ionicons name="checkmark" size={20} color={c.accent} />}
      </Pressable>)}
      <Text style={{ ...font.sub, color: c.sub, borderTopWidth: 1, borderColor: c.line, paddingVertical: 12 }}>
        Changing the view keeps your original request.
      </Text>
    </View>}
    {!expanded && state.ready && !choice && !unmet && (manual || pinned) &&
      <Pressable accessibilityRole="button" onPress={() => void state.pin(pinned === primary ? undefined : primary)}
        style={{ flexDirection: 'row', gap: 7, alignItems: 'center', minHeight: 40 }}>
        <Ionicons size={16} color={c.accent} name={pinned === primary ? 'pin' : 'pin-outline'} />
        <Text style={{ ...font.sub, color: c.accent, flex: 1 }}>
          {pinned === primary ? 'Remove default' : 'Make default for this video'}
        </Text>
      </Pressable>}
    {!!state.error && <Text style={{ ...font.sub, color: c.warn }}>{state.error}</Text>}
    {!!state.result.gap && <Text style={{ ...font.callout, color: c.warn, paddingVertical: 8 }}>{state.result.gap}</Text>}
  </>;
}

export function selectedSetting(card: Card, proof?: string, pick?: StudyPick) {
  const rows = settingRows(card);
  const row = pick ? rows[initialSetting(rows, pick)] : proof ? rows.find(r => r.main.source.proof === proof) : rows[0];
  return row && { row, pick: settingPick(row), total: rows.length };
}

export function PurposeResult({ card, kind, proof, draft, activate }: {
  card: Card; kind: Purpose; proof?: string; draft?: StudyPick; activate: () => void;
}) {
  const { c } = useTheme();
  const [missing, setMissing] = useState<string[]>([]);
  const sub = { ...font.sub, color: c.sub };
  if (kind === 'settings') {
    const setting = selectedSetting(card, proof, draft);
    if (!setting) return null;
    const { main, conditions } = setting.row;
    const sameTime = conditions.every(v => v.source.proof === main.source.proof);
    return <Pressable accessibilityRole="button" accessibilityLabel="Inspect settings" onPress={activate}
      style={{ marginTop: 6, backgroundColor: c.card, borderRadius: 16, padding: 16, gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{ ...font.headline, flex: 1, color: c.text }}>
          {setting.total > 1 ? setting.total + ' settings' : 'Camera settings'}
        </Text>
        <Text style={{ ...sub, flexShrink: 1 }}>{main.source.reading ? 'Manually verified' : main.source.image ? 'Frame' : 'Text only'}
          {sameTime && <Text style={{ color: c.accent }}>{'  ' + main.source.time + ' ›'}</Text>}</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        {[main, ...conditions].map(value => <View key={value.name} style={{ gap: 4, minWidth: 74, flexGrow: 1 }}>
          <Text style={sub}>{value.name}</Text>
          <Text selectable style={{ ...font.title, color: c.text, fontVariant: ['tabular-nums'] }}>{value.value}</Text>
          {!sameTime && <Text style={{ ...font.sub, color: c.accent }}>{value.source.time}</Text>}
        </View>)}
      </View>
      <Text numberOfLines={3} style={sub}>{main.source.reading || main.source.text}</Text>
    </Pressable>;
  }
  if (kind === 'frames') {
    const pair = choosePair(frameChoices(card), draft);
    if (pair) return <Pressable accessibilityRole="button" accessibilityLabel="Inspect both frames" onPress={activate}
      style={{ flexDirection: 'row', gap: 8, marginVertical: 6 }}>
      {pair.map(({ proof: key, frame, label }) => <View key={key} style={{ flex: 1, gap: 5 }}>
        {missing.includes(frame.url) ? <Text style={sub}>Frame unavailable</Text> :
          <Image source={{ uri: mediaUrl(frame.url) }} resizeMode="contain" accessibilityLabel={label}
            onError={() => setMissing(xs => [...xs, frame.url])}
            style={{ width: '100%', aspectRatio: 1.15, backgroundColor: c.fill, borderRadius: 13 }} />}
        <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>{frame.t}</Text>
        <Text style={sub} numberOfLines={2}>{label}</Text>
      </View>)}
    </Pressable>;
  }
  if (kind === 'objects') {
    const items = objectCandidates(card);
    const labels = draft?.lines.length ? draft.lines.map(l => l.label) : items.map(i => i.label);
    const example = items.find(i => i.image);
    return <Pressable accessibilityRole="button" accessibilityLabel="Inspect objects" onPress={activate}
      style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 16, padding: 12, gap: 14, marginTop: 6 }}>
      {example?.image && !missing.includes(example.image) && <View style={{ gap: 5 }}>
        <Image source={{ uri: mediaUrl(example.image) }} accessibilityLabel={example.label} resizeMode="contain"
          onError={() => setMissing(xs => [...xs, example.image!])}
          style={{ width: 98, height: 108, borderRadius: 12, backgroundColor: c.fill }} />
        <Text style={sub}>{example.time}</Text>
      </View>}
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ ...font.headline, color: c.text }}>{draft?.lines.length ? labels.length + ' selected' :
          items.length === 1 ? '1 possible item' : items.length + ' possible items'}</Text>
        <Text style={sub} numberOfLines={4}>{labels.join(' · ')}</Text>
      </View>
    </Pressable>;
  }
  const initial = proof?.startsWith('f') ? card.frames[Number(proof.slice(1))] : undefined;
  return <VideoFrames key={initial?.id || 'general'} card={card} initial={initial} exactOnly={!!initial} />;
}
