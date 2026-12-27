import {
  parseDurationTextToSeconds,
  parseYouTubeDate,
  type TimestampPrecision,
} from './historyDates';

export const HISTORY_DB_NAME = 'tubeplus_watch_history_v2';
export const HISTORY_DB_VERSION = 2;

export const STORE_WATCH_EVENTS = 'watch_events';
export const STORE_VIDEO_METADATA = 'video_metadata';
export const STORE_RECOVERY_RUNS = 'recovery_runs';
export const STORE_IMPORT_JOBS = 'import_jobs';
export const STORE_METADATA_CACHE = 'metadata_cache';
export const STORE_ACCOUNT_CHECKPOINTS = 'account_checkpoints';

export const LOCAL_HISTORY_DB_UPDATED_EVENT = 'tubeplus-local-history-db-updated';
export const HISTORY_BROADCAST_CHANNEL = 'tubeplus-history-sync-v1';

let broadcastChannel: BroadcastChannel | null = null;
function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel(HISTORY_BROADCAST_CHANNEL);
    } catch {
      return null;
    }
  }
  return broadcastChannel;
}

export type VideoAvailability = 'available' | 'unavailable' | 'deleted' | 'private';
export type HistoryMetadataStatus = 'complete' | 'partial' | 'pending' | 'unavailable';
export type HistoryDuplicateStatus = 'unique' | 'repeated_watch' | 'merged_duplicate';
export type HistoryEventSource =
  | 'tubeplus'
  | 'tubeplus_account'
  | 'google_data_portability'
  | 'google_takeout'
  | 'chrome_extension'
  | 'recovery_json'
  | 'backup';

export interface LocalWatchEvent {
  eventId: string;
  videoId: string; // normalized yt_<id>, own_<id>, or missing_<hash>
  sourceId: string; // raw YouTube video ID
  videoUrl: string;
  title: string;
  originalTitle?: string;
  thumbnailUrl: string;
  channelName: string;
  channelId: string;
  channelUrl: string;
  channelAvatar: string;
  playlistId?: string;
  playlistTitle?: string;
  durationSeconds: number;
  durationText: string;
  watchedAt: string | null; // ISO UTC when known, null when section/unknown
  watchedAtMs: number; // 0 when unknown (for IndexedDB indexing/sorting)
  lastWatchedAt?: string | null; // updated during active TubePlus playback sessions
  dateLabel: string; // original source heading / date label
  timestampPrecision: TimestampPrecision;
  availability: VideoAvailability;
  source: HistoryEventSource | string;
  watchSource?: string; // tubeplus_player | tubeplus_shorts | google_data_portability | google_takeout | legacy_chrome_extension | ...
  recoverySource?: string; // tubeplus_playback | tubeplus_account_api | google_data_portability | local_indexeddb_migration | ...
  metadataStatus?: HistoryMetadataStatus | string;
  duplicateStatus?: HistoryDuplicateStatus;
  positionSeconds?: number;
  watchDurationSeconds?: number;
  completionPercent?: number;
  completed?: boolean;
  watchSessionId?: string;
  accountKey?: string;
  recoveryRunId?: string;
  positionIndex?: number;
  importedAt: string;
  isShort?: boolean;
}

export interface SourceCheckSummary {
  id: string;
  name: string;
  status: string;
  itemCount?: number;
  reason: string;
  checkedAt: string;
}

export interface AccountCheckpoint {
  accountKey: string;
  userId?: string;
  email?: string;
  channelId?: string;
  channelTitle?: string;
  lastRunId?: string;
  lastRunAt?: string | null;
  lastSuccessfulAt?: string | null;
  lastCheckpoint?: string | null;
  importsResumeOffset?: number;
  dataPortabilityJobId?: string | null;
  dataPortabilityState?: string | null;
  status: 'idle' | 'running' | 'completed' | 'partial' | 'unavailable' | 'interrupted' | 'error' | 'paused';
  sourcesChecked: Record<string, SourceCheckSummary>;
  totalEvents: number;
  uniqueVideos: number;
  repeatedWatches: number;
  duplicatesSkipped: number;
  lastError?: string | null;
  interrupted?: boolean;
  updatedAt: string;
}

export interface LocalVideoMetadata {
  videoId: string;
  sourceId: string;
  title?: string;
  thumbnailUrl?: string;
  channelName?: string;
  channelId?: string;
  channelUrl?: string;
  channelAvatar?: string;
  durationSeconds?: number;
  durationText?: string;
  isShort?: boolean;
  availability?: VideoAvailability;
  updatedAt: string;
}

export interface LocalRecoveryRunRecord {
  runId: string;
  source: string;
  accountKey?: string;
  status: 'in_progress' | 'paused' | 'completed' | 'failed' | 'interrupted' | 'history_paused' | 'rate_limited' | 'signed_out' | 'empty';
  coverageStatus?: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  lastCheckpoint?: string;
  discoveredCount?: number;
  importedCount: number;
  duplicatesSkipped: number;
  failedCount: number;
  oldestWatchedAt?: string | null;
  newestWatchedAt?: string | null;
  error?: string | null;
  note?: string;
}

export interface LocalImportJobRecord {
  jobId: string;
  source: string;
  filename?: string;
  status: 'in_progress' | 'completed' | 'failed' | 'paused';
  totalRecords: number;
  importedRecords: number;
  duplicatesSkipped: number;
  failedRecords: number;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  error?: string;
}

export interface LocalMetadataCacheEntry {
  cacheKey: string;
  data: LocalVideoMetadata;
  cachedAt: number;
}

export interface LocalHistoryQueryOptions {
  q?: string;
  availability?: 'all' | VideoAvailability;
  source?: 'all' | string;
  channel?: 'all' | string;
  type?: 'all' | 'videos' | 'shorts';
  dateGroup?: 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'older';
  accountKey?: 'all' | string;
  uniqueOnly?: boolean;
  sort?: 'newest' | 'oldest';
  offset?: number;
  limit?: number;
}

export interface LocalHistoryQueryResult {
  items: LocalWatchEvent[];
  totalMatched: number;
  totalEvents: number;
  offset: number;
  hasMore: boolean;
}

export interface LocalHistoryReport {
  totalEvents: number;
  uniqueVideos: number;
  repeatedViews: number;
  deletedCount: number;
  privateCount: number;
  unavailableCount: number;
  exactTimestamps: number;
  dateOnlyTimestamps: number;
  sectionTimestamps: number;
  unknownDates: number;
  earliestWatchedAt: string | null;
  latestWatchedAt: string | null;
  lastSyncAt: string | null;
  lastCheckpoint: string | null;
  completionStatus: string;
  coverageStatus?: string;
  discoveredCount?: number;
  importedCount?: number;
  accounts?: string[];
  channels?: Array<{ name: string; count: number }>;
  failedImports: number;
  duplicatesSkipped: number;
  sources: Record<string, number>;
}

export interface LocalHistoryBackupPayload {
  format: 'tubeplus-local-history-backup';
  version: 2;
  exportedAt: string;
  events: LocalWatchEvent[];
  metadata: LocalVideoMetadata[];
  recoveryRuns: LocalRecoveryRunRecord[];
  importJobs: LocalImportJobRecord[];
}

export interface RawHistoryEventInput {
  eventId?: string;
  eventKey?: string;
  id?: string;
  videoId?: string;
  sourceId?: string;
  videoUrl?: string;
  url?: string;
  title?: string;
  originalTitle?: string;
  thumbnailUrl?: string;
  channelName?: string;
  channel?: string;
  channelId?: string;
  channelUrl?: string;
  channelAvatar?: string;
  playlistId?: string;
  playlistTitle?: string;
  durationSeconds?: number;
  durationText?: string;
  watchedAt?: string | number | null;
  dateLabel?: string;
  timestampPrecision?: string;
  availability?: string;
  source?: string;
  watchSource?: string;
  recoverySource?: string;
  metadataStatus?: HistoryMetadataStatus | string;
  duplicateStatus?: HistoryDuplicateStatus;
  positionSeconds?: number;
  watchDurationSeconds?: number;
  completionPercent?: number;
  completed?: boolean;
  lastWatchedAt?: string | null;
  watchSessionId?: string;
  accountKey?: string;
  recoveryRunId?: string;
  positionIndex?: number;
  importedAt?: string;
  isShort?: boolean;
}

// In-memory fallback used only when IndexedDB is unavailable (e.g. Node/jsdom tests)
const memFallback = {
  events: new Map<string, LocalWatchEvent>(),
  metadata: new Map<string, LocalVideoMetadata>(),
  runs: new Map<string, LocalRecoveryRunRecord>(),
  jobs: new Map<string, LocalImportJobRecord>(),
  cache: new Map<string, LocalMetadataCacheEntry>(),
  checkpoints: new Map<string, AccountCheckpoint>(),
};

export function accountsShareUser(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a === 'guest' || b === 'guest') return false;
  return a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

/**
 * Generates ordered YouTube thumbnail fallback URLs from highest to lowest resolution.
 * Never returns URLs for missing_* placeholder IDs.
 */
export function getYouTubeThumbnailCandidates(sourceId?: string, currentUrl?: string): string[] {
  const urls: string[] = [];
  const pushUnique = (u?: string) => {
    const clean = (u || '').trim();
    if (clean && !urls.includes(clean)) urls.push(clean);
  };
  pushUnique(currentUrl);
  const raw = (sourceId || '').replace(/^yt_/, '').trim();
  if (raw && !raw.startsWith('missing_') && /^[A-Za-z0-9_-]{6,20}$/.test(raw)) {
    const base = `https://i.ytimg.com/vi/${raw}/`;
    pushUnique(`${base}maxresdefault.jpg`);
    pushUnique(`${base}sddefault.jpg`);
    pushUnique(`${base}hqdefault.jpg`);
    pushUnique(`${base}mqdefault.jpg`);
    pushUnique(`${base}default.jpg`);
  }
  return urls;
}

export function getNextYouTubeThumbnailFallback(currentUrl: string, sourceId?: string): string | null {
  const list = getYouTubeThumbnailCandidates(sourceId, currentUrl);
  const idx = list.indexOf((currentUrl || '').trim());
  if (idx >= 0 && idx + 1 < list.length) return list[idx + 1];
  if (currentUrl.includes('ytimg.com/vi/')) {
    if (/\/maxresdefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
      return currentUrl.replace(/\/maxresdefault(\.[a-z]+)(\?.*)?$/i, '/sddefault$1$2');
    }
    if (/\/sddefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
      return currentUrl.replace(/\/sddefault(\.[a-z]+)(\?.*)?$/i, '/hqdefault$1$2');
    }
    if (/\/hqdefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
      return currentUrl.replace(/\/hqdefault(\.[a-z]+)(\?.*)?$/i, '/mqdefault$1$2');
    }
    if (/\/mqdefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
      return currentUrl.replace(/\/mqdefault(\.[a-z]+)(\?.*)?$/i, '/default$1$2');
    }
  }
  return null;
}

function userScopePrefix(accountKey?: string): string {
  if (!accountKey || accountKey === 'guest') return 'guest';
  const m = /^(acct_[^_]+)/.exec(accountKey);
  return m ? m[1] : accountKey;
}

function isTubePlusMirrorEvent(ev: { source?: string; recoverySource?: string }): boolean {
  return (
    ev.source === 'tubeplus' &&
    (ev.recoverySource === 'tubeplus_account_api' || ev.recoverySource === 'local_indexeddb_migration')
  );
}

let dbInstancePromise: Promise<IDBDatabase | null> | null = null;
let cachedEventsList: LocalWatchEvent[] | null = null;
let cachedEventsVersion = 0;
let cachedReportMap = new Map<string, { version: number; report: LocalHistoryReport }>();
let mirrorsCleanedThisSession = false;

function invalidateHistoryReadCache(): void {
  cachedEventsList = null;
  cachedEventsVersion++;
  cachedReportMap.clear();
}

function effectiveEventMs(ev: LocalWatchEvent): number {
  const lastMs = ev.lastWatchedAt ? Date.parse(ev.lastWatchedAt) || 0 : 0;
  return lastMs > ev.watchedAtMs ? lastMs : ev.watchedAtMs;
}

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function emitHistoryDbUpdated(broadcast = true): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_HISTORY_DB_UPDATED_EVENT));
  }
  if (broadcast) {
    try {
      getBroadcastChannel()?.postMessage({ type: 'DB_UPDATED', at: Date.now() });
    } catch {
      // ignore broadcast errors
    }
  }
}

export function resetMemoryHistoryDbForTests(): void {
  memFallback.events.clear();
  memFallback.metadata.clear();
  memFallback.runs.clear();
  memFallback.jobs.clear();
  memFallback.cache.clear();
  memFallback.checkpoints.clear();
  mirrorsCleanedThisSession = false;
  invalidateHistoryReadCache();
  personalizationCacheByScope.clear();
}

export function openLocalHistoryDB(): Promise<IDBDatabase | null> {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (dbInstancePromise) return dbInstancePromise;

  dbInstancePromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const tx = req.transaction;
        if (!db.objectStoreNames.contains(STORE_WATCH_EVENTS)) {
          const store = db.createObjectStore(STORE_WATCH_EVENTS, { keyPath: 'eventId' });
          store.createIndex('videoId', 'videoId', { unique: false });
          store.createIndex('watchedAtMs', 'watchedAtMs', { unique: false });
          store.createIndex('channelId', 'channelId', { unique: false });
          store.createIndex('availability', 'availability', { unique: false });
          store.createIndex('source', 'source', { unique: false });
          store.createIndex('recoveryRunId', 'recoveryRunId', { unique: false });
          store.createIndex('accountKey', 'accountKey', { unique: false });
        } else if (tx) {
          const store = tx.objectStore(STORE_WATCH_EVENTS);
          if (!store.indexNames.contains('accountKey')) {
            store.createIndex('accountKey', 'accountKey', { unique: false });
          }
        }
        if (!db.objectStoreNames.contains(STORE_VIDEO_METADATA)) {
          db.createObjectStore(STORE_VIDEO_METADATA, { keyPath: 'videoId' });
        }
        if (!db.objectStoreNames.contains(STORE_RECOVERY_RUNS)) {
          db.createObjectStore(STORE_RECOVERY_RUNS, { keyPath: 'runId' });
        }
        if (!db.objectStoreNames.contains(STORE_IMPORT_JOBS)) {
          db.createObjectStore(STORE_IMPORT_JOBS, { keyPath: 'jobId' });
        }
        if (!db.objectStoreNames.contains(STORE_METADATA_CACHE)) {
          db.createObjectStore(STORE_METADATA_CACHE, { keyPath: 'cacheKey' });
        }
        if (!db.objectStoreNames.contains(STORE_ACCOUNT_CHECKPOINTS)) {
          db.createObjectStore(STORE_ACCOUNT_CHECKPOINTS, { keyPath: 'accountKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbInstancePromise = null;
        resolve(null);
      };
    } catch {
      dbInstancePromise = null;
      resolve(null);
    }
  });

  return dbInstancePromise;
}

function stableHashHex(input: string): string {
  // Deterministic 64-bit FNV-1a hex hash (fast, browser-native, synchronous)
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function extractRawYouTubeId(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    if (host.includes('google.') && u.pathname.startsWith('/url')) {
      const target = u.searchParams.get('q') || u.searchParams.get('url');
      if (target) return extractRawYouTubeId(target);
    }
    if (!host.includes('youtube.com') && !host.includes('youtu.be')) return '';
    if (u.pathname.startsWith('/attribution_link')) {
      const inner = u.searchParams.get('u');
      if (inner) return extractRawYouTubeId(`https://www.youtube.com${inner}`);
    }
    const v = u.searchParams.get('v')?.trim();
    if (v && v.length >= 6 && v.length <= 20) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    if (host.includes('youtu.be') && parts[0]?.length >= 6) return parts[0];
    if (
      parts.length >= 2 &&
      ['shorts', 'live', 'embed', 'v'].includes(parts[0]) &&
      parts[1]?.length >= 6
    ) {
      return parts[1];
    }
  } catch {
    // ignore
  }
  return '';
}

export function detectAvailabilityStatus(
  _sourceId: string,
  title: string,
  explicit?: string,
): VideoAvailability {
  const exp = (explicit || '').trim().toLowerCase();
  if (exp === 'deleted' || exp === 'private' || exp === 'unavailable' || exp === 'available') {
    return exp;
  }
  const t = (title || '').trim().toLowerCase();
  if (!t) return 'available';
  if (
    t === '[deleted video]' ||
    t === 'deleted video' ||
    t.includes('[deleted video]') ||
    t.includes('this video has been deleted') ||
    t.includes('watched a deleted video')
  ) {
    return 'deleted';
  }
  if (
    t === '[private video]' ||
    t === 'private video' ||
    t.includes('[private video]') ||
    t.includes('this video is private') ||
    t.includes('watched a private video')
  ) {
    return 'private';
  }
  if (
    t === '[unavailable video]' ||
    t === 'unavailable video' ||
    t === 'video unavailable' ||
    t === 'unavailable' ||
    t.includes('[unavailable video]') ||
    t.includes('this video is unavailable') ||
    t.includes('this video is no longer available') ||
    t.includes('watched a video that has been removed') ||
    t.includes('a video that has been removed') ||
    t.includes('video has been removed by the uploader')
  ) {
    return 'unavailable';
  }
  return 'available';
}

export function normalizeHistoryEvent(
  raw: RawHistoryEventInput,
  fallbackSource: string = 'recovery_json',
  referenceDate: Date = new Date(),
): LocalWatchEvent | null {
  const vUrl = (raw.videoUrl || raw.url || '').trim();
  const rawSourceId =
    (raw.sourceId || '').trim().replace(/^yt_/, '') ||
    (raw.videoId || '').trim().replace(/^yt_/, '') ||
    extractRawYouTubeId(vUrl);
  const rawTitle = (raw.title || '').trim();
  const availability = detectAvailabilityStatus(rawSourceId, rawTitle, raw.availability);

  if (!rawSourceId && availability === 'available') {
    return null;
  }

  const title =
    rawTitle ||
    (availability === 'deleted'
      ? '[Deleted video]'
      : availability === 'private'
      ? '[Private video]'
      : '[Unavailable video]');

  const sourceId = rawSourceId || `missing_${stableHashHex(`${availability}|${title}|${raw.dateLabel || ''}|${raw.eventKey || raw.eventId || ''}`)}`;

  const parsedDate = parseYouTubeDate(raw.watchedAt, raw.dateLabel, referenceDate);
  let precision: TimestampPrecision = parsedDate.precision;
  if (raw.timestampPrecision === 'exact' && parsedDate.precision === 'exact') {
    precision = 'exact';
  } else if (raw.timestampPrecision === 'date' && parsedDate.iso) {
    precision = 'date';
  } else if (raw.timestampPrecision === 'section' && !parsedDate.iso) {
    precision = 'section';
  }

  const source = (raw.source || fallbackSource || 'recovery_json').trim();
  const explicitKey = (raw.eventId || raw.eventKey || raw.watchSessionId || '').trim();
  const isOwn = (raw.videoId || '').startsWith('own_');
  const videoId = isOwn
    ? (raw.videoId || '').trim()
    : sourceId.startsWith('yt_')
    ? sourceId
    : `yt_${sourceId}`;
  const isMissing = !isOwn && sourceId.startsWith('missing_');
  const videoUrl = isOwn
    ? vUrl
    : vUrl || (isMissing ? '' : `https://www.youtube.com/watch?v=${sourceId}`);
  const thumbnailUrl =
    (raw.thumbnailUrl || '').trim() ||
    (!isOwn && !isMissing ? `https://i.ytimg.com/vi/${sourceId}/hqdefault.jpg` : '');
  const eventId = explicitKey
    ? `evt_${stableHashHex(`${source}|exp|${explicitKey}`)}`
    : `evt_${stableHashHex(`${source}|${videoId}|${parsedDate.iso || ''}|${parsedDate.label}|${raw.positionIndex ?? ''}|${availability}`)}`;

  const durationText = (raw.durationText || '').trim();
  const durationSeconds =
    typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0
      ? Math.floor(raw.durationSeconds)
      : parseDurationTextToSeconds(durationText);

  const channelUrl = (raw.channelUrl || '').trim();
  const channelName = (raw.channelName || raw.channel || '').trim();
  let channelId = (raw.channelId || '').trim();
  if (!channelId && channelUrl) {
    const m = /\/channel\/(UC[A-Za-z0-9_-]+)/.exec(channelUrl);
    if (m) channelId = `yt_${m[1]}`;
  }
  const hasRealTitle = Boolean(title && !title.startsWith('[') && !title.startsWith('YouTube video ('));
  const rawMeta = (raw.metadataStatus || '').trim().toLowerCase();
  const metadataStatus: HistoryMetadataStatus =
    rawMeta === 'complete' || rawMeta === 'resolved'
      ? 'complete'
      : rawMeta === 'partial'
      ? 'partial'
      : rawMeta === 'unavailable'
      ? 'unavailable'
      : rawMeta === 'pending' || rawMeta === 'failed'
      ? 'pending'
      : availability !== 'available'
      ? 'unavailable'
      : hasRealTitle && channelName && thumbnailUrl && durationSeconds > 0
      ? 'complete'
      : hasRealTitle && (channelName || thumbnailUrl)
      ? 'partial'
      : 'pending';
  const defaultWatchSource =
    raw.watchSource ||
    (source === 'tubeplus'
      ? raw.isShort || videoUrl.includes('/shorts/')
        ? 'tubeplus_shorts'
        : 'tubeplus_player'
      : source === 'chrome_extension'
      ? 'legacy_chrome_extension'
      : source);
  const defaultRecoverySource =
    raw.recoverySource ||
    (source === 'tubeplus'
      ? 'tubeplus_playback'
      : source === 'tubeplus_account'
      ? 'tubeplus_account_api'
      : source === 'google_data_portability'
      ? 'google_data_portability'
      : source === 'google_takeout'
      ? 'google_takeout_fallback'
      : source);

  return {
    eventId,
    videoId,
    sourceId,
    videoUrl,
    title,
    originalTitle: (raw.originalTitle || '').trim() || undefined,
    thumbnailUrl,
    channelName,
    channelId,
    channelUrl,
    channelAvatar: (raw.channelAvatar || '').trim(),
    playlistId: (raw.playlistId || '').trim() || undefined,
    playlistTitle: (raw.playlistTitle || '').trim() || undefined,
    durationSeconds,
    durationText,
    watchedAt: parsedDate.iso,
    watchedAtMs: parsedDate.ms ?? 0,
    lastWatchedAt: raw.lastWatchedAt ?? parsedDate.iso,
    dateLabel: parsedDate.label || (raw.dateLabel || '').trim(),
    timestampPrecision: precision,
    availability,
    source,
    watchSource: defaultWatchSource,
    recoverySource: defaultRecoverySource,
    metadataStatus: metadataStatus as HistoryMetadataStatus,
    duplicateStatus: raw.duplicateStatus || 'unique',
    positionSeconds: raw.positionSeconds,
    watchDurationSeconds: raw.watchDurationSeconds,
    completionPercent: raw.completionPercent,
    completed: raw.completed,
    watchSessionId: raw.watchSessionId,
    accountKey: (raw.accountKey || '').trim() || undefined,
    recoveryRunId: raw.recoveryRunId,
    positionIndex: raw.positionIndex,
    importedAt: raw.importedAt || new Date().toISOString(),
    isShort: Boolean(raw.isShort || videoUrl.includes('/shorts/')),
  };
}

function getAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function putBatchInStore<T>(db: IDBDatabase, storeName: string, items: T[]): Promise<void> {
  if (!items.length) return Promise.resolve();
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error(`Failed writing batch to ${storeName}`));
    } catch (err) {
      reject(err);
    }
  });
}

function localDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function precisionRank(p?: string): number {
  if (p === 'exact') return 3;
  if (p === 'date') return 2;
  if (p === 'section') return 1;
  return 0;
}

function getRecordsByIds(db: IDBDatabase, storeName: string, ids: string[]): Promise<Map<string, LocalWatchEvent>> {
  const map = new Map<string, LocalWatchEvent>();
  if (!ids.length) return Promise.resolve(map);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) map.set(id, req.result as LocalWatchEvent);
        };
      }
      tx.oncomplete = () => resolve(map);
      tx.onerror = () => resolve(map);
    } catch {
      resolve(map);
    }
  });
}

function getRecoveryRunById(runId: string): Promise<LocalRecoveryRunRecord | null> {
  return openLocalHistoryDB().then((db) => {
    if (!db) return memFallback.runs.get(runId) || null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_RECOVERY_RUNS, 'readonly');
        const req = tx.objectStore(STORE_RECOVERY_RUNS).get(runId);
        req.onsuccess = () => resolve((req.result as LocalRecoveryRunRecord) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

function getExactChromeWatchCountsByDay(db: IDBDatabase | null): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const tally = (rows: LocalWatchEvent[]) => {
    for (const ev of rows) {
      if (
        ev.source === 'chrome_extension' &&
        ev.timestampPrecision === 'exact' &&
        ev.watchedAtMs > 0 &&
        ev.videoId &&
        !ev.sourceId.startsWith('missing_')
      ) {
        const k = `${ev.accountKey || ''}::${ev.videoId}::${localDayKey(ev.watchedAtMs)}`;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
    return counts;
  };
  if (!db) return Promise.resolve(tally(Array.from(memFallback.events.values())));
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_WATCH_EVENTS, 'readonly');
      const idx = tx.objectStore(STORE_WATCH_EVENTS).index('source');
      const req = idx.getAll('chrome_extension');
      req.onsuccess = () => resolve(tally(Array.isArray(req.result) ? (req.result as LocalWatchEvent[]) : []));
      req.onerror = () => resolve(counts);
    } catch {
      resolve(counts);
    }
  });
}

function mergeHydratedEvent(prev: LocalWatchEvent, incoming: LocalWatchEvent): LocalWatchEvent | null {
  const prevTitleMissing = !prev.title || prev.title.startsWith('[') || prev.title.startsWith('YouTube video (');
  const nextTitleBetter = Boolean(incoming.title && !incoming.title.startsWith('[') && !incoming.title.startsWith('YouTube video ('));
  const nextTitle = prevTitleMissing && nextTitleBetter ? incoming.title : prev.title;
  const nextThumb = prev.thumbnailUrl || incoming.thumbnailUrl;
  const nextChannel = prev.channelName || incoming.channelName;
  const nextChannelId = prev.channelId || incoming.channelId;
  const nextChannelUrl = prev.channelUrl || incoming.channelUrl;
  const nextAvatar = prev.channelAvatar || incoming.channelAvatar;
  const nextDur = prev.durationSeconds || incoming.durationSeconds;
  const nextDurText = prev.durationText || incoming.durationText;
  const nextShort = prev.isShort || incoming.isShort;
  const nextAccount = prev.accountKey || incoming.accountKey;
  const incomingBetterTime =
    incoming.watchedAtMs > 0 && precisionRank(incoming.timestampPrecision) > precisionRank(prev.timestampPrecision);
  const nextWatchedAt = incomingBetterTime ? incoming.watchedAt : prev.watchedAt;
  const nextWatchedAtMs = incomingBetterTime ? incoming.watchedAtMs : prev.watchedAtMs;
  const nextPrecision = incomingBetterTime ? incoming.timestampPrecision : prev.timestampPrecision;

  const changed =
    nextTitle !== prev.title ||
    nextThumb !== prev.thumbnailUrl ||
    nextChannel !== prev.channelName ||
    nextChannelId !== prev.channelId ||
    nextChannelUrl !== prev.channelUrl ||
    nextAvatar !== prev.channelAvatar ||
    nextDur !== prev.durationSeconds ||
    nextDurText !== prev.durationText ||
    nextShort !== prev.isShort ||
    nextAccount !== prev.accountKey ||
    nextWatchedAt !== prev.watchedAt ||
    nextPrecision !== prev.timestampPrecision;

  if (!changed) return null;
  return {
    ...prev,
    title: nextTitle,
    thumbnailUrl: nextThumb,
    channelName: nextChannel,
    channelId: nextChannelId,
    channelUrl: nextChannelUrl,
    channelAvatar: nextAvatar,
    durationSeconds: nextDur,
    durationText: nextDurText,
    isShort: nextShort,
    accountKey: nextAccount,
    watchedAt: nextWatchedAt,
    watchedAtMs: nextWatchedAtMs,
    timestampPrecision: nextPrecision,
  };
}

export async function upsertWatchEventsBatch(
  rawEvents: RawHistoryEventInput[],
  opts: {
    source?: string;
    runId?: string;
    jobId?: string;
    filename?: string;
    accountKey?: string;
    coverageStatus?: string;
    discoveredCount?: number;
    lastCheckpoint?: string;
    status?: LocalRecoveryRunRecord['status'];
    error?: string | null;
    onProgress?: (done: number, total: number) => void;
    chunkSize?: number;
    sharedExistingIds?: Set<string>;
    skipEventEmit?: boolean;
  } = {},
): Promise<{
  added: number;
  updated: number;
  duplicatesSkipped: number;
  failed: number;
  totalProcessed: number;
  runId: string;
}> {
  const source = opts.source || 'recovery_json';
  const runId = opts.runId || `local_${Date.now().toString(36)}`;
  const chunkSize = Math.max(50, Math.min(1000, opts.chunkSize || 250));
  const nowIso = new Date().toISOString();

  const db = await openLocalHistoryDB();
  let existingIds: Set<string>;
  if (opts.sharedExistingIds) {
    existingIds = opts.sharedExistingIds;
  } else {
    existingIds = new Set<string>();
    if (db) {
      const existingKeys = await new Promise<string[]>((resolve) => {
        try {
          const tx = db.transaction(STORE_WATCH_EVENTS, 'readonly');
          const req = tx.objectStore(STORE_WATCH_EVENTS).getAllKeys();
          req.onsuccess = () => resolve((req.result || []).map(String));
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
      for (const k of existingKeys) existingIds.add(k);
    } else {
      for (const k of memFallback.events.keys()) existingIds.add(k);
    }
  }

  // Only load exact watch:: counts when batch contains hist:: date-only entries
  const hasHistDateOnly = rawEvents.some(
    (r) =>
      typeof r?.eventKey === 'string' &&
      r.eventKey.startsWith('hist::') &&
      r.timestampPrecision !== 'exact',
  );
  const exactWatchBudget = hasHistDateOnly ? await getExactChromeWatchCountsByDay(db) : new Map<string, number>();

  // When mirroring TubePlus account/legacy records, load existing tubeplus rows once so
  // repeated heartbeats / "Check now" clicks update in place instead of creating duplicates.
  const hasTubePlusMirrors = rawEvents.some(
    (r) =>
      (r.source || source) === 'tubeplus' &&
      (r.recoverySource === 'tubeplus_account_api' || r.recoverySource === 'local_indexeddb_migration'),
  );
  const existingTpByUserVideo = new Map<string, LocalWatchEvent>();
  if (hasTubePlusMirrors) {
    const existingAll = db
      ? await new Promise<LocalWatchEvent[]>((resolve) => {
          try {
            const tx = db.transaction(STORE_WATCH_EVENTS, 'readonly');
            const req = tx.objectStore(STORE_WATCH_EVENTS).index('source').getAll('tubeplus');
            req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as LocalWatchEvent[]) : []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        })
      : Array.from(memFallback.events.values()).filter((e) => e.source === 'tubeplus');
    for (const ev of existingAll) {
      if (!ev.videoId) continue;
      const uKey = `${userScopePrefix(ev.accountKey)}::${ev.videoId}`;
      const prev = existingTpByUserVideo.get(uKey);
      if (!prev) {
        existingTpByUserVideo.set(uKey, ev);
      } else {
        // Prefer live playback session over mirror, otherwise newest timestamp
        const prevIsLive = prev.recoverySource === 'tubeplus_playback';
        const curIsLive = ev.recoverySource === 'tubeplus_playback';
        if ((curIsLive && !prevIsLive) || (curIsLive === prevIsLive && effectiveEventMs(ev) > effectiveEventMs(prev))) {
          existingTpByUserVideo.set(uKey, ev);
        }
      }
    }
  }

  let added = 0;
  let updated = 0;
  let duplicatesSkipped = 0;
  let failed = 0;
  let earliestMs = Infinity;
  let latestMs = -Infinity;
  const toInsert: LocalWatchEvent[] = [];
  const toInsertById = new Map<string, LocalWatchEvent>();
  const collidingIncoming: LocalWatchEvent[] = [];
  const mirrorMergedUpdates = new Map<string, LocalWatchEvent>();
  const metaMap = new Map<string, LocalVideoMetadata>();

  for (let i = 0; i < rawEvents.length; i++) {
    const raw = rawEvents[i];
    const norm = normalizeHistoryEvent(
      { ...raw, recoveryRunId: raw.recoveryRunId || runId, accountKey: raw.accountKey || opts.accountKey },
      source,
    );
    if (!norm) {
      failed++;
      continue;
    }

    if (norm.watchedAtMs > 0) {
      if (norm.watchedAtMs < earliestMs) earliestMs = norm.watchedAtMs;
      if (norm.watchedAtMs > latestMs) latestMs = norm.watchedAtMs;
    }

    // Same-day cross-source reconciliation: if live watch:: capture already recorded this exact
    // watch, don't create a duplicate date-only card from a subsequent history page scan.
    if (
      !existingIds.has(norm.eventId) &&
      typeof raw.eventKey === 'string' &&
      raw.eventKey.startsWith('hist::') &&
      norm.timestampPrecision === 'date' &&
      norm.watchedAtMs > 0 &&
      !norm.sourceId.startsWith('missing_')
    ) {
      const dayKey = `${norm.accountKey || ''}::${norm.videoId}::${localDayKey(norm.watchedAtMs)}`;
      const remaining = exactWatchBudget.get(dayKey) || 0;
      if (remaining > 0) {
        exactWatchBudget.set(dayKey, remaining - 1);
        duplicatesSkipped++;
        continue;
      }
    }

    // Reconcile TubePlus account/legacy mirror events into any existing tubeplus row for the same (user, videoId)
    if (isTubePlusMirrorEvent(norm) && norm.videoId) {
      const uKey = `${userScopePrefix(norm.accountKey)}::${norm.videoId}`;
      const existingSame = existingTpByUserVideo.get(uKey);
      if (existingSame) {
        duplicatesSkipped++;
        const nextPos = Math.max(existingSame.positionSeconds || 0, norm.positionSeconds || 0);
        const nextWatchDur = Math.max(existingSame.watchDurationSeconds || 0, norm.watchDurationSeconds || 0);
        const nextPct = Math.max(existingSame.completionPercent || 0, norm.completionPercent || 0);
        const nextDone = Boolean(existingSame.completed || norm.completed);
        const incomingLastMs = norm.lastWatchedAt ? Date.parse(norm.lastWatchedAt) || 0 : norm.watchedAtMs;
        const prevLastMs = existingSame.lastWatchedAt ? Date.parse(existingSame.lastWatchedAt) || 0 : existingSame.watchedAtMs;
        const nextLastIso = incomingLastMs > prevLastMs ? norm.lastWatchedAt || norm.watchedAt : existingSame.lastWatchedAt;
        const nextTitle =
          existingSame.title && !existingSame.title.startsWith('[') && existingSame.title !== 'Saved video'
            ? existingSame.title
            : norm.title;
        const nextThumb = existingSame.thumbnailUrl || norm.thumbnailUrl;
        const nextChannel = existingSame.channelName || norm.channelName;
        const nextDur = existingSame.durationSeconds || norm.durationSeconds;
        const changed =
          nextPos !== (existingSame.positionSeconds || 0) ||
          nextWatchDur !== (existingSame.watchDurationSeconds || 0) ||
          nextPct !== (existingSame.completionPercent || 0) ||
          nextDone !== Boolean(existingSame.completed) ||
          nextLastIso !== existingSame.lastWatchedAt ||
          nextTitle !== existingSame.title ||
          nextThumb !== existingSame.thumbnailUrl ||
          nextChannel !== existingSame.channelName ||
          nextDur !== existingSame.durationSeconds;
        if (changed) {
          const merged: LocalWatchEvent = {
            ...existingSame,
            title: nextTitle,
            thumbnailUrl: nextThumb,
            channelName: nextChannel,
            durationSeconds: nextDur,
            positionSeconds: nextPos,
            watchDurationSeconds: nextWatchDur,
            completionPercent: nextPct,
            completed: nextDone,
            lastWatchedAt: nextLastIso,
          };
          existingTpByUserVideo.set(uKey, merged);
          if (toInsertById.has(merged.eventId)) {
            Object.assign(toInsertById.get(merged.eventId)!, merged);
          } else {
            mirrorMergedUpdates.set(merged.eventId, merged);
          }
          updated++;
        }
        continue;
      }
      existingTpByUserVideo.set(uKey, norm);
    }

    if (existingIds.has(norm.eventId)) {
      duplicatesSkipped++;
      const inBatch = toInsertById.get(norm.eventId);
      if (inBatch) {
        const merged = mergeHydratedEvent(inBatch, norm);
        if (merged) {
          Object.assign(inBatch, merged);
          updated++;
        }
      } else {
        collidingIncoming.push(norm);
      }
      continue;
    }

    existingIds.add(norm.eventId);
    toInsert.push(norm);
    toInsertById.set(norm.eventId, norm);
    added++;

    if (norm.availability === 'available' && !norm.sourceId.startsWith('missing_')) {
      metaMap.set(norm.videoId, {
        videoId: norm.videoId,
        sourceId: norm.sourceId,
        title: norm.title,
        thumbnailUrl: norm.thumbnailUrl,
        channelName: norm.channelName || undefined,
        channelId: norm.channelId || undefined,
        channelUrl: norm.channelUrl || undefined,
        channelAvatar: norm.channelAvatar || undefined,
        durationSeconds: norm.durationSeconds || undefined,
        durationText: norm.durationText || undefined,
        isShort: norm.isShort,
        availability: norm.availability,
        updatedAt: nowIso,
      });
    }
  }

  // Merge improved metadata into already-stored records on dedup hit
  const toUpdate: LocalWatchEvent[] = [];
  if (collidingIncoming.length > 0) {
    const collidingIds = Array.from(new Set(collidingIncoming.map((e) => e.eventId)));
    const existingMap = db
      ? await getRecordsByIds(db, STORE_WATCH_EVENTS, collidingIds)
      : new Map<string, LocalWatchEvent>(
          collidingIds
            .map((id) => [id, memFallback.events.get(id)] as const)
            .filter((pair): pair is [string, LocalWatchEvent] => Boolean(pair[1])),
        );
    for (const incoming of collidingIncoming) {
      const prev = existingMap.get(incoming.eventId);
      if (!prev) continue;
      const merged = mergeHydratedEvent(prev, incoming);
      if (merged) {
        existingMap.set(incoming.eventId, merged);
        toUpdate.push(merged);
        updated++;
      }
    }
  }

  const allWrites =
    toUpdate.length > 0 || mirrorMergedUpdates.size > 0
      ? [...toInsert, ...toUpdate, ...Array.from(mirrorMergedUpdates.values())]
      : toInsert;
  if (db) {
    for (let i = 0; i < allWrites.length; i += chunkSize) {
      const slice = allWrites.slice(i, i + chunkSize);
      await putBatchInStore(db, STORE_WATCH_EVENTS, slice);
      opts.onProgress?.(Math.min(i + slice.length, allWrites.length), allWrites.length);
    }
    const metaList = Array.from(metaMap.values());
    if (metaList.length > 0) {
      await putBatchInStore(db, STORE_VIDEO_METADATA, metaList);
    }
  } else {
    for (const ev of allWrites) memFallback.events.set(ev.eventId, ev);
    for (const [k, m] of metaMap) memFallback.metadata.set(k, m);
    opts.onProgress?.(allWrites.length, allWrites.length);
  }

  const prevRun = await getRecoveryRunById(runId);
  const batchOldest = Number.isFinite(earliestMs) ? new Date(earliestMs).toISOString() : null;
  const batchNewest = Number.isFinite(latestMs) ? new Date(latestMs).toISOString() : null;
  const mergedOldest =
    prevRun?.oldestWatchedAt && batchOldest
      ? Date.parse(prevRun.oldestWatchedAt) <= Date.parse(batchOldest)
        ? prevRun.oldestWatchedAt
        : batchOldest
      : prevRun?.oldestWatchedAt || batchOldest;
  const mergedNewest =
    prevRun?.newestWatchedAt && batchNewest
      ? Date.parse(prevRun.newestWatchedAt) >= Date.parse(batchNewest)
        ? prevRun.newestWatchedAt
        : batchNewest
      : prevRun?.newestWatchedAt || batchNewest;

  const derivedStatus =
    opts.status ||
    (opts.coverageStatus === 'partial' ? 'in_progress' : 'completed');
  const totalImported = (prevRun?.importedCount || 0) + added;
  const totalDup = (prevRun?.duplicatesSkipped || 0) + duplicatesSkipped;
  const totalFailed = (prevRun?.failedCount || 0) + failed;

  const runRec: LocalRecoveryRunRecord = {
    runId,
    source,
    accountKey: opts.accountKey || prevRun?.accountKey,
    status: derivedStatus,
    coverageStatus: opts.coverageStatus || prevRun?.coverageStatus || (derivedStatus === 'completed' ? 'accessible_complete' : 'partial'),
    startedAt: prevRun?.startedAt || nowIso,
    updatedAt: nowIso,
    completedAt: derivedStatus === 'completed' ? nowIso : prevRun?.completedAt,
    lastCheckpoint: opts.lastCheckpoint || `imported:${totalImported}`,
    discoveredCount:
      opts.discoveredCount !== undefined
        ? Math.max(opts.discoveredCount, prevRun?.discoveredCount || 0, totalImported)
        : Math.max(prevRun?.discoveredCount || 0, totalImported),
    importedCount: totalImported,
    duplicatesSkipped: totalDup,
    failedCount: totalFailed,
    oldestWatchedAt: mergedOldest,
    newestWatchedAt: mergedNewest,
    error: opts.error !== undefined ? opts.error : prevRun?.error ?? null,
  };
  await saveRecoveryRun(runRec);

  if (opts.jobId || opts.filename) {
    await saveImportJob({
      jobId: opts.jobId || `job_${Date.now().toString(36)}`,
      source,
      filename: opts.filename,
      status: 'completed',
      totalRecords: rawEvents.length,
      importedRecords: added,
      duplicatesSkipped,
      failedRecords: failed,
      startedAt: nowIso,
      updatedAt: nowIso,
      completedAt: nowIso,
    });
  }

  if (added > 0 || updated > 0) {
    invalidateHistoryReadCache();
    if (!opts.skipEventEmit) {
      emitHistoryDbUpdated();
    }
  }
  return { added, updated, duplicatesSkipped, failed, totalProcessed: rawEvents.length, runId };
}

export async function loadAllExistingEventIdSet(): Promise<Set<string>> {
  const set = new Set<string>();
  const db = await openLocalHistoryDB();
  if (db) {
    const keys = await new Promise<string[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_WATCH_EVENTS, 'readonly');
        const req = tx.objectStore(STORE_WATCH_EVENTS).getAllKeys();
        req.onsuccess = () => resolve((req.result || []).map(String));
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const k of keys) set.add(k);
  } else {
    for (const k of memFallback.events.keys()) set.add(k);
  }
  return set;
}

export function notifyHistoryDbUpdated(): void {
  invalidateHistoryReadCache();
  emitHistoryDbUpdated();
}

export async function getLatestWatchProgressForVideo(
  videoId: string,
  accountKey?: string,
): Promise<{
  positionSeconds: number;
  durationSeconds: number;
  completionPercent: number;
  completed: boolean;
  watchedAt: string;
} | null> {
  if (!videoId) return null;
  const normId = videoId.startsWith('own_') ? videoId : `yt_${videoId.replace(/^yt_/, '')}`;
  const all = await getAllWatchEvents();
  let best: LocalWatchEvent | null = null;
  let bestMs = 0;
  for (const ev of all) {
    if (ev.videoId !== videoId && ev.videoId !== normId) continue;
    if (accountKey && accountKey !== 'guest' && ev.accountKey && !accountsShareUser(ev.accountKey, accountKey)) {
      continue;
    }
    const ms = effectiveEventMs(ev);
    if (!best || ms > bestMs || (ms === bestMs && (ev.positionSeconds || 0) > (best.positionSeconds || 0))) {
      best = ev;
      bestMs = ms;
    }
  }
  if (!best) return null;
  return {
    positionSeconds: best.positionSeconds || 0,
    durationSeconds: best.durationSeconds || 0,
    completionPercent: best.completionPercent || 0,
    completed: Boolean(best.completed),
    watchedAt: best.lastWatchedAt || best.watchedAt || '',
  };
}

export async function saveRecoveryRun(run: LocalRecoveryRunRecord): Promise<void> {
  const db = await openLocalHistoryDB();
  if (db) {
    await putBatchInStore(db, STORE_RECOVERY_RUNS, [run]);
  } else {
    memFallback.runs.set(run.runId, run);
  }
}

export async function saveImportJob(job: LocalImportJobRecord): Promise<void> {
  const db = await openLocalHistoryDB();
  if (db) {
    await putBatchInStore(db, STORE_IMPORT_JOBS, [job]);
  } else {
    memFallback.jobs.set(job.jobId, job);
  }
}

export async function getAllWatchEvents(): Promise<LocalWatchEvent[]> {
  if (cachedEventsList) return cachedEventsList;
  const db = await openLocalHistoryDB();
  const raw = db
    ? await getAllFromStore<LocalWatchEvent>(db, STORE_WATCH_EVENTS)
    : Array.from(memFallback.events.values());

  // Automatically guard/repair any legacy year-2001 V8-bug timestamps on read
  const normalized = raw.map((ev) => {
    if (ev.watchedAt && ev.watchedAt.startsWith('2001-')) {
      const fixed = parseYouTubeDate(null, ev.dateLabel);
      return {
        ...ev,
        watchedAt: fixed.iso,
        watchedAtMs: fixed.ms ?? 0,
        timestampPrecision: fixed.precision,
      };
    }
    return ev;
  });

  // One-time cleanup of redundant TubePlus account/legacy mirror duplicates generated by older builds
  if (!mirrorsCleanedThisSession) {
    mirrorsCleanedThisSession = true;
    const liveKeys = new Set<string>();
    const byUserVideoMirror = new Map<string, LocalWatchEvent>();
    const toDeleteIds: string[] = [];
    const toPutUpdates: LocalWatchEvent[] = [];

    for (const ev of normalized) {
      if (ev.source === 'tubeplus' && ev.recoverySource === 'tubeplus_playback' && ev.videoId) {
        liveKeys.add(`${userScopePrefix(ev.accountKey)}::${ev.videoId}`);
      }
    }
    const kept: LocalWatchEvent[] = [];
    for (const ev of normalized) {
      if (isTubePlusMirrorEvent(ev) && ev.videoId) {
        const uKey = `${userScopePrefix(ev.accountKey)}::${ev.videoId}`;
        if (liveKeys.has(uKey)) {
          toDeleteIds.push(ev.eventId);
          continue;
        }
        const prev = byUserVideoMirror.get(uKey);
        if (prev) {
          const merged: LocalWatchEvent = {
            ...prev,
            title: prev.title && !prev.title.startsWith('[') && prev.title !== 'Saved video' ? prev.title : ev.title,
            thumbnailUrl: prev.thumbnailUrl || ev.thumbnailUrl,
            channelName: prev.channelName || ev.channelName,
            durationSeconds: prev.durationSeconds || ev.durationSeconds,
            positionSeconds: Math.max(prev.positionSeconds || 0, ev.positionSeconds || 0),
            watchDurationSeconds: Math.max(prev.watchDurationSeconds || 0, ev.watchDurationSeconds || 0),
            completionPercent: Math.max(prev.completionPercent || 0, ev.completionPercent || 0),
            completed: Boolean(prev.completed || ev.completed),
            lastWatchedAt:
              effectiveEventMs(ev) > effectiveEventMs(prev) ? ev.lastWatchedAt || ev.watchedAt : prev.lastWatchedAt,
            watchedAtMs: Math.max(prev.watchedAtMs, ev.watchedAtMs),
          };
          byUserVideoMirror.set(uKey, merged);
          toDeleteIds.push(ev.eventId);
          toPutUpdates.push(merged);
          continue;
        }
        byUserVideoMirror.set(uKey, ev);
      }
      kept.push(ev);
    }

    if (toDeleteIds.length > 0) {
      const updatedMap = new Map(toPutUpdates.map((u) => [u.eventId, u]));
      const cleanedList = kept.map((ev) => updatedMap.get(ev.eventId) || ev);
      if (db) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_WATCH_EVENTS, 'readwrite');
            const store = tx.objectStore(STORE_WATCH_EVENTS);
            for (const id of toDeleteIds) store.delete(id);
            for (const u of toPutUpdates) store.put(u);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      } else {
        for (const id of toDeleteIds) memFallback.events.delete(id);
        for (const u of toPutUpdates) memFallback.events.set(u.eventId, u);
      }
      cachedEventsList = cleanedList;
      return cleanedList;
    }
  }

  cachedEventsList = normalized;
  return normalized;
}

export async function queryLocalHistory(
  opts: LocalHistoryQueryOptions = {},
): Promise<LocalHistoryQueryResult> {
  const all = await getAllWatchEvents();
  const totalEvents = all.length;
  const q = (opts.q || '').trim().toLowerCase();
  const avail = opts.availability || 'all';
  const src = opts.source || 'all';
  const ch = (opts.channel || 'all').trim().toLowerCase();
  const kind = opts.type || 'all';
  const dateGroup = opts.dateGroup || 'all';
  const acct = opts.accountKey || 'all';
  const uniqueOnly = Boolean(opts.uniqueOnly);
  const sortMode = opts.sort || 'newest';
  const offset = Math.max(0, opts.offset || 0);
  const limit = Math.max(1, Math.min(500, opts.limit || 60));

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 7 * 86_400_000;
  const startMonth = startToday - 30 * 86_400_000;

  const filtered = all.filter((ev) => {
    if (avail !== 'all' && ev.availability !== avail) return false;
    if (src !== 'all' && ev.source !== src) return false;
    if (acct !== 'all') {
      const evAcct = ev.accountKey || '';
      if (acct === 'guest') {
        if (evAcct && evAcct !== 'guest') return false;
      } else if (!evAcct || !accountsShareUser(evAcct, acct)) {
        return false;
      }
    }
    if (ch && ch !== 'all' && (ev.channelName || '').trim().toLowerCase() !== ch) return false;
    if (kind === 'shorts' && !ev.isShort) return false;
    if (kind === 'videos' && ev.isShort) return false;
    if (dateGroup !== 'all') {
      const ms = effectiveEventMs(ev);
      if (ms <= 0) return dateGroup === 'older';
      if (dateGroup === 'today' && ms < startToday) return false;
      if (dateGroup === 'yesterday' && (ms < startYesterday || ms >= startToday)) return false;
      if (dateGroup === 'week' && ms < startWeek) return false;
      if (dateGroup === 'month' && ms < startMonth) return false;
      if (dateGroup === 'older' && ms >= startMonth) return false;
    }
    if (q) {
      const hitTitle = ev.title.toLowerCase().includes(q);
      const hitCh = ev.channelName.toLowerCase().includes(q);
      const hitId = ev.videoId.toLowerCase().includes(q) || ev.sourceId.toLowerCase().includes(q);
      const hitDate = ev.dateLabel.toLowerCase().includes(q) || (ev.watchedAt || '').toLowerCase().includes(q);
      if (!hitTitle && !hitCh && !hitId && !hitDate) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const aMs = effectiveEventMs(a);
    const bMs = effectiveEventMs(b);
    const aHas = aMs > 0;
    const bHas = bMs > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aMs !== bMs) {
      return sortMode === 'oldest' ? aMs - bMs : bMs - aMs;
    }
    return (a.positionIndex ?? 0) - (b.positionIndex ?? 0);
  });

  let finalRows = filtered;
  if (uniqueOnly) {
    const seen = new Set<string>();
    finalRows = [];
    for (const ev of filtered) {
      if (ev.videoId && seen.has(ev.videoId)) continue;
      if (ev.videoId) seen.add(ev.videoId);
      finalRows.push(ev);
    }
  }

  const page = finalRows.slice(offset, offset + limit);
  return {
    items: page,
    totalMatched: finalRows.length,
    totalEvents,
    offset,
    hasMore: offset + page.length < finalRows.length,
  };
}

export async function deleteLocalHistoryEvent(eventId: string): Promise<void> {
  const db = await openLocalHistoryDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_WATCH_EVENTS, 'readwrite');
        tx.objectStore(STORE_WATCH_EVENTS).delete(eventId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } else {
    memFallback.events.delete(eventId);
  }
  personalizationCacheByScope.clear();
  invalidateHistoryReadCache();
  emitHistoryDbUpdated();
}

export async function deleteLocalHistoryEventsBulk(eventIds: string[]): Promise<void> {
  if (!eventIds.length) return;
  const db = await openLocalHistoryDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_WATCH_EVENTS, 'readwrite');
        const store = tx.objectStore(STORE_WATCH_EVENTS);
        for (const id of eventIds) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } else {
    for (const id of eventIds) memFallback.events.delete(id);
  }
  personalizationCacheByScope.clear();
  invalidateHistoryReadCache();
  emitHistoryDbUpdated();
}

export async function clearAllLocalHistory(): Promise<void> {
  const db = await openLocalHistoryDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(
          [STORE_WATCH_EVENTS, STORE_RECOVERY_RUNS, STORE_IMPORT_JOBS, STORE_ACCOUNT_CHECKPOINTS],
          'readwrite',
        );
        tx.objectStore(STORE_WATCH_EVENTS).clear();
        tx.objectStore(STORE_RECOVERY_RUNS).clear();
        tx.objectStore(STORE_IMPORT_JOBS).clear();
        tx.objectStore(STORE_ACCOUNT_CHECKPOINTS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } else {
    memFallback.events.clear();
    memFallback.runs.clear();
    memFallback.jobs.clear();
    memFallback.checkpoints.clear();
  }
  personalizationCacheByScope.clear();
  invalidateHistoryReadCache();
  emitHistoryDbUpdated();
}

export async function getLocalHistoryReport(accountKey?: string): Promise<LocalHistoryReport> {
  const cacheKey = accountKey || '__all__';
  const cached = cachedReportMap.get(cacheKey);
  if (cached && cached.version === cachedEventsVersion) {
    return cached.report;
  }
  const db = await openLocalHistoryDB();
  const allEvents = await getAllWatchEvents();
  const events =
    accountKey && accountKey !== 'all'
      ? allEvents.filter((e) =>
          accountKey === 'guest'
            ? !e.accountKey || e.accountKey === 'guest'
            : Boolean(e.accountKey && accountsShareUser(e.accountKey, accountKey)),
        )
      : allEvents;
  const runs = db
    ? await getAllFromStore<LocalRecoveryRunRecord>(db, STORE_RECOVERY_RUNS)
    : Array.from(memFallback.runs.values());
  const jobs = db
    ? await getAllFromStore<LocalImportJobRecord>(db, STORE_IMPORT_JOBS)
    : Array.from(memFallback.jobs.values());

  const uniqueSet = new Set<string>();
  const accountSet = new Set<string>();
  const channelCounts = new Map<string, number>();
  let deletedCount = 0;
  let privateCount = 0;
  let unavailableCount = 0;
  let exactTimestamps = 0;
  let dateOnlyTimestamps = 0;
  let sectionTimestamps = 0;
  let unknownDates = 0;
  let earliestMs = Infinity;
  let latestMs = -Infinity;
  const sources: Record<string, number> = {};

  for (const ev of allEvents) {
    if (ev.accountKey) accountSet.add(ev.accountKey);
  }
  for (const ev of events) {
    if (ev.videoId) uniqueSet.add(ev.videoId);
    const chName = (ev.channelName || '').trim();
    if (chName) channelCounts.set(chName, (channelCounts.get(chName) || 0) + 1);
    if (ev.availability === 'deleted') deletedCount++;
    else if (ev.availability === 'private') privateCount++;
    else if (ev.availability === 'unavailable') unavailableCount++;

    if (ev.timestampPrecision === 'exact') exactTimestamps++;
    else if (ev.timestampPrecision === 'date') dateOnlyTimestamps++;
    else if (ev.timestampPrecision === 'section') sectionTimestamps++;
    else unknownDates++;

    if (ev.watchedAtMs > 0) {
      if (ev.watchedAtMs < earliestMs) earliestMs = ev.watchedAtMs;
      if (ev.watchedAtMs > latestMs) latestMs = ev.watchedAtMs;
    }
    sources[ev.source] = (sources[ev.source] || 0) + 1;
  }

  runs.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  const scopedRuns =
    accountKey && accountKey !== 'all' ? runs.filter((r) => (r.accountKey || '') === accountKey) : runs;
  const latestRun = scopedRuns[0] || runs[0];
  const failedImports = jobs.reduce((sum, j) => sum + (j.failedRecords || 0), 0);
  const duplicatesSkipped = scopedRuns.reduce((sum, r) => sum + (r.duplicatesSkipped || 0), 0);
  const channels = Array.from(channelCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 80)
    .map(([name, count]) => ({ name, count }));

  const reportResult: LocalHistoryReport = {
    totalEvents: events.length,
    uniqueVideos: uniqueSet.size,
    repeatedViews: Math.max(0, events.length - uniqueSet.size),
    deletedCount,
    privateCount,
    unavailableCount,
    exactTimestamps,
    dateOnlyTimestamps,
    sectionTimestamps,
    unknownDates,
    earliestWatchedAt: Number.isFinite(earliestMs) ? new Date(earliestMs).toISOString() : null,
    latestWatchedAt: Number.isFinite(latestMs) ? new Date(latestMs).toISOString() : null,
    lastSyncAt: latestRun?.updatedAt || null,
    lastCheckpoint: latestRun?.lastCheckpoint || null,
    completionStatus: latestRun?.status || (events.length > 0 ? 'completed' : 'idle'),
    coverageStatus: latestRun?.coverageStatus,
    discoveredCount: latestRun?.discoveredCount,
    importedCount: latestRun?.importedCount,
    accounts: Array.from(accountSet).sort(),
    channels,
    failedImports,
    duplicatesSkipped,
    sources,
  };
  cachedReportMap.set(cacheKey, { version: cachedEventsVersion, report: reportResult });
  return reportResult;
}

export async function exportLocalHistoryBackup(): Promise<LocalHistoryBackupPayload> {
  const db = await openLocalHistoryDB();
  const events = await getAllWatchEvents();
  const metadata = db
    ? await getAllFromStore<LocalVideoMetadata>(db, STORE_VIDEO_METADATA)
    : Array.from(memFallback.metadata.values());
  const recoveryRuns = db
    ? await getAllFromStore<LocalRecoveryRunRecord>(db, STORE_RECOVERY_RUNS)
    : Array.from(memFallback.runs.values());
  const importJobs = db
    ? await getAllFromStore<LocalImportJobRecord>(db, STORE_IMPORT_JOBS)
    : Array.from(memFallback.jobs.values());

  return {
    format: 'tubeplus-local-history-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    events,
    metadata,
    recoveryRuns,
    importJobs,
  };
}

export async function restoreLocalHistoryBackup(payload: LocalHistoryBackupPayload): Promise<{
  added: number;
  duplicatesSkipped: number;
  failed: number;
}> {
  if (!payload || !Array.isArray(payload.events)) {
    throw new Error('Invalid TubePlus local history backup file.');
  }
  const res = await upsertWatchEventsBatch(payload.events, {
    source: 'backup',
    filename: 'tubeplus-local-history-backup.json',
  });
  const db = await openLocalHistoryDB();
  if (db && Array.isArray(payload.metadata) && payload.metadata.length > 0) {
    await putBatchInStore(db, STORE_VIDEO_METADATA, payload.metadata);
  } else if (Array.isArray(payload.metadata)) {
    for (const m of payload.metadata) memFallback.metadata.set(m.videoId, m);
  }
  return {
    added: res.added,
    duplicatesSkipped: res.duplicatesSkipped,
    failed: res.failed,
  };
}

export async function updateVideoMetadataInHistory(
  videoId: string,
  meta: Partial<LocalVideoMetadata>,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const fullMeta: LocalVideoMetadata = {
    videoId,
    sourceId: meta.sourceId || videoId.replace(/^yt_/, ''),
    ...meta,
    updatedAt: nowIso,
  };
  const db = await openLocalHistoryDB();
  if (db) {
    await putBatchInStore(db, STORE_VIDEO_METADATA, [fullMeta]);
    await putBatchInStore(db, STORE_METADATA_CACHE, [
      { cacheKey: `yt_meta::${videoId}`, data: fullMeta, cachedAt: Date.now() },
    ]);
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_WATCH_EVENTS, 'readwrite');
        const store = tx.objectStore(STORE_WATCH_EVENTS);
        const idx = store.index('videoId');
        const req = idx.getAll(videoId);
        req.onsuccess = () => {
          const rows = (req.result || []) as LocalWatchEvent[];
          for (const row of rows) {
            const updated: LocalWatchEvent = {
              ...row,
              title: row.title && !row.title.startsWith('[') ? row.title : meta.title || row.title,
              thumbnailUrl: row.thumbnailUrl || meta.thumbnailUrl || '',
              channelName: row.channelName || meta.channelName || '',
              channelId: row.channelId || meta.channelId || '',
              channelAvatar: row.channelAvatar || meta.channelAvatar || '',
              durationSeconds: row.durationSeconds || meta.durationSeconds || 0,
              durationText: row.durationText || meta.durationText || '',
              isShort: row.isShort ?? meta.isShort,
            };
            store.put(updated);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } else {
    memFallback.metadata.set(videoId, fullMeta);
    memFallback.cache.set(`yt_meta::${videoId}`, {
      cacheKey: `yt_meta::${videoId}`,
      data: fullMeta,
      cachedAt: Date.now(),
    });
    for (const [k, row] of memFallback.events) {
      if (row.videoId === videoId) {
        memFallback.events.set(k, {
          ...row,
          title: row.title && !row.title.startsWith('[') ? row.title : meta.title || row.title,
          thumbnailUrl: row.thumbnailUrl || meta.thumbnailUrl || '',
          channelName: row.channelName || meta.channelName || '',
          channelId: row.channelId || meta.channelId || '',
          channelAvatar: row.channelAvatar || meta.channelAvatar || '',
          durationSeconds: row.durationSeconds || meta.durationSeconds || 0,
          durationText: row.durationText || meta.durationText || '',
          isShort: row.isShort ?? meta.isShort,
        });
      }
    }
  }
  invalidateHistoryReadCache();
  emitHistoryDbUpdated();
}

export interface TakeoutImportCheckpoint {
  filename: string;
  fileSize: number;
  bytesRead: number;
  totalBytes: number;
  parsedCount: number;
  uniqueCount: number;
  repeatedCount: number;
  skippedCount: number;
  savedCount: number;
  syncedCount: number;
  status: 'in_progress' | 'paused' | 'failed' | 'completed';
  runId: string;
  format: 'html' | 'json';
  updatedAt: string;
}

const TAKEOUT_CP_STORAGE_KEY = 'tubeplus_takeout_import_checkpoint_v1';

export function saveTakeoutImportCheckpoint(cp: TakeoutImportCheckpoint): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TAKEOUT_CP_STORAGE_KEY, JSON.stringify({ ...cp, updatedAt: new Date().toISOString() }));
    }
  } catch {
    // ignore storage errors
  }
}

export function getTakeoutImportCheckpoint(): TakeoutImportCheckpoint | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(TAKEOUT_CP_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TakeoutImportCheckpoint;
  } catch {
    return null;
  }
}

export function clearTakeoutImportCheckpoint(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TAKEOUT_CP_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export async function getCachedVideoMetadata(videoId: string): Promise<LocalVideoMetadata | null> {
  const db = await openLocalHistoryDB();
  if (db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_METADATA_CACHE, 'readonly');
        const req = tx.objectStore(STORE_METADATA_CACHE).get(`yt_meta::${videoId}`);
        req.onsuccess = () => {
          const entry = req.result as LocalMetadataCacheEntry | undefined;
          resolve(entry?.data || null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return memFallback.cache.get(`yt_meta::${videoId}`)?.data || null;
}

// ==================== Per-Account Checkpoints & Standalone Watch Tracking ====================

export async function getAccountCheckpoint(accountKey: string): Promise<AccountCheckpoint | null> {
  if (!accountKey) return null;
  const db = await openLocalHistoryDB();
  if (db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_ACCOUNT_CHECKPOINTS, 'readonly');
        const req = tx.objectStore(STORE_ACCOUNT_CHECKPOINTS).get(accountKey);
        req.onsuccess = () => resolve((req.result as AccountCheckpoint) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return memFallback.checkpoints.get(accountKey) || null;
}

export async function saveAccountCheckpoint(checkpoint: AccountCheckpoint): Promise<void> {
  if (!checkpoint.accountKey) return;
  const record: AccountCheckpoint = {
    ...checkpoint,
    updatedAt: new Date().toISOString(),
  };
  const db = await openLocalHistoryDB();
  if (db) {
    await putBatchInStore(db, STORE_ACCOUNT_CHECKPOINTS, [record]);
  } else {
    memFallback.checkpoints.set(record.accountKey, record);
  }
}

export async function deleteAccountLocalHistory(accountKey: string): Promise<number> {
  if (!accountKey) return 0;
  const all = await getAllWatchEvents();
  const toDelete = all.filter((e) => (e.accountKey || '') === accountKey).map((e) => e.eventId);
  const db = await openLocalHistoryDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([STORE_WATCH_EVENTS, STORE_ACCOUNT_CHECKPOINTS], 'readwrite');
        const store = tx.objectStore(STORE_WATCH_EVENTS);
        for (const id of toDelete) store.delete(id);
        tx.objectStore(STORE_ACCOUNT_CHECKPOINTS).delete(accountKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } else {
    for (const id of toDelete) memFallback.events.delete(id);
    memFallback.checkpoints.delete(accountKey);
  }
  personalizationCacheByScope.delete(accountKey);
  invalidateHistoryReadCache();
  emitHistoryDbUpdated();
  return toDelete.length;
}

export interface TubePlusWatchSessionInput {
  sessionId: string;
  accountKey: string;
  videoId: string;
  title: string;
  channelName?: string;
  channelId?: string;
  channelAvatar?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  durationSeconds?: number;
  positionSeconds?: number;
  watchDurationDeltaSeconds?: number;
  completed?: boolean;
  isShort?: boolean;
  eventKind?: 'start' | 'progress' | 'complete';
  nowIso?: string;
}

/**
 * Tracks videos and Shorts watched directly inside TubePlus (no extension required).
 * Each viewing session writes/updates a single event keyed by sessionId so:
 *   - Playback progress, watch duration, completion, and lastWatchedAt update cleanly in place
 *   - Re-watching the same video in a new session preserves a separate repeated-watch entry
 */
export async function recordTubePlusWatchSession(input: TubePlusWatchSessionInput): Promise<LocalWatchEvent | null> {
  const cleanVid = (input.videoId || '').trim();
  const sessionId = (input.sessionId || '').trim();
  if (!cleanVid || !sessionId) return null;

  const isOwn = cleanVid.startsWith('own_');
  const sourceId = isOwn ? cleanVid : cleanVid.replace(/^yt_/, '');
  const normalizedVid = isOwn ? cleanVid : `yt_${sourceId}`;
  const isShort = Boolean(input.isShort);
  const nowIso = input.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const eventId = `evt_${stableHashHex(`tubeplus|session|${sessionId}`)}`;

  const db = await openLocalHistoryDB();
  let prev: LocalWatchEvent | null = null;
  if (db) {
    prev = await new Promise<LocalWatchEvent | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_WATCH_EVENTS, 'readonly');
        const req = tx.objectStore(STORE_WATCH_EVENTS).get(eventId);
        req.onsuccess = () => resolve((req.result as LocalWatchEvent) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } else {
    prev = memFallback.events.get(eventId) || null;
  }

  // Detect whether this video was watched in an earlier session (repeated watch marker)
  let duplicateStatus: HistoryDuplicateStatus = prev?.duplicateStatus || 'unique';
  if (!prev) {
    const existingForVideo = db
      ? await new Promise<LocalWatchEvent[]>((resolve) => {
          try {
            const tx = db.transaction(STORE_WATCH_EVENTS, 'readonly');
            const req = tx.objectStore(STORE_WATCH_EVENTS).index('videoId').getAll(normalizedVid);
            req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as LocalWatchEvent[]) : []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        })
      : Array.from(memFallback.events.values()).filter((e) => e.videoId === normalizedVid);
    if (existingForVideo.some((e) => e.eventId !== eventId)) {
      duplicateStatus = 'repeated_watch';
    }
  }

  const effDur = Math.max(0, Math.floor(input.durationSeconds || prev?.durationSeconds || 0));
  const cleanPos = Math.max(0, Math.floor(input.positionSeconds ?? prev?.positionSeconds ?? 0));
  const deltaWatch = Math.max(0, Math.floor(input.watchDurationDeltaSeconds || 0));
  const totalWatch = Math.max(cleanPos, (prev?.watchDurationSeconds || 0) + deltaWatch);
  let completionPct = prev?.completionPercent || 0;
  if (effDur > 0) {
    const pct = Math.min(100, (Math.max(cleanPos, Math.min(effDur, totalWatch)) * 100) / effDur);
    if (pct > completionPct) completionPct = Math.round(pct * 10) / 10;
  }
  const completed = Boolean(input.completed || prev?.completed || completionPct >= 90 || input.eventKind === 'complete');
  const title = (input.title || prev?.title || 'Untitled video').trim();
  const channelName = (input.channelName || prev?.channelName || '').trim();
  const thumbnailUrl =
    (input.thumbnailUrl || prev?.thumbnailUrl || '').trim() ||
    (!isOwn ? `https://i.ytimg.com/vi/${sourceId}/mqdefault.jpg` : '');
  const videoUrl =
    (input.videoUrl || prev?.videoUrl || '').trim() ||
    (!isOwn ? `https://www.youtube.com/watch?v=${sourceId}` : '');

  const metadataStatus: HistoryMetadataStatus =
    title && !title.startsWith('[') && channelName && thumbnailUrl && effDur > 0
      ? 'complete'
      : title && (channelName || thumbnailUrl)
      ? 'partial'
      : 'pending';

  const next: LocalWatchEvent = {
    eventId,
    videoId: normalizedVid,
    sourceId,
    videoUrl,
    title,
    thumbnailUrl,
    channelName,
    channelId: (input.channelId || prev?.channelId || '').trim(),
    channelUrl: prev?.channelUrl || (input.channelId ? `https://www.youtube.com/channel/${input.channelId.replace(/^yt_/, '')}` : ''),
    channelAvatar: (input.channelAvatar || prev?.channelAvatar || '').trim(),
    durationSeconds: effDur,
    durationText: effDur > 0 ? formatDurationTextSimple(effDur) : prev?.durationText || '',
    watchedAt: prev?.watchedAt || nowIso,
    watchedAtMs: prev?.watchedAtMs || nowMs,
    lastWatchedAt: nowIso,
    dateLabel: prev?.dateLabel || 'Today',
    timestampPrecision: 'exact',
    availability: 'available',
    source: 'tubeplus',
    watchSource: isShort ? 'tubeplus_shorts' : 'tubeplus_player',
    recoverySource: 'tubeplus_playback',
    metadataStatus: metadataStatus as HistoryMetadataStatus,
    duplicateStatus,
    positionSeconds: cleanPos,
    watchDurationSeconds: totalWatch,
    completionPercent: completed && completionPct < 90 ? 100 : completionPct,
    completed,
    watchSessionId: sessionId,
    accountKey: input.accountKey || 'guest',
    importedAt: prev?.importedAt || nowIso,
    isShort,
  };

  if (db) {
    await putBatchInStore(db, STORE_WATCH_EVENTS, [next]);
  } else {
    memFallback.events.set(next.eventId, next);
  }
  invalidateHistoryReadCache();
  await refreshHistoryPersonalizationCache(next.accountKey);
  emitHistoryDbUpdated();
  return next;
}

function formatDurationTextSimple(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

// ==================== Personalization Snapshot Cache (Sync read for recommendations.ts) ====================

export interface HistoryPersonalizationSnapshot {
  accountKey: string;
  normalEvents: LocalWatchEvent[];
  shortEvents: LocalWatchEvent[];
  updatedAt: number;
}

const personalizationCacheByScope = new Map<string, HistoryPersonalizationSnapshot>();

export function getCachedHistoryPersonalization(accountKey = 'guest'): HistoryPersonalizationSnapshot | undefined {
  const direct = personalizationCacheByScope.get(accountKey);
  if (direct) return direct;
  if (accountKey.startsWith('acct_')) {
    // Match active channel-scoped cache (e.g. acct_<userId>_<channelId>) for the same authenticated user only
    const prefix = `${accountKey}_`;
    let best: HistoryPersonalizationSnapshot | undefined;
    for (const [k, snap] of personalizationCacheByScope.entries()) {
      if (k.startsWith(prefix) && (!best || snap.updatedAt > best.updatedAt)) {
        best = snap;
      }
    }
    if (best) return best;
  }
  if (accountKey === 'guest') {
    return personalizationCacheByScope.get('__all__');
  }
  return undefined;
}

export async function refreshHistoryPersonalizationCache(accountKey?: string): Promise<HistoryPersonalizationSnapshot> {
  const all = await getAllWatchEvents();
  const key = accountKey || '__all__';
  const scoped =
    accountKey && accountKey !== 'all' && accountKey !== '__all__'
      ? all.filter((e) => !e.accountKey || e.accountKey === accountKey)
      : all;

  scoped.sort((a, b) => (b.watchedAtMs || 0) - (a.watchedAtMs || 0));
  const normalEvents: LocalWatchEvent[] = [];
  const shortEvents: LocalWatchEvent[] = [];
  for (const ev of scoped) {
    if (ev.availability !== 'available') continue;
    if (ev.isShort) {
      if (shortEvents.length < 150) shortEvents.push(ev);
    } else if (normalEvents.length < 250) {
      normalEvents.push(ev);
    }
    if (normalEvents.length >= 250 && shortEvents.length >= 150) break;
  }
  const snap: HistoryPersonalizationSnapshot = {
    accountKey: key,
    normalEvents,
    shortEvents,
    updatedAt: Date.now(),
  };
  personalizationCacheByScope.set(key, snap);
  return snap;
}
