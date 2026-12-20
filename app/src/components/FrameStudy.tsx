import { Ionicons } from '@expo/vector-icons';
import { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { mediaUrl } from '../lib/api';
import { choosePair, frameChoices, framePick, loadPair, rememberPair, replaceFrame } from '../lib/frameStudy';
import type { FrameChoice, FramePair } from '../lib/frameStudy';
import { planScope } from '../lib/plans';
import type { StudyPick, StudyProps } from '../lib/study';
import { font, useTheme } from '../lib/theme';
import { Button, EmptyState } from './ui';

type Side = 0 | 1;
const letters = ['A', 'B'] as const;

function Detail({ row, original, broken, fail }: {
  row: FrameChoice; original: string | null; broken: boolean; fail: () => void;
}) {
  const { c } = useTheme();
  const [zoom, setZoom] = useState(false);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState(false);
  const { frame } = row;
  const link = frame.open_url || original;
  return (
    <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 20 }}>
      <View onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {broken ? <Text style={{ ...font.body, color: c.warn }}>This frame could not be loaded.</Text>
          : width > 0 && <ScrollView horizontal key={String(zoom)}>
            <Image source={{ uri: mediaUrl(frame.url) }} resizeMode="contain" onError={fail}
              accessibilityLabel={row.label} style={{ width: width * (zoom ? 2 : 1), aspectRatio: 1.25,
                backgroundColor: c.fill, borderRadius: 16 }} />
          </ScrollView>}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ ...font.headline, color: c.text, flex: 1 }}>Frame {frame.t}
          {!Number.isInteger(frame.start_s) && <Text style={{ ...font.sub, color: c.sub }}> · {Number(frame.start_s.toFixed(3))} s</Text>}
        </Text>
        {!broken && <Pressable accessibilityRole="button" onPress={() => setZoom(value => !value)}
          style={{ padding: 12, backgroundColor: c.accentSoft, borderRadius: 14 }}>
          <Text style={{ ...font.callout, color: c.accent, fontWeight: '600' }}>{zoom ? 'Fit image' : 'Zoom 2×'}</Text>
        </Pressable>}
      </View>
      {frame.caption && !frame.caption.includes(row.label) && (
        <Text selectable style={{ ...font.headline, color: c.text }}>{row.label}</Text>
      )}
      <Text selectable style={{ ...font.body, color: c.text }}>{frame.caption || row.label}</Text>
      {!!link && /^https?:\/\//i.test(link) && <Pressable accessibilityRole="link"
        onPress={() => Linking.openURL(link).catch(() => setError(true))}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8 }}>
        <Ionicons name="open-outline" size={18} color={c.accent} />
        <Text style={{ ...font.callout, color: c.accent, fontWeight: '600' }}>Open original video</Text>
      </Pressable>}
      {error && <Text style={{ ...font.sub, color: c.warn }}>Could not open this link.</Text>}
    </ScrollView>
  );
}

export function FrameStudy({ card, initial, switcher, backRef, onChange, onClose, onSave, onPlan }: StudyProps) {
  const { c } = useTheme();
  const rows = useMemo(() => frameChoices(card), [card]);
  const [scope, setScope] = useState<string>();
  const [selection, setSelection] = useState<StudyPick | undefined>(initial);
  const pair = useMemo(() => scope == null ? undefined : loadPair(scope, card, rows, selection),
    [scope, card, rows, selection]);
  const [side, setSide] = useState<Side>(1);
  const [detail, setDetail] = useState<Side>();
  const [missing, setMissing] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void planScope().catch(() => '').then(key => { if (live) setScope(key); });
    return () => { live = false; };
  }, []);

  function select(next: FramePair) {
    if (scope) rememberPair(scope, card, next);
    const pick = framePick(next);
    setSelection(pick);
    onChange(pick);
  }
  const close = () => detail == null ? onClose() : setDetail(undefined);
  const failed = (row: FrameChoice) => setMissing(old => old.includes(row.proof) ? old : [...old, row.proof]);
  const unavailable = pair?.some(row => missing.includes(row.proof));
  const fallback = choosePair(rows);
  useImperativeHandle(backRef, () => close);
  return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ width: '100%', maxWidth: 700, alignSelf: 'center', paddingHorizontal: 16, flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
            <Text accessibilityRole="header" style={{ ...font.title, flex: 1, color: c.text }}>
              {detail == null ? 'Compare frames' : 'Frame ' + letters[detail]}
            </Text>
            <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
              <Text style={{ ...font.headline, color: c.accent }}>{detail == null ? 'Close' : 'Back'}</Text>
            </Pressable>
          </View>
          {detail == null && switcher}
          <Text numberOfLines={2} style={{ ...font.callout, color: c.sub, marginBottom: 16 }}>{card.title}</Text>
          {scope == null ? <ActivityIndicator color={c.accent} />
            : !pair ? <EmptyState icon="images-outline" title="Pair unavailable"
              text="One or both frames are missing. Check the original video."
              action={fallback && <Button title="Choose another pair" onPress={() => select(fallback)} />} />
            : detail != null ? <Detail row={pair[detail]} broken={missing.includes(pair[detail].proof)}
              fail={() => failed(pair[detail])} original={card.open_url} />
            : <>
              <ScrollView contentContainerStyle={{ paddingBottom: 14, gap: 16 }}>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {pair.map((row, i) => (
                    <Pressable key={row.proof} accessibilityRole="button" accessibilityLabel={`Inspect ${letters[i]} at ${row.frame.t}`}
                      onPress={() => setDetail(i as Side)}
                      style={{ flex: 1, backgroundColor: c.card, borderRadius: 16, overflow: 'hidden',
                        borderWidth: 2, borderColor: side === i ? c.accent : c.line }}>
                      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', padding: 10 }}>
                        <Text style={{ ...font.sub, fontWeight: '700', color: c.accent }}>{letters[i]}</Text>
                        <Text style={{ ...font.sub, flex: 1, fontVariant: ['tabular-nums'], color: c.text }}>{row.frame.t}</Text>
                        <Ionicons name="expand-outline" color={c.sub} size={16} />
                      </View>
                      {missing.includes(row.proof) ?
                        <Text style={{ ...font.sub, color: c.warn, padding: 10 }}>Frame unavailable</Text> :
                        <Image accessibilityLabel={row.label} source={{ uri: mediaUrl(row.frame.url) }}
                          onError={() => failed(row)} resizeMode="contain"
                          style={{ width: '100%', aspectRatio: 1.25, backgroundColor: c.fill }} />}
                      <View style={{ padding: 10 }}>
                        <Text numberOfLines={4} style={{ ...font.callout, fontWeight: '600', color: c.text }}>
                          {row.label}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {([0, 1] as const).map(index => (
                    <Pressable key={index} accessibilityRole="button" accessibilityState={{ selected: index === side }}
                      onPress={() => setSide(index)} style={{ flex: 1, minHeight: 44, paddingHorizontal: 4, borderRadius: 12,
                        backgroundColor: index === side ? c.accentSoft : c.fill, justifyContent: 'center', alignItems: 'center' }}>
                      <Text style={{ ...font.callout, fontWeight: '600', color: index === side ? c.accent : c.sub }}>
                        Replace {letters[index]}
                      </Text>
                    </Pressable>
                  ))}
                  <Pressable onPress={() => select([pair[1], pair[0]])} accessibilityRole="button" accessibilityLabel="Swap sides"
                    style={{ width: 44, height: 44, backgroundColor: c.fill, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="swap-horizontal" size={22} color={c.text} />
                  </Pressable>
                </View>
                <Text style={{ ...font.sub, color: c.sub }}>Pick a frame below to replace {letters[side]}. Tap either image for the full description and source.</Text>
                <ScrollView horizontal contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
                  {rows.map(row => {
                    const slot = pair.indexOf(row);
                    const broken = missing.includes(row.proof);
                    const disabled = slot >= 0 || broken;
                    return <Pressable key={row.proof} accessibilityRole="button" disabled={disabled}
                      accessibilityLabel={`Frame ${row.frame.t}`}
                      accessibilityState={{ selected: slot >= 0, disabled }}
                      onPress={() => select(replaceFrame(pair, side, row))}
                      style={{ width: 90, padding: 3, borderWidth: 2, borderRadius: 14, gap: 5,
                        borderColor: slot === side ? c.accent : slot >= 0 ? c.sub : 'transparent' }}>
                      {broken ? <View style={{ height: 56, alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name="image-outline" color={c.sub} size={23} />
                      </View> : <Image source={{ uri: mediaUrl(row.frame.url) }} onError={() => failed(row)}
                        style={{ width: '100%', height: 56, borderRadius: 9, backgroundColor: c.fill }} />}
                      <Text style={{ ...font.caption, textAlign: 'center', color: slot === side ? c.accent : c.text,
                        fontWeight: slot >= 0 ? '700' : '400', fontVariant: ['tabular-nums'] }}>
                        {slot >= 0 ? letters[slot] + ' · ' : ''}{row.frame.t}
                      </Text>
                    </Pressable>;
                  })}
                </ScrollView>
                {unavailable && <Text style={{ ...font.callout, color: c.warn }}>Replace the missing frame before saving this pair.</Text>}
              </ScrollView>
              <View style={{ flexDirection: 'row', gap: 10, paddingBottom: 12 }}>
                <View style={{ flex: 1 }}>
                  <Button title="Save entry" disabled={unavailable} onPress={() => onSave(framePick(pair))} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button kind="secondary" title="Add to plan" disabled={unavailable} onPress={() => onPlan(framePick(pair))} />
                </View>
              </View>
            </>}
        </View>
      </SafeAreaView>
  );
}
