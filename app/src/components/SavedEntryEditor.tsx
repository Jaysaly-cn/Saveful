import { useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api, Card, mediaUrl } from '../lib/api';
import { planKey, resolvePlanSource } from '../lib/planSources';
import type { PlanItem } from '../lib/plans';
import { collectionNames, entryLabels, EntryType, inferType, savedKey, SavedEntry } from '../lib/savedEntries';
import { learnPreference } from '../lib/personalMemory';
import { topicsFor } from '../lib/suggestions';
import { planScope } from '../lib/plans';
import { savedScope, useSavedEntries } from '../lib/savedStorage';
import { font, useTheme } from '../lib/theme';
import { Button, Pill, Skeleton } from './ui';

type Props = {
  card?: Card; source: PlanItem; existing?: SavedEntry;
  onClose: () => void; onSaved: () => void;
};

export function SavedEntryEditor(props: Props) {
  const { c } = useTheme();
  const store = useSavedEntries();
  const [kind, setKind] = useState<EntryType>(props.existing?.kind || inferType(props.source));
  const prior = store.entries?.find(e => e.kind === kind && planKey(e.source) === planKey(props.source));
  const editing = props.existing || prior;
  const conflict = !!prior && editing?.id !== prior.id;
  return (
    <Modal visible animationType="slide" onRequestClose={props.onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{
            padding: 20, gap: 14, maxWidth: 580, width: '100%', alignSelf: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ ...font.title, color: c.text, flex: 1 }}>{editing ? 'Edit entry' : 'Save entry'}</Text>
              <Pressable accessibilityRole="button" onPress={props.onClose} style={{ paddingVertical: 12 }}>
                <Text style={{ ...font.headline, color: c.accent }}>Cancel</Text>
              </Pressable>
            </View>
            {!!store.error && <Text accessibilityRole="alert" style={{ ...font.body, color: c.bad }}>{store.error}</Text>}
            {store.entries ? <Form key={editing?.id || 'new'} {...props} editing={editing} kind={kind}
              setKind={setKind} conflict={conflict} store={store} />
              : !store.error && <Skeleton style={{ height: 200 }} />}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function newIdentity() {
  const savedAt = Date.now();
  return { id: savedAt + '-' + Math.random().toString(36).slice(2), savedAt };
}

function Form({ card, source, editing, existing, kind, setKind, conflict, store, onClose, onSaved }: Props & {
  editing?: SavedEntry; kind: EntryType; setKind: (value: EntryType) => void;
  conflict: boolean; store: ReturnType<typeof useSavedEntries>;
}) {
  const { c } = useTheme();
  const [name, setName] = useState(editing?.name || source.name.slice(0, 120));
  const [note, setNote] = useState(editing?.note || '');
  const [chosen, setChosen] = useState(editing?.collections ?? []);
  const [draft, setDraft] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [remote, setRemote] = useState<string[]>([]);
  const [offline, setOffline] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [broken, setBroken] = useState(false);
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const { scope } = store;
  useEffect(() => {
    let active = true;
    void api.collections().then(async list => {
      if (scope === await savedScope() && active) setRemote(list.map(row => row.name));
    }).catch(() => { if (active) setOffline(true); });
    return () => { active = false; };
  }, [scope]);
  const input = { ...font.body, color: c.text, backgroundColor: c.card, borderRadius: 14, padding: 13, minHeight: 46 };
  const resolved = resolvePlanSource(source, card);
  const allNames = collectionNames([...remote, ...(store.entries || []).flatMap(e => e.collections)]);
  const available = allNames.filter(n => !chosen.some(other => other.toLowerCase() === n.toLowerCase()));
  const pending = allNames.find(n => n.toLowerCase() === draft.trim().toLowerCase()) || draft.trim();
  const collections = collectionNames([...chosen, pending]);
  function add() {
    setChosen(collections);
    setDraft('');
  }
  async function save() {
    if (busy || conflict || !name.trim()) return;
    setBusy(true);
    setIssue('');
    try {
      if (!existing) {
        const fresh = await api.get(source.itemId);
        if (!source.sourceVersion || !resolvePlanSource(source, fresh)) {
          setIssue('This source changed. Review the video before saving.');
          return;
        }
      }
      const times = source.study?.lines.map(line => {
        const rows = line.proof.startsWith('f') ? card?.frames : card?.key_points;
        return rows?.[Number(line.proof.slice(1))]?.t || '';
      }) || (source.time ? [source.time] : []);
      const entry: SavedEntry = {
        ...(editing ? { id: editing.id, savedAt: editing.savedAt } : newIdentity()),
        kind, name: name.trim(), note: note.trim(), collections, source,
        times: editing?.times || times, author: editing?.author ?? card?.video.author ?? '',
      };
      if (await store.update(entry)) {
        if (!editing && card) void planScope().then(account => {
          if (scope === savedKey(account)) return learnPreference(account, topicsFor(card), 'save');
        }).catch(() => {});
        onSaved();
      }
    } catch { setIssue('Could not verify this source. Please try again.'); }
    finally { setBusy(false); }
  }
  return <>
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      {!!resolved?.preview && !broken && <Image source={{ uri: mediaUrl(resolved.preview) }}
        onError={() => setBroken(true)} style={{ width: 70, height: 70, borderRadius: 14 }} />}
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ ...font.callout, color: c.text, fontWeight: '600' }} numberOfLines={3}>{source.title}</Text>
        <Text style={{ ...font.sub, color: c.sub }}>{[source.time, editing?.author || card?.video.author].filter(Boolean).join(' · ')}</Text>
      </View>
    </View>
    {editing && !existing && <Text style={{ ...font.callout, color: c.accent }}>Already saved with this type. You can update your copy.</Text>}
    {existing && !resolved && <Text style={{ ...font.callout, color: c.warn }}>Source unavailable. You can still edit your notes.</Text>}
    {source.study?.kind === 'settings' && <Text style={{ ...font.callout, color: c.text }}>
      {source.study.lines.map(l => l.label).join('  /  ')}
    </Text>}
    <Text style={{ ...font.headline, color: c.text }}>Name</Text>
    <TextInput accessibilityLabel="Entry name" value={name} onChangeText={setName}
      maxLength={Math.max(120, editing?.name.length || 0)} style={input} />
    <Text style={{ ...font.headline, color: c.text }}>Type</Text>
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
      {(Object.keys(entryLabels) as EntryType[]).map(t =>
        <Pill key={t} text={entryLabels[t]} selected={kind === t} onPress={() => { setConfirm(false); setKind(t); }} />)}
    </View>
    {conflict && <Text accessibilityRole="alert" style={{ ...font.callout, color: c.warn }}>
      You already saved this source with that type. Choose another type to keep both notes.
    </Text>}
    <Text style={{ ...font.headline, color: c.text }}>My notes</Text>
    <TextInput multiline textAlignVertical="top" placeholderTextColor={c.sub} accessibilityLabel="My notes"
      placeholder={kind === 'skill' ? 'When would you use this?' : 'What do you want to remember?'}
      style={[input, { minHeight: 78 }]} value={note} onChangeText={setNote} maxLength={2000} />
    <Text style={{ ...font.headline, color: c.text }}>Collections</Text>
    {!!chosen.length && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {chosen.map(n => <Pill key={n} selected icon="close" text={n} onPress={() => setChosen(chosen.filter(x => x !== n))} />)}
    </View>}
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <TextInput accessibilityLabel="New collection" placeholder="New collection" placeholderTextColor={c.sub}
        value={draft} maxLength={60} onChangeText={setDraft} onSubmitEditing={add} style={[input, { flex: 1 }]} />
      <Pressable accessibilityRole="button" disabled={!draft.trim()} onPress={add} style={{ padding: 10 }}>
        <Text style={{ ...font.headline, color: draft.trim() ? c.accent : c.faint }}>Add</Text>
      </Pressable>
    </View>
    {!!available.length && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {(expanded ? available : available.slice(0, 5)).map(n => <Pill key={n} text={n} icon="add"
        onPress={() => { setChosen([...chosen, n]); if (pending === n) setDraft(''); }} />)}
      {available.length > 5 && <Pill text={expanded ? 'Show fewer' : 'Show all'} onPress={() => setExpanded(!expanded)} />}
    </View>}
    {offline && <Text style={{ ...font.sub, color: c.warn }}>Video collections unavailable. Showing local names.</Text>}
    <Text style={{ ...font.sub, color: c.sub }}>Private on this device. The original video stays where it is. Collection sharing includes videos only.</Text>
    {!!issue && <Text style={{ ...font.body, color: c.bad }}>{issue}</Text>}
    <Button title={editing ? 'Save changes' : 'Save entry'} icon="bookmark-outline" busy={busy || store.busy}
      disabled={!name.trim() || conflict} onPress={save} />
    {editing && <Button title={confirm ? 'Confirm removal' : 'Remove from Saved'} kind="danger"
      disabled={busy || store.busy} onPress={async () => {
        if (!confirm) setConfirm(true);
        else if (await store.update(editing, true)) onClose();
      }} />}
    {confirm && <Text style={{ ...font.sub, color: c.warn }}>This removes your note from all collections. The video and plans stay intact.</Text>}
  </>;
}
