// One saved video: its highlights, a quick recap with questions to ask, notes, timeline and collections.
import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, ScrollView, Text, TextInput, View }
  from 'react-native';

import { VideoFrames } from '../../components/VideoFrames';
import { VideoTools } from '../../components/VideoTools';
import { sourceChanged } from '../../lib/videoMoments';
import { askAbout, EntryList } from '../../components/EntryList';
import { TrialConfirmation } from '../../components/Trial';
import { recordTrial } from '../../lib/trial';
import { saveStatus } from '../../lib/saveStatus';
import { Button, IconName, Panel, Pill, PlatformTag, PressableScale, Skeleton, tap } from '../../components/ui';
import { api, Card, Collection, isProcessing, Recap, TYPE_ICON, TYPE_LABEL } from '../../lib/api';
import { collectionKey, mixedCollections, videoFolderNames } from '../../lib/mixedCollections';
import { useSavedEntries } from '../../lib/savedStorage';
import { chooseVideo } from '../../lib/upload';
import { fmtDuration, platformStyle, SEEKABLE } from '../../lib/platform';
import { font, Palette, useStyles, useTheme } from '../../lib/theme';

const steps = [
  { status: 'queued', title: 'Waiting to start' },
  { status: 'fetching', title: 'Getting the video' },
  { status: 'analyzing', title: 'Finding highlights' },
];

function Progress({ status }: { status: Card['status'] }) {
  const { c } = useTheme();
  const index = steps.findIndex(step => step.status === status);
  return (
    <View accessibilityLiveRegion="polite" style={{ marginTop: 16, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ActivityIndicator size="small" color={c.accent} />
        <Text style={{ ...font.headline, color: c.text, flex: 1 }}>{steps[index]?.title}</Text>
        <Text style={{ ...font.sub, color: c.sub }}>{index + 1} of {steps.length}</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 5 }}>
        {steps.map((step, i) => <View key={step.status} style={{ height: 4, flex: 1, borderRadius: 2,
          backgroundColor: i <= index ? c.accent : c.line }} />)}
      </View>
      <Text style={{ ...font.sub, color: c.sub }}>You can leave this screen and check progress in Library.</Text>
    </View>
  );
}

const ENTITY_ICON: Record<string, IconName> = {
  place: 'location', product: 'bag-handle', dish: 'restaurant', exercise: 'barbell', book: 'book',
  film: 'film', person: 'person', other: 'pricetag',
};

const label = (k: string) => k.replace(/_/g, ' ').replace(/^\w/, (m) => m.toUpperCase());
const asText = (v: unknown) => (typeof v === 'object' && v !== null
  ? Object.values(v as object).filter((x) => x !== '' && x != null).join(' · ') : String(v));

function Details({ fields }: { fields: [string, unknown][] }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const scalars = fields.filter(([, v]) => !Array.isArray(v));
  const lists = fields.filter(([, v]) => Array.isArray(v)) as [string, unknown[]][];
  return (
    <>
      {scalars.map(([k, v]) => (
        <View key={k} style={s.kv}>
          <Text style={s.kvKey}>{label(k)}</Text>
          <Text style={s.kvVal}>{asText(v)}</Text>
        </View>
      ))}
      {lists.map(([k, v]) => {
        const numbered = /step|move|instruction/i.test(k);
        return (
          <View key={k} style={{ marginTop: scalars.length ? 14 : 0 }}>
            <Text style={s.listHead}>{label(k)} <Text style={{ color: c.faint }}>{v.length}</Text></Text>
            {v.map((x, i) => (
              <View key={i} style={s.li}>
                {numbered
                  ? <View style={s.num}><Text style={s.numText}>{i + 1}</Text></View>
                  : <View style={s.dot} />}
                <Text style={[s.body, { flex: 1 }]}>{asText(x)}</Text>
              </View>
            ))}
          </View>
        );
      })}
    </>
  );
}

function SaveReason({ card }: { card: Card }) {
  const s = useStyles(styles);
  const { c } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const long = [card.instruction, card.custom_answer].some(text =>
    text && (text.length > 180 || text.split('\n').length > 4));
  const lines = long && !expanded ? 4 : undefined;
  return (
    <Panel title="Why I saved this" icon="bookmark-outline" style={{ backgroundColor: c.accentSoft }}>
      <Text selectable numberOfLines={lines} style={s.quote}>“{card.instruction}”</Text>
      {card.custom_answer ? (
        <Text selectable numberOfLines={lines} style={s.body}>{card.custom_answer}</Text>
      ) : !isProcessing(card.status) && card.status !== 'failed' && (
        <Text style={s.meta}>No answer found in the available material.</Text>
      )}
      {long && (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)} style={{ paddingVertical: 8 }}>
          <Text style={s.link}>{expanded ? 'Show less' : 'Read more'}</Text>
        </Pressable>
      )}
    </Panel>
  );
}

export default function ItemScreen() {
  const s = useStyles(styles);
  const { c } = useTheme();
  const { id, entryId, moment, version, receipt, proof, guide, visit, created } = useLocalSearchParams<{
    id: string; created?: string; visit?: string; guide?: string; proof?: string; version?: string; receipt?: string; entryId?: string; moment?: string }>();
  const [notesOpen, showNotes] = useState(false);
  const [browsingFrames, setBrowsingFrames] = useState(false);
  const [card, setCard] = useState<Card | null>(null);
  const [allCols, setAllCols] = useState<Collection[]>([]);
  const { entries, error: savedError } = useSavedEntries();
  const [savingCols, setSavingCols] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [newCol, setNewCol] = useState('');
  const recovering = useRef(false);
  const [recovery, setRecovery] = useState<'ready' | 'busy' | 'error'>('ready');
  const [collectionError, setCollectionError] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ key: string; data: Recap }>();
  const [questionsOpen, showQuestions] = useState(false);
  const [processingId, setProcessingId] = useState<number>();
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [x, cols] = await Promise.all([api.get(Number(id)), api.collections()]);
      if (isProcessing(x.status)) setProcessingId(x.id);
      setCard(x);
      setAllCols(cols);
      setErr(null);
    } catch (e: any) { setErr(e.message); }
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => {
    if (!card || !isProcessing(card.status)) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [card, load]);

  const status = card?.status;
  const revision = card?.source_version;
  const titleOnly = card?.title_only;
  const justFinished = processingId === Number(id);
  const recapKey = JSON.stringify([id, revision, status]);
  const recap = summary?.key === recapKey ? summary.data : null;
  // the recap (a short takeaway + questions to ask) once the analysis is done
  useEffect(() => {
    if (titleOnly || (status !== 'done' && status !== 'partial')) return;
    let live = true;
    const publish = (data: Recap) => { if (live) setSummary({ key: recapKey, data }); };
    api.recap(Number(id)).then(publish).catch(() => publish({ ready: false }));
    return () => { live = false; };
  }, [id, status, recapKey, titleOnly]);


  const timed = !!moment && card?.depth !== 'caption';
  const proofIndex = proof && /^[pfe]\d+$/.test(proof) ? Number(proof.slice(1)) : -1;
  const requestedPoint = proof?.startsWith('p') ? card?.key_points[proofIndex] : undefined;
  const requestedFrame = proof?.startsWith('f') ? card?.frames[proofIndex] : undefined;
  const requestedEntity = proof?.startsWith('e') ? card?.entities[proofIndex] : undefined;
  const exact = requestedPoint || requestedFrame || requestedEntity;
  const entry = entryId ? card?.entries?.find(e => e.id === entryId) : undefined;
  const match = timed ? requestedPoint || card?.key_points.find(x => x.t === moment) : undefined;
  const candidates = timed && !requestedEntity ? card?.frames.filter(x => x.t === moment
    && (!requestedPoint || x.start_s === requestedPoint.start_s)
    && (proof || !entry || entry.t !== moment || (entry.start_s === x.start_s && (!entry.frame_url || x.url === entry.frame_url)))) : [];
  const frame = requestedFrame || (candidates?.length === 1 ? candidates[0] : undefined);
  const entity = timed ? requestedEntity || card?.entities.find(x => x.t === moment) : undefined;
  const entityText = entity && [entity.name, entity.address, entity.city].filter(Boolean).join(' · ');
  const evidence = requestedFrame ? requestedFrame.caption || 'Saved frame' :
    (requestedEntity && entityText) || match?.text || frame?.caption || entityText;
  const targetedEntry = entry && entry.t === moment && !proof ? entry : undefined;
  const targetTime = (timed && moment) || (entry?.source === 'video' ? entry.t : null);
  const focusFrame = timed ? frame : targetTime ? card?.frames.find(f => f.t === targetTime && f.start_s === entry?.start_s) : undefined;
  const timedUrl = requestedFrame ? requestedFrame.open_url : targetedEntry ? targetedEntry.open_url
    : requestedEntity ? null : match?.open_url || frame?.open_url || (entry?.t === targetTime ? entry?.open_url : null);
  const missingFrame = !!targetTime && !focusFrame;
  if (err) return (
    <View style={{ padding: 20 }}>
      <Text style={{ ...font.body, color: c.bad }}>{err}</Text>
      <Button title="Try again" icon="refresh-outline" onPress={load} />
    </View>
  );
  if (!card || card.id !== Number(id)) {
    return (
      <View style={{ padding: 20 }}>
        <Skeleton style={{ height: 18, width: 120 }} />
        <Skeleton style={{ height: 30, marginTop: 14 }} />
        <Skeleton style={{ height: 140, marginTop: 18, borderRadius: 20 }} />
      </View>
    );
  }

  if ((created && card.created_at !== created) || sourceChanged(card, version, guide) || (entryId && !entry)
    || (proof && (!timed || !exact || exact.t !== moment))) return (
    <View style={{ padding: 20, gap: 16 }}>
      <Text style={{ ...font.body, color: c.text }}>This source changed. Go back and search again.</Text>
      <Button title="Review save" onPress={() => router.replace({ pathname: '/item/[id]', params: { id } })} />
    </View>
  );
  const open = (url: string | null) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    tap();
    Linking.openURL(url).catch(() => Alert.alert('Could not open this link.'));
  };
  const busy = isProcessing(card.status);
  const exactVisit = !!(entryId || proof || guide || moment);
  const showTools = (status === 'done' || status === 'partial') && !card.title_only;
  const notes = card.key_points.filter(p => card.depth === 'caption' || !p.t || p.start_s == null);
  const hasEntries = !!card.entries?.length;
  const imported = card.status === 'imported';
  const finished = card.status === 'done' || card.status === 'partial';
  const analyzeNow = async () => {
    setStarting(true);
    try { await api.analyze([card.id]); await load(); } catch (e: any) { setErr(e.message); } finally { setStarting(false); }
  };
  const seekable = SEEKABLE.includes(card.video.platform ?? '');
  const pending = card.collections.filter((x) => !x.confirmed);
  const folders = mixedCollections(allCols, entries || []);
  const options = videoFolderNames([...folders.filter(g => !g.id).map(g => g.name),
    ...allCols.map(col => col.name), ...chosen], folders);
  const nextNames = videoFolderNames([...chosen, newCol], folders);
  const dirty = JSON.stringify(nextNames.map(collectionKey).sort()) !==
    JSON.stringify(card.collections.map(x => collectionKey(x.name)).sort());
  const hasName = (name: string) => chosen.some(n => collectionKey(n) === collectionKey(name));
  const toggle = (name: string) => {
    if (!savingCols) setChosen(hasName(name)
      ? chosen.filter(n => collectionKey(n) !== collectionKey(name)) : [...chosen, name]);
  };
  const saveCols = async (names = nextNames) => {
    if (savingCols) return;
    if (names.some(name => Array.from(name).length > 60)) {
      setCollectionError('Video collection names can contain up to 60 characters. Choose a shorter name.');
      return;
    }
    setCollectionError('');
    setSavingCols(true);
    try {
      const updated = await api.setCollections(card.id, names);
      setCard(updated);
      setEditing(false);
      setNewCol('');
      // Refresh server IDs after a local folder gets its first video.
      setAllCols(await api.collections().catch(() => allCols));
    } catch {
      setCollectionError('Could not update collections. Try again.');
    } finally { setSavingCols(false); }
  };
  const addNew = () => {
    if (!newCol.trim() || savingCols) return;
    setChosen(nextNames);
    setNewCol('');
  };
  const fields = Object.entries(card.type_fields || {}).filter(([k, v]) =>
    !(card.recipes?.length && (k === 'recipes' || (card.recipes.length === 1 && ['ingredients', 'steps', 'dish', 'seasonings', 'total_time'].includes(k)))) &&
    v !== '' && v !== null && !(Array.isArray(v) && v.length === 0)) as [string, unknown][];
  const dur = fmtDuration(card.video.duration);
  const remove = async () => {
    const go = async () => { await api.remove(card.id); router.back(); };
    if (Platform.OS === 'web') { if (window.confirm('Delete this saved video?')) go(); }
    else Alert.alert('Delete this saved video?', 'The card and its notes are removed from your library.',
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: go }]);
  };

  return (
    <>
      <Stack.Screen options={{ title: '', ...(!router.canGoBack() && {
        headerLeft: () => <Pressable accessibilityRole="button" onPress={() => router.replace('/')}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 }}>
          <Ionicons name="chevron-back" size={20} color={c.accent} />
          <Text style={s.link}>Library</Text>
        </Pressable>,
      }) }} />
      <ScrollView contentContainerStyle={s.page} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
        {!!receipt && <View style={{ marginBottom: 10, gap: 5 }}>
          <Text style={{ ...font.callout, color: c.accent, fontWeight: '700' }}>
            {receipt === 'reused' ? 'Already in Library' : receipt === 'resumed' ? 'Retrying an existing save' : 'Added to Library'}
          </Text>
          <Text style={{ ...font.sub, color: c.text }}>{saveStatus(card).detail}</Text>
        </View>}
        {/* source + title */}
        <View style={s.metaRow}>
          <PlatformTag platform={card.video.platform} />
          {!!card.video.author && <Text style={s.meta} numberOfLines={1}>@{card.video.author.replace(/^@/, '')}</Text>}
          {dur && <Text style={s.meta}>{dur}</Text>}
          {!busy && !imported && card.status !== 'failed' && <Text style={s.meta}>{TYPE_LABEL[card.type]}</Text>}
        </View>
        {(() => {
          // Until the video's own title arrives, the title is the pasted link. Show it small, not as a headline.
          const raw = card.title || card.video.title || '';
          const link = /^https?:\/\/\S+$/.test(raw.trim());
          return <>
            <Text style={s.title}>{link || !raw ? (busy ? 'Saving video…' : 'Untitled video') : raw}</Text>
            {link && <Text style={[s.meta, { marginTop: -4, marginBottom: 6 }]} numberOfLines={1}>{raw}</Text>}
          </>;
        })()}
        {busy && <Progress status={card.status} />}
        {(!showTools || exactVisit) && (!missingFrame || browsingFrames) && !(entryId && !targetTime) && (
          <VideoFrames key={JSON.stringify([card.id, moment, entryId])} card={card} initial={focusFrame} exactOnly={!!focusFrame && !browsingFrames} />
        )}
        {!receipt && card.depth === 'caption' && !card.title_only && (
          <Text style={[s.meta, { marginTop: 10 }]}>Caption only. Video frames and timestamps are unavailable.</Text>
        )}
        {card.error && (
          <View style={[s.banner, { backgroundColor: card.status === 'failed' ? c.badSoft : c.warnSoft }]}>
            <Ionicons name="warning" size={18} color={card.status === 'failed' ? c.bad : c.warn} />
            <Text style={[s.bannerText, { color: card.status === 'failed' ? c.bad : c.warn, flex: 1 }]}>{card.error}</Text>
            {card.video.platform !== 'upload' && <Pressable accessibilityRole="button" hitSlop={8}
              disabled={recovery === 'busy'} onPress={async () => {
                if (recovering.current) return;
                recovering.current = true;
                setRecovery('busy');
                try { setCard(await api.retry(card.id)); setRecovery('ready'); }
                catch { setRecovery('error'); }
                finally { recovering.current = false; }
              }}><Text style={s.link}>Retry</Text></Pressable>}
          </View>
        )}

        {!busy && (card.status === 'failed' || card.status === 'partial') && (
          <View style={{ gap: 8, marginTop: 12 }}>
            <Button title="Upload a video file" kind="secondary" icon="cloud-upload-outline"
              busy={recovery === 'busy'} onPress={async () => {
                if (recovering.current) return;
                recovering.current = true;
                setRecovery('busy');
                try {
                  const saved = await chooseVideo(card.instruction);
                  setRecovery('ready');
                  if (saved) {
                    void recordTrial('saved', saved);
                    router.push({ pathname: '/item/[id]', params: { id: String(saved.id), receipt: 'added' } });
                  }
                } catch { void recordTrial('import_failed'); setRecovery('error'); }
                finally { recovering.current = false; }
              }} />
            <Text style={s.meta}>Creates a separate save with your original instructions.</Text>
            {recovery === 'error' && <Text style={{ ...font.sub, color: c.bad }}>Please check your connection and try again.</Text>}
          </View>
        )}

        {(targetedEntry || match || frame || entity) && (
          <Panel title={'Matched moment · ' + moment} icon="time-outline">
            <Text style={s.body}>{targetedEntry
              ? [targetedEntry.name, targetedEntry.description].filter(Boolean).join(' · ') : evidence}</Text>
          </Panel>
        )}
        {!!targetTime && (
          <View style={{ gap: 6, marginTop: 10 }}>
            {missingFrame && <Text style={s.meta}>No frame was saved at {targetTime}. The timestamp refers to the original video.</Text>}
            {card.frames.length > (focusFrame ? 1 : 0) && (
              <Pressable accessibilityRole="button" onPress={() => setBrowsingFrames(value => !value)}
                style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={s.link}>{browsingFrames ? 'Hide other frames' : 'Browse other frames'}</Text>
              </Pressable>
            )}
          </View>
        )}
        {showTools && (
          <VideoTools key={JSON.stringify([card.id, card.source_version, guide, proof, moment, entryId, visit])}
            card={card} startGuide={guide === '1'} visit={visit} exact={exactVisit} entryId={entryId} proof={proof} refresh={setCard} openOriginal={() => open(seekable ? timedUrl || card.open_url : card.open_url)} />
        )}
        {!card.travel && (card.type === 'place' || card.entities.some(e => e.kind === 'place') ||
          card.entries?.some(e => e.kind === 'place')) &&
          <Button title="Locate on offline map" icon="map-outline" kind="secondary" onPress={() =>
            router.push({ pathname: '/offline-map', params: { item: String(card.id), version: card.source_version } })} />}
        <TrialConfirmation key={JSON.stringify([card.id, card.created_at])} card={card} />
        {!!card.instruction && <SaveReason key={card.id} card={card} />}

        {imported && (
          <View style={[s.banner, { backgroundColor: c.accentSoft, alignItems: 'flex-start' }]}>
            <Ionicons name="cloud-download-outline" size={18} color={c.accent} />
            <Text style={[s.bannerText, { color: c.accent, flex: 1 }]}>
              Imported{card.imported?.source === 'bilibili favorites' ? ' from your bilibili favorites' : ''}, not analyzed yet.
              Analyze it to get the notes, key moments and answers.
            </Text>
          </View>
        )}
        {imported && <Button title="Analyze this video" icon="sparkles" onPress={analyzeNow} busy={starting} />}

        {/* 0. quick recap: the takeaway, and questions to ask next */}
        {finished && !card.title_only && !(recap && !recap.ready) && (
          <Panel title={justFinished ? 'Done! Quick recap' : 'Quick recap'} icon="flash"
            style={justFinished ? { borderWidth: 1, borderColor: c.accent } : undefined}>
            {!recap ? (
              <>
                <Skeleton style={{ height: 14 }} />
                <Skeleton style={{ height: 14, marginTop: 8, width: '75%' }} />
              </>
            ) : (
              <>
                <Text style={s.body}>{recap.takeaway}</Text>
                {!!recap.questions?.length && (
                  <>
                    <Text style={[s.listHead, { marginTop: 14 }]}>You might ask</Text>
                    {recap.questions.slice(0, questionsOpen ? undefined : 1).map((q) => (
                      <PressableScale key={q} onPress={() => { tap(); askAbout(card, undefined, 'ask', q); }} style={s.qRow}>
                        <Ionicons name="chatbubble-ellipses-outline" size={16} color={c.accent} />
                        <Text style={s.qText}>{q}</Text>
                        <Ionicons name="arrow-forward" size={16} color={c.accent} />
                      </PressableScale>
                    ))}
                    {recap.questions.length > 1 && <Pressable accessibilityRole="button"
                      onPress={() => showQuestions(v => !v)} style={{ minHeight: 42, justifyContent: 'center' }}>
                      <Text style={s.link}>{questionsOpen ? 'Show fewer questions' : 'More questions'}</Text>
                    </Pressable>}
                  </>
                )}
              </>
            )}
          </Panel>
        )}

        {card.open_url && (
          <Pressable accessibilityRole="link" onPress={() => open(seekable
            ? timedUrl || card.open_url : card.open_url)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <Ionicons name="open-outline" size={17} color={c.accent} />
            <Text style={[s.link, { flex: 1 }]}>Open in {platformStyle(card.video.platform).label}{seekable && targetTime && timedUrl ? ' · ' + targetTime : ''}</Text>
          </Pressable>
        )}
        {hasEntries && <EntryList key={JSON.stringify([card.id, entryId])} card={card} entryId={entryId} open={open} />}

        {!!card.summary && card.summary.trim() !== recap?.takeaway?.trim() && (
          <Panel title="Summary" icon="sparkles-outline">
            <Text style={s.body}>{card.summary}</Text>
          </Panel>
        )}

        {fields.length > 0 && (
          <Panel title={card.guide ? 'Full video notes' : 'Details'} icon={TYPE_ICON[card.type] as IconName}>
            {card.guide && <Text style={s.hint}>The guide includes only timed actions. These notes may also cover setup.</Text>}
            {(!!card.recipes?.length || !!card.travel) && <Pressable accessibilityRole="button" accessibilityState={{ expanded: notesOpen }}
              onPress={() => showNotes(!notesOpen)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
              <Ionicons name={notesOpen ? 'chevron-up' : 'chevron-down'} color={c.accent} size={17} />
              <Text style={s.link}>{notesOpen ? 'Hide video notes' : card.travel ? 'See original travel notes' : 'See original notes for all dishes'}</Text>
            </Pressable>}
            {((!card.recipes?.length && !card.travel) || notesOpen) && <Details fields={fields} />}
          </Panel>
        )}

        {/* Things mentioned */}
        {card.entities.length > 0 && (
          <Panel title="Mentioned" icon="pricetags-outline">
            {card.entities.map((e, i) => (
              <View key={i} style={[s.entity, i > 0 && s.entityLine]}>
                <View style={s.entityIcon}>
                  <Ionicons name={ENTITY_ICON[e.kind] || 'pricetag'} size={16} color={c.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[s.body, { fontWeight: '600' }]}>{e.name}</Text>
                  {!!(e.address || e.city) && <Text style={s.meta}>{[e.address, e.city].filter(Boolean).join(', ')}</Text>}
                  {!!e.details?.original_name && <Text style={s.meta}>{String(e.details.original_name)}</Text>}
                </View>
                {e.kind === 'place' && (
                  <PressableScale onPress={() => router.push({ pathname: '/offline-map', params: {
                    item: String(card.id), version: card.source_version, stop: 'entity-' + i } })} style={s.mapBtn}>
                    <Ionicons name="map" size={14} color={c.accent} />
                    <Text style={s.mapText}>Map</Text>
                  </PressableScale>
                )}
              </View>
            ))}
          </Panel>
        )}

        {notes.length > 0 && (
          <Panel title="Key points" icon="reader-outline">
            {notes.map((point, i) => <Text key={i} style={[s.body, { marginVertical: 5 }]}>{point.text}</Text>)}
          </Panel>
        )}

        {/* Collections */}
        <Panel title="Collections" icon="folder-outline"
          right={!editing && <Pressable accessibilityRole="button" accessibilityLabel="Edit video collections" hitSlop={8}
            onPress={() => { setChosen(card.collections.map(x => x.name)); setEditing(true); }}><Text style={s.link}>Edit</Text></Pressable>}>
          {!!collectionError && <Text style={{ ...font.sub, color: c.bad }}>{collectionError}</Text>}
          {!editing ? (
            <>
              <View style={[s.pills, { marginTop: 0 }]}>
                {card.collections.length === 0 && (
                  <Text style={s.meta}>{busy || imported ? 'Filed when the analysis finishes.' : 'Not filed yet.'}</Text>
                )}
                {card.collections.map((x) => (
                  <View key={x.id} style={{ maxWidth: '100%' }}>
                    <Pill text={x.confirmed ? x.name : `${x.name}?`} tone={x.confirmed ? 'accent' : 'warn'} />
                  </View>
                ))}
              </View>
              {pending.length > 0 && (
                <View style={[s.banner, { backgroundColor: c.warnSoft }]}>
                  <Text style={[s.bannerText, { color: c.warn, flex: 1 }]}>Suggested by AI. Is this right?</Text>
                  <Pressable onPress={() => saveCols(card.collections.map((x) => x.name))}><Text style={s.link}>Looks right</Text></Pressable>
                </View>
              )}
            </>
          ) : (
            <>
              <Text style={s.meta}>File the whole video. Only selected collection names go to the server. Your saved entries stay on this device.</Text>
              {!!savedError && <Text style={{ ...font.sub, color: c.warn }}>{savedError}</Text>}
              <View style={s.pills}>
                {options.map(name => (
                  <View key={name} style={{ maxWidth: '100%' }}>
                    <Pill text={name} selected={hasName(name)} onPress={() => toggle(name)} />
                  </View>
                ))}
              </View>
              <View style={s.newRow}>
                <TextInput style={s.input} value={newCol} editable={!savingCols} accessibilityLabel="New video collection"
                  onChangeText={setNewCol} placeholder="New collection"
                  placeholderTextColor={c.faint} onSubmitEditing={addNew} />
                <PressableScale accessibilityLabel="Add video collection" onPress={addNew} disabled={!newCol.trim() || savingCols} style={[s.addBtn, !newCol.trim() && { opacity: 0.4 }]}>
                  <Ionicons name="add" size={20} color={c.accent} />
                </PressableScale>
              </View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Button title="Cancel" disabled={savingCols} kind="secondary"
                    onPress={() => { setCollectionError(''); setNewCol(''); setEditing(false); }} />
                </View>
                <View style={{ flex: 1 }}><Button title="Save" busy={savingCols} disabled={!dirty} onPress={() => saveCols()} /></View>
              </View>
            </>
          )}
        </Panel>

        {/* actions */}
        <View style={{ marginTop: 18 }}>
          <Button title="Delete from library" icon="trash-outline" kind="danger" onPress={remove} />
        </View>
      </ScrollView>
    </>
  );
}

const styles = (c: Palette) => ({
  page: { padding: 16, paddingTop: 4, paddingBottom: 48, width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const },
  metaRow: { flexWrap: 'wrap' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
  meta: { ...font.sub, color: c.sub, flexShrink: 1 },
  title: { ...font.title, color: c.text, marginTop: 10 },
  pills: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 12 },
  banner: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, padding: 12, borderRadius: 14, marginTop: 12 },
  bannerText: { ...font.callout, fontWeight: '500' as const },
  body: { ...font.body, color: c.text },
  quote: { ...font.callout, color: c.accent, fontWeight: '600' as const, marginBottom: 8 },
  link: { color: c.accent, fontSize: 15, fontWeight: '600' as const },
  hint: { ...font.sub, color: c.sub, marginBottom: 12 },
  kv: { flexDirection: 'row' as const, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line, gap: 12 },
  kvKey: { ...font.callout, color: c.sub, width: 96 },
  kvVal: { ...font.callout, color: c.text, flex: 1, fontWeight: '500' as const },
  listHead: { ...font.sub, fontWeight: '700' as const, color: c.sub, textTransform: 'uppercase' as const, letterSpacing: 0.6, marginBottom: 6 },
  li: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 10, paddingVertical: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent, marginTop: 9 },
  num: { width: 22, height: 22, borderRadius: 11, backgroundColor: c.accentSoft, alignItems: 'center' as const,
         justifyContent: 'center' as const, marginTop: 1 },
  numText: { color: c.accent, fontSize: 12, fontWeight: '700' as const },
  entity: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 10 },
  entityLine: { borderTopWidth: 1, borderTopColor: c.line },
  entityIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: c.accentSoft, alignItems: 'center' as const,
                justifyContent: 'center' as const },
  mapBtn: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, backgroundColor: c.accentSoft,
            paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  mapText: { color: c.accent, fontSize: 13, fontWeight: '600' as const },
  newRow: { flexDirection: 'row' as const, gap: 8, marginTop: 12 },
  qRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, backgroundColor: c.accentSoft,
          borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, marginTop: 8 },
  qText: { ...font.callout, color: c.accent, fontWeight: '600' as const, flex: 1 },
  input: { flex: 1, backgroundColor: c.fill, borderRadius: 12, paddingHorizontal: 12, height: 42, ...font.callout, color: c.text },
  addBtn: { width: 42, height: 42, borderRadius: 12, backgroundColor: c.accentSoft, alignItems: 'center' as const,
            justifyContent: 'center' as const },
});
