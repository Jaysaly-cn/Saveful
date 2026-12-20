import { Ionicons } from '@expo/vector-icons';
import { useImperativeHandle, useMemo, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { mediaUrl } from '../lib/api';
import { ObjectCandidate, objectCandidates, objectPick, restoreObjects } from '../lib/objectStudy';
import type { StudyProps } from '../lib/study';
import { font, useTheme } from '../lib/theme';
import { Button } from './ui';

function ObjectImage({ item, full }: { item: ObjectCandidate; full?: boolean }) {
  const { c } = useTheme();
  const [failed, setFailed] = useState(false);
  const uri = item.image && mediaUrl(item.image);
  return (
    <View style={[{ borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: c.fill },
      full ? { width: '100%', aspectRatio: 1.65 } : { width: 64, height: 58 }]}>
      {uri && !failed ? <Image source={{ uri }} resizeMode={full ? 'contain' : 'cover'} accessibilityLabel={item.label}
        style={{ width: '100%', height: '100%' }} onError={() => setFailed(true)} />
        : <><Ionicons name={uri ? 'image-outline' : 'document-text-outline'} color={c.sub} size={24} />
          {full && <Text style={{ ...font.sub, color: c.sub }}>{uri ? 'Frame unavailable' : 'Text only'}</Text>}</>}
    </View>
  );
}

export function ObjectStudy({ card, initial, switcher, backRef, onChange, onClose, onSave, onPlan }: StudyProps) {
  const { c } = useTheme();
  const items = useMemo(() => objectCandidates(card), [card]);
  const [list, setList] = useState(() => {
    const restored = restoreObjects(items, initial);
    if (initial?.uncheckedNames) {
      const extra = restoreObjects(items, { ...initial, lines: initial.uncheckedNames });
      restored.names = { ...extra.names, ...restored.names };
    }
    return restored;
  });
  const [detail, setDetail] = useState<number>();
  const [draft, setDraft] = useState('');
  const [failed, setFailed] = useState(false);
  const current = detail == null ? undefined : items[detail];
  const url = current?.url || card.open_url;
  const { selected, names } = list;
  const pick = objectPick(items, selected, names);

  function update(next: typeof list) {
    setList(next);
    const renamed = items.flatMap(({ label }, i) =>
      next.names[i] && next.names[i] !== label && !next.selected.has(i) ? [i] : []);
    const draft = objectPick(items, next.selected, next.names);
    onChange(renamed.length
      ? { ...draft, uncheckedNames: objectPick(items, new Set(renamed), next.names).lines }
      : draft);
  }
  function toggle(index: number) {
    const next = new Set(selected);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    update({ selected: next, names });
  }
  function inspect(index: number) {
    setDraft(names[index] ?? items[index].label);
    setFailed(false);
    setDetail(index);
  }
  function keep(index: number) {
    update({ selected: new Set(selected).add(index), names: { ...names, [index]: draft.trim() } });
    setDetail(undefined);
  }
  const close = () => current ? setDetail(undefined) : onClose();
  useImperativeHandle(backRef, () => close);
  return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ flex: 1, alignSelf: 'center', width: '100%', maxWidth: 640, paddingHorizontal: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 66, gap: 10 }}>
            <Text accessibilityRole="header" style={{ ...font.title, flex: 1, color: c.text }}>
              {current ? 'Object source' : 'Object list'}
            </Text>
            <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
              <Text style={{ ...font.headline, color: c.accent }}>{current ? 'Back' : 'Close'}</Text>
            </Pressable>
          </View>
          {current && detail != null ? (
            <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
              contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
              <Text style={{ ...font.callout, color: c.sub }}>{card.title}</Text>
              {current.image && <ObjectImage key={current.proof} item={current} full />}
              <Text style={{ ...font.headline, color: c.text }}>{current.label}</Text>
              <View style={{ backgroundColor: c.card, padding: 14, gap: 8, borderRadius: 16 }}>
                <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>
                  {current.image ? 'Frame' : 'Key point · Text only'} {current.time}
                </Text>
                <Text selectable style={{ ...font.callout, color: c.text }}>{current.text}</Text>
                {!!url && /^https?:\/\//i.test(url) && <Pressable accessibilityRole="link"
                  onPress={() => Linking.openURL(url).catch(() => setFailed(true))}
                  style={{ flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 44 }}>
                  <Ionicons name="open-outline" color={c.accent} size={18} />
                  <Text style={{ ...font.callout, fontWeight: '600', color: c.accent }}>Open original video</Text>
                </Pressable>}
                {failed && <Text style={{ ...font.callout, color: c.bad }}>Could not open this video.</Text>}
              </View>
              <Text style={{ ...font.headline, color: c.text }}>Name in your list</Text>
              <TextInput accessibilityLabel="Object name" maxLength={100} value={draft} onChangeText={setDraft}
                style={{ ...font.body, borderRadius: 12, color: c.text, backgroundColor: c.card, padding: 14,
                  borderWidth: 1, borderColor: c.line }} />
              <Button title={selected.has(detail) ? 'Save name' : 'Select object'} disabled={!draft.trim()} onPress={() => keep(detail)} />
            </ScrollView>
          ) : <>
            {switcher}
            <Text numberOfLines={2} style={{ ...font.callout, color: c.sub }}>{card.title}</Text>
            <Text style={{ ...font.sub, color: c.sub, marginVertical: 12 }}>Select what to keep. Tap a time to check or rename an object.</Text>
            <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 14 }}>
              {items.map((item, i) => {
                const checked = selected.has(i);
                const name = names[i] ?? item.label;
                return (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.card,
                    borderRadius: 16, borderWidth: 1, borderColor: checked ? c.accent : c.card, padding: 10, gap: 4 }}>
                    <Pressable accessibilityRole="checkbox" accessibilityLabel={name} aria-checked={checked}
                      onPress={() => toggle(i)} style={{ flex: 1, alignItems: 'center', flexDirection: 'row', gap: 9 }}>
                      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? c.accent : c.sub} />
                      <ObjectImage item={item} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ ...font.callout, fontWeight: '600', color: c.text }}>{name}</Text>
                        {name !== item.label && <Text style={{ ...font.caption, color: c.sub }}>{item.label}</Text>}
                        {!item.image && <Text style={{ ...font.caption, color: c.sub }}>Text only</Text>}
                      </View>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={'View source for ' + item.label}
                      onPress={() => inspect(i)} style={{ minHeight: 48, paddingLeft: 4, flexDirection: 'row', alignItems: 'center' }}>
                      <Text style={{ ...font.sub, fontWeight: '600', color: c.accent }}>{item.time}</Text>
                      <Ionicons name="chevron-forward" color={c.accent} size={16} />
                    </Pressable>
                  </View>
                );
              })}
              {!items.length && <Text style={{ ...font.body, color: c.sub }}>No objects found in the saved frames or key points.</Text>}
            </ScrollView>
            <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12, paddingBottom: 12 }}>
              <Text accessibilityLiveRegion="polite" style={{ ...font.callout, fontWeight: '600', color: c.text }}>
                {selected.size} of {items.length} selected
              </Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><Button title="Save entry" disabled={!selected.size} onPress={() => onSave(pick)} /></View>
                <View style={{ flex: 1 }}><Button title="Add to plan" kind="secondary" disabled={!selected.size} onPress={() => onPlan(pick)} /></View>
              </View>
            </View>
          </>}
        </View>
      </SafeAreaView>
  );
}
