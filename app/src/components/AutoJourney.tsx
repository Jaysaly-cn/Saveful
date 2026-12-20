import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { api, ApiError, Card, DayMap, Journey, LocatedStop } from '../lib/api';
import { coordinates, distance, Pack, Pin } from '../lib/mapKit';
import { planScope } from '../lib/plans';
import { font, useTheme } from '../lib/theme';
import { StreetMap } from './StreetMap';

const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 };
const LOAD_ERROR = 'Could not load locations.';
type Icon = React.ComponentProps<typeof Ionicons>['name'];

export function AutoJourney({ card, revision }: { card: Card; revision: number }) {
  const { c } = useTheme();
  const version = card.travel!.version;
  const id = card.id;
  const [journey, load] = useState<Journey>();
  const [day, setDay] = useState(0);
  const [shorter, optimize] = useState(true);
  const [result, draw] = useState<{ key: string; value: DayMap }>();
  const [busy, setBusy] = useState(false);
  const [review, expand] = useState(false);
  const [focus, select] = useState('');
  const [editing, edit] = useState('');
  const [query, type] = useState('');
  const [candidates, options] = useState<Pin[]>([]);
  const [message, notify] = useState('');
  const [failure, warn] = useState<{ key: string; message: string }>();
  const [reload, refresh] = useState(0);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const data = await api.journey(id, version);
        if (!live) return;
        load(old => old && old.generation > data.generation ? old : data);
        if (data.rows.some(r => r.status === 'pending')) timer = setTimeout(read, 2300);
      } catch { if (live) notify(LOAD_ERROR); }
    };
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, [id, version, revision, reload]);

  const all = journey?.rows ?? [];
  const days = [...new Set(all.map(r => r.day))];
  const current = days.includes(day) ? day : days[0];
  const today = all.filter(r => r.day === current);
  const pending = today.filter(r => r.status === 'pending').length;
  const chosen = today.filter(r => r.pin && !r.optional);
  const unresolved = today.filter(r => !r.optional && !r.pin && r.status !== 'pending');
  const tooMany = chosen.length > 12;
  const valid = !!chosen.length && !pending && !tooMany;
  const order = JSON.stringify(chosen.map(r => [r.id, r.pin?.lat, r.pin?.lon, r.visited]));
  const optimizeNow = shorter && chosen.length >= 3;
  const key = JSON.stringify([id, version, current, optimizeNow, order, revision, attempt, reload]);
  const route = result?.key === key ? result.value : undefined;
  const mapError = failure?.key === key && !route ? failure.message : '';
  const refreshing = valid && !route && !mapError;
  useEffect(() => {
    if (!valid) return;
    let live = true;
    const timer = setTimeout(() => {
      api.dayMap(id, version, current, optimizeNow, attempt > 0).then(data => {
        if (live) draw({ key, value: data });
      }).catch(e => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 409) refresh(n => n + 1);
        else warn({ key, message: e instanceof ApiError ? e.message : 'Map unavailable. Try again.' });
      });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [id, key, version, current, optimizeNow, attempt, valid]);

  const ordered = route?.ids.map(k => chosen.find(s => s.id === k)).filter((s): s is LocatedStop => !!s) ?? chosen;
  const active = Math.max(0, ordered.findIndex(r => r.id === focus));
  const walk = route?.area.walk;
  const title = (ordered[0]?.city || card.title) + ' · Day ' + current;
  const pack: Pack | undefined = route && ordered.length === route.ids.length && ordered.length ? {
    id: 'journey-' + id + '-' + current, title, saved: new Date().toISOString().slice(0, 10),
    points: ordered.map(r => ({ ...r.pin!, name: r.name,
      origin: { item: id, index: r.source, version: card.source_version! } })), area: route.area,
  } : undefined;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); notify('');
    try { await fn(); } catch (e) {
      if (e instanceof ApiError && e.status === 409) refresh(n => n + 1);
      notify(e instanceof ApiError ? e.message : 'Could not complete that action. Try again.');
    } finally { setBusy(false); }
  };
  const decide = (s: LocatedStop, action: { pin?: Pin; include?: boolean }) => run(async () => {
    if (!journey) return;
    const edited = await api.resolveStop(id, version, journey.generation, s.id, action);
    load(old => old && old.generation > edited.generation ? old : edited);
    if (action.pin) select(s.id);
    edit(''); options([]); retry(0);
  });
  const download = () => run(async () => {
    if (!pack) return;
    const prefix = 'saveful.maps.v1.' + await planScope() + '.';
    const saved = { ...pack, id: String(Date.now()) };
    await AsyncStorage.setItem(prefix + 'pack.' + saved.id, JSON.stringify(saved));
    await AsyncStorage.setItem(prefix + 'last', saved.id);
    router.push('/offline-map');
  });
  const button = (label: string, icon: Icon, press: () => void, on = false, off = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={busy || off} onPress={press}
      style={[row, { minHeight: 42, borderRadius: 14, paddingHorizontal: 12, justifyContent: 'center',
        backgroundColor: on ? c.accent : c.accentSoft, opacity: busy || off ? .48 : 1 }]}>
      <Ionicons name={icon} size={17} color={on ? c.onAccent : c.accent} />
      <Text style={{ ...font.sub, fontWeight: '700', color: on ? c.onAccent : c.accent, flexShrink: 1 }}>{label}</Text>
    </Pressable>;
  const reviewRow = (s: LocatedStop) => {
    const expanded = editing === s.id;
    return <View key={s.id} style={{ gap: 7, borderTopWidth: 1, borderColor: c.line, paddingVertical: 7 }}>
      <View style={row}>
        <Pressable accessibilityRole="checkbox" aria-checked={!s.optional} accessibilityLabel={'Include ' + s.name}
          accessibilityState={{ checked: !s.optional }} disabled={busy || !!pending} onPress={() => void decide(s, { include: s.optional })}
          style={{ minWidth: 36, minHeight: 44, justifyContent: 'center' }}>
          <Ionicons name={s.optional ? 'square-outline' : 'checkbox'} size={22} color={c.accent} />
        </Pressable>
        <Pressable style={{ flex: 1, gap: 3 }} accessibilityRole="button" accessibilityLabel={'Check ' + s.name}
          onPress={() => { edit(expanded ? '' : s.id); type([s.name, s.city].join(' ').trim()); options(s.options); notify(''); }}>
          <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }}>{s.name}</Text>
          <Text numberOfLines={2} style={{ ...font.sub, color: s.pin || s.optional ? c.sub : c.warn }}>
            {s.optional ? 'Not in route' : s.pin ? s.pin.address || s.pin.name : s.status === 'failed' ?
              'Lookup failed' : s.status === 'pending' ? 'Locating…' : 'Check location'}{s.fixed ? ' · Timed' : ''}</Text>
        </Pressable>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={c.faint} size={17} />
      </View>
      {expanded && <>
        <View style={row}>
          <TextInput accessibilityLabel="Place or coordinates" placeholder="Place and city, or lat, lon" placeholderTextColor={c.faint}
            maxLength={180} value={query} onChangeText={v => { type(v); options([]); }}
            style={{ flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: c.fill, color: c.text, paddingHorizontal: 10 }} />
          {button('Find', 'search', () => run(async () => {
            const point = coordinates(query);
            const list = point ? [point] : await api.findPlace(query.trim());
            options(list); if (!list.length) notify('No match. Try the local name and city.');
          }), false, query.trim().length < 2)}
        </View>
        {candidates.map((p, i) => <Pressable key={i} accessibilityLabel={'Use ' + p.name + ' ' + (i+1)}
          accessibilityRole="button" disabled={busy || !!pending} onPress={() => decide(s, { pin: p, include: true })}
          style={[row, { padding: 10, backgroundColor: c.bg, borderRadius: 12 }]}>
          <View style={{ flex: 1 }}><Text style={{ ...font.callout, color: c.text }}>{p.name}</Text>
            <Text style={{ ...font.sub, color: c.sub }}>{p.address} · {p.lat.toFixed(5)}, {p.lon.toFixed(5)}</Text></View>
          <Ionicons name="checkmark-circle-outline" size={22} color={c.accent} />
        </Pressable>)}
      </>}
    </View>;
  };
  return <View style={{ gap: 11 }}>
    <View style={row}>
      <Ionicons name="map" color={c.accent} size={22} />
      <Text style={{ ...font.headline, flex: 1, color: c.text }}>Daily routes</Text>
      {busy && <ActivityIndicator color={c.accent} />}
    </View>
    {days.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
      {days.map(d => <Pressable key={d} accessibilityRole="tab" accessibilityState={{ selected: d === current }}
        onPress={() => { setDay(d); select(''); edit(''); expand(false); notify(''); optimize(true); retry(0); }}
        style={{ minHeight: 42, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 18, backgroundColor: d === current ? c.accent : c.fill }}>
        <Text style={{ ...font.callout, color: d === current ? c.onAccent : c.text, fontWeight: '600' }}>Day {d}</Text>
      </Pressable>)}
    </ScrollView>}
    {!!message && (message === LOAD_ERROR || !journey
      ? <Pressable accessibilityRole="button" onPress={() => { notify(''); refresh(n => n + 1); }}>
        <Text style={{ ...font.sub, color: c.warn }}>{message} · <Text style={{ fontWeight: '700' }}>Refresh</Text></Text></Pressable>
      : <Text accessibilityRole="alert" style={{ ...font.sub, color: c.warn }}>{message}</Text>)}
    {!journey && !message && <ActivityIndicator color={c.accent} />}
    {journey && !today.length && <Text style={{ ...font.sub, color: c.sub }}>Restore a stop in Video itinerary to plan a route.</Text>}
    {!!today.length && <>
      <View style={row}>
        <Text style={{ ...font.sub, flex: 1, color: c.sub }}>{pending ? 'Locating ' + pending + ' more…' :
          chosen.length + ' mapped' + (unresolved.length ? ' · ' + unresolved.length + ' to check' : '')}</Text>
        {button(unresolved.length && !review ? 'Check places' : review ? 'Done' : 'Choose stops',
          review ? 'checkmark' : 'options-outline', () => { expand(!review); edit(''); })}
      </View>
      {(!!pending || refreshing) && <ActivityIndicator color={c.accent} />}
      {tooMany && <Text style={{ ...font.sub, color: c.warn }}>Choose up to 12 stops for this day.</Text>}
      {!!mapError && button(mapError + ' Retry', 'refresh', () => retry(n => n + 1))}
      {pack && <>
        <StreetMap key={key} pack={pack} active={active} select={i => select(ordered[i].id)}
          visited={ordered.flatMap((r, i) => r.visited ? [i] : [])} height={248} />
        <Text style={{ ...font.callout, fontWeight: '600', color: c.text }}>{walk ?
          distance(walk.metres) + '  ·  ~' + Math.round(walk.seconds / 60) + ' min walking' :
          chosen.length > 1 ? 'Locations only · No reliable walking route' : ordered[0]?.pin?.address}</Text>
        <Text style={{ ...font.sub, color: c.sub }}>{ordered.map(r => r.name).join(' → ')}</Text>
        {!!focus && ordered.some(r => r.id === focus) && <Text style={{ ...font.sub, color: c.accent }}>
          {ordered[active].name} · {ordered[active].pin?.address}</Text>}
        {route?.result === 'shorter' && walk && <Text style={{ ...font.sub, color: c.good }}>
          {distance(route.original! - walk.metres)} less walking · First stop and timed visits kept in place</Text>}
        {route?.result === 'unchanged' && <Text style={{ ...font.sub, color: c.good }}>No shorter walk found. Kept your order.</Text>}
        {route?.result === 'unavailable' && <Text style={{ ...font.sub, color: c.warn }}>Could not verify a shorter walk. Kept your order.</Text>}
        <View style={[row, { flexWrap: 'wrap' }]}>
          {chosen.length > 2 && !!walk && button(shorter ? 'Original order' : 'Optimize walk', 'shuffle-outline',
            () => { optimize(!shorter); retry(0); }, !shorter)}
          {button('Save offline', 'download-outline', download)}
        </View>
      </>}
      {review && <>
        {today.some(r => r.status === 'failed') && button('Retry missed places', 'refresh-outline', () => run(async () => {
          await api.journey(id, version, true); refresh(n => n + 1);
        }))}
        <Text style={{ ...font.sub, color: c.sub }}>Tap a name to check its location. Unconfirmed stops stay off the map.</Text>
        {[...unresolved, ...today.filter(s => !unresolved.includes(s))].map(reviewRow)}
      </>}
    </>}
  </View>;
}
