// Settings: appearance, and where the backend runs (on a phone, the laptop's LAN IP on the same Wi-Fi).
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

  const restore = async () => {
    const name = restoreId.trim();
    if (!name) return;
    tap();
    try {
      const r = await api.signIn(name);
      await setUserIdSetting(r.id);
      setUserId(r.id);
      setRestoreId('');
      const items = await api.list();
      setRestoreMsg({ ok: true, text: r.created
        ? `New account "${name}" · empty library`
        : `Signed in · ${items.length} saved video${items.length === 1 ? '' : 's'}` });
      meChanged();
      loadMe();
    } catch (e: any) {
      setRestoreMsg({ ok: false, text: e.message });
    }
  };

  const loadMe = useCallback(() => {
    api.me().then((m) => { setMe(m); setNick(m.nickname); }).catch(() => setMe(null));
  }, []);
  useEffect(() => {
    getSettings().then((x) => { setUrl(x.url); setKey(x.key); setUserId(x.userId); });
    AsyncStorage.getItem(KEY_CLIPBOARD_ON).then((v) => setClip(v !== '0'));
  }, []);
  useFocusEffect(loadMe);
  useEffect(() => onMeChanged(loadMe), [loadMe]);

  const saveNick = async () => { if (me && nick.trim() !== me.nickname) setMe(await api.setNickname(nick)); };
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
      loadMe();
      const h = await api.health();
      setStatus({ ok: true, text: (h.mock_ai ? 'Connected · AI in demo mode (no token)' : 'Connected · AI is live')
        + (h.queue ? ` · ${h.queue} in queue` : '') });
    } catch (e: any) {
      setStatus({ ok: false, text: `Could not connect. ${e.message}` });
    } finally { setChecking(false); }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <LargeTitle title="Settings" />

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
        <Group title="Usability study">
          <TrialSettings key={JSON.stringify([userId, serverRevision])} />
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

        <Group title="Profile" footer="Shown to other members when you share or comment.">
          <View style={s.row}>
            <Text style={s.rowLabel}>Nickname</Text>
            <TextInput style={s.rowInput} value={nick} onChangeText={setNick} onBlur={saveNick} onSubmitEditing={saveNick}
              placeholder={me?.display_name || 'Your name'} placeholderTextColor={c.faint} maxLength={30} />
          </View>
        </Group>

        <Group title="Membership" footer={me?.is_member ? 'Demo membership. No charges.' : undefined}>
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
              <Text style={[s.rowLabel, { color: c.accent, marginLeft: 8, flex: 1 }]}>Become a member</Text>
              <Ionicons name="chevron-forward" size={16} color={c.faint} />
            </Pressable>
          )}
        </Group>

        <Group title="Connection" footer={advanced ? 'Filled in from the computer running the app, and follows it when it joins another Wi-Fi. Change it only for a different server, e.g. a tunnel URL. Changing servers switches your library.' : undefined}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: advanced }} style={s.row}
            onPress={() => setAdvanced(value => !value)}>
            <Ionicons name="server-outline" size={19} color={c.accent} />
            <Text style={[s.rowLabel, { flex: 1, marginLeft: 9 }]}>Advanced connection</Text>
            <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={17} color={c.sub} />
          </Pressable>
          {advanced && <>
          <View style={[s.row, s.rowLine]}>
            <Text style={s.rowLabel}>Address</Text>
            <TextInput style={s.rowInput} accessibilityLabel="Server address" value={url} editable={!checking} onChangeText={text => { setUrl(text); setStatus(null); }} autoCapitalize="none" autoCorrect={false}
              placeholder="http://192.0.2.1:8000" placeholderTextColor={c.faint} />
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
            <Text style={[s.rowLabel, { flex: 1 }]}>Version</Text>
            <Text style={s.value}>1.0.0 (demo)</Text>
          </View>
        </Group>

        <Group title="Account" footer="No password: this is a demo. Sign in with the same username on your phone and computer to see one library. If you lose your videos after reinstalling, sign in again.">
          <View style={s.row}>
            <Text style={[s.rowLabel, { flex: 1 }]}>Username</Text>
            <Text style={s.value}>{me?.username || 'Not set'}</Text>
          </View>
          <View style={[s.row, s.rowLine]}>
            <Text style={s.rowLabel}>Sign in</Text>
            <TextInput style={s.rowInput} value={restoreId} onChangeText={setRestoreId} autoCapitalize="none"
              autoCorrect={false} placeholder="Username or account ID" placeholderTextColor={c.faint}
              onSubmitEditing={restore} />
          </View>
          <Pressable onPress={restore} style={[s.row, s.rowLine]}>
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
        </Group>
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
