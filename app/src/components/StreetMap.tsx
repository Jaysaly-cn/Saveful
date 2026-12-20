import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Circle, Path, Polyline } from 'react-native-svg';

import { fit, Pack, project, spreadPins, Tile } from '../lib/mapKit';

const Terrain = memo(function Terrain({ tile }: { tile: Tile }) {
  const p = tile.paths;
  return <Svg x={tile.x * 1024} y={tile.y * 1024} width={1024} height={1024} viewBox="0 0 1024 1024" style={{ overflow: 'hidden' }}>
    {p.green && <Path d={p.green} fill="#bedfbf" />}
    {p.water && <Path d={p.water} fill="#9cd8ec" />}
    {p.waterway && <Path d={p.waterway} fill="none" stroke="#9cd8ec" strokeWidth={3} />}
    {p.building && <Path d={p.building} fill="#dcd7cb" />}
    {p.trail && <Path d={p.trail} fill="none" stroke="#fffdf6" strokeWidth={1.6} />}
    {p.street && <Path d={p.street} fill="none" stroke="white" strokeWidth={5} />}
    {p.main && <Path d={p.main} fill="none" stroke="white" strokeWidth={9} />}
    {p.main && <Path d={p.main} fill="none" stroke="#ffda99" strokeWidth={6} />}
  </Svg>;
});

const control = { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' } as const;

export function StreetMap({ pack, active, select, visited, height = 318 }: {
  pack: Pack; active: number; select: (i: number) => void; visited: number[]; height?: number;
}) {
  const { area, points } = pack;
  const [width, measure] = useState(350);
  const initial = useMemo(() => fit(area, points, width, height), [area, points, width, height]);
  const [view, move] = useState<typeof initial>();
  const camera = view ?? initial;
  const { scale } = camera;
  const pins = useMemo(() => points.map(p => project(area, p.lon, p.lat)), [area, points]);
  const line = useMemo(() => area.walk?.line.map(([lon, lat]) => {
    const pt = project(area, lon, lat);
    return pt.x.toFixed(2) + ',' + pt.y.toFixed(2);
  }).join(' '), [area]);
  const limit = (a: number, size: number, span: number, s: number) =>
    Math.max(Math.min(size / 2, span / 2 / s), Math.min(Math.max(size / 2, size - span / 2 / s), a));
  const x = limit(camera.x, area.width * 1024, width, scale);
  const y = limit(camera.y, area.height * 1024, height, scale);
  const origin = useRef(initial);
  const current = useRef(camera);
  useEffect(() => { current.current = { x, y, scale }; }, [x, y, scale]);
  const pan = useMemo(() => {
    // PanResponder registers handlers here. Only a subsequent drag reads either ref.
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 6,
      onPanResponderGrant: () => { origin.current = current.current; },
      onPanResponderMove: (_, g) => {
        const start = origin.current;
        move({ scale: start.scale,
          x: limit(start.x - g.dx / start.scale, area.width * 1024, width, start.scale),
          y: limit(start.y - g.dy / start.scale, area.height * 1024, height, start.scale) });
      },
    });
  }, [width, height, area.width, area.height]);
  const zoom = (factor: number) => {
    const s = Math.max(initial.scale, Math.min(Math.max(4, initial.scale * 4), scale * factor));
    if (s === initial.scale) move(undefined);
    else move({ scale: s, x: limit(x, area.width * 1024, width, s), y: limit(y, area.height * 1024, height, s) });
  };
  const left = width / 2 - x * scale, top = height / 2 - y * scale;
  const targets = pins.map(p => ({ x: left + p.x * scale, y: top + p.y * scale }));
  const pinPositions = spreadPins(targets, width, height);
  const labels: { name: string; x: number; y: number; rank: number }[] = [];
  for (const tile of area.tiles) {
    for (const [u, v, name, rank] of tile.labels) {
      const a = left + (u + tile.x * 1024) * scale, b = top + (v + tile.y * 1024) * scale;
      if (a < 32 || a > width - 36 || b < 12 || b > height - 24 ||
        pinPositions.some(p => Math.abs(p.x - a) < 58 && Math.abs(p.y - b) < 27) ||
        labels.some(l => l.name === name || (Math.abs(l.x - a) < 100 && Math.abs(l.y - b) < 40))) continue;
      labels.push({ name, x: a, y: b, rank });
    }
  }
  return <View style={{ height, borderRadius: 22, overflow: 'hidden', backgroundColor: '#f1efe6' }}
    onLayout={e => { measure(e.nativeEvent.layout.width); move(undefined); }}>
    <View {...pan.panHandlers} style={[StyleSheet.absoluteFill, { touchAction: 'none' } as object]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%">
          <G transform={`translate(${left} ${top}) scale(${scale})`}>
            {area.tiles.map(t => <Terrain key={t.x + '-' + t.y} tile={t} />)}
            {line && <G strokeLinecap="round" strokeLinejoin="round" fill="none">
              <Polyline points={line} stroke="white" strokeWidth={8 / scale} />
              <Polyline points={line} stroke="#5944dc" strokeWidth={4.5 / scale} />
            </G>}
          </G>
          {pinPositions.map((p, i) => Math.hypot(p.x - targets[i].x, p.y - targets[i].y) > 1 ?
            <G key={i}>
              <Line x1={targets[i].x} y1={targets[i].y} x2={p.x} y2={p.y} stroke="#242747" strokeWidth={1.8} />
              <Circle cx={targets[i].x} cy={targets[i].y} r={3.5} fill="#242747" stroke="white" strokeWidth={1.4} />
            </G> : null)}
        </Svg>
        {labels.map(l => <Text key={l.name} numberOfLines={1} style={{ position: 'absolute', left: l.x - 56,
          top: l.y - 7, width: 112, color: l.rank === 0 ? '#485f63' : '#676656', fontSize: l.rank === 0 ? 12 : 10,
          fontWeight: l.rank === 0 ? '700' : '500', textAlign: 'center', textShadowColor: '#fff',
          textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } }}>{l.name}</Text>)}
      </View>
      {pinPositions.map((p, i) => <Pressable key={i} accessibilityRole="button"
        accessibilityLabel={'Pin ' + (i + 1) + ' ' + points[i].name} accessibilityState={{ selected: i === active }}
        onPress={() => select(i)} style={[control, { left: p.x - 19, top: p.y - 19, position: 'absolute',
          zIndex: active === i ? 2 : 1, borderRadius: 22, backgroundColor: active === i ? '#6350eb44' : 'transparent' }]}>
        <View style={{ width: 29, height: 29, borderRadius: 18, borderWidth: 2.5, borderColor: 'white',
          backgroundColor: visited.includes(i) ? '#137457' : i === active ? '#5842d8' : '#20284c',
          alignItems: 'center', justifyContent: 'center' }}>
          {visited.includes(i) ? <Ionicons name="checkmark" size={17} color="white" /> :
            <Text style={{ fontSize: 14, fontWeight: '800', color: 'white' }}>{i + 1}</Text>}
        </View>
      </Pressable>)}
    </View>
    <View style={{ position: 'absolute', top: 12, right: 10, backgroundColor: 'white', borderRadius: 14 }}>
      {([['add', 'Zoom in', () => zoom(1.65)], ['remove', 'Zoom out', () => zoom(1 / 1.65)],
        ['scan-outline', 'Fit route', () => move(undefined)]] as const).map(([icon, label, press]) =>
        <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={press} style={control}>
          <Ionicons name={icon} size={19} color="#25284a" />
        </Pressable>)}
    </View>
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://openfreemap.org/quick_start/').catch(() => {})}
      style={{ position: 'absolute', bottom: 0, right: 0, paddingHorizontal: 6, paddingVertical: 4, backgroundColor: '#ffffffea' }}>
      <Text style={{ fontSize: 10, color: '#364458' }}>OpenFreeMap © OpenMapTiles © OpenStreetMap</Text>
    </Pressable>
  </View>;
}
