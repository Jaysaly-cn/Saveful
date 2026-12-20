import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, ApiError, Card, Entry, Itinerary, mediaUrl } from '../lib/api';
import { font, shadow, useTheme } from '../lib/theme';
import { Edit, editTrip, nextStop, suggested } from '../lib/trip';
import { Reveal, useReducedMotion } from './Motion';
import { AutoJourney } from './AutoJourney';
import { TripMap } from './TripMap';
import type { IconName } from './ui';

const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 };
const factIcons: Record<string, IconName> = { price: 'pricetag-outline', duration: 'timer-outline',
  hours: 'time-outline', transport: 'bus-outline', tip: 'bulb-outline' };

function useItinerary(id: number, version: string) {
  const [data, setData] = useState<Itinerary>();
  const [problem, warn] = useState('');
  const [saving, busy] = useState(false);
  const seq = useRef(0);
  const writing = useRef(false);
  const sync = useCallback(async (update?: Itinerary) => {
    if (writing.current) return;
    const n = ++seq.current;
    writing.current = !!update;
    busy(!!update);
    try {
      const result = await api.itinerary(id, version, update);
      if (seq.current !== n) return;
      setData(result);
      warn('');
      return result;
    } catch (e) {
      if (seq.current === n) warn(e instanceof ApiError && [404, 409].includes(e.status)
        ? e.message : 'Could not sync your trip. Tap to refresh.');
    } finally {
      if (seq.current === n) { busy(false); writing.current = false; }
    }
  }, [id, version]);
  useFocusEffect(useCallback(() => {
    void sync();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') void sync(); });
    return () => { ++seq.current; writing.current = false; sub.remove(); };
  }, [sync]));
  return { data, sync, problem, disabled: !data || !!problem || saving };
}

export function TravelBook({ card, onAdd }: { card: Card; onAdd: (entry: Entry) => void }) {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const { version, stops } = card.travel!;
  const { data, sync, disabled, problem } = useItinerary(card.id, version);
  const [selected, select] = useState('');
  const [page, go] = useState<'route' | 'edit' | 'source'>();
  const [linkError, setLinkError] = useState(false);
  const state = data ?? { revision: 0, stops: suggested(stops), visited: [] };
  const route = state.stops;
  const done = (id: string) => state.visited.includes(id);
  const remaining = route.filter(s => !done(s.id));
  const active = route.find(s => s.id === selected) ?? remaining[0] ?? route[0];
  const day = active?.day;
  const days = [...new Set(route.map(s => s.day))];
  const today = route.filter(s => s.day === day).map(s => s.id);
  const find = (id: string) => stops.find(s => s.id === id)!;
  const stop = active && find(active.id);
  const entry = card.entries?.find(e => e.id === stop?.id);
  const frame = entry?.frame_url && mediaUrl(entry.frame_url);
  const next = stop && nextStop(state, stop.id);
  const open = (url: string) => { setLinkError(false); void Linking.openURL(url).catch(() => setLinkError(true)); };
  const change = async (id: string, op: Edit) => {
    if (disabled) return;
    const result = await sync(editTrip(state, id, op));
    if (!result) return;
    if (op === 'visit' && result.visited.includes(id)) select(nextStop(result, id) ?? id);
    if (op === 'toggle' && selected === id) select('');
    if (op === 'later' || op === 'earlier') select(id);
  };
  const button = (label: string, icon: IconName, press: () => void, main = false, off = false, short = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={off} onPress={press}
      style={({ pressed }) => [row, { minHeight: 44, paddingHorizontal: short ? 9 : 12, minWidth: short ? 40 : 0,
        justifyContent: 'center', borderRadius: 14, backgroundColor: main ? c.accent : c.accentSoft,
        opacity: off ? 0.38 : pressed ? 0.7 : 1 }, main && { flexGrow: 1 }]}>
      <Ionicons name={icon} size={18} color={main ? c.onAccent : c.accent} />
      {!short && <Text style={{ ...font.sub, flexShrink: 1, fontWeight: '700', color: main ? c.onAccent : c.accent }}>{label}</Text>}
    </Pressable>;
  const notice = problem ? <Pressable accessibilityRole="button" onPress={() => void sync()} style={[row, { minHeight: 44 }]}>
    <Ionicons name="refresh" size={18} color={c.warn} />
    <Text accessibilityLiveRegion="polite" style={{ ...font.sub, flex: 1, color: c.warn }}>{problem}</Text>
  </Pressable> : null;
  const counter = <View style={{ flex: 1, gap: 4 }}>
    <Text style={{ ...font.headline, color: c.text }}>My itinerary</Text>
    <Text style={{ ...font.sub, color: c.sub }}>{route.length ? (route.length - remaining.length) + ' of ' +
      route.length + ' visited' + (days.length > 1 ? '  ·  ' + days.length + ' travel days' : '') : 'Choose your stops'}</Text>
  </View>;
  const choose = (id: string) => { select(id); setLinkError(false); if (!page) go('route'); };
  const single = stops.length === 1;
  const canRoute = stops.some(s => !!s.city);
  const [details, showDetails] = useState(false);
  // Don't pin a real-world address to an invented street. Keep city routes topological.
  const city = stops.some(s => !!s.city || !!s.address);
  const map = stop && (single && frame ? <Pressable accessibilityRole="button" accessibilityLabel={'Explore ' + stop.name}
    onPress={() => choose(stop.id)} style={{ height: 186, borderRadius: 18, overflow: 'hidden' }}>
    <Image source={{ uri: frame }} style={{ width: '100%', height: '100%' }} />
    {!!stop.city && <View style={[row, { position: 'absolute', left: 12, bottom: 12, borderRadius: 20,
      paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#101933cc' }]}>
      <Ionicons name="location" size={16} color="white" />
      <Text style={{ ...font.sub, color: 'white', fontWeight: '700' }}>{stop.city}</Text>
    </View>}
  </Pressable> : !city && !single ? <TripMap stops={stops} ids={today} active={stop.id} visited={state.visited}
    select={choose} /> : null);
  const timeline = !single && stop && <View style={{ gap: 2 }}>
    {today.map((id, i) => {
      const s = find(id), chosen = id === stop.id;
      return <Pressable key={id} accessibilityRole="button" accessibilityLabel={'View ' + s.name}
        accessibilityState={{ selected: chosen }} onPress={() => choose(id)}
        style={[row, { minHeight: 42, borderRadius: 12, paddingHorizontal: 10, backgroundColor: chosen ? c.accentSoft : 'transparent' }]}>
        {i < today.length - 1 && <View style={{ position: 'absolute', left: 21, top: '50%', height: '100%', width: 2, backgroundColor: c.line }} />}
        <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 14,
          backgroundColor: done(id) ? c.good : chosen ? c.accent : c.fill }}>
          {done(id) ? <Ionicons name="checkmark" size={14} color={c.onAccent} /> :
            <Text style={{ ...font.caption, fontWeight: '700', color: chosen ? c.onAccent : c.text }}>{i + 1}</Text>}
        </View>
        <Text numberOfLines={1} style={{ ...font.callout, color: chosen ? c.accent : c.text, fontWeight: '600', flex: 1 }}>{s.name}</Text>
        {!!s.time && <Text style={{ ...font.sub, color: c.sub }}>{s.time}</Text>}
        <Ionicons name="chevron-forward" color={c.faint} size={16} />
      </Pressable>;
    })}
  </View>;
  const dayPicker = (days.length > 1 || day > 1) && <ScrollView horizontal style={{ flexGrow: 0 }} showsHorizontalScrollIndicator={false}
    contentContainerStyle={{ gap: 6 }}>
    {days.map(d => <Pressable key={d} accessibilityRole="tab" accessibilityState={{ selected: d === day }}
      style={{ paddingHorizontal: 16, paddingVertical: 11, borderRadius: 22, backgroundColor: d === day ? c.accent : c.fill }}
      onPress={() => select(route.find(s => s.day === d && !done(s.id))?.id ?? route.find(s => s.day === d)!.id)}>
      <Text style={{ ...font.sub, color: d === day ? c.onAccent : c.sub, fontWeight: '700' }}>Day {d}</Text>
    </Pressable>)}
  </ScrollView>;
  const source = stop && entry && <View style={{ gap: 12 }}>
    {page === 'source' && !!frame && <Image source={{ uri: frame }} style={{ width: '100%', height: 300,
      borderRadius: 14, backgroundColor: c.fill }} resizeMode="contain" />}
    <View style={[row, { alignItems: 'flex-start' }]}>
      <View style={{ flex: 1, gap: 5 }}>
        <Text style={{ ...font.title, color: c.text }}>{stop.name}</Text>
        {!!(stop.city || stop.address) && <Text style={{ ...font.callout, color: c.sub }}>
          {[stop.address, stop.city].filter(Boolean).join(', ')}</Text>}
        {!!stop.time && <View style={row}><Ionicons name="time-outline" size={17} color={c.good} />
          <Text style={{ ...font.sub, color: c.good, fontWeight: '600' }}>In the video · {stop.time}</Text></View>}
      </View>
      {page !== 'source' && !single && !!frame && <Pressable accessibilityRole="button" accessibilityLabel="View original frame"
        onPress={() => go('source')}><Image source={{ uri: frame }} style={{ width: 72, height: 72, borderRadius: 15 }} /></Pressable>}
    </View>
    {!!entry.description && <Text style={{ ...font.body, color: c.text }}>{entry.description}</Text>}
    {Object.entries(stop.facts).map(([key, value]) => <View key={key} style={row}>
      <Ionicons name={factIcons[key]} size={18} color={c.accent} />
      <Text style={{ ...font.callout, flex: 1, color: c.text }}>{key.charAt(0).toUpperCase() + key.slice(1)} · {value}</Text>
    </View>)}
    <View style={[row, { flexWrap: 'wrap' }]}>
      {page === 'source' ? entry.open_url && button('Open original', 'open-outline', () => open(entry.open_url!)) :
        button(entry.t ? 'Source ' + entry.t : 'Source notes', 'film-outline', () => go('source'))}
      {button('Offline map', 'map-outline', () => {
        go(undefined); router.push({ pathname: '/offline-map', params: { item: String(card.id), version: card.source_version, stop: stop.id } });
      })}
      {stop.map && button('Search Maps', 'map-outline', () => open(stop.map!))}
      {button('Add to plan', 'add', () => { go(undefined); onAdd(entry); })}
    </View>
    {linkError && <Text style={{ ...font.sub, color: c.warn }}>Could not open the link.</Text>}
  </View>;
  const editRow = (id: string, i: number) => {
    const s = find(id), included = i >= 0;
    const d = route[i]?.day;
    return <View key={id} style={{ padding: 13, gap: 8, backgroundColor: c.card, borderRadius: 17 }}>
      <Pressable accessibilityRole="checkbox" accessibilityLabel={s.name} accessibilityState={{ checked: included }}
        aria-checked={included} disabled={disabled} onPress={() => void change(id, 'toggle')} style={[row, { minHeight: 44 }]}>
        <Ionicons name={included ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={included ? c.accent : c.faint} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ ...font.headline, color: c.text }}>{s.name}</Text>
          {!!(s.time || s.city) && <Text style={{ ...font.sub, color: c.sub }}>{[s.city, s.time && 'Video suggests ' + s.time].filter(Boolean).join(' · ')}</Text>}
        </View>
        {done(id) && <Ionicons name="footsteps" color={c.good} size={17} />}
      </Pressable>
      {included && <View style={[row, { gap: 5 }]}>
        {button('Earlier day for ' + s.name, 'remove', () => void change(id, 'earlier'), false, disabled || d <= 1, true)}
        <Text style={{ ...font.sub, textAlign: 'center', fontWeight: '600', color: c.text }}>Day {d}</Text>
        {button('Later day for ' + s.name, 'add', () => void change(id, 'later'), false, disabled || d >= 99, true)}
        <View style={{ flex: 1 }} />
        {button('Move ' + s.name + ' up', 'arrow-up', () => void change(id, 'up'), false, disabled || route[i - 1]?.day !== d, true)}
        {button('Move ' + s.name + ' down', 'arrow-down', () => void change(id, 'down'), false, disabled || route[i + 1]?.day !== d, true)}
      </View>}
    </View>;
  };
  const close = () => go(page === 'source' || (page === 'edit' && route.length) ? 'route' : undefined);
  return <View style={[{ padding: 14, gap: 13, backgroundColor: c.card, borderRadius: 22, marginVertical: 8 }, shadow(c)]}>
    {canRoute && <AutoJourney card={card} revision={state.revision} />}
    {canRoute && button(details ? 'Hide video itinerary' : 'Video itinerary & visits',
      details ? 'chevron-up' : 'trail-sign-outline', () => showDetails(!details))}
    {(!canRoute || details) && <>
    <View style={row}><Ionicons name="trail-sign" size={25} color={c.accent} />{counter}
      {button('Edit trip', 'options-outline', () => go('edit'))}</View>
    {notice}
    {map}
    {stop && <>
      {dayPicker}
      {button('Locate on offline map', 'map-outline', () =>
        router.push({ pathname: '/offline-map', params: { item: String(card.id), version: card.source_version, stop: stop.id } }))}
      {single ? <Text style={{ ...font.headline, color: c.text }}>{stop.name}</Text> :
        today.length <= 5 || city ? timeline : <Text style={{ ...font.callout, color: c.sub }}>Day {day} · {today.length} stops</Text>}
      {button(single ? 'View place' : remaining.length ? state.visited.length ? 'Continue trip' : 'Explore route' : 'Review trip',
        'navigate-outline', () => go('route'), true)}
    </>}
    </>}
    {!!page && <Modal visible animationType={reduced ? 'none' : 'slide'} onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <View style={{ alignSelf: 'center', maxWidth: 600, flex: 1, width: '100%', paddingHorizontal: 16 }}>
          <View style={[row, { paddingVertical: 10 }]}>
            {page === 'route' ? counter : <Text style={{ ...font.title, flex: 1, color: c.text }}>
              {page === 'edit' ? 'Edit trip' : 'Source' + (entry?.t ? ' · ' + entry.t : '')}</Text>}
            {page === 'route' && button('Edit itinerary', 'options-outline', () => go('edit'), false, false, true)}
            {button(page === 'route' ? 'Close trip' : 'Done', page === 'route' ? 'close' : 'checkmark', close, false, false, page === 'route')}
          </View>
          {notice}
          <Reveal fill change={page}>
            <ScrollView key={page} contentContainerStyle={{ gap: 12, paddingBottom: 30 }}>
              {page === 'edit' ? <>
                <Text style={{ ...font.callout, color: c.sub }}>Pick stops, adjust the day with − or + and use the arrows to reorder. Changes save automatically.</Text>
                {route.map((s, i) => editRow(s.id, i))}
                {stops.some(s => !route.some(r => r.id === s.id)) && <Text style={{ ...font.headline, color: c.sub }}>Other stops</Text>}
                {stops.filter(s => !route.some(r => r.id === s.id)).map(s => editRow(s.id, -1))}
                {button('Use video order', 'refresh-outline', () => void sync({ ...state, stops: suggested(stops) }), false, disabled)}
              </> : page === 'source' ? source : stop ? <>
                {dayPicker}
                {map}
                {!single && <View style={row}>
                  {button('Previous stop', 'chevron-back', () => select(route[route.indexOf(active) - 1].id), false, active === route[0], true)}
                  <View style={{ flex: 1, alignItems: 'center', gap: 3 }}>
                    <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>Stop {today.indexOf(stop.id) + 1} of {today.length}</Text>
                    <Text numberOfLines={1} style={{ ...font.sub, color: c.sub }}>{!remaining.length ? 'All stops visited' :
                      next ? 'Next up · ' + find(next).name : 'Last stop to visit'}</Text>
                  </View>
                  {button('Next stop', 'chevron-forward', () => select(route[route.indexOf(active) + 1].id), false, active === route.at(-1), true)}
                </View>}
                <Reveal change={stop.id}><View style={{ backgroundColor: c.card, borderRadius: 20, padding: 16 }}>{source}</View></Reveal>
                {timeline}
              </> : button('Choose stops', 'add', () => go('edit'))}
            </ScrollView>
          </Reveal>
          {page === 'route' && stop && <View style={[row, { paddingVertical: 12 }]}>
            {button(done(stop.id) ? 'Undo visit' : next ? 'Visited · Next stop' : 'Mark visited', 'checkmark-circle-outline',
              () => void change(stop.id, 'visit'), true, disabled)}
          </View>}
        </View>
      </SafeAreaView>
    </Modal>}
  </View>;
}
