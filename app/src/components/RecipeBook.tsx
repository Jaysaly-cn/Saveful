import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card, mediaUrl, Recipe } from '../lib/api';
import { activeDishes } from '../lib/smartDefaults';
import { dishSymbol, supplies } from '../lib/kitchen';
import { font, shadow, useTheme } from '../lib/theme';
import { Reveal, useReducedMotion } from './Motion';
import { IconName } from './ui';
import type { Kitchen } from './useKitchen';

function DishArt({ dish, large }: { dish: Recipe; large?: boolean }) {
  const { c } = useTheme();
  const [broken, setBroken] = useState('');
  const size = large ? 88 : 48;
  const uri = dish.image && mediaUrl(dish.image);
  return <View style={{ width: size, height: size, borderRadius: large ? 19 : 13, backgroundColor: c.warnSoft,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
    {uri && uri !== broken
      ? <Image source={{ uri }} onError={() => setBroken(uri)} style={{ width: size, height: size }} />
      : <Text style={{ fontSize: large ? 42 : 25 }}>{dishSymbol(dish.dish + dish.original)}</Text>}
  </View>;
}

function Tick({ text, ids, kitchen, note, number }: {
  text: string; ids: string[]; kitchen: Kitchen; note?: string; number?: number;
}) {
  const { c } = useTheme();
  const checked = ids.every(k => kitchen.checks[k]);
  const mixed = !checked && ids.some(k => kitchen.checks[k]);
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={text} aria-checked={mixed ? 'mixed' : checked}
    accessibilityState={{ checked: mixed ? 'mixed' : checked, disabled: kitchen.disabled }}
    disabled={kitchen.disabled} onPress={() => void kitchen.change(ids, !checked)}
    style={({ pressed }) => ({ flexDirection: 'row', minHeight: 48, paddingVertical: 11, alignItems: 'center',
      borderBottomWidth: 0.6, borderColor: c.line, gap: 12, opacity: pressed ? 0.6 : 1 })}>
    {number && !checked ? <View style={{ width: 25, height: 25, backgroundColor: c.accentSoft, alignItems: 'center',
      justifyContent: 'center', borderRadius: 13 }}><Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>{number}</Text></View>
      : <Ionicons name={checked ? 'checkmark-circle' : mixed ? 'remove-circle' : 'ellipse-outline'}
        color={checked ? c.good : mixed ? c.accent : c.faint} size={25} />}
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ ...font.body, color: checked ? c.sub : c.text,
        textDecorationLine: checked && !number ? 'line-through' : 'none' }}>{text}</Text>
      {!!note && <Text style={{ ...font.sub, color: c.sub }}>{note}</Text>}
    </View>
  </Pressable>;
}

function Header({ icon, title, count }: { icon: IconName; title: string; count: string }) {
  const { c } = useTheme();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 17, marginBottom: 3 }}>
    <Ionicons name={icon} size={19} color={c.good} />
    <Text style={{ ...font.headline, flex: 1, color: c.text }}>{title}</Text>
    <Text style={{ ...font.sub, fontWeight: '600', color: c.sub }}>{count}</Text>
  </View>;
}

function Sync({ kitchen }: { kitchen: Kitchen }) {
  const { c } = useTheme();
  return <Pressable onPress={kitchen.refresh} accessibilityRole="button" accessibilityLabel="Refresh recipe progress"
    disabled={kitchen.saving} style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
    <Ionicons name={kitchen.error ? 'alert-circle-outline' : 'sync-outline'} size={16} color={kitchen.error ? c.bad : c.sub} />
    <Text style={{ ...font.sub, flexShrink: 1, color: kitchen.error ? c.bad : c.sub }}>
      {kitchen.error || (kitchen.disabled ? 'Syncing…' : 'Refresh checklist')}
    </Text>
  </Pressable>;
}

export function RecipeBook({ card, kitchen, entryId }: { card: Card; kitchen: Kitchen; entryId?: string }) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const dishes = card.recipes!;
  const [i, select] = useState(() => Math.max(0, dishes.findIndex(d => !!entryId && d.entry_id === entryId)));
  const [page, setPage] = useState<'Prep' | 'Steps'>('Prep');
  const [sheet, setSheet] = useState<'menu' | 'shop'>();
  const [missing, filter] = useState(true);
  const { checks } = kitchen;
  const dish = dishes[i];
  const entry = card.entries?.find(e => e.id === dish.entry_id);
  const [started, remember] = useState<number[]>([]);
  const shopping = sheet === 'shop';
  const selected = dishes.flatMap((_, j) => (checks[j + ':menu'] ?? (shopping && started.includes(j))) ? [j] : []);
  const inferred = selected.filter(j => checks[j + ':menu'] === undefined);
  const ids = shopping ? selected : [i];
  const all = supplies(dishes, ids, false, checks);
  const need = supplies(dishes, ids, true, checks);
  const show = shopping && missing ? need : all;
  const count = (j: number) => dishes[j].prep.filter((_, k) => checks[j + ':prep:' + k]).length;
  const done = dish.steps.filter((_, k) => checks[i + ':steps:' + k]).length;
  const list = <View>
    {all.length > 0 && <View style={{ marginTop: 15, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text accessibilityLiveRegion="polite" style={{ ...font.callout, color: c.good, fontWeight: '700' }}>
          {need.length ? (all.length - need.length) + ' of ' + all.length + ' ready' : 'Everything’s ready'}
        </Text>
        <Text style={{ ...font.sub, color: c.sub }}>{need.length} missing</Text>
      </View>
      <View style={{ height: 5, borderRadius: 6, backgroundColor: c.fill }}>
        <View style={{ width: `${100 * (1 - need.length / all.length)}%`, height: 5, borderRadius: 6, backgroundColor: c.good }} />
      </View>
    </View>}
    {!shopping && !!all.length && <Text style={{ ...font.sub, color: c.sub, marginTop: 9 }}>Check what you already have.</Text>}
    {!all.length && <Text style={{ ...font.callout, color: c.sub, marginTop: 12 }}>
      {shopping && !selected.length ? 'Select dishes to build a shopping list.' : 'No ingredients identified. Check the original video.'}</Text>}
    {[false, true].map(spice => {
      const rows = show.filter(p => p.seasoning === spice);
      if (!rows.length) return null;
      return <View key={String(spice)}>
        <Header icon={spice ? 'nutrition-outline' : 'leaf-outline'} title={spice ? 'Seasonings' : 'Ingredients'} count={String(rows.length)} />
        {rows.map(item => <Tick key={item.text} ids={item.ids} text={item.text} kitchen={kitchen}
          note={shopping && selected.length > 1 ? item.dishes.join(' · ') : undefined} />)}
      </View>;
    })}
  </View>;
  const openShop = () => {
    remember(activeDishes(dishes, checks));
    if (!checks[i + ':menu']) void kitchen.change([i + ':menu'], true);
    filter(true); setSheet('shop');
  };
  const button = (name: string, icon: IconName, action: () => void, selected = false, disabled = false) =>
    <Pressable key={name} accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled}
      onPress={action} style={{ flex: 1, gap: 6, alignItems: 'center', justifyContent: 'center', flexDirection: 'row',
        borderRadius: 12, minHeight: 44, backgroundColor: selected ? c.accent : c.fill }}>
      <Ionicons name={icon} size={17} color={selected ? c.onAccent : c.sub} />
      <Text style={{ ...font.sub, fontWeight: '700', color: selected ? c.onAccent : c.text }}>{name}</Text>
    </Pressable>;
  return <View style={{ borderRadius: 22, backgroundColor: c.card, marginVertical: 7, padding: 16, ...shadow(c) }}>
    {dishes.length > 1 && <Pressable accessibilityRole="button" onPress={() => setSheet('menu')}
      style={{ flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44, marginTop: -6, marginBottom: 7 }}>
      <Ionicons name="restaurant-outline" size={18} color={c.accent} />
      <Text style={{ ...font.callout, color: c.accent, fontWeight: '700', flex: 1 }}>Browse {dishes.length} recipes</Text>
      <Text style={{ ...font.sub, color: c.sub }}>{i + 1} / {dishes.length}</Text>
      <Ionicons name="chevron-down" color={c.accent} size={18} />
    </Pressable>}
    <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
      <DishArt dish={dish} large />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ ...font.headline, fontSize: 20, lineHeight: 25, color: c.text }}>{dish.dish}</Text>
        {!!dish.original && dish.original !== dish.dish && <Text style={{ ...font.callout, color: c.sub }}>{dish.original}</Text>}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
          {!!dish.total_time && <Text style={{ ...font.sub, color: c.sub }}><Ionicons name="time-outline" size={14} /> {dish.total_time}</Text>}
          {!!entry?.open_url && !!dish.time && <Pressable accessibilityRole="link" hitSlop={6}
            onPress={() => void Linking.openURL(entry.open_url!)} style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
            <Ionicons name="play-circle" color={c.accent} size={17} />
            <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>{dish.time}</Text>
          </Pressable>}
        </View>
      </View>
    </View>
    <View style={{ flexDirection: 'row', gap: 5, marginTop: 16 }}>
      {button('Prep', 'basket-outline', () => setPage('Prep'), page === 'Prep')}
      {button('Steps', 'list-outline', () => setPage('Steps'), page === 'Steps')}
      {button('Shop', 'cart-outline', openShop, false, kitchen.disabled)}
    </View>
    <Reveal change={i + page}>
    {page === 'Prep' ? list : <View>
      <Header icon="list-outline" title="Method" count={done + ' / ' + dish.steps.length} />
      {dish.steps.map((step, j) => {
        const points = card.key_points.filter(p => p.text === step);
        const point = points.length === 1 ? points[0] : undefined;
        const split = point ? step.indexOf(' · ') : -1;
        return <View key={j}>
          <Tick number={j + 1} ids={[i + ':steps:' + j]} kitchen={kitchen}
            text={split < 0 ? step : step.slice(0, split)} note={split < 0 ? undefined : step.slice(split + 3)} />
          {!!point?.open_url && !!point.t && <Pressable accessibilityRole="link"
            onPress={() => void Linking.openURL(point.open_url!)}
            style={{ flexDirection: 'row', gap: 6, alignItems: 'center', marginLeft: 37, minHeight: 40 }}>
            <Ionicons name="play-circle-outline" color={c.accent} size={17} />
            <Text style={{ ...font.sub, color: c.accent }}>Watch at {point.t}</Text>
          </Pressable>}
        </View>;
      })}
      {!dish.steps.length && <Text style={{ ...font.callout, color: c.sub }}>Steps unavailable. Check the original video.</Text>}
    </View>}
    </Reveal>
    {dish.inferred && <Text style={{ ...font.sub, color: c.sub, marginTop: 12 }}>Grouped from earlier video notes. Check amounts and steps in the original.</Text>}
    <Sync kitchen={kitchen} />
    {!!sheet && <Modal visible animationType={reduced ? 'none' : 'slide'} onRequestClose={() => setSheet(undefined)}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.card }}>
        <View style={{ width: '100%', alignSelf: 'center', maxWidth: 640, flex: 1, paddingHorizontal: 19 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 10 }}>
            <Text style={{ ...font.title, flex: 1, color: c.text }}>{shopping ? 'Shopping list' : 'Choose a dish'}</Text>
            <Pressable onPress={() => setSheet(undefined)} accessibilityRole="button" accessibilityLabel="Close recipes"
              style={{ backgroundColor: c.fill, borderRadius: 24, padding: 10 }}>
              <Ionicons name="close" size={23} color={c.text} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 36 }}>
            {shopping && <>
              <Text style={{ ...font.callout, color: c.sub }}>{inferred.length
                ? 'Included dishes already in progress. Tap a dish to leave it out.'
                : 'Pick the dishes you’re making. Check off purchases here to update each recipe.'}</Text>
              {dishes.length > 1 && <View style={{ marginVertical: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {dishes.map((d, j) => {
                  const on = selected.includes(j);
                  return <Pressable key={j} accessibilityRole="checkbox" accessibilityLabel={d.dish}
                    aria-checked={on} accessibilityState={{ checked: on }} disabled={kitchen.disabled}
                    onPress={() => void kitchen.change([j + ':menu'], !on)}
                    style={{ maxWidth: '100%', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 11, minHeight: 42,
                      backgroundColor: on ? c.accentSoft : c.fill, borderRadius: 12, gap: 5 }}>
                    <Ionicons name={on ? 'checkmark-circle' : 'add-circle-outline'} size={17} color={on ? c.accent : c.faint} />
                    <Text style={{ ...font.sub, flexShrink: 1, color: on ? c.accent : c.text }}>{d.original || d.dish}</Text>
                  </Pressable>;
                })}
              </View>}
              <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
                {button('Missing', 'cart-outline', () => filter(true), missing)}
                {button('All items', 'list', () => filter(false), !missing)}
              </View>
              {list}
              <Sync kitchen={kitchen} />
            </>}
            {!shopping && dishes.map((d, j) => <Pressable key={j} accessibilityRole="button" accessibilityLabel={'Choose ' + d.dish} accessibilityState={{ selected: j === i }}
              onPress={() => { select(j); setPage('Prep'); setSheet(undefined); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: i === j ? c.accentSoft : c.card,
                padding: 11, borderRadius: 15, marginVertical: 2 }}>
              <DishArt dish={d} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ ...font.headline, color: c.text }}>{d.dish}</Text>
                <Text style={{ ...font.sub, color: c.sub }}>{[d.original, d.time, d.prep.length && count(j) + '/' + d.prep.length + ' ready'].filter(Boolean).join('  ·  ')}</Text>
              </View>
              <Ionicons name={j === i ? 'checkmark-circle' : 'chevron-forward'} color={j === i ? c.accent : c.faint} size={21} />
            </Pressable>)}
          </ScrollView>
        </View>
      </SafeAreaView>
    </Modal>}
  </View>;
}
