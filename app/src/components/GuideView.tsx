import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, Card, mediaUrl } from '../lib/api';
import { useGuideProgress } from '../lib/guideProgress';
import { revisionOf } from '../lib/guideState';
import { font, useTheme } from '../lib/theme';
import { Button, EmptyState } from './ui';

import type { Kitchen } from './useKitchen';

type Props = { kitchen?: Kitchen; card: Card; onClose: () => void; onAddToPlan: () => void };
type Progress = ReturnType<typeof useGuideProgress>;

export function GuideView({ kitchen, card, onClose, onAddToPlan }: Props) {
  const { c } = useTheme();
  const p = useGuideProgress(card);
  const [review, setReview] = useState(false);
  const [changed, setChanged] = useState(false);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let active = true;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      void api.get(card.id).then(fresh => {
        if (!active) return;
        setOffline(false);
        if (fresh.created_at !== card.created_at || revisionOf(fresh) !== revisionOf(card)) setChanged(true);
      }).catch(() => { if (active) setOffline(true); });
    });
    return () => { active = false; subscription.remove(); };
  }, [card]);

  const finished = p.total > 0 && p.completed === p.total;
  const running = p.ready && !p.stale && !changed && !finished;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.card }}>
        <View style={{ flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, gap: 18, minHeight: 62 }}>
            <Text numberOfLines={2} style={{ ...font.callout, color: c.sub, fontWeight: '600', flex: 1 }}>{card.title}</Text>
            <Pressable accessibilityRole="button" onPress={onClose}
              style={{ flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 44 }}>
              <Ionicons name={running ? 'pause' : 'close'} color={c.accent} size={16} />
              <Text style={{ ...font.sub, color: c.accent, fontWeight: '700' }}>{running ? 'Pause & exit' : 'Close'}</Text>
            </Pressable>
          </View>
          {!!p.error && <Pressable onPress={p.reload} accessibilityRole="button"
            style={{ paddingHorizontal: 20, paddingVertical: 10, backgroundColor: c.warnSoft }}>
            <Text style={{ ...font.callout, color: c.warn }} accessibilityRole="alert">{p.error}  Reload</Text>
          </Pressable>}
          {offline && <Text style={{ ...font.sub, color: c.warn, paddingHorizontal: 20 }}>
            Could not check for updates. Progress stays on this device.
          </Text>}
          {changed || !card.guide || !p.total ?
            <EmptyState title="Reopen this save" icon="refresh-outline"
              text="The guide has changed. Open the latest version to review the steps." />
          : !p.ready ? !p.error && <ActivityIndicator color={c.accent} />
          : p.stale ? <ScrollView>
            <EmptyState title="Review the updated guide" icon="refresh-outline"
              text="The source or steps have changed. Starting again replaces your previous progress on this device." />
            <View style={{ padding: 20, gap: 14 }}>
              {card.guide.steps.map((s, i) => <Text key={i} style={{ ...font.body, color: c.text }}>{i + 1}. {s.action}</Text>)}
              <Button title="Start updated guide" busy={p.busy} onPress={() => p.change({ type: 'restart' })} />
            </View>
          </ScrollView>
          : finished ? <ScrollView contentContainerStyle={{ padding: 20, gap: 14, flexGrow: 1, justifyContent: 'center' }}>
            <Ionicons name="checkmark-circle" color={c.good} size={58} />
            <Text style={{ ...font.largeTitle, color: c.text }}>Guide complete</Text>
            <Text style={{ ...font.body, color: c.sub }}>All {p.total} steps done. If this guide is in a plan, you can check it off there.</Text>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: review }} onPress={() => setReview(!review)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
              <Ionicons name={review ? 'chevron-up' : 'chevron-down'} color={c.accent} size={17} />
              <Text style={{ ...font.callout, color: c.accent, fontWeight: '600' }}>{review ? 'Hide steps' : 'Review steps'}</Text>
            </Pressable>
            {review && card.guide.steps.map((_, i) => <View key={i} style={{ gap: 8, marginBottom: 12 }}>
              <Text style={{ ...font.headline, color: c.text }}>Step {i + 1}</Text>
              <Evidence card={card} current={i} />
            </View>)}
            <Button title="Back to video" onPress={onClose} />
            <Button kind="secondary" icon="refresh" title="Start over" busy={p.busy} onPress={() => { setReview(false); void p.change({ type: 'restart' }); }} />
          </ScrollView>
          : <Step kitchen={kitchen} card={card} p={p} />}
          {p.ready && !changed && !p.stale && <Pressable accessibilityRole="button" onPress={onAddToPlan}
            disabled={p.busy} style={{ flexDirection: 'row', gap: 6, minHeight: 50, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="add-circle-outline" size={18} color={c.accent} />
            <Text style={{ ...font.callout, color: c.accent, fontWeight: '600' }}>Add guide to plan</Text>
          </Pressable>}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

function Step({ kitchen, card, p }: { kitchen?: Kitchen; card: Card; p: Progress }) {
  const { c } = useTheme();
  const { current, completed, total, busy, change, done } = p;
  const { steps, prep } = card.guide!;
  const isReady = (index: number) => {
    const key = kitchen?.guideKeys?.[index];
    return key && kitchen ? !!kitchen.checks[key] : p.prepared.includes(index);
  };
  const toggle = (index: number) => {
    const key = kitchen?.guideKeys?.[index];
    if (key && kitchen) void kitchen.change([key], !isReady(index));
    else void change({ type: 'prep', index });
  };
  const step = steps[current];
  const [prepStep, setPrepStep] = useState<number>();
  const showPrep = prepStep === current;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const point = step.point_index == null ? undefined : card.key_points[step.point_index];
  const frame = step.frame_index == null ? undefined : card.frames[step.frame_index];
  const checked = done.includes(current);
  const jump = (index: number) => change({ type: 'jump', index });
  return <>
    <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text accessibilityLiveRegion="polite" style={{ ...font.headline, color: c.text }}>Step {current + 1} of {total}</Text>
        <Text style={{ ...font.sub, color: c.good, fontWeight: '600' }}>{completed} done</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 5, marginVertical: 12 }}>
        {steps.map((_, i) => <View key={i} style={{ flex: 1, height: 5, borderRadius: 4,
          backgroundColor: done.includes(i) ? c.good : i === current ? c.accent : c.line }} />)}
      </View>
    </View>
    <ScrollView key={current} ref={scroll} onContentSizeChange={() => {
      if (showPrep) scroll.current?.scrollToEnd({ animated: true });
    }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 18 }}>
      <Evidence card={card} current={current} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 12 }}>
        {steps.map((s, i) => {
          const thumb = s.frame_index == null ? undefined : card.frames[s.frame_index];
          return <Pressable key={i} accessibilityRole="button" accessibilityLabel={'View step ' + (i + 1)}
            accessibilityState={{ selected: current === i }} disabled={busy} onPress={() => jump(i)}
            style={{ padding: 2, borderWidth: 2, borderRadius: 13, borderColor: i === current ? c.accent : 'transparent' }}>
            <View style={{ width: 66, height: 45, borderRadius: 9, overflow: 'hidden', backgroundColor: c.fill }}>
              {!!thumb?.url && <Image source={{ uri: mediaUrl(thumb.url) }} style={{ width: '100%', height: '100%' }} />}
              <View style={{ position: 'absolute', left: 3, bottom: 3, width: 21, height: 21, alignItems: 'center',
                justifyContent: 'center', borderRadius: 11, backgroundColor: done.includes(i) ? c.good : 'rgba(0,0,0,0.7)' }}>
                {done.includes(i) ? <Ionicons name="checkmark" color={c.card} size={15} />
                  : <Text style={{ ...font.caption, color: '#fff', fontWeight: '700' }}>{i + 1}</Text>}
              </View>
            </View>
          </Pressable>;
        })}
      </ScrollView>
      {!!prep?.length && <>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPrep }} onPress={() => setPrepStep(showPrep ? undefined : current)}
          style={{ flexDirection: 'row', minHeight: 48, alignItems: 'center', gap: 8, borderTopWidth: 1, borderColor: c.line }}>
          <Ionicons name="checkbox-outline" size={19} color={c.accent} />
          <Text style={{ ...font.callout, flex: 1, color: c.text, fontWeight: '600' }}>Prep list</Text>
          <Text style={{ ...font.sub, color: c.sub }}>{prep.filter((_, i) => isReady(i)).length} of {prep.length}</Text>
          <Ionicons name={showPrep ? 'chevron-up' : 'chevron-down'} color={c.sub} size={17} />
        </Pressable>
        {!!kitchen?.error && <Text onPress={kitchen.refresh} style={{ ...font.sub, color: c.bad }}>{kitchen.error}</Text>}
        {showPrep && prep.map((item, index) => <Pressable key={index} disabled={busy || kitchen?.disabled} accessibilityRole="checkbox"
          aria-checked={isReady(index)} accessibilityLabel={item}
          accessibilityState={{ checked: isReady(index) }} onPress={() => toggle(index)}
          style={{ flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 44 }}>
          <Ionicons name={isReady(index) ? 'checkmark-circle' : 'ellipse-outline'} size={19} color={c.accent} />
          <Text style={{ ...font.callout, color: c.text, flex: 1 }}>{item}</Text>
        </Pressable>)}
      </>}
    </ScrollView>
    <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 20, borderTopWidth: 1, borderColor: c.line }}>
      <Button title="Previous" kind="secondary" disabled={busy || !current} onPress={() => jump(current - 1)} />
      <View style={{ flex: 1 }}>
        <Button title={checked ? 'Next unfinished' : completed === total - 1 ? 'Finish guide' : 'Done & next'}
          disabled={!point && !frame} busy={busy} onPress={() => change({ type: 'confirm' })} />
      </View>
    </View>
  </>;
}

function Evidence({ card, current }: { card: Card; current: number }) {
  const { c } = useTheme();
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const step = card.guide!.steps[current];
  const point = step.point_index == null ? undefined : card.key_points[step.point_index];
  const frame = step.frame_index == null ? undefined : card.frames[step.frame_index];
  const url = point?.open_url || card.open_url;
  const image = frame && !broken && mediaUrl(frame.url);
  return <>
    {image ? <Image accessibilityLabel={frame.caption || 'Saved frame'} resizeMode="contain" source={{ uri: image }}
      onError={() => setBroken(true)} style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 16, backgroundColor: c.fill }} />
    : <Text style={{ ...font.callout, color: c.sub, paddingVertical: 16 }}>
      {broken ? 'Could not load this frame.' : 'No matching frame saved.'}
    </Text>}
    <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
      style={{ flexDirection: 'row', alignItems: 'center', alignContent: 'center', gap: 10, minHeight: 48, flexWrap: 'wrap' }}>
      {!!point?.t && <Text style={{ ...font.sub, color: c.sub }}>Key point {point.t}</Text>}
      {!!frame?.t && <Text style={{ ...font.sub, color: c.sub }}>Frame {frame.t}</Text>}
      <Text style={{ ...font.sub, fontWeight: '700', color: c.accent, marginLeft: 'auto' }}>{open ? 'Hide source' : 'View source'}</Text>
    </Pressable>
    {open && <View style={{ gap: 8, padding: 14, borderRadius: 12, backgroundColor: c.fill, marginBottom: 16 }}>
      {!!point?.text && point.text !== step.action && <Text selectable style={{ ...font.callout, color: c.text }}>{point.text}</Text>}
      {!!frame?.caption && <Text selectable style={{ ...font.sub, color: c.sub }}>{frame.caption}</Text>}
      {!!url && /^https?:\/\//i.test(url) && <Pressable accessibilityRole="link" onPress={() => Linking.openURL(url).catch(() => setError(true))}
        style={{ minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Ionicons name="open-outline" color={c.accent} size={17} />
        <Text style={{ ...font.callout, color: c.accent, fontWeight: '600' }}>Open original video</Text>
      </Pressable>}
      {error && <Text style={{ ...font.sub, color: c.bad }}>Could not open the original video.</Text>}
    </View>}
    <Text selectable style={{ ...font.title, color: c.text, fontSize: 23, lineHeight: 30 }}>{step.action}</Text>
  </>;
}
