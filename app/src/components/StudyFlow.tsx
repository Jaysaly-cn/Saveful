import { useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import type { Card } from '../lib/api';
import { studyItem } from '../lib/planSources';
import type { PlanItem } from '../lib/plans';
import { initialStudy, StudyDraft, StudyPick, StudyProps, studySource } from '../lib/study';
import { font, useTheme } from '../lib/theme';
import { FrameStudy } from './FrameStudy';
import { ObjectStudy } from './ObjectStudy';
import { MomentPicker } from './PlanPicker';
import { SettingStudy } from './SettingStudy';
import { SavedEntryEditor } from './SavedEntryEditor';

export type ToolKind = StudyPick['kind'];
type Target = { target: 'entry' | 'plan'; item: PlanItem };
export type Action = { tool: ToolKind; initial?: StudyPick } | Target;
type Props = {
  card: Card; start: Action; close: (saved?: 'entry' | 'plan') => void;
  tools?: ToolKind[];
  drafts?: Partial<Record<ToolKind, StudyPick>>;
  onDraft?: (kind: ToolKind, pick: StudyPick | undefined) => void;
  onSwitch?: (kind: ToolKind) => void;
};

const names = {
  frames: ['Frames', 'Compare frames'], objects: ['Objects', 'Object list'], settings: ['Settings', 'Camera settings'],
};

function Switcher({ tools, current, change }: { tools: ToolKind[]; current: ToolKind; change: (kind: ToolKind) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', borderRadius: 14, padding: 3, marginBottom: 12, backgroundColor: c.fill }}>
      {tools.map(kind => {
        const active = kind === current;
        return (
          <Pressable key={kind} accessibilityRole="tab" aria-selected={active}
            accessibilityLabel={active ? names[kind][1] : 'Switch to ' + names[kind][1]}
            onPress={() => { if (!active) change(kind); }}
            style={{ flex: 1, justifyContent: 'center', minHeight: 44, borderRadius: 11, backgroundColor: active ? c.card : 'transparent' }}>
            <Text style={{ ...font.callout, textAlign: 'center', fontWeight: '600', color: active ? c.accent : c.sub }}>
              {names[kind][0]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function StudyFlow(props: Props) {
  return <Session key={studySource(props.card)} {...props} />;
}

function Session({ card, start, close, tools, drafts, onDraft, onSwitch }: Props) {
  const [editing, setEditing] = useState<Target>();
  const [local, setLocal] = useState<Partial<Record<ToolKind, StudyDraft>>>({});
  const back = useRef<() => void>(null);
  if ('target' in start || editing) {
    const { target, item } = 'target' in start ? start : editing!;
    const cancel = () => 'target' in start ? close() : setEditing(undefined);
    if (target === 'entry') return <SavedEntryEditor card={card} source={item}
      onClose={cancel} onSaved={() => close('entry')} />;
    return <MomentPicker card={card} item={item} onClose={cancel} onSaved={() => close('plan')} />;
  }

  const kind = start.tool;
  const remember = (pick: StudyDraft) => {
    const draft = { ...pick, forSource: studySource(card) };
    setLocal(prev => ({ ...prev, [kind]: draft }));
    onDraft?.(kind, draft.lines.length || draft.uncheckedNames?.length ? draft : undefined);
  };
  const change = (next: ToolKind) => {
    // The opening request may already have chosen a specific setting before the first tap.
    if (!local[kind] && start.initial) remember(start.initial);
    onSwitch?.(next);
  };
  const props: StudyProps = {
    card, initial: local[kind] ?? initialStudy(card, kind, start.initial, drafts?.[kind]),
    switcher: tools && onSwitch && tools.length > 1 && tools.includes(kind)
      ? <Switcher tools={tools} current={kind} change={change} /> : undefined,
    backRef: back, onClose: () => close(), onChange: remember,
    onSave: pick => setEditing({ target: 'entry', item: studyItem(card, pick) }),
    onPlan: pick => setEditing({ target: 'plan', item: studyItem(card, pick) }),
  };
  // Swapping tools replaces the body in one sheet. Android Back dismisses the current source first.
  return (
    <Modal visible animationType="slide" onRequestClose={() => back.current?.()}>
      {kind === 'frames' ? <FrameStudy {...props} /> : kind === 'objects' ? <ObjectStudy {...props} /> : <SettingStudy {...props} />}
    </Modal>
  );
}
