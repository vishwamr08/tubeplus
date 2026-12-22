import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Info,
  Loader2,
  MoreVertical,
  Play,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { BottomSheet } from './BottomSheet';
import {
  clearAllLocalHistory,
  deleteLocalHistoryEvent,
  deleteLocalHistoryEventsBulk,
  exportLocalHistoryBackup,
  getLocalHistoryReport,
  LOCAL_HISTORY_DB_UPDATED_EVENT,
  queryLocalHistory,
  restoreLocalHistoryBackup,
  upsertWatchEventsBatch,
  type LocalHistoryBackupPayload,
  type LocalHistoryReport,
  type LocalWatchEvent,
  type RawHistoryEventInput,
  type VideoAvailability,
} from '../utils/historyDb';
import {
  formatDurationBadge,
  formatHistoryEventTimeLabel,
  getHistoryDateGroupLabel,
} from '../utils/historyDates';
import { enrichMissingHistoryMetadata } from '../utils/historyMetadata';
import {
  authorizeAutoRecovery,
  getAutoSyncStatus,
  pauseAutoRecovery,
  resumeAutoRecovery,
  revokeAutoRecovery,
  SYNC_STATUS_EVENT,
  type AutoSyncStatusSnapshot,
} from '../utils/historySyncBridge';
import { useToast } from '../context/ToastContext';
import type { VideoItem } from '../types';

const PAGE_SIZE = 40;

interface LocalHistoryLibraryProps {
  onImportTakeoutFile?: (file: File) => void;
  takeoutPending?: boolean;
}

function toWatchVideoState(ev: LocalWatchEvent): VideoItem {
  return {
    id: ev.videoId,
    sourceType: 'youtube',
    sourceId: ev.sourceId,
    title: ev.title,
    description: '',
    channelId: ev.channelId || '',
    channelName: ev.channelName || 'YouTube',
    channelAvatar: ev.channelAvatar || '',
    category: '',
    thumbnailUrl: ev.thumbnailUrl || '',
    durationSeconds: ev.durationSeconds || 0,
    viewsCount: 0,
    likesCount: 0,
    publishedAt: ev.watchedAt || new Date().toISOString(),
    playbackMethod: 'youtube_iframe',
    sourceUrl: ev.videoUrl || undefined,
    isShort: Boolean(ev.isShort),
    downloadable: false,
    status: ev.availability === 'available' ? 'ready' : ev.availability,
    availabilityStatus: ev.availability === 'available' ? 'available' : ev.availability,
  };
}

function HistoryThumb({
  ev,
  onClick,
}: {
  ev: LocalWatchEvent;
  onClick: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const isMissing = ev.availability !== 'available' || !ev.thumbnailUrl || imgFailed;
  const durLabel = formatDurationBadge(ev.durationSeconds, ev.durationText);

  return (
    <button
      type="button"
      onClick={onClick}
      className="relative w-[152px] sm:w-[216px] lg:w-[246px] aspect-video rounded-xl overflow-hidden bg-[#202020] shrink-0 text-left focus:outline-none focus:ring-2 focus:ring-[#3ea6ff]"
      aria-label={`Watch ${ev.title}`}
    >
      {!isMissing ? (
        <img
          src={ev.thumbnailUrl}
          alt={ev.title}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-2 text-center bg-gradient-to-br from-[#272727] to-[#141414] text-[#aaaaaa]">
          <AlertCircle className="w-5 h-5" />
          <span className="text-[11px] font-medium capitalize">
            {ev.availability === 'available' ? 'No preview' : ev.availability}
          </span>
        </div>
      )}
      {durLabel && ev.availability === 'available' && (
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-medium leading-none tracking-tight">
          {durLabel}
        </span>
      )}
    </button>
  );
}

export function LocalHistoryLibrary({
  onImportTakeoutFile,
  takeoutPending = false,
}: LocalHistoryLibraryProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [query, setQuery] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | VideoAvailability>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const [items, setItems] = useState<LocalWatchEvent[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [totalEvents, setTotalEvents] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [report, setReport] = useState<LocalHistoryReport | null>(null);

  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const [menuEvent, setMenuEvent] = useState<LocalWatchEvent | null>(null);
  const [detailEvent, setDetailEvent] = useState<LocalWatchEvent | null>(null);
  const [syncStatus, setSyncStatus] = useState<AutoSyncStatusSnapshot>(() => getAutoSyncStatus());

  const loadFirstPage = useCallback(async () => {
    setLoading(true);
    try {
      const [res, rep] = await Promise.all([
        queryLocalHistory({
          q: query,
          availability: availabilityFilter,
          source: sourceFilter,
          accountKey: accountFilter,
          sort: sortOrder,
          offset: 0,
          limit: PAGE_SIZE,
        }),
        getLocalHistoryReport(),
      ]);
      setItems(res.items);
      setTotalMatched(res.totalMatched);
      setTotalEvents(res.totalEvents);
      setHasMore(res.hasMore);
      setReport(rep);
      if (res.items.length > 0) {
        void enrichMissingHistoryMetadata(res.items, 8);
      }
    } finally {
      setLoading(false);
    }
  }, [query, availabilityFilter, sourceFilter, accountFilter, sortOrder]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

  useEffect(() => {
    const onUpdated = () => {
      void loadFirstPage();
    };
    const onSyncStatus = (ev: Event) => {
      const detail = (ev as CustomEvent<AutoSyncStatusSnapshot>).detail;
      if (detail) setSyncStatus(detail);
      else setSyncStatus(getAutoSyncStatus());
    };
    window.addEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, onUpdated);
    window.addEventListener(SYNC_STATUS_EVENT, onSyncStatus);
    return () => {
      window.removeEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, onUpdated);
      window.removeEventListener(SYNC_STATUS_EVENT, onSyncStatus);
    };
  }, [loadFirstPage]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await queryLocalHistory({
        q: query,
        availability: availabilityFilter,
        source: sourceFilter,
        accountKey: accountFilter,
        sort: sortOrder,
        offset: items.length,
        limit: PAGE_SIZE,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((e) => e.eventId));
        const next = [...prev];
        for (const ev of res.items) {
          if (!seen.has(ev.eventId)) next.push(ev);
        }
        return next;
      });
      setHasMore(res.hasMore);
      if (res.items.length > 0) {
        void enrichMissingHistoryMetadata(res.items, 8);
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const handleOpenWatch = (ev: LocalWatchEvent) => {
    if (ev.sourceId.startsWith('missing_') || !ev.videoId) {
      setDetailEvent(ev);
      return;
    }
    navigate(`/watch/${encodeURIComponent(ev.videoId)}`, {
      state: { initialVideo: toWatchVideoState(ev) },
    });
  };

  const ingestJsonObject = async (rawText: string, filename = 'recovery.json') => {
    setImportError(null);
    setImportProgress(`Parsing ${filename}...`);
    try {
      const clean = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
      const parsed = JSON.parse(clean) as
        | LocalHistoryBackupPayload
        | { runId?: string; source?: string; entries?: RawHistoryEventInput[]; items?: RawHistoryEventInput[] }
        | RawHistoryEventInput[];

      if (
        !Array.isArray(parsed) &&
        parsed &&
        typeof parsed === 'object' &&
        'format' in parsed &&
        parsed.format === 'tubeplus-local-history-backup'
      ) {
        const res = await restoreLocalHistoryBackup(parsed as LocalHistoryBackupPayload);
        showToast(`Restored ${res.added.toLocaleString()} events (${res.duplicatesSkipped.toLocaleString()} duplicates skipped)`);
        return;
      }

      const obj = !Array.isArray(parsed) && parsed && typeof parsed === 'object'
        ? (parsed as { runId?: string; source?: string; entries?: RawHistoryEventInput[]; items?: RawHistoryEventInput[] })
        : null;
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(obj?.entries)
        ? obj.entries
        : Array.isArray(obj?.items)
        ? obj.items
        : [];
      if (!rows.length) {
        throw new Error('JSON file contains no watch history entries.');
      }

      const source = obj?.source ? obj.source : 'recovery_json';
      const runId = obj?.runId ? obj.runId : undefined;
      const res = await upsertWatchEventsBatch(rows, {
        source,
        runId,
        filename,
        onProgress: (done, total) => setImportProgress(`Saving locally: ${done.toLocaleString()} / ${total.toLocaleString()}...`),
      });
      showToast(
        `Saved ${res.added.toLocaleString()} local events (${res.duplicatesSkipped.toLocaleString()} identical events skipped)`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse recovery JSON.';
      setImportError(msg);
      showToast(msg);
    } finally {
      setImportProgress(null);
    }
  };

  const handleImportJsonFile = async (file: File) => {
    const text = await file.text();
    await ingestJsonObject(text, file.name);
  };

  const handleExportBackup = async () => {
    const backup = await exportLocalHistoryBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tubeplus-local-history-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported backup (${backup.events.length.toLocaleString()} events)`);
  };

  const toggleSelectId = (eventId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(eventId)) next.delete(eventId);
      else next.add(eventId);
      return next;
    });
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    await deleteLocalHistoryEventsBulk(Array.from(selectedIds));
    setSelectedIds(new Set());
    setSelectMode(false);
    showToast(`Removed ${count.toLocaleString()} selected event${count === 1 ? '' : 's'}`);
  };

  const handleConfirmClearAll = async () => {
    await clearAllLocalHistory();
    setSelectedIds(new Set());
    setSelectMode(false);
    setConfirmClearOpen(false);
    showToast('Cleared local watch history library');
  };

  const groupedItems = useMemo(() => {
    const groups: Array<{ label: string; items: LocalWatchEvent[] }> = [];
    const byLabel = new Map<string, LocalWatchEvent[]>();
    for (const ev of items) {
      const label = getHistoryDateGroupLabel(ev.watchedAt, ev.dateLabel, ev.timestampPrecision);
      let arr = byLabel.get(label);
      if (!arr) {
        arr = [];
        byLabel.set(label, arr);
        groups.push({ label, items: arr });
      }
      arr.push(ev);
    }
    return groups;
  }, [items]);

  const sourceOptions = useMemo(() => {
    const keys = Object.keys(report?.sources || {});
    return ['all', ...keys.sort()];
  }, [report]);

  const accountOptions = useMemo(() => {
    const accts = new Set<string>(report?.accounts || []);
    for (const ev of items) {
      if (ev.accountKey) accts.add(ev.accountKey);
    }
    return accts.size > 1 ? ['all', ...Array.from(accts).sort()] : [];
  }, [items, report?.accounts]);

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const showAutoRecoveryPanel =
    syncStatus.extensionConnected ||
    Boolean(syncStatus.authorized) ||
    Boolean(syncStatus.recoveryStartedAt) ||
    (syncStatus.discoveredCount || 0) > 0 ||
    syncStatus.state === 'signed_out' ||
    syncStatus.state === 'rate_limited' ||
    syncStatus.state === 'history_paused' ||
    syncStatus.state === 'error';

  const effectiveDiscovered = Math.max(syncStatus.discoveredCount || 0, report?.discoveredCount || 0);
  const effectiveImported = Math.max(syncStatus.importedCount || 0, report?.importedCount || 0);
  const effectiveDupSkipped = Math.max(syncStatus.duplicatesSkipped || 0, report?.duplicatesSkipped || 0);
  const effectiveCheckpoint = syncStatus.lastCheckpoint || report?.lastCheckpoint || null;
  const effectiveCheckpointAt = syncStatus.lastCheckpointAt || report?.lastSyncAt || null;

  const recoveryPhase = (() => {
    if (!syncStatus.extensionConnected && !syncStatus.recoveryStartedAt) {
      return { label: 'Extension disconnected', tone: 'neutral' as const, barWidth: '0%', animated: false };
    }
    if (syncStatus.authorized === false && syncStatus.extensionConnected) {
      return { label: 'Awaiting one-time authorization', tone: 'warn' as const, barWidth: '0%', animated: false };
    }
    if (syncStatus.userPaused) {
      return { label: 'Paused by user (checkpoint saved)', tone: 'warn' as const, barWidth: effectiveDiscovered > 0 ? '45%' : '0%', animated: false };
    }
    switch (syncStatus.recoveryState || syncStatus.state) {
      case 'running':
      case 'starting':
      case 'recovering':
        return {
          label:
            syncStatus.recoveryMode === 'incremental'
              ? 'Checking automatically for newer watches'
              : 'Recovering accessible history automatically (total not exposed by YouTube)',
          tone: 'live' as const,
          barWidth: '65%',
          animated: true,
        };
      case 'completed':
        return syncStatus.coverageStatus === 'accessible_complete'
          ? {
              label: 'Accessible history reached (unexposed/deleted items may remain unavailable)',
              tone: 'ok' as const,
              barWidth: '100%',
              animated: false,
            }
          : {
              label: 'Partial recovery — older entries still pending',
              tone: 'warn' as const,
              barWidth: '55%',
              animated: false,
            };
      case 'interrupted':
      case 'resuming':
        return {
          label: syncStatus.nextRetryAt
            ? `Partial — resuming automatically at ${new Date(syncStatus.nextRetryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
            : 'Partial — resuming automatically from checkpoint',
          tone: 'warn' as const,
          barWidth: '50%',
          animated: false,
        };
      case 'history_paused':
        return { label: 'YouTube Watch History is paused for this account', tone: 'warn' as const, barWidth: '20%', animated: false };
      case 'empty':
        return { label: 'Signed in — no accessible history entries returned', tone: 'neutral' as const, barWidth: '100%', animated: false };
      case 'signed_out':
        return { label: 'Signed out of YouTube — waiting for sign-in', tone: 'err' as const, barWidth: '0%', animated: false };
      case 'rate_limited':
        return {
          label: syncStatus.nextRetryAt
            ? `Rate limited by YouTube — retrying after ${new Date(syncStatus.nextRetryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
            : 'Rate limited by YouTube — paused safely',
          tone: 'err' as const,
          barWidth: '35%',
          animated: false,
        };
      case 'error':
        return { label: 'Recovery error — retry scheduled', tone: 'err' as const, barWidth: '25%', animated: false };
      default:
        return { label: 'Monitoring signed-in YouTube session automatically', tone: 'ok' as const, barWidth: totalEvents > 0 ? '100%' : '15%', animated: false };
    }
  })();

  const accountSummary =
    syncStatus.signedIn === true
      ? syncStatus.accountState === 'switched'
        ? `Switched (${syncStatus.accountKey || 'active'})`
        : syncStatus.accountKey
        ? `Signed in (${syncStatus.accountKey})`
        : 'Signed in'
      : syncStatus.signedIn === false
      ? 'Signed out'
      : syncStatus.extensionConnected
      ? 'Checking session…'
      : 'Not detected';

  return (
    <div className="space-y-4">
      {/* Header & Local Library Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/10 dark:border-white/10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] sm:text-[18px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
              Recovered Watch History
            </h2>
            {isOffline ? (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                Offline
              </span>
            ) : syncStatus.state === 'signed_out' ? (
              <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-700 dark:text-red-300 text-[10px] font-semibold">
                YouTube signed out
              </span>
            ) : syncStatus.state === 'syncing' ? (
              <span className="px-2 py-0.5 rounded-full bg-[#065fd4]/15 text-[#065fd4] dark:text-[#3ea6ff] text-[10px] font-semibold">
                Syncing live...
              </span>
            ) : syncStatus.state === 'recovering' || syncStatus.recoveryState === 'running' || syncStatus.recoveryState === 'starting' ? (
              <span className="px-2 py-0.5 rounded-full bg-[#065fd4]/15 text-[#065fd4] dark:text-[#3ea6ff] text-[10px] font-semibold">
                Recovering automatically…
              </span>
            ) : syncStatus.state === 'awaiting_auth' || (syncStatus.extensionConnected && syncStatus.authorized === false) ? (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                Authorization needed
              </span>
            ) : syncStatus.state === 'rate_limited' || syncStatus.recoveryState === 'rate_limited' ? (
              <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-700 dark:text-red-300 text-[10px] font-semibold">
                YouTube rate limited
              </span>
            ) : syncStatus.state === 'history_paused' || syncStatus.recoveryState === 'history_paused' ? (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                YT history paused
              </span>
            ) : syncStatus.extensionConnected ? (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                Auto-sync active
                {typeof syncStatus.lastLatencyMs === 'number' ? ` (${syncStatus.lastLatencyMs}ms)` : ''}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
            Stored locally in IndexedDB • {totalEvents.toLocaleString()} events
            {report && report.uniqueVideos > 0 ? ` • ${report.uniqueVideos.toLocaleString()} unique` : ''}
            {report && report.repeatedViews > 0 ? ` • ${report.repeatedViews.toLocaleString()} repeated` : ''}
            {syncStatus.queuedEvents > 0 ? ` • ${syncStatus.queuedEvents} queued` : ''}
            {syncStatus.lastSyncAt ? ` • Synced ${new Date(syncStatus.lastSyncAt).toLocaleTimeString()}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {totalEvents > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectMode((m) => !m);
                setSelectedIds(new Set());
              }}
              className="px-3 h-8 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium text-[#0f0f0f] dark:text-[#f1f1f1]"
            >
              {selectMode ? 'Cancel' : 'Select'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setToolsExpanded((e) => !e)}
            className="inline-flex items-center gap-1 px-3 h-8 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium"
          >
            <span>Import & Report</span>
            {toolsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Automatic YouTube History Recovery Status Panel */}
      {showAutoRecoveryPanel && (
        <section
          aria-label="Automatic YouTube history recovery status"
          className="rounded-xl border border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#181818] p-3.5 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold text-[13px] text-[#0f0f0f] dark:text-[#f1f1f1]">
                Automatic YouTube History Recovery
              </div>
              <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                {recoveryPhase.label}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {syncStatus.extensionConnected && syncStatus.authorized === false ? (
                <button
                  type="button"
                  onClick={() => authorizeAutoRecovery()}
                  className="px-3.5 py-1.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-[11px] font-semibold hover:opacity-90"
                >
                  Enable Automatic Recovery
                </button>
              ) : syncStatus.authorized ? (
                <>
                  {syncStatus.userPaused ? (
                    <button
                      type="button"
                      onClick={() => resumeAutoRecovery(false)}
                      className="px-3 py-1 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-[11px] font-medium"
                    >
                      Resume
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => pauseAutoRecovery()}
                      className="px-3 py-1 rounded-full bg-[#e5e5e5] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-[11px] font-medium"
                    >
                      Pause
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => revokeAutoRecovery()}
                    className="px-2.5 py-1 rounded-full text-[11px] text-[#606060] dark:text-[#aaaaaa] hover:text-red-500"
                  >
                    Revoke
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                recoveryPhase.tone === 'ok'
                  ? 'bg-emerald-500'
                  : recoveryPhase.tone === 'warn'
                  ? 'bg-amber-500'
                  : recoveryPhase.tone === 'err'
                  ? 'bg-red-500'
                  : recoveryPhase.tone === 'live'
                  ? 'bg-[#3ea6ff]'
                  : 'bg-[#888888]'
              } ${recoveryPhase.animated ? 'animate-pulse' : ''}`}
              style={{ width: recoveryPhase.barWidth }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Account</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1] block truncate">{accountSummary}</strong>
            </div>
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Recovery started</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1] block truncate">
                {syncStatus.recoveryStartedAt
                  ? new Date(syncStatus.recoveryStartedAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : 'Not started'}
              </strong>
            </div>
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Entries discovered</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">{effectiveDiscovered.toLocaleString()}</strong>
            </div>
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Entries imported</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">{effectiveImported.toLocaleString()}</strong>
            </div>
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Duplicates skipped</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">{effectiveDupSkipped.toLocaleString()}</strong>
            </div>
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Scrolls / Queue</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">
                {(syncStatus.scrollCount || 0).toLocaleString()} • {syncStatus.queuedEvents} queued
              </strong>
            </div>
            <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2 col-span-2">
              <div className="text-[#606060] dark:text-[#aaaaaa]">Last checkpoint</div>
              <strong className="text-[#0f0f0f] dark:text-[#f1f1f1] block truncate">
                {effectiveCheckpoint
                  ? `${effectiveCheckpoint}${
                      effectiveCheckpointAt
                        ? ` (${new Date(effectiveCheckpointAt).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          })})`
                        : ''
                    }`
                  : '—'}
              </strong>
            </div>
          </div>

          {syncStatus.extensionConnected && syncStatus.authorized === false && (
            <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
              Authorize once to let the installed TubePlus extension detect your signed-in YouTube session, open YouTube History automatically, extract accessible entries into IndexedDB, resume from checkpoints, and sync newly watched videos. Zero passwords or cookies are accessed.
            </p>
          )}
          {syncStatus.youtubeLimitNote && (
            <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
              {syncStatus.youtubeLimitNote}
            </p>
          )}
          {syncStatus.lastError && (
            <p role="alert" className="text-[11px] text-red-600 dark:text-red-300 leading-relaxed">
              {syncStatus.lastError}
            </p>
          )}
        </section>
      )}

      {/* Collapsible Import / Backup / Recovery Report Panel */}
      {toolsExpanded && (
        <div className="rounded-xl border border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#181818] p-3 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-medium cursor-pointer hover:opacity-90">
              <Upload className="w-3.5 h-3.5" />
              <span>Import Recovery / Backup JSON</span>
              <input
                type="file"
                accept=".json,.JSON,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void handleImportJsonFile(f);
                }}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] font-medium"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Paste Extension JSON</span>
            </button>
            {onImportTakeoutFile && (
              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] font-medium cursor-pointer">
                <Download className="w-3.5 h-3.5" />
                <span>{takeoutPending ? 'Importing Takeout...' : 'Import Takeout ZIP/JSON/HTML'}</span>
                <input
                  type="file"
                  accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP,application/json,text/html,application/zip,application/x-zip-compressed"
                  disabled={takeoutPending}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) onImportTakeoutFile(f);
                  }}
                  className="sr-only"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              disabled={totalEvents === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full border border-black/15 dark:border-white/15 font-medium disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Local Backup</span>
            </button>
          </div>

          {report && (
            <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                  Local Recovery Report (Calculated from IndexedDB)
                </span>
                <span className="px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.12] capitalize text-[11px]">
                  {report.completionStatus}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Total events:</span> <strong>{report.totalEvents.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Unique videos:</span> <strong>{report.uniqueVideos.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Repeated kept:</span> <strong>{report.repeatedViews.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Duplicates skipped:</span> <strong>{report.duplicatesSkipped.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Deleted:</span> <strong>{report.deletedCount.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Private:</span> <strong>{report.privateCount.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Unavailable:</span> <strong>{report.unavailableCount.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Failed imports:</span> <strong>{report.failedImports.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Exact time:</span> <strong>{report.exactTimestamps.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Date only:</span> <strong>{report.dateOnlyTimestamps.toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Section/unknown:</span> <strong>{(report.sectionTimestamps + report.unknownDates).toLocaleString()}</strong></div>
                <div><span className="text-[#606060] dark:text-[#aaaaaa]">Checkpoint:</span> <strong>{report.lastCheckpoint || '—'}</strong></div>
              </div>
              {(report.earliestWatchedAt || report.latestWatchedAt) && (
                <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                  Verified date range: {report.earliestWatchedAt ? new Date(report.earliestWatchedAt).toLocaleDateString() : '—'} to {report.latestWatchedAt ? new Date(report.latestWatchedAt).toLocaleDateString() : '—'}
                </div>
              )}
              {totalEvents > 0 && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmClearOpen(true)}
                    className="inline-flex items-center gap-1.5 text-red-500 hover:underline font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear all local history</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {importProgress && (
        <div role="status" className="rounded-xl bg-[#065fd4]/10 border border-[#065fd4]/30 p-3 text-xs text-[#065fd4] dark:text-[#3ea6ff] flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{importProgress}</span>
        </div>
      )}

      {importError && (
        <div role="alert" className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-2">
          <span>{importError}</span>
          <button type="button" onClick={() => setImportError(null)} className="font-semibold underline shrink-0">Dismiss</button>
        </div>
      )}

      {/* Offline Search, Filter & Sort */}
      {totalEvents > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 px-3 h-10 rounded-full bg-[#f2f2f2] dark:bg-[#1a1a1a]">
            <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search recovered history by title, channel, ID, or date"
              aria-label="Search recovered watch history"
              className="bg-transparent outline-none flex-1 min-w-0 text-[13px] text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#606060] dark:placeholder:text-[#aaaaaa]"
            />
          </div>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {(['all', 'available', 'deleted', 'private', 'unavailable'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setAvailabilityFilter(status)}
                className={`px-3 h-8 rounded-[8px] text-[12px] font-medium whitespace-nowrap capitalize ${
                  availabilityFilter === status
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                }`}
              >
                {status}
              </button>
            ))}
            <select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-8 px-2.5 rounded-[8px] bg-[#f2f2f2] dark:bg-[#272727] text-[12px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0"
            >
              {sourceOptions.map((s) => (
                <option key={s} value={s}>
                  {s === 'all' ? 'All sources' : s.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            {accountOptions.length > 0 && (
              <select
                aria-label="Filter by YouTube account"
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="h-8 px-2.5 rounded-[8px] bg-[#f2f2f2] dark:bg-[#272727] text-[12px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0"
              >
                {accountOptions.map((a) => (
                  <option key={a} value={a}>
                    {a === 'all' ? 'All accounts' : a}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setSortOrder((s) => (s === 'newest' ? 'oldest' : 'newest'))}
              className="px-3 h-8 rounded-[8px] bg-[#f2f2f2] dark:bg-[#272727] text-[12px] font-medium whitespace-nowrap shrink-0"
            >
              {sortOrder === 'newest' ? 'Newest first' : 'Oldest first'}
            </button>
          </div>
        </div>
      )}

      {selectMode && selectedIds.size > 0 && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs">
          <span className="font-medium">{selectedIds.size.toLocaleString()} selected</span>
          <button
            type="button"
            onClick={() => void handleDeleteSelected()}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600 text-white font-semibold"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete selected</span>
          </button>
        </div>
      )}

      {/* Chronological YouTube-Style Video List */}
      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#606060] dark:text-[#aaaaaa]">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading local watch history...</span>
        </div>
      ) : totalEvents === 0 ? (
        <div className="rounded-xl border border-dashed border-black/15 dark:border-white/15 p-5 text-center space-y-2 text-xs text-[#606060] dark:text-[#aaaaaa]">
          <p className="text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
            No local watch history imported yet
          </p>
          <p className="max-w-md mx-auto leading-relaxed">
            {syncStatus.extensionConnected
              ? 'Automatic recovery is ready above. Authorize once to recover your accessible YouTube watch history directly into IndexedDB without opening history pages or uploading files.'
              : 'Install the TubePlus Chrome extension and authorize once for fully automatic YouTube history recovery into IndexedDB. Optional Takeout/JSON imports remain under Import & Report.'}
          </p>
          <button
            type="button"
            onClick={() => setToolsExpanded(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-medium"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Watch History</span>
          </button>
        </div>
      ) : groupedItems.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#606060] dark:text-[#aaaaaa]">
          No local watch history entries match your search or filters.
        </div>
      ) : (
        <div className="space-y-5">
          {groupedItems.map((group) => (
            <div key={group.label} className="space-y-3">
              <h3 className="text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                {group.label}
              </h3>
              <div className="space-y-3">
                {group.items.map((ev) => {
                  const selected = selectedIds.has(ev.eventId);
                  const timeLabel = formatHistoryEventTimeLabel(
                    ev.watchedAt,
                    ev.dateLabel,
                    ev.timestampPrecision,
                  );
                  return (
                    <article
                      key={ev.eventId}
                      className="flex items-start gap-2.5 sm:gap-3 group min-w-0"
                    >
                      {selectMode && (
                        <button
                          type="button"
                          onClick={() => toggleSelectId(ev.eventId)}
                          aria-label={selected ? 'Deselect event' : 'Select event'}
                          className="mt-8 p-1 text-[#606060] dark:text-[#aaaaaa] shrink-0"
                        >
                          {selected ? (
                            <CheckSquare className="w-5 h-5 text-[#3ea6ff]" />
                          ) : (
                            <Square className="w-5 h-5" />
                          )}
                        </button>
                      )}
                      <HistoryThumb ev={ev} onClick={() => handleOpenWatch(ev)} />
                      <div className="flex-1 min-w-0 pt-0.5 space-y-1">
                        <button
                          type="button"
                          onClick={() => handleOpenWatch(ev)}
                          className="text-left block w-full"
                        >
                          <div className="text-[14px] sm:text-[15px] font-medium leading-[1.35] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]">
                            {ev.title}
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 min-w-0 text-[12px] text-[#606060] dark:text-[#aaaaaa]">
                          {ev.channelAvatar ? (
                            <img
                              src={ev.channelAvatar}
                              alt=""
                              loading="lazy"
                              className="w-4 h-4 rounded-full object-cover shrink-0 bg-[#272727]"
                            />
                          ) : ev.channelName ? (
                            <span className="w-4 h-4 rounded-full bg-[#333333] text-white text-[9px] font-semibold inline-flex items-center justify-center shrink-0">
                              {ev.channelName.charAt(0).toUpperCase()}
                            </span>
                          ) : null}
                          <span className="truncate">{ev.channelName || 'YouTube'}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-[12px] text-[#606060] dark:text-[#aaaaaa]">
                          <span>{timeLabel}</span>
                          {ev.availability !== 'available' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold capitalize">
                              {ev.availability}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="History entry actions"
                        onClick={() => setMenuEvent(ev)}
                        className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#606060] dark:text-[#aaaaaa] shrink-0"
                      >
                        <MoreVertical className="w-5 h-5" />
                      </button>
                    </article>
                  );
                })}
              </div>
            </div>
          ))}

          {hasMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium disabled:opacity-60"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  Load more ({(totalMatched - items.length).toLocaleString()} remaining)
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Three-dot Action Sheet */}
      <BottomSheet
        open={Boolean(menuEvent)}
        onClose={() => setMenuEvent(null)}
        title={menuEvent?.title || 'History actions'}
      >
        {menuEvent && (
          <div className="p-3 space-y-1 text-sm">
            {!menuEvent.sourceId.startsWith('missing_') && (
              <button
                type="button"
                onClick={() => {
                  const target = menuEvent;
                  setMenuEvent(null);
                  handleOpenWatch(target);
                }}
                className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left"
              >
                <Play className="w-5 h-5" />
                <span>Watch video</span>
              </button>
            )}
            {(menuEvent.channelId || menuEvent.channelUrl) && (
              <Link
                to={menuEvent.channelId ? `/channel/${encodeURIComponent(menuEvent.channelId)}` : menuEvent.channelUrl}
                target={menuEvent.channelId ? undefined : '_blank'}
                rel={menuEvent.channelId ? undefined : 'noopener noreferrer'}
                onClick={() => setMenuEvent(null)}
                className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left"
              >
                <ExternalLink className="w-5 h-5" />
                <span>Open channel</span>
              </Link>
            )}
            {menuEvent.videoUrl && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(menuEvent.videoUrl).then(
                    () => showToast('Video URL copied'),
                    () => showToast('Could not copy URL'),
                  );
                  setMenuEvent(null);
                }}
                className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left"
              >
                <Copy className="w-5 h-5" />
                <span>Copy video URL</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDetailEvent(menuEvent);
                setMenuEvent(null);
              }}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left"
            >
              <Info className="w-5 h-5" />
              <span>View video details</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const id = menuEvent.eventId;
                setMenuEvent(null);
                void deleteLocalHistoryEvent(id).then(() => showToast('Removed from local history'));
              }}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left text-red-500"
            >
              <Trash2 className="w-5 h-5" />
              <span>Remove from history</span>
            </button>
          </div>
        )}
      </BottomSheet>

      {/* Video Details Sheet */}
      <BottomSheet
        open={Boolean(detailEvent)}
        onClose={() => setDetailEvent(null)}
        title="Video details"
      >
        {detailEvent && (
          <div className="p-4 space-y-2 text-xs">
            <div className="font-semibold text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">{detailEvent.title}</div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Video ID:</span> <code>{detailEvent.sourceId}</code></div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Event ID:</span> <code>{detailEvent.eventId}</code></div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Channel:</span> {detailEvent.channelName || 'Unknown'}</div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Availability:</span> <span className="capitalize">{detailEvent.availability}</span></div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Original date label:</span> {detailEvent.dateLabel || '—'}</div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Timestamp precision:</span> {detailEvent.timestampPrecision}</div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Watch timestamp:</span> {detailEvent.watchedAt || 'Unknown (not fabricated)'}</div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Import source:</span> {detailEvent.source}</div>
            {detailEvent.durationSeconds > 0 && (
              <div><span className="text-[#606060] dark:text-[#aaaaaa]">Duration:</span> {formatDurationBadge(detailEvent.durationSeconds, detailEvent.durationText)}</div>
            )}
            {detailEvent.videoUrl && (
              <div className="break-all"><span className="text-[#606060] dark:text-[#aaaaaa]">URL:</span> {detailEvent.videoUrl}</div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* Paste Recovery JSON Sheet */}
      <BottomSheet
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Paste Recovery JSON"
      >
        <div className="p-4 space-y-3 text-xs">
          <p className="text-[#606060] dark:text-[#aaaaaa]">
            Click <strong>Copy JSON</strong> in the TubePlus Chrome extension and paste below to save straight into local IndexedDB (no backend needed).
          </p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={6}
            placeholder='{"source":"chrome_extension","entries":[...]}'
            className="w-full rounded-xl border border-black/15 dark:border-white/15 bg-transparent p-2.5 font-mono text-[11px]"
          />
          <button
            type="button"
            disabled={!pasteText.trim()}
            onClick={() => {
              const payload = pasteText;
              setPasteOpen(false);
              setPasteText('');
              void ingestJsonObject(payload, 'pasted-recovery.json');
            }}
            className="w-full py-2.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-semibold disabled:opacity-40"
          >
            Save to Local History
          </button>
        </div>
      </BottomSheet>

      {/* Clear All Confirmation Sheet */}
      <BottomSheet
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        title="Clear all local history?"
      >
        <div className="p-4 space-y-3 text-xs">
          <p className="text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
            This will permanently delete all <strong>{totalEvents.toLocaleString()}</strong> locally stored watch history events from this device&apos;s IndexedDB library. Export a backup first if you want to keep a copy.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearOpen(false)}
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmClearAll()}
              className="px-4 py-2 rounded-full bg-red-600 text-white font-semibold"
            >
              Clear all
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
