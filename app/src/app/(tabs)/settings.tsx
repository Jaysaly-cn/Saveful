// Public preview settings. A profile selects a library while AI settings belong to the server.
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KEY_CLIPBOARD_ON } from '../../components/ClipboardPrompt';
import { MemorySettings } from '../../components/MemorySettings';
import { NearbyPreview } from '../../components/NearbyPreview';
import { TrialSettings } from '../../components/Trial';
import { IconName, LargeTitle, tap } from '../../components/ui';
import { api, getSettings, Me, meChanged, onMeChanged, saveSettings, setUserId as setUserIdSetting } from '../../lib/api';
import { Appearance, font, Palette, useStyles, useTheme } from '../../lib/theme';

const MODES: { key: Appearance; label: string; icon: IconName }[] = [
  { key: 'light', label: 'Light', icon: 'sunny' },
  { key: 'dark', label: 'Dark', icon: 'moon' },
  { key: 'system', label: 'System', icon: 'phone-portrait' },
];

function Group({ title, footer, children }: { title: string; footer?: string; children: React.ReactNode }) {
  const s = useStyles(styles);
  return (
    <View style={{ marginTop: 20 }}>
      <Text style={s.groupTitle}>{title}</Text>
      <View style={s.group}>{children}</View>
      {footer && <Text style={s.footer}>{footer}</Text>}
    </View>
  );
}

export default function Settings() {
  const s = useStyles(styles);
  const { c, appearance, setAppearance } = useTheme();
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [nick, setNick] = useState('');
  const [userId, setUserId] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [clip, setClip] = useState(true);
  const [serverRevision, changeServer] = useState(0);
  const [restoreId, setRestoreId] = useState('');
  const [restoreMsg, setRestoreMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [accountOpen, editAccount] = useState(false);
  const [experiments, showExperiments] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState('Checking server…');

  const restore = async () => {
    const name = restoreId.trim();
    if (!name || saving) return;
    setSaving(true); tap();
    try {
      const r = await api.signIn(name);
      await setUserIdSetting(r.id);
      setUserId(r.id);
      setRestoreId('');
      setMe(null); setNick('');
      setRestoreMsg({ ok: true, text: r.created
        ? `New account "${name}" · empty library`
        : 'Library selected.' });
      meChanged();
    } catch (e: any) {
      setRestoreMsg({ ok: false, text: e.message });
    } finally { setSaving(false); }
  };

  const loadMe = useCallback(() => {
    api.health().then(h => setMode(h.mock_ai ? 'Demo · sample responses' : 'My models · live requests'))
      .catch(() => setMode('Backend unavailable'));
    api.me().then((m) => { setMe(m); setNick(m.nickname); }).catch(() => setMe(null));
  }, []);
  useEffect(() => {
    getSettings().then((x) => { setUrl(x.url); setKey(x.key); setUserId(x.userId); });
    AsyncStorage.getItem(KEY_CLIPBOARD_ON).then((v) => setClip(v !== '0'));
  }, []);
  useFocusEffect(loadMe);
  useEffect(() => onMeChanged(loadMe), [loadMe]);

  const saveNick = async () => {
    if (!me || saving || nick.trim() === me.nickname) return;
    setSaving(true);
    try {
      const updated = await api.setNickname(nick.trim());
      setMe(updated); setNick(updated.nickname); meChanged();
      setRestoreMsg({ ok: true, text: 'Display name saved.' });
    } catch (e: any) { setRestoreMsg({ ok: false, text: e.message }); }
    finally { setSaving(false); }
  };
  const toggleClip = (v: boolean) => { setClip(v); AsyncStorage.setItem(KEY_CLIPBOARD_ON, v ? '1' : '0'); };
  const cancel = async () => {
    const go = async () => { setMe(await api.cancelMembership()); meChanged(); };
    if (Platform.OS === 'web') { if (window.confirm('End membership? You lose access to the community.')) go(); }
    else go();
  };

  const test = async () => {
    tap();
    if (checking) return;
    setChecking(true);
    try {
      if (!/^https?:\/\/[^\s/]+/i.test(url.trim())) {
        setStatus({ ok: false, text: 'Enter the full server address, including http:// or https://.' });
        return;
      }
      await saveSettings(url, key);
      changeServer(n => n + 1);
      setMe(null); setNick(''); setStatus(null);
      setRestoreMsg(null); meChanged();
      const h = await api.health();
      setStatus({ ok: true, text: (h.mock_ai ? 'Connected · Demo mode' : 'Connected · Live mode')
        + (h.queue ? ` · ${h.queue} in queue` : '') });
    } catch (e: any) {
      setStatus({ ok: false, text: `Could not connect. ${e.message}` });
    } finally { setChecking(false); }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <LargeTitle title="Settings" />

        <Group title="Account" footer={accountOpen ? 'No password protection. A new username names this library or starts an empty one if it already has a name. Use demo for the sample library.' : undefined}>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit account" accessibilityState={{ expanded: accountOpen }}
            style={[s.row, { gap: 12, paddingVertical: 14 }]} onPress={() => editAccount(!accountOpen)}>
            <View style={{ width: 44, height: 44, backgroundColor: c.accentSoft, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="person-outline" color={c.accent} size={23} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ ...font.headline, color: c.text }}>{me?.display_name || 'Local library'}</Text>
              <Text style={{ ...font.sub, color: c.sub }}>{me ? (me.username || 'No username yet') + ' · Edit or switch library' : 'Check your backend connection'}</Text>
            </View>
            <Ionicons name={accountOpen ? 'chevron-up' : 'chevron-down'} size={18} color={c.sub} />
          </Pressable>
          {accountOpen && <>
          <View style={[s.row, s.rowLine]}>
            <Text style={s.rowLabel}>Nickname</Text>
            <TextInput style={s.rowInput} accessibilityLabel="Nickname" value={nick} editable={!!me && !saving}
              onChangeText={v => { setNick(v); setRestoreMsg(null); }} onSubmitEditing={saveNick}
              placeholder={me?.display_name || 'Your name'} placeholderTextColor={c.faint} maxLength={30} />
            <Pressable accessibilityRole="button" accessibilityLabel="Save nickname" disabled={!me || saving || nick.trim() === me.nickname}
              onPress={saveNick} style={{ paddingLeft: 12, paddingVertical: 12 }}>
              <Text style={{ ...font.callout, color: me && nick.trim() !== me.nickname ? c.accent : c.faint }}>Save</Text>
            </Pressable>
          </View>
          <View style={[s.row, s.rowLine]}>
            <Text style={s.rowLabel}>Library</Text>
            <TextInput accessibilityLabel="Username or account ID" editable={!saving} style={s.rowInput} value={restoreId} onChangeText={v => { setRestoreId(v); setRestoreMsg(null); }} autoCapitalize="none"
              autoCorrect={false} placeholder="Username or account ID" placeholderTextColor={c.faint}
              onSubmitEditing={restore} />
          </View>
          <Pressable accessibilityRole="button" disabled={saving || !restoreId.trim()} onPress={restore} style={[s.row, s.rowLine]}>
            <Ionicons name="log-in-outline" size={18} color={c.accent} />
            <Text style={[s.rowLabel, { color: c.accent, marginLeft: 8, flex: 1 }]}>Sign in</Text>
          </Pressable>
          {restoreMsg && (
            <View style={[s.row, s.rowLine]}>
              <Ionicons name={restoreMsg.ok ? 'checkmark-circle' : 'close-circle'} size={18} color={restoreMsg.ok ? c.good : c.bad} />
              <Text style={[s.status, { color: restoreMsg.ok ? c.text : c.bad }]}>{restoreMsg.text}</Text>
            </View>
          )}
          <View style={[s.row, s.rowLine]}>
            <Text style={[s.rowLabel, { flex: 1 }]}>Account ID</Text>
            <Text style={[s.value, { fontSize: 12 }]} selectable>{userId}</Text>
          </View>
          </>}
        </Group>

        <Group title="AI models" footer="Use demo mode without a key, or connect your own service for video analysis and questions.">
          <Pressable accessibilityRole="button" accessibilityLabel="Configure AI models" onPress={() => router.push('/models')}
            style={[s.row, { gap: 12, paddingVertical: 15 }]}>
            <View style={{ width: 44, height: 44, backgroundColor: c.accentSoft, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="videocam-outline" size={23} color={c.accent} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ ...font.headline, color: c.text }}>Video, chat & API keys</Text>
              <Text style={{ ...font.sub, color: c.sub }}>{mode}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={c.sub} />
          </Pressable>
        </Group>

        <Group title="Appearance">
          <View style={s.segment}>
            {MODES.map((m) => {
              const on = appearance === m.key;
              return (
                <Pressable key={m.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { tap(); setAppearance(m.key); }} style={[s.segItem, on && s.segOn]}>
                  <Ionicons name={m.icon} size={15} color={on ? c.text : c.sub} />
                  <Text style={[s.segText, on && { color: c.text }]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </Group>

        <Group title="Privacy" footer="Photos in Ask stay out of your library. Saveful keeps selected frames and notes after processing.">
          <View style={s.row}>
            <Text style={[s.rowLabel, { flex: 1, width: undefined }]}>Detect copied links</Text>
            <Switch accessibilityLabel="Detect copied links" value={clip} onValueChange={toggleClip} trackColor={{ true: c.accent, false: c.fill }} thumbColor="#FFFFFF" {...{ activeThumbColor: "#FFFFFF" }} />
          </View>
          <Text style={{ ...font.sub, color: c.sub, paddingHorizontal: 16, paddingBottom: 12 }}>
            {Platform.OS === 'ios' ? 'iOS may ask before reading your clipboard. Turn this off to paste links manually.' :
              'When you return with a copied video link, Saveful will offer to save it.'}
          </Text>
          <View style={[s.row, s.rowLine]}>
            <Text style={[s.rowLabel, { flex: 1, minWidth: 80 }]}>Video files</Text>
            <Text style={s.value}>Deleted after processing</Text>
          </View>
        </Group>

        <Group title="Personalization">
          <MemorySettings key={'prefs' + JSON.stringify([userId, serverRevision])} />
          <NearbyPreview key={'nearby' + JSON.stringify([userId, serverRevision])} />
        </Group>

        <Group title="Connection" footer={advanced ? 'Use the address of your own Saveful backend. The optional app key is stored on this device. Enter model keys under AI models.' : undefined}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} style={s.row}
            onPress={() => setAdvanced(value => !value)}>
            <Ionicons name="server-outline" size={19} color={c.accent} />
            <Text style={[s.rowLabel, { flex: 1, marginLeft: 9 }]}>Advanced connection</Text>
            <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={17} color={c.sub} />
          </Pressable>
          {advanced && <>
          <View style={[s.row, s.rowLine]}>
            <Text style={s.rowLabel}>Address</Text>
            <TextInput style={s.rowInput} accessibilityLabel="Server address" value={url} editable={!checking} onChangeText={text => { setUrl(text); setKey(''); setStatus(null); }} autoCapitalize="none" autoCorrect={false}
              placeholder="http://localhost:8000" placeholderTextColor={c.faint} />
          </View>
          <View style={[s.row, s.rowLine]}>
            <Text style={s.rowLabel}>App key</Text>
            <TextInput style={s.rowInput} accessibilityLabel="App key" value={key} editable={!checking} onChangeText={text => { setKey(text); setStatus(null); }} autoCapitalize="none" secureTextEntry
              placeholder="Only if the server sets one" placeholderTextColor={c.faint} />
          </View>
          <Pressable accessibilityRole="button" disabled={checking} onPress={test} style={[s.row, s.rowLine]}>
            <Ionicons name="pulse" size={18} color={c.accent} />
            <Text style={[s.rowLabel, { color: c.accent, marginLeft: 8, flex: 1 }]}>
              {checking ? 'Checking…' : 'Save & test connection'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={c.faint} />
          </Pressable>
          {status && (
            <View style={[s.row, s.rowLine]}>
              <Ionicons name={status.ok ? 'checkmark-circle' : 'close-circle'} size={18} color={status.ok ? c.good : c.bad} />
              <Text style={[s.status, { color: status.ok ? c.text : c.bad }]}>{status.text}</Text>
            </View>
          )}
          </>}
        </Group>

        <Group title="About">
          <View style={s.row}>
            <Text style={[s.rowLabel, { flex: 1 }]}>Saveful</Text>
            <Text style={s.value}>Public preview</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: experiments }}
            onPress={() => showExperiments(!experiments)} style={[s.row, s.rowLine]}>
            <Text style={[s.rowLabel, { flex: 1 }]}>Demo membership & study tools</Text>
            <Ionicons name={experiments ? 'chevron-up' : 'chevron-down'} size={17} color={c.sub} />
          </Pressable>
        </Group>
        {experiments && <>
        <Group title="Demo membership" footer={me?.is_member ? 'Demo membership. No charges.' : undefined}>
          {me?.is_member ? (
            <>
              <View style={s.row}>
                <Ionicons name="sparkles" size={18} color={c.accent} />
                <Text style={[s.rowLabel, { marginLeft: 8, flex: 1 }]}>Member</Text>
                <Text style={s.value}>{me.plan === 'monthly' ? 'Monthly' : 'Yearly'}</Text>
              </View>
              <Pressable onPress={cancel} style={[s.row, s.rowLine]}>
                <Text style={[s.rowLabel, { color: c.bad, flex: 1 }]}>End membership</Text>
              </Pressable>
            </>
          ) : (
            <Pressable onPress={() => router.push('/community')} style={s.row}>
              <Ionicons name="sparkles" size={18} color={c.accent} />
              <Text style={[s.rowLabel, { color: c.accent, marginLeft: 8, flex: 1 }]}>Try demo membership</Text>
              <Ionicons name="chevron-forward" size={16} color={c.faint} />
            </Pressable>
          )}
        </Group>
        <Group title="Usability study">
          <TrialSettings key={JSON.stringify([userId, serverRevision])} />
        </Group>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = (c: Palette) => ({
  page: { paddingBottom: 40, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  groupTitle: { ...font.callout, fontWeight: '700' as const, color: c.text, marginHorizontal: 19, marginBottom: 7 },
  group: { marginHorizontal: 16, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, borderRadius: 14, overflow: 'hidden' as const },
  footer: { ...font.caption, color: c.sub, marginHorizontal: 20, marginTop: 7 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 16, minHeight: 48 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line, marginLeft: 16, paddingLeft: 0 },
  rowLabel: { ...font.body, color: c.text, width: 84 },
  rowInput: { flex: 1, ...font.body, color: c.text, height: 48, textAlign: 'right' as const, outlineStyle: 'none' as any },
  value: { ...font.callout, color: c.sub, flexShrink: 1, textAlign: 'right' as const },
  status: { ...font.callout, marginLeft: 8, flex: 1, paddingVertical: 12 },
  segment: { flexDirection: 'row' as const, margin: 8, backgroundColor: c.fill, borderRadius: 10, padding: 2 },
  segItem: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const,
             gap: 6, paddingVertical: 8, borderRadius: 8 },
  segOn: { backgroundColor: c.raised, boxShadow: '0 1px 3px rgba(0,0,0,0.12)' as any },
  segText: { ...font.sub, fontWeight: '600' as const, color: c.sub },
});
