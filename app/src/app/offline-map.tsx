import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { StreetMap } from '../components/StreetMap';
import { api, ApiError } from '../lib/api';
import { coordinates, distance, inputs, Pack, Pin, pinKey, PlaceInput, placeQuery, sameOrder, terms } from '../lib/mapKit';
import { planScope } from '../lib/plans';
import { font, useTheme } from '../lib/theme';

const builtIn = [require('../../assets/hangzhou.json'), require('../../assets/london.json')] as Pack[];
const row = { flexDirection: 'row' as const, gap: 8, alignItems: 'center' as const };
type Icon = React.ComponentProps<typeof Ionicons>['name'];

export default function OfflineMaps() {
  const { c } = useTheme();
  const { item, stop, version } = useLocalSearchParams<{ item?: string; stop?: string; version?: string }>();
  const [scope, setScope] = useState('');
  const [library, setLibrary] = useState<PlaceInput[]>([]);
  const [stored, setStored] = useState<Pack[]>([]);
  const [pack, setPack] = useState<Pack>(builtIn[0]);
  const [visited, mark] = useState<number[]>([]);
  const [active, select] = useState(0);
  const [page, show] = useState<'map' | 'edit' | 'shelf'>('map');
  const [draft, setDraft] = useState<Pin[]>([]);
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<PlaceInput>();
  const [day, setDay] = useState(0);
  const [results, setResults] = useState<Pin[]>([]);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [offline, ready] = useState(Platform.OS !== 'web');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const mounted = useRef(true);
  const key = scope + 'pack.';
  const history = scope + 'history.';
  useEffect(() => {
    mounted.current = true;
    if (Platform.OS === 'web' && !__DEV__ && 'serviceWorker' in navigator) {
      const onReady = (e: MessageEvent) => { if (e.data === 'saveful-map-ready') ready(true); };
      navigator.serviceWorker.addEventListener('message', onReady);
      void navigator.serviceWorker.register('/offline-map-sw.js', { scope: '/offline-map' }).then(async reg => {
        const worker = reg.installing || reg.waiting || reg.active;
        if (!worker) return;
        const warm = () => {
          if (worker.state !== 'activated') return;
          void Ionicons.loadFont().then(() => {
            const files = performance.getEntriesByType('resource').map(r => r.name)
              .filter(s => s.startsWith(location.origin + '/_expo/') || s.startsWith(location.origin + '/assets/'));
            worker.postMessage({ type: 'saveful-warm', files });
          }).catch(() => {});
          worker.removeEventListener('statechange', warm);
        };
        worker.addEventListener('statechange', warm);
        warm();
      }).catch(() => {});
      return () => { mounted.current = false; navigator.serviceWorker.removeEventListener('message', onReady); };
    }
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [page, draft.length, source]);
  const changePage = (to: typeof page) => { show(to); setConfirm(false); setNotice(''); };
  const fill = (input?: PlaceInput) => {
    setSource(input);
    setQuery(input ? placeQuery(input) : '');
    setResults([]); setNotice('');
  };
  useFocusEffect(useCallback(() => {
    let live = true;
    void (async () => {
      const prefix = 'saveful.maps.v1.' + await planScope() + '.';
      const all = (await AsyncStorage.getAllKeys()).filter(k => k.startsWith(prefix + 'pack.'));
      const saved: Pack[] = [];
      for (const id of all.sort().reverse()) {
        try {
          const value = JSON.parse(await AsyncStorage.getItem(id) || 'null');
          if (value?.area?.tiles?.length && value.points?.length) saved.push(value);
        } catch { /* Ignore an unreadable download without hiding other maps. */ }
      }
      const last = await AsyncStorage.getItem(prefix + 'last');
      const linked = (p: Pin) => !!p.origin && p.origin.item === Number(item) &&
        version === p.origin.version && (!stop || p.origin.index === stop);
      const previous = saved.find(p => p.points.some(linked));
      const current = previous || [...saved, ...builtIn].find(p => p.id === last) || saved[0] || builtIn[0];
      const progress = JSON.parse(await AsyncStorage.getItem(prefix + 'history.' + current.id) || '[]');
      if (!live) return;
      setScope(prefix); setStored(saved); setPack(current); mark(progress);
      select(Math.max(0, current.points.findIndex((_, i) => !progress.includes(i))));
      if (previous) { show('map'); select(current.points.findIndex(linked)); return; }
      if (item) {
        show('edit'); setDraft([]); setBusy('Opening save…');
        try {
          const card = await api.get(Number(item));
          if (!live) return;
          if (version && card.source_version !== version) { setNotice('The save changed. Reopen the video.'); return; }
          let entries = inputs(card);
          if (card.travel) {
            const itinerary = await api.itinerary(card.id, card.travel.version).catch(() => null);
            if (!live) return;
            if (itinerary) {
              const ordered = itinerary.stops.flatMap(s => {
                const input = entries.find(e => e.index === s.id);
                return input ? [{ ...input, day: s.day }] : [];
              });
              entries = [...ordered, ...entries.filter(p => !ordered.some(o => o.index === p.index))
                .map(p => ({ ...p, route: false, day: undefined }))];
            }
          }
          const entity = stop?.startsWith('entity-') ? card.entities[Number(stop.slice(7))] : undefined;
          const target: PlaceInput | undefined = entity?.kind === 'place' ? { name: entity.name,
            address: [entity.address, entity.city].filter(Boolean).join(', '), source: card.title,
            item: card.id, version: card.source_version, index: stop } :
            entries.find(p => p.index === stop);
          const sourcePlace = entries.find(p => p.index === stop) ?? target ?? (!stop ? entries[0] : undefined);
          setLibrary(entries); fill(sourcePlace);
          setDay(entries.find(p => p.index === sourcePlace?.index)?.day ?? 0);
          if (stop && !target) setNotice('The save changed. Choose a place again.');
        } catch { if (live) setNotice('Connect to open a new save. Downloaded maps are still available.'); }
        finally { if (live) setBusy(''); }
      }
    })().catch(() => { if (live) setNotice('Device storage is unavailable.'); });
    return () => { live = false; };
  }, [item, stop, version]));
  const openPack = async (p: Pack, progress?: number[]) => {
    const seen = progress ?? JSON.parse(await AsyncStorage.getItem(history + p.id) || '[]');
    setPack(p); mark(seen); select(Math.max(0, p.points.findIndex((_, i) => !seen.includes(i))));
    changePage('map');
    await AsyncStorage.setItem(scope + 'last', p.id);
  };
  const execute = async (message: string, fn: () => Promise<void>) => {
    if (busy || !scope) return;
    setBusy(message); setNotice('');
    try { await fn(); } catch (e) {
      setNotice(e instanceof ApiError ? e.message : message === 'Saving…' ?
        'Could not write to this device. Check free space.' : 'Could not connect. Your previous downloads are safe.');
    } finally { if (mounted.current) setBusy(''); }
  };
  const start = (existing: boolean) => {
    setDraft(existing ? pack.points : []); setTitle(existing ? pack.title : '');
    fill(); changePage('edit');
  };
  const requestPlaces = () => execute('Reading saves…', async () => {
    const places = (await api.list({ status: 'analyzed' })).flatMap(inputs);
    setLibrary(places); setDay(0); fill();
    if (!places.length) setNotice('No places found in your analyzed saves yet.');
  });
  const search = () => execute('Locating…', async () => {
    const q = query.trim();
    const point = coordinates(q);
    setResults([]);
    if (point) {
      setResults([{ ...point, name: source?.name || point.name }]);
      return;
    }
    if (/^https?:|^geo:|^[-+\d. ]+[,，][-+\d. ]+$/i.test(q)) {
      setNotice('Paste a place name or WGS84 latitude, longitude. Short links cannot be resolved.'); return;
    }
    const options = await api.findPlace(q);
    setResults(options.filter((p, i) => options.findIndex(v => pinKey(v) === pinKey(p)) === i));
    if (!options.length) setNotice('Try the local name and city, or paste latitude, longitude.');
  });
  const add = (pin: Pin) => {
    if (draft.some(p => pinKey(p) === pinKey(pin))) { setNotice('Already in this route.'); return; }
    if (draft.length >= 12) { setNotice('Up to 12 stops per map.'); return; }
    const origin = source?.item && source.index && source.version
      ? { item: source.item, version: source.version, index: source.index } : undefined;
    setDraft([...draft, { ...pin, origin }]); fill();
  };
  const save = () => execute('Downloading streets…', async () => {
    const match = [...stored, ...builtIn].find(p => sameOrder(p.points, draft));
    const area = match && (draft.length === 1 || match.area.walk) ? match.area : await api.mapArea(draft);
    const name = title.trim() || draft[0].name + (draft.length > 1 ? ' → ' + draft[draft.length - 1].name : '');
    if (match && match.area === area && match.title === name && JSON.stringify(match.points) === JSON.stringify(draft)) { await openPack(match); return; }
    const id = Date.now().toString();
    const p: Pack = { id, title: name, points: draft, area, saved: new Date().toISOString().slice(0, 10) };
    try { await AsyncStorage.setItem(key + id, JSON.stringify(p)); }
    catch { setNotice('Not enough storage. Remove an unused map first.'); return; }
    setStored(prev => [p, ...prev]); await openPack(p, []);
  });
  const remove = () => execute('Saving…', async () => {
    await AsyncStorage.multiRemove([key + pack.id, history + pack.id]);
    setStored(stored.filter(s => s.id !== pack.id));
    await openPack(builtIn[0]);
  });
  const visit = () => execute('Saving…', async () => {
    const undo = visited.includes(active);
    const seen = undo ? visited.filter(i => i !== active) : [...visited, active];
    await AsyncStorage.setItem(history + pack.id, JSON.stringify(seen));
    mark(seen);
    if (!undo) {
      const i = pack.points.findIndex((_, j) => j > active && !seen.includes(j));
      const fallback = pack.points.findIndex((_, j) => !seen.includes(j));
      if (fallback >= 0) select(i < 0 ? fallback : i);
    }
  });

  const muted = { ...font.sub, color: c.sub };
  const strong = { ...font.headline, color: c.text };
  const card = { backgroundColor: c.card, padding: 14, borderRadius: 18, gap: 8 };
  const input = { color: c.text, fontSize: 16, minHeight: 46, paddingHorizontal: 12, backgroundColor: c.fill, borderRadius: 13 };
  const button = (label: string, icon: Icon, action: () => void, primary = false, off = false, small = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={action} disabled={!!busy || !scope || off}
      style={({ pressed }) => [row, { backgroundColor: primary ? c.accent : c.accentSoft, minHeight: 42, borderRadius: 14,
        justifyContent: 'center', paddingHorizontal: small ? 10 : 13, opacity: off || busy ? .45 : pressed ? .72 : 1 }]}>
      <Ionicons name={icon} size={18} color={primary ? c.onAccent : c.accent} />
      {!small && <Text style={{ ...font.sub, color: primary ? c.onAccent : c.accent, fontWeight: '700', flexShrink: 1 }}>{label}</Text>}
    </Pressable>;
  const { points, area } = pack;
  const pin = points[active] || points[0];
  const walk = area.walk;
  const summary = walk ? distance(walk.metres) + '  ·  ~' + Math.max(1, Math.round(walk.seconds / 60)) + ' min walk'
    : points.length === 1 ? 'Saved place' : 'Pins only · No walking route available';
  const days = item && library.every(p => p.item === Number(item)) ?
    [...new Set(library.flatMap(p => p.route && p.day ? [p.day] : []))] : [];
  const options = library.filter(v => (!day || v.day === day) && (source || !query.trim() ||
    [v.name, v.local, v.address, v.source].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const swap = (i: number, j: number) => {
    const copy = [...draft]; [copy[i], copy[j]] = [copy[j], copy[i]]; setDraft(copy);
  };

  return <View style={{ width: '100%', maxWidth: 720, alignSelf: 'center', flex: 1, backgroundColor: c.bg }}>
    <View style={[row, { paddingHorizontal: 16, paddingVertical: 8 }]}>
      <Text style={{ ...strong, flex: 1 }}>{page === 'map' ? pack.title : page === 'edit' ? 'Plan a route' : 'My maps'}</Text>
      {page === 'map' ? button('My maps', 'layers-outline', () => changePage('shelf')) :
        button('Close', 'close', () => changePage('map'), false, false, true)}
    </View>
    {!!busy && <View style={[row, { padding: 12 }]}><ActivityIndicator color={c.accent} /><Text style={muted}>{busy}</Text></View>}
    {!!notice && <Text accessibilityLiveRegion="polite" style={{ ...muted, color: c.warn, marginHorizontal: 16, marginBottom: 8 }}>{notice}</Text>}
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 60, gap: 12 }}>
      {page === 'map' && <>
        <StreetMap key={pack.id} pack={pack} active={active} select={select} visited={visited} />
        <View style={row}>
          <Ionicons name="walk" size={20} color={c.accent} />
          <Text style={{ ...font.callout, flex: 1, fontWeight: '600', color: c.text }}>{summary}</Text>
          <Text style={{ ...muted, color: c.good }}>{visited.length}/{points.length} visited</Text>
        </View>
        <View style={row}>
          <View style={{ flex: 1 }}>{button('New map', 'add-circle-outline', () => start(false), true)}</View>
          <View style={{ flex: 1 }}>{button('Edit route', 'options-outline', () => start(true))}</View>
        </View>
        <View style={card}>
          {points.map((p, i) => <Pressable key={i} accessibilityRole="button" accessibilityLabel={'Select ' + p.name}
            accessibilityState={{ selected: active === i }} onPress={() => select(i)}
            style={[row, { minHeight: 44, borderRadius: 12, backgroundColor: i === active ? c.accentSoft : c.card, padding: 7 }]}>
            <View style={{ borderRadius: 13, backgroundColor: visited.includes(i) ? c.good : c.accent, width: 26, height: 26,
              alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: c.onAccent, fontWeight: '700' }}>{visited.includes(i) ? '✓' : i + 1}</Text>
            </View>
            <Text style={{ ...font.callout, color: c.text, flex: 1, fontWeight: '600' }}>{p.name}</Text>
            {!!walk && i > 0 && <Text style={muted}>+ {distance(walk.legs[i-1])}</Text>}
          </Pressable>)}
          <Text selectable style={muted}>{pin.name} · {pin.address}</Text>
          <Text selectable style={muted}>{pin.lat.toFixed(6)}, {pin.lon.toFixed(6)}</Text>
          {!!pin.origin && button('Open saved video', 'videocam-outline', () => router.push({
            pathname: '/item/[id]', params: { id: String(pin.origin!.item), version: pin.origin!.version },
          }))}
          {button(visited.includes(active) ? 'Undo visit' : 'Mark visited', 'checkmark-circle-outline', visit)}
        </View>
        <Text style={muted}>{offline ? 'Available offline' : 'Map stored locally'} · {pack.saved}
          {walk ? ' · Walking estimate via OSRM / FOSSGIS' : ''}</Text>
        {stored.some(p => p.id === pack.id) && button(confirm ? 'Confirm delete' : 'Delete map', 'trash-outline',
          () => confirm ? remove() : setConfirm(true))}
      </>}
      {page === 'shelf' && <>
        {button('New map', 'add-circle-outline', () => start(false), true)}
        {[...stored, ...builtIn].map(p => <Pressable key={p.id} accessibilityRole="button" disabled={!!busy}
          onPress={() => execute('Opening map…', () => openPack(p))} style={[card, row]}>
          <Ionicons name="map-outline" size={25} color={c.accent} />
          <View style={{ flex: 1, gap: 4 }}><Text style={strong}>{p.title}</Text>
            <Text style={muted}>{p.points.length} {p.points.length === 1 ? 'place' : 'stops'} · {p.saved}</Text></View>
          <Ionicons name={p.id === pack.id ? 'checkmark-circle' : 'chevron-forward'} size={18} color={c.accent} />
        </Pressable>)}
        <Text style={muted}>Maps and visits are saved on this device for this library.</Text>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright').catch(() => {})}>
          <Text style={{ ...muted, color: c.accent }}>Map data © OpenStreetMap contributors · ODbL 1.0</Text>
        </Pressable>
      </>}
      {page === 'edit' && <>
        <TextInput value={title} maxLength={70} editable={!busy} onChangeText={setTitle} placeholder="Route name (optional)" placeholderTextColor={c.faint} style={input} />
        {draft.map((p, i) => <View key={pinKey(p)} style={row}>
          <Text style={{ ...font.callout, color: c.text, flex: 1, fontWeight: '600' }}>{i + 1}. {p.name}</Text>
          {button('Move up ' + p.name, 'arrow-up', () => swap(i, i-1), false, !i, true)}
          {button('Move down ' + p.name, 'arrow-down', () => swap(i, i+1), false, i === draft.length-1, true)}
          {button('Remove ' + p.name, 'close', () => setDraft(draft.filter((_, j) => i !== j)), false, false, true)}
        </View>)}
        {!!draft.length && button('Save offline map', 'download-outline', save, true)}
        <View style={card}>
          <Text style={strong}>Add a stop</Text>
          {source && <Text style={muted}>From {source.source}</Text>}
          {!!source && terms(source).length > 1 && <View style={[row, { flexWrap: 'wrap' }]}>
            {terms(source).map(term => <Pressable key={term} disabled={!!busy} accessibilityRole="button"
              onPress={() => { setQuery(placeQuery(source, term)); setResults([]); setNotice(''); }}
              style={{ padding: 10, borderRadius: 13, backgroundColor: query === placeQuery(source, term) ? c.accentSoft : c.fill }}>
              <Text style={{ ...font.callout, color: c.accent }}>{term}</Text>
            </Pressable>)}
          </View>}
          <TextInput style={input} accessibilityLabel="Place or coordinates" autoCapitalize="none" autoCorrect={false}
            placeholder="Place and city, or lat, lon" placeholderTextColor={c.faint} value={query} editable={!busy} maxLength={180}
            onChangeText={v => { setQuery(v); setResults([]); setNotice(''); if (!v) setSource(undefined); }}
            onSubmitEditing={() => { if (query.trim().length > 1) void search(); }} />
          <View style={row}>
            <View style={{ flex: 1 }}>{button('Find place', 'search', search, true, query.trim().length < 2)}</View>
            {button('From saves', 'bookmark-outline', requestPlaces)}
          </View>
          {results.map((p, i) => <Pressable key={i} accessibilityRole="button" accessibilityLabel={'Add ' + p.name}
            disabled={!!busy} onPress={() => add(p)} style={[row, { paddingVertical: 9, borderTopWidth: 1, borderColor: c.line }]}>
            <View style={{ flex: 1, gap: 4 }}><Text style={strong}>{p.name}</Text><Text style={muted}>{p.address}</Text>
              <Text style={muted}>{p.lat.toFixed(5)}, {p.lon.toFixed(5)}</Text></View>
            <Ionicons name="add-circle" color={c.accent} size={24} />
          </Pressable>)}
          <Text style={muted}>Search sends the query to Photon. Saving downloads OpenFreeMap streets and requests a walking route from FOSSGIS using the selected coordinates.</Text>
        </View>
        {!results.length && !!library.length && <View style={card}><Text style={strong}>From your saves</Text>
          {days.length > 1 && <View style={[row, { flexWrap: 'wrap' }]}>
            {[0, ...days].map(d => <Pressable key={d} accessibilityRole="tab" accessibilityState={{ selected: d === day }}
              onPress={() => { setDay(d); fill(); }} style={{ backgroundColor: d === day ? c.accent : c.fill,
                borderRadius: 15, paddingHorizontal: 12, paddingVertical: 10 }}>
              <Text style={{ ...font.sub, color: d === day ? c.onAccent : c.text }}>{d ? 'Day ' + d : 'All'}</Text>
            </Pressable>)}
          </View>}
          {options.map((place, i) => <Pressable key={i} accessibilityRole="button" disabled={!!busy} onPress={() => { fill(place); }}
            style={{ gap: 4, paddingVertical: 8 }}><Text style={{ ...font.callout, color: c.text, fontWeight: '600' }}>{place.local || place.name}</Text>
            <Text numberOfLines={2} style={muted}>{[place.address, place.local ? place.name : place.source].filter(Boolean).join(' · ')}</Text>
          </Pressable>)}
        </View>}
      </>}
    </ScrollView>
  </View>;
}
