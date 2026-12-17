import type { Playlist, VideoItem } from '../types';

export const LOCAL_STORE_STORAGE_KEY = 'tubeplus.local.v1';
export const LOCAL_STORE_SCHEMA_VERSION = 1;

const MAX_WATCH_HISTORY = 100;
const MAX_SEARCH_HISTORY = 30;
const MAX_WATCH_LATER = 200;
const MAX_LIKED_VIDEOS = 250;
const MAX_LOCAL_PLAYLISTS = 30;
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

const FORBIDDEN_TOKEN_KEYS = new Set([
  'accessToken',
  'refreshToken',
  'idToken',
  'token',
  'password',
  'secret',
]);

function emptyBucket(): LocalUserBucket {
  return {
    watchHistory: [],
    watchLater: [],
    likedVideos: [],
    playlists: [],
    searchHistory: [],
  };
}

function defaultDocument(): LocalStoreDocument {
  return {
    version: LOCAL_STORE_SCHEMA_VERSION,
    preferences: {},
    buckets: { guest: emptyBucket() },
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
  return {
    id: v.id.trim(),
    sourceType: v.sourceType || 'youtube',
    sourceId: typeof v.sourceId === 'string' ? v.sourceId : v.id.replace(/^yt_/, ''),
    title: typeof v.title === 'string' ? v.title.slice(0, 200) : 'Untitled video',
    description: typeof v.description === 'string' ? v.description.slice(0, 400) : '',
    channelId: typeof v.channelId === 'string' ? v.channelId : '',
    channelName: typeof v.channelName === 'string' ? v.channelName : 'YouTube',
    channelAvatar: typeof v.channelAvatar === 'string' ? v.channelAvatar : '',
    category: typeof v.category === 'string' ? v.category : '',
    tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string').slice(0, 8) : undefined,
    thumbnailUrl: typeof v.thumbnailUrl === 'string' ? v.thumbnailUrl : '',
    durationSeconds: typeof v.durationSeconds === 'number' && Number.isFinite(v.durationSeconds) ? v.durationSeconds : 0,
    viewsCount: typeof v.viewsCount === 'number' && Number.isFinite(v.viewsCount) ? v.viewsCount : 0,
    likesCount: typeof v.likesCount === 'number' && Number.isFinite(v.likesCount) ? v.likesCount : 0,
    publishedAt: typeof v.publishedAt === 'string' ? v.publishedAt : new Date().toISOString(),
    playbackMethod: v.playbackMethod || 'youtube_iframe',
    embedUrl: typeof v.embedUrl === 'string' ? v.embedUrl : undefined,
    isShort: Boolean(v.isShort),
    downloadable: Boolean(v.downloadable),
    status: typeof v.status === 'string' && v.status ? v.status : 'ready',
    likedByMe: v.likedByMe,
    inWatchLater: v.inWatchLater,
    watchProgressSeconds: typeof v.watchProgressSeconds === 'number' ? v.watchProgressSeconds : undefined,
  };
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

function migrateLegacyKeys(storage: Storage, doc: LocalStoreDocument): LocalStoreDocument {
  // Migrate legacy search history if stored under older keys
  try {
    const legacySidebar = storage.getItem('tubeplus_sidebar_collapsed');
    if (legacySidebar === '1' || legacySidebar === 'true') {
      doc.preferences.sidebarCollapsed = true;
    } else if (legacySidebar === '0' || legacySidebar === 'false') {
      doc.preferences.sidebarCollapsed = false;
    }
    const legacySearches = storage.getItem('tubeplus_search_history');
    if (legacySearches && doc.buckets.guest.searchHistory.length === 0) {
      const parsed = JSON.parse(legacySearches);
      if (Array.isArray(parsed)) {
        doc.buckets.guest.searchHistory = parsed
          .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
          .slice(0, MAX_SEARCH_HISTORY)
          .map((q, idx) => ({
            id: `migrated_${idx}`,
            query: q.trim(),
            source: 'youtube',
            createdAt: new Date().toISOString(),
          }));
      }
      storage.removeItem('tubeplus_search_history');
    }
  } catch {
    // Ignore corrupted legacy keys cleanly
  }
  doc.version = LOCAL_STORE_SCHEMA_VERSION;
  doc.migratedAt = new Date().toISOString();
  return doc;
}

export function loadLocalStore(): LocalStoreDocument {
  const storage = getStorage();
  if (!storage) return defaultDocument();
  try {
    const raw = storage.getItem(LOCAL_STORE_STORAGE_KEY);
    if (!raw) {
      const migrated = migrateLegacyKeys(storage, defaultDocument());
      saveLocalStore(migrated);
      return migrated;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('corrupted_local_store');
    }
    const rawDoc = parsed as Partial<LocalStoreDocument>;
    const buckets: Record<string, LocalUserBucket> = {};
    if (rawDoc.buckets && typeof rawDoc.buckets === 'object') {
      for (const [scope, bucket] of Object.entries(rawDoc.buckets)) {
        if (typeof scope === 'string' && scope.trim()) {
          buckets[scope] = sanitizeBucket(bucket);
        }
      }
    }
    if (!buckets.guest) buckets.guest = emptyBucket();
    const normalized: LocalStoreDocument = {
      version: typeof rawDoc.version === 'number' ? rawDoc.version : 0,
      migratedAt: rawDoc.migratedAt,
      preferences: {
        sidebarCollapsed:
          typeof rawDoc.preferences?.sidebarCollapsed === 'boolean'
            ? rawDoc.preferences.sidebarCollapsed
            : undefined,
      },
      buckets,
    };
    if (normalized.version < LOCAL_STORE_SCHEMA_VERSION) {
      const migrated = migrateLegacyKeys(storage, normalized);
      saveLocalStore(migrated);
      return migrated;
    }
    return normalized;
  } catch {
    // Automatic corrupted-data recovery
    const recovered = defaultDocument();
    try {
      storage.removeItem(LOCAL_STORE_STORAGE_KEY);
      storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(recovered));
    } catch {
      // Storage quota disabled
    }
    return recovered;
  }
}

export function saveLocalStore(doc: LocalStoreDocument): boolean {
  const storage = getStorage();
  if (!storage) return false;
  const safeDoc = stripSensitiveKeys({
    ...doc,
    version: LOCAL_STORE_SCHEMA_VERSION,
  }) as LocalStoreDocument;

  try {
    storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(safeDoc));
    return true;
  } catch {
    // Trim oldest history if localStorage quota exceeded
    try {
      for (const key of Object.keys(safeDoc.buckets)) {
        safeDoc.buckets[key].watchHistory = safeDoc.buckets[key].watchHistory.slice(0, 25);
        safeDoc.buckets[key].searchHistory = safeDoc.buckets[key].searchHistory.slice(0, 15);
      }
      storage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(safeDoc));
      return true;
    } catch {
      return false;
    }
  }
}

function scopeKey(userId?: string | null): string {
  return userId && userId.trim() ? userId.trim() : 'guest';
}

function getBucket(doc: LocalStoreDocument, userId?: string | null): LocalUserBucket {
  const k = scopeKey(userId);
  if (!doc.buckets[k]) doc.buckets[k] = emptyBucket();
  return doc.buckets[k];
}

export const localStore = {
  getSchemaVersion(): number {
    return LOCAL_STORE_SCHEMA_VERSION;
  },

  getSidebarCollapsed(): boolean | undefined {
    return loadLocalStore().preferences.sidebarCollapsed;
  },

  setSidebarCollapsed(collapsed: boolean): void {
    const doc = loadLocalStore();
    doc.preferences.sidebarCollapsed = collapsed;
    saveLocalStore(doc);
  },

  // Watch history
  listWatchHistory(userId?: string | null): VideoItem[] {
    const doc = loadLocalStore();
    return [...getBucket(doc, userId).watchHistory]
      .sort((a, b) => Date.parse(b.watchedAt || '') - Date.parse(a.watchedAt || ''))
      .map((e) => ({
        ...e.video,
        watchProgressSeconds: e.positionSeconds,
        watchDurationSeconds: e.watchDurationSeconds,
        completionPercent: e.completionPercent,
        watchedAt: e.watchedAt,
        completed: Boolean(e.completed),
      }));
  },

  recordWatchHistory(
    video: VideoItem,
    positionSeconds = 0,
    completed = false,
    userId?: string | null,
    stats?: { watchedDurationSeconds?: number; durationSeconds?: number }
  ): void {
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const existing = bucket.watchHistory.find((item) => item.video.id === safeVid.id);
    const mergedVideo =
      safeVid.title === 'Saved video' && existing?.video && existing.video.title !== 'Saved video'
        ? existing.video
        : safeVid;
    const prevWatched = existing?.watchDurationSeconds || 0;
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
    const filtered = bucket.watchHistory.filter((item) => item.video.id !== safeVid.id);
    filtered.unshift({
      video: mergedVideo,
      watchedAt: new Date().toISOString(),
      positionSeconds: cleanPos,
      watchDurationSeconds: Math.max(totalWatched, cleanPos),
      durationSeconds: effDuration || undefined,
      completionPercent: completionPercent > 0 ? Math.round(completionPercent * 10) / 10 : undefined,
      completed: isCompleted,
    });
    bucket.watchHistory = filtered.slice(0, MAX_WATCH_HISTORY);
    saveLocalStore(doc);
  },

  replaceWatchHistory(items: VideoItem[], userId?: string | null): void {
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const entries: LocalWatchHistoryEntry[] = [];
    const seen = new Set<string>();
    for (const raw of items || []) {
      const safe = sanitizeVideo(raw);
      if (!safe || seen.has(safe.id)) continue;
      seen.add(safe.id);
      entries.push({
        video: safe,
        watchedAt: raw.watchedAt || safe.publishedAt || new Date().toISOString(),
        positionSeconds: Math.max(0, Math.floor(raw.watchProgressSeconds || 0)),
        watchDurationSeconds:
          typeof raw.watchDurationSeconds === 'number' ? Math.max(0, Math.floor(raw.watchDurationSeconds)) : undefined,
        durationSeconds: safe.durationSeconds > 0 ? safe.durationSeconds : undefined,
        completionPercent: typeof raw.completionPercent === 'number' ? raw.completionPercent : undefined,
        completed: Boolean(raw.completed),
      });
      if (entries.length >= MAX_WATCH_HISTORY) break;
    }
    bucket.watchHistory = entries;
    saveLocalStore(doc);
  },

  removeWatchHistoryItem(videoId: string, userId?: string | null): void {
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    bucket.watchHistory = bucket.watchHistory.filter((e) => e.video.id !== videoId);
    saveLocalStore(doc);
  },

  clearWatchHistory(userId?: string | null): void {
    const doc = loadLocalStore();
    getBucket(doc, userId).watchHistory = [];
    saveLocalStore(doc);
  },

  // Watch later
  listWatchLater(userId?: string | null): VideoItem[] {
    const doc = loadLocalStore();
    return getBucket(doc, userId).watchLater.map((v) => ({ ...v, inWatchLater: true }));
  },

  toggleWatchLater(video: VideoItem, userId?: string | null): boolean {
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return false;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const idx = bucket.watchLater.findIndex((v) => v.id === safeVid.id);
    let saved: boolean;
    if (idx >= 0) {
      bucket.watchLater.splice(idx, 1);
      saved = false;
    } else {
      bucket.watchLater.unshift({ ...safeVid, inWatchLater: true });
      bucket.watchLater = bucket.watchLater.slice(0, MAX_WATCH_LATER);
      saved = true;
    }
    saveLocalStore(doc);
    return saved;
  },

  // Local liked videos fallback
  listLikedVideos(userId?: string | null): VideoItem[] {
    const doc = loadLocalStore();
    return getBucket(doc, userId).likedVideos.map((v) => ({ ...v, likedByMe: true }));
  },

  toggleLikedVideo(video: VideoItem, userId?: string | null): boolean {
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return false;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const idx = bucket.likedVideos.findIndex((v) => v.id === safeVid.id);
    let liked: boolean;
    if (idx >= 0) {
      bucket.likedVideos.splice(idx, 1);
      liked = false;
    } else {
      bucket.likedVideos.unshift({ ...safeVid, likedByMe: true });
      bucket.likedVideos = bucket.likedVideos.slice(0, MAX_LIKED_VIDEOS);
      liked = true;
    }
    saveLocalStore(doc);
    return liked;
  },

  // Local playlists
  listPlaylists(userId?: string | null): Playlist[] {
    const doc = loadLocalStore();
    const uid = scopeKey(userId);
    return getBucket(doc, userId).playlists.map((pl) => ({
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
    const all = this.listPlaylists(userId);
    return all.find((p) => p.id === playlistId) || null;
  },

  createPlaylist(title: string, description = '', isPublic = false, userId?: string | null): Playlist {
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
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
    bucket.playlists.unshift(rec);
    bucket.playlists = bucket.playlists.slice(0, MAX_LOCAL_PLAYLISTS);
    saveLocalStore(doc);
    return {
      id: rec.id,
      userId: scopeKey(userId),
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
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const pl = bucket.playlists.find((p) => p.id === playlistId);
    if (!pl) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) pl.title = patch.title.trim().slice(0, 120);
    if (typeof patch.description === 'string') pl.description = patch.description.trim().slice(0, 300);
    if (typeof patch.isPublic === 'boolean') pl.isPublic = patch.isPublic;
    pl.updatedAt = new Date().toISOString();
    saveLocalStore(doc);
    return {
      id: pl.id,
      userId: scopeKey(userId),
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
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const before = bucket.playlists.length;
    bucket.playlists = bucket.playlists.filter((p) => p.id !== playlistId);
    if (bucket.playlists.length === before) return false;
    saveLocalStore(doc);
    return true;
  },

  addVideoToPlaylist(playlistId: string, video: VideoItem, userId?: string | null): boolean {
    const safeVid = sanitizeVideo(video);
    if (!safeVid) return false;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const pl = bucket.playlists.find((p) => p.id === playlistId);
    if (!pl) return false;
    if (!pl.videos.some((v) => v.id === safeVid.id)) {
      pl.videos.push(safeVid);
      pl.videos = pl.videos.slice(0, MAX_PLAYLIST_VIDEOS);
      pl.updatedAt = new Date().toISOString();
      saveLocalStore(doc);
    }
    return true;
  },

  removeVideoFromPlaylist(playlistId: string, videoId: string, userId?: string | null): void {
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const pl = bucket.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    pl.videos = pl.videos.filter((v) => v.id !== videoId);
    pl.updatedAt = new Date().toISOString();
    saveLocalStore(doc);
  },

  reorderPlaylist(playlistId: string, videoIds: string[], userId?: string | null): void {
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const pl = bucket.playlists.find((p) => p.id === playlistId);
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
    saveLocalStore(doc);
  },

  // Search history
  listSearchHistory(userId?: string | null): LocalSearchEntry[] {
    return loadLocalStore().buckets[scopeKey(userId)]?.searchHistory || [];
  },

  recordSearchQuery(query: string, source = 'youtube', userId?: string | null): void {
    const q = query.trim();
    if (!q) return;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const filtered = bucket.searchHistory.filter((item) => item.query.toLowerCase() !== q.toLowerCase());
    filtered.unshift({
      id: `sh_${Date.now().toString(36)}`,
      query: q.slice(0, 140),
      source,
      createdAt: new Date().toISOString(),
    });
    bucket.searchHistory = filtered.slice(0, MAX_SEARCH_HISTORY);
    saveLocalStore(doc);
  },

  clearSearchHistory(userId?: string | null): void {
    const doc = loadLocalStore();
    getBucket(doc, userId).searchHistory = [];
    saveLocalStore(doc);
  },

  removeSearchHistoryItem(idOrQuery: string, userId?: string | null): void {
    const target = idOrQuery.trim().toLowerCase();
    if (!target) return;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    bucket.searchHistory = bucket.searchHistory.filter(
      (s) => s.id.toLowerCase() !== target && s.query.trim().toLowerCase() !== target
    );
    saveLocalStore(doc);
  },

  upsertRemotePlaylist(playlist: Playlist, userId?: string | null): void {
    if (!playlist?.id) return;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const vids = Array.isArray(playlist.items)
      ? playlist.items.map((v) => sanitizeVideo(v)).filter((v): v is VideoItem => Boolean(v)).slice(0, MAX_PLAYLIST_VIDEOS)
      : [];
    const idx = bucket.playlists.findIndex((p) => p.id === playlist.id);
    const rec: LocalPlaylistRecord = {
      id: playlist.id,
      title: playlist.title || 'Untitled playlist',
      description: playlist.description || '',
      isPublic: Boolean(playlist.isPublic),
      createdAt: playlist.createdAt || new Date().toISOString(),
      updatedAt: playlist.updatedAt || new Date().toISOString(),
      videos: vids.length > 0 ? vids : idx >= 0 ? bucket.playlists[idx].videos : [],
    };
    if (idx >= 0) {
      bucket.playlists[idx] = rec;
    } else {
      bucket.playlists.unshift(rec);
    }
    bucket.playlists = bucket.playlists.slice(0, MAX_LOCAL_PLAYLISTS);
    saveLocalStore(doc);
  },

  mergeRemoteWatchHistory(items: VideoItem[], userId?: string | null): void {
    if (!items?.length) return;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const map = new Map(bucket.watchHistory.map((e) => [e.video.id, e]));
    for (const raw of items) {
      const safe = sanitizeVideo(raw);
      if (!safe) continue;
      const existing = map.get(safe.id);
      if (!existing || existing.video.title === 'Saved video') {
        map.set(safe.id, {
          video: safe,
          watchedAt: existing?.watchedAt || safe.publishedAt || new Date().toISOString(),
          positionSeconds: Math.max(existing?.positionSeconds || 0, raw.watchProgressSeconds || 0),
          completed: existing?.completed,
        });
      }
    }
    bucket.watchHistory = Array.from(map.values()).slice(0, MAX_WATCH_HISTORY);
    saveLocalStore(doc);
  },

  mergeRemoteWatchLater(items: VideoItem[], userId?: string | null): void {
    if (!items?.length) return;
    const doc = loadLocalStore();
    const bucket = getBucket(doc, userId);
    const map = new Map(bucket.watchLater.map((v) => [v.id, v]));
    for (const raw of items) {
      const safe = sanitizeVideo(raw);
      if (!safe) continue;
      const existing = map.get(safe.id);
      if (!existing || existing.title === 'Saved video') {
        map.set(safe.id, { ...safe, inWatchLater: true });
      }
    }
    bucket.watchLater = Array.from(map.values()).slice(0, MAX_WATCH_LATER);
    saveLocalStore(doc);
  },
};
