import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ForYou } from './ForYou';
import type { Card } from '../lib/api';
import { continueKeys, latestTask } from '../lib/continueState';
import { planScope, usePlans } from '../lib/plans';
import { font, useTheme } from '../lib/theme';

export function ContinueLast({ cards }: { cards: Card[] }) {
  const { c } = useTheme();
  const { plans, scope } = usePlans();
  const [task, setTask] = useState<ReturnType<typeof latestTask>>();
  const [error, setError] = useState(false);
  useFocusEffect(useCallback(() => {
    if (!scope || !plans) return;
    let active = true;
    const keys = continueKeys(scope, cards, plans);
    if (keys.length) void AsyncStorage.multiGet(keys).then(async rows => {
      if (scope === await planScope() && active) setTask(latestTask(scope, cards, plans, new Map(rows)));
    }).catch(() => { /* Optional shortcut. Never reset progress on read failure. */ });
    return () => { active = false; setTask(undefined); setError(false); };
  }, [cards, plans, scope]));

  if (!scope) return null;
  const exclude = task?.kind === 'guide' ? [task.card.id]
    : task?.kind === 'plan' ? plans?.find(p => p.id === task.id)?.items.map(item => item.itemId) ?? [] : [];
  const ideas = <ForYou key={scope} cards={cards} scope={scope} exclude={exclude} />;
  if (!task) return ideas;
  const open = async () => {
    if (scope !== await planScope().catch(() => undefined)) return;
    if (task.kind === 'guide') {
      router.push({ pathname: '/item/[id]', params: {
        id: String(task.card.id), guide: '1', version: task.card.guide!.version,
      } });
    } else {
      router.push({ pathname: '/(tabs)/ask', params: {
        mode: 'plan', resumePlan: task.id, nonce: String(Date.now()),
      } });
    }
  };
  const hide = async () => {
    try {
      await AsyncStorage.setItem(task.hiddenKey, String(task.at));
      setTask(undefined);
    } catch { setError(true); }
  };
  return <><View style={{ marginHorizontal: 16, marginTop: 10, backgroundColor: c.accentSoft, borderRadius: 14,
    paddingLeft: 12, flexDirection: 'row', alignItems: 'center' }}>
    <Pressable accessibilityRole="button" onPress={open}
      accessibilityLabel={`Continue ${task.kind} ${task.title} at step ${task.step}`}
      style={{ flexDirection: 'row', flex: 1, alignItems: 'center', gap: 7, minHeight: 46 }}>
      <Ionicons name="play-circle" size={20} color={c.accent} />
      <Text numberOfLines={1} style={{ ...font.sub, fontWeight: '600', color: c.accent }}>
        Continue · Step {task.step}
      </Text>
      <Text numberOfLines={1} style={{ ...font.sub, flex: 1, color: c.text }}>{task.title}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Hide shortcut" onPress={hide}
      accessibilityHint="Your progress will be kept." style={{ padding: 13 }}>
      {error ? <Text style={{ ...font.sub, color: c.bad }}>Retry hide</Text>
        : <Ionicons name="close" color={c.sub} size={18} />}
    </Pressable>
  </View>{ideas}</>;
}
