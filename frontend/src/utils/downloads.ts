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
  getIDBValue,
  getOfflineMediaBlob,
  IDB_HYDRATED_EVENT,
  putOfflineMediaBlob,
  setIDBValue,
} from './indexedDb';

export type DownloadStatus = 'downloading' | 'paused' | 'completed' | 'failed';

export interface DownloadedVideoRecord {
  videoId: string;
  userId: string;
  title: string;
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
  error?: string;
  updatedAt: string;
  video: VideoItem;
}

const DOWNLOADS_META_KEY = 'tubeplus_downloads_v1';
const DOWNLOADS_IDB_KEY = 'downloads::all';
const DOWNLOADS_EVENT = 'tubeplus-downloads-changed';

let legacyDownloadsMigrated = false;

// In-memory Web pause/abort controllers, concurrent deduplication & partial chunk buffers for pause/resume
const activeWebControllers = new Map<string, AbortController>();
const inflightDownloads = new Map<string, Promise<DownloadedVideoRecord>>();
const syncedDownloadUsers = new Set<string>();
const webPartialChunks = new Map<string, { chunks: Uint8Array[]; downloaded: number; total: number }>();

function syncDownloadRecordToBackend(record: DownloadedVideoRecord): void {
  if (!getStoredToken() || !record.videoId || record.video.sourceType === 'youtube') return;
  void api
    .upsertDownloadRecord({
      videoId: record.videoId,
      title: record.title,
      channelId: record.channelId,
      channelName: record.channelName,
      thumbnailUrl: record.thumbnailUrl,
      sourceType: record.video.sourceType || 'own',
      quality: record.quality || 'original',
      mimeType: record.mimeType || 'video/mp4',
      fileSizeBytes: record.totalBytes || record.bytesDownloaded || 0,
      status: record.status,
      errorMessage: record.error,
      localFileUri: record.fileUri,
      video: record.video,
    })
    .catch(() => {});
}

async function hydrateRemoteDownloads(userId: string): Promise<void> {
  if (!userId || userId === 'guest' || !getStoredToken() || syncedDownloadUsers.has(userId)) return;
  syncedDownloadUsers.add(userId);
  try {
    const res = await api.getDownloads();
    const remoteItems = res.items || [];
    if (remoteItems.length === 0) return;
    const all = listAllDownloadRecords();
    const byKey = new Map(all.map((r) => [`${r.userId || 'guest'}::${r.videoId}`, r]));
    let changed = false;
    for (const item of remoteItems) {
      const key = `${userId}::${item.videoId}`;
      const existing = byKey.get(key) || all.find((r) => r.videoId === item.videoId);
      if (!existing) {
        all.push({
          videoId: item.videoId,
          userId,
          title: item.title || 'Downloaded video',
          channelName: item.channelName || 'TubePlus Creator',
          channelId: item.channelId || '',
          thumbnailUrl: item.thumbnailUrl || '',
          durationSeconds: 0,
          quality: item.quality || 'original',
          status: item.status === 'completed' || item.status === 'failed' || item.status === 'paused' ? item.status : 'completed',
          progress: item.status === 'completed' ? 100 : 0,
          bytesDownloaded: item.fileSizeBytes || 0,
          totalBytes: item.fileSizeBytes || 0,
          fileUri: item.localFileUri || undefined,
          mimeType: item.mimeType || 'video/mp4',
          offlineCached: Boolean(item.localFileUri && isNativeApp()),
          error: item.errorMessage || undefined,
          updatedAt: item.updatedAt || item.downloadedAt || new Date().toISOString(),
          video: {
            id: item.videoId,
            sourceType: item.sourceType || 'own',
            sourceId: item.videoId,
            title: item.title || 'Downloaded video',
            description: '',
            thumbnailUrl: item.thumbnailUrl || '',
            durationSeconds: 0,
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
  // Delay DOM detach so mobile Safari / WebKit and slower browsers capture the blob download before teardown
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
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export function listUserDownloadRecords(userId?: string): DownloadedVideoRecord[] {
  const all = listAllDownloadRecords();
  if (!userId) return all.filter((r) => !r.userId || r.userId === 'guest');
  return all.filter((r) => r.userId === userId || !r.userId);
}

function saveAllRecords(records: DownloadedVideoRecord[]) {
  setIDBValue(DOWNLOADS_IDB_KEY, records);
  emitChanged();
}

function upsertRecord(record: DownloadedVideoRecord) {
  const all = [...listAllDownloadRecords()];
  const idx = all.findIndex((r) => r.videoId === record.videoId);
  if (idx >= 0) {
    all[idx] = record;
  } else {
    all.unshift(record);
  }
  saveAllRecords(all);
}

export function getDownloadRecord(videoId: string): DownloadedVideoRecord | undefined {
  return listAllDownloadRecords().find((r) => r.videoId === videoId);
}

async function putBlobIDB(videoId: string, blob: Blob): Promise<void> {
  await putOfflineMediaBlob(videoId, blob);
}

async function getBlobIDB(videoId: string): Promise<Blob | null> {
  return getOfflineMediaBlob(videoId);
}

async function deleteBlobIDB(videoId: string): Promise<void> {
  await deleteOfflineMediaBlob(videoId);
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
  const existing = getDownloadRecord(video.id);
  if (existing?.status === 'completed' && !existing.error) {
    if (isNativeApp() && existing.fileUri) {
      return existing;
    }
    const cachedBlob = await getBlobIDB(video.id);
    if (cachedBlob && cachedBlob.size > 0) {
      return existing;
    }
  }
  const existingInflight = inflightDownloads.get(video.id);
  if (existingInflight) {
    return existingInflight;
  }
  const runPromise = runAuthorizedDownload(video, quality, downloadUrl, userId);
  inflightDownloads.set(video.id, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inflightDownloads.get(video.id) === runPromise) {
      inflightDownloads.delete(video.id);
    }
  }
}

async function runAuthorizedDownload(
  video: VideoItem,
  quality: string,
  downloadUrl: string,
  userId = 'guest'
): Promise<DownloadedVideoRecord> {
  ensureNativeListener();

  const existing = getDownloadRecord(video.id);
  let effectiveUrl = downloadUrl ? withDownloadQuery(resolveMediaUrl(downloadUrl)) : '';
  let resolvedMime = 'video/mp4';
  if (!effectiveUrl || effectiveUrl.includes('/stream') || (existing?.status === 'paused' && effectiveUrl.includes('exp='))) {
    const fresh = await resolveFreshDownloadOption(video, quality);
    if (fresh?.url) {
      effectiveUrl = fresh.url;
      if (fresh.mimeType) resolvedMime = fresh.mimeType;
    }
  }
  if (!effectiveUrl) {
    throw new Error('No authorized download URL is available for this video.');
  }

  const initialRecord: DownloadedVideoRecord = {
    videoId: video.id,
    userId,
    title: video.title,
    channelName: video.channelName,
    channelId: video.channelId,
    thumbnailUrl: video.thumbnailUrl,
    durationSeconds: video.durationSeconds,
    quality,
    status: 'downloading',
    progress: existing?.status === 'paused' ? existing.progress : 0,
    bytesDownloaded: existing?.status === 'paused' ? existing.bytesDownloaded : 0,
    totalBytes: existing?.status === 'paused' ? existing.totalBytes : 0,
    downloadUrl: effectiveUrl,
    mimeType: resolvedMime,
    updatedAt: new Date().toISOString(),
    video,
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

  const prevBuf = webPartialChunks.get(video.id);
  const resumeOffset = existing?.status === 'paused' && prevBuf ? prevBuf.downloaded : 0;

  const ctrl = new AbortController();
  activeWebControllers.set(video.id, ctrl);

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

  try {
    let resp = await fetchMedia(effectiveUrl, resumeOffset);
    // Refresh expired signed download URL once automatically (403 from expired exp/sig)
    if (resp.status === 403) {
      const fresh = await resolveFreshDownloadOption(video, quality);
      if (fresh?.url && fresh.url !== effectiveUrl) {
        effectiveUrl = fresh.url;
        initialRecord.downloadUrl = effectiveUrl;
        resp = await fetchMedia(effectiveUrl, resumeOffset);
      }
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
    const chunks: Uint8Array[] = isPartial && prevBuf ? [...prevBuf.chunks] : [];
    let downloaded = isPartial ? resumeOffset : 0;
    const contentType = assertDownloadMediaContentType(resp, resolvedMime);
    const contentDisposition = resp.headers.get('content-disposition');
    const filename = sanitizeDownloadFilename(video.title, contentType, contentDisposition);
    const headerLen = Number(resp.headers.get('content-length') || '0');
    const rangeTotal = parseTotalFromContentRange(resp.headers.get('content-range'));
    const total = rangeTotal > 0 ? rangeTotal : headerLen > 0 ? (isPartial ? resumeOffset + headerLen : headerLen) : 0;

    if (!resp.body) {
      const rawBlob = await resp.blob();
      const finalBlob = rawBlob.type ? rawBlob : new Blob([rawBlob], { type: contentType });
      if (finalBlob.size <= 0) {
        throw new Error('Download failed: received an empty file.');
      }
      let offlineCached = true;
      try {
        await putBlobIDB(video.id, finalBlob);
        const savedBlob = await getBlobIDB(video.id);
        if (!savedBlob || savedBlob.size <= 0) {
          throw new Error('Offline media verification failed.');
        }
      } catch {
        offlineCached = false;
        if (typeof indexedDB !== 'undefined') {
          throw new Error('Browser storage could not save this video for offline playback.');
        }
      }
      triggerBrowserFileDownload(finalBlob, filename);
      webPartialChunks.delete(video.id);
      activeWebControllers.delete(video.id);
      const completed: DownloadedVideoRecord = {
        ...initialRecord,
        status: 'completed',
        progress: 100,
        bytesDownloaded: finalBlob.size,
        totalBytes: finalBlob.size,
        mimeType: contentType,
        filename,
        offlineCached,
        error: undefined,
        updatedAt: new Date().toISOString(),
      };
      upsertRecord(completed);
      syncDownloadRecordToBackend(completed);
      return completed;
    }

    const reader = resp.body.getReader();
    let lastEmit = Date.now();
    let bytesSinceEmit = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        downloaded += value.byteLength;
        bytesSinceEmit += value.byteLength;
        webPartialChunks.set(video.id, { chunks, downloaded, total });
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

    const finalBlob = new Blob(chunks as BlobPart[], { type: contentType });
    chunks.length = 0;
    if (finalBlob.size <= 0) {
      throw new Error('Download failed: received an empty file.');
    }
    let offlineCached = true;
    try {
      await putBlobIDB(video.id, finalBlob);
      const savedBlob = await getBlobIDB(video.id);
      if (!savedBlob || savedBlob.size <= 0) {
        throw new Error('Offline media verification failed.');
      }
    } catch {
      offlineCached = false;
      if (typeof indexedDB !== 'undefined') {
        throw new Error('Browser storage could not save this video for offline playback.');
      }
    }
    triggerBrowserFileDownload(finalBlob, filename);
    webPartialChunks.delete(video.id);
    activeWebControllers.delete(video.id);

    const completed: DownloadedVideoRecord = {
      ...initialRecord,
      status: 'completed',
      progress: 100,
      bytesDownloaded: finalBlob.size,
      totalBytes: finalBlob.size,
      mimeType: contentType,
      filename,
      offlineCached,
      error: undefined,
      updatedAt: new Date().toISOString(),
    };
    upsertRecord(completed);
    syncDownloadRecordToBackend(completed);
    return completed;
  } catch (err) {
    activeWebControllers.delete(video.id);
    const cur = getDownloadRecord(video.id);
    if (cur?.status === 'paused') {
      return cur;
    }
    await deleteBlobIDB(video.id);
    const failed: DownloadedVideoRecord = {
      ...initialRecord,
      status: 'failed',
      bytesDownloaded: webPartialChunks.get(video.id)?.downloaded || 0,
      totalBytes: cur?.totalBytes || 0,
      error: err instanceof Error ? err.message : 'Download interrupted',
      updatedAt: new Date().toISOString(),
    };
    upsertRecord(failed);
    syncDownloadRecordToBackend(failed);
    throw new Error(failed.error);
  }
}

export async function saveOfflineDownloadToDevice(videoId: string): Promise<boolean> {
  const rec = getDownloadRecord(videoId);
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

export async function pauseAuthorizedDownload(videoId: string): Promise<void> {
  const cur = getDownloadRecord(videoId);
  if (!cur) return;
  upsertRecord({ ...cur, status: 'paused', speedBytesPerSec: 0, updatedAt: new Date().toISOString() });
  if (isNativeApp()) {
    await pauseNativeDownload(videoId);
    return;
  }
  const ctrl = activeWebControllers.get(videoId);
  ctrl?.abort();
  activeWebControllers.delete(videoId);
}

export async function cancelAuthorizedDownload(videoId: string): Promise<void> {
  const ctrl = activeWebControllers.get(videoId);
  ctrl?.abort();
  activeWebControllers.delete(videoId);
  webPartialChunks.delete(videoId);
  if (isNativeApp()) {
    await cancelNativeDownload(videoId);
  } else {
    await deleteBlobIDB(videoId);
  }
  saveAllRecords(listAllDownloadRecords().filter((r) => r.videoId !== videoId));
}

export async function deleteAuthorizedDownload(videoId: string): Promise<void> {
  const ctrl = activeWebControllers.get(videoId);
  ctrl?.abort();
  activeWebControllers.delete(videoId);
  webPartialChunks.delete(videoId);
  if (isNativeApp()) {
    await deleteNativeDownload(videoId);
  } else {
    await deleteBlobIDB(videoId);
  }
  saveAllRecords(listAllDownloadRecords().filter((r) => r.videoId !== videoId));
  if (getStoredToken()) {
    void api.deleteDownloadRecord(videoId).catch(() => {});
  }
}

export async function resolveOfflinePlayableUrl(videoId: string): Promise<string | null> {
  const rec = getDownloadRecord(videoId);
  if (!rec || rec.status !== 'completed') return null;
  if (isNativeApp() && rec.fileUri) {
    return convertNativeFileSrc(rec.fileUri);
  }
  const blob = await getBlobIDB(videoId);
  if (!blob) return null;
  return URL.createObjectURL(blob);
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
  if (navigator.storage?.estimate) {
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
    window.addEventListener(DOWNLOADS_EVENT, onUpdate);
    window.addEventListener(IDB_HYDRATED_EVENT, onUpdate);
    return () => {
      window.removeEventListener(DOWNLOADS_EVENT, onUpdate);
      window.removeEventListener(IDB_HYDRATED_EVENT, onUpdate);
    };
  }, [userId]);

  return items;
}
