// Save: paste a link (or pick a video file), optionally say what to extract.
// TODO: native share-sheet entry (needs a development build, not Expo Go).
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SampleMoment } from '../../components/SampleMoment';
import { IntentInput } from '../../components/IntentInput';
import { Button, LargeTitle, PlatformTag, PressableScale } from '../../components/ui';
import { api, ApiError, Card } from '../../lib/api';
import type { Purpose } from '../../lib/intent';
import { saveVisit } from '../../lib/purposeMemory';
import { planScope } from '../../lib/plans';
import { chooseVideo } from '../../lib/upload';
import { shareLink } from '../../lib/shareLink';
import { recordTrial } from '../../lib/trial';
import { font, Palette, shadow, useStyles, useTheme } from '../../lib/theme';

export default function Save() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [url, setUrl] = useState('');
  const [instruction, setInstruction] = useState('');
  const [preset, setPreset] = useState<Purpose>();
  const [saving, setSaving] = useState<'link' | 'file' | null>(null);
  const busy = saving !== null;
  const [issue, setIssue] = useState<{ message: string; retry?: 'file' | 'link' } | null>(null);
  const setMsg = (message: string | null) => setIssue(message ? { message } : null);
  const link = shareLink(url);
  const pending = useRef(false);
  const [reading, setReading] = useState(false);
  const [demo, setDemo] = useState<boolean>();

  const currentScope = useRef<string | undefined>(undefined);
  const focused = useRef(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    focused.current = true;
    setDemo(undefined);
    api.health().then(h => { if (active) setDemo(h.mock_ai); }).catch(() => {
      if (active) setMsg('Check your backend connection in Settings.');
    });
    void planScope().then(next => {
      if (!active) return;
      if (currentScope.current && currentScope.current !== next) {
        setUrl(''); setInstruction(''); setPreset(undefined); setMsg(null);
      }
      currentScope.current = next;
    }).catch(() => { if (active) setMsg('Check your server in Settings.'); });
    return () => { active = false; focused.current = false; };
  }, []));

  const paste = (text: string) => {
    const hit = shareLink(text);
    if (!hit) {
      setMsg('No video link found. Paste a link manually or upload a video file.');
      return;
    }
    setUrl(hit.url);
    setMsg(null);
  };

  const readClipboard = async () => {
    if (pending.current) return;
    pending.current = true;
    setReading(true);
    try { paste(await Clipboard.getStringAsync()); }
    catch { setMsg('Clipboard unavailable. Paste into the field or upload a video file.'); }
    finally { pending.current = false; setReading(false); }
  };

  const done = async (card: Card, scope: string) => {
    const visit = await saveVisit(card, scope, instruction, preset);
    if (scope !== await planScope()) return;
    if (card.receipt === 'added') void recordTrial('saved', card);
    setUrl(''); setInstruction(''); setPreset(undefined); setMsg(null);
    if (focused.current) router.push({ pathname: '/item/[id]', params: { id: String(card.id), visit, receipt: card.receipt || 'added' } });
  };

  const failed = async (scope: string | undefined, kind: 'link' | 'file', error: unknown) => {
    if (!scope || await planScope().catch(() => undefined) !== scope) {
      setMsg('Check your library in Settings before saving.');
      return;
    }
    void recordTrial('import_failed');
    if (kind === 'link' && error instanceof ApiError && [400, 422].includes(error.status)) {
      setMsg('This link couldn’t be read. Check the video URL or upload a file.');
      return;
    }
    setIssue({ retry: kind, message: kind === 'link'
      ? 'Couldn’t confirm the save. Check your connection and retry with the same link.'
      : 'Couldn’t confirm the upload. Check your Library before choosing the file again.' });
  };

  const saveLink = async () => {
    if (!link || pending.current) return;
    pending.current = true;
    setSaving('link'); setMsg(null);
    const scope = currentScope.current;
    try {
      if (!scope || scope !== await planScope()) throw new Error('Account changed');
      await done(await api.saveLink(link.url, instruction.trim() || undefined, true), scope);
    }
    catch (error) { await failed(scope, 'link', error); }
    finally { pending.current = false; setSaving(null); }
  };

  const pickFile = async () => {
    if (pending.current) return;
    pending.current = true;
    setSaving('file'); setMsg(null);
    const scope = currentScope.current;
    try {
      if (!scope) throw new Error('Waiting for account');
      const card = await chooseVideo(instruction);
      if (card) await done(card, scope);
    } catch (error) { await failed(scope, 'file', error); }
    finally { pending.current = false; setSaving(null); }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={s.page} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
        <LargeTitle title="Save" subtitle="Keep the details you’ll want to find again." />

        {demo !== undefined && <PressableScale accessibilityLabel="Review AI settings" disabled={busy}
          onPress={() => router.push('/models')}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingVertical: 9 }}>
          <Ionicons name={demo ? 'flask-outline' : 'cloud-outline'} color={c.accent} size={19} />
          <Text style={{ ...font.sub, color: c.sub, flex: 1 }}>{demo
            ? 'Demo mode uses sample answers. Connect a model to analyze your video.'
            : 'Live analysis sends prompts and media to your configured services.'}</Text>
          <Ionicons name="chevron-forward" color={c.sub} size={16} />
        </PressableScale>}

        <View style={s.card}>
          <View style={s.labelRow}>
            <Ionicons name="link-outline" size={20} color={c.accent} />
            <Text style={s.label}>Video link</Text>
            <View style={{ flex: 1 }} />
            {link && <PlatformTag platform={link.platform} small />}
            {!!url && !busy && (
              <PressableScale accessibilityLabel="Clear video link" hitSlop={10} onPress={() => { setUrl(''); setMsg(null); }} style={{ padding: 4 }}>
                <Ionicons name="close-circle" size={18} color={c.faint} />
              </PressableScale>
            )}
          </View>
          <TextInput accessibilityLabel="Video link" style={s.input} value={url} editable={!busy && !reading}
            onChangeText={text => { setUrl(text); setMsg(null); }} autoCapitalize="none" autoCorrect={false}
            placeholder="Paste a link or shared text…" placeholderTextColor={c.sub} multiline />
          {!url.trim() && !busy && (
            Platform.OS === 'ios' && Clipboard.isPasteButtonAvailable
              ? <Clipboard.ClipboardPasteButton acceptedContentTypes={['plain-text', 'url']}
                  displayMode="iconAndLabel" cornerStyle="large" backgroundColor={c.accent} foregroundColor={c.onAccent}
                  style={{ width: 108, height: 42, marginTop: 8 }}
                  onPress={data => { if (data.type === 'text' && !pending.current) paste(data.text); }} />
              : <PressableScale onPress={readClipboard} disabled={reading}
                  style={{ flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 44 }}>
                  <Ionicons name="clipboard-outline" size={17} color={c.accent} />
                  <Text style={{ ...font.callout, color: c.accent }}>{reading ? 'Reading…' : 'Paste from clipboard'}</Text>
                </PressableScale>
          )}
          {!!url.trim() && !link && (
            <Text style={{ ...font.sub, color: c.warn, marginTop: 8 }}>Include a valid http:// or https:// link, or upload a file.</Text>
          )}
          {link && link.url !== url.trim() && (
            <Text style={{ ...font.sub, color: c.sub, marginTop: 8 }} numberOfLines={2}>Only this link will be saved: {link.url}</Text>
          )}
          <View style={{ marginTop: 14, marginBottom: 6 }}>
            <IntentInput preset={preset} onPreset={setPreset} value={instruction} onChange={setInstruction} busy={busy} />
          </View>
          {issue && (
            <View accessibilityRole="alert" style={s.error}>
              <Ionicons name="alert-circle" size={18} color={c.bad} />
              <Text style={{ color: c.bad, flex: 1 }}>{issue.message}</Text>
            </View>
          )}
          <Button title={issue?.retry === 'link' ? 'Retry save' : 'Save to library'} icon={issue?.retry === 'link' ? 'refresh' : 'bookmark'}
            onPress={saveLink} disabled={!link || saving === 'file' || reading} busy={saving === 'link'} />
          <Button title={issue?.retry === 'file' ? 'Choose file again' : 'Upload a video file'} icon="cloud-upload-outline"
            kind="secondary" onPress={pickFile} disabled={saving === 'link' || reading} busy={saving === 'file'} />
          <Button title="Import many links or your favorites" icon="albums-outline" kind="secondary"
            onPress={() => router.push('/import')} disabled={!!saving} />
        </View>

        <View style={{ marginTop: 14, marginHorizontal: 16, alignItems: 'flex-start' }}>
          <SampleMoment />
        </View>
        <View style={s.works}>
          <Text style={s.worksTitle}><Ionicons name="videocam-outline" size={18} color={c.accent} />  Video sources</Text>
          <View style={s.worksRow}>
            {['tiktok', 'instagram', 'youtube', 'bilibili'].map((p) => <PlatformTag key={p} platform={p} />)}
          </View>
          <Text style={s.note}>
            When enabled, automatic map lookups send place names and cities to map providers. Some links only provide a title or caption. Upload a file for full analysis. Saveful keeps selected frames and notes, then removes the video file.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = (c: Palette) => ({
  page: { paddingBottom: 40, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  card: { marginHorizontal: 16, marginTop: 12, backgroundColor: c.card, borderRadius: 18, padding: 16, ...shadow(c) },
  labelRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginBottom: 10 },
  label: { ...font.headline, fontSize: 15, color: c.text },
  input: { ...font.body, color: c.text, backgroundColor: c.fill, borderRadius: 12, padding: 12, minHeight: 58,
           maxHeight: 112, textAlignVertical: 'top' as const },
  error: { flexDirection: 'row' as const, gap: 8, alignItems: 'center' as const, marginTop: 12, backgroundColor: c.badSoft,
           padding: 12, borderRadius: 14 },
  works: { marginTop: 20, paddingHorizontal: 20 },
  worksTitle: { ...font.sub, fontWeight: '700' as const, color: c.sub, fontSize: 14 },
  worksRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 10 },
  note: { ...font.sub, color: c.sub, marginTop: 14 },
});
