import type { Playlist, VideoItem } from '../types';
import {
  clearHistoryTombstoneForVideo,
  clearIDBWatchHistoryScope,
  compactVideoForStorage,
  getIDBValue,
  listIDBWatchHistoryRecords,
  normalizeScope,
  removeIDBWatchHistoryRecord,
  resetLocalFirstMemoryCache,
  setIDBValue,
  upsertIDBWatchHistoryRecord,
  type StoredWatchHistoryRecord,
} from './indexedDb';

export const LOCAL_STORE_STORAGE_KEY = 'tubeplus.local.v1';
export const LOCAL_STORE_SCHEMA_VERSION = 1;

const MAX_WATCH_HISTORY = 200;
const MAX_SEARCH_HISTORY = 40;
const MAX_WATCH_LATER = 250;
const MAX_LIKED_VIDEOS = 250;
const MAX_LOCAL_PLAYLISTS = 40;
const MAX_PLAYLIST_VIDEOS = 200;

export interface LocalSearchEntry {
  id: string;
  query: string;
  source?: string;
  createdAt: string;
}

export interface LocalWatchHistoryEntry {
  video: VideoItem;
  watchedAt: string;
  positionSeconds: number;
  watchDurationSeconds?: number;
  durationSeconds?: number;
  completionPercent?: number;
  completed?: boolean;
}

export interface LocalPlaylistRecord {
  id: string;
  title: string;
  description: string;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
  videos: VideoItem[];
}

export interface LocalUserBucket {
  watchHistory: LocalWatchHistoryEntry[];
  watchLater: VideoItem[];
  likedVideos: VideoItem[];
  playlists: LocalPlaylistRecord[];
  searchHistory: LocalSearchEntry[];
}

export interface LocalStoreDocument {
  version: number;
  migratedAt?: string;
  preferences: {
    sidebarCollapsed?: boolean;
  };
  buckets: Record<string, LocalUserBucket>;
}

interface StoredCollections {
  watchLater: VideoItem[];
  likedVideos: VideoItem[];
  playlists: LocalPlaylistRecord[];
  searchHistory: LocalSearchEntry[];
}

const FORBIDDEN_TOKEN_KEYS = new Set([
  'accessToken',
  'refreshToken',
  'idToken',
  'token',
  'password',
  'secret',
]);

let localStorageMarkerWritten = false;

function emptyBucket(): LocalUserBucket {
  return {
    watchHistory: [],
    watchLater: [],
    likedVideos: [],
    playlists: [],
    searchHistory: [],
  };
}

function emptyCollections(): StoredCollections {
  return {
    watchLater: [],
    likedVideos: [],
    playlists: [],
    searchHistory: [],
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeVideo(v: Partial<VideoItem> | null | undefined): VideoItem | null {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !v.id.trim()) {
    return null;
  }
  return compactVideoForStorage({
    id: v.id.trim(),
    sourceType: v.sourceType || 'youtube',
    sourceId: typeof v.sourceId === 'string' ? v.sourceId : v.id.replace(/^yt_/, ''),
    title: typeof v.title === 'string' ? v.title : 'Untitled video',
    description: typeof v.description === 'string' ? v.description : '',
    channelId: typeof v.channelId === 'string' ? v.channelId : '',
    channelName: typeof v.channelName === 'string' ? v.channelName : 'YouTube',
    channelAvatar: typeof v.channelAvatar === 'string' ? v.channelAvatar : '',
    channelHandle: typeof v.channelHandle === 'string' ? v.channelHandle : undefined,
    category: typeof v.category === 'string' ? v.category : '',
    tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string').slice(0, 8) : undefined,
    thumbnailUrl: typeof v.thumbnailUrl === 'string' ? v.thumbnailUrl : '',
    durationSeconds: typeof v.durationSeconds === 'number' && Number.isFinite(v.durationSeconds) ? v.durationSeconds : 0,
    viewsCount: typeof v.viewsCount === 'number' && Number.isFinite(v.viewsCount) ? v.viewsCount : 0,
    likesCount: typeof v.likesCount === 'number' && Number.isFinite(v.likesCount) ? v.likesCount : 0,
    publishedAt: typeof v.publishedAt === 'string' ? v.publishedAt : new Date().toISOString(),
    playbackMethod: v.playbackMethod || 'youtube_iframe',
    embedUrl: typeof v.embedUrl === 'string' ? v.embedUrl : undefined,
    streamUrl: typeof v.streamUrl === 'string' ? v.streamUrl : undefined,
    mp4Url: typeof v.mp4Url === 'string' ? v.mp4Url : undefined,
    hlsUrl: typeof v.hlsUrl === 'string' ? v.hlsUrl : undefined,
    sourceUrl: typeof v.sourceUrl === 'string' ? v.sourceUrl : undefined,
    isShort: Boolean(v.isShort),
    downloadable: Boolean(v.downloadable),
    status: typeof v.status === 'string' && v.status ? v.status : 'ready',
    likedByMe: v.likedByMe,
    inWatchLater: v.inWatchLater,
    subscribedToChannel: v.subscribedToChannel,
    watchProgressSeconds: typeof v.watchProgressSeconds === 'number' ? v.watchProgressSeconds : undefined,
    watchDurationSeconds: typeof v.watchDurationSeconds === 'number' ? v.watchDurationSeconds : undefined,
    completionPercent: typeof v.completionPercent === 'number' ? v.completionPercent : undefined,
    watchedAt: typeof v.watchedAt === 'string' ? v.watchedAt : undefined,
    completed: v.completed,
    availabilityStatus: v.availabilityStatus,
  });
}

function sanitizeBucket(raw: unknown): LocalUserBucket {
  if (!raw || typeof raw !== 'object') {
    return emptyBucket();
  }
  const obj = raw as Partial<LocalUserBucket>;
  const watchHistory: LocalWatchHistoryEntry[] = [];
  if (Array.isArray(obj.watchHistory)) {
    for (const item of obj.watchHistory) {
      if (!item || typeof item !== 'object') continue;
      const vid = sanitizeVideo((item as LocalWatchHistoryEntry).video);
      if (!vid) continue;
      watchHistory.push({
        video: vid,
        watchedAt: typeof item.watchedAt === 'string' ? item.watchedAt : new Date().toISOString(),
        positionSeconds: typeof item.positionSeconds === 'number' && item.positionSeconds >= 0 ? item.positionSeconds : 0,
        watchDurationSeconds:
          typeof item.watchDurationSeconds === 'number' && item.watchDurationSeconds >= 0
            ? item.watchDurationSeconds
            : undefined,
        durationSeconds:
          typeof item.durationSeconds === 'number' && item.durationSeconds > 0 ? item.durationSeconds : undefined,
        completionPercent:
          typeof item.completionPercent === 'number' && item.completionPercent >= 0 ? item.completionPercent : undefined,
        completed: Boolean(item.completed),
      });
      if (watchHistory.length >= MAX_WATCH_HISTORY) break;
    }
  }

  const watchLater = Array.isArray(obj.watchLater)
    ? obj.watchLater.map((v) => sanitizeVideo(v)).filter((v): v is VideoItem => Boolean(v)).slice(0, MAX_WATCH_LATER)
    : [];

  const likedVideos = Array.isArray(obj.likedVideos)
    ? obj.likedVideos.map((v) => sanitizeVideo(v)).filter((v): v is VideoItem => Boolean(v)).slice(0, MAX_LIKED_VIDEOS)
    : [];

  const playlists: LocalPlaylistRecord[] = [];
  if (Array.isArray(obj.playlists)) {
    for (const pl of obj.playlists) {
      if (!pl || typeof pl !== 'object' || typeof pl.id !== 'string' || typeof pl.title !== 'string') continue;
      playlists.push({
        id: pl.id,
        title: pl.title.slice(0, 120),
        description: typeof pl.description === 'string' ? pl.description.slice(0, 300) : '',
        isPublic: Boolean(pl.isPublic),
        createdAt: typeof pl.createdAt === 'string' ? pl.createdAt : new Date().toISOString(),
        updatedAt: typeof pl.updatedAt === 'string' ? pl.updatedAt : new Date().toISOString(),
        videos: Array.isArray(pl.videos)
          ? pl.videos.map((v) => sanitizeVideo(v)).filter((v): v is VideoItem => Boolean(v)).slice(0, MAX_PLAYLIST_VIDEOS)
          : [],
      });
      if (playlists.length >= MAX_LOCAL_PLAYLISTS) break;
    }
  }

  const searchHistory: LocalSearchEntry[] = [];
  if (Array.isArray(obj.searchHistory)) {
    for (const s of obj.searchHistory) {
      if (!s || typeof s !== 'object' || typeof s.query !== 'string' || !s.query.trim()) continue;
      searchHistory.push({
        id: typeof s.id === 'string' ? s.id : `q_${searchHistory.length}`,
        query: s.query.trim().slice(0, 140),
        source: typeof s.source === 'string' ? s.source : 'youtube',
        createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
      });
      if (searchHistory.length >= MAX_SEARCH_HISTORY) break;
    }
  }

  return { watchHistory, watchLater, likedVideos, playlists, searchHistory };
}

function stripSensitiveKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitiveKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_TOKEN_KEYS.has(k)) continue;
      out[k] = stripSensitiveKeys(v);
    }
    return out;
  }
  return value;
}

function collectionsKey(scope: string): string {
  return `bucket::${normalizeScope(scope)}`;
}

function getCollections(scope: string): StoredCollections {
  const s = normalizeScope(scope);
  const existing = getIDBValue<StoredCollections>(collectionsKey(s));
  if (existing && typeof existing === 'object') {
    return existing;
  }
  const empty = emptyCollections();
  setIDBValue(collectionsKey(s), empty);
  return empty;
}

function saveCollections(scope: string, cols: StoredCollections): void {
  const s = normalizeScope(scope);
  const cleaned = stripSensitiveKeys(cols) as StoredCollections;
  setIDBValue(collectionsKey(s), cleaned);
}

function importBucketIntoIDB(scope: string, rawBucket: LocalUserBucket): void {
  const s = normalizeScope(scope);
  const b = sanitizeBucket(rawBucket);
  if (b.watchHistory.length > 0) {
    for (const entry of b.watchHistory) {
      upsertIDBWatchHistoryRecord({
        compoundKey: `${s}::${entry.video.id}`,
        userScope: s,
        videoId: entry.video.id,
        title: entry.video.title,
        thumbnailUrl: entry.video.thumbnailUrl,
        channelId: entry.video.channelId,
        channelName: entry.video.channelName,
        channelAvatar: entry.video.channelAvatar,
        durationSeconds: entry.durationSeconds || entry.video.durationSeconds || 0,
        positionSeconds: entry.positionSeconds,
        watchedDurationSeconds: entry.watchDurationSeconds || entry.positionSeconds,
        completionPercent: entry.completionPercent || 0,
        completed: Boolean(entry.completed),
        watchedAt: entry.watchedAt,
        video: entry.video,
      });
    }
  }
  const current = getCollections(s);
  saveCollections(s, {
    watchLater: b.watchLater.length > 0 ? b.watchLater : current.watchLater,
    likedVideos: b.likedVideos.length > 0 ? b.likedVideos : current.likedVideos,
    playlists: b.playlists.length > 0 ? b.playlists : current.playlists,
    searchHistory: b.searchHistory.length > 0 ? b.searchHistory : current.searchHistory,
  });
}

function ensureSessionConsistency(): Storage | null {
  const storage = getStorage();
  if (!storage) return null;
  // In unit tests (where localStorage.clear() is called between tests and IDB isn't present),
  // clear stale in-memory caches cleanly so each test starts isolated.
  if (localStorageMarkerWritten && !storage.getItem(LOCAL_STORE_STORAGE_KEY) && typeof indexedDB === 'undefined') {
    resetLocalFirstMemoryCache();
    localStorageMarkerWritten = false;
  }
  return storage;
}

function readPreferencesOnly(storage: Storage | null): { version: number; migratedAt?: string; preferences: { sidebarCollapsed?: boolean } } {
  const basePrefs = {
    version: LOCAL_STORE_SCHEMA_VERSION,
    migratedAt: undefined as string | undefined,
    preferences: {} as { sidebarCollapsed?: boolean },
  };
  if (!storage) return basePrefs;

  try {
    const raw = storage.getItem(LOCAL_STORE_STORAGE_KEY);
    let legacyMigrated = false;

    if (!raw) {
      const legacySidebar = storage.getItem('tubeplus_sidebar_collapsed');
      if (legacySidebar === '1' || legacySidebar === 'true') {
        basePrefs.preferences.sidebarCollapsed = true;
        legacyMigrated = true;
      } else if (legacySidebar === '0' || legacySidebar === 'false') {
        basePrefs.preferences.sidebarCollapsed = false;
        legacyMigrated = true;
      }
      const legacySearches = storage.getItem('tubeplus_search_history');
      if (legacySearches) {
        const parsedSearches = JSON.parse(legacySearches);
        if (Array.isArray(parsedSearches)) {
          const cols = getCollections('guest');
          if (cols.searchHistory.length === 0) {
            cols.searchHistory = parsedSearches
              .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
              .slice(0, MAX_SEARCH_HISTORY)
              .map((q, idx) => ({
                id: `migrated_${idx}`,
                query: q.trim(),
                source: 'youtube',
                createdAt: new Date().toISOString(),
              }));
            saveCollections('guest', cols);
          }
        }
        storage.removeItem('tubeplus_search_history');
        legacyMigrated = true;
      }
      basePrefs.migratedAt = new Date().toISOString();
      if (legacyMigrated || !storage.getItem(LOCAL_STORE_STORAGE_KEY)) {
        storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(basePrefs));
        localStorageMarkerWritten = true;
      }
      return basePrefs;
    }

    const parsed = JSON.parse(raw) as Partial<LocalStoreDocument>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('corrupted_local_store');
    }

    // Migrate any oversized legacy buckets out of localStorage into IndexedDB immediately
    if (parsed.buckets && typeof parsed.buckets === 'object' && Object.keys(parsed.buckets).length > 0) {
      for (const [sc, bucket] of Object.entries(parsed.buckets)) {
        if (typeof sc === 'string' && sc.trim()) {
          importBucketIntoIDB(sc, bucket);
        }
      }
      basePrefs.migratedAt = new Date().toISOString();
      if (typeof parsed.preferences?.sidebarCollapsed === 'boolean') {
        basePrefs.preferences.sidebarCollapsed = parsed.preferences.sidebarCollapsed;
      }
      storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(basePrefs));
      localStorageMarkerWritten = true;
      return basePrefs;
    }

    basePrefs.version = typeof parsed.version === 'number' ? parsed.version : LOCAL_STORE_SCHEMA_VERSION;
    basePrefs.migratedAt = parsed.migratedAt;
    if (typeof parsed.preferences?.sidebarCollapsed === 'boolean') {
      basePrefs.preferences.sidebarCollapsed = parsed.preferences.sidebarCollapsed;
    }
    return basePrefs;
  } catch {
    resetLocalFirstMemoryCache();
    const recovered = {
      version: LOCAL_STORE_SCHEMA_VERSION,
      migratedAt: new Date().toISOString(),
      preferences: {},
    };
    try {
      storage.removeItem(LOCAL_STORE_STORAGE_KEY);
      storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(recovered));
      localStorageMarkerWritten = true;
    } catch {
      // ignore storage errors
    }
    return recovered;
  }
}

export function loadLocalStore(): LocalStoreDocument {
  const storage = ensureSessionConsistency();
  const prefDoc = readPreferencesOnly(storage);
  const guestCols = getCollections('guest');
  const guestHist = listIDBWatchHistoryRecords('guest').map((r) => ({
    video: r.video,
    watchedAt: r.watchedAt,
    positionSeconds: r.positionSeconds,
    watchDurationSeconds: r.watchedDurationSeconds,
    durationSeconds: r.durationSeconds,
    completionPercent: r.completionPercent,
    completed: r.completed,
  }));
  return {
    version: prefDoc.version || LOCAL_STORE_SCHEMA_VERSION,
    migratedAt: prefDoc.migratedAt,
    preferences: prefDoc.preferences,
    buckets: {
      guest: {
        watchHistory: guestHist,
        watchLater: guestCols.watchLater,
        likedVideos: guestCols.likedVideos,
        playlists: guestCols.playlists,
        searchHistory: guestCols.searchHistory,
      },
    },
  };
}

export function saveLocalStore(doc: LocalStoreDocument): boolean {
  const storage = ensureSessionConsistency();
  if (doc.buckets) {
    for (const [scope, bucket] of Object.entries(doc.buckets)) {
      importBucketIntoIDB(scope, bucket);
    }
  }
  const slimPrefs = stripSensitiveKeys({
    version: LOCAL_STORE_SCHEMA_VERSION,
    migratedAt: doc.migratedAt,
    preferences: {
      sidebarCollapsed: doc.preferences?.sidebarCollapsed,
    },
  });
  if (!storage) return false;
  try {
    storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(slimPrefs));
    localStorageMarkerWritten = true;
    return true;
  } catch {
    return false;
  }
}

function recordToVideoItem(r: StoredWatchHistoryRecord): VideoItem {
  return {
    ...r.video,
    watchProgressSeconds: r.positionSeconds,
    watchDurationSeconds: r.watchedDurationSeconds,
    completionPercent: r.completionPercent,
    watchedAt: r.watchedAt,
    completed: Boolean(r.completed),
  };
}

export const localStore = {
  getSchemaVersion(): number {
    return LOCAL_STORE_SCHEMA_VERSION;
  },

  getSidebarCollapsed(): boolean | undefined {
    const storage = ensureSessionConsistency();
    return readPreferencesOnly(storage).preferences.sidebarCollapsed;
  },

  setSidebarCollapsed(collapsed: boolean): void {
    const storage = ensureSessionConsistency();
    const cur = readPreferencesOnly(storage);
    cur.preferences.sidebarCollapsed = collapsed;
    if (storage) {
      try {
        storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(cur));
        localStorageMarkerWritten = true;
      } catch {
        // ignore storage errors
      }
    }
  },

  // Watch history (IndexedDB backed)
  listWatchHistory(userId?: string | null): VideoItem[] {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    return listIDBWatchHistoryRecords(s).map(recordToVideoItem);
  },

  recordWatchHistory(
    video: VideoItem,
    positionSeconds = 0,
    completed = false,
    userId?: string | null,
    stats?: { watchedDurationSeconds?: number; durationSeconds?: number }
  ): void {
    ensureSessionConsistency();
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return;
    const s = normalizeScope(userId);
    clearHistoryTombstoneForVideo(s, safeVid.id);

    const existing = listIDBWatchHistoryRecords(s).find((r) => r.videoId === safeVid.id);
    const mergedVideo =
      safeVid.title === 'Saved video' && existing?.video && existing.video.title !== 'Saved video'
        ? existing.video
        : safeVid;
    const prevWatched = existing?.watchedDurationSeconds || 0;
    const deltaWatched = Math.max(0, Math.floor(stats?.watchedDurationSeconds || 0));
    const totalWatched = prevWatched + deltaWatched;
    const effDuration = Math.max(
      0,
      Math.floor(stats?.durationSeconds || mergedVideo.durationSeconds || existing?.durationSeconds || 0)
    );
    const cleanPos = Math.max(0, Math.floor(positionSeconds));
    let completionPercent = existing?.completionPercent || 0;
    if (effDuration > 0) {
      const best = Math.max(cleanPos, Math.min(effDuration, totalWatched));
      const nextPct = Math.min(100, (best * 100) / effDuration);
      if (nextPct > completionPercent) completionPercent = nextPct;
    }
    const isCompleted = Boolean(completed || existing?.completed || completionPercent >= 90);
    const prevMs = existing?.watchedAt ? Date.parse(existing.watchedAt) : 0;
    const nowMs = Date.now();
    const watchedAtIso = new Date(nowMs <= prevMs ? prevMs + 1 : nowMs).toISOString();

    upsertIDBWatchHistoryRecord({
      compoundKey: `${s}::${safeVid.id}`,
      userScope: s,
      videoId: safeVid.id,
      title: mergedVideo.title,
      thumbnailUrl: mergedVideo.thumbnailUrl,
      channelId: mergedVideo.channelId,
      channelName: mergedVideo.channelName,
      channelAvatar: mergedVideo.channelAvatar,
      durationSeconds: effDuration,
      positionSeconds: cleanPos,
      watchedDurationSeconds: Math.max(totalWatched, cleanPos),
      completionPercent: completionPercent > 0 ? Math.round(completionPercent * 10) / 10 : 0,
      completed: isCompleted,
      watchedAt: watchedAtIso,
      video: {
        ...mergedVideo,
        durationSeconds: effDuration || mergedVideo.durationSeconds,
      },
    });
  },

  replaceWatchHistory(items: VideoItem[], userId?: string | null): void {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const existingMap = new Map(listIDBWatchHistoryRecords(s).map((r) => [r.videoId, r]));
    const incomingIds = new Set<string>();
    for (const raw of items || []) {
      const safe = sanitizeVideo(raw);
      if (!safe) continue;
      incomingIds.add(safe.id);
      const prev = existingMap.get(safe.id);
      const watchedAt = raw.watchedAt || prev?.watchedAt || safe.publishedAt || new Date().toISOString();
      const pos = Math.max(prev?.positionSeconds || 0, Math.floor(raw.watchProgressSeconds || 0));
      const dur = Math.max(prev?.durationSeconds || 0, safe.durationSeconds || 0);
      const watchedDur = Math.max(
        prev?.watchedDurationSeconds || 0,
        typeof raw.watchDurationSeconds === 'number' ? Math.max(0, Math.floor(raw.watchDurationSeconds)) : 0
      );
      const pct = Math.max(prev?.completionPercent || 0, typeof raw.completionPercent === 'number' ? raw.completionPercent : 0);
      upsertIDBWatchHistoryRecord({
        compoundKey: `${s}::${safe.id}`,
        userScope: s,
        videoId: safe.id,
        title: safe.title,
        thumbnailUrl: safe.thumbnailUrl,
        channelId: safe.channelId,
        channelName: safe.channelName,
        channelAvatar: safe.channelAvatar,
        durationSeconds: dur,
        positionSeconds: pos,
        watchedDurationSeconds: watchedDur,
        completionPercent: pct,
        completed: Boolean(raw.completed || prev?.completed),
        watchedAt,
        video: safe,
      });
    }
    for (const prev of existingMap.values()) {
      if (!incomingIds.has(prev.videoId)) {
        removeIDBWatchHistoryRecord(s, prev.videoId);
      }
    }
  },

  removeWatchHistoryItem(videoId: string, userId?: string | null): void {
    ensureSessionConsistency();
    removeIDBWatchHistoryRecord(normalizeScope(userId), videoId);
  },

  clearWatchHistory(userId?: string | null): void {
    ensureSessionConsistency();
    clearIDBWatchHistoryScope(normalizeScope(userId));
  },

  // Watch later
  listWatchLater(userId?: string | null): VideoItem[] {
    ensureSessionConsistency();
    return getCollections(normalizeScope(userId)).watchLater.map((v) => ({ ...v, inWatchLater: true }));
  },

  toggleWatchLater(video: VideoItem, userId?: string | null): boolean {
    ensureSessionConsistency();
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return false;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const idx = cols.watchLater.findIndex((v) => v.id === safeVid.id);
    let saved: boolean;
    if (idx >= 0) {
      cols.watchLater.splice(idx, 1);
      saved = false;
    } else {
      cols.watchLater.unshift({ ...safeVid, inWatchLater: true });
      cols.watchLater = cols.watchLater.slice(0, MAX_WATCH_LATER);
      saved = true;
    }
    saveCollections(s, cols);
    return saved;
  },

  // Local liked videos
  listLikedVideos(userId?: string | null): VideoItem[] {
    ensureSessionConsistency();
    return getCollections(normalizeScope(userId)).likedVideos.map((v) => ({ ...v, likedByMe: true }));
  },

  toggleLikedVideo(video: VideoItem, userId?: string | null): boolean {
    ensureSessionConsistency();
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return false;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const idx = cols.likedVideos.findIndex((v) => v.id === safeVid.id);
    let liked: boolean;
    if (idx >= 0) {
      cols.likedVideos.splice(idx, 1);
      liked = false;
    } else {
      cols.likedVideos.unshift({ ...safeVid, likedByMe: true });
      cols.likedVideos = cols.likedVideos.slice(0, MAX_LIKED_VIDEOS);
      liked = true;
    }
    saveCollections(s, cols);
    return liked;
  },

  // Local playlists
  listPlaylists(userId?: string | null): Playlist[] {
    ensureSessionConsistency();
    const uid = normalizeScope(userId);
    return getCollections(uid).playlists.map((pl) => ({
      id: pl.id,
      userId: uid,
      title: pl.title,
      description: pl.description,
      isPublic: pl.isPublic,
      thumbnailUrl: pl.videos[0]?.thumbnailUrl,
      items: pl.videos,
      itemCount: pl.videos.length,
      createdAt: pl.createdAt,
      updatedAt: pl.updatedAt,
    }));
  },

  getPlaylist(playlistId: string, userId?: string | null): Playlist | null {
    return this.listPlaylists(userId).find((p) => p.id === playlistId) || null;
  },

  createPlaylist(title: string, description = '', isPublic = false, userId?: string | null): Playlist {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const now = new Date().toISOString();
    const rec: LocalPlaylistRecord = {
      id: `localpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim() || 'Untitled playlist',
      description: description.trim(),
      isPublic,
      createdAt: now,
      updatedAt: now,
      videos: [],
    };
    cols.playlists.unshift(rec);
    cols.playlists = cols.playlists.slice(0, MAX_LOCAL_PLAYLISTS);
    saveCollections(s, cols);
    return {
      id: rec.id,
      userId: s,
      title: rec.title,
      description: rec.description,
      isPublic: rec.isPublic,
      items: rec.videos,
      itemCount: 0,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  },

  updatePlaylist(playlistId: string, patch: { title?: string; description?: string; isPublic?: boolean }, userId?: string | null): Playlist | null {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const pl = cols.playlists.find((p) => p.id === playlistId);
    if (!pl) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) pl.title = patch.title.trim().slice(0, 120);
    if (typeof patch.description === 'string') pl.description = patch.description.trim().slice(0, 300);
    if (typeof patch.isPublic === 'boolean') pl.isPublic = patch.isPublic;
    pl.updatedAt = new Date().toISOString();
    saveCollections(s, cols);
    return {
      id: pl.id,
      userId: s,
      title: pl.title,
      description: pl.description,
      isPublic: pl.isPublic,
      thumbnailUrl: pl.videos[0]?.thumbnailUrl,
      items: pl.videos,
      itemCount: pl.videos.length,
      createdAt: pl.createdAt,
      updatedAt: pl.updatedAt,
    };
  },

  deletePlaylist(playlistId: string, userId?: string | null): boolean {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const before = cols.playlists.length;
    cols.playlists = cols.playlists.filter((p) => p.id !== playlistId);
    if (cols.playlists.length === before) return false;
    saveCollections(s, cols);
    return true;
  },

  addVideoToPlaylist(playlistId: string, video: VideoItem, userId?: string | null): boolean {
    ensureSessionConsistency();
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return false;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const pl = cols.playlists.find((p) => p.id === playlistId);
    if (!pl) return false;
    if (!pl.videos.some((v) => v.id === safeVid.id)) {
      pl.videos.push(safeVid);
      pl.videos = pl.videos.slice(0, MAX_PLAYLIST_VIDEOS);
      pl.updatedAt = new Date().toISOString();
      saveCollections(s, cols);
    }
    return true;
  },

  removeVideoFromPlaylist(playlistId: string, videoId: string, userId?: string | null): void {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const pl = cols.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    pl.videos = pl.videos.filter((v) => v.id !== videoId);
    pl.updatedAt = new Date().toISOString();
    saveCollections(s, cols);
  },

  reorderPlaylist(playlistId: string, videoIds: string[], userId?: string | null): void {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const pl = cols.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const map = new Map(pl.videos.map((v) => [v.id, v]));
    const reordered: VideoItem[] = [];
    for (const id of videoIds) {
      const v = map.get(id);
      if (v) {
        reordered.push(v);
        map.delete(id);
      }
    }
    for (const rem of map.values()) reordered.push(rem);
    pl.videos = reordered;
    pl.updatedAt = new Date().toISOString();
    saveCollections(s, cols);
  },

  // Search history
  listSearchHistory(userId?: string | null): LocalSearchEntry[] {
    ensureSessionConsistency();
    return [...getCollections(normalizeScope(userId)).searchHistory];
  },

  recordSearchQuery(query: string, source = 'youtube', userId?: string | null): void {
    ensureSessionConsistency();
    const q = query.trim();
    if (!q) return;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const filtered = cols.searchHistory.filter((item) => item.query.toLowerCase() !== q.toLowerCase());
    filtered.unshift({
      id: `sh_${Date.now().toString(36)}`,
      query: q.slice(0, 140),
      source,
      createdAt: new Date().toISOString(),
    });
    cols.searchHistory = filtered.slice(0, MAX_SEARCH_HISTORY);
    saveCollections(s, cols);
  },

  clearSearchHistory(userId?: string | null): void {
    ensureSessionConsistency();
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    cols.searchHistory = [];
    saveCollections(s, cols);
  },

  removeSearchHistoryItem(idOrQuery: string, userId?: string | null): void {
    ensureSessionConsistency();
    const target = idOrQuery.trim().toLowerCase();
    if (!target) return;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    cols.searchHistory = cols.searchHistory.filter(
      (item) => item.id.toLowerCase() !== target && item.query.trim().toLowerCase() !== target
    );
    saveCollections(s, cols);
  },

  upsertRemotePlaylist(playlist: Playlist, userId?: string | null): void {
    ensureSessionConsistency();
    if (!playlist?.id) return;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const vids = Array.isArray(playlist.items)
      ? playlist.items.map((v) => sanitizeVideo(v)).filter((v): v is VideoItem => Boolean(v)).slice(0, MAX_PLAYLIST_VIDEOS)
      : [];
    const idx = cols.playlists.findIndex((p) => p.id === playlist.id);
    const rec: LocalPlaylistRecord = {
      id: playlist.id,
      title: playlist.title || 'Untitled playlist',
      description: playlist.description || '',
      isPublic: Boolean(playlist.isPublic),
      createdAt: playlist.createdAt || new Date().toISOString(),
      updatedAt: playlist.updatedAt || new Date().toISOString(),
      videos: vids.length > 0 ? vids : idx >= 0 ? cols.playlists[idx].videos : [],
    };
    if (idx >= 0) {
      cols.playlists[idx] = rec;
    } else {
      cols.playlists.unshift(rec);
    }
    cols.playlists = cols.playlists.slice(0, MAX_LOCAL_PLAYLISTS);
    saveCollections(s, cols);
  },

  mergeRemoteWatchHistory(items: VideoItem[], userId?: string | null): void {
    ensureSessionConsistency();
    if (!items?.length) return;
    const s = normalizeScope(userId);
    const map = new Map(listIDBWatchHistoryRecords(s).map((e) => [e.videoId, e]));
    for (const raw of items) {
      const safe = sanitizeVideo(raw);
      if (!safe) continue;
      const existing = map.get(safe.id);
      if (!existing || existing.video.title === 'Saved video') {
        const pos = Math.max(existing?.positionSeconds || 0, Math.floor(raw.watchProgressSeconds || 0));
        const dur = Math.max(existing?.durationSeconds || 0, safe.durationSeconds || 0);
        const wDur = Math.max(
          existing?.watchedDurationSeconds || 0,
          typeof raw.watchDurationSeconds === 'number' ? raw.watchDurationSeconds : pos
        );
        const pct = Math.max(existing?.completionPercent || 0, typeof raw.completionPercent === 'number' ? raw.completionPercent : 0);
        upsertIDBWatchHistoryRecord({
          compoundKey: `${s}::${safe.id}`,
          userScope: s,
          videoId: safe.id,
          title: safe.title,
          thumbnailUrl: safe.thumbnailUrl,
          channelId: safe.channelId,
          channelName: safe.channelName,
          channelAvatar: safe.channelAvatar,
          durationSeconds: dur,
          positionSeconds: pos,
          watchedDurationSeconds: wDur,
          completionPercent: pct,
          completed: Boolean(existing?.completed || raw.completed),
          watchedAt: raw.watchedAt || existing?.watchedAt || safe.publishedAt || new Date().toISOString(),
          video: safe,
        });
      }
    }
  },

  mergeRemoteWatchLater(items: VideoItem[], userId?: string | null): void {
    ensureSessionConsistency();
    if (!items?.length) return;
    const s = normalizeScope(userId);
    const cols = getCollections(s);
    const map = new Map(cols.watchLater.map((v) => [v.id, v]));
    for (const raw of items) {
      const safe = sanitizeVideo(raw);
      if (!safe) continue;
      const existing = map.get(safe.id);
      if (!existing || existing.title === 'Saved video') {
        map.set(safe.id, { ...safe, inWatchLater: true });
      }
    }
    cols.watchLater = Array.from(map.values()).slice(0, MAX_WATCH_LATER);
    saveCollections(s, cols);
  },
};
