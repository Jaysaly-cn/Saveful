// Import many saved videos at once, without analyzing them yet: paste a list of links, or bring in
// an account's public favorites (bilibili). Each becomes a light card (link, title, site). They then
// wait in Library > Not analyzed, where you pick some (or all) and analyze them in one go.
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { Button, PlatformTag, PressableScale, tap } from '../components/ui';
import { api, ApiError, FavoritePreview, ImportJob } from '../lib/api';
import { extractUrl, platformOfUrl } from '../lib/platform';
import { importOutcome } from '../lib/saveStatus';
import { recordTrial } from '../lib/trial';
import { font, Palette, shadow, useStyles, useTheme } from '../lib/theme';

type Mode = 'links' | 'favorites';
const SITES = [
  { id: 'bilibili', ok: true },
  { id: 'tiktok', ok: false }, { id: 'instagram', ok: false }, { id: 'youtube', ok: false },
];

const day = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** An interrupted status check is not a failed import. Recheck the same job. */
function useJob(onEnd: () => void) {
  const [job, setJob] = useState<ImportJob | null>(null);
  const [paused, setPaused] = useState(false);
  const reported = useRef<string | null>(null);
  const running = job?.state === 'running' || job?.state === 'saving';
  useEffect(() => {
    if (!job || paused) return;
    if (!running) {
      if (reported.current === job.id) return;
      reported.current = job.id;
      const outcome = importOutcome(job);
      if (outcome) void recordTrial(outcome);
      onEnd();
      return;
    }
    let active = true;
    const t = setTimeout(async () => {
      try {
        const next = await api.importJob(job.id);
        if (active) setJob(next);
      } catch { if (active) setPaused(true); }
    }, 1500);
    return () => { active = false; clearTimeout(t); };
  }, [job, onEnd, paused, running]);
  const line = paused ? (
    <View accessibilityRole="alert">
      <JobWarning />
      <Button title="Check progress again" kind="secondary" icon="refresh" onPress={() => setPaused(false)} />
    </View>
  ) : job && <JobLine job={job} />;
  return { running: running && !paused, line, start: (next: ImportJob | null) => {
    setPaused(false); setJob(next);
  } };
}

function JobWarning() {
  const { c } = useTheme();
  return <Text style={{ ...font.sub, marginTop: 12, color: c.warn }}>
    Couldn’t check progress. Your import may still be running. Check Library › Not analyzed before importing again.
  </Text>;
}

function JobLine({ job }: { job: ImportJob }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const running = job.state === 'running' || job.state === 'saving';
  if (job.state === 'failed') {
    return <View accessibilityRole="alert" style={[s.note, { backgroundColor: c.badSoft }]}>
      <Text style={{ color: c.bad, flex: 1 }}>Import interrupted. Check Library › Not analyzed, then try again.</Text>
    </View>;
  }
  const parts = [job.added ? `Saved ${job.added} · Not analyzed` : 'No new links'];
  if (job.skipped) parts.push(`${job.skipped} already in your library`);
  if (job.unsupported) parts.push(`${job.unsupported} not from a supported site`);
  let doing = '';
  if (running && job.kind === 'favorites') doing = job.state === 'saving' ? 'Saving…' : `Reading your favorites… ${job.found} found`;
  if (running && job.kind === 'links') doing = `Getting titles… ${job.done}/${job.total}`;
  return (
    <>
      <View accessibilityLiveRegion="polite" style={[s.note, { backgroundColor: c.accentSoft }]}>
        {running ? <ActivityIndicator size="small" color={c.accent} /> : <Ionicons name={job.added ? 'checkmark-circle' : 'information-circle'} size={18} color={c.accent} />}
        <Text style={[s.noteText, { color: c.accent }]}>{running ? doing : parts.join(' · ')}</Text>
      </View>
      {!running && job.added > 0 && (
        <Button title="Choose which to analyze" icon="arrow-forward"
          onPress={() => router.navigate({ pathname: '/', params: { view: 'imported', nonce: String(Date.now()) } })} />
      )}
    </>
  );
}

function PasteLinks({ onImported }: { onImported: () => void }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { running, start, line } = useJob(onImported);
  const count = useMemo(() => text.split(/\s+/).filter((w) => extractUrl(w) && platformOfUrl(w) !== 'web').length, [text]);

  const go = async () => {
    setBusy(true); setErr(null); start(null);
    try {
      const j = await api.importLinks(text);
      start(j);
      if (j.state !== 'failed' && !j.unsupported) setText('');
    } catch (error) {
      void recordTrial('import_failed');
      setErr(error instanceof ApiError && error.status === 400 ? error.message
        : 'Couldn’t confirm the import. Check Library › Not analyzed or retry these links.');
    }
    finally { setBusy(false); }
  };

  return (
    <View style={s.card}>
      <Text style={s.help}>Add one link per line. Choose which videos to analyze later in Library › Not analyzed.</Text>
      <TextInput style={[s.input, { minHeight: 120, textAlignVertical: 'top' }]} value={text} editable={!busy}
        onChangeText={value => { setText(value); setErr(null); }}
        multiline autoCapitalize="none" autoCorrect={false} placeholderTextColor={c.faint}
        placeholder={'https://www.tiktok.com/@…/video/…\nhttps://www.youtube.com/watch?v=…\nhttps://www.bilibili.com/video/BV…'} />
      {!!text.trim() && !count && <Text style={{ ...s.meta, marginTop: 8, color: c.warn }}>
        Include a TikTok, Instagram, YouTube or bilibili link. For a video file, use Save.
      </Text>}
      <Button title={err ? 'Retry import' : count ? `Import ${count} link${count === 1 ? '' : 's'}` : 'Import links'} icon="download-outline"
        onPress={go} disabled={!count || running} busy={busy} />
      {err && <View accessibilityRole="alert" style={[s.note, { backgroundColor: c.badSoft }]}><Text style={{ color: c.bad, flex: 1 }}>{err}</Text></View>}
      {line}
    </View>
  );
}

function Favorites({ onImported }: { onImported: () => void }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [site, setSite] = useState('bilibili');
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; hidden: boolean } | null>(null);
  const [preview, setPreview] = useState<FavoritePreview | null>(null);
  const { running, start, line } = useJob(onImported);
  const supported = SITES.find((x) => x.id === site)?.ok;

  const find = async () => {
    if (busy || running || !account.trim()) return;
    setBusy(true); setErr(null); setPreview(null); start(null);
    try { setPreview(await api.previewFavorites(site, account)); }
    catch (e: any) { setErr({ text: e.message, hidden: e instanceof ApiError && !!e.data.hidden }); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true); setErr(null);
    try { start(await api.importFavorites(preview.platform, preview.account.mid)); setPreview(null); }
    catch {
      void recordTrial('import_failed');
      setErr({ text: 'Couldn’t confirm this import. Check Library › Not analyzed before trying again.', hidden: false });
    }
    finally { setBusy(false); }
  };

  return (
    <View style={s.card}>
      <Text style={s.help}>Enter your account. No password needed: we read your public favorites, the way your profile page shows them.</Text>
      <View style={s.sites}>
        {SITES.map((x) => (
          <Pressable key={x.id} onPress={() => { tap(); setSite(x.id); setErr(null); setPreview(null); }}
            style={[s.site, site === x.id && s.siteOn, !x.ok && { opacity: 0.5 }]}>
            <PlatformTag platform={x.id} small />
          </Pressable>
        ))}
      </View>
      {supported ? (
        <>
          <TextInput style={s.input} value={account} onChangeText={setAccount} autoCapitalize="none" autoCorrect={false}
            placeholder="Username, UID or profile link" placeholderTextColor={c.faint} onSubmitEditing={find} />
          <Button title="Find my favorites" icon="search" onPress={find} disabled={!account.trim() || running || busy} busy={busy && !preview} />
        </>
      ) : (
        <View style={[s.note, { backgroundColor: c.fill }]}>
          <Ionicons name="information-circle" size={18} color={c.sub} />
          <Text style={[s.noteText, { color: c.sub }]}>
            This site doesn’t show your saved videos to other apps without a login. Copy the links and use Paste links instead.
          </Text>
        </View>
      )}

      {err && (
        <View style={[s.note, { backgroundColor: err.hidden ? c.warnSoft : c.badSoft, alignItems: 'flex-start' }]}>
          <Ionicons name={err.hidden ? 'lock-closed' : 'alert-circle'} size={18} color={err.hidden ? c.warn : c.bad} />
          <Text style={[s.noteText, { color: err.hidden ? c.warn : c.bad }]}>{err.text}</Text>
        </View>
      )}

      {preview && (
        <View style={s.preview}>
          <View style={s.who}>
            {preview.account.avatar
              ? <Image source={{ uri: preview.account.avatar }} style={s.avatar} />
              : <View style={[s.avatar, { alignItems: 'center', justifyContent: 'center' }]}><Ionicons name="person" size={22} color={c.faint} /></View>}
            <View style={{ flex: 1 }}>
              <Text style={s.whoName}>{preview.account.name}</Text>
              <Text style={s.meta}>
                UID {preview.account.mid} · {preview.total} videos in {preview.folders.length} public folder{preview.folders.length === 1 ? '' : 's'}
                {preview.private_folders ? ` · ${preview.private_folders} private skipped` : ''}
              </Text>
            </View>
          </View>
          <Text style={s.section}>Newest saves</Text>
          {preview.latest.length === 0 && <Text style={s.meta}>No videos in the public favorites.</Text>}
          {preview.latest.map((v) => (
            <View key={v.url} style={s.latest}>
              {v.thumbnail_url ? <Image source={{ uri: v.thumbnail_url }} style={s.latestImg} /> : <View style={s.latestImg} />}
              <View style={{ flex: 1 }}>
                <Text style={s.rowTitle} numberOfLines={2}>{v.title}</Text>
                <Text style={s.meta} numberOfLines={1}>{v.folder} · saved {day(v.fav_time)}</Text>
              </View>
            </View>
          ))}
          <Text style={s.ask}>Are these your saved videos?</Text>
          <Button title="Yes, import my favorites" icon="checkmark" onPress={confirm}
            disabled={!preview.total} busy={busy} />
          <Button title="Not me" kind="secondary" onPress={() => { setPreview(null); setAccount(''); }} />
        </View>
      )}
      {line}
    </View>
  );
}

export default function ImportScreen() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [mode, setMode] = useState<Mode>('links');
  const [waiting, setWaiting] = useState<number | null>(null);
  const loadCount = useCallback(async () => {
    try { setWaiting((await api.counts()).imported); } catch { /* the forms still work */ }
  }, []);
  useFocusEffect(useCallback(() => { loadCount(); }, [loadCount]));

  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <View style={s.tabs}>
        {(['links', 'favorites'] as Mode[]).map((m) => (
          <Pressable key={m} onPress={() => { tap(); setMode(m); }} style={[s.tab, mode === m && s.tabOn]}>
            <Ionicons name={m === 'links' ? 'list' : 'heart'} size={15} color={mode === m ? c.text : c.sub} />
            <Text style={[s.tabText, mode === m && { color: c.text }]}>{m === 'links' ? 'Paste links' : 'From favorites'}</Text>
          </Pressable>
        ))}
      </View>
      {/* Keep a running job alive when the user switches import methods. */}
      <View style={mode === 'links' ? undefined : { display: 'none' }}><PasteLinks onImported={loadCount} /></View>
      <View style={mode === 'favorites' ? undefined : { display: 'none' }}><Favorites onImported={loadCount} /></View>
      {!!waiting && (
        <PressableScale onPress={() => router.navigate({ pathname: '/', params: { view: 'imported', nonce: String(Date.now()) } })}
          style={s.waiting}>
          <Ionicons name="albums-outline" size={18} color={c.accent} />
          <Text style={[s.noteText, { color: c.accent }]}>
            {waiting} imported video{waiting === 1 ? '' : 's'} waiting in Library › Not analyzed
          </Text>
          <Ionicons name="chevron-forward" size={18} color={c.accent} />
        </PressableScale>
      )}
    </ScrollView>
  );
}

const styles = (c: Palette) => ({
  waiting: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginHorizontal: 16, marginTop: 16,
             padding: 14, borderRadius: 14, backgroundColor: c.accentSoft },
  page: { paddingBottom: 60, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  tabs: { flexDirection: 'row' as const, marginHorizontal: 16, marginTop: 8, backgroundColor: c.fill, borderRadius: 12, padding: 3 },
  tab: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 6,
         paddingVertical: 8, borderRadius: 10 },
  tabOn: { backgroundColor: c.card, ...shadow(c) },
  tabText: { ...font.callout, fontWeight: '600' as const, color: c.sub },
  card: { marginHorizontal: 16, marginTop: 14, backgroundColor: c.card, borderRadius: 20, padding: 16, ...shadow(c) },
  help: { ...font.sub, color: c.sub, marginBottom: 12 },
  input: { ...font.body, color: c.text, backgroundColor: c.fill, borderRadius: 12, padding: 12, minHeight: 48,
           outlineStyle: 'none' as any },
  sites: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginBottom: 12 },
  site: { padding: 4, borderRadius: 10, borderWidth: 2, borderColor: 'transparent' },
  siteOn: { borderColor: c.accent },
  note: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, marginTop: 12, padding: 12, borderRadius: 14 },
  noteText: { ...font.sub, flex: 1, fontWeight: '500' as const },
  preview: { marginTop: 16, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 14 },
  who: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, marginBottom: 14 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.fill },
  whoName: { ...font.headline, color: c.text },
  latest: { flexDirection: 'row' as const, gap: 10, alignItems: 'center' as const, paddingVertical: 7 },
  latestImg: { width: 72, height: 45, borderRadius: 8, backgroundColor: c.fill },
  ask: { ...font.headline, color: c.text, marginTop: 14 },
  section: { ...font.sub, fontWeight: '700' as const, color: c.sub, textTransform: 'uppercase' as const, letterSpacing: 0.6,
             marginBottom: 8 },
  listHead: { flexDirection: 'row' as const, alignItems: 'center' as const, marginHorizontal: 20, marginTop: 26, marginBottom: 10 },
  link: { color: c.accent, fontSize: 15, fontWeight: '600' as const },
  list: { marginHorizontal: 16, marginTop: 8, backgroundColor: c.card, borderRadius: 18, overflow: 'hidden' as const },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 10, paddingLeft: 12, paddingRight: 4 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  thumb: { width: 64, height: 48, borderRadius: 8, backgroundColor: c.fill },
  rowTitle: { ...font.callout, fontWeight: '600' as const, color: c.text },
  rowMeta: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 4 },
  meta: { ...font.caption, color: c.sub, flexShrink: 1 },
  open: { padding: 8 },
  bar: { position: 'absolute' as const, left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingBottom: 20, paddingTop: 2,
         backgroundColor: c.bg, borderTopWidth: 1, borderTopColor: c.line, alignItems: 'center' as const },
});
