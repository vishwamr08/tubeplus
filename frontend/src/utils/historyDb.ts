import {
  parseDurationTextToSeconds,
  parseYouTubeDate,
  type TimestampPrecision,
} from './historyDates';

export const HISTORY_DB_NAME = 'tubeplus_watch_history_v2';
export const HISTORY_DB_VERSION = 1;

export const STORE_WATCH_EVENTS = 'watch_events';
export const STORE_VIDEO_METADATA = 'video_metadata';
export const STORE_RECOVERY_RUNS = 'recovery_runs';
export const STORE_IMPORT_JOBS = 'import_jobs';
export const STORE_METADATA_CACHE = 'metadata_cache';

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
export type HistoryEventSource = 'chrome_extension' | 'google_takeout' | 'tubeplus' | 'recovery_json' | 'backup';

export interface LocalWatchEvent {
  eventId: string;
  videoId: string; // normalized yt_<id> or missing_<hash>
  sourceId: string; // raw YouTube video ID
  videoUrl: string;
  title: string;
  thumbnailUrl: string;
  channelName: string;
  channelId: string;
  channelUrl: string;
  channelAvatar: string;
  durationSeconds: number;
  durationText: string;
  watchedAt: string | null; // ISO UTC when known, null when section/unknown
  watchedAtMs: number; // 0 when unknown (for IndexedDB indexing/sorting)
  dateLabel: string; // original source heading / date label
  timestampPrecision: TimestampPrecision;
  availability: VideoAvailability;
  source: HistoryEventSource | string;
  accountKey?: string;
  recoveryRunId?: string;
  positionIndex?: number;
  importedAt: string;
  isShort?: boolean;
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
  status: 'in_progress' | 'paused' | 'completed' | 'failed';
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  lastCheckpoint?: string;
  importedCount: number;
  duplicatesSkipped: number;
  failedCount: number;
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
  accountKey?: 'all' | string;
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
  thumbnailUrl?: string;
  channelName?: string;
  channel?: string;
  channelId?: string;
  channelUrl?: string;
  channelAvatar?: string;
  durationSeconds?: number;
  durationText?: string;
  watchedAt?: string | number | null;
  dateLabel?: string;
  timestampPrecision?: string;
  availability?: string;
  source?: string;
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
};

let dbInstancePromise: Promise<IDBDatabase | null> | null = null;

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
}

export function openLocalHistoryDB(): Promise<IDBDatabase | null> {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (dbInstancePromise) return dbInstancePromise;

  dbInstancePromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_WATCH_EVENTS)) {
          const store = db.createObjectStore(STORE_WATCH_EVENTS, { keyPath: 'eventId' });
          store.createIndex('videoId', 'videoId', { unique: false });
          store.createIndex('watchedAtMs', 'watchedAtMs', { unique: false });
          store.createIndex('channelId', 'channelId', { unique: false });
          store.createIndex('availability', 'availability', { unique: false });
          store.createIndex('source', 'source', { unique: false });
          store.createIndex('recoveryRunId', 'recoveryRunId', { unique: false });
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
  sourceId: string,
  title: string,
  explicit?: string,
): VideoAvailability {
  const exp = (explicit || '').trim().toLowerCase();
  if (exp === 'deleted' || exp === 'private' || exp === 'unavailable' || exp === 'available') {
    return exp;
  }
  const t = (title || '').toLowerCase();
  if (t.includes('[deleted video]') || t.includes('deleted video') || t.includes('has been deleted')) {
    return 'deleted';
  }
  if (t.includes('[private video]') || t.includes('private video') || t.includes('is private')) {
    return 'private';
  }
  if (
    t.includes('video unavailable') ||
    t.includes('unavailable video') ||
    t.includes('no longer available') ||
    t.includes('has been removed') ||
    !sourceId ||
    sourceId.startsWith('missing_')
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
  const videoId = sourceId.startsWith('yt_') ? sourceId : `yt_${sourceId}`;
  const isMissing = sourceId.startsWith('missing_');
  const videoUrl = vUrl || (isMissing ? '' : `https://www.youtube.com/watch?v=${sourceId}`);
  const thumbnailUrl =
    (raw.thumbnailUrl || '').trim() ||
    (!isMissing && availability === 'available' ? `https://i.ytimg.com/vi/${sourceId}/mqdefault.jpg` : '');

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
  const explicitKey = (raw.eventId || raw.eventKey || '').trim();
  const eventId = explicitKey
    ? `evt_${stableHashHex(`${source}|exp|${explicitKey}`)}`
    : `evt_${stableHashHex(`${source}|${videoId}|${parsedDate.iso || ''}|${parsedDate.label}|${raw.positionIndex ?? ''}|${availability}`)}`;

  const durationText = (raw.durationText || '').trim();
  const durationSeconds =
    typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0
      ? Math.floor(raw.durationSeconds)
      : parseDurationTextToSeconds(durationText);

  const channelUrl = (raw.channelUrl || '').trim();
  let channelId = (raw.channelId || '').trim();
  if (!channelId && channelUrl) {
    const m = /\/channel\/(UC[A-Za-z0-9_-]+)/.exec(channelUrl);
    if (m) channelId = `yt_${m[1]}`;
  }

  return {
    eventId,
    videoId,
    sourceId,
    videoUrl,
    title,
    thumbnailUrl,
    channelName: (raw.channelName || raw.channel || '').trim(),
    channelId,
    channelUrl,
    channelAvatar: (raw.channelAvatar || '').trim(),
    durationSeconds,
    durationText,
    watchedAt: parsedDate.iso,
    watchedAtMs: parsedDate.ms ?? 0,
    dateLabel: parsedDate.label || (raw.dateLabel || '').trim(),
    timestampPrecision: precision,
    availability,
    source,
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

export async function upsertWatchEventsBatch(
  rawEvents: RawHistoryEventInput[],
  opts: {
    source?: string;
    runId?: string;
    jobId?: string;
    filename?: string;
    onProgress?: (done: number, total: number) => void;
    chunkSize?: number;
  } = {},
): Promise<{
  added: number;
  duplicatesSkipped: number;
  failed: number;
  totalProcessed: number;
  runId: string;
}> {
  const source = opts.source || 'recovery_json';
  const runId = opts.runId || `local_${Date.now().toString(36)}`;
  const chunkSize = Math.max(50, Math.min(1000, opts.chunkSize || 250));
  const nowIso = new Date().toISOString();

  const existingIds = new Set<string>();
  const db = await openLocalHistoryDB();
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

  let added = 0;
  let duplicatesSkipped = 0;
  let failed = 0;
  const toInsert: LocalWatchEvent[] = [];
  const metaMap = new Map<string, LocalVideoMetadata>();

  for (let i = 0; i < rawEvents.length; i++) {
    const norm = normalizeHistoryEvent(
      { ...rawEvents[i], recoveryRunId: rawEvents[i].recoveryRunId || runId },
      source,
    );
    if (!norm) {
      failed++;
      continue;
    }
    if (existingIds.has(norm.eventId)) {
      duplicatesSkipped++;
      continue;
    }
    existingIds.add(norm.eventId);
    toInsert.push(norm);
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

  if (db) {
    for (let i = 0; i < toInsert.length; i += chunkSize) {
      const slice = toInsert.slice(i, i + chunkSize);
      await putBatchInStore(db, STORE_WATCH_EVENTS, slice);
      opts.onProgress?.(Math.min(i + slice.length, toInsert.length), toInsert.length);
    }
    const metaList = Array.from(metaMap.values());
    if (metaList.length > 0) {
      await putBatchInStore(db, STORE_VIDEO_METADATA, metaList);
    }
  } else {
    for (const ev of toInsert) memFallback.events.set(ev.eventId, ev);
    for (const [k, m] of metaMap) memFallback.metadata.set(k, m);
    opts.onProgress?.(toInsert.length, toInsert.length);
  }

  const runRec: LocalRecoveryRunRecord = {
    runId,
    source,
    status: 'completed',
    startedAt: nowIso,
    updatedAt: nowIso,
    completedAt: nowIso,
    lastCheckpoint: `imported:${added}`,
    importedCount: added,
    duplicatesSkipped,
    failedCount: failed,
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

  emitHistoryDbUpdated();
  return { added, duplicatesSkipped, failed, totalProcessed: rawEvents.length, runId };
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
  const db = await openLocalHistoryDB();
  const raw = db
    ? await getAllFromStore<LocalWatchEvent>(db, STORE_WATCH_EVENTS)
    : Array.from(memFallback.events.values());

  // Automatically guard/repair any legacy year-2001 V8-bug timestamps on read
  return raw.map((ev) => {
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
}

export async function queryLocalHistory(
  opts: LocalHistoryQueryOptions = {},
): Promise<LocalHistoryQueryResult> {
  const all = await getAllWatchEvents();
  const totalEvents = all.length;
  const q = (opts.q || '').trim().toLowerCase();
  const avail = opts.availability || 'all';
  const src = opts.source || 'all';
  const acct = opts.accountKey || 'all';
  const sortMode = opts.sort || 'newest';
  const offset = Math.max(0, opts.offset || 0);
  const limit = Math.max(1, Math.min(500, opts.limit || 60));

  const filtered = all.filter((ev) => {
    if (avail !== 'all' && ev.availability !== avail) return false;
    if (src !== 'all' && ev.source !== src) return false;
    if (acct !== 'all' && (ev.accountKey || '') !== acct) return false;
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
    const aHas = a.watchedAtMs > 0;
    const bHas = b.watchedAtMs > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (a.watchedAtMs !== b.watchedAtMs) {
      return sortMode === 'oldest' ? a.watchedAtMs - b.watchedAtMs : b.watchedAtMs - a.watchedAtMs;
    }
    return (a.positionIndex ?? 0) - (b.positionIndex ?? 0);
  });

  const page = filtered.slice(offset, offset + limit);
  return {
    items: page,
    totalMatched: filtered.length,
    totalEvents,
    offset,
    hasMore: offset + page.length < filtered.length,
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
  emitHistoryDbUpdated();
}

export async function clearAllLocalHistory(): Promise<void> {
  const db = await openLocalHistoryDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(
          [STORE_WATCH_EVENTS, STORE_RECOVERY_RUNS, STORE_IMPORT_JOBS],
          'readwrite',
        );
        tx.objectStore(STORE_WATCH_EVENTS).clear();
        tx.objectStore(STORE_RECOVERY_RUNS).clear();
        tx.objectStore(STORE_IMPORT_JOBS).clear();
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
  }
  emitHistoryDbUpdated();
}

export async function getLocalHistoryReport(): Promise<LocalHistoryReport> {
  const db = await openLocalHistoryDB();
  const events = await getAllWatchEvents();
  const runs = db
    ? await getAllFromStore<LocalRecoveryRunRecord>(db, STORE_RECOVERY_RUNS)
    : Array.from(memFallback.runs.values());
  const jobs = db
    ? await getAllFromStore<LocalImportJobRecord>(db, STORE_IMPORT_JOBS)
    : Array.from(memFallback.jobs.values());

  const uniqueSet = new Set<string>();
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

  for (const ev of events) {
    if (ev.videoId) uniqueSet.add(ev.videoId);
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

  runs.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const latestRun = runs[0];
  const failedImports = jobs.reduce((sum, j) => sum + (j.failedRecords || 0), 0);
  const duplicatesSkipped =
    runs.reduce((sum, r) => sum + (r.duplicatesSkipped || 0), 0);

  return {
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
    failedImports,
    duplicatesSkipped,
    sources,
  };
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
  emitHistoryDbUpdated();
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
