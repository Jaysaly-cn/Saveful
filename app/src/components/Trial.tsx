import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import type { Card } from '../lib/api';
import { clearTrial, readTrial, recordTrial, setTrial } from '../lib/trial';
import { inTrial, trialSummary, type Diary } from '../lib/trialState';
import { font, useTheme } from '../lib/theme';
import { saveStatus } from '../lib/saveStatus';

export function TrialSettings() {
  const { c } = useTheme();
  const [diary, show] = useState<Diary>();
  const [error, fail] = useState(false);
  const [confirm, ask] = useState(false);
  const request = useRef(0);
  const refresh = useCallback((task: Promise<Diary>) => {
    const seq = ++request.current;
    task.then(data => {
      if (seq === request.current) { show(data); fail(false); ask(false); }
    }).catch(() => { if (seq === request.current) fail(true); });
  }, []);
  useFocusEffect(useCallback(() => {
    refresh(readTrial());
    return () => { request.current++; show(undefined); ask(false); };
  }, [refresh]));
  const info = diary && trialSummary(diary);
  return <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ ...font.body, color: c.text, flex: 1 }}>Local trial diary</Text>
      <Switch accessibilityLabel="Local trial diary" disabled={!diary} value={!!diary?.enabled}
        onValueChange={value => refresh(setTrial(value))} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#FFFFFF" {...{ activeThumbColor: "#FFFFFF" }} />
    </View>
    <Text style={{ ...font.sub, color: c.sub }}>Optional. This diary stores dates, save IDs, analysis results, confirmations and steps locally. No search text, notes or media. Diary data stays on this device. Turning it off keeps past records.</Text>
    {error && <Text accessibilityRole="alert" style={{ color: c.bad }}>Couldn’t access the diary. Please try again.</Text>}
    {info && (diary?.enabled || !!diary?.days.length) && <>
      <Text style={{ ...font.sub, color: c.text }}>New saves {info.saved} · Import failures {info.failed} · Batches {info.batches} · Active days {info.useDays}</Text>
      <Text style={{ ...font.sub, color: c.sub }}>With moments {info.timed} · Limited {info.limited} · Analysis failed {info.analysisFailed}</Text>
      <Text style={{ ...font.sub, color: c.sub }}>Possible return within 7 days of first use: {info.repeat ? 'Yes, verify in interview' : 'Not observed'}. Excludes preloaded and batch items.</Text>
      <View style={{ flexDirection: 'row', gap: 20 }}>
        <Pressable accessibilityRole="button" onPress={() => confirm ? refresh(clearTrial()) : ask(true)} style={{ paddingVertical: 10 }}>
          <Text style={{ ...font.callout, color: c.bad }}>{confirm ? 'Confirm clear & turn off' : 'Clear diary'}</Text>
        </Pressable>
        {confirm && <Pressable accessibilityRole="button" onPress={() => ask(false)} style={{ paddingVertical: 10 }}>
          <Text style={{ ...font.callout, color: c.accent }}>Cancel</Text>
        </Pressable>}
      </View>
    </>}
  </View>;
}

export function TrialConfirmation({ card }: { card: Card }) {
  const { c } = useTheme();
  const [ready, enable] = useState(false);
  const [done, complete] = useState(false);
  const { kind } = saveStatus(card);
  useFocusEffect(useCallback(() => {
    let active = true;
    enable(false);
    complete(false);
    if (kind === 'processing' || kind === 'saved') return;
    void recordTrial(kind, card).then(data => {
      if (active && data && inTrial(data, card) && ['timed', 'notes', 'caption'].includes(kind)) enable(true);
    });
    return () => { active = false; };
  }, [card, kind]));
  if (!ready) return null;
  return <Pressable accessibilityRole="button" disabled={done} onPress={async () => {
    const data = await recordTrial('found', card);
    if (data && inTrial(data, card)) complete(true);
  }} style={{ paddingVertical: 12 }}>
    <Text style={{ ...font.callout, color: done ? c.good : c.accent }}>{done ? 'Confirmed in diary' : 'I found what I needed'}</Text>
  </Pressable>;
}
