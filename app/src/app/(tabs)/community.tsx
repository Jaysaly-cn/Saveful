// Community (members only): collections other members shared. Non-members see the membership offer.
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View }
  from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Mosaic } from '../../components/Mosaic';
import { Paywall } from '../../components/Paywall';
import { Button, EmptyState, LargeTitle, PlatformTag, PressableScale, tap } from '../../components/ui';
import { api, Collection, Me, meChanged, onMeChanged, ShareSummary } from '../../lib/api';
import { font, Palette, shadow, useStyles, useTheme } from '../../lib/theme';

type Tab = 'popular' | 'new' | 'mine';

function ShareCard({ sh, onLike }: { sh: ShareSummary; onLike: () => void }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  return (
    <PressableScale onPress={() => router.push(`/community/${sh.id}`)} style={s.card} scaleTo={0.98}>
      <Mosaic covers={sh.covers} height={170} />
      <View style={s.cardBody}>
        <View style={s.ownerRow}>
          <View style={s.avatar}><Text style={s.avatarText}>{sh.owner.name.slice(0, 1).toUpperCase()}</Text></View>
          <Text style={s.owner} numberOfLines={1}>{sh.is_mine ? 'You' : sh.owner.name}</Text>
          <Text style={s.count}>· {sh.item_count} video{sh.item_count === 1 ? '' : 's'}</Text>
        </View>
        <Text style={s.title} numberOfLines={1}>{sh.title}</Text>
        {!!sh.note && <Text style={s.note} numberOfLines={2}>{sh.note}</Text>}
        <View style={s.footer}>
          <View style={s.tags}>{sh.platforms.slice(0, 3).map((p) => <PlatformTag key={p} platform={p} small />)}</View>
          <Pressable hitSlop={8} onPress={() => { tap(); onLike(); }} style={s.stat}>
            <Ionicons name={sh.liked ? 'heart' : 'heart-outline'} size={17} color={sh.liked ? c.bad : c.sub} />
            <Text style={s.statText}>{sh.likes}</Text>
          </Pressable>
          <View style={s.stat}><Ionicons name="chatbubble-outline" size={15} color={c.sub} /><Text style={s.statText}>{sh.comments}</Text></View>
          <View style={s.stat}><Ionicons name="download-outline" size={16} color={c.sub} /><Text style={s.statText}>{sh.saves}</Text></View>
        </View>
      </View>
    </PressableScale>
  );
}

function ShareSheet({ visible, onClose, onShared, mine }:
  { visible: boolean; onClose: () => void; onShared: (id: number) => void; mine: ShareSummary[] }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [cols, setCols] = useState<Collection[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    api.collections().then((x) => setCols(x.filter((y) => y.count > 0))).catch((e) => setErr(e.message));
  }, [visible]);

  const shared = (id: number) => mine.find((m) => m.collection_id === id);
  const go = async () => {
    if (pick == null) return;
    setBusy(true); setErr(null);
    try { const d = await api.publish(pick, note); onShared(d.id); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={onClose} />
      <View style={s.sheet}>
        <View style={s.handle} />
        <Text style={s.sheetTitle}>Share a collection</Text>
        <Text style={s.sheetSub}>Only the videos in this collection and your public message are shared. Saved entries, personal notes and requests stay private.</Text>
        <ScrollView style={{ maxHeight: 260, marginTop: 12 }}>
          {cols.length === 0 && <Text style={s.sheetSub}>Save a few videos first: only collections with videos can be shared.</Text>}
          {cols.map((col) => {
            const on = pick === col.id;
            const was = shared(col.id);
            return (
              <Pressable key={col.id} onPress={() => { tap(); setPick(col.id); setNote(was?.note || ''); }}
                style={[s.colRow, on && { backgroundColor: c.accentSoft }]}>
                <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? c.accent : c.faint} />
                <Text style={s.colName}>{col.name}</Text>
                {was && <Text style={s.sharedBadge}>Shared</Text>}
                <Text style={s.colCount}>{col.count} {col.count === 1 ? 'video' : 'videos'}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <TextInput style={s.noteInput} value={note} onChangeText={setNote} placeholder="Public message (optional)"
          placeholderTextColor={c.faint} maxLength={300} multiline />
        {err && <Text style={{ color: c.bad, marginTop: 8 }}>{err}</Text>}
        <Button title={pick != null && shared(pick) ? 'Update shared collection' : 'Share to community'} icon="share-social"
          disabled={pick == null} busy={busy} onPress={go} />
        <Button title="Cancel" kind="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}

export default function Community() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('popular');
  const [items, setItems] = useState<ShareSummary[] | null>(null);
  const [mine, setMine] = useState<ShareSummary[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const m = await api.me();
      setMe(m);
      if (!m.is_member) return;
      const [list, my] = await Promise.all([api.feed(tab === 'mine' ? 'new' : tab, tab === 'mine'), api.feed('new', true)]);
      setItems(list); setMine(my); setErr(null);
    } catch (e: any) { setErr(e.message); }
  }, [tab]);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => onMeChanged(load), [load]);

  const like = async (sh: ShareSummary) => {
    const upd = await api.like(sh.id, !sh.liked);
    setItems((cur) => cur?.map((x) => (x.id === sh.id ? upd : x)) ?? null);
  };

  if (!me) {
    return <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>{err
      ? <EmptyState icon="cloud-offline" title="Can't reach the server" text={err} />
      : <ActivityIndicator style={{ marginTop: 80 }} />}</SafeAreaView>;
  }

  if (!me.is_member) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
        <View style={s.wrap}>
          <LargeTitle title="Community" />
          <Paywall onJoined={(m) => { setMe(m); meChanged(); }} />
        </View>
      </SafeAreaView>
    );
  }

  const header = (
    <View>
      <LargeTitle title="Community" subtitle={`Signed in as ${me.display_name}`}
        right={
          <PressableScale onPress={() => { tap(); setSharing(true); }} style={s.addBtn}>
            <Ionicons name="share-social" size={19} color={c.onAccent} />
          </PressableScale>
        } />
      <View style={s.segment}>
        {(['popular', 'new', 'mine'] as Tab[]).map((t) => (
          <Pressable key={t} onPress={() => { tap(); setItems(null); setTab(t); }} style={[s.segItem, tab === t && s.segOn]}>
            <Text style={[s.segText, tab === t && { color: c.text }]}>{t === 'popular' ? 'Popular' : t === 'new' ? 'New' : 'My shares'}</Text>
          </Pressable>
        ))}
      </View>
      {err && <Text style={{ color: c.bad, marginHorizontal: 16, marginBottom: 8 }}>{err}</Text>}
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['top']}>
      <View style={s.wrap}>
        <FlatList
          data={items ?? []}
          keyExtractor={(x) => String(x.id)}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: 32 }}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={c.sub}
            onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          renderItem={({ item }) => <ShareCard sh={item} onLike={() => like(item)} />}
          ListEmptyComponent={items === null ? <ActivityIndicator style={{ marginTop: 40 }} /> : (
            <EmptyState icon={tab === 'mine' ? 'share-social' : 'people'}
              title={tab === 'mine' ? "You haven't shared anything yet" : 'Nothing shared yet'}
              text="Share one of your collections and it shows up here for every member."
              action={<Button title="Share a collection" icon="share-social" onPress={() => setSharing(true)} />} />
          )}
        />
      </View>
      {sharing && <ShareSheet visible mine={mine} onClose={() => setSharing(false)}
        onShared={(id) => { setSharing(false); load(); router.push(`/community/${id}`); }} />}
    </SafeAreaView>
  );
}

const styles = (c: Palette) => ({
  wrap: { flex: 1, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  addBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: c.accent, alignItems: 'center' as const,
            justifyContent: 'center' as const, marginBottom: 4 },
  segment: { flexDirection: 'row' as const, marginHorizontal: 16, marginTop: 10, marginBottom: 12, backgroundColor: c.fill,
             borderRadius: 10, padding: 2 },
  segItem: { flex: 1, alignItems: 'center' as const, paddingVertical: 7, borderRadius: 8 },
  segOn: { backgroundColor: c.raised, boxShadow: '0 1px 3px rgba(0,0,0,0.12)' as any },
  segText: { ...font.sub, fontWeight: '600' as const, color: c.sub },
  card: { marginHorizontal: 16, marginBottom: 14, backgroundColor: c.card, borderRadius: 22, overflow: 'hidden' as const, ...shadow(c) },
  cardBody: { padding: 14 },
  ownerRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6 },
  avatar: { width: 22, height: 22, borderRadius: 11, backgroundColor: c.accentSoft, alignItems: 'center' as const,
            justifyContent: 'center' as const },
  avatarText: { color: c.accent, fontSize: 11, fontWeight: '800' as const },
  owner: { ...font.sub, fontWeight: '600' as const, color: c.text, flexShrink: 1 },
  count: { ...font.sub, color: c.sub },
  title: { ...font.headline, fontSize: 19, color: c.text, marginTop: 8 },
  note: { ...font.callout, color: c.sub, marginTop: 4 },
  footer: { flexDirection: 'row' as const, alignItems: 'center' as const, marginTop: 12, gap: 14 },
  tags: { flexDirection: 'row' as const, gap: 5, flex: 1, overflow: 'hidden' as const },
  stat: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4 },
  statText: { ...font.sub, color: c.sub, fontVariant: ['tabular-nums' as const] },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10,
           paddingBottom: 34, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  handle: { width: 36, height: 5, borderRadius: 3, backgroundColor: c.line, alignSelf: 'center' as const, marginBottom: 16 },
  sheetTitle: { ...font.headline, fontSize: 20, color: c.text },
  sheetSub: { ...font.sub, color: c.sub, marginTop: 6 },
  colRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 11, paddingHorizontal: 10,
            borderRadius: 12 },
  colName: { ...font.body, color: c.text, flex: 1 },
  colCount: { ...font.sub, color: c.sub, minWidth: 20, textAlign: 'right' as const },
  sharedBadge: { fontSize: 11, fontWeight: '700' as const, color: c.good, backgroundColor: c.fill, paddingHorizontal: 7,
                 paddingVertical: 2, borderRadius: 999, overflow: 'hidden' as const },
  noteInput: { ...font.callout, color: c.text, backgroundColor: c.fill, borderRadius: 12, padding: 12, minHeight: 56,
               marginTop: 10, outlineStyle: 'none' as any },
});
