import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, IconName, Panel } from '../components/ui';
import { api, ModelOptions, ModelState, ModelUpdate } from '../lib/api';
import { font, Palette, useStyles, useTheme } from '../lib/theme';

const clean = (url: string) => url.trim().replace(/\/+$/, '');

function Field({ label, value, change, placeholder, secret, disabled }: {
  label: string; value: string; change: (v: string) => void; placeholder: string; secret?: boolean; disabled: boolean;
}) {
  const { c } = useTheme();
  const s = useStyles(styles);
  const [focused, focus] = useState(false);
  return <View style={{ gap: 5, marginTop: 12 }}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={change} editable={!disabled}
      autoCapitalize="none" autoCorrect={false} autoComplete="off" secureTextEntry={secret}
      placeholder={placeholder} placeholderTextColor={c.faint} onFocus={() => focus(true)} onBlur={() => focus(false)}
      style={[s.input, focused && { borderColor: c.accent }]} />
  </View>;
}

export default function ModelsScreen() {
  const { c } = useTheme();
  const s = useStyles(styles);
  const [saved, setSaved] = useState<ModelState>();
  const [draft, setDraft] = useState<ModelOptions>();
  const [key, setKey] = useState('');
  const [videoKey, setVideoKey] = useState('');
  const [separate, setSeparate] = useState(false);
  const [busy, setBusy] = useState<'test' | 'save' | 'clear'>();
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();

  function reset(state: ModelState) {
    const { has_key, has_video_key, ...fields } = state;
    setSaved(state); setDraft(fields); setSeparate(!!fields.video_base_url);
    setKey(''); setVideoKey(''); setConfirm(false);
  }
  function load() {
    setMessage(undefined);
    api.models().then(reset).catch(e => setMessage({ ok: false, text: e.message }));
  }
  useEffect(load, []);

  if (!draft || !saved) return <View style={{ padding: 24, gap: 10 }}>
    <Text style={s.body}>{message?.text || 'Reading model settings…'}</Text>
    {message && <>
      <Text style={s.note}>Start the public backend on this computer. Check the address and app key in Settings → Connection.</Text>
      <Button title="Retry" onPress={load} />
    </>}
  </View>;

  const keep = saved.has_key && clean(draft.gateway_base_url) === saved.gateway_base_url;
  const keepVideo = saved.has_video_key && clean(draft.video_base_url) === saved.video_base_url;
  const edit = (patch: Partial<ModelOptions>) => {
    setMessage(undefined); setConfirm(false); setDraft({ ...draft, ...patch });
  };
  const field = (name: Exclude<keyof ModelOptions, 'video_input' | 'enable_transcribe' | 'auto_routes' | 'mock_ai'>,
    label: string, placeholder: string) =>
    <Field label={label} value={draft[name]} change={value => {
      if (name === 'gateway_base_url') setKey('');
      if (name === 'video_base_url') setVideoKey('');
      edit({ [name]: value });
    }} placeholder={placeholder} disabled={!!busy} />;
  const secret = (video: boolean) => <Field secret disabled={!!busy} label={video ? 'Video API key' : 'API key'}
    value={video ? videoKey : key} change={value => { (video ? setVideoKey : setKey)(value); edit({}); }}
    placeholder={(video ? keepVideo : keep) ? 'Key saved · leave blank to keep' : 'Paste your provider key'} />;
  const toggle = (label: string, on: boolean, change: (v: boolean) => void) =>
    <View style={s.row}>
      <Text style={[s.body, { flex: 1 }]}>{label}</Text>
      <Switch accessibilityLabel={label} value={on} onValueChange={change} disabled={!!busy}
        trackColor={{ true: c.accent, false: c.fill }} thumbColor="#fff" {...{ activeThumbColor: "#FFFFFF" }} />
    </View>;
  const choice = (label: string, icon: IconName, selected: boolean, action: () => void) =>
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} disabled={!!busy}
      onPress={action} style={[s.choice, selected && { backgroundColor: c.accentSoft, borderColor: c.accent }]}>
      <Ionicons name={icon} size={19} color={selected ? c.accent : c.sub} />
      <Text style={[s.label, selected && { color: c.accentDeep }]}>{label}</Text>
    </Pressable>;

  async function run(action: 'save' | 'test' | 'clear') {
    if (busy || !draft || !saved) return;
    setBusy(action); setMessage(undefined);
    try {
      let data: ModelUpdate = { ...draft };
      if (action === 'clear' || draft.mock_ai) {
        const { has_key, has_video_key, ...previous } = saved;
        data = { ...previous, mock_ai: true };
        if (action === 'clear') Object.assign(data, { llm_token: '', video_token: '' });
      } else {
        if (key.trim()) data.llm_token = key.trim();
        if (!separate) data.video_base_url = '';
        else if (!clean(draft.video_base_url)) throw new Error('Enter the video service URL or use the shared service.');
        else if (videoKey.trim()) data.video_token = videoKey.trim();
      }
      if (action === 'test') {
        await api.testModels(data);
        setMessage({ ok: true, text: 'Both models responded. Save to apply these settings.' });
      } else {
        reset(await api.saveModels(data));
        setMessage({ ok: true, text: action === 'clear' ? 'Keys removed from local settings. Demo mode is on.'
          : data.mock_ai ? 'Demo mode saved. No model calls for new requests.' : 'Saved for new requests on this server.' });
      }
    } catch (e: any) {
      setMessage({ ok: false, text: e.message || 'Could not reach the backend.' });
    } finally { setBusy(undefined); }
  }

  return <SafeAreaView edges={['bottom']} style={{ flex: 1 }}>
    <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Panel style={{ marginTop: 0 }} title="Analysis mode" icon="sparkles-outline">
        <View style={s.row}>
          {choice('Demo', 'flask-outline', draft.mock_ai, () => edit({ mock_ai: true }))}
          {choice('My models', 'key-outline', !draft.mock_ai, () => edit({ mock_ai: false }))}
        </View>
        <Text style={s.note}>{draft.mock_ai
          ? 'Use sample responses without a key. Switching to demo keeps saved keys and discards unsaved edits.'
          : 'Your provider receives prompts and selected media. Usage may cost money.'}</Text>
        <Text style={s.scope}>Applies to all libraries on this local server. Running jobs keep their original settings.</Text>
      </Panel>
      {!draft.mock_ai && <>
        <Panel style={{ marginTop: 0 }} title="Chat & questions" icon="chatbubbles-outline">
          <Text style={s.note}>Use a Chat Completions compatible service. Include the API version path if needed.</Text>
          {field('gateway_base_url', 'API base URL', 'https://api.example.com/v1')}
          {secret(false)}
          {field('chat_model', 'Chat model', 'Model ID from your provider')}
          {field('output_language', 'Answer language', 'English or 简体中文')}
        </Panel>
        <Panel style={{ marginTop: 0 }} title="Video understanding" icon="videocam-outline">
          {toggle('Separate video service', separate, on => { setSeparate(on); setVideoKey(''); edit({}); })}
          {separate ? <>
            {field('video_base_url', 'Video API base URL', 'https://video.example.com/v1')}
            {secret(true)}
          </> : <Text style={s.note}>{saved.has_video_key
            ? 'Saving with this off removes the separate video key and uses the chat service.'
            : 'Uses the same address and key as chat.'}</Text>}
          {field('video_model', 'Video model', separate ? 'Multimodal model ID' : 'Leave blank to use the chat model')}
          <View style={s.row}>
            {choice('Frames', 'images-outline', draft.video_input === 'frames', () => edit({ video_input: 'frames' }))}
            {choice('MP4', 'film-outline', draft.video_input === 'video_url', () => edit({ video_input: 'video_url' }))}
          </View>
          <Text style={s.note}>{draft.video_input === 'frames'
            ? 'Send up to 12 stills per clip. The model must accept images. Stills may miss brief actions and speech.'
            : 'Send compressed video, including any audio. Requires inline MP4 support.'}</Text>
        </Panel>
        <Panel style={{ marginTop: 0 }} title="Audio & maps" icon="options-outline">
          {toggle('Transcribe saved videos', draft.enable_transcribe, on => edit({ enable_transcribe: on }))}
          <Text style={s.note}>Send audio excerpts to the chat service. Voice questions use this model when you submit a recording.</Text>
          {draft.enable_transcribe && <>
            {field('transcribe_model', 'Transcription model', 'Speech-to-text model ID')}
            {field('transcribe_language', 'Fallback language code', 'Optional, e.g. zh or en')}
          </>}
          {toggle('Look up places automatically', draft.auto_routes, on => edit({ auto_routes: on }))}
          <Text style={s.note}>Map services can receive place names and coordinates.</Text>
        </Panel>
        <Text style={s.note}>Testing sends a short prompt and a generated blue clip or frame. It skips your library and transcription. Your provider may charge for both requests.</Text>
        <Button title="Test models" icon="pulse-outline" kind="secondary" busy={busy === 'test'} disabled={!!busy}
          onPress={() => run('test')} />
      </>}
      {message && <Text accessibilityRole="alert" style={{ ...font.callout, color: message.ok ? c.good : c.bad }}>{message.text}</Text>}
      <View>
        <Text style={s.note}>Keys are stored in a plain text file on the backend computer. Anyone with access to that file can read them. Changing a service address requires a new key.</Text>
        <Button title="Save settings" icon="checkmark" busy={busy === 'save'} disabled={!!busy} onPress={() => run('save')} />
      </View>
      {(saved.has_key || saved.has_video_key) && <View>
        {confirm && <Text style={s.note}>Remove both saved keys and switch to demo for all libraries? Environment files will stay unchanged.</Text>}
        <Button title={confirm ? 'Remove keys & use demo' : 'Remove saved keys'} kind="danger" busy={busy === 'clear'}
          disabled={!!busy} onPress={() => confirm ? run('clear') : setConfirm(true)} />
        {confirm && <Button title="Cancel" kind="secondary" disabled={!!busy} onPress={() => setConfirm(false)} />}
      </View>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = (c: Palette) => ({
  page: { width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const, padding: 16, paddingBottom: 48, gap: 15 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginTop: 10, marginBottom: 8, minHeight: 36 },
  choice: { flex: 1, minHeight: 48, flexDirection: 'row' as const, justifyContent: 'center' as const, gap: 7,
    alignItems: 'center' as const, borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 6 },
  input: { ...font.body, paddingHorizontal: 12, height: 46, color: c.text, backgroundColor: c.bg,
    borderWidth: 1, borderColor: c.line, borderRadius: 10 },
  label: { ...font.callout, flexShrink: 1, color: c.text, fontWeight: '600' as const },
  body: { ...font.body, color: c.text },
  note: { ...font.sub, color: c.sub },
  scope: { ...font.sub, marginTop: 8, color: c.accentDeep },
});
