import { useEffect, useState } from 'react';
import { api } from '../api/client';
import {
  cancelNativeDownload,
  convertNativeFileSrc,
  deleteNativeDownload,
  getNativeStorageStats,
  isNativeApp,
  listenNativeDownloads,
  pauseNativeDownload,
  startNativeDownload,
} from '../native/capacitor';
import type { VideoItem } from '../types';
import { resolveMediaUrl } from './format';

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
  error?: string;
  updatedAt: string;
  video: VideoItem;
}

const DOWNLOADS_META_KEY = 'tubeplus_downloads_v1';
const DOWNLOADS_EVENT = 'tubeplus-downloads-changed';
const DB_NAME = 'tubeplus_offline_media';
const STORE_NAME = 'videos';

// In-memory Web pause/abort controllers + partial chunk buffers for pause/resume
const activeWebControllers = new Map<string, AbortController>();
const webPartialChunks = new Map<string, { chunks: Uint8Array[]; downloaded: number; total: number }>();

function emitChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DOWNLOADS_EVENT));
  }
}

export function listAllDownloadRecords(): DownloadedVideoRecord[] {
  try {
    const raw = localStorage.getItem(DOWNLOADS_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DownloadedVideoRecord[];
    return Array.isArray(parsed) ? parsed : [];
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
  try {
    localStorage.setItem(DOWNLOADS_META_KEY, JSON.stringify(records));
  } catch {
    // ignore storage errors
  }
  emitChanged();
}

function upsertRecord(record: DownloadedVideoRecord) {
  const all = listAllDownloadRecords();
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

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed opening offline media store'));
  });
}

async function putBlobIDB(videoId: string, blob: Blob): Promise<void> {
  const db = await openIDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, videoId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed saving offline video'));
  });
  db.close();
}

async function getBlobIDB(videoId: string): Promise<Blob | null> {
  try {
    const db = await openIDB();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(videoId);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

async function deleteBlobIDB(videoId: string): Promise<void> {
  try {
    const db = await openIDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(videoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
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
    upsertRecord({
      ...cur,
      status: ev.status,
      progress: ev.progress,
      bytesDownloaded: ev.bytesDownloaded || cur.bytesDownloaded,
      totalBytes: ev.totalBytes || cur.totalBytes,
      speedBytesPerSec: ev.speedBytesPerSec ?? 0,
      quality: ev.quality || cur.quality,
      fileUri: ev.fileUri || cur.fileUri,
      error: ev.error || undefined,
      updatedAt: new Date().toISOString(),
    });
  });
}

export async function getAvailableDownloadQualities(
  video: VideoItem
): Promise<{ downloadable: boolean; reason?: string; options: Array<{ label: string; url: string; fileSizeBytes?: number }> }> {
  try {
    const res = await api.getDownloadOptions(video.id);
    if (!res.downloadable) {
      return { downloadable: false, reason: res.reason, options: [] };
    }
    const opts = (res.options || [])
      .filter((o) => Boolean(o.url))
      .map((o) => ({
        label: o.label || o.quality,
        url: resolveMediaUrl(o.url),
        fileSizeBytes: o.fileSizeBytes,
      }));
    if (opts.length > 0) {
      return { downloadable: true, options: opts };
    }
  } catch {
    // Fallback to verified local video metadata if endpoint unreachable
  }

  const direct = resolveMediaUrl(video.streamUrl || video.mp4Url);
  if (!video.downloadable || !direct) {
    return {
      downloadable: false,
      reason: 'Offline downloads are unavailable for standard YouTube-hosted videos.',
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
  return { downloadable: true, options: [{ label, url: direct }] };
}

export async function startAuthorizedDownload(
  video: VideoItem,
  quality: string,
  downloadUrl: string,
  userId = 'guest'
): Promise<void> {
  if (!video.downloadable || !downloadUrl) {
    throw new Error('Offline download is only available for authorized TubePlus media.');
  }
  ensureNativeListener();

  const existing = getDownloadRecord(video.id);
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
    updatedAt: new Date().toISOString(),
    video,
  };
  upsertRecord(initialRecord);

  if (isNativeApp()) {
    await startNativeDownload({
      videoId: video.id,
      url: downloadUrl,
      quality,
    });
    return;
  }

  // Web/PWA authorized download using Fetch + ReadableStream + Range resume + IndexedDB storage
  const prevBuf = webPartialChunks.get(video.id);
  const resumeOffset = existing?.status === 'paused' && prevBuf ? prevBuf.downloaded : 0;

  if (navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      const avail = (est.quota || 0) - (est.usage || 0);
      if (est.quota && avail < 15 * 1024 * 1024) {
        upsertRecord({
          ...initialRecord,
          status: 'failed',
          error: 'Insufficient browser storage space available.',
        });
        return;
      }
    } catch {
      // ignore storage estimate failure
    }
  }

  const ctrl = new AbortController();
  activeWebControllers.set(video.id, ctrl);

  try {
    const headers: HeadersInit = {};
    if (resumeOffset > 0) {
      headers['Range'] = `bytes=${resumeOffset}-`;
    }
    const resp = await fetch(downloadUrl, {
      credentials: 'include',
      headers,
      signal: ctrl.signal,
    });
    if (!resp.ok && resp.status !== 206) {
      throw new Error(`Server returned HTTP ${resp.status}`);
    }

    const isPartial = resp.status === 206 && resumeOffset > 0;
    const chunks: Uint8Array[] = isPartial && prevBuf ? [...prevBuf.chunks] : [];
    let downloaded = isPartial ? resumeOffset : 0;
    const headerLen = Number(resp.headers.get('content-length') || '0');
    const total = headerLen > 0 ? (isPartial ? resumeOffset + headerLen : headerLen) : 0;

    if (!resp.body) {
      const blob = await resp.blob();
      await putBlobIDB(video.id, blob);
      webPartialChunks.delete(video.id);
      upsertRecord({
        ...initialRecord,
        status: 'completed',
        progress: 100,
        bytesDownloaded: blob.size,
        totalBytes: blob.size,
        updatedAt: new Date().toISOString(),
      });
      return;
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
        if (elapsed >= 250) {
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
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }

    const blobParts = chunks.map((c) => new Uint8Array(c).buffer);
    const finalBlob = new Blob(blobParts, { type: 'video/mp4' });
    await putBlobIDB(video.id, finalBlob);
    webPartialChunks.delete(video.id);
    activeWebControllers.delete(video.id);

    upsertRecord({
      ...initialRecord,
      status: 'completed',
      progress: 100,
      bytesDownloaded: finalBlob.size,
      totalBytes: finalBlob.size,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    activeWebControllers.delete(video.id);
    const cur = getDownloadRecord(video.id);
    if (cur?.status === 'paused') {
      return;
    }
    upsertRecord({
      ...initialRecord,
      status: 'failed',
      bytesDownloaded: webPartialChunks.get(video.id)?.downloaded || 0,
      error: err instanceof Error ? err.message : 'Download interrupted',
      updatedAt: new Date().toISOString(),
    });
  }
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
    const onUpdate = () => setItems(listUserDownloadRecords(userId));
    window.addEventListener(DOWNLOADS_EVENT, onUpdate);
    return () => window.removeEventListener(DOWNLOADS_EVENT, onUpdate);
  }, [userId]);

  return items;
}
