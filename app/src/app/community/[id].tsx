// A collection someone shared: who shared it, its videos (tap to expand, save one or all), comments.
import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, LayoutAnimation, Linking, Platform, Pressable, ScrollView, Text, TextInput,
  View } from 'react-native';

import { Mosaic } from '../../components/Mosaic';
import { Button, Panel, Pill, PlatformTag, PressableScale, tap } from '../../components/ui';
import { api, mediaUrl, ShareDetail, SharedItem, TYPE_LABEL } from '../../lib/api';
import { fmtDuration, platformStyle } from '../../lib/platform';
import { font, Palette, useStyles, useTheme } from '../../lib/theme';

function ago(iso: string): string {
  const s = Math.max(1, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function VideoRow({ it, open, onToggle, onSave, saving }:
  { it: SharedItem; open: boolean; onToggle: () => void; onSave: () => void; saving: boolean }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const dur = fmtDuration(it.duration);
  return (
    <View style={[s.video, open && s.videoOpen]}>
      <Pressable onPress={() => { tap(); onToggle(); }} style={s.videoHead}>
        {it.cover_url ? <Image source={{ uri: mediaUrl(it.cover_url) }} style={s.cover} /> : <View style={s.cover} />}
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={s.videoTitle} numberOfLines={2}>{it.title}</Text>
          <View style={s.metaRow}>
            <PlatformTag platform={it.platform} small />
            <Text style={s.meta} numberOfLines={1}>{[TYPE_LABEL[it.type], dur].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
        {it.in_my_library
          ? <Ionicons name="checkmark-circle" size={20} color={c.good} />
          : <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={c.faint} />}
      </Pressable>
      {open && (
        <View style={s.videoBody}>
          {!!it.summary && <Text style={s.body}>{it.summary}</Text>}
          {it.frames.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 12 }}>
              {it.frames.map((f) => (
                <View key={f.url}>
                  {/* same height for all, width from the frame's own shape: nothing is cropped */}
                  <Image source={{ uri: mediaUrl(f.url) }} resizeMode="contain"
                    style={[s.frame, { width: 150 * (f.width && f.height ? f.width / f.height : 0.8) }]} />
                  <Text style={s.frameT}>{f.t}</Text>
                </View>
              ))}
            </ScrollView>
          )}
          {it.key_points.slice(0, 5).map((p, i) => (
            <View key={i} style={s.point}>
              <Text style={s.ts}>{p.t || '•'}</Text>
              <Text style={[s.callout, { flex: 1 }]}>{p.text}</Text>
            </View>
          ))}
          {it.key_points.length > 5 && <Text style={s.more}>+{it.key_points.length - 5} more after you save it</Text>}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              {it.in_my_library
                ? <Button title="In your library" icon="checkmark" kind="secondary" disabled onPress={() => {}} />
                : <Button title="Save" icon="download-outline" busy={saving} onPress={onSave} />}
            </View>
            {it.open_url && (
              <View style={{ flex: 1 }}>
                <Button title={platformStyle(it.platform).label} icon="open-outline" kind="secondary"
                  onPress={() => Linking.openURL(it.open_url!)} />
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

export default function SharedCollection() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const sid = Number(id);
  const [d, setD] = useState<ShareDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | 'all' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [posting, setPosting] = useState(false);

  const load = useCallback(async () => {
    try { setD(await api.share(sid)); setErr(null); }
    catch (e: any) { setErr(e.message === 'members_only' ? 'The community is for members.' : e.message); }
  }, [sid]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (err) return <Text style={{ padding: 20, color: c.bad }}>{err}</Text>;
  if (!d) return <ActivityIndicator style={{ marginTop: 60 }} />;

  const notInLib = d.items.filter((x) => !x.in_my_library).length;
  const save = async (ids?: number[]) => {
    setSaving(ids ? ids[0] : 'all');
    try {
      const r = await api.saveShared(sid, ids);
      setNote(r.added === 0 ? 'Already in your library.'
        : r.collection ? `Added ${r.added} video${r.added === 1 ? '' : 's'} to "${r.collection}".`
        : 'Saved. It will be filed in your library in a moment.');
      await load();
    } catch (e: any) { setNote(e.message); }
    finally { setSaving(null); }
  };
  const like = async () => { tap(); const u = await api.like(sid, !d.liked); setD({ ...d, ...u }); };
  const post = async () => {
    if (!comment.trim()) return;
    setPosting(true);
    try { setD(await api.comment(sid, comment)); setComment(''); }
    catch (e: any) { setNote(e.message); }
    finally { setPosting(false); }
  };
  const unshare = () => {
    const go = async () => { await api.unpublish(sid); router.back(); };
    if (Platform.OS === 'web') { if (window.confirm('Stop sharing this collection? Likes and comments are removed.')) go(); }
    else Alert.alert('Stop sharing?', 'Likes and comments on it are removed. Your collection stays in your library.',
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Stop sharing', style: 'destructive', onPress: go }]);
  };

  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <View style={s.hero}><Mosaic covers={d.covers} height={200} /></View>

        <View style={s.ownerRow}>
          <View style={s.avatar}><Text style={s.avatarText}>{d.owner.name.slice(0, 1).toUpperCase()}</Text></View>
          <Text style={s.owner}>{d.is_mine ? 'Shared by you' : d.owner.name}</Text>
          <Text style={s.meta}>· {ago(d.updated_at)}</Text>
        </View>
        <Text style={s.title}>{d.title}</Text>
        {!!d.note && <Text style={s.note}>{d.note}</Text>}

        <View style={s.statsRow}>
          <Pill text={`${d.likes}`} icon={d.liked ? 'heart' : 'heart-outline'} tone={d.liked ? 'bad' : 'neutral'} onPress={like} />
          <Pill text={`${d.comments}`} icon="chatbubble-outline" />
          <Pill text={`${d.saves} saved`} icon="download-outline" />
          <Pill text={`${d.item_count} video${d.item_count === 1 ? "" : "s"}`} icon="film-outline" />
        </View>

        {d.is_mine
          ? <Button title="Stop sharing" icon="eye-off-outline" kind="danger" onPress={unshare} />
          : <Button title={notInLib === 0 ? 'All in your library' : `Save all ${notInLib} to my library`}
              icon={notInLib === 0 ? 'checkmark' : 'download'} disabled={notInLib === 0} busy={saving === 'all'}
              onPress={() => save()} />}
        {note && <Text style={s.notice}>{note}</Text>}

        <Panel title="Videos" icon="film">
          {d.items.map((it) => (
            <VideoRow key={it.item_id} it={it} open={openId === it.item_id} saving={saving === it.item_id}
              onToggle={() => { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setOpenId((cur) => (cur === it.item_id ? null : it.item_id)); }}
              onSave={() => save([it.item_id])} />
          ))}
        </Panel>

        <Panel title={`Comments${d.comments ? ` · ${d.comments}` : ''}`} icon="chatbubbles">
          {d.comment_list.length === 0 && <Text style={s.meta}>No comments yet. Start the conversation.</Text>}
          {d.comment_list.map((cm) => (
            <View key={cm.id} style={s.comment}>
              <View style={s.avatar}><Text style={s.avatarText}>{cm.author.slice(0, 1).toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={s.cAuthor}>{cm.is_mine ? 'You' : cm.author} <Text style={s.meta}>· {ago(cm.created_at)}</Text></Text>
                <Text style={s.callout}>{cm.text}</Text>
              </View>
              {cm.can_delete && (
                <Pressable hitSlop={8} onPress={async () => setD(await api.deleteComment(sid, cm.id))}>
                  <Ionicons name="trash-outline" size={16} color={c.faint} />
                </Pressable>
              )}
            </View>
          ))}
          <View style={s.inputRow}>
            <TextInput style={s.input} value={comment} onChangeText={setComment} placeholder="Add a comment…"
              placeholderTextColor={c.faint} maxLength={500} onSubmitEditing={post} returnKeyType="send" />
            <PressableScale onPress={post} disabled={!comment.trim() || posting}
              style={[s.send, (!comment.trim() || posting) && { opacity: 0.35 }]}>
              <Ionicons name="arrow-up" size={18} color={c.onAccent} />
            </PressableScale>
          </View>
        </Panel>
      </ScrollView>
    </>
  );
}

const styles = (c: Palette) => ({
  page: { padding: 16, paddingTop: 4, paddingBottom: 48, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  hero: { borderRadius: 22, overflow: 'hidden' as const },
  ownerRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginTop: 16 },
  avatar: { width: 26, height: 26, borderRadius: 13, backgroundColor: c.accentSoft, alignItems: 'center' as const,
            justifyContent: 'center' as const },
  avatarText: { color: c.accent, fontSize: 12, fontWeight: '800' as const },
  owner: { ...font.callout, fontWeight: '600' as const, color: c.text },
  meta: { ...font.sub, color: c.sub, flexShrink: 1 },
  title: { ...font.title, color: c.text, marginTop: 8 },
  note: { ...font.body, color: c.sub, marginTop: 6 },
  statsRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 14, marginBottom: 4 },
  notice: { ...font.sub, color: c.accent, textAlign: 'center' as const, marginTop: 10 },
  body: { ...font.body, color: c.text },
  callout: { ...font.callout, color: c.text },
  video: { borderRadius: 16, marginBottom: 8, backgroundColor: c.bg },
  videoOpen: { borderWidth: 1, borderColor: c.accentSoft },
  videoHead: { flexDirection: 'row' as const, alignItems: 'center' as const, padding: 10 },
  cover: { width: 50, height: 64, borderRadius: 10, backgroundColor: c.fill },
  videoTitle: { ...font.callout, fontWeight: '600' as const, color: c.text },
  metaRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginTop: 6 },
  videoBody: { paddingHorizontal: 12, paddingBottom: 12 },
  frame: { width: 120, height: 150, borderRadius: 12, backgroundColor: c.fill },
  frameT: { ...font.caption, color: c.sub, marginTop: 4 },
  point: { flexDirection: 'row' as const, gap: 10, marginTop: 10 },
  ts: { color: c.accent, fontWeight: '700' as const, fontSize: 13, minWidth: 40, fontVariant: ['tabular-nums' as const], lineHeight: 21 },
  more: { ...font.sub, color: c.sub, marginTop: 8 },
  comment: { flexDirection: 'row' as const, gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line },
  cAuthor: { ...font.sub, fontWeight: '600' as const, color: c.text, marginBottom: 2 },
  inputRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginTop: 12 },
  input: { flex: 1, ...font.callout, color: c.text, backgroundColor: c.fill, borderRadius: 20, paddingHorizontal: 14,
           height: 40, outlineStyle: 'none' as any },
  send: { width: 36, height: 36, borderRadius: 18, backgroundColor: c.accent, alignItems: 'center' as const,
          justifyContent: 'center' as const },
});
