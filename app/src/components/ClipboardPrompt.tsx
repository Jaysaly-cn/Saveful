// Notices a copied video link when the app comes to the front and asks whether to save it.
//
// Android / web / iOS < 16: the clipboard is read directly; we only ask for links from the video
//   sites we support, and never twice for the same link.
// iOS 16+: reading the clipboard makes iOS show its own "Allow Paste" alert every time. To avoid
//   that, we only check *whether* a link was copied (no alert), and the sheet offers Apple's
//   system Paste button, which reads the link without the alert when the user taps it.
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';

import type { Purpose } from '../lib/intent';
import { planScope } from '../lib/plans';
import { saveVisit } from '../lib/purposeMemory';
import { api } from '../lib/api';
import { shareLink } from '../lib/shareLink';
import { font, Palette, useStyles, useTheme } from '../lib/theme';
import { IntentInput } from './IntentInput';
import { Button, Pill, PlatformTag } from './ui';

export const KEY_CLIPBOARD_ON = 'clipboardDetect';   // '0' = off (Settings)
const KEY_SEEN = 'clipboardSeen';
const KEY_SNOOZE = 'clipboardSnoozeUntil';
const SNOOZE_MS = 10 * 60 * 1000;
const IOS_PASTE_BUTTON = Platform.OS === 'ios' && Clipboard.isPasteButtonAvailable;

type Found = { url: string; platform: string } | { url: null; platform: null };  // null = iOS, not read yet

export function ClipboardPrompt() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<Purpose>();
  const [instruction, setInstruction] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const submitting = useRef(false);
  const initialCheck = useRef(true);

  useEffect(() => {
    if (found || busy) return;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = async (id: number) => {
      initialCheck.current = false;
      try {
        if (await AsyncStorage.getItem(KEY_CLIPBOARD_ON) === '0' || id !== generation) return;
        if (IOS_PASTE_BUTTON) {
          if (Date.now() < Number((await AsyncStorage.getItem(KEY_SNOOZE)) || 0)) return;
          if (await Clipboard.hasUrlAsync() && id === generation) {
            setMsg(null);
            setFound({ url: null, platform: null });
          }
          return;
        }
        const hit = shareLink(await Clipboard.getStringAsync());
        if (!hit || hit.platform === 'web' || hit.url === await AsyncStorage.getItem(KEY_SEEN)
          || id !== generation) return;
        setMsg(null);
        setFound(hit);
        void AsyncStorage.setItem(KEY_SEEN, hit.url).catch(() => {});
      } catch {
        // Background detection is optional. Save also accepts manual paste and files.
      }
    };

    // Android can report active before clipboard access resumes. Coalesce web focus
    // and app state events, and discard reads from a previous foreground session.
    const cancel = () => { generation++; clearTimeout(timer); };
    const resume = () => {
      cancel();
      const id = generation;
      timer = setTimeout(() => void check(id), 180);
    };
    if (initialCheck.current && (!AppState.currentState || AppState.currentState === 'active')) resume();
    const sub = AppState.addEventListener('change', state => state === 'active' ? resume() : cancel());
    if (Platform.OS === 'web') {
      window.addEventListener('focus', resume);
      window.addEventListener('blur', cancel);
    }
    return () => {
      cancel();
      sub.remove();
      if (Platform.OS === 'web') {
        window.removeEventListener('focus', resume);
        window.removeEventListener('blur', cancel);
      }
    };
  }, [found, busy]);

  const close = async () => {
    if (IOS_PASTE_BUTTON) await AsyncStorage.setItem(KEY_SNOOZE, String(Date.now() + SNOOZE_MS)).catch(() => {});
    setInstruction(null);
    setPreset(undefined);
    setFound(null);
  };

  const save = async (url: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setMsg(null);
    setBusy(true);
    try {
      const scope = await planScope();
      const card = await api.saveLink(url, instruction?.trim() || undefined, true);
      const visit = await saveVisit(card, scope, instruction, preset);
      await close();
      router.push({ pathname: '/item/[id]', params: { id: String(card.id), visit, receipt: card.receipt } });
    } catch {
      setMsg('Could not save this link. Check your connection and try again.');
    } finally { submitting.current = false; setBusy(false); }
  };

  const onPasted = (text: string) => {
    const hit = shareLink(text);
    if (!hit || hit.platform === 'web') {
      setMsg('No supported link found. Paste a link manually or upload a video in Save.');
      return;
    }
    setMsg(null);
    setFound(hit);
    void AsyncStorage.setItem(KEY_SEEN, hit.url).catch(() => {});
  };

  return (
    <Modal visible={!!found} transparent animationType="slide" onRequestClose={() => { if (!busy) close(); }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={s.backdrop} disabled={busy} onPress={close} />
        <ScrollView style={s.sheet} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          <View style={s.handle} />
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <View style={s.icon}><Ionicons name="clipboard-outline" size={22} color={c.accent} /></View>
            <Text style={s.title}>{found?.url ? 'Save this video?' : 'You copied a link'}</Text>
          </View>
          {found?.url ? (
            <>
              <View style={s.linkRow}>
                <PlatformTag platform={found.platform} small />
                <Text style={s.link} numberOfLines={1}>{found.url.replace(/^https?:\/\/(www\.)?/, '')}</Text>
              </View>
              <View style={{ marginTop: 16 }}>
                {instruction === null
                  ? <Pill text="Add a request" icon="add" tone="accent" onPress={busy ? undefined : () => setInstruction('')} />
                  : <IntentInput preset={preset} onPreset={setPreset} value={instruction} onChange={setInstruction} busy={busy} />}
              </View>
              {msg && <Text style={s.error}>{msg}</Text>}
              <Button title="Save video" icon="bookmark" busy={busy} onPress={() => save(found.url!)} />
            </>
          ) : (
            <>
              <Text style={s.text}>Tap Paste to check it. If it’s a TikTok, Instagram, YouTube or bilibili video, you can save it in one tap.</Text>
              {msg && <Text style={s.error}>{msg}</Text>}
              {IOS_PASTE_BUTTON && (
                <Clipboard.ClipboardPasteButton
                  style={s.pasteBtn} acceptedContentTypes={['plain-text', 'url']} displayMode="iconAndLabel"
                  backgroundColor={c.accent} foregroundColor={c.onAccent} cornerStyle="large"
                  onPress={(d) => { if (d.type === 'text') onPasted(d.text); }}
                />
              )}
            </>
          )}
          {!found?.url && (
            <Button title="Enter link or upload file" kind="secondary" icon="cloud-upload-outline"
              onPress={async () => { await close(); router.navigate('/(tabs)/save'); }} />
          )}
          <Button title="Not now" kind="secondary" disabled={busy} onPress={close} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = (c: Palette) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, flexGrow: 0,
           maxHeight: '94%' as const, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  content: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 34 },
  handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, alignSelf: 'center' as const, marginBottom: 18 },
  icon: { width: 44, height: 44, borderRadius: 16, backgroundColor: c.accentSoft, alignItems: 'center' as const,
          justifyContent: 'center' as const, alignSelf: 'center' as const },
  title: { ...font.headline, fontSize: 20, color: c.text, flex: 1 },
  linkRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, backgroundColor: c.fill,
             borderRadius: 12, padding: 10, marginTop: 14 },
  link: { ...font.sub, color: c.text, flex: 1 },
  text: { ...font.callout, color: c.sub, marginTop: 12, marginBottom: 6 },
  error: { ...font.sub, color: c.bad, marginTop: 6 },
  pasteBtn: { height: 52, width: '100%' as const, marginTop: 10 },
});
