import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { usePersonalMemory } from '../lib/personalMemory';
import type { Preference } from '../lib/personalState';
import { SUGGESTION_TOPICS } from '../lib/suggestions';
import { font, useTheme } from '../lib/theme';

const reasons = { save: 'Saved an entry', compare: 'Compared saves', plan: 'Used in a plan', useful: 'Marked useful' };
const labels = { intent: 'Recent comparisons', related: 'Connections', rediscover: 'Rediscoveries' };

export function MemorySettings() {
  const { c } = useTheme();
  const { state, update, error, reload, canReset } = usePersonalMemory();
  const [expanded, expand] = useState(false);
  const [confirm, ask] = useState<'clear' | 'resetFeedback'>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const muted = { ...font.sub, color: c.sub };
  const row = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, minHeight: 42 };
  const feedback = state && (state.muted.length || state.useful.length || Object.keys(state.hidden).length);
  const count = state ? state.pinned.length + state.learned.length : 0;

  async function apply(change: Preference) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await update(change);
      ask(undefined);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  const link = (title: string, onPress: () => void, danger = false, label = title) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={busy} onPress={onPress}
      style={{ minHeight: 42, justifyContent: 'center', opacity: busy ? 0.55 : 1 }}>
      <Text style={{ ...font.callout, color: danger ? c.bad : c.accent }}>{title}</Text>
    </Pressable>;

  return <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 4 }}>
    {error && <>
      <Text accessibilityRole="alert" style={{ ...font.callout, color: c.bad }}>
        Couldn’t read preferences. Check this account and try again.
      </Text>
      <View style={row}>{link('Try again', reload)}
        {canReset && !confirm && link('Clear memory', () => ask('clear'), true)}
      </View>
    </>}
    {state && <>
      <View style={row}>
        <Text style={{ ...font.body, flex: 1, color: c.text }}>For you in Library</Text>
        <Switch accessibilityLabel="For you in Library" value={state.enabled} disabled={busy}
          trackColor={{ true: c.accent, false: c.fill }} thumbColor="#FFFFFF" {...{ activeThumbColor: "#FFFFFF" }} onValueChange={value => apply({ type: 'enabled', value })} />
      </View>
      <Text style={muted}>Show a suggestion based on your saves and topics. Learning is optional.</Text>
      <View style={row}>
        <Text style={{ ...font.body, flex: 1, color: c.text }}>Learn from activity</Text>
        <Switch accessibilityLabel="Learn from activity" value={state.learning} disabled={busy}
          trackColor={{ true: c.accent, false: c.fill }} thumbColor="#FFFFFF" {...{ activeThumbColor: "#FFFFFF" }} onValueChange={value => apply({ type: 'learning', value })} />
      </View>
      <Text style={muted}>
        Learn topics from saved entries, comparisons, plans and useful votes on this device. Turning learning off keeps existing topics.
      </Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel="Edit topics and feedback" onPress={() => { expand(!expanded); ask(undefined); }}
        style={{ ...row, marginTop: 6, borderTopWidth: 1, borderTopColor: c.line }}>
        <Ionicons name="options-outline" size={18} color={c.accent} />
        <Text style={{ ...font.callout, color: c.accent, flex: 1 }}>Edit topics and feedback</Text>
        <Text style={muted}>{count}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={c.sub} />
      </Pressable>
      {expanded && <>
        <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }}>Pinned topics</Text>
        <Text style={muted}>Tap to prioritize a topic or tap again to forget it. Pins work with learning off.</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginVertical: 8 }}>
          {SUGGESTION_TOPICS.map(topic => {
            const pinned = state.pinned.includes(topic);
            return <Pressable key={topic} accessibilityRole="button" accessibilityLabel={topic}
              accessibilityState={{ selected: pinned }} disabled={busy}
              onPress={() => apply({ type: pinned ? 'forget' : 'pin', topic })}
              style={{ paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: 18,
                backgroundColor: pinned ? c.accent : c.fill }}>
              <Text style={{ ...font.sub, fontWeight: '600', color: pinned ? c.onAccent : c.text }}>
                {pinned ? '✓ ' : ''}{topic}
              </Text>
            </Pressable>;
          })}
        </View>
        {!!state.learned.length && <>
          <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }}>Learned topics</Text>
          <Text style={muted}>Each topic shows its latest signal. Scores fade over time and expire after 90 days of inactivity.</Text>
          {state.learned.map(({ topic, last }) => <View key={topic} style={row}>
            <View style={{ flex: 1 }}>
              <Text style={{ ...font.callout, color: c.text }}>{topic}</Text>
              <Text style={muted}>{reasons[last]}</Text>
            </View>
            {link('Forget', () => apply({ type: 'forget', topic }), false, 'Forget ' + topic)}
          </View>)}
        </>}
        {state.muted.map(kind => <View key={kind} style={row}>
          <Text style={{ ...font.callout, flex: 1, color: c.text }}>{labels[kind]} muted</Text>
          {link('Unmute', () => apply({ type: 'unmute', kind }), false, 'Unmute ' + labels[kind])}
        </View>)}
        {!!feedback && <Text style={muted}>
          {state.useful.length} marked useful · {Object.keys(state.hidden).length} hidden · {state.muted.length} muted
        </Text>}
        {!confirm && <View style={{ ...row, flexWrap: 'wrap', columnGap: 18 }}>
          {!!feedback && link('Reset feedback', () => ask('resetFeedback'))}
          {link('Clear memory', () => ask('clear'), true)}
        </View>}
      </>}
    </>}
    {confirm && <>
      <Text style={{ ...font.sub, color: c.text }}>{confirm === 'clear'
        ? 'Remove all topics and feedback for this library on this device and turn learning off? Your saves and plans stay intact.'
        : 'Restore hidden and muted suggestions and erase useful votes? Your topic scores will stay.'}</Text>
      <View style={{ ...row, columnGap: 24 }}>
        {link(confirm === 'clear' ? 'Confirm clear' : 'Confirm reset', () => apply({ type: confirm }), true)}
        {link('Cancel', () => ask(undefined))}
      </View>
    </>}
    {failed && <Text accessibilityRole="alert" style={{ ...font.sub, color: c.bad }}>
      Couldn’t save these preferences. Check device storage and try again.
    </Text>}
  </View>;
}
