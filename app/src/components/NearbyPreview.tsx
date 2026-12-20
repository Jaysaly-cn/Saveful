import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, type Card, onMeChanged } from '../lib/api';
import { checkArrival, type PlacePreview, placePreviews, samePlaceSource, sampleFlorist, venueKey } from '../lib/nearby';
import { planScope } from '../lib/plans';
import { font, useTheme } from '../lib/theme';
import { Button } from './ui';

export function NearbyPreview({ cards }: { cards?: Card[] }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useFocusEffect(useCallback(() => {
    const unsubscribe = onMeChanged(close);
    return () => { unsubscribe(); close(); };
  }, [close]));
  return <>
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)}
      style={{ paddingHorizontal: 16, minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <Ionicons name="location-outline" size={19} color={c.accent} />
      <Text style={{ ...font.body, flex: 1, color: c.text }}>Nearby reminders</Text>
      <Text style={{ ...font.sub, color: c.accent }}>Preview</Text>
      <Ionicons name="chevron-forward" color={c.faint} size={16} />
    </Pressable>
    {open && <Modal animationType="slide" onRequestClose={close}>
      <NearbySession cards={cards} close={close} />
    </Modal>}
  </>;
}

const messages = {
  off: 'Confirm a place and turn on preview reminders first.',
  ignored: 'This place is muted for this preview.',
  quiet: 'Quiet hours from 10 pm to 8 am. Try a daytime arrival.',
  outside: 'Outside the radius. Move closer or choose a larger radius.',
  repeat: 'Already reminded once for this address. No repeat alert.',
};

function NearbySession({ cards, close }: { cards?: Card[]; close: () => void }) {
  const { c } = useTheme();
  const [places, setPlaces] = useState<PlacePreview[]>();
  const [index, select] = useState(0);
  const [picking, pick] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [enabled, enable] = useState(false);
  const [radius, setRadius] = useState(300);
  const [distance, setDistance] = useState(240);
  const [night, setNight] = useState(false);
  const [result, show] = useState<ReturnType<typeof checkArrival>>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const scope = useRef('');
  const history = useRef(new Map<string, 'sent' | 'ignored'>());
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Session-only. Closing the sheet clears all choices, including simulated arrivals.
  useEffect(() => {
    let active = true;
    void (async () => {
      const account = await planScope();
      const saved = cards ?? await api.list();
      const current = await planScope();
      if (active && account === current) {
        scope.current = account;
        setPlaces([...placePreviews(saved), sampleFlorist]);
      } else if (active) close();
    })().catch(() => {
      if (active) {
        fail('Couldn’t load your library. Try the fictional example below.');
        setPlaces([sampleFlorist]);
      }
    });
    return () => { active = false; scope.current = ''; };
  }, [cards, close]);

  const place = places?.[index];
  async function checked(action: () => void) {
    if (!place || busy) return;
    if (!place.source) { action(); return; }
    wait(true);
    fail('');
    try {
      if (scope.current !== await planScope()) return close();
      const latest = await api.get(Number(place.source.id));
      const account = await planScope();
      if (!scope.current || account !== scope.current) return close();
      if (!samePlaceSource(place, latest)) throw new Error();
      action();
    } catch {
      confirm(false); enable(false); show(undefined);
      fail('Can’t verify this saved place. Reopen the preview or choose another place.');
    } finally { wait(false); }
  }

  const arrive = () => {
    if (!place) return;
    const key = venueKey(place);
    const outcome = checkArrival({ enabled, confirmed, distance, radius, hour: night ? 23 : 14,
      previous: history.current.get(key) });
    if (outcome === 'show') history.current.set(key, 'sent');
    show(outcome);
    requestAnimationFrame(() => scroll.current?.scrollToEnd());
  };
  const body = { ...font.callout, color: c.text };
  const sub = { ...font.sub, color: c.sub };
  const link = { ...font.callout, color: c.accent, fontWeight: '600' as const };
  const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 };
  const box = { padding: 15, gap: 7, borderRadius: 18, backgroundColor: c.card };
  const options = (name: string, values: number[], current: number, change: (n: number) => void) =>
    <View style={row}>{values.map(n =>
      <Pressable key={n} accessibilityLabel={name + ' ' + n + ' m'} accessibilityRole="button"
        accessibilityState={{ selected: n === current }} disabled={busy}
        onPress={() => { change(n); show(undefined); }}
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 42, borderRadius: 12,
          backgroundColor: n === current ? c.accentSoft : c.fill }}>
        <Text style={{ ...sub, fontWeight: '600', color: n === current ? c.accent : c.text }}>{n} m</Text>
      </Pressable>)}</View>;

  return <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
    <View style={{ ...row, width: '100%', maxWidth: 520, alignSelf: 'center', paddingLeft: 18 }}>
      <Text style={{ ...font.headline, color: c.text, flex: 1 }}>Nearby reminders</Text>
      <Pressable accessibilityRole="button" onPress={close} style={{ padding: 16 }}>
        <Text style={link}>Close</Text>
      </Pressable>
    </View>
    <ScrollView ref={scroll} contentContainerStyle={{ width: '100%', maxWidth: 520, alignSelf: 'center',
      gap: 12, paddingHorizontal: 16, paddingBottom: 30 }}>
      <Text style={sub}>Simulation only. No GPS or system notifications. Closing this preview clears the test.</Text>
      {!!error && <Text accessibilityRole="alert" style={{ ...sub, color: c.bad }}>{error}</Text>}
      {!place && <ActivityIndicator color={c.accent} />}
      {place && places && <>
        {picking ? <View style={box}>
          <Text style={{ ...font.headline, color: c.text }}>Choose a place</Text>
          <Text style={sub}>Only named places with a city and street or venue address are listed.</Text>
          {places.map((p, i) => <Pressable key={i} accessibilityRole="button" accessibilityState={{ selected: i === index }}
            onPress={() => { select(i); confirm(false); enable(false); pick(false); show(undefined); fail(''); }}
            style={{ ...row, paddingVertical: 9, borderTopWidth: 1, borderTopColor: c.line }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={body}>{p.name}</Text>
              <Text style={sub}>{p.source ? p.address + ' · ' + p.city : 'Fictional example'}</Text>
              {p.source && <Text numberOfLines={1} style={sub}>{p.title}</Text>}
            </View>
            <Ionicons name={i === index ? 'checkmark-circle' : 'ellipse-outline'} size={19} color={c.accent} />
          </Pressable>)}
        </View> : <>
          <View style={box}>
            <View style={row}>
              <Ionicons name={place.source ? 'location' : 'flower'} color={c.accent} size={19} />
              <Text style={{ ...sub, flex: 1 }}>{place.source ? 'From your library' : 'Fictional example'}</Text>
              {places.length > 1 && <Pressable accessibilityRole="button" disabled={busy} hitSlop={8}
                onPress={() => pick(true)} style={{ paddingVertical: 5 }}>
                <Text style={link}>Change</Text>
              </Pressable>}
            </View>
            <Text style={{ ...font.headline, color: c.text }}>{place.name}</Text>
            <Text style={body}>{place.address} · {place.city}</Text>
            {place.source && <Text style={sub}>{[place.source.moment, place.title].filter(Boolean).join(' · ')}</Text>}
            {!confirmed ? <>
              <Text style={sub}>{place.source ? 'Check the address from the video. The location is unverified.'
                : 'Try an arrival at a sample flower shop. This won’t add a save.'}</Text>
              <Button title="Confirm place" disabled={busy} onPress={() => checked(() => confirm(true))} />
            </> : <View style={{ ...row, paddingTop: 6 }}>
              <Text style={{ ...body, flex: 1 }}>Preview reminders</Text>
              <Switch accessibilityLabel="Preview reminders" value={enabled} disabled={busy}
                trackColor={{ true: c.accent, false: c.fill }} thumbColor="#FFFFFF" {...{ activeThumbColor: "#FFFFFF" }}
                onValueChange={v => { enable(v); show(undefined); }} />
            </View>}
          </View>
          {enabled && confirmed && <View style={box}>
            <Text style={body}>Reminder radius</Text>
            {options('Radius', [100, 300, 500], radius, setRadius)}
            <Text style={{ ...body, marginTop: 5 }}>Simulated distance</Text>
            {options('Distance', [80, 240, 600], distance, setDistance)}
            <View style={{ ...row, paddingTop: 5 }}>
              <Ionicons name={night ? 'moon-outline' : 'sunny-outline'} size={18} color={c.sub} />
              <Text style={{ ...body, flex: 1 }}>{night ? '11 pm · Quiet hours' : '2 pm · Try quiet hours'}</Text>
              <Switch accessibilityLabel="Simulate quiet hours" value={night} disabled={busy}
                trackColor={{ true: c.accent, false: c.fill }} thumbColor="#FFFFFF" {...{ activeThumbColor: "#FFFFFF" }} onValueChange={v => { setNight(v); show(undefined); }} />
            </View>
            <Button title="Simulate arrival" icon="navigate-outline" disabled={busy} onPress={() => checked(arrive)} />
          </View>}
          {result === 'show' && <View accessibilityLiveRegion="polite" style={{ ...box, backgroundColor: c.accentSoft }}>
            <View style={row}>
              <Ionicons name="notifications" size={17} color={c.accent} />
              <Text style={{ ...sub, color: c.accent }}>In-app preview · simulated {distance} m</Text>
            </View>
            <Text style={{ ...font.headline, color: c.text }}>{place.name} is nearby</Text>
            <Text style={body}>{place.source ? place.title : 'You liked their hand-tied bouquets in the window.'}</Text>
            <View style={{ ...row, justifyContent: 'space-between' }}>
              {place.source && <Pressable accessibilityRole="button" disabled={busy} style={{ paddingVertical: 10, flex: 1 }}
                onPress={() => checked(() => {
                  if (!place.source) return;
                  close();
                  router.push({ pathname: '/item/[id]', params: place.source });
                })}><Text style={link}>{place.source.moment ? 'Open saved moment' : 'Open video'}</Text></Pressable>}
              <Pressable accessibilityRole="button" disabled={busy} style={{ paddingVertical: 10 }}
                onPress={() => { history.current.set(venueKey(place), 'ignored'); show('ignored'); }}>
                <Text style={{ ...body, color: c.sub }}>Ignore place</Text>
              </Pressable>
            </View>
          </View>}
          {result && result !== 'show' && <Text accessibilityLiveRegion="polite" style={body}>{messages[result]}</Text>}
        </>}
      </>}
    </ScrollView>
  </SafeAreaView>;
}
