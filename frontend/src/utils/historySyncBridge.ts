import {
  HISTORY_BROADCAST_CHANNEL,
  LOCAL_HISTORY_DB_UPDATED_EVENT,
  upsertWatchEventsBatch,
  type RawHistoryEventInput,
} from './historyDb';
import { enrichMissingHistoryMetadata } from './historyMetadata';

export const EXTENSION_BRIDGE_SOURCE = 'tubeplus-extension-bridge';
export const WEB_APP_SOURCE = 'tubeplus-web-app';
export const SYNC_STATUS_EVENT = 'tubeplus-auto-sync-status';
const SYNC_STATUS_STORAGE_KEY = 'tubeplus_auto_sync_status_v1';

export interface AutoSyncStatusSnapshot {
  extensionConnected: boolean;
  extensionVersion?: string;
  state: 'idle' | 'syncing' | 'synced' | 'queued' | 'retrying' | 'signed_out' | 'offline' | 'disconnected' | string;
  queuedEvents: number;
  totalSynced: number;
  signedIn: boolean | null;
  accountKey: string;
  lastSyncAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  backfillStatus?: string;
  updatedAt: string;
}

const DEFAULT_STATUS: AutoSyncStatusSnapshot = {
  extensionConnected: false,
  state: 'disconnected',
  queuedEvents: 0,
  totalSynced: 0,
  signedIn: null,
  accountKey: '',
  lastSyncAt: null,
  lastLatencyMs: null,
  lastError: null,
  updatedAt: new Date().toISOString(),
};

let currentStatus: AutoSyncStatusSnapshot = loadInitialStatus();
let initialized = false;
let broadcastChan: BroadcastChannel | null = null;
const processedSyncIds = new Set<string>();

function loadInitialStatus(): AutoSyncStatusSnapshot {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_STATUS };
  try {
    const raw = localStorage.getItem(SYNC_STATUS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATUS };
    const parsed = JSON.parse(raw) as Partial<AutoSyncStatusSnapshot>;
    return { ...DEFAULT_STATUS, ...parsed, extensionConnected: false };
  } catch {
    return { ...DEFAULT_STATUS };
  }
}

function saveAndEmitStatus(patch: Partial<AutoSyncStatusSnapshot>): AutoSyncStatusSnapshot {
  currentStatus = {
    ...currentStatus,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(SYNC_STATUS_STORAGE_KEY, JSON.stringify(currentStatus));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SYNC_STATUS_EVENT, { detail: currentStatus }));
  }
  return currentStatus;
}

export function getAutoSyncStatus(): AutoSyncStatusSnapshot {
  return currentStatus;
}

export function requestExtensionFlush(): void {
  if (typeof window === 'undefined') return;
  window.postMessage(
    { source: WEB_APP_SOURCE, type: 'TUBEPLUS_REQUEST_SYNC' },
    window.location.origin,
  );
}

/**
 * Ingests an incoming extension sync batch immediately into IndexedDB,
 * measures real end-to-end sync latency, broadcasts cross-tab updates,
 * and triggers non-blocking progressive metadata enrichment.
 */
export async function ingestAutoSyncBatch(payload: {
  syncId?: string;
  sentAtMs?: number;
  entries: RawHistoryEventInput[];
}): Promise<{ added: number; duplicatesSkipped: number; failed: number; latencyMs: number }> {
  const startMs = Date.now();
  if (payload.syncId && processedSyncIds.has(payload.syncId)) {
    return { added: 0, duplicatesSkipped: payload.entries.length, failed: 0, latencyMs: 0 };
  }
  if (payload.syncId) {
    processedSyncIds.add(payload.syncId);
    if (processedSyncIds.size > 500) {
      const oldest = processedSyncIds.values().next().value;
      if (oldest) processedSyncIds.delete(oldest);
    }
  }

  saveAndEmitStatus({ extensionConnected: true, state: 'syncing', lastError: null });

  const entries = (payload.entries || []).map((e) => ({
    ...e,
    source: e.source || 'chrome_extension',
  }));
  const res = await upsertWatchEventsBatch(entries, {
    source: 'chrome_extension',
    chunkSize: 250,
  });

  const endMs = Date.now();
  const latencyMs = payload.sentAtMs ? Math.max(0, endMs - payload.sentAtMs) : Math.max(0, endMs - startMs);

  saveAndEmitStatus({
    extensionConnected: true,
    state: 'synced',
    totalSynced: currentStatus.totalSynced + res.added,
    lastSyncAt: new Date(endMs).toISOString(),
    lastLatencyMs: latencyMs,
    lastError: null,
  });

  // Notify other open TubePlus tabs immediately
  try {
    broadcastChan?.postMessage({ type: 'SYNC_APPLIED', added: res.added, at: endMs });
  } catch {
    // ignore
  }

  // Trigger non-blocking progressive metadata enrichment for newly added available entries
  if (res.added > 0 && typeof navigator !== 'undefined' && navigator.onLine !== false) {
    const candidates = entries
      .filter((e) => (e.availability || 'available') === 'available' && e.videoId)
      .slice(0, 8)
      .map((e) => ({
        eventId: e.eventKey || e.eventId || e.videoId || '',
        videoId: (e.videoId || '').startsWith('yt_') ? e.videoId! : `yt_${e.videoId}`,
        sourceId: (e.sourceId || e.videoId || '').replace(/^yt_/, ''),
        videoUrl: e.videoUrl || '',
        title: e.title || '',
        thumbnailUrl: e.thumbnailUrl || '',
        channelName: e.channelName || '',
        channelId: e.channelId || '',
        channelUrl: e.channelUrl || '',
        channelAvatar: e.channelAvatar || '',
        durationSeconds: e.durationSeconds || 0,
        durationText: e.durationText || '',
        watchedAt: null,
        watchedAtMs: 0,
        dateLabel: e.dateLabel || '',
        timestampPrecision: 'unknown' as const,
        availability: 'available' as const,
        source: 'chrome_extension',
        importedAt: new Date().toISOString(),
      }));
    void enrichMissingHistoryMetadata(candidates, 8);
  }

  return {
    added: res.added,
    duplicatesSkipped: res.duplicatesSkipped,
    failed: res.failed,
    latencyMs,
  };
}

export function resetSyncBridgeForTests(): void {
  processedSyncIds.clear();
  currentStatus = { ...DEFAULT_STATUS };
}

/**
 * Initializes the singleton extension bridge + BroadcastChannel cross-tab listener.
 * Safe to call multiple times; never requires backend or database access.
 */
export function initHistorySyncBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (initialized) return () => {};
  initialized = true;

  const onMessage = (event: MessageEvent) => {
    if (event.source && event.source !== window) return;
    const data = event.data as {
      source?: string;
      type?: string;
      version?: string;
      syncId?: string;
      sentAtMs?: number;
      entries?: RawHistoryEventInput[];
      status?: Partial<AutoSyncStatusSnapshot> | null;
    };
    if (!data || data.source !== EXTENSION_BRIDGE_SOURCE || !data.type) return;

    if (data.type === 'BRIDGE_CONNECTED') {
      saveAndEmitStatus({
        ...(data.status || {}),
        extensionConnected: true,
        extensionVersion: data.version || '2.0.0',
        state: data.status?.state || 'idle',
      });
      return;
    }

    if (data.type === 'SYNC_STATUS' && data.status) {
      saveAndEmitStatus({
        ...data.status,
        extensionConnected: true,
      });
      return;
    }

    if (data.type === 'SYNC_EVENTS' && Array.isArray(data.entries)) {
      const syncId = data.syncId;
      void ingestAutoSyncBatch({
        syncId,
        sentAtMs: data.sentAtMs,
        entries: data.entries,
      })
        .then((res) => {
          window.postMessage(
            {
              source: WEB_APP_SOURCE,
              type: 'TUBEPLUS_EVENTS_ACK',
              syncId,
              added: res.added,
              duplicatesSkipped: res.duplicatesSkipped,
              latencyMs: res.latencyMs,
            },
            window.location.origin,
          );
        })
        .catch((err) => {
          saveAndEmitStatus({
            state: 'retrying',
            lastError: err instanceof Error ? err.message : 'Failed saving synced history batch.',
          });
        });
    }
  };

  const onOnline = () => {
    if (currentStatus.state === 'offline') {
      saveAndEmitStatus({ state: currentStatus.extensionConnected ? 'idle' : 'disconnected' });
    }
    requestExtensionFlush();
  };

  const onOffline = () => {
    saveAndEmitStatus({ state: 'offline' });
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChan = new BroadcastChannel(HISTORY_BROADCAST_CHANNEL);
      broadcastChan.onmessage = (ev) => {
        if (ev?.data?.type === 'DB_UPDATED' || ev?.data?.type === 'SYNC_APPLIED') {
          window.dispatchEvent(new CustomEvent(LOCAL_HISTORY_DB_UPDATED_EVENT));
        }
      };
    } catch {
      broadcastChan = null;
    }
  }

  window.addEventListener('message', onMessage);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  // Tell content bridge script the React app is ready to receive queued events immediately
  window.postMessage(
    { source: WEB_APP_SOURCE, type: 'TUBEPLUS_APP_READY' },
    window.location.origin,
  );

  return () => {
    window.removeEventListener('message', onMessage);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    broadcastChan?.close();
    broadcastChan = null;
    initialized = false;
  };
}
