// Client for the backend in ../backend. The server URL defaults to the laptop running the dev
// server and can be changed in Settings (e.g. a tunnel URL when the phone is on another network).
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Area, Pin } from './mapKit';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

export type Status = 'imported' | 'queued' | 'fetching' | 'analyzing' | 'done' | 'partial' | 'failed';
export type ItemType = 'place' | 'recipe' | 'workout' | 'product' | 'knowledge' | 'media' | 'other';

export interface KeyPoint { t: string | null; start_s: number | null; text: string; open_url: string | null }
export interface Entity {
  kind: string; name: string; address: string; city: string; t: string | null;
  details: Record<string, unknown>; maps_url: string | null;
}
export interface Frame { reading?: string; open_url?: string | null; id: number; start_s: number; t: string; url: string; caption: string;
                        width: number | null; height: number | null }
export interface ItemCollection { id: number; name: string; confidence: number; confirmed: number }
export interface Entry {
  compare_id?: string;
  review_key?: string;
  id: string; kind: string; name: string; description: string; fields: Record<string, string>;
  t: string | null; start_s: number | null; frame_url: string | null; open_url: string | null;
  source: 'video' | 'caption' | 'summary';
}
export interface PlanDraft {
  title: string;
  steps: { item_id: number; entry_id: string; action: string }[];
  mode: 'ai' | 'mock';
}
export interface CompareSource {
  kind: 'point' | 'frame' | 'entry' | 'transcript' | 'overview';
  proof: string | null; t: string | null; text: string; entry_id: string | null;
}
export interface Comparison {
  mode: 'ai' | 'local'; partial?: boolean;
  rows: { label: string; cells: ({ value: string; sources: CompareSource[] } | null)[] }[];
}
export interface AskTarget { compare?: boolean; reviews?: boolean; item_id: number; entry_id?: string; source_version?: string }
export interface AskTurn { question: string; answer: string }
export interface VideoGuide {
  prep?: string[];
  version: string;
  steps: { action: string; point_index: number; frame_index: number | null }[];
}

export interface Recipe {
  image?: string | null; dish: string; original: string; total_time: string; inferred: boolean;
  entry_id?: string | null; time?: string | null;
  prep: { text: string; seasoning: boolean }[]; steps: string[];
}
export type RecipeChecks = Record<string, boolean>;

export interface Stop {
  id: string; name: string; city: string; address: string; day: number | null; time: string;
  map: string | null; facts: Record<string, string>;
}
export type LocatedStop = { id: string; source: string; name: string; city: string; day: number;
  optional: boolean; fixed: boolean; visited: boolean; pin: Pin | null; options: Pin[];
  status: 'matched' | 'confirmed' | 'pending' | 'review' | 'failed' };
export type Journey = { generation: number; revision: number; rows: LocatedStop[] };
export type DayMap = { ids: string[]; area: Area; result: 'original' | 'shorter' | 'unchanged' | 'unavailable';
  original: number | null };
export interface Itinerary {
  revision: number; stops: { id: string; day: number }[]; visited: string[];
}
export interface Card {
  travel?: { version: string; stops: Stop[] };
  recipes?: Recipe[];
  recipe_version?: string;
  tool?: 'guide' | 'compare' | 'moments' | 'replay';
  guide?: VideoGuide;
  entries?: Entry[];
  title_only?: boolean;
  source_version?: string;
  receipt?: 'added' | 'reused' | 'resumed';
  matches?: { text: string; t: string | null; entry_id: string | null; frame_url: string | null;
              proof?: string; strength?: 'moment' | 'overview' | 'related';
              kind?: 'entry' | 'visual' | 'point' | 'note' | 'video'; terms?: string[] }[];
  id: number; status: Status; error: string | null; instruction: string | null; custom_answer: string | null;
  created_at: string; title: string; type: ItemType; summary: string; tags: string[];
  type_fields: Record<string, unknown>; key_points: KeyPoint[]; entities: Entity[]; frames: Frame[];
  collections: ItemCollection[]; depth: 'full' | 'caption' | null; open_url: string | null;
  /** Set when the item came in through Import (a pasted list or an account's favorites). */
  imported: { source: string; folder?: string; fav_time?: number } | null;
  video: { platform: string | null; source_url: string | null; title: string | null; author: string | null;
           thumbnail_url: string | null; duration: number | null };
}
export interface Collection { id: number; name: string; description: string; rule: string; builtin: number;
                             count: number; pending: number }
export interface Citation { source_version?: string; seekable?: boolean;
                            kind?: 'entry' | 'visual' | 'point' | 'overview' | 'unverified';
                            entry_id?: string | null; item_id: number; title: string; t: string | null; start_s: number | null; note: string;
                            platform: string | null; author: string | null; cover_url: string | null;
                            frame_url: string | null; open_url: string | null }
export interface Me { id: string; username: string; nickname: string; display_name: string; is_member: boolean;
                     plan: 'monthly' | 'yearly' | null; member_since: string | null }
export interface ShareSummary {
  id: number; title: string; note: string; owner: { id: string; name: string }; is_mine: boolean;
  collection_id: number; item_count: number; covers: string[]; platforms: string[];
  likes: number; comments: number; saves: number; liked: boolean; saved: boolean;
  created_at: string; updated_at: string;
}
export interface SharedItem {
  item_id: number; title: string; type: ItemType; summary: string; tags: string[];
  type_fields: Record<string, unknown>; key_points: { t: string | null; text: string; open_url: string | null }[];
  frames: { t: string; url: string; caption: string; width: number | null; height: number | null }[];
  platform: string | null; author: string | null;
  duration: number | null; cover_url: string | null; open_url: string | null; in_my_library: boolean;
}
export interface Comment { id: number; text: string; created_at: string; author: string; is_mine: boolean; can_delete: boolean }
export interface ShareDetail extends ShareSummary { items: SharedItem[]; comment_list: Comment[] }

export interface AskAsset { uri: string; name: string; mimeType?: string; file?: File; size?: number }
export interface Answer {
  answer: string; found: boolean; citations: Citation[]; searched: number;
  evidence?: 'photos' | 'mixed' | 'none';
}
export interface ImportJob {
  id: string; kind: 'links' | 'favorites'; state: 'running' | 'saving' | 'done' | 'failed';
  total: number; done: number; found: number; added: number; skipped: number; unsupported: number;
  error: string | null; item_ids?: number[];
}
export interface FavoritePreview {
  platform: string; account: { mid: number; name: string; avatar: string | null };
  folders: { id: number; title: string; count: number }[]; private_folders: number; total: number;
  latest: { title: string; url: string; thumbnail_url: string | null; author: string | null; fav_time: number; folder: string }[];
}
export interface Recap { ready: boolean; takeaway?: string; questions?: string[] }

const KEY_URL = 'serverUrl';
const KEY_APP = 'appKey';
const KEY_USER = 'userId';
/** In development the app is loaded from the dev server on the laptop (e.g. "192.0.2.1:8081", or a
 * tunnel host). That server forwards /api and /media to the backend (see metro.config.js), so the
 * address the app came from is also the way to the backend, whatever network the phone is on. */
function devMachineUrl(): string | null {
  const hostUri = Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost ?? '';
  return hostUri ? `http://${hostUri}` : null;
}

const DEFAULT_URL = Platform.OS === 'web'
  ? 'http://localhost:8000'
  : devMachineUrl() ?? (Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://localhost:8000');

type Settings = { url: string; key: string; userId: string };
let cache: Settings | null = null;
let loading: Promise<Settings> | undefined;

/** No login yet: each install gets a random user id on first launch. */
const newUserId = () => 'u_' + Array.from({ length: 16 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('');
export const isUserId = (s: string) => /^[a-z0-9_]{3,40}$/.test(s.trim());

const LAN_URL = /^http:\/\/((10|172|192\.168|169\.254)\.[\d.]+|[\w-]+\.exp\.direct)(:\d+)?$/;

/** Web only: browser storage is kept per address *and port*, so localhost:8081 and localhost:8082
 * would each make a new account. A cookie is shared across ports, so keep the account id there too. */
// The standalone preview owns an isolated demo library on the same host as Metro.
const COOKIE_USER = Platform.OS === 'web' && typeof document !== 'undefined' &&
  document.querySelector('meta[name="saveful-local-preview"]') ? 'saveful_local_demo_account' : 'vs_user_id';
function readWebUserCookie(): string | null {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE_USER}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}
function writeWebUserCookie(id: string) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  document.cookie = `${COOKIE_USER}=${encodeURIComponent(id)}; path=/; max-age=${60 * 60 * 24 * 365 * 5}; SameSite=Lax`;
}

/** A saved laptop address goes stale when the laptop joins another Wi-Fi. During development the
 * dev server tells us the laptop's current address, so follow it instead of the old one. */
function resolveUrl(saved: string | null): string {
  const dev = devMachineUrl();
  if (!saved) return DEFAULT_URL;
  if (dev && LAN_URL.test(saved) && saved !== dev) return dev;
  return saved;
}

export function getSettings() {
  if (cache) return Promise.resolve(cache);
  // Screens ask for settings at the same moment on first launch; share one load so they
  // don't each create a different user id.
  loading ??= (async () => {
    let userId = readWebUserCookie() || await AsyncStorage.getItem(KEY_USER);
    if (!userId) userId = newUserId();
    await AsyncStorage.setItem(KEY_USER, userId);
    writeWebUserCookie(userId);
    cache = {
      url: resolveUrl(await AsyncStorage.getItem(KEY_URL)),
      key: (await AsyncStorage.getItem(KEY_APP)) || '',
      userId,
    };
    return cache;
  })().finally(() => { loading = undefined; });
  return loading;
}

export async function saveSettings(url: string, key: string) {
  const clean = url.trim().replace(/\/+$/, '');
  const current = await getSettings();
  const candidate = { ...current, url: clean || DEFAULT_URL, key: key.trim() };
  // Health alone is public. Verify access to the library before changing the active server.
  await request<Me>('/api/me', { redirect: 'error' }, candidate);
  // Only remember an address the user chose; the default follows the laptop by itself.
  if (clean && clean !== DEFAULT_URL) await AsyncStorage.setItem(KEY_URL, clean);
  else await AsyncStorage.removeItem(KEY_URL);
  await AsyncStorage.setItem(KEY_APP, key.trim());
  cache = candidate;
}

/** Switch this device to an existing account (e.g. after reinstalling, or to use the same
 * library on phone and computer). */
export async function setUserId(id: string) {
  const clean = id.trim();
  if (!isUserId(clean)) throw new Error('That does not look like an account ID');
  const current = await getSettings();
  await AsyncStorage.setItem(KEY_USER, clean);
  writeWebUserCookie(clean);
  cache = { ...current, userId: clean };
}

/** Turn a server-relative path like /media/frames/x.jpg into a full URL. */
export function mediaUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//.test(path)) return path;
  return (cache?.url || DEFAULT_URL) + path;
}

/** An error from the server, with any extra fields it sent (e.g. { hidden: true }). */
export class ApiError extends Error {
  constructor(message: string, public status: number, public data: Record<string, unknown> = {}) { super(message); }
}

async function request<T>(path: string, init: RequestInit = {}, target?: Settings): Promise<T> {
  const s = target || await getSettings();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (s.key) headers['X-App-Key'] = s.key;
  headers['X-User-Id'] = s.userId;
  if (init.body && typeof init.body === 'string') headers['Content-Type'] = 'application/json';
  const res = await fetch(s.url + path, { ...init, headers });
  if (!res.ok) {
    let msg = `${res.status}`;
    let data: Record<string, unknown> = {};
    try { data = await res.json(); msg = String(data.detail || msg); } catch { /* not JSON */ }
    throw new ApiError(msg, res.status, data);
  }
  return res.json() as Promise<T>;
}

export interface ModelOptions {
  mock_ai: boolean;
  gateway_base_url: string;
  chat_model: string;
  video_model: string;
  video_base_url: string;
  video_input: 'frames' | 'video_url';
  output_language: string;
  enable_transcribe: boolean;
  transcribe_model: string;
  transcribe_language: string;
  auto_routes: boolean;
}
export type ModelState = ModelOptions & { has_key: boolean; has_video_key: boolean };
export type ModelUpdate = ModelOptions & { llm_token?: string; video_token?: string };

async function localModels<T>(method: 'GET' | 'PUT' | 'POST', data?: ModelUpdate) {
  const target = await getSettings();
  const { url } = target;
  if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url)) {
    throw new Error('Manage AI models on the backend computer using localhost.');
  }
  return request<T>('/local/models' + (method === 'POST' ? '/test' : ''), {
    method, headers: { 'X-Saveful-Local': '1' }, redirect: 'error',
    body: data && JSON.stringify(data),
  }, target);
}

export const api = {
  models: () => localModels<ModelState>('GET'),
  saveModels: (data: ModelUpdate) => localModels<ModelState>('PUT', data),
  testModels: (data: ModelUpdate) => localModels<{ ok: boolean }>('POST', data),
  journey: (id: number, version: string, retry = false) => request<Journey>(`/api/items/${id}/journey`,
    { method: 'POST', body: JSON.stringify({ version, retry }) }),
  resolveStop: (id: number, version: string, generation: number, stop: string, action: { pin?: Pin; include?: boolean }) =>
    request<Journey>(`/api/items/${id}/journey/decision`, { method: 'POST', body: JSON.stringify({
      version, generation, id: stop, name: action.pin?.name, address: action.pin?.address, ...action }) }),
  dayMap: (id: number, version: string, day: number, optimize: boolean, retry = false) =>
    request<DayMap>(`/api/items/${id}/journey/map`, { method: 'POST', body: JSON.stringify({ version, day, optimize, retry }) }),
  findPlace: (text: string) => request<Pin[]>('/api/maps/search', { method: 'POST', body: JSON.stringify({ text }) }),
  mapArea: (points: Pin[]) => request<Area>('/api/maps/area', { method: 'POST',
    body: JSON.stringify({ points: points.map(({ lat, lon }) => ({ lat, lon })) }) }),
  health: () => request<{ ok: boolean; mock_ai: boolean; queue: number }>('/api/health'),
  list: (p: { q?: string; type?: string; collection_id?: number; pending?: boolean; status?: string } = {}) => {
    const qs = Object.entries(p).filter(([, v]) => v !== undefined && v !== '' && v !== false)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    return request<Card[]>('/api/items' + (qs ? `?${qs}` : ''));
  },
  recall: (p: { q: string; type?: string; collection_id?: number; pending?: boolean; status?: string }) =>
    request<{ cards: Card[]; terms: string[]; expanded: boolean }>('/api/recall',
      { method: 'POST', body: JSON.stringify(p) }),
  compare: (scope: AskTarget[]) => request<Comparison>('/api/compare', {
    method: 'POST', body: JSON.stringify({ scope }),
  }),
  planSources: (goal: string) => request<{ sources: { item_id: number; source_version: string }[] }>(
    '/api/plans/sources', { method: 'POST', body: JSON.stringify({ goal }) }),
  draftPlan: (goal: string, sources: { item_id: number; created_at: string; source_version?: string }[],
    revision?: { instruction: string; draft: PlanDraft }) =>
    request<PlanDraft>('/api/plans/draft', {
      method: 'POST', body: JSON.stringify({ goal: goal.trim(), sources, revision: revision && {
        instruction: revision.instruction.trim(),
        draft: { title: revision.draft.title, steps: revision.draft.steps },
      } }),
    }),
  itinerary: (id: number, version: string, update?: Itinerary) =>
    request<Itinerary>(`/api/items/${id}/itinerary` + (update ? '' : '?version=' + encodeURIComponent(version)),
      update ? { method: 'PUT', body: JSON.stringify({ version, ...update }) } : {}),
  kitchen: (id: number, version: string, update?: { choices: string[]; checked: boolean }) =>
    request<RecipeChecks>(`/api/items/${id}/kitchen` + (update ? '' : '?version=' + encodeURIComponent(version)),
      update ? { method: 'PATCH', body: JSON.stringify({ version, ...update }) } : {}),
  get: (id: number) => request<Card>(`/api/items/${id}`),
  counts: () => request<{ analyzed: number; imported: number }>('/api/items/counts'),
  recommend: (id: number, source_version: string, instruction: string, options: string[]) =>
    request<import('./intent').IntentHint>(`/api/items/${id}/intent`, {
      method: 'POST', body: JSON.stringify({ source_version, instruction, options }),
    }),
  saveLink: (url: string, instruction?: string, reuse_existing = false) =>
    request<Card>('/api/items', { method: 'POST', body: JSON.stringify({ url, instruction, reuse_existing }) }),
  uploadFile: (file: AskAsset, instruction?: string) => {
    const form = new FormData();
    if (file.file) form.append('file', file.file, file.name);                     // web
    else form.append('file', { uri: file.uri, name: file.name, type: file.mimeType || 'video/mp4' } as any);
    form.append('instruction', instruction || '');
    return request<Card>('/api/items/upload', { method: 'POST', body: form });
  },
  retry: (id: number) => request<Card>(`/api/items/${id}/retry`, { method: 'POST' }),
  remove: (id: number) => request<{ ok: boolean }>(`/api/items/${id}`, { method: 'DELETE' }),
  collections: () => request<Collection[]>('/api/collections'),
  createCollection: (name: string, description = '', rule = '') =>
    request<Collection>('/api/collections', { method: 'POST', body: JSON.stringify({ name, description, rule }) }),
  setCollections: (id: number, names: string[]) =>
    request<Card>(`/api/items/${id}/collections`, { method: 'PUT', body: JSON.stringify({ names }) }),
  ask: (question: string, scope: AskTarget[] = [], history: AskTurn[] = []) =>
    request<Answer>('/api/ask', { method: 'POST', body: JSON.stringify({ question, scope, history }) }),

  transcribeQuestion: (audio: AskAsset, language: 'zh' | 'en') => {
    const form = new FormData();
    if (audio.file) form.append('audio', audio.file, 'recording');
    else form.append('audio', { uri: audio.uri, name: 'recording', type: audio.mimeType || 'audio/mpeg' } as any);
    form.append('language', language);
    return request<{ text: string }>('/api/ask/transcribe', { method: 'POST', body: form });
  },
  askImages: (question: string, scope: AskTarget[], history: AskTurn[], images: AskAsset[], photosOnly: boolean) => {
    const form = new FormData();
    form.append('payload', JSON.stringify({ question, scope, history, photos_only: photosOnly }));
    images.forEach((f, i) => {
      const name = 'photo-' + (i + 1);
      if (f.file) form.append('images', f.file, name);
      else form.append('images', { uri: f.uri, name, type: f.mimeType || 'image/jpeg' } as any);
    });
    return request<Answer>('/api/ask/images', { method: 'POST', body: form });
  },
  recap: (id: number) => request<Recap>(`/api/items/${id}/recap`),

  importLinks: (text: string) => request<ImportJob>('/api/import/links', { method: 'POST', body: JSON.stringify({ text }) }),
  previewFavorites: (platform: string, account: string) =>
    request<FavoritePreview>('/api/import/favorites/preview', { method: 'POST', body: JSON.stringify({ platform, account }) }),
  importFavorites: (platform: string, mid: number) =>
    request<ImportJob>('/api/import/favorites', { method: 'POST', body: JSON.stringify({ platform, mid }) }),
  importJob: (id: string) => request<ImportJob>(`/api/import/jobs/${id}`),
  analyze: (item_ids: number[]) =>
    request<{ queued: number; waiting: number }>('/api/items/analyze', { method: 'POST', body: JSON.stringify({ item_ids }) }),

  me: () => request<Me>('/api/me'),
  setNickname: (nickname: string) => request<Me>('/api/me', { method: 'PATCH', body: JSON.stringify({ nickname }) }),
  signIn: (name: string) => request<{ id: string; created: boolean }>('/api/account/sign-in', { method: 'POST', body: JSON.stringify({ name }) }),
  startMembership: (plan: 'monthly' | 'yearly') =>
    request<Me>('/api/me/membership', { method: 'POST', body: JSON.stringify({ plan }) }),
  cancelMembership: () => request<Me>('/api/me/membership', { method: 'DELETE' }),

  feed: (sort: 'popular' | 'new' = 'popular', mine = false) =>
    request<ShareSummary[]>(`/api/community?sort=${sort}${mine ? '&mine=true' : ''}`),
  share: (id: number) => request<ShareDetail>(`/api/community/${id}`),
  publish: (collection_id: number, note: string) =>
    request<ShareDetail>('/api/community', { method: 'POST', body: JSON.stringify({ collection_id, note }) }),
  unpublish: (id: number) => request<{ ok: boolean }>(`/api/community/${id}`, { method: 'DELETE' }),
  like: (id: number, on: boolean) => request<ShareSummary>(`/api/community/${id}/like`, { method: on ? 'PUT' : 'DELETE' }),
  comment: (id: number, text: string) =>
    request<ShareDetail>(`/api/community/${id}/comments`, { method: 'POST', body: JSON.stringify({ text }) }),
  deleteComment: (id: number, commentId: number) =>
    request<ShareDetail>(`/api/community/${id}/comments/${commentId}`, { method: 'DELETE' }),
  saveShared: (id: number, item_ids?: number[]) =>
    request<{ added: number; collection: string | null }>(`/api/community/${id}/save`,
      { method: 'POST', body: JSON.stringify({ item_ids: item_ids ?? null }) }),
};

/** Signals screens that membership changed (Settings <-> Community). */
type Listener = () => void;
const meListeners = new Set<Listener>();
export const onMeChanged = (fn: Listener) => { meListeners.add(fn); return () => { meListeners.delete(fn); }; };
export const meChanged = () => meListeners.forEach((f) => f());

export const TYPE_LABEL: Record<ItemType, string> = {
  place: 'Place', recipe: 'Recipe', workout: 'Workout', product: 'Product',
  knowledge: 'Learn', media: 'Watch & read', other: 'Other',
};

export const TYPE_ICON: Record<ItemType, string> = {
  place: 'location', recipe: 'restaurant', workout: 'barbell', product: 'bag-handle',
  knowledge: 'bulb', media: 'film', other: 'albums',
};

export const isProcessing = (s: Status) => s === 'queued' || s === 'fetching' || s === 'analyzing';
