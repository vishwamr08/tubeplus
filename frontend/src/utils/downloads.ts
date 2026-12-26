import { useEffect, useState } from 'react';
import { ApiError, api, getApiBaseUrl, getStoredToken } from '../api/client';
import {
  cancelNativeDownload,
  convertNativeFileSrc,
  deleteNativeDownload,
  exportNativeDownload,
  getNativeStorageStats,
  isNativeApp,
  listenNativeDownloads,
  pauseNativeDownload,
  startNativeDownload,
} from '../native/capacitor';
import type { VideoItem } from '../types';
import { resolveMediaUrl } from './format';
import {
  deleteOfflineMediaBlob,
  deleteOfflinePartialBlob,
  deleteOfflineThumbBlob,
  enqueueSyncOp,
  getIDBValue,
  getOfflineMediaBlob,
  getOfflinePartialBlob,
  getOfflineThumbBlob,
  IDB_HYDRATED_EVENT,
  putOfflineMediaBlob,
  putOfflinePartialBlob,
  putOfflineThumbBlob,
  setIDBValue,
} from './indexedDb';

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed';

export interface DownloadedVideoRecord {
  videoId: string;
  userId: string;
  title: string;
  description?: string;
  channelName: string;
  channelId: string;
  thumbnailUrl: string;
  durationSeconds: number;
  quality: string;
  status: DownloadStatus;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  speedBytesPerSec?: number;
  fileUri?: string;
  downloadUrl?: string;
  mimeType?: string;
  filename?: string;
  offlineCached?: boolean;
  offlineThumbCached?: boolean;
  error?: string;
  updatedAt: string;
  video: VideoItem;
}

interface QueuedDownloadJob {
  key: string;
  video: VideoItem;
  quality: string;
  downloadUrl: string;
  userId: string;
  resolve: (rec: DownloadedVideoRecord) => void;
  reject: (err: Error) => void;
}

const DOWNLOADS_META_KEY = 'tubeplus_downloads_v1';
const DOWNLOADS_IDB_KEY = 'downloads::all';
const DOWNLOADS_EVENT = 'tubeplus-downloads-changed';
const DEFAULT_MAX_CONCURRENT = 2;
const PARTIAL_FLUSH_BYTES = 1024 * 1024; // Persist partial chunk to IDB every 1 MiB during active download

let legacyDownloadsMigrated = false;
let stuckDownloadsRecovered = false;
let maxConcurrentDownloads = DEFAULT_MAX_CONCURRENT;

// In-memory active Web controllers, queue & partial chunk buffers (backed by IndexedDB for refresh survival)
const activeWebControllers = new Map<string, AbortController>();
const inflightDownloads = new Map<string, Promise<DownloadedVideoRecord>>();
const pendingQueue: QueuedDownloadJob[] = [];
const syncedDownloadUsers = new Set<string>();
const webPartialChunks = new Map<string, { chunks: Uint8Array[]; downloaded: number; total: number; lastPersisted: number }>();

function recordKey(videoId: string, userId = 'guest'): string {
  return `${userId || 'guest'}::${videoId}`;
}

export function setMaxConcurrentDownloads(limit: number): void {
  maxConcurrentDownloads = Math.max(1, Math.min(5, Math.floor(limit || DEFAULT_MAX_CONCURRENT)));
  drainDownloadQueue();
}

export function getMaxConcurrentDownloads(): number {
  return maxConcurrentDownloads;
}

export function getDownloadQueueStats(userId?: string): {
  active: number;
  queued: number;
  paused: number;
  completed: number;
  failed: number;
  total: number;
} {
  const records = listUserDownloadRecords(userId);
  const stats = { active: 0, queued: 0, paused: 0, completed: 0, failed: 0, total: records.length };
  for (const r of records) {
    if (r.status === 'downloading') stats.active++;
    else if (r.status === 'queued') stats.queued++;
    else if (r.status === 'paused') stats.paused++;
    else if (r.status === 'completed') stats.completed++;
    else if (r.status === 'failed') stats.failed++;
  }
  return stats;
}

function activeDownloadCount(): number {
  return activeWebControllers.size;
}

function drainDownloadQueue(): void {
  while (activeDownloadCount() < maxConcurrentDownloads && pendingQueue.length > 0) {
    const job = pendingQueue.shift();
    if (!job) break;
    const current = getDownloadRecord(job.video.id, job.userId);
    if (current?.status === 'paused') {
      job.resolve(current);
      continue;
    }
    if (!current) {
      job.reject(new Error('Download cancelled'));
      continue;
    }
    void executeAuthorizedDownload(job.video, job.quality, job.downloadUrl, job.userId)
      .then(job.resolve, job.reject)
      .finally(() => {
        drainDownloadQueue();
      });
  }
}

function syncDownloadRecordToBackend(record: DownloadedVideoRecord): void {
  if (!record.videoId || record.video.sourceType === 'youtube') return;
  const scope = record.userId && record.userId !== 'guest' ? record.userId : 'guest';
  const payload = {
    videoId: record.videoId,
    title: record.title,
    description: record.description || record.video.description || '',
    channelId: record.channelId,
    channelName: record.channelName,
    thumbnailUrl: record.thumbnailUrl,
    durationSeconds: record.durationSeconds || record.video.durationSeconds || 0,
    sourceType: record.video.sourceType || 'own',
    quality: record.quality || 'original',
    mimeType: record.mimeType || 'video/mp4',
    filename: record.filename || '',
    fileSizeBytes: record.totalBytes || record.bytesDownloaded || 0,
    bytesDownloaded: record.bytesDownloaded || 0,
    progress: record.progress || 0,
    status: record.status,
    errorMessage: record.error,
    localFileUri: record.fileUri,
    video: record.video,
  };
  if (!getStoredToken()) return;
  void api.upsertDownloadRecord(payload).catch(() => {
    enqueueSyncOp(scope, 'download_upsert', `dl_upsert::${record.videoId}`, payload);
  });
}

function syncDownloadDeleteToBackend(videoId: string, userId = 'guest'): void {
  if (!getStoredToken() || !videoId) return;
  const scope = userId && userId !== 'guest' ? userId : 'guest';
  void api.deleteDownloadRecord(videoId).catch(() => {
    enqueueSyncOp(scope, 'download_delete', `dl_delete::${videoId}`, { videoId });
  });
}

export async function hydrateRemoteDownloads(userId: string, force = false): Promise<void> {
  if (!userId || userId === 'guest' || !getStoredToken()) return;
  if (!force && syncedDownloadUsers.has(userId)) return;
  syncedDownloadUsers.add(userId);
  try {
    const res = await api.getDownloads();
    const remoteItems = res.items || [];
    if (remoteItems.length === 0) return;
    const all = [...listAllDownloadRecords()];
    const byKey = new Map(all.map((r, idx) => [recordKey(r.videoId, r.userId), { r, idx }]));
    let changed = false;
    for (const item of remoteItems) {
      const key = recordKey(item.videoId, userId);
      const found = byKey.get(key);
      const remoteUpdatedMs = Date.parse(item.updatedAt || item.downloadedAt || '') || 0;
      const statusNorm: DownloadStatus =
        item.status === 'completed' ||
        item.status === 'failed' ||
        item.status === 'paused' ||
        item.status === 'queued'
          ? item.status
          : 'completed';
      if (!found) {
        all.push({
          videoId: item.videoId,
          userId,
          title: item.title || 'Downloaded video',
          description: item.description || '',
          channelName: item.channelName || 'TubePlus Creator',
          channelId: item.channelId || '',
          thumbnailUrl: item.thumbnailUrl || '',
          durationSeconds: item.durationSeconds || 0,
          quality: item.quality || 'original',
          status: statusNorm,
          progress: statusNorm === 'completed' ? 100 : item.progress || 0,
          bytesDownloaded: item.bytesDownloaded || item.fileSizeBytes || 0,
          totalBytes: item.fileSizeBytes || 0,
          fileUri: item.localFileUri || undefined,
          mimeType: item.mimeType || 'video/mp4',
          filename: item.filename || undefined,
          offlineCached: Boolean(item.localFileUri && isNativeApp()),
          error: item.errorMessage || undefined,
          updatedAt: item.updatedAt || item.downloadedAt || new Date().toISOString(),
          video: {
            id: item.videoId,
            sourceType: item.sourceType || 'own',
            sourceId: item.videoId,
            title: item.title || 'Downloaded video',
            description: item.description || '',
            thumbnailUrl: item.thumbnailUrl || '',
            durationSeconds: item.durationSeconds || 0,
            viewsCount: 0,
            likesCount: 0,
            publishedAt: item.downloadedAt || new Date().toISOString(),
            channelId: item.channelId || '',
            channelName: item.channelName || 'TubePlus Creator',
            channelAvatar: '',
            category: 'Downloads',
            isShort: false,
            downloadable: item.sourceType !== 'youtube',
            status: 'ready',
          },
        });
        changed = true;
      } else {
        const localUpdatedMs = Date.parse(found.r.updatedAt || '') || 0;
        // Merge newer metadata without discarding local offline blob availability
        if (remoteUpdatedMs > localUpdatedMs && found.r.status !== 'downloading') {
          const merged: DownloadedVideoRecord = {
            ...found.r,
            title: item.title || found.r.title,
            description: item.description || found.r.description,
            thumbnailUrl: item.thumbnailUrl || found.r.thumbnailUrl,
            durationSeconds: item.durationSeconds || found.r.durationSeconds,
            filename: item.filename || found.r.filename,
            totalBytes: item.fileSizeBytes || found.r.totalBytes,
            offlineCached: found.r.offlineCached,
            updatedAt: item.updatedAt || found.r.updatedAt,
          };
          all[found.idx] = merged;
          changed = true;
        }
      }
    }
    if (changed) saveAllRecords(all);
  } catch {
    syncedDownloadUsers.delete(userId);
  }
}

function extensionFromMime(mimeType?: string | null): string {
  const low = (mimeType || '').toLowerCase();
  if (low.includes('webm')) return '.webm';
  if (low.includes('quicktime')) return '.mov';
  if (low.includes('matroska')) return '.mkv';
  return '.mp4';
}

export function sanitizeDownloadFilename(title?: string, mimeType?: string | null, contentDisposition?: string | null): string {
  if (contentDisposition) {
    const utf8Match = /filename\*=UTF-8''([^;\r\n]+)/i.exec(contentDisposition);
    if (utf8Match?.[1]) {
      try {
        const decoded = decodeURIComponent(utf8Match[1].trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim();
        if (decoded && !decoded.startsWith('own_')) return decoded;
      } catch {
        // fallback to title
      }
    }
    const plainMatch = /filename="([^"]+)"/i.exec(contentDisposition);
    if (plainMatch?.[1]) {
      const cleaned = plainMatch[1].replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim();
      if (cleaned && !cleaned.startsWith('own_')) return cleaned;
    }
  }
  const base = (title || 'tubeplus-video')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\-_ ]+|[.\-_ ]+$/g, '')
    .slice(0, 100);
  const safeBase = base || 'tubeplus-video';
  return `${safeBase}${extensionFromMime(mimeType)}`;
}

export function triggerBrowserFileDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.target = '_self';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    try {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
    } catch {
      // ignore detach errors
    }
  }, 2_000);
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // ignore cleanup error
    }
  }, 60_000);
}

function isBackendRequestUrl(targetUrl: string): boolean {
  if (!targetUrl) return false;
  if (targetUrl.startsWith('/')) return true;
  if (typeof window !== 'undefined' && targetUrl.startsWith(window.location.origin)) return true;
  const apiBase = getApiBaseUrl();
  if (apiBase && targetUrl.startsWith(apiBase)) return true;
  const mediaOrigin = resolveMediaUrl('/api').replace(/\/api$/, '');
  return Boolean(mediaOrigin && targetUrl.startsWith(mediaOrigin));
}

function assertDownloadMediaContentType(resp: Response, fallbackMime: string): string {
  const raw = (resp.headers.get('content-type') || '').trim();
  const low = raw.toLowerCase();
  if (low.includes('text/html') || low.includes('application/json') || low.includes('text/plain')) {
    throw new Error('Download failed: server returned a web page or error payload instead of a video file.');
  }
  return raw || fallbackMime;
}

function parseTotalFromContentRange(header: string | null): number {
  if (!header) return 0;
  const slash = header.lastIndexOf('/');
  if (slash < 0) return 0;
  const parsed = Number(header.slice(slash + 1).trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function withDownloadQuery(targetUrl: string): string {
  if (!targetUrl || targetUrl.includes('/download?') || targetUrl.endsWith('/download')) {
    return targetUrl;
  }
  if (!targetUrl.includes('/api/media/') || !targetUrl.includes('/stream')) {
    return targetUrl;
  }
  return targetUrl.includes('?') ? `${targetUrl}&download=1` : `${targetUrl}?download=1`;
}

function emitChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DOWNLOADS_EVENT));
  }
}

function recoverStuckRecords(items: DownloadedVideoRecord[]): DownloadedVideoRecord[] {
  if (stuckDownloadsRecovered || isNativeApp()) return items;
  stuckDownloadsRecovered = true;
  let changed = false;
  const recovered = items.map((r) => {
    const key = recordKey(r.videoId, r.userId);
    if ((r.status === 'downloading' || r.status === 'queued') && !activeWebControllers.has(key) && !inflightDownloads.has(key)) {
      changed = true;
      return {
        ...r,
        status: 'paused' as DownloadStatus,
        speedBytesPerSec: 0,
        error: undefined,
        updatedAt: new Date().toISOString(),
      };
    }
    return r;
  });
  if (changed) {
    setIDBValue(DOWNLOADS_IDB_KEY, recovered);
  }
  return recovered;
}

export function resetDownloadRuntimeStateForTests(): void {
  activeWebControllers.clear();
  inflightDownloads.clear();
  pendingQueue.length = 0;
  syncedDownloadUsers.clear();
  webPartialChunks.clear();
  legacyDownloadsMigrated = false;
  stuckDownloadsRecovered = false;
  maxConcurrentDownloads = DEFAULT_MAX_CONCURRENT;
}

export function listAllDownloadRecords(): DownloadedVideoRecord[] {
  try {
    if (!legacyDownloadsMigrated && typeof localStorage !== 'undefined') {
      legacyDownloadsMigrated = true;
      const legacyRaw = localStorage.getItem(DOWNLOADS_META_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as DownloadedVideoRecord[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setIDBValue(DOWNLOADS_IDB_KEY, parsed);
        }
        localStorage.removeItem(DOWNLOADS_META_KEY);
      }
    }
    const items = getIDBValue<DownloadedVideoRecord[]>(DOWNLOADS_IDB_KEY);
    if (!Array.isArray(items)) return [];
    return recoverStuckRecords(items);
  } catch {
    return [];
  }
}

export function listUserDownloadRecords(userId?: string): DownloadedVideoRecord[] {
  const all = listAllDownloadRecords();
  if (!userId || userId === 'guest') return all.filter((r) => !r.userId || r.userId === 'guest');
  return all.filter((r) => r.userId === userId || !r.userId);
}

function saveAllRecords(records: DownloadedVideoRecord[]) {
  setIDBValue(DOWNLOADS_IDB_KEY, records);
  emitChanged();
}

function upsertRecord(record: DownloadedVideoRecord) {
  const all = [...listAllDownloadRecords()];
  const uId = record.userId || 'guest';
  const idx = all.findIndex((r) => r.videoId === record.videoId && (r.userId || 'guest') === uId);
  if (idx >= 0) {
    all[idx] = { ...record, userId: uId };
  } else {
    all.unshift({ ...record, userId: uId });
  }
  saveAllRecords(all);
}

export function getDownloadRecord(videoId: string, userId?: string): DownloadedVideoRecord | undefined {
  const all = listAllDownloadRecords();
  if (userId) {
    const exact = all.find((r) => r.videoId === videoId && (r.userId || 'guest') === userId);
    if (exact) return exact;
  }
  return all.find((r) => r.videoId === videoId);
}

async function putBlobIDB(videoId: string, blob: Blob): Promise<void> {
  await putOfflineMediaBlob(videoId, blob);
}

async function getBlobIDB(videoId: string): Promise<Blob | null> {
  return getOfflineMediaBlob(videoId);
}

async function deleteBlobIDB(videoId: string): Promise<void> {
  await deleteOfflineMediaBlob(videoId);
  await deleteOfflinePartialBlob(videoId);
  await deleteOfflineThumbBlob(videoId);
}

async function persistPartialChunks(videoId: string, chunks: Uint8Array[], total: number): Promise<void> {
  if (chunks.length === 0) return;
  try {
    const partialBlob = new Blob(chunks as BlobPart[], { type: 'application/octet-stream' });
    if (partialBlob.size > 0) {
      await putOfflinePartialBlob(videoId, partialBlob);
      const cur = webPartialChunks.get(videoId);
      if (cur) {
        cur.lastPersisted = partialBlob.size;
        cur.total = total;
      }
    }
  } catch {
    // Non-fatal if browser quota prevents partial checkpointing
  }
}

async function cacheThumbnailOffline(videoId: string, rawThumbUrl?: string): Promise<boolean> {
  const url = resolveMediaUrl(rawThumbUrl);
  if (!url) return false;
  try {
    const headers: Record<string, string> = {};
    const token = getStoredToken();
    const isBackend = isBackendRequestUrl(url);
    if (token && isBackend) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const resp = await fetch(url, {
      credentials: isBackend ? 'include' : 'same-origin',
      headers,
    });
    if (!resp.ok) return false;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) return false;
    const blob = await resp.blob();
    if (blob.size <= 0 || blob.size > 5 * 1024 * 1024) return false;
    await putOfflineThumbBlob(videoId, blob);
    return true;
  } catch {
    return false;
  }
}

let nativeListenerAttached = false;
function ensureNativeListener() {
  if (nativeListenerAttached || !isNativeApp()) return;
  nativeListenerAttached = true;
  listenNativeDownloads((ev) => {
    const cur = getDownloadRecord(ev.videoId);
    if (!cur) return;
    if (ev.status === 'cancelled') {
      saveAllRecords(listAllDownloadRecords().filter((r) => r.videoId !== ev.videoId));
      return;
    }
    const nextRec: DownloadedVideoRecord = {
      ...cur,
      status: ev.status,
      progress: ev.progress,
      bytesDownloaded: ev.bytesDownloaded || cur.bytesDownloaded,
      totalBytes: ev.totalBytes || cur.totalBytes,
      speedBytesPerSec: ev.speedBytesPerSec ?? 0,
      quality: ev.quality || cur.quality,
      fileUri: ev.fileUri || cur.fileUri,
      offlineCached: ev.status === 'completed' ? true : cur.offlineCached,
      error: ev.error || undefined,
      updatedAt: new Date().toISOString(),
    };
    upsertRecord(nextRec);
    if (ev.status === 'completed' || ev.status === 'failed') {
      syncDownloadRecordToBackend(nextRec);
    }
  });
}

export async function getAvailableDownloadQualities(
  video: VideoItem
): Promise<{ downloadable: boolean; reason?: string; options: Array<{ label: string; quality: string; url: string; mimeType?: string; fileSizeBytes?: number }> }> {
  try {
    const res = await api.getDownloadOptions(video.id);
    if (!res.downloadable) {
      return { downloadable: false, reason: res.reason, options: [] };
    }
    const opts = (res.options || [])
      .filter((o) => Boolean(o.url))
      .map((o) => ({
        label: o.label || o.quality,
        quality: o.quality || o.label || 'Original',
        url: resolveMediaUrl(o.url),
        mimeType: o.mimeType,
        fileSizeBytes: o.fileSizeBytes,
      }));
    if (opts.length > 0) {
      return { downloadable: true, options: opts };
    }
    return {
      downloadable: false,
      reason: res.reason || 'No downloadable stream is currently available for this video.',
      options: [],
    };
  } catch (err) {
    if (err instanceof ApiError) {
      return {
        downloadable: false,
        reason:
          err.status === 403
            ? err.message || 'You are not authorized to download this video.'
            : err.status === 404
            ? 'The media file for this video could not be found in storage.'
            : err.message || 'Unable to check download availability right now.',
        options: [],
      };
    }
  }

  const direct = resolveMediaUrl(video.streamUrl || video.mp4Url);
  if (!video.downloadable || !direct || video.sourceType === 'youtube') {
    return {
      downloadable: false,
      reason: 'Offline downloads are only supported for TubePlus Creator uploads and explicitly authorized videos in compliance with content licensing terms.',
      options: [],
    };
  }
  const h = video.mediaMetadata?.height;
  const label =
    h && h >= 1080
      ? '1080p Full HD (Original)'
      : h && h >= 720
      ? '720p HD (Original)'
      : h && h > 0
      ? `${h}p (Original)`
      : 'Original Quality';
  return { downloadable: true, options: [{ label, quality: h ? `${h}p` : 'Original', url: direct }] };
}

async function resolveFreshDownloadOption(video: VideoItem, preferredQuality: string): Promise<{ url: string; mimeType?: string } | null> {
  const res = await getAvailableDownloadQualities(video);
  if (!res.downloadable || res.options.length === 0) {
    throw new Error(res.reason || 'Download is unavailable for this video.');
  }
  const low = preferredQuality.toLowerCase();
  const match =
    res.options.find((o) => o.label.toLowerCase() === low || o.quality.toLowerCase() === low || o.label.toLowerCase().includes(low)) ||
    res.options[0];
  return match ? { url: match.url, mimeType: match.mimeType } : null;
}

export async function startAuthorizedDownload(
  video: VideoItem,
  quality: string,
  downloadUrl: string,
  userId = 'guest'
): Promise<DownloadedVideoRecord> {
  if ((!video.downloadable && video.sourceType !== 'own') || video.sourceType === 'youtube') {
    throw new Error('Offline download is only available for authorized TubePlus media.');
  }
  const safeUser = userId || 'guest';
  const key = recordKey(video.id, safeUser);

  // Duplicate download prevention: if already completed & verified locally, return existing immediately
  const existing = getDownloadRecord(video.id, safeUser);
  if (existing?.status === 'completed' && !existing.error) {
    if (isNativeApp() && existing.fileUri) {
      return existing;
    }
    const cachedBlob = await getBlobIDB(video.id);
    if (cachedBlob && cachedBlob.size > 0) {
      return existing;
    }
  }

  // Duplicate prevention: deduplicate concurrent starts/queued jobs for same user + video
  const existingInflight = inflightDownloads.get(key);
  if (existingInflight) {
    return existingInflight;
  }

  ensureNativeListener();

  // If native app, let Android DownloadManager manage concurrency natively
  if (isNativeApp()) {
    const p = executeAuthorizedDownload(video, quality, downloadUrl, safeUser);
    inflightDownloads.set(key, p);
    try {
      return await p;
    } finally {
      if (inflightDownloads.get(key) === p) inflightDownloads.delete(key);
    }
  }

  // Queue when active simultaneous downloads already reached limit
  if (activeDownloadCount() >= maxConcurrentDownloads) {
    const queuedRec: DownloadedVideoRecord = {
      videoId: video.id,
      userId: safeUser,
      title: video.title,
      description: video.description || '',
      channelName: video.channelName,
      channelId: video.channelId,
      thumbnailUrl: video.thumbnailUrl,
      durationSeconds: video.durationSeconds,
      quality,
      status: 'queued',
      progress: existing?.status === 'paused' ? existing.progress : 0,
      bytesDownloaded: existing?.status === 'paused' ? existing.bytesDownloaded : 0,
      totalBytes: existing?.status === 'paused' ? existing.totalBytes : 0,
      downloadUrl: downloadUrl ? withDownloadQuery(resolveMediaUrl(downloadUrl)) : existing?.downloadUrl,
      mimeType: existing?.mimeType || 'video/mp4',
      updatedAt: new Date().toISOString(),
      video,
    };
    upsertRecord(queuedRec);
    syncDownloadRecordToBackend(queuedRec);

    const queuedPromise = new Promise<DownloadedVideoRecord>((resolve, reject) => {
      pendingQueue.push({
        key,
        video,
        quality,
        downloadUrl,
        userId: safeUser,
        resolve,
        reject,
      });
    });
    inflightDownloads.set(key, queuedPromise);
    try {
      return await queuedPromise;
    } finally {
      if (inflightDownloads.get(key) === queuedPromise) inflightDownloads.delete(key);
    }
  }

  const runPromise = executeAuthorizedDownload(video, quality, downloadUrl, safeUser).finally(() => {
    drainDownloadQueue();
  });
  inflightDownloads.set(key, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inflightDownloads.get(key) === runPromise) {
      inflightDownloads.delete(key);
    }
  }
}

export function enqueueAuthorizedDownload(
  video: VideoItem,
  quality: string,
  downloadUrl: string,
  userId = 'guest'
): void {
  void startAuthorizedDownload(video, quality, downloadUrl, userId).catch(() => {});
}

async function executeAuthorizedDownload(
  video: VideoItem,
  quality: string,
  downloadUrl: string,
  userId = 'guest'
): Promise<DownloadedVideoRecord> {
  ensureNativeListener();
  const key = recordKey(video.id, userId);

  const existing = getDownloadRecord(video.id, userId);
  let effectiveUrl = downloadUrl ? withDownloadQuery(resolveMediaUrl(downloadUrl)) : '';
  let resolvedMime = existing?.mimeType || 'video/mp4';
  if (!effectiveUrl || effectiveUrl.includes('/stream')) {
    const fresh = await resolveFreshDownloadOption(video, quality);
    if (fresh?.url) {
      effectiveUrl = fresh.url;
      if (fresh.mimeType) resolvedMime = fresh.mimeType;
    }
  }
  if (!effectiveUrl) {
    throw new Error('No authorized download URL is available for this video.');
  }

  // Publish initial downloading record and controller synchronously so an immediate pause/cancel never races
  const earlyCtrl = isNativeApp() ? null : new AbortController();
  if (earlyCtrl) {
    activeWebControllers.set(key, earlyCtrl);
  }
  const provisionalRecord: DownloadedVideoRecord = {
    videoId: video.id,
    userId,
    title: video.title,
    description: video.description || existing?.description || '',
    channelName: video.channelName,
    channelId: video.channelId,
    thumbnailUrl: video.thumbnailUrl,
    durationSeconds: video.durationSeconds,
    quality,
    status: 'downloading',
    progress: existing?.progress && (existing.status === 'paused' || existing.status === 'failed' || existing.status === 'queued') ? existing.progress : 0,
    bytesDownloaded: existing?.bytesDownloaded && (existing.status === 'paused' || existing.status === 'failed' || existing.status === 'queued') ? existing.bytesDownloaded : 0,
    totalBytes: existing?.totalBytes || 0,
    downloadUrl: effectiveUrl,
    mimeType: resolvedMime,
    filename: existing?.filename,
    error: undefined,
    updatedAt: new Date().toISOString(),
    video,
  };
  upsertRecord(provisionalRecord);

  // Hydrate persisted partial chunks from IndexedDB when resuming across page refresh / browser reopen
  let prevBuf = webPartialChunks.get(video.id);
  if (!prevBuf && (existing?.status === 'paused' || existing?.status === 'failed' || existing?.status === 'queued')) {
    const savedPartial = await getOfflinePartialBlob(video.id);
    if (savedPartial && savedPartial.size > 0) {
      const partialBytes = new Uint8Array(await savedPartial.arrayBuffer());
      prevBuf = {
        chunks: [partialBytes],
        downloaded: partialBytes.byteLength,
        total: existing?.totalBytes || 0,
        lastPersisted: partialBytes.byteLength,
      };
      webPartialChunks.set(video.id, prevBuf);
    }
  }
  const resumeOffset =
    (existing?.status === 'paused' || existing?.status === 'failed' || existing?.status === 'queued') && prevBuf
      ? prevBuf.downloaded
      : 0;

  if (earlyCtrl?.signal.aborted) {
    activeWebControllers.delete(key);
    const curAfterAbort = getDownloadRecord(video.id, userId);
    if (curAfterAbort?.status === 'paused') {
      return curAfterAbort;
    }
    throw new Error('Download cancelled');
  }

  const initialRecord: DownloadedVideoRecord = {
    ...provisionalRecord,
    progress: existing?.totalBytes && resumeOffset > 0 ? Math.min(99, Math.round((resumeOffset / existing.totalBytes) * 100)) : provisionalRecord.progress,
    bytesDownloaded: resumeOffset || provisionalRecord.bytesDownloaded,
    updatedAt: new Date().toISOString(),
  };
  upsertRecord(initialRecord);

  if (isNativeApp()) {
    const token = getStoredToken();
    await startNativeDownload({
      videoId: video.id,
      url: effectiveUrl,
      quality,
      authToken: token && isBackendRequestUrl(effectiveUrl) ? token : undefined,
    });
    return initialRecord;
  }

  const ctrl = earlyCtrl!;

  const fetchMedia = async (urlToFetch: string, rangeFrom: number): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (rangeFrom > 0) {
      headers['Range'] = `bytes=${rangeFrom}-`;
    }
    const token = getStoredToken();
    const isBackend = isBackendRequestUrl(urlToFetch);
    if (token && isBackend) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return fetch(urlToFetch, {
      credentials: isBackend ? 'include' : 'same-origin',
      headers,
      signal: ctrl.signal,
    });
  };

  let chunks: Uint8Array[] = [];
  let total = initialRecord.totalBytes;

  try {
    let resp = await fetchMedia(effectiveUrl, resumeOffset);
    if (ctrl.signal.aborted || getDownloadRecord(video.id, userId)?.status === 'paused') {
      throw new DOMException('Download paused', 'AbortError');
    }
    // Refresh expired signed download URL once automatically (403)
    if (resp.status === 403) {
      const fresh = await resolveFreshDownloadOption(video, quality);
      if (fresh?.url && fresh.url !== effectiveUrl) {
        effectiveUrl = fresh.url;
        initialRecord.downloadUrl = effectiveUrl;
        resp = await fetchMedia(effectiveUrl, resumeOffset);
      }
    }
    // If server returned 416 Range Not Satisfiable, restart cleanly from byte 0
    if (resp.status === 416 && resumeOffset > 0) {
      await deleteOfflinePartialBlob(video.id);
      webPartialChunks.delete(video.id);
      prevBuf = undefined;
      resp = await fetchMedia(effectiveUrl, 0);
    }
    if (!resp.ok && resp.status !== 206) {
      let msg = `Server returned HTTP ${resp.status}`;
      try {
        const errJson = (await resp.json()) as { error?: string };
        if (errJson?.error) msg = errJson.error;
      } catch {
        // ignore non-JSON body
      }
      throw new Error(msg);
    }

    const isPartial = resp.status === 206 && resumeOffset > 0;
    chunks = isPartial && prevBuf ? [...prevBuf.chunks] : [];
    let downloaded = isPartial ? resumeOffset : 0;
    let lastPersisted = isPartial && prevBuf ? prevBuf.lastPersisted : 0;
    const contentType = assertDownloadMediaContentType(resp, resolvedMime);
    const contentDisposition = resp.headers.get('content-disposition');
    const filename = sanitizeDownloadFilename(video.title, contentType, contentDisposition);
    const headerLen = Number(resp.headers.get('content-length') || '0');
    const rangeTotal = parseTotalFromContentRange(resp.headers.get('content-range'));
    total = rangeTotal > 0 ? rangeTotal : headerLen > 0 ? (isPartial ? resumeOffset + headerLen : headerLen) : 0;

    let finalBlob: Blob;
    if (!resp.body) {
      const rawBlob = await resp.blob();
      if (isPartial && chunks.length > 0) {
        const tailBytes = new Uint8Array(await rawBlob.arrayBuffer());
        chunks.push(tailBytes);
        finalBlob = new Blob(chunks as BlobPart[], { type: contentType });
        downloaded = finalBlob.size;
      } else {
        finalBlob = rawBlob.type ? rawBlob : new Blob([rawBlob], { type: contentType });
        downloaded = finalBlob.size;
      }
    } else {
      const reader = resp.body.getReader();
      let lastEmit = Date.now();
      let bytesSinceEmit = 0;
      while (true) {
        if (ctrl.signal.aborted || getDownloadRecord(video.id, userId)?.status === 'paused') {
          throw new DOMException('Download paused', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          downloaded += value.byteLength;
          bytesSinceEmit += value.byteLength;
          webPartialChunks.set(video.id, { chunks, downloaded, total, lastPersisted });

          if (downloaded - lastPersisted >= PARTIAL_FLUSH_BYTES) {
            lastPersisted = downloaded;
            await persistPartialChunks(video.id, chunks, total);
          }

          const now = Date.now();
          const elapsed = now - lastEmit;
          if (elapsed >= 200) {
            const speedBytesPerSec = Math.round((bytesSinceEmit * 1000) / Math.max(1, elapsed));
            lastEmit = now;
            bytesSinceEmit = 0;
            const pct = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 50;
            upsertRecord({
              ...initialRecord,
              status: 'downloading',
              progress: pct,
              bytesDownloaded: downloaded,
              totalBytes: total,
              speedBytesPerSec,
              mimeType: contentType,
              filename,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
      if (downloaded === 0) {
        throw new Error('Downloaded file was empty.');
      }
      finalBlob = new Blob(chunks as BlobPart[], { type: contentType });
    }

    chunks.length = 0;
    if (ctrl.signal.aborted || getDownloadRecord(video.id, userId)?.status === 'paused') {
      throw new DOMException('Download paused', 'AbortError');
    }
    if (finalBlob.size <= 0) {
      throw new Error('Download failed: received an empty file.');
    }

    // Store & verify full media Blob in IndexedDB
    let offlineCached = true;
    try {
      await putBlobIDB(video.id, finalBlob);
      const savedBlob = await getBlobIDB(video.id);
      if (!savedBlob || savedBlob.size !== finalBlob.size) {
        throw new Error('Offline media verification failed.');
      }
    } catch {
      offlineCached = false;
      throw new Error('Browser storage could not save this video for offline playback.');
    }

    // Cache thumbnail Blob for true offline UI rendering
    const offlineThumbCached = await cacheThumbnailOffline(video.id, video.thumbnailUrl);

    // Clear partial checkpoint now that full video is verified stored
    await deleteOfflinePartialBlob(video.id);
    webPartialChunks.delete(video.id);
    activeWebControllers.delete(key);

    triggerBrowserFileDownload(finalBlob, filename);

    const completed: DownloadedVideoRecord = {
      ...initialRecord,
      status: 'completed',
      progress: 100,
      bytesDownloaded: finalBlob.size,
      totalBytes: finalBlob.size,
      speedBytesPerSec: 0,
      mimeType: contentType,
      filename,
      offlineCached,
      offlineThumbCached,
      error: undefined,
      updatedAt: new Date().toISOString(),
    };
    upsertRecord(completed);
    syncDownloadRecordToBackend(completed);
    return completed;
  } catch (err) {
    activeWebControllers.delete(key);
    const cur = getDownloadRecord(video.id, userId);
    const latestBuf = webPartialChunks.get(video.id);
    if (cur?.status === 'paused') {
      if (latestBuf && latestBuf.chunks.length > 0) {
        await persistPartialChunks(video.id, latestBuf.chunks, latestBuf.total || total);
        upsertRecord({
          ...cur,
          bytesDownloaded: latestBuf.downloaded,
          totalBytes: latestBuf.total || cur.totalBytes,
          progress:
            (latestBuf.total || cur.totalBytes) > 0
              ? Math.min(99, Math.round((latestBuf.downloaded / (latestBuf.total || cur.totalBytes)) * 100))
              : cur.progress,
          updatedAt: new Date().toISOString(),
        });
      }
      return getDownloadRecord(video.id, userId) || cur;
    }
    if (!cur) {
      // Cancelled while in-flight
      await deleteOfflinePartialBlob(video.id);
      webPartialChunks.delete(video.id);
      throw new Error('Download cancelled');
    }
    // Preserve partial chunks on failure so Retry can resume from last byte!
    if (latestBuf && latestBuf.chunks.length > 0) {
      await persistPartialChunks(video.id, latestBuf.chunks, latestBuf.total || total);
    }
    const savedPartialBytes = latestBuf?.downloaded || cur.bytesDownloaded || 0;
    const savedTotal = latestBuf?.total || total || cur.totalBytes || 0;
    const failed: DownloadedVideoRecord = {
      ...initialRecord,
      status: 'failed',
      bytesDownloaded: savedPartialBytes,
      totalBytes: savedTotal,
      progress: savedTotal > 0 ? Math.min(99, Math.round((savedPartialBytes / savedTotal) * 100)) : 0,
      speedBytesPerSec: 0,
      error: err instanceof Error ? err.message : 'Download interrupted',
      updatedAt: new Date().toISOString(),
    };
    upsertRecord(failed);
    syncDownloadRecordToBackend(failed);
    throw new Error(failed.error);
  }
}

export async function saveOfflineDownloadToDevice(videoId: string, userId?: string): Promise<boolean> {
  const rec = getDownloadRecord(videoId, userId);
  if (!rec || rec.status !== 'completed') return false;
  const filename = rec.filename || sanitizeDownloadFilename(rec.title, rec.mimeType);
  if (isNativeApp()) {
    const exported = await exportNativeDownload(videoId, filename);
    if (exported) return true;
  }
  const blob = await getBlobIDB(videoId);
  if (blob) {
    triggerBrowserFileDownload(blob, filename);
    return true;
  }
  const fresh = await resolveFreshDownloadOption(rec.video, rec.quality).catch(() => null);
  if (!fresh?.url) return false;
  await startAuthorizedDownload(rec.video, rec.quality, fresh.url, rec.userId || 'guest');
  return true;
}

export async function pauseAuthorizedDownload(videoId: string, userId?: string): Promise<void> {
  const cur = getDownloadRecord(videoId, userId);
  if (!cur) return;
  const safeUser = cur.userId || userId || 'guest';
  const key = recordKey(videoId, safeUser);

  // Remove from pending queue if it hasn't started yet
  const qIdx = pendingQueue.findIndex((j) => j.key === key);
  if (qIdx >= 0) {
    const [job] = pendingQueue.splice(qIdx, 1);
    const paused: DownloadedVideoRecord = {
      ...cur,
      status: 'paused',
      speedBytesPerSec: 0,
      updatedAt: new Date().toISOString(),
    };
    upsertRecord(paused);
    syncDownloadRecordToBackend(paused);
    job.resolve(paused);
    return;
  }

  const partialBuf = webPartialChunks.get(videoId);
  const paused: DownloadedVideoRecord = {
    ...cur,
    status: 'paused',
    bytesDownloaded: partialBuf?.downloaded ?? cur.bytesDownloaded,
    totalBytes: partialBuf?.total || cur.totalBytes,
    speedBytesPerSec: 0,
    updatedAt: new Date().toISOString(),
  };
  upsertRecord(paused);
  syncDownloadRecordToBackend(paused);

  if (isNativeApp()) {
    await pauseNativeDownload(videoId);
    return;
  }
  const ctrl = activeWebControllers.get(key);
  ctrl?.abort();
  activeWebControllers.delete(key);
  if (partialBuf && partialBuf.chunks.length > 0) {
    await persistPartialChunks(videoId, partialBuf.chunks, partialBuf.total || cur.totalBytes);
  }
}

export async function retryAuthorizedDownload(videoId: string, userId?: string): Promise<DownloadedVideoRecord> {
  const cur = getDownloadRecord(videoId, userId);
  if (!cur) throw new Error('Download record not found.');
  return startAuthorizedDownload(
    cur.video,
    cur.quality || 'original',
    cur.downloadUrl || resolveMediaUrl(cur.video.streamUrl || cur.video.mp4Url),
    cur.userId || userId || 'guest'
  );
}

export async function cancelAuthorizedDownload(videoId: string, userId?: string): Promise<void> {
  const cur = getDownloadRecord(videoId, userId);
  const safeUser = cur?.userId || userId || 'guest';
  const key = recordKey(videoId, safeUser);

  const qIdx = pendingQueue.findIndex((j) => j.key === key);
  if (qIdx >= 0) {
    const [job] = pendingQueue.splice(qIdx, 1);
    job.reject(new Error('Download cancelled'));
  }

  saveAllRecords(listAllDownloadRecords().filter((r) => !(r.videoId === videoId && (r.userId || 'guest') === safeUser)));
  const ctrl = activeWebControllers.get(key);
  ctrl?.abort();
  activeWebControllers.delete(key);
  webPartialChunks.delete(videoId);
  if (isNativeApp()) {
    await cancelNativeDownload(videoId);
  } else {
    await deleteBlobIDB(videoId);
  }
  syncDownloadDeleteToBackend(videoId, safeUser);
  drainDownloadQueue();
}

export async function deleteAuthorizedDownload(videoId: string, userId?: string): Promise<void> {
  const cur = getDownloadRecord(videoId, userId);
  const safeUser = cur?.userId || userId || 'guest';
  const key = recordKey(videoId, safeUser);

  const qIdx = pendingQueue.findIndex((j) => j.key === key);
  if (qIdx >= 0) {
    const [job] = pendingQueue.splice(qIdx, 1);
    job.reject(new Error('Download deleted'));
  }

  const ctrl = activeWebControllers.get(key);
  ctrl?.abort();
  activeWebControllers.delete(key);
  webPartialChunks.delete(videoId);
  if (isNativeApp()) {
    await deleteNativeDownload(videoId);
  } else {
    await deleteBlobIDB(videoId);
  }
  saveAllRecords(listAllDownloadRecords().filter((r) => !(r.videoId === videoId && (r.userId || 'guest') === safeUser)));
  syncDownloadDeleteToBackend(videoId, safeUser);
  drainDownloadQueue();
}

export async function clearFailedDownloads(userId?: string): Promise<number> {
  const targets = listUserDownloadRecords(userId).filter((r) => r.status === 'failed');
  for (const t of targets) {
    await deleteAuthorizedDownload(t.videoId, t.userId);
  }
  return targets.length;
}

export async function clearAllDownloads(userId?: string): Promise<number> {
  const targets = listUserDownloadRecords(userId);
  for (const t of targets) {
    await deleteAuthorizedDownload(t.videoId, t.userId);
  }
  return targets.length;
}

export async function resolveOfflinePlayableUrl(videoId: string, userId?: string): Promise<string | null> {
  const rec = getDownloadRecord(videoId, userId);
  if (!rec || rec.status !== 'completed') return null;
  if (isNativeApp() && rec.fileUri) {
    return convertNativeFileSrc(rec.fileUri);
  }
  const blob = await getBlobIDB(videoId);
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

export async function resolveOfflineThumbnailUrl(videoId: string): Promise<string | null> {
  const blob = await getOfflineThumbBlob(videoId);
  if (!blob || blob.size <= 0) return null;
  return URL.createObjectURL(blob);
}

export function useOfflineThumbnailUrl(videoId: string, fallbackUrl?: string): string {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let activeUrl: string | null = null;
    if (!videoId) return;
    void resolveOfflineThumbnailUrl(videoId).then((url) => {
      if (cancelled) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      if (url) {
        activeUrl = url;
        setBlobUrl(url);
      }
    });
    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [videoId]);

  return blobUrl || resolveMediaUrl(fallbackUrl);
}

export async function getDownloadStorageUsage(userId?: string): Promise<{
  usedBytes: number;
  availableBytes: number | null;
  fileCount: number;
}> {
  const records = listUserDownloadRecords(userId).filter((r) => r.status === 'completed');
  if (isNativeApp()) {
    const stats = await getNativeStorageStats();
    if (stats) {
      return {
        usedBytes: stats.usedBytes,
        availableBytes: stats.availableBytes,
        fileCount: records.length,
      };
    }
  }
  const used = records.reduce((sum, r) => sum + (r.bytesDownloaded || 0), 0);
  let availableBytes: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (est.quota) {
        availableBytes = Math.max(0, est.quota - (est.usage || 0));
      }
    } catch {
      // ignore
    }
  }
  return { usedBytes: used, availableBytes, fileCount: records.length };
}

export function useDownloads(userId?: string): DownloadedVideoRecord[] {
  const [items, setItems] = useState<DownloadedVideoRecord[]>(() => listUserDownloadRecords(userId));

  useEffect(() => {
    ensureNativeListener();
    setItems(listUserDownloadRecords(userId));
    if (userId && userId !== 'guest') {
      void hydrateRemoteDownloads(userId);
    }
    const onUpdate = () => setItems(listUserDownloadRecords(userId));
    const onOnline = () => {
      if (userId && userId !== 'guest') {
        void hydrateRemoteDownloads(userId, true);
      }
    };
    window.addEventListener(DOWNLOADS_EVENT, onUpdate);
    window.addEventListener(IDB_HYDRATED_EVENT, onUpdate);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener(DOWNLOADS_EVENT, onUpdate);
      window.removeEventListener(IDB_HYDRATED_EVENT, onUpdate);
      window.removeEventListener('online', onOnline);
    };
  }, [userId]);

  return items;
}
