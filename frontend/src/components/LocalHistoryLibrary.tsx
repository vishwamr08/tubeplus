import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  ExternalLink,
  Info,
  Loader2,
  MoreVertical,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { BottomSheet } from './BottomSheet';
import {
  clearAllLocalHistory,
  deleteAccountLocalHistory,
  deleteLocalHistoryEvent,
  deleteLocalHistoryEventsBulk,
  exportLocalHistoryBackup,
  getLocalHistoryReport,
  getYouTubeThumbnailCandidates,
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
  getStandaloneRecoveryStatus,
  STANDALONE_RECOVERY_STATUS_EVENT,
  triggerStandaloneRecovery,
  type StandaloneRecoveryStatus,
} from '../utils/historyRecoveryCoordinator';
import { useToast } from '../context/ToastContext';
import type { HistorySourceCapability, TakeoutImportStatusRecord, VideoItem } from '../types';

const PAGE_SIZE = 40;

interface LocalHistoryLibraryProps {
  onImportTakeoutFile?: (file: File) => void;
  takeoutPending?: boolean;
  activeAccountKey?: string;
  takeoutStatus?: TakeoutImportStatusRecord | null;
  onDeleteTubePlusItem?: (videoId: string) => void;
  onDeleteImportedItem?: (videoId: string) => void;
  onClearAllHistory?: () => Promise<void> | void;
  externalQuery?: string;
  externalTypeFilter?: 'all' | 'videos' | 'shorts';
  onExternalTypeFilterChange?: (next: 'all' | 'videos' | 'shorts') => void;
  hideInternalSearch?: boolean;
}

function toWatchVideoState(ev: LocalWatchEvent): VideoItem {
  return {
    id: ev.videoId,
    sourceType: ev.videoId.startsWith('own_') ? 'own' : 'youtube',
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
    playbackMethod: ev.videoId.startsWith('own_') ? 'html5' : 'youtube_iframe',
    sourceUrl: ev.videoUrl || undefined,
    isShort: Boolean(ev.isShort),
    downloadable: false,
    status: ev.availability === 'available' ? 'ready' : ev.availability,
    availabilityStatus: ev.availability === 'available' ? 'available' : ev.availability,
    watchProgressSeconds: ev.positionSeconds,
    watchDurationSeconds: ev.watchDurationSeconds,
    completionPercent: ev.completionPercent,
    completed: ev.completed,
  };
}

function formatSourceChip(source: string): string {
  switch (source) {
    case 'tubeplus':
    case 'tubeplus_account':
      return 'TubePlus';
    case 'google_data_portability':
      return 'Data Portability';
    case 'google_takeout':
      return 'Takeout';
    case 'chrome_extension':
      return 'Migrated extension';
    case 'backup':
      return 'Backup';
    case 'recovery_json':
      return 'Imported JSON';
    default:
      return source.replace(/_/g, ' ');
  }
}

function formatCapabilityBadge(status: HistorySourceCapability['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'available':
    case 'synced':
      return {
        label: status === 'synced' ? 'Synced' : 'Available',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'requires_approval':
      return {
        label: 'Approval required',
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    case 'manual_fallback':
      return {
        label: 'Optional fallback',
        className: 'bg-[#065fd4]/12 text-[#065fd4] dark:text-[#3ea6ff]',
      };
    case 'not_connected':
      return {
        label: 'Not connected',
        className: 'bg-black/[0.06] dark:bg-white/[0.1] text-[#606060] dark:text-[#aaaaaa]',
      };
    case 'unavailable':
    default:
      return {
        label: 'Unavailable',
        className: 'bg-red-500/12 text-red-700 dark:text-red-300',
      };
  }
}

function HistoryThumb({
  ev,
  onClick,
}: {
  ev: LocalWatchEvent;
  onClick: () => void;
}) {
  const candidates = useMemo(
    () => getYouTubeThumbnailCandidates(ev.sourceId, ev.thumbnailUrl),
    [ev.sourceId, ev.thumbnailUrl],
  );
  const [candIdx, setCandIdx] = useState(0);
  useEffect(() => {
    setCandIdx(0);
  }, [ev.eventId, ev.thumbnailUrl, ev.sourceId]);

  const activeSrc = candidates[candIdx] || '';
  const isMissing = ev.availability === 'deleted' || ev.availability === 'private' || !activeSrc;
  const durLabel = formatDurationBadge(ev.durationSeconds, ev.durationText);
  const progressPct =
    ev.availability === 'available' && ev.durationSeconds > 0 && (ev.positionSeconds || 0) > 0
      ? Math.min(100, Math.max(2, Math.round(((ev.positionSeconds || 0) / ev.durationSeconds) * 100)))
      : ev.completed
      ? 100
      : 0;

  return (
    <button
      type="button"
      onClick={onClick}
      className="relative w-[152px] sm:w-[216px] lg:w-[246px] aspect-video rounded-xl overflow-hidden bg-[#202020] shrink-0 text-left focus:outline-none focus:ring-2 focus:ring-[#3ea6ff]"
      aria-label={`Watch ${ev.title}`}
    >
      {!isMissing ? (
        <img
          src={activeSrc}
          alt={ev.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            if (candIdx + 1 < candidates.length) {
              setCandIdx((i) => i + 1);
            } else {
              setCandIdx(candidates.length);
            }
          }}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1 px-2 text-center bg-gradient-to-br from-[#272727] to-[#141414] text-[#aaaaaa]">
          <AlertCircle className="w-5 h-5" />
          <span className="text-[11px] font-medium">
            {ev.availability === 'deleted'
              ? 'Deleted video'
              : ev.availability === 'private'
              ? 'Private video'
              : 'Unavailable video'}
          </span>
        </div>
      )}
      {durLabel && ev.availability === 'available' && (
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-medium leading-none tracking-tight">
          {durLabel}
        </span>
      )}
      {progressPct > 0 && ev.availability === 'available' && (
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/30">
          <div
            className="h-full bg-[#ff0000]"
            style={{ width: `${progressPct}%` }}
            aria-label={`Watched ${progressPct}%`}
          />
        </div>
      )}
    </button>
  );
}

export function LocalHistoryLibrary({
  onImportTakeoutFile,
  takeoutPending = false,
  activeAccountKey,
  takeoutStatus,
  onDeleteTubePlusItem,
  onDeleteImportedItem,
  onClearAllHistory,
  externalQuery,
  externalTypeFilter,
  onExternalTypeFilterChange,
  hideInternalSearch = false,
}: LocalHistoryLibraryProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [internalQuery, setInternalQuery] = useState('');
  const [internalTypeFilter, setInternalTypeFilter] = useState<'all' | 'videos' | 'shorts'>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | VideoAvailability>('all');
  const [dateGroupFilter, setDateGroupFilter] = useState<'all' | 'today' | 'yesterday' | 'week' | 'older'>('all');
  const [uniqueOnly, setUniqueOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>(activeAccountKey || 'all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeAccountKey) {
      setAccountFilter(activeAccountKey);
    }
  }, [activeAccountKey]);

  const query = externalQuery !== undefined ? externalQuery : internalQuery;
  const typeFilter = externalTypeFilter !== undefined ? externalTypeFilter : internalTypeFilter;
  const setTypeFilter = (next: 'all' | 'videos' | 'shorts') => {
    if (onExternalTypeFilterChange) onExternalTypeFilterChange(next);
    else setInternalTypeFilter(next);
  };

  const [items, setItems] = useState<LocalWatchEvent[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [totalEvents, setTotalEvents] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [report, setReport] = useState<LocalHistoryReport | null>(null);

  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [dpBusy, setDpBusy] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmClearAccountOpen, setConfirmClearAccountOpen] = useState(false);

  const [menuEvent, setMenuEvent] = useState<LocalWatchEvent | null>(null);
  const [detailEvent, setDetailEvent] = useState<LocalWatchEvent | null>(null);
  const [recoveryStatus, setRecoveryStatus] = useState<StandaloneRecoveryStatus>(() =>
    getStandaloneRecoveryStatus(),
  );

  const loadFirstPage = useCallback(async () => {
    setLoading(true);
    try {
      const [res, rep] = await Promise.all([
        queryLocalHistory({
          q: query,
          availability: availabilityFilter,
          dateGroup: dateGroupFilter,
          uniqueOnly,
          source: sourceFilter,
          channel: channelFilter,
          type: typeFilter,
          accountKey: accountFilter,
          sort: sortOrder,
          offset: 0,
          limit: PAGE_SIZE,
        }),
        getLocalHistoryReport(accountFilter === 'all' ? undefined : accountFilter),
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
  }, [query, availabilityFilter, dateGroupFilter, uniqueOnly, sourceFilter, channelFilter, typeFilter, accountFilter, sortOrder]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

  useEffect(() => {
    const onUpdated = () => {
      void loadFirstPage();
    };
    const onRecoveryStatus = (ev: Event) => {
      const detail = (ev as CustomEvent<StandaloneRecoveryStatus>).detail;
      if (detail) setRecoveryStatus(detail);
      else setRecoveryStatus(getStandaloneRecoveryStatus());
    };
    window.addEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, onUpdated);
    window.addEventListener(STANDALONE_RECOVERY_STATUS_EVENT, onRecoveryStatus);
    return () => {
      window.removeEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, onUpdated);
      window.removeEventListener(STANDALONE_RECOVERY_STATUS_EVENT, onRecoveryStatus);
    };
  }, [loadFirstPage]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await queryLocalHistory({
        q: query,
        availability: availabilityFilter,
        dateGroup: dateGroupFilter,
        uniqueOnly,
        source: sourceFilter,
        channel: channelFilter,
        type: typeFilter,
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
  }, [loadingMore, hasMore, query, availabilityFilter, dateGroupFilter, uniqueOnly, sourceFilter, channelFilter, typeFilter, accountFilter, sortOrder, items.length]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void handleLoadMore();
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, handleLoadMore]);

  const handleOpenWatch = (ev: LocalWatchEvent) => {
    if (ev.sourceId.startsWith('missing_') || !ev.videoId) {
      setDetailEvent(ev);
      return;
    }
    navigate(`/watch/${encodeURIComponent(ev.videoId)}`, {
      state: { initialVideo: toWatchVideoState(ev) },
    });
  };

  const handleConnectDataPortability = async () => {
    setDpBusy(true);
    try {
      const res = await api.getDataPortabilityAuthUrl();
      if (res.authUrl) {
        window.location.assign(res.authUrl);
      } else {
        showToast('Google Data Portability is not enabled on this deployment.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start Data Portability authorization');
    } finally {
      setDpBusy(false);
    }
  };

  const handleDisconnectDataPortability = async () => {
    setDpBusy(true);
    try {
      await api.disconnectDataPortability();
      showToast('Google Data Portability disconnected and revoked');
      void triggerStandaloneRecovery('permission_change');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to disconnect Data Portability');
    } finally {
      setDpBusy(false);
    }
  };

  const ingestJsonObject = async (rawText: string, filename = 'backup.json') => {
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
        showToast(
          `Restored ${res.added.toLocaleString()} events (${res.duplicatesSkipped.toLocaleString()} duplicates skipped)`,
        );
        return;
      }

      const obj =
        !Array.isArray(parsed) && parsed && typeof parsed === 'object'
          ? (parsed as {
              runId?: string;
              source?: string;
              entries?: RawHistoryEventInput[];
              items?: RawHistoryEventInput[];
            })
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
        onProgress: (done, total) =>
          setImportProgress(`Saving locally: ${done.toLocaleString()} / ${total.toLocaleString()}...`),
      });
      showToast(
        `Saved ${res.added.toLocaleString()} local events (${res.duplicatesSkipped.toLocaleString()} identical events skipped)`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse backup JSON.';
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
    const ids = Array.from(selectedIds);
    const idSet = new Set(ids);
    const targets = items.filter((e) => idSet.has(e.eventId));
    const count = ids.length;
    await deleteLocalHistoryEventsBulk(ids);
    for (const ev of targets) {
      if (ev.source === 'tubeplus' && onDeleteTubePlusItem) {
        onDeleteTubePlusItem(ev.videoId);
      } else if (ev.source !== 'tubeplus' && onDeleteImportedItem) {
        onDeleteImportedItem(ev.eventId || ev.videoId);
      }
    }
    setSelectedIds(new Set());
    setSelectMode(false);
    showToast(`Removed ${count.toLocaleString()} selected event${count === 1 ? '' : 's'}`);
  };

  const handleConfirmClearAll = async () => {
    await clearAllLocalHistory();
    if (onClearAllHistory) {
      await onClearAllHistory();
    }
    setSelectedIds(new Set());
    setSelectMode(false);
    setConfirmClearOpen(false);
    showToast('Cleared watch history');
  };

  const handleConfirmClearAccount = async () => {
    const removed = await deleteAccountLocalHistory(recoveryStatus.accountKey);
    setSelectedIds(new Set());
    setSelectMode(false);
    setConfirmClearAccountOpen(false);
    showToast(`Cleared ${removed.toLocaleString()} local record${removed === 1 ? '' : 's'} for this account`);
  };

  const groupedItems = useMemo(() => {
    const groups: Array<{ label: string; items: LocalWatchEvent[] }> = [];
    const byLabel = new Map<string, LocalWatchEvent[]>();
    for (const ev of items) {
      const tsForGroup = sortOrder === 'newest' ? ev.lastWatchedAt || ev.watchedAt : ev.watchedAt;
      const label = getHistoryDateGroupLabel(tsForGroup, ev.dateLabel, ev.timestampPrecision);
      let arr = byLabel.get(label);
      if (!arr) {
        arr = [];
        byLabel.set(label, arr);
        groups.push({ label, items: arr });
      }
      arr.push(ev);
    }
    return groups;
  }, [items, sortOrder]);

  const sourceOptions = useMemo(() => {
    const keys = Object.keys(report?.sources || {});
    return ['all', ...keys.sort()];
  }, [report]);

  const channelOptions = useMemo(() => {
    return report?.channels || [];
  }, [report]);

  const accountOptions = useMemo(() => {
    const accts = new Set<string>(report?.accounts || []);
    for (const ev of items) {
      if (ev.accountKey) accts.add(ev.accountKey);
    }
    return accts.size > 1 ? ['all', ...Array.from(accts).sort()] : [];
  }, [items, report?.accounts]);

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const effectiveBadge = (() => {
    if (isOffline || recoveryStatus.state === 'offline') {
      return {
        label: 'Offline',
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    }
    switch (recoveryStatus.state) {
      case 'running':
        return {
          label: 'Recovering…',
          className: 'bg-[#065fd4]/15 text-[#065fd4] dark:text-[#3ea6ff]',
        };
      case 'completed':
        return {
          label: 'Up to date',
          className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        };
      case 'partial':
      case 'interrupted':
        return {
          label: 'Partial — resuming automatically',
          className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
        };
      case 'error':
        return {
          label: 'Check interrupted',
          className: 'bg-red-500/15 text-red-700 dark:text-red-300',
        };
      case 'unavailable':
        return {
          label: 'No API watch history',
          className: 'bg-black/[0.06] dark:bg-white/[0.1] text-[#606060] dark:text-[#aaaaaa]',
        };
      default:
        return {
          label: 'Standalone mode',
          className: 'bg-[#065fd4]/12 text-[#065fd4] dark:text-[#3ea6ff]',
        };
    }
  })();

  const accountSummary = recoveryStatus.userId
    ? recoveryStatus.channelTitle
      ? `${recoveryStatus.channelTitle}${recoveryStatus.youtubeHasReadScope ? ' (read scope granted)' : ''}`
      : recoveryStatus.email || 'Signed in with Google'
    : 'Guest mode (local-only)';

  const lastCheckpointLabel = recoveryStatus.lastCheckpoint || report?.lastCheckpoint || '—';
  const lastCheckpointTime = recoveryStatus.lastSuccessfulAt || report?.lastSyncAt || null;

  return (
    <div className="space-y-4">
      {/* Header & Local Library Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] sm:text-[18px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
              Watch History
            </h2>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${effectiveBadge.className}`}>
              {effectiveBadge.label}
            </span>
          </div>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
            Local-first IndexedDB (<code>tubeplus_watch_history_v2</code>) • {totalEvents.toLocaleString()} events
            {report && report.uniqueVideos > 0 ? ` • ${report.uniqueVideos.toLocaleString()} unique` : ''}
            {report && report.repeatedViews > 0 ? ` • ${report.repeatedViews.toLocaleString()} rewatched` : ''}
            {lastCheckpointTime
              ? ` • Checked ${new Date(lastCheckpointTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
              : ''}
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
            className="inline-flex items-center gap-1 px-3 h-8 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-xs font-medium"
          >
            <span>Fallback &amp; Backup</span>
            {toolsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Standalone Automatic Recovery Card */}
      <section
        aria-label="Standalone automatic history recovery"
        className="rounded-xl border border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#181818] p-3.5 space-y-3 text-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[13px] text-[#0f0f0f] dark:text-[#f1f1f1]">
              <ShieldCheck className="w-4 h-4 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />
              <span>Standalone Automatic Recovery</span>
            </div>
            <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
              {recoveryStatus.activeStage || recoveryStatus.coverageSummary}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={recoveryStatus.state === 'running'}
              onClick={() => void triggerStandaloneRecovery('manual')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-[11px] font-medium hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${recoveryStatus.state === 'running' ? 'animate-spin' : ''}`} />
              <span>{recoveryStatus.state === 'running' ? 'Checking…' : 'Check now'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSourcesExpanded((s) => !s)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-black/15 dark:border-white/15 text-[11px] font-medium"
            >
              <Database className="w-3 h-3" />
              <span>Sources ({recoveryStatus.sources.length || 0})</span>
              {sourcesExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Account</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1] block truncate" title={accountSummary}>
              {accountSummary}
            </strong>
          </div>
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Total events</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">
              {(report?.totalEvents ?? totalEvents).toLocaleString()}
            </strong>
          </div>
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Unique / Repeated</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">
              {(report?.uniqueVideos ?? 0).toLocaleString()} / {(report?.repeatedViews ?? 0).toLocaleString()}
            </strong>
          </div>
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Exact timestamps</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">
              {(report?.exactTimestamps ?? 0).toLocaleString()}
            </strong>
          </div>
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Duplicates skipped</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">
              {Math.max(recoveryStatus.duplicatesSkipped || 0, report?.duplicatesSkipped || 0).toLocaleString()}
            </strong>
          </div>
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Deleted / Private / Unavail.</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">
              {((report?.deletedCount ?? 0) + (report?.privateCount ?? 0) + (report?.unavailableCount ?? 0)).toLocaleString()}
            </strong>
          </div>
          <div className="rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2 col-span-2">
            <div className="text-[#606060] dark:text-[#aaaaaa]">Last checkpoint</div>
            <strong className="text-[#0f0f0f] dark:text-[#f1f1f1] block truncate">
              {lastCheckpointLabel}
              {lastCheckpointTime
                ? ` (${new Date(lastCheckpointTime).toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })})`
                : ''}
            </strong>
          </div>
        </div>

        {/* Optional Google Data Portability action (shown only when enabled on deployment) */}
        {recoveryStatus.dataPortabilityEnabled && (
          <div className="rounded-lg border border-[#065fd4]/25 bg-[#065fd4]/5 p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="space-y-0.5 min-w-0 flex-1">
              <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />
                <span>Google Data Portability API (EEA, UK &amp; Switzerland)</span>
              </div>
              <p className="text-[#606060] dark:text-[#aaaaaa]">
                {recoveryStatus.dataPortabilityConnected
                  ? `Connected${recoveryStatus.dataPortabilityState ? ` (${recoveryStatus.dataPortabilityState})` : ''}. TubePlus polls authorized exports automatically.`
                  : 'Optional separate Google OAuth grant to export official YouTube My Activity archives for eligible EEA, UK, and Switzerland accounts.'}
              </p>
            </div>
            {recoveryStatus.dataPortabilityConnected ? (
              <button
                type="button"
                disabled={dpBusy}
                onClick={() => void handleDisconnectDataPortability()}
                className="px-3 py-1.5 rounded-full bg-red-500/10 text-red-600 dark:text-red-400 font-medium disabled:opacity-50"
              >
                Disconnect Data Portability
              </button>
            ) : (
              <button
                type="button"
                disabled={dpBusy}
                onClick={() => void handleConnectDataPortability()}
                className="px-3 py-1.5 rounded-full bg-[#065fd4] text-white font-medium disabled:opacity-50"
              >
                Authorize Data Portability (EEA/UK/CH)
              </button>
            )}
          </div>
        )}

        <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
          {recoveryStatus.externalYouTubeNote}
        </p>

        {recoveryStatus.lastError && (
          <p role="alert" className="text-[11px] text-red-600 dark:text-red-300 leading-relaxed">
            {recoveryStatus.lastError}
          </p>
        )}

        {sourcesExpanded && (
          <div
            aria-label="Data source capabilities matrix"
            className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2"
          >
            {recoveryStatus.sources.length === 0 ? (
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                Source capabilities will appear once automatic check finishes.
              </div>
            ) : (
              recoveryStatus.sources.map((src) => {
                const badge = formatCapabilityBadge(src.status);
                return (
                  <div
                    key={src.id}
                    className="rounded-lg bg-white dark:bg-[#121212] border border-black/[0.06] dark:border-white/[0.08] p-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">{src.name}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">{src.reason}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[#606060] dark:text-[#aaaaaa]">
                      <span>Auth: {src.authSupported ? 'Yes' : 'No'}</span>
                      <span>History: {src.historicalAccessible ? 'Accessible' : 'Not exposed'}</span>
                      <span>Pagination: {src.paginationSupported ? 'Yes' : 'No'}</span>
                      <span>Timestamps: {src.timestampsAvailable ? 'Yes' : 'No'}</span>
                      {typeof src.itemCount === 'number' && <span>Items: {src.itemCount.toLocaleString()}</span>}
                      {src.regionRestriction && <span>Region: {src.regionRestriction}</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      {/* Collapsible Optional Fallback Import & Backup Panel */}
      {toolsExpanded && (
        <div className="rounded-xl border border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#181818] p-3 space-y-3 text-xs">
          <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
            Optional fallback only — not required for TubePlus playback tracking or automatic account sync. You can import an official Google Takeout export or restore/export a local JSON backup.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {onImportTakeoutFile && (
              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-medium cursor-pointer hover:opacity-90">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {takeoutPending
                    ? 'Importing Takeout…'
                    : takeoutStatus?.status === 'COMPLETED'
                    ? 'Import newer export'
                    : 'Import Takeout ZIP/JSON/HTML'}
                </span>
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
            <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] font-medium cursor-pointer hover:opacity-90">
              <Upload className="w-3.5 h-3.5" />
              <span>Import Backup JSON</span>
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
                  Local Storage Report (Calculated from IndexedDB)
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
                <div className="pt-1 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setConfirmClearAccountOpen(true)}
                    className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 hover:underline font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear active account history</span>
                  </button>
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

      {/* Offline Search, Channel/Type/Availability/Source/Account Filters & Sort */}
      {totalEvents > 0 && (
        <div className="space-y-2.5">
          {!hideInternalSearch && (
            <div className="flex items-center gap-2 px-3 h-10 rounded-full bg-[#f2f2f2] dark:bg-[#1a1a1a]">
              <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
              <input
                type="text"
                value={internalQuery}
                onChange={(e) => setInternalQuery(e.target.value)}
                placeholder="Search watch history by title, channel, ID, or date"
                aria-label="Search watch history"
                className="bg-transparent outline-none flex-1 min-w-0 text-[13px] text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#606060] dark:placeholder:text-[#aaaaaa]"
              />
            </div>
          )}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {([
              { id: 'all', label: 'All' },
              { id: 'videos', label: 'Videos' },
              { id: 'shorts', label: 'Shorts' },
            ] as const).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setTypeFilter(chip.id)}
                className={`px-3 h-8 rounded-[8px] text-[12px] font-medium whitespace-nowrap ${
                  typeFilter === chip.id
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                }`}
              >
                {chip.label}
              </button>
            ))}
            <span className="h-5 w-px bg-black/15 dark:bg-white/15 shrink-0" aria-hidden="true" />
            {([
              { id: 'all', label: 'All dates' },
              { id: 'today', label: 'Today only' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'week', label: 'This week' },
              { id: 'older', label: 'Older' },
            ] as const).map((dc) => (
              <button
                key={dc.id}
                type="button"
                onClick={() => setDateGroupFilter(dc.id)}
                className={`px-3 h-8 rounded-[8px] text-[12px] font-medium whitespace-nowrap ${
                  dateGroupFilter === dc.id
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                }`}
              >
                {dc.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setUniqueOnly((u) => !u)}
              aria-pressed={uniqueOnly}
              className={`px-3 h-8 rounded-[8px] text-[12px] font-medium whitespace-nowrap shrink-0 ${
                uniqueOnly
                  ? 'bg-[#065fd4] text-white dark:bg-[#3ea6ff] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
              }`}
            >
              Unique only
            </button>
            <span className="h-5 w-px bg-black/15 dark:bg-white/15 shrink-0" aria-hidden="true" />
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
            {channelOptions.length > 0 && (
              <select
                aria-label="Filter by channel"
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)}
                className="h-8 px-2.5 rounded-[8px] bg-[#f2f2f2] dark:bg-[#272727] text-[12px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] max-w-[180px] shrink-0"
              >
                <option value="all">All channels</option>
                {channelOptions.map((ch) => (
                  <option key={ch.name} value={ch.name}>
                    {ch.name} ({ch.count})
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-8 px-2.5 rounded-[8px] bg-[#f2f2f2] dark:bg-[#272727] text-[12px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0"
            >
              {sourceOptions.map((s) => (
                <option key={s} value={s}>
                  {s === 'all' ? 'All sources' : formatSourceChip(s)}
                </option>
              ))}
            </select>
            {accountOptions.length > 0 && (
              <select
                aria-label="Filter by account"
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
          <span>Loading watch history…</span>
        </div>
      ) : totalEvents === 0 ? (
        <div className="rounded-xl border border-dashed border-black/15 dark:border-white/15 p-5 text-center space-y-2 text-xs text-[#606060] dark:text-[#aaaaaa]">
          <p className="text-sm font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
            No watch history recorded yet
          </p>
          <p className="max-w-md mx-auto leading-relaxed">
            Videos and Shorts you watch inside TubePlus are saved here automatically with progress and repeated views.
            {takeoutStatus?.status === 'COMPLETED'
              ? ' Your initial Takeout import is already completed.'
              : ' Import your YouTube Takeout export once to bring over your previous watch history permanently.'}
          </p>
          {takeoutStatus?.status !== 'COMPLETED' && (
            <button
              type="button"
              onClick={() => setToolsExpanded(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-medium"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import YouTube History</span>
            </button>
          )}
        </div>
      ) : groupedItems.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#606060] dark:text-[#aaaaaa]">
          No watch history entries match your search or filters.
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
                    sortOrder === 'newest' ? ev.lastWatchedAt || ev.watchedAt : ev.watchedAt,
                    ev.dateLabel,
                    ev.timestampPrecision,
                  );
                  const resumePos =
                    !ev.completed &&
                    ev.availability === 'available' &&
                    typeof ev.positionSeconds === 'number' &&
                    ev.positionSeconds >= 5 &&
                    (ev.durationSeconds === 0 || ev.positionSeconds < ev.durationSeconds - 5)
                      ? ev.positionSeconds
                      : 0;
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
                          <span className="truncate">
                            {ev.channelName || (ev.availability !== 'available' ? 'Unknown channel' : 'YouTube')}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-[12px] text-[#606060] dark:text-[#aaaaaa]">
                          <span>{timeLabel}</span>
                          {ev.isShort && (
                            <span className="px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.09] text-[10px] font-medium">
                              Short
                            </span>
                          )}
                          {ev.duplicateStatus === 'repeated_watch' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#065fd4]/12 text-[#065fd4] dark:text-[#3ea6ff] text-[10px] font-semibold">
                              Rewatched
                            </span>
                          )}
                          {ev.completed && ev.availability === 'available' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium">
                              Completed
                            </span>
                          )}
                          {resumePos > 0 && (
                            <button
                              type="button"
                              onClick={() => handleOpenWatch(ev)}
                              className="px-1.5 py-0.5 rounded bg-[#ff0033]/12 text-[#ff0033] text-[10px] font-semibold hover:underline"
                            >
                              Resume {formatDurationBadge(resumePos)}
                            </button>
                          )}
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
            <div ref={sentinelRef} className="pt-2 flex justify-center">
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
                const ev = menuEvent;
                setMenuEvent(null);
                void deleteLocalHistoryEvent(ev.eventId).then(() => {
                  if (ev.source === 'tubeplus' && onDeleteTubePlusItem) {
                    onDeleteTubePlusItem(ev.videoId);
                  } else if (ev.source !== 'tubeplus' && onDeleteImportedItem) {
                    onDeleteImportedItem(ev.eventId || ev.videoId);
                  }
                  showToast('Removed from history');
                });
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
            {detailEvent.lastWatchedAt && (
              <div><span className="text-[#606060] dark:text-[#aaaaaa]">Last watched at:</span> {detailEvent.lastWatchedAt}</div>
            )}
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Source:</span> {formatSourceChip(detailEvent.source)} (<code>{detailEvent.source}</code>)</div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Watch source:</span> <code>{detailEvent.watchSource || 'unknown'}</code></div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Recovery source:</span> <code>{detailEvent.recoverySource || 'unknown'}</code></div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Metadata status:</span> <span className="capitalize">{detailEvent.metadataStatus || 'partial'}</span></div>
            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Duplicate status:</span> <code>{detailEvent.duplicateStatus || 'unique'}</code></div>
            {typeof detailEvent.positionSeconds === 'number' && detailEvent.positionSeconds > 0 && (
              <div><span className="text-[#606060] dark:text-[#aaaaaa]">Playback position:</span> {formatDurationBadge(detailEvent.positionSeconds)}</div>
            )}
            {typeof detailEvent.watchDurationSeconds === 'number' && detailEvent.watchDurationSeconds > 0 && (
              <div><span className="text-[#606060] dark:text-[#aaaaaa]">Watch duration:</span> {formatDurationBadge(detailEvent.watchDurationSeconds)}</div>
            )}
            {typeof detailEvent.completionPercent === 'number' && detailEvent.completionPercent > 0 && (
              <div><span className="text-[#606060] dark:text-[#aaaaaa]">Completion:</span> {detailEvent.completionPercent}%{detailEvent.completed ? ' (completed)' : ''}</div>
            )}
            {detailEvent.watchSessionId && (
              <div className="break-all"><span className="text-[#606060] dark:text-[#aaaaaa]">Session ID:</span> <code>{detailEvent.watchSessionId}</code></div>
            )}
            {detailEvent.durationSeconds > 0 && (
              <div><span className="text-[#606060] dark:text-[#aaaaaa]">Duration:</span> {formatDurationBadge(detailEvent.durationSeconds, detailEvent.durationText)}</div>
            )}
            {detailEvent.videoUrl && (
              <div className="break-all"><span className="text-[#606060] dark:text-[#aaaaaa]">URL:</span> {detailEvent.videoUrl}</div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* Clear Active Account Confirmation Sheet */}
      <BottomSheet
        open={confirmClearAccountOpen}
        onClose={() => setConfirmClearAccountOpen(false)}
        title="Clear active account history?"
      >
        <div className="p-4 space-y-3 text-xs">
          <p className="text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
            This removes locally stored history and recovery checkpoints for <strong>{recoveryStatus.accountKey}</strong> from IndexedDB without affecting other accounts.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearAccountOpen(false)}
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmClearAccount()}
              className="px-4 py-2 rounded-full bg-amber-600 text-white font-semibold"
            >
              Clear account history
            </button>
          </div>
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
