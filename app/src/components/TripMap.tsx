import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Stop } from '../lib/api';
import { leg } from '../lib/trip';

const anchors = [[54, 138], [104, 138], [130, 71], [180, 71], [229, 71], [248, 126], [305, 126]];
const ink = '#5141ce';

function Street({ a, b, scale, active }: { a: number; b: number; scale: number; active: boolean }) {
  const [x, y] = anchors[a], [u, v] = anchors[b];
  const length = Math.hypot(u - x, v - y) * scale;
  const angle = Math.atan2(v - y, u - x);
  return <View style={{ position: 'absolute', width: length + 4, height: 7, borderRadius: 4,
    left: (x + u) * scale / 2 - length / 2 - 2, top: (y + v) * scale / 2 - 3.5,
    transform: [{ rotate: angle + 'rad' }], alignItems: 'center', justifyContent: 'center',
    backgroundColor: active ? ink : '#958be5' }}>
    {length >= 32 && <Ionicons name="chevron-forward" size={12} color="white" />}
  </View>;
}

export function TripMap({ stops, ids, active, visited, select }: {
  stops: Stop[]; ids: string[]; active: string; visited: string[]; select: (id: string) => void;
}) {
  const [width, measure] = useState(0);
  const k = width / 360;
  const pins = leg(stops, ids, active);
  const focus = pins.findIndex(p => p.id === active);
  const lines = pins.slice(1).flatMap(({ slot }, i) => {
    const start = pins[i].slot, sign = Math.sign(slot - start);
    return Array.from({ length: Math.abs(slot - start) }, (_, n) => ({
      a: start + sign * n, b: start + sign * (n + 1), active: i === Math.max(0, focus - 1),
    }));
  }).sort((a, b) => Number(a.active) - Number(b.active));
  return <View onLayout={e => measure(e.nativeEvent.layout.width)}
    style={{ width: '100%', aspectRatio: 360 / 208, borderRadius: 19, backgroundColor: '#dbefdf', overflow: 'hidden' }}>
    <Image source={require('../../assets/trip-map.png')} style={{ width: '100%', height: '100%' }} />
    {width > 0 && <>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {lines.map((line, i) => <Street key={i} {...line} scale={k} />)}
      </View>
      {pins.map(({ id, slot, number }) => {
        const [x, y] = anchors[slot], current = active === id, done = visited.includes(id);
        const stop = stops.find(s => s.id === id)!;
        return <Pressable key={id} accessibilityRole="button" accessibilityLabel={'Stop ' + number + ', ' + stop.name}
          accessibilityState={{ selected: current }} onPress={() => select(id)}
          style={{ position: 'absolute', left: x * k - 21, top: y * k - 25, width: 42, height: 44, borderRadius: 25,
            alignItems: 'center', justifyContent: 'center', backgroundColor: current ? '#4933c733' : 'transparent' }}>
          <View style={{ alignItems: 'center', justifyContent: 'center', width: current ? 34 : 29,
            height: current ? 34 : 29, borderRadius: 19, backgroundColor: done ? '#107c5b' : current ? ink : '#272654',
            borderWidth: 2.5, borderColor: 'white' }}>
            {done ? <Ionicons name="checkmark" size={18} color="white" /> :
              <Text style={{ fontWeight: '800', fontSize: 15, color: 'white' }}>{number}</Text>}
          </View>
        </Pressable>;
      })}
      <View pointerEvents="none" style={{ position: 'absolute', alignSelf: 'center', top: 9,
        backgroundColor: 'white', maxWidth: '86%', paddingHorizontal: 11, paddingVertical: 5, borderRadius: 18 }}>
        <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '700', color: '#272654' }}>
          {pins.find(p => p.id === active)?.number} · {stops.find(s => s.id === active)?.name}
        </Text>
      </View>
    </>}
  </View>;
}
