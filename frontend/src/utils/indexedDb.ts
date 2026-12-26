import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import type {
  CategoryItem,
  ChannelDetail,
  ImportedWatchHistoryEntry,
  RecommendationFeedbackItem,
  VideoItem,
} from '../types';

const IDB_NAME = 'tubeplus_local_first_v1';
const IDB_VERSION = 1;
const STORE_HISTORY = 'watchHistory';
const STORE_KV = 'kvStore';
const STORE_MEDIA = 'offlineMedia';

const LEGACY_MEDIA_DB_NAME = 'tubeplus_offline_media';
const LEGACY_MEDIA_STORE = 'videos';

export const IDB_HYDRATED_EVENT = 'tubeplus-idb-hydrated';
export const HISTORY_CHANGED_EVENT = 'tubeplus-history-changed';
export const FEEDBACK_CHANGED_EVENT = 'tubeplus-feedback-changed';

export interface StoredWatchHistoryRecord {
  compoundKey: string;
  userScope: string;
  videoId: string;
  title: string;
  thumbnailUrl: string;
  channelId: string;
  channelName: string;
  channelAvatar: string;
  durationSeconds: number;
  positionSeconds: number;
  watchedDurationSeconds: number;
  completionPercent: number;
  completed: boolean;
  watchedAt: string;
  video: VideoItem;
}

export interface HistoryTombstones {
  clearedAt?: string;
  removedIds: Record<string, string>;
}

export interface CachedFeedPayload {
  items: VideoItem[];
  nextPageToken?: string;
  hasMore?: boolean;
  updatedAt: number;
}

export interface CachedSubscriptionsPayload {
  channels: ChannelDetail[];
  videos: VideoItem[];
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let hydrated = false;
let hydrationPromise: Promise<void> | null = null;

// Synchronous read-through memory caches populated from IndexedDB
const memKv = new Map<string, unknown>();
const memHistoryByScope = new Map<string, Map<string, StoredWatchHistoryRecord>>();
const pendingKvWrites = new Map<string, unknown>();
const pendingHistoryWrites = new Map<string, StoredWatchHistoryRecord | null>();
let flushTimer: number | null = null;

export function normalizeScope(userId?: string | null): string {
  return userId && userId.trim() ? userId.trim() : 'guest';
}

export function compactVideoForStorage(v: VideoItem): VideoItem {
  return {
    id: v.id.trim(),
    sourceType: v.sourceType || 'youtube',
    sourceId: typeof v.sourceId === 'string' ? v.sourceId : v.id.replace(/^yt_/, ''),
    title: (v.title || 'Untitled video').slice(0, 200),
    description: v.description ? v.description.slice(0, 280) : '',
    channelId: v.channelId || '',
    channelName: v.channelName || 'YouTube',
    channelAvatar: v.channelAvatar || '',
    channelHandle: v.channelHandle,
    category: v.category || '',
    tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string').slice(0, 8) : undefined,
    thumbnailUrl: v.thumbnailUrl || '',
    durationSeconds: Number.isFinite(v.durationSeconds) ? v.durationSeconds : 0,
    viewsCount: Number.isFinite(v.viewsCount) ? v.viewsCount : 0,
    likesCount: Number.isFinite(v.likesCount) ? v.likesCount : 0,
    publishedAt: v.publishedAt || new Date().toISOString(),
    playbackMethod: v.playbackMethod || 'youtube_iframe',
    embedUrl: v.embedUrl,
    streamUrl: v.streamUrl,
    mp4Url: v.mp4Url,
    hlsUrl: v.hlsUrl,
    sourceUrl: v.sourceUrl,
    isShort: Boolean(v.isShort),
    downloadable: Boolean(v.downloadable),
    status: v.status || 'ready',
    likedByMe: v.likedByMe,
    inWatchLater: v.inWatchLater,
    subscribedToChannel: v.subscribedToChannel,
    watchProgressSeconds: typeof v.watchProgressSeconds === 'number' ? v.watchProgressSeconds : undefined,
    watchDurationSeconds: typeof v.watchDurationSeconds === 'number' ? v.watchDurationSeconds : undefined,
    completionPercent: typeof v.completionPercent === 'number' ? v.completionPercent : undefined,
    watchedAt: v.watchedAt,
    completed: v.completed,
    availabilityStatus: v.availabilityStatus,
  };
}

function openDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_HISTORY)) {
          const hs = db.createObjectStore(STORE_HISTORY, { keyPath: 'compoundKey' });
          hs.createIndex('by_scope', 'userScope', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          db.createObjectStore(STORE_MEDIA);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function scheduleFlush(): void {
  if (typeof indexedDB === 'undefined') return;
  if (flushTimer !== null) return;
  flushTimer = globalThis.setTimeout(() => {
    flushTimer = null;
    void flushPendingWrites();
  }, 40) as unknown as number;
}

export async function flushPendingWrites(): Promise<void> {
  if (flushTimer !== null) {
    globalThis.clearTimeout(flushTimer);
    flushTimer = null;
  }
  const db = await openDB();
  if (!db) {
    pendingKvWrites.clear();
    pendingHistoryWrites.clear();
    return;
  }
  const kvBatch = Array.from(pendingKvWrites.entries());
  const histBatch = Array.from(pendingHistoryWrites.entries());
  pendingKvWrites.clear();
  pendingHistoryWrites.clear();
  if (kvBatch.length === 0 && histBatch.length === 0) return;

  await new Promise<void>((resolve) => {
    try {
      const stores: string[] = [];
      if (kvBatch.length > 0) stores.push(STORE_KV);
      if (histBatch.length > 0) stores.push(STORE_HISTORY);
      const tx = db.transaction(stores, 'readwrite');
      if (kvBatch.length > 0) {
        const kvStore = tx.objectStore(STORE_KV);
        for (const [key, value] of kvBatch) {
          if (value === undefined) {
            kvStore.delete(key);
          } else {
            kvStore.put({ key, value });
          }
        }
      }
      if (histBatch.length > 0) {
        const histStore = tx.objectStore(STORE_HISTORY);
        for (const [compoundKey, record] of histBatch) {
          if (record === null) {
            histStore.delete(compoundKey);
          } else {
            histStore.put(record);
          }
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function resetLocalFirstMemoryCache(): void {
  if (flushTimer !== null) {
    globalThis.clearTimeout(flushTimer);
    flushTimer = null;
  }
  memKv.clear();
  memHistoryByScope.clear();
  pendingKvWrites.clear();
  pendingHistoryWrites.clear();
}

export function isLocalFirstHydrated(): boolean {
  return hydrated;
}

export function hydrateLocalFirstFromIDB(): Promise<void> {
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = (async () => {
    const db = await openDB();
    if (!db) {
      hydrated = true;
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([STORE_KV, STORE_HISTORY], 'readonly');
        const kvReq = tx.objectStore(STORE_KV).getAll();
        const histReq = tx.objectStore(STORE_HISTORY).getAll();
        tx.oncomplete = () => {
          const kvRows = (kvReq.result as Array<{ key: string; value: unknown }>) || [];
          for (const row of kvRows) {
            if (row?.key && !pendingKvWrites.has(row.key)) {
              memKv.set(row.key, row.value);
            }
          }
          const histRows = (histReq.result as StoredWatchHistoryRecord[]) || [];
          for (const rec of histRows) {
            if (!rec?.userScope || !rec?.videoId) continue;
            if (pendingHistoryWrites.has(rec.compoundKey)) continue;
            let scopeMap = memHistoryByScope.get(rec.userScope);
            if (!scopeMap) {
              scopeMap = new Map();
              memHistoryByScope.set(rec.userScope, scopeMap);
            }
            if (!scopeMap.has(rec.videoId)) {
              scopeMap.set(rec.videoId, rec);
            }
          }
          hydrated = true;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(IDB_HYDRATED_EVENT));
          }
          resolve();
        };
        tx.onerror = () => {
          hydrated = true;
          resolve();
        };
      } catch {
        hydrated = true;
        resolve();
      }
    });
  })();
  return hydrationPromise;
}

export function getIDBValue<T>(key: string): T | undefined {
  return memKv.get(key) as T | undefined;
}

export function setIDBValue(key: string, value: unknown): void {
  if (value === undefined) {
    memKv.delete(key);
  } else {
    memKv.set(key, value);
  }
  pendingKvWrites.set(key, value);
  scheduleFlush();
}

export function listIDBWatchHistoryRecords(scope: string): StoredWatchHistoryRecord[] {
  const s = normalizeScope(scope);
  const scopeMap = memHistoryByScope.get(s);
  if (!scopeMap) return [];
  return Array.from(scopeMap.values()).sort(
    (a, b) => Date.parse(b.watchedAt || '') - Date.parse(a.watchedAt || '')
  );
}

export function upsertIDBWatchHistoryRecord(record: StoredWatchHistoryRecord): void {
  const s = normalizeScope(record.userScope);
  let scopeMap = memHistoryByScope.get(s);
  if (!scopeMap) {
    scopeMap = new Map();
    memHistoryByScope.set(s, scopeMap);
  }
  scopeMap.set(record.videoId, record);

  // Enforce bounded retention per user scope (max 250 entries in IndexedDB)
  if (scopeMap.size > 250) {
    const sorted = Array.from(scopeMap.values()).sort(
      (a, b) => Date.parse(b.watchedAt || '') - Date.parse(a.watchedAt || '')
    );
    for (const drop of sorted.slice(250)) {
      scopeMap.delete(drop.videoId);
      pendingHistoryWrites.set(drop.compoundKey, null);
    }
  }

  pendingHistoryWrites.set(record.compoundKey, record);
  scheduleFlush();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT, { detail: { scope: s } }));
  }
}

export function removeIDBWatchHistoryRecord(scope: string, videoId: string): void {
  const s = normalizeScope(scope);
  const scopeMap = memHistoryByScope.get(s);
  const compoundKey = `${s}::${videoId}`;
  scopeMap?.delete(videoId);
  pendingHistoryWrites.set(compoundKey, null);

  const tomb = getHistoryTombstones(s);
  tomb.removedIds[videoId] = new Date().toISOString();
  setIDBValue(`historyMeta::${s}`, tomb);
  scheduleFlush();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT, { detail: { scope: s } }));
  }
}

export function clearIDBWatchHistoryScope(scope: string): void {
  const s = normalizeScope(scope);
  const scopeMap = memHistoryByScope.get(s);
  if (scopeMap) {
    for (const rec of scopeMap.values()) {
      pendingHistoryWrites.set(rec.compoundKey, null);
    }
    scopeMap.clear();
  }
  setIDBValue(`historyMeta::${s}`, {
    clearedAt: new Date().toISOString(),
    removedIds: {},
  } satisfies HistoryTombstones);
  scheduleFlush();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT, { detail: { scope: s } }));
  }
}

export function getHistoryTombstones(scope: string): HistoryTombstones {
  const s = normalizeScope(scope);
  const raw = getIDBValue<HistoryTombstones>(`historyMeta::${s}`);
  if (!raw || typeof raw !== 'object') {
    return { removedIds: {} };
  }
  return {
    clearedAt: typeof raw.clearedAt === 'string' ? raw.clearedAt : undefined,
    removedIds: raw.removedIds && typeof raw.removedIds === 'object' ? { ...raw.removedIds } : {},
  };
}

export function clearHistoryTombstoneForVideo(scope: string, videoId: string): void {
  const s = normalizeScope(scope);
  const tomb = getHistoryTombstones(s);
  if (tomb.removedIds[videoId]) {
    delete tomb.removedIds[videoId];
    setIDBValue(`historyMeta::${s}`, tomb);
  }
}

// Feed & Category caches in IndexedDB (instant cold startup, background revalidation)
export function getCachedFeed(key: string): CachedFeedPayload | undefined {
  return getIDBValue<CachedFeedPayload>(`feedCache::${key}`);
}

export function setCachedFeed(key: string, payload: CachedFeedPayload): void {
  const compact: CachedFeedPayload = {
    items: (payload.items || []).slice(0, 60).map(compactVideoForStorage),
    nextPageToken: payload.nextPageToken,
    hasMore: payload.hasMore,
    updatedAt: payload.updatedAt || Date.now(),
  };
  setIDBValue(`feedCache::${key}`, compact);
}

export function getCachedCategories(): CategoryItem[] | undefined {
  const entry = getIDBValue<{ items: CategoryItem[]; updatedAt: number }>('categoriesCache');
  return entry?.items;
}

export function setCachedCategories(items: CategoryItem[]): void {
  setIDBValue('categoriesCache', { items, updatedAt: Date.now() });
}

export function getCachedSubscriptions(scope: string): CachedSubscriptionsPayload | undefined {
  return getIDBValue<CachedSubscriptionsPayload>(`subsCache::${normalizeScope(scope)}`);
}

export function setCachedSubscriptions(scope: string, payload: CachedSubscriptionsPayload): void {
  setIDBValue(`subsCache::${normalizeScope(scope)}`, {
    channels: (payload.channels || []).slice(0, 120),
    videos: (payload.videos || []).slice(0, 60).map(compactVideoForStorage),
    updatedAt: payload.updatedAt || Date.now(),
  });
}

// Local recommendation feedback ("Not interested", "Don't recommend channel")
export function listLocalRecommendationFeedback(scope: string): RecommendationFeedbackItem[] {
  return getIDBValue<RecommendationFeedbackItem[]>(`feedback::${normalizeScope(scope)}`) || [];
}

export function addLocalRecommendationFeedback(
  scope: string,
  item: Omit<RecommendationFeedbackItem, 'id' | 'userId' | 'createdAt'>
): RecommendationFeedbackItem {
  const s = normalizeScope(scope);
  const existing = listLocalRecommendationFeedback(s);
  const dup = existing.find(
    (f) =>
      f.feedbackType === item.feedbackType &&
      (item.videoId ? f.videoId === item.videoId : true) &&
      (item.channelId ? f.channelId === item.channelId : true)
  );
  if (dup) return dup;
  const created: RecommendationFeedbackItem = {
    id: `localfb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    userId: s,
    videoId: item.videoId,
    channelId: item.channelId,
    feedbackType: item.feedbackType,
    reason: item.reason,
    createdAt: new Date().toISOString(),
  };
  const next = [created, ...existing].slice(0, 300);
  setIDBValue(`feedback::${s}`, next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FEEDBACK_CHANGED_EVENT, { detail: { scope: s } }));
  }
  return created;
}

export function removeLocalRecommendationFeedback(
  scope: string,
  params: { videoId?: string; channelId?: string; feedbackType?: string }
): void {
  const s = normalizeScope(scope);
  const next = listLocalRecommendationFeedback(s).filter((f) => {
    if (params.feedbackType && f.feedbackType !== params.feedbackType) return true;
    if (params.videoId && f.videoId === params.videoId) return false;
    if (params.channelId && f.channelId === params.channelId) return false;
    return true;
  });
  setIDBValue(`feedback::${s}`, next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FEEDBACK_CHANGED_EVENT, { detail: { scope: s } }));
  }
}

export function replaceLocalRecommendationFeedback(scope: string, remoteItems: RecommendationFeedbackItem[]): void {
  const s = normalizeScope(scope);
  const localOnly = listLocalRecommendationFeedback(s);
  const seen = new Set<string>();
  const merged: RecommendationFeedbackItem[] = [];
  for (const item of [...remoteItems, ...localOnly]) {
    const key = `${item.feedbackType}::${item.videoId || ''}::${item.channelId || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  setIDBValue(`feedback::${s}`, merged.slice(0, 300));
}

// Offline media Blob storage (with transparent fallback to legacy DB if present)
const memMediaFallback = new Map<string, Blob>();

export function clearMemoryMediaFallbackForTests(): void {
  memMediaFallback.clear();
}

export async function putOfflineMediaBlob(videoId: string, blob: Blob): Promise<void> {
  const db = await openDB();
  if (!db) {
    if (typeof indexedDB === 'undefined') {
      memMediaFallback.set(videoId, blob);
      return;
    }
    throw new Error('IndexedDB unavailable');
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).put(blob, videoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed saving offline video'));
  });
}

async function getLegacyOfflineMediaBlob(videoId: string): Promise<Blob | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    return await new Promise<Blob | null>((resolve) => {
      const req = indexedDB.open(LEGACY_MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LEGACY_MEDIA_STORE)) {
          db.createObjectStore(LEGACY_MEDIA_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LEGACY_MEDIA_STORE)) {
          db.close();
          resolve(null);
          return;
        }
        const tx = db.transaction(LEGACY_MEDIA_STORE, 'readonly');
        const getReq = tx.objectStore(LEGACY_MEDIA_STORE).get(videoId);
        getReq.onsuccess = () => {
          db.close();
          resolve((getReq.result as Blob) || null);
        };
        getReq.onerror = () => {
          db.close();
          resolve(null);
        };
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getOfflineMediaBlob(videoId: string): Promise<Blob | null> {
  const db = await openDB();
  if (db) {
    const found = await new Promise<Blob | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_MEDIA, 'readonly');
        const req = tx.objectStore(STORE_MEDIA).get(videoId);
        req.onsuccess = () => resolve((req.result as Blob) || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (found) return found;
  } else if (typeof indexedDB === 'undefined') {
    return memMediaFallback.get(videoId) || null;
  }
  const legacy = await getLegacyOfflineMediaBlob(videoId);
  if (legacy && db) {
    void putOfflineMediaBlob(videoId, legacy).catch(() => {});
  }
  return legacy;
}

export async function deleteOfflineMediaBlob(videoId: string): Promise<void> {
  memMediaFallback.delete(videoId);
  const db = await openDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        tx.objectStore(STORE_MEDIA).delete(videoId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      const req = indexedDB.open(LEGACY_MEDIA_DB_NAME, 1);
      req.onsuccess = () => {
        const ldb = req.result;
        if (ldb.objectStoreNames.contains(LEGACY_MEDIA_STORE)) {
          const tx = ldb.transaction(LEGACY_MEDIA_STORE, 'readwrite');
          tx.objectStore(LEGACY_MEDIA_STORE).delete(videoId);
          tx.oncomplete = () => ldb.close();
          tx.onerror = () => ldb.close();
        } else {
          ldb.close();
        }
      };
    } catch {
      // ignore
    }
  }
}

// Persistent partial download chunks & offline thumbnails (stored inside STORE_MEDIA with key prefixes)
export async function putOfflinePartialBlob(videoId: string, blob: Blob): Promise<void> {
  await putOfflineMediaBlob(`__partial::${videoId}`, blob);
}

export async function getOfflinePartialBlob(videoId: string): Promise<Blob | null> {
  return getOfflineMediaBlob(`__partial::${videoId}`);
}

export async function deleteOfflinePartialBlob(videoId: string): Promise<void> {
  await deleteOfflineMediaBlob(`__partial::${videoId}`);
}

export async function putOfflineThumbBlob(videoId: string, blob: Blob): Promise<void> {
  await putOfflineMediaBlob(`__thumb::${videoId}`, blob);
}

export async function getOfflineThumbBlob(videoId: string): Promise<Blob | null> {
  return getOfflineMediaBlob(`__thumb::${videoId}`);
}

export async function deleteOfflineThumbBlob(videoId: string): Promise<void> {
  await deleteOfflineMediaBlob(`__thumb::${videoId}`);
}

// Persistent Sync Outbox for automatic retry of offline history & download mutations
export type SyncOutboxOpType =
  | 'history_upsert'
  | 'history_delete'
  | 'history_clear'
  | 'import_delete'
  | 'import_clear'
  | 'download_upsert'
  | 'download_delete';

export interface SyncOutboxOp {
  id: string;
  type: SyncOutboxOpType;
  scope: string;
  dedupeKey: string;
  payload: unknown;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

const MAX_OUTBOX_OPS = 500;

export function listSyncOps(scope: string): SyncOutboxOp[] {
  const s = normalizeScope(scope);
  const raw = getIDBValue<SyncOutboxOp[]>(`syncOutbox::${s}`);
  return Array.isArray(raw) ? raw : [];
}

export function enqueueSyncOp(
  scope: string,
  type: SyncOutboxOpType,
  dedupeKey: string,
  payload: unknown,
): void {
  const s = normalizeScope(scope);
  const existing = listSyncOps(s);
  const now = new Date().toISOString();
  const next = existing.filter((op) => {
    // Clearing history supersedes earlier pending history upserts/deletes
    if (type === 'history_clear' && (op.type === 'history_upsert' || op.type === 'history_delete')) {
      return false;
    }
    if (type === 'import_clear' && op.type === 'import_delete') {
      return false;
    }
    return op.dedupeKey !== dedupeKey;
  });
  next.push({
    id: `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    scope: s,
    dedupeKey,
    payload,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  setIDBValue(`syncOutbox::${s}`, next.slice(-MAX_OUTBOX_OPS));
}

export function removeSyncOp(scope: string, opId: string): void {
  const s = normalizeScope(scope);
  const next = listSyncOps(s).filter((op) => op.id !== opId);
  setIDBValue(`syncOutbox::${s}`, next);
}

export function replaceSyncOps(scope: string, ops: SyncOutboxOp[]): void {
  const s = normalizeScope(scope);
  setIDBValue(`syncOutbox::${s}`, ops.slice(-MAX_OUTBOX_OPS));
}

export function clearSyncOpsForScope(scope: string): void {
  const s = normalizeScope(scope);
  setIDBValue(`syncOutbox::${s}`, []);
}

// Separate lazy IndexedDB archive for full Takeout watch history (supports 147,364+ entries without slowing startup)
const TAKEOUT_ARCHIVE_DB = 'tubeplus_takeout_archive_v1';
const TAKEOUT_ARCHIVE_STORE = 'archives';

function openTakeoutArchiveDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(TAKEOUT_ARCHIVE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TAKEOUT_ARCHIVE_STORE)) {
          db.createObjectStore(TAKEOUT_ARCHIVE_STORE, { keyPath: 'scope' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveTakeoutArchive(
  scope: string,
  entries: ImportedWatchHistoryEntry[],
  importedAt: string,
  totalParsed?: number,
): Promise<void> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) return;
  const db = await openTakeoutArchiveDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(TAKEOUT_ARCHIVE_STORE, 'readwrite');
      tx.objectStore(TAKEOUT_ARCHIVE_STORE).put({
        scope: normalizeScope(scope),
        importedAt,
        totalParsed: totalParsed ?? entries.length,
        entries,
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function queryTakeoutArchive(
  scope: string,
  opts: { q?: string; type?: string; offset?: number; limit?: number } = {},
): Promise<{ items: ImportedWatchHistoryEntry[]; totalMatched: number; totalCount: number; totalParsed: number; importedAt?: string; hasMore: boolean } | null> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) return null;
  const db = await openTakeoutArchiveDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TAKEOUT_ARCHIVE_STORE, 'readonly');
      const req = tx.objectStore(TAKEOUT_ARCHIVE_STORE).get(normalizeScope(scope));
      req.onsuccess = () => {
        const rec = req.result as
          | { entries?: ImportedWatchHistoryEntry[]; importedAt?: string; totalParsed?: number }
          | undefined;
        db.close();
        if (!rec || !Array.isArray(rec.entries) || rec.entries.length === 0) {
          resolve(null);
          return;
        }
        const q = (opts.q || '').trim().toLowerCase();
        const kind = opts.type || 'all';
        const offset = Math.max(0, opts.offset || 0);
        const limit = Math.max(1, Math.min(500, opts.limit || 100));

        const matched: ImportedWatchHistoryEntry[] = [];
        for (const e of rec.entries) {
          if (kind === 'shorts' || kind === 'videos') {
            const isShort = e.videoUrl?.toLowerCase().includes('/shorts/') || e.title?.toLowerCase().includes('#shorts');
            if (kind === 'shorts' && !isShort) continue;
            if (kind === 'videos' && isShort) continue;
          }
          if (q) {
            const titleHit = e.title?.toLowerCase().includes(q);
            const chHit = e.channelName?.toLowerCase().includes(q);
            if (!titleHit && !chHit) continue;
          }
          matched.push(e);
        }
        const pageItems = matched.slice(offset, offset + limit);
        resolve({
          items: pageItems,
          totalMatched: matched.length,
          totalCount: rec.entries.length,
          totalParsed: rec.totalParsed || rec.entries.length,
          importedAt: rec.importedAt,
          hasMore: offset + pageItems.length < matched.length,
        });
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteTakeoutArchiveItem(scope: string, videoId: string): Promise<void> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) return;
  const db = await openTakeoutArchiveDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const s = normalizeScope(scope);
      const tx = db.transaction(TAKEOUT_ARCHIVE_STORE, 'readwrite');
      const store = tx.objectStore(TAKEOUT_ARCHIVE_STORE);
      const req = store.get(s);
      req.onsuccess = () => {
        const rec = req.result as { entries?: ImportedWatchHistoryEntry[]; importedAt?: string; totalParsed?: number } | undefined;
        if (rec && Array.isArray(rec.entries)) {
          rec.entries = rec.entries.filter((e) => e.videoId !== videoId && e.id !== videoId);
          store.put({ ...rec, scope: s });
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearTakeoutArchive(scope: string): Promise<void> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) return;
  const db = await openTakeoutArchiveDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(TAKEOUT_ARCHIVE_STORE, 'readwrite');
      tx.objectStore(TAKEOUT_ARCHIVE_STORE).delete(normalizeScope(scope));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
