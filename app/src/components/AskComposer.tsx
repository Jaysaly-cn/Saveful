import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';

import { api, AskAsset } from '../lib/api';
import { MediaDraft, parseDraft } from '../lib/askMedia';
import { font, shadow, useTheme } from '../lib/theme';
import { GradientFill, IconName, PressableScale } from './ui';

export function Photos({ photos, remove }: { photos: AskAsset[]; remove?: (index: number) => void }) {
  const { c } = useTheme();
  const [large, setLarge] = useState<string>();
  if (!photos.length) return null;
  const size = remove ? 61 : photos.length === 1 ? 144 : 77;
  return (
    <View style={{ flexDirection: 'row', gap: 9 }}>
      {photos.map((photo, i) => (
        <View key={photo.uri + i}>
          <Pressable accessibilityRole="button" accessibilityLabel={'View photo ' + (i + 1)}
            onPress={() => setLarge(photo.uri)}>
            <Image source={{ uri: photo.uri }} resizeMode="cover"
              style={{ width: size, height: size === 144 ? 100 : size, borderRadius: 12, backgroundColor: c.fill }} />
          </Pressable>
          {remove && <Pressable accessibilityRole="button" accessibilityLabel={'Remove photo ' + (i + 1)}
            onPress={() => remove(i)} hitSlop={5} style={{ position: 'absolute', top: -5, right: -5,
              width: 25, height: 25, borderRadius: 13, backgroundColor: c.text, borderWidth: 2,
              borderColor: c.card, justifyContent: 'center', alignItems: 'center' }}>
            <Ionicons name="close" size={15} color={c.card} />
          </Pressable>}
        </View>
      ))}
      {!!large && <Modal transparent onRequestClose={() => setLarge(undefined)}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close photo" onPress={() => setLarge(undefined)}
          style={{ flex: 1, justifyContent: 'center', padding: 16, backgroundColor: 'rgba(9,12,28,0.94)' }}>
          <Image source={{ uri: large }} resizeMode="contain" style={{ width: '100%', height: '84%' }} />
          <Text style={{ ...font.callout, color: '#fff', textAlign: 'center' }}>Close</Text>
        </Pressable>
      </Modal>}
    </View>
  );
}

export function releaseUri(uri: string) {
  if (Platform.OS === 'web' && uri.startsWith('blob:')) URL.revokeObjectURL(uri);
}

type Props = {
  q: string; setQ: (text: string) => void; draft: MediaDraft; update: (next: MediaDraft) => void;
  selection: string; needsSource: boolean; choose: () => void; clear: () => void;
  hasSaves: boolean; scoped: boolean; followUp: boolean; send: () => void;
};

function AttachAction({ label, icon, onPress, disabled }: {
  label: string; icon: IconName; onPress: () => void; disabled: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={'Attach ' + label.toLowerCase()}
      disabled={disabled} onPress={onPress} style={{ flex: 1, maxWidth: 63, alignItems: 'center', justifyContent: 'center',
        gap: 3, minHeight: 46, opacity: disabled ? 0.4 : 1 }}>
      <Ionicons name={icon} color={c.accent} size={20} />
      <Text style={{ ...font.caption, fontWeight: '600', color: c.text }}>{label}</Text>
    </Pressable>
  );
}

export function AskComposer({ q, setQ, draft, update, hasSaves, scoped, followUp, send, selection, needsSource, choose, clear }: Props) {
  const { c } = useTheme();
  const [warning, setWarning] = useState('');
  const [picking, setPicking] = useState(false);
  const [editingLink, setEditingLink] = useState(false);
  const mounted = useRef(true);
  const locked = useRef(false);
  const [listening, setListening] = useState(false);
  const { photos, video, link, audio } = draft;
  const parsed = parseDraft(q, draft, hasSaves);
  const eligible = parsed.ready && !picking && !audio && (!needsSource || parsed.photosOnly || parsed.video);
  const scope = parsed.video ? (parsed.photo ? 'Photos + this video' : 'This video')
    : parsed.photosOnly ? 'Photos only' : needsSource ? 'Choose a source'
    : scoped ? (parsed.photo ? 'Photos + ' : '') + selection
    : parsed.photo ? 'Photos + saves' : hasSaves ? 'All saves' : 'No ready saves';
  const hasLink = link !== undefined || !!parsed.inline;
  const textColor = { ...font.sub, color: c.sub };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function change(next: MediaDraft) { setWarning(''); update(next); }

  const addPhotos = useCallback((files: AskAsset[]) => {
    const invalid = files.some(f => f.mimeType && !/^image\/(jpeg|png|webp)$/i.test(f.mimeType));
    const tooLarge = files.some(f => (f.size ?? f.file?.size ?? 0) > 8 * 1024 * 1024);
    if (photos.length + files.length > 3 || invalid || tooLarge) {
      files.forEach(f => releaseUri(f.uri));
      setWarning(invalid ? 'Use a JPEG, PNG or WebP photo.' : tooLarge
        ? 'Each photo must be 8 MB or smaller.' : 'Attach up to three photos.');
      return;
    }
    setWarning('');
    update({ ...draft, photos: [...photos, ...files], photosOnly: draft.photosOnly || !hasSaves });
  }, [draft, photos, update, hasSaves]);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'web') return;
    function paste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'));
      if (!files.length || locked.current) return;
      e.preventDefault();
      addPhotos(files.map(file => ({ uri: URL.createObjectURL(file), file, mimeType: file.type, name: file.name })));
    }
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [addPhotos]));

  async function pick(kind: 'photo' | 'video' | 'audio') {
    if (locked.current) return;
    locked.current = true;
    setPicking(true); setWarning('');
    try {
      const photo = kind === 'photo';
      const result = await DocumentPicker.getDocumentAsync({
        type: photo ? ['image/jpeg', 'image/png', 'image/webp'] : kind === 'video' ? 'video/*' : 'audio/*',
        multiple: photo, copyToCacheDirectory: true, base64: false,
      });
      if (result.canceled || !result.assets?.length) return;
      if (!mounted.current) { result.assets.forEach(f => releaseUri(f.uri)); return; }
      if (photo) addPhotos(result.assets);
      else if (kind === 'audio') {
        if ((result.assets[0].size ?? 0) > 12 * 1024 * 1024) {
          releaseUri(result.assets[0].uri); setWarning('Choose a recording up to 12 MB.'); return;
        }
        change({ ...draft, audio: result.assets[0] });
      } else {
        if (parsed.inline) setQ(parsed.typed);
        change({ ...draft, video: result.assets[0], link: undefined, imported: undefined, photosOnly: false });
      }
    } catch {
      if (mounted.current) setWarning('Could not open that file. Check access and try again.');
    } finally {
      locked.current = false;
      if (mounted.current) setPicking(false);
    }
  }

  function removeVideo() {
    setEditingLink(false);
    if (parsed.inline) setQ(parsed.typed);
    change({ ...draft, video: undefined, link: undefined, imported: undefined });
  }
  async function dictate(language: 'en' | 'zh') {
    if (!audio || locked.current) return;
    locked.current = true;
    setListening(true); setWarning('');
    try {
      const { text } = await api.transcribeQuestion(audio, language);
      if (!mounted.current) return;
      change({ ...draft, audio: undefined });
      setQ([q.trim(), text].filter(Boolean).join(' '));
    } catch (error) {
      if (mounted.current) setWarning(error instanceof Error ? error.message : 'Could not transcribe this audio.');
    } finally {
      locked.current = false;
      if (mounted.current) setListening(false);
    }
  }
  function type(text: string) {
    setWarning('');
    // Separate an entire pasted link from the question, but let people finish typing URLs.
    if (!video && link === undefined && text.length - q.length > 8) {
      const parsedText = parseDraft(text, draft, hasSaves);
      if (parsedText.inline && !parsedText.error) {
        change({ ...draft, link: parsedText.inline.url, photosOnly: false });
        setQ(parsedText.typed);
        return;
      }
    }
    setQ(text);
  }
  return (
    <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 14, paddingBottom: 10, paddingTop: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 38, gap: 10, paddingHorizontal: 5 }}>
        <Ionicons name={parsed.photosOnly ? 'image-outline' : 'albums-outline'} size={15} color={c.sub} />
        <Text style={{ ...font.sub, color: c.text, flex: 1, fontWeight: '600' }} numberOfLines={1}>{scope}</Text>
        {hasSaves && !parsed.video && !listening && <Pressable accessibilityRole="button"
          disabled={picking} onPress={scoped ? clear : choose} style={{ paddingVertical: 9 }}>
          <Text style={{ ...font.sub, color: c.accent, fontWeight: '600' }}>{scoped ? 'All saves' : 'Choose a source'}</Text>
        </Pressable>}
      </View>
      {!!(warning || parsed.error) && <Text accessibilityRole="alert" style={{ ...font.sub, color: c.bad, marginBottom: 6 }}>
        {warning || parsed.error}</Text>}
      <View style={{ borderWidth: 1, borderColor: c.line, backgroundColor: c.card, borderRadius: 22, paddingHorizontal: 13,
        paddingTop: 5, paddingBottom: 6, ...shadow(c) }}>
        {!listening && !!photos.length && <View style={{ paddingTop: 9, gap: 6 }}>
          <Photos photos={photos} remove={i => change({ ...draft, photos: photos.filter((_, n) => i !== n),
            photosOnly: photos.length > 1 && draft.photosOnly })} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ ...textColor, flex: 1 }}>{followUp ? 'Temporary · attached for follow-ups' : 'Temporary · not saved'}</Text>
            {!parsed.video && !scoped && hasSaves && <Pressable accessibilityRole="switch" accessibilityLabel="Photos only"
              accessibilityState={{ checked: draft.photosOnly }} onPress={() => change({ ...draft, photosOnly: !draft.photosOnly })}
              style={{ minHeight: 32, flexDirection: 'row', gap: 5, alignItems: 'center' }}>
              <Ionicons name={draft.photosOnly ? 'checkbox' : 'square-outline'} size={17} color={c.accent} />
              <Text style={{ ...textColor, color: c.accent }}>Photos only</Text>
            </Pressable>}
          </View>
        </View>}
        {!listening && (video || hasLink) && <View style={{ marginTop: 6, backgroundColor: c.accentSoft, borderRadius: 12,
          flexDirection: 'row', alignItems: 'center', paddingLeft: 10, gap: 8 }}>
          <Ionicons name={video ? 'videocam' : 'link'} size={18} color={c.accent} />
          <View style={{ flex: 1, paddingVertical: 7 }}>
            {link !== undefined && (editingLink || !parsed.url || !!parsed.error) ? <TextInput accessibilityLabel="Video link" value={link}
              autoFocus={editingLink} onFocus={() => setEditingLink(true)} onBlur={() => setEditingLink(false)}
              autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={3000}
              onChangeText={value => change({ ...draft, link: value, imported: undefined })}
              placeholder="Paste a video link or shared text" placeholderTextColor={c.sub}
              style={{ ...font.sub, color: c.text, minHeight: 30, paddingVertical: 3 }} />
              : <Text numberOfLines={1} style={{ ...font.sub, color: c.text, fontWeight: '600' }}>{video?.name ?? parsed.url?.url}</Text>}
            {parsed.video && <Text style={{ ...font.caption, color: c.sub }}>{draft.imported ? 'Already in Library' :
              scoped || followUp ? 'Saves to Library and starts a new chat' : 'Saves to Library before answering'}</Text>}
          </View>
          {(draft.imported?.title_only || draft.imported?.status === 'failed') &&
            <Pressable accessibilityRole="button" disabled={picking} onPress={() => pick('video')} style={{ paddingVertical: 12 }}>
              <Text style={{ ...font.sub, color: c.accent, fontWeight: '600' }}>Use a file</Text>
            </Pressable>}
          <Pressable accessibilityRole="button" accessibilityLabel="Remove video" onPress={removeVideo}
            style={{ width: 38, minHeight: 42, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" color={c.accent} size={19} />
          </Pressable>
        </View>}
        {audio && <View style={{ gap: 4, marginTop: 6, paddingHorizontal: 12, paddingVertical: 8,
          borderRadius: 14, backgroundColor: c.accentSoft }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <Ionicons name="mic-outline" color={c.accent} size={18} />
            <Text numberOfLines={1} style={{ ...font.sub, color: c.text, flex: 1 }}>{audio.name}</Text>
            <Pressable disabled={listening} accessibilityRole="button" accessibilityLabel="Remove audio"
              hitSlop={8} onPress={() => change({ ...draft, audio: undefined })}>
              <Ionicons name="close" size={20} color={c.accent} />
            </Pressable>
          </View>
          <Text style={textColor}>{listening ? 'Transcribing…' : 'Transcription only · up to 90s. Edit before sending.'}</Text>
          {!listening && <View style={{ flexDirection: 'row', gap: 16 }}>
            {(['zh', 'en'] as const).map(language => (
              <Pressable accessibilityRole="button" key={language} onPress={() => dictate(language)}
                style={{ paddingVertical: 8 }}>
                <Text style={{ ...font.callout, color: c.accent, fontWeight: '600' }}>{language === 'zh' ? '中文转写' : 'English'}</Text>
              </Pressable>
            ))}
          </View>}
        </View>}
        <TextInput style={{ ...font.body, color: c.text, minHeight: 46, maxHeight: 98, paddingTop: 11, paddingBottom: 10,
          outlineStyle: 'none' as any }} value={q} onChangeText={type}
          accessibilityLabel="Question" maxLength={3000} editable={!picking && !listening}
          placeholder={parsed.video ? 'What should I look for?' : parsed.photo ? 'Ask about your photos…'
            : followUp ? 'Ask a follow-up…' : scoped ? 'Ask about this selection…' : 'What do you remember?'}
          placeholderTextColor={c.sub} onSubmitEditing={() => { if (eligible) send(); }} returnKeyType="send"
          multiline submitBehavior="blurAndSubmit" />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          <AttachAction label="Photo" icon="image-outline" onPress={() => pick('photo')}
            disabled={picking || listening || photos.length === 3} />
          <AttachAction label="Video" icon="videocam-outline" onPress={() => pick('video')}
            disabled={picking || listening || !!video || hasLink} />
          <AttachAction label="Link" icon="link-outline" onPress={() => {
            setEditingLink(true); change({ ...draft, link: '', photosOnly: false });
          }}
            disabled={picking || listening || !!video || hasLink} />
          <AttachAction label="Audio" icon="mic-outline" onPress={() => pick('audio')}
            disabled={picking || listening || !!audio} />
          <View style={{ flexGrow: 1 }} />
          <PressableScale accessibilityLabel="Send question" accessibilityRole="button" onPress={send} disabled={!eligible}
            style={{ width: 39, height: 39, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent,
              borderRadius: 20, opacity: eligible ? 1 : 0.35 }}>
            <GradientFill radius={20} />
            <Ionicons name="arrow-up" size={22} color={c.onAccent} />
          </PressableScale>
        </View>
      </View>
    </View>
  );
}
