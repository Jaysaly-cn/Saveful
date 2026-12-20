import { Ionicons } from '@expo/vector-icons';
import { useImperativeHandle, useMemo, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { mediaUrl } from '../lib/api';
import { initialSetting, settingPick, settingRows, SettingRow } from '../lib/settingStudy';
import type { StudyProps } from '../lib/study';
import { font, useTheme } from '../lib/theme';
import { Button, EmptyState } from './ui';

type Reading = SettingRow['main'];
const origin = ({ source }: Reading) => source.reading ? 'Checked reading' : source.image ? 'Frame caption' : 'Key point';

export function SettingStudy({ card, initial, switcher, backRef, onChange, onClose, onSave, onPlan }: StudyProps) {
  const { c } = useTheme();
  const rows = useMemo(() => settingRows(card), [card]);
  const [index, setIndex] = useState(() => initialSetting(rows, initial));
  const [focus, setFocus] = useState<Reading>();
  const [failed, setFailed] = useState<string[]>([]);
  const [linkError, setLinkError] = useState(false);
  const row = rows[index];
  const selected = focus || row?.main;
  const shared = row?.conditions.find(value => rows.length > 1 && rows.every(other =>
    other.conditions.some(v => v.name === value.name && v.value === value.value)));
  const uri = selected?.source.image;
  const link = selected?.source.link || card.open_url;
  const back = () => focus ? setFocus(undefined) : onClose();
  const inspect = (value: Reading) => { setFocus(value); setLinkError(false); };

  function evidence(value: Reading) {
    const { source } = value;
    return <View style={{ gap: 5 }}>
      <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>{origin(value)} · {source.time}</Text>
      <Text selectable style={{ ...font.callout, color: c.text }}>{source.reading || source.text}</Text>
      {!!source.reading && !!source.text && <Text style={{ ...font.sub, color: c.sub }}>Original caption · {source.text}</Text>}
      {!source.image && <Text style={{ ...font.sub, color: c.sub }}>Text only · No image used for this setting</Text>}
    </View>;
  }

  useImperativeHandle(backRef, () => back);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, minHeight: 60 }}>
          <Text accessibilityRole="header" style={{ ...font.title, flex: 1, color: c.text }}>{focus ? focus.value : 'Camera settings'}</Text>
          <Pressable accessibilityRole="button" onPress={back} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ ...font.headline, color: c.accent }}>{focus ? 'Back' : 'Close'}</Text>
          </Pressable>
        </View>
        {!row ? <EmptyState icon="alert-circle-outline" title="Review this source"
          text="This setting is no longer available. Reopen the video to check the current readings." />
          : focus ? <ScrollView contentContainerStyle={{ paddingHorizontal: 18, gap: 14, paddingBottom: 20 }}>
            {!!uri && !failed.includes(uri) &&
              <Image source={{ uri: mediaUrl(uri) }} resizeMode="contain" accessibilityLabel={focus.name + ' at ' + focus.source.time}
                onError={() => setFailed(list => [...list, uri])}
                style={{ width: '100%', aspectRatio: 9 / 16, maxHeight: 640, borderRadius: 16, backgroundColor: c.fill }} />}
            {uri && failed.includes(uri) && <Text style={{ ...font.callout, color: c.warn }}>Frame unavailable at {focus.source.time}</Text>}
            {evidence(focus)}
            {link && /^https?:\/\//i.test(link) && <Button title="Open original video" kind="secondary" icon="open-outline"
              onPress={() => Linking.openURL(link).catch(() => setLinkError(true))} />}
            {linkError && <Text style={{ ...font.callout, color: c.bad }}>Could not open the original video.</Text>}
          </ScrollView> : <>
            <View style={{ paddingHorizontal: 18 }}>{switcher}</View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 22, gap: 12 }}>
              <Text numberOfLines={2} style={{ ...font.callout, color: c.sub }}>{card.title}</Text>
              {shared && <Pressable accessibilityRole="button" onPress={() => inspect(shared)}
                style={{ flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44, paddingHorizontal: 12,
                  borderRadius: 14, backgroundColor: c.accentSoft }}>
                <Ionicons name="lock-closed-outline" size={17} color={c.accent} />
                <Text style={{ ...font.callout, flex: 1, fontWeight: '600', color: c.accent }}>
                  {shared.name} · {shared.value} across all {rows.length}
                </Text>
                <Text style={{ ...font.sub, color: c.accent }}>{shared.source.time}</Text>
                <Ionicons name="chevron-forward" size={15} color={c.accent} />
              </Pressable>}
              <View style={{ borderRadius: 16, backgroundColor: c.card, padding: 10 }}>
                {rows.map(({ main }, i) => (
                  <Pressable key={main.source.proof} accessibilityRole="radio" accessibilityLabel={main.value}
                    aria-checked={index === i} onPress={() => { setIndex(i); onChange(settingPick(rows[i])); }}
                    style={{ flexDirection: 'row', alignItems: 'center', padding: 10, minHeight: 46, gap: 8, borderRadius: 10,
                      backgroundColor: i === index ? c.accentSoft : c.card }}>
                    <Ionicons name={i === index ? 'radio-button-on' : 'radio-button-off'} size={19}
                      color={i === index ? c.accent : c.faint} />
                    <Text style={{ ...font.sub, flex: 1, color: c.sub }}>{main.name}</Text>
                    <Text style={{ ...font.headline, color: i === index ? c.accent : c.text,
                      fontVariant: ['tabular-nums'] }}>{main.value}</Text>
                    <Text style={{ ...font.sub, color: c.sub, fontVariant: ['tabular-nums'], marginLeft: 8 }}>{main.source.time}</Text>
                  </Pressable>
                ))}
                {row.conditions.filter(v => v !== shared).map(v =>
                  <Pressable key={v.name} accessibilityRole="button" onPress={() => inspect(v)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 10 }}>
                    <Text style={{ ...font.callout, flex: 1, color: c.sub }}>{v.name}</Text>
                    <Text style={{ ...font.headline, color: c.text }}>{v.value}</Text>
                    <Text style={{ ...font.sub, color: c.sub }}>{v.source.time}</Text>
                  </Pressable>)}
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={'View source at ' + row.main.source.time}
                onPress={() => inspect(row.main)} style={{ gap: 10 }}>
                {uri && (failed.includes(uri)
                  ? <Text style={{ ...font.sub, color: c.warn }}>Frame unavailable at {row.main.source.time}</Text>
                  : <View style={{ alignItems: 'center' }}>
                    <Image key={uri} source={{ uri: mediaUrl(uri) }} resizeMode="contain"
                      style={{ width: '100%', height: 210, backgroundColor: c.fill, borderRadius: 14 }}
                      onError={() => setFailed(list => [...list, uri])} />
                    <View style={{ position: 'absolute', right: 10, bottom: 10, borderRadius: 16, padding: 8, backgroundColor: c.card }}>
                      <Ionicons name="expand-outline" color={c.accent} size={18} />
                    </View>
                  </View>)}
                {evidence(row.main)}
                <Text style={{ ...font.callout, fontWeight: '600', color: c.accent }}>View source</Text>
              </Pressable>
            </ScrollView>
            <View style={{ borderTopWidth: 1, borderColor: c.line, paddingHorizontal: 16, paddingBottom: 10, gap: 10, flexDirection: 'row' }}>
              <View style={{ flex: 1 }}><Button title="Save entry" onPress={() => onSave(settingPick(row))} /></View>
              <View style={{ flex: 1 }}><Button kind="secondary" title="Add to plan" onPress={() => onPlan(settingPick(row))} /></View>
            </View>
          </>}
      </View>
    </SafeAreaView>
  );
}
