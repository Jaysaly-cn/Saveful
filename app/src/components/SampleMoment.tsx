import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { planScope } from '../lib/plans';
import { font, shadow, useTheme } from '../lib/theme';
import { Button, EmptyState, Pill } from './ui';

// An illustrated, offline walkthrough. It has no item id, API calls or plan actions.
export function SampleMoment({ save }: { save?: () => void }) {
  const { c } = useTheme();
  const replay = !save;
  const [key, setKey] = useState('');
  const [step, setStep] = useState<'hidden' | 'intro' | 'answer' | 'check'>('hidden');
  useEffect(() => {
    if (replay) return;
    let active = true;
    void (async () => {
      const storageKey = 'sample.v1.' + await planScope();
      const seen = await AsyncStorage.getItem(storageKey);
      if (active && !seen) { setKey(storageKey); setStep('intro'); }
    })().catch(() => {});
    return () => { active = false; };
  }, [replay]);
  function finish() {
    if (key) void AsyncStorage.setItem(key, 'seen').catch(() => {});
    setStep('hidden');
  }
  if (step === 'hidden') {
    const launch = <Pill icon="play-circle-outline" text="Try an example" tone="accent" onPress={() => setStep('intro')} />;
    return replay ? launch : <EmptyState icon="film-outline" title="Save your first video"
      text="Paste a link or upload a video. Find it later by a detail you remember."
      action={<View style={{ gap: 14, alignItems: 'center' }}>
        <Button title="Save a video" icon="add" onPress={save!} />{launch}
      </View>} />;
  }
  return (
    <View style={{ marginHorizontal: replay ? 0 : 16, padding: 16, borderRadius: 20, backgroundColor: c.card, gap: 12, ...shadow(c) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons name="film-outline" color={c.accent} size={16} />
        <Text style={{ ...font.sub, fontWeight: '600', color: c.accent, flex: 1 }}>Illustrated example · offline</Text>
        <Pressable accessibilityRole="button" onPress={finish} hitSlop={8} style={{ paddingVertical: 6 }}>
          <Text style={{ ...font.sub, color: c.sub }}>{step === 'intro' ? 'Skip' : 'Done'}</Text>
        </Pressable>
      </View>
      <Text style={{ ...font.headline, color: c.text, fontSize: 21, lineHeight: 27, fontWeight: '700' }}>
        When does the white bus pass the park?
      </Text>
      {step === 'intro' ? <>
        <Text style={{ ...font.callout, color: c.sub }}>Try finding a shot by what you remember. Nothing is added to your library.</Text>
        <Button title="Find the moment" icon="search" onPress={() => setStep('answer')} />
      </> : <>
        <Text style={{ ...font.callout, color: c.text }}>At 00:02, look between the trees, just beyond the green fence.</Text>
        {step === 'answer'
          ? <Button title="Check moment · 00:02" icon="time-outline" onPress={() => setStep('check')} />
          : <>
            <View style={{ width: '100%', aspectRatio: 16 / 9 }}>
              <View accessible accessibilityLabel="Illustration of a white bus behind the green fence"
                style={{ flex: 1, backgroundColor: '#dbeeff', borderRadius: 12, overflow: 'hidden', justifyContent: 'flex-end' }}>
                <View style={{ position: 'absolute', right: '17%', top: '11%', borderRadius: 30, width: 32, height: 32, backgroundColor: '#ffda79' }} />
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-evenly' }}>
                  <Ionicons name="leaf" size={62} color="#56a588" />
                  <View style={{ backgroundColor: '#fff', padding: 6, borderRadius: 9, borderBottomWidth: 5, borderColor: '#6e80ab' }}>
                    <View style={{ flexDirection: 'row', gap: 3 }}>
                      {[0, 1, 2, 3, 4].map(i => <View key={i} style={{ height: 16, width: 15, borderRadius: 2, backgroundColor: '#526484' }} />)}
                    </View>
                    <View style={{ position: 'absolute', bottom: -10, left: 10, right: 10, flexDirection: 'row', justifyContent: 'space-between' }}>
                      {[0, 1].map(i => <View key={i} style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: '#24314b' }} />)}
                    </View>
                  </View>
                  <Ionicons name="leaf" size={48} color="#31846b" />
                </View>
                <View style={{ height: 15, backgroundColor: '#a8bdce', zIndex: -1 }} />
                <View style={{ height: '25%', backgroundColor: '#a1d9b4', borderTopWidth: 6, borderColor: '#237556',
                  flexDirection: 'row', justifyContent: 'space-around' }}>
                  {Array.from({ length: 15 }, (_, i) => <View key={i} style={{ width: 4, backgroundColor: '#237556' }} />)}
                </View>
              </View>
            </View>
            <Text style={{ ...font.sub, color: c.sub }}>00:02 · Park scene (illustration)</Text>
          </>}
      </>}
      <Button title={replay ? 'Back to Save' : 'Use my own video'} kind="secondary" onPress={() => { finish(); save?.(); }} />
    </View>
  );
}
