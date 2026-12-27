import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  Edit3,
  ListVideo,
  Loader2,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { ShortsShelf } from '../components/ShortsShelf';
import { PlaylistCard } from '../components/PlaylistCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import { BottomSheet } from '../components/BottomSheet';
import { CastSheet } from '../components/CastSheet';
import { LocalHistoryLibrary } from '../components/LocalHistoryLibrary';
import {
  clearAllLocalHistory,
  clearTakeoutImportCheckpoint,
  getTakeoutImportCheckpoint,
  loadAllExistingEventIdSet,
  notifyHistoryDbUpdated,
  refreshHistoryPersonalizationCache,
  saveTakeoutImportCheckpoint,
  upsertWatchEventsBatch,
  type TakeoutImportCheckpoint,
} from '../utils/historyDb';
import { deriveAccountKey, triggerStandaloneRecovery } from '../utils/historyRecoveryCoordinator';
import type { ImportedWatchHistorySummary, TakeoutImportJob, TakeoutImportStatusRecord, VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { useDeviceSettings } from '../utils/settings';
import { formatBytes, formatDuration, formatViews } from '../utils/format';
import {
  clearTakeoutArchive,
  getIDBValue,
  HISTORY_CHANGED_EVENT,
  IDB_HYDRATED_EVENT,
  normalizeScope,
  queryTakeoutArchive,
  setIDBValue,
} from '../utils/indexedDb';
import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import { streamParseGoogleTakeoutFile, type StreamTakeoutProgress } from '../utils/takeoutParser';
import {
  cancelAuthorizedDownload,
  clearAllDownloads,
  clearFailedDownloads,
  deleteAuthorizedDownload,
  getDownloadQueueStats,
  getDownloadStorageUsage,
  pauseAuthorizedDownload,
  retryAuthorizedDownload,
  saveOfflineDownloadToDevice,
  useDownloads,
  useOfflineThumbnailUrl,
} from '../utils/downloads';

function OfflineDownloadThumb({ videoId, thumbnailUrl, alt }: { videoId: string; thumbnailUrl?: string; alt: string }) {
  const src = useOfflineThumbnailUrl(videoId, thumbnailUrl);
  if (!src) {
    return (
      <div className="w-full h-full flex items-center justify-center text-[#888]">
        <Play className="w-5 h-5" />
      </div>
    );
  }
  return <img src={src} alt={alt} className="w-full h-full object-cover" />;
}

interface LibraryPageProps {
  section: 'library' | 'history' | 'playlists' | 'playlist-detail' | 'your-videos' | 'watch-later' | 'liked' | 'downloads';
}

export function LibraryPage({ section: propSection }: LibraryPageProps) {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const section =
    propSection === 'library' && tabParam === 'playlists'
      ? 'playlists'
      : propSection === 'library' && tabParam === 'watchlater'
      ? 'watch-later'
      : propSection === 'library' && tabParam === 'downloads'
      ? 'downloads'
      : propSection;
  const { user, openAuthModal } = useAuth();
  const { theme } = useTheme();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [deviceSettings, updateDeviceSettings] = useDeviceSettings();
  const downloads = useDownloads(user?.id);

  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [newPlTitle, setNewPlTitle] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [debouncedHistoryFilter, setDebouncedHistoryFilter] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | 'videos' | 'shorts'>('all');
  const [takeoutError, setTakeoutError] = useState<string | null>(null);
  const [takeoutStatusLabel, setTakeoutStatusLabel] = useState<string | null>(null);
  const [takeoutProgress, setTakeoutProgress] = useState<StreamTakeoutProgress | null>(null);
  const [activeServerJob, setActiveServerJob] = useState<TakeoutImportJob | null>(null);
  const [completedJobReport, setCompletedJobReport] = useState<TakeoutImportJob | null>(null);
  const [takeoutCheckpoint, setTakeoutCheckpoint] = useState<TakeoutImportCheckpoint | null>(() =>
    getTakeoutImportCheckpoint(),
  );
  const takeoutAbortRef = useRef<AbortController | null>(null);
  const jobPollTimerRef = useRef<number | null>(null);
  const [downloadFilter, setDownloadFilter] = useState<'all' | 'completed' | 'active' | 'failed'>('all');
  const [confirmClearDownloads, setConfirmClearDownloads] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [historyControlsOpen, setHistoryControlsOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(24);
  const [dlStorageStats, setDlStorageStats] = useState<{
    usedBytes: number;
    availableBytes: number | null;
    fileCount: number;
  }>({ usedBytes: 0, availableBytes: null, fileCount: 0 });
  const librarySentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (section === 'downloads' || section === 'library') {
      void getDownloadStorageUsage(user?.id).then(setDlStorageStats).catch(() => {});
    }
  }, [section, user?.id, downloads.length]);

  useEffect(() => {
    setVisibleLimit(24);
  }, [section, historyFilter, historyTypeFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedHistoryFilter(historyFilter.trim()), 200);
    return () => window.clearTimeout(t);
  }, [historyFilter]);

  // Playlist edit state
  const [editingPl, setEditingPl] = useState(false);
  const [plTitle, setPlTitle] = useState('');
  const [plDesc, setPlDesc] = useState('');
  const [plPublic, setPlPublic] = useState(false);

  // Creator Studio video edit state
  const [editingVideo, setEditingVideo] = useState<VideoItem | null>(null);
  const [vTitle, setVTitle] = useState('');
  const [vDesc, setVDesc] = useState('');
  const [vCat, setVCat] = useState('Technology');
  const [vTags, setVTags] = useState('');
  const [vPublic, setVPublic] = useState(true);
  const [vStatus, setVStatus] = useState<'ready' | 'draft'>('ready');

  const historyQ = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: section === 'library' || section === 'history',
  });

  const takeoutScope = normalizeScope(user?.id);
  const localTakeout = ENABLE_YOUTUBE_HISTORY_IMPORT
    ? getIDBValue<ImportedWatchHistorySummary>(`takeout_history::${takeoutScope}`)
    : undefined;

  const importedHistoryQ = useQuery({
    queryKey: ['imported-history', user?.id, debouncedHistoryFilter, historyTypeFilter],
    queryFn: async (): Promise<ImportedWatchHistorySummary> => {
      if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
        return { source: 'google_takeout', count: 0, items: [] } satisfies ImportedWatchHistorySummary;
      }
      const cached = getIDBValue<ImportedWatchHistorySummary>(`takeout_history::${takeoutScope}`);
      const buildArchiveFallback = async () => {
        const arch = await queryTakeoutArchive(takeoutScope, {
          q: debouncedHistoryFilter,
          type: historyTypeFilter,
          offset: 0,
          limit: 100,
        });
        if (arch) {
          return {
            source: 'google_takeout',
            importedAt: arch.importedAt || cached?.importedAt,
            count: arch.totalCount,
            totalParsed: arch.totalParsed,
            totalMatched: arch.totalMatched,
            offset: 0,
            nextOffset: arch.items.length,
            hasMore: arch.hasMore,
            items: arch.items,
            topChannels: cached?.topChannels,
          } satisfies ImportedWatchHistorySummary;
        }
        return null;
      };

      if (!user) {
        const archRes = await buildArchiveFallback();
        if (archRes) return archRes;
        return cached || { source: 'google_takeout', count: 0, items: [] };
      }
      try {
        const res = await api.getImportedHistory({
          limit: 100,
          offset: 0,
          q: debouncedHistoryFilter,
          type: historyTypeFilter,
        });
        if (res.count > 0) {
          if (!debouncedHistoryFilter && historyTypeFilter === 'all') {
            setIDBValue(`takeout_history::${takeoutScope}`, {
              ...res,
              items: (res.items || []).slice(0, 200),
            });
          }
          return res;
        }
        const archRes = await buildArchiveFallback();
        if (archRes) return archRes;
        if (cached && cached.count > 0) {
          return cached;
        }
        return res;
      } catch {
        const archRes = await buildArchiveFallback();
        if (archRes) return archRes;
        return cached || { source: 'google_takeout', count: 0, items: [] };
      }
    },
    initialData:
      ENABLE_YOUTUBE_HISTORY_IMPORT && !debouncedHistoryFilter && historyTypeFilter === 'all'
        ? localTakeout
        : undefined,
    enabled: ENABLE_YOUTUBE_HISTORY_IMPORT && section === 'history',
  });

  // Mirror backend TubePlus history & previously stored imports into local IndexedDB so
  // LocalHistoryLibrary is the single unified, deduplicated timeline on /history.
  useEffect(() => {
    if (section !== 'history') return;
    const items = historyQ.data?.items || [];
    if (items.length === 0) return;
    const acctKey = deriveAccountKey(user);
    void upsertWatchEventsBatch(
      items.map((v) => ({
        eventKey: `tp_acct::${user?.id || 'guest'}::${v.id}`,
        videoId: v.id,
        sourceId: v.id.replace(/^(yt_|own_)/, '') || v.sourceId,
        title: v.title,
        channelName: v.channelName,
        channelId: v.channelId,
        channelAvatar: v.channelAvatar,
        thumbnailUrl: v.thumbnailUrl,
        videoUrl:
          v.sourceUrl ||
          (v.sourceType === 'youtube' ? `https://www.youtube.com/watch?v=${v.sourceId || v.id.replace(/^yt_/, '')}` : ''),
        durationSeconds: v.durationSeconds,
        positionSeconds: v.watchProgressSeconds,
        watchDurationSeconds: v.watchDurationSeconds,
        completionPercent: v.completionPercent,
        completed: v.completed,
        watchedAt: v.watchedAt || null,
        lastWatchedAt: v.watchedAt || null,
        timestampPrecision: v.watchedAt ? 'exact' : 'unknown',
        availability: 'available',
        source: 'tubeplus',
        watchSource: v.isShort ? 'tubeplus_shorts' : 'tubeplus_player',
        recoverySource: 'tubeplus_account_api',
        accountKey: acctKey,
        isShort: v.isShort,
      })),
      { source: 'tubeplus', accountKey: acctKey },
    ).then(() => refreshHistoryPersonalizationCache(acctKey));
  }, [section, historyQ.data?.items, user]);

  const takeoutStatusQ = useQuery({
    queryKey: ['takeout-status', user?.id],
    queryFn: api.getTakeoutStatus,
    enabled: ENABLE_YOUTUBE_HISTORY_IMPORT && section === 'history' && Boolean(user),
  });

  const effectiveTakeoutStatus: TakeoutImportStatusRecord | null =
    takeoutStatusQ.data || importedHistoryQ.data?.importStatus || null;
  const initialTakeoutCompleted = effectiveTakeoutStatus?.status === 'COMPLETED';

  // Resume polling automatically if backend reports an in-progress Takeout import job
  useEffect(() => {
    const job = effectiveTakeoutStatus?.latestJob;
    if (
      section === 'history' &&
      user &&
      job &&
      (job.status === 'UPLOAD_PENDING' || job.status === 'PROCESSING')
    ) {
      setActiveServerJob(job);
    }
  }, [section, user, effectiveTakeoutStatus?.latestJob?.jobId, effectiveTakeoutStatus?.latestJob?.status]);

  useEffect(() => {
    if (!activeServerJob || !user) return;
    if (activeServerJob.status !== 'UPLOAD_PENDING' && activeServerJob.status !== 'PROCESSING') {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const updated = await api.getTakeoutJob(activeServerJob.jobId);
        setActiveServerJob(updated);
        if (
          updated.status === 'COMPLETED' ||
          updated.status === 'PARTIALLY_COMPLETED' ||
          updated.status === 'FAILED'
        ) {
          window.clearInterval(timer);
          if (updated.status === 'FAILED') {
            setTakeoutError(updated.lastError || 'Takeout import failed.');
          } else {
            setCompletedJobReport(updated);
            setActiveServerJob(null);
            showToast(
              updated.status === 'COMPLETED'
                ? `Imported ${updated.successfullyImported.toLocaleString()} history records (${updated.existingRecordsSkipped.toLocaleString()} existing skipped)`
                : `Partially imported ${updated.successfullyImported.toLocaleString()} records — resume available`,
            );
          }
          void qc.invalidateQueries({ queryKey: ['takeout-status', user.id] });
          void qc.invalidateQueries({ queryKey: ['imported-history'] });
          void triggerStandaloneRecovery('reconnect', { user });
        }
      } catch {
        // Keep polling gracefully across brief network glitches
      }
    }, 1500);
    jobPollTimerRef.current = timer;
    return () => {
      window.clearInterval(timer);
      jobPollTimerRef.current = null;
    };
  }, [activeServerJob?.jobId, activeServerJob?.status, user, qc, showToast]);

  useEffect(() => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT || section !== 'history') return;
    const items = importedHistoryQ.data?.items || [];
    if (items.length === 0) return;
    const acctKey = deriveAccountKey(user);
    void upsertWatchEventsBatch(
      items.map((item) => ({
        eventKey: item.eventKey || item.id || `acct_imp::${item.videoId}::${item.watchedAt || item.dateLabel || ''}`,
        videoId: item.videoId,
        sourceId: item.sourceId,
        title: item.title,
        originalTitle: item.originalTitle,
        videoUrl: item.videoUrl,
        thumbnailUrl: item.thumbnailUrl,
        channelName: item.channelName,
        channelId: item.channelId,
        channelUrl: item.channelUrl,
        channelAvatar: item.channelAvatar,
        playlistId: item.playlistId,
        playlistTitle: item.playlistTitle,
        durationSeconds: item.durationSeconds,
        isShort: item.isShort,
        watchedAt: item.watchedAt && !item.watchedAt.startsWith('0001-') ? item.watchedAt : null,
        dateLabel: item.dateLabel,
        timestampPrecision: item.timestampPrecision,
        availability: item.availability,
        source: item.source || 'google_takeout',
        recoverySource: 'tubeplus_account_imports',
        accountKey: acctKey,
      })),
      { source: items[0]?.source || 'google_takeout', accountKey: acctKey },
    ).then(() => refreshHistoryPersonalizationCache(acctKey));
  }, [section, importedHistoryQ.data?.items, user]);

  const refreshHistorySyncMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([
        triggerStandaloneRecovery('manual', { user }),
        historyQ.refetch(),
        ENABLE_YOUTUBE_HISTORY_IMPORT ? importedHistoryQ.refetch() : Promise.resolve(null),
      ]);
      return null;
    },
    onSuccess: () => {
      showToast('Watch history checked');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Unable to refresh watch history'),
  });

  const takeoutImportMutation = useMutation({
    mutationFn: async (input: File | { file: File; resumeOffset?: number; runId?: string }) => {
      if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
        throw new Error('YouTube watch-history import is temporarily disabled.');
      }
      const file = input instanceof File ? input : input.file;
      const resumeOffset = input instanceof File ? 0 : Math.max(0, input.resumeOffset || 0);
      if (!file || file.size === 0) {
        throw new Error('Selected Takeout file is empty.');
      }
      setTakeoutError(null);
      setCompletedJobReport(null);

      // Authenticated online users upload to the persistent backend pipeline for
      // staging, checkpointed batch insertion, YouTube/oEmbed metadata recovery, and permanent status.
      if (user && (input instanceof File) && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        try {
          setTakeoutStatusLabel(`Uploading ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)...`);
          const uploadRes = await api.uploadTakeoutFile(file);
          setActiveServerJob(uploadRes.job);
          setTakeoutStatusLabel(null);
          qc.setQueryData(['takeout-status', user.id], uploadRes.status);
          return null;
        } catch (err) {
          // Only fall back to local streaming parser when endpoint is unreachable; surface 4xx validation errors
          const msg = err instanceof Error ? err.message : 'Upload failed';
          const status = err && typeof err === 'object' && 'status' in err ? Number((err as { status?: number }).status) : 0;
          if (status >= 400 && status < 500) {
            throw new Error(msg);
          }
        }
      }

      takeoutAbortRef.current?.abort();
      const ctrl = new AbortController();
      takeoutAbortRef.current = ctrl;

      const acctKey = deriveAccountKey(user);
      const runId =
        input instanceof File
          ? `to_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
          : input.runId || `to_${Date.now().toString(36)}`;
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setTakeoutStatusLabel(
        `${resumeOffset > 0 ? 'Resuming' : 'Streaming'} ${file.name} (${sizeMb} MB)...`,
      );

      const sharedExistingIds = await loadAllExistingEventIdSet();
      let savedCount = 0;
      let syncedCount = 0;
      let serverBatchIdx = 0;
      let canSyncServer = Boolean(user);

      if (canSyncServer) {
        try {
          await api.startRecoverySession({ runId, source: 'google_takeout' });
        } catch {
          canSyncServer = false;
        }
      }

      const streamRes = await streamParseGoogleTakeoutFile(file, {
        startByteOffset: resumeOffset,
        preserveRepeated: true,
        batchSize: 1000,
        signal: ctrl.signal,
        onProgress: (p) => {
          setTakeoutProgress({ ...p, savedCount, syncedCount });
        },
        onBatch: async (entries, meta) => {
          const localRes = await upsertWatchEventsBatch(entries, {
            source: 'google_takeout',
            runId,
            filename: file.name,
            accountKey: acctKey,
            coverageStatus: 'partial',
            lastCheckpoint: `byte:${meta.bytesRead}`,
            sharedExistingIds,
            skipEventEmit: true,
          });
          savedCount += localRes.added;

          const cp: TakeoutImportCheckpoint = {
            filename: file.name,
            fileSize: file.size,
            bytesRead: meta.bytesRead,
            totalBytes: meta.totalBytes,
            parsedCount: meta.parsedCount,
            uniqueCount: sharedExistingIds.size,
            repeatedCount: Math.max(0, meta.parsedCount - localRes.added),
            skippedCount: meta.skippedCount,
            savedCount,
            syncedCount,
            status: 'in_progress',
            runId,
            format: meta.format,
            updatedAt: new Date().toISOString(),
          };
          saveTakeoutImportCheckpoint(cp);
          setTakeoutCheckpoint(cp);

          // Push to Go backend in idempotent 500-event recovery batches (never chokes Render 512MB RAM!)
          if (canSyncServer && entries.length > 0) {
            for (let i = 0; i < entries.length; i += 500) {
              const slice = entries.slice(i, i + 500);
              try {
                await api.importRecoveryBatch({
                  runId,
                  source: 'google_takeout',
                  batchIndex: serverBatchIdx++,
                  resumeCursor: `byte:${meta.bytesRead}`,
                  isFinal: false,
                  entries: slice.map((e) => ({
                    eventKey: e.eventKey || e.id,
                    videoId: e.videoId,
                    sourceId: e.sourceId,
                    title: e.title,
                    videoUrl: e.videoUrl,
                    channelName: e.channelName,
                    channelUrl: e.channelUrl,
                    channelId: e.channelId,
                    watchedAt: e.watchedAt,
                    dateLabel: e.dateLabel,
                    availability: e.availability,
                    timestampPrecision: e.timestampPrecision,
                  })),
                });
                syncedCount += slice.length;
              } catch {
                // Keep importing locally; outbox/recovery can continue even if backend is offline
                canSyncServer = false;
                break;
              }
            }
          }

          setTakeoutProgress({
            stage: 'saving',
            bytesRead: meta.bytesRead,
            totalBytes: meta.totalBytes,
            parsedCount: meta.parsedCount,
            uniqueCount: cp.uniqueCount,
            repeatedCount: cp.repeatedCount,
            skippedCount: meta.skippedCount,
            savedCount,
            syncedCount,
            sourceEntry: meta.sourceEntry,
            format: meta.format,
          });
        },
      });

      if (streamRes.aborted) {
        const pausedCp: TakeoutImportCheckpoint = {
          filename: file.name,
          fileSize: file.size,
          bytesRead: streamRes.bytesRead,
          totalBytes: streamRes.totalBytes,
          parsedCount: streamRes.totalParsed,
          uniqueCount: streamRes.uniqueCount,
          repeatedCount: streamRes.repeatedCount,
          skippedCount: streamRes.skippedCount,
          savedCount,
          syncedCount,
          status: 'paused',
          runId,
          format: streamRes.format,
          updatedAt: new Date().toISOString(),
        };
        saveTakeoutImportCheckpoint(pausedCp);
        setTakeoutCheckpoint(pausedCp);
        notifyHistoryDbUpdated();
        await refreshHistoryPersonalizationCache(acctKey);
        throw new Error('Takeout import paused — select the same file to resume from checkpoint.');
      }

      if (canSyncServer) {
        try {
          await api.importRecoveryBatch({
            runId,
            source: 'google_takeout',
            batchIndex: serverBatchIdx,
            resumeCursor: 'complete',
            isFinal: true,
            entries: [],
          });
        } catch {
          // non-fatal
        }
      }

      notifyHistoryDbUpdated();
      await refreshHistoryPersonalizationCache(acctKey);
      clearTakeoutImportCheckpoint();
      setTakeoutCheckpoint(null);

      const nowIso = new Date().toISOString();
      return {
        source: 'google_takeout',
        importedAt: nowIso,
        count: streamRes.uniqueCount,
        uniqueVideos: streamRes.uniqueCount,
        repeatedViews: streamRes.repeatedCount,
        totalParsed: streamRes.totalParsed,
        skippedCount: streamRes.skippedCount,
        sourceEntry: streamRes.sourceEntry,
        persistenceMode: user ? 'indexeddb+backend_batches' : 'indexeddb',
        totalMatched: streamRes.totalParsed,
        offset: 0,
        nextOffset: Math.min(streamRes.sampleItems.length, 100),
        hasMore: streamRes.totalParsed > 100,
        items: streamRes.sampleItems.slice(0, 100),
        topChannels: streamRes.topChannels,
      } satisfies ImportedWatchHistorySummary;
    },
    onSuccess: (summary) => {
      setTakeoutStatusLabel(null);
      setTakeoutProgress(null);
      setTakeoutError(null);
      takeoutAbortRef.current = null;
      if (!summary) {
        // Server-side background job started; progress banner & report render via activeServerJob polling
        return;
      }
      setIDBValue(`takeout_history::${takeoutScope}`, {
        ...summary,
        items: (summary.items || []).slice(0, 200),
      });
      try {
        sessionStorage.setItem('tubeplus_home_force_refresh', '1');
      } catch {
        // ignore
      }
      qc.setQueryData(['imported-history', user?.id, '', 'all'], summary);
      void qc.invalidateQueries({ queryKey: ['imported-history'] });
      void qc.invalidateQueries({ queryKey: ['history-youtube-status'] });
      void qc.invalidateQueries({ queryKey: ['youtube-account-details'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT));
      }
      const parsedLabel =
        summary.totalParsed && summary.totalParsed > summary.count
          ? `${summary.totalParsed.toLocaleString()} watches (${summary.count.toLocaleString()} unique videos)`
          : `${summary.count.toLocaleString()} YouTube history items`;
      showToast(`Imported ${parsedLabel} from Google Takeout`);
    },
    onError: (err) => {
      setTakeoutStatusLabel(null);
      setTakeoutProgress(null);
      takeoutAbortRef.current = null;
      const msg = err instanceof Error ? err.message : 'Unable to import Google Takeout watch history';
      setTakeoutError(msg);
      showToast(msg);
    },
  });

  const clearImportedHistoryMutation = useMutation({
    mutationFn: async () => {
      if (!ENABLE_YOUTUBE_HISTORY_IMPORT) return { ok: true };
      await clearTakeoutArchive(takeoutScope);
      if (user) {
        return api.clearImportedHistory();
      }
      return { ok: true };
    },
    onSuccess: () => {
      const emptySummary: ImportedWatchHistorySummary = { source: 'google_takeout', count: 0, items: [] };
      setIDBValue(`takeout_history::${takeoutScope}`, emptySummary);
      qc.setQueryData(['imported-history', user?.id, '', 'all'], emptySummary);
      void qc.invalidateQueries({ queryKey: ['imported-history'] });
      void qc.invalidateQueries({ queryKey: ['history-youtube-status'] });
      void qc.invalidateQueries({ queryKey: ['youtube-account-details'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(HISTORY_CHANGED_EVENT));
      }
      showToast('Cleared imported YouTube Takeout history');
    },
    onError: () => showToast('Could not clear imported history'),
  });

  useEffect(() => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) return;
    const syncTakeout = () => {
      const next = getIDBValue<ImportedWatchHistorySummary>(`takeout_history::${takeoutScope}`);
      if (next && next.count > 0) {
        qc.setQueryData(['imported-history', user?.id, '', 'all'], next);
      }
    };
    window.addEventListener(IDB_HYDRATED_EVENT, syncTakeout);
    return () => window.removeEventListener(IDB_HYDRATED_EVENT, syncTakeout);
  }, [takeoutScope, user?.id, qc]);

  const watchLaterQ = useQuery({
    queryKey: ['watch-later', user?.id],
    queryFn: api.getWatchLater,
    enabled: section === 'library' || section === 'watch-later',
  });

  const likedQ = useQuery({
    queryKey: ['liked', user?.id],
    queryFn: api.getLikedVideos,
    enabled: section === 'library' || section === 'liked',
  });

  const playlistsQ = useQuery({
    queryKey: ['user-playlists', user?.id],
    queryFn: api.getPlaylists,
    enabled: section === 'library' || section === 'playlists',
  });

  const ytDetailsQ = useQuery({
    queryKey: ['youtube-account-details', user?.id],
    queryFn: () => api.getYouTubeAccountDetails(),
    enabled: Boolean(user) && (section === 'playlists' || section === 'library'),
  });

  const creatorDashQ = useQuery({
    queryKey: ['creator-dashboard', user?.id],
    queryFn: api.getCreatorDashboard,
    enabled: Boolean(user) && (section === 'library' || section === 'your-videos'),
  });

  const playlistDetailQ = useInfiniteQuery({
    queryKey: ['playlist', id],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.getPlaylist(id, pageParam || undefined),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    enabled: section === 'playlist-detail' && Boolean(id),
  });

  const prefsQ = useQuery({
    queryKey: ['user-preferences', user?.id],
    queryFn: api.getPreferences,
    enabled: Boolean(user) && (section === 'history' || section === 'library'),
  });

  useEffect(() => {
    if (prefsQ.data && typeof prefsQ.data.historyPaused === 'boolean' && prefsQ.data.historyPaused !== deviceSettings.historyPaused) {
      updateDeviceSettings({ historyPaused: prefsQ.data.historyPaused });
    }
  }, [prefsQ.data?.historyPaused]);

  const toggleHistoryPausedMutation = useMutation({
    mutationFn: async (nextPaused: boolean) => {
      updateDeviceSettings({ historyPaused: nextPaused });
      if (!user) return { historyPaused: nextPaused };
      return api.savePreferences({
        userId: user.id,
        preferredCategories: prefsQ.data?.preferredCategories || [],
        preferredSources: prefsQ.data?.preferredSources || ['youtube', 'own'],
        aiPersonalizationEnabled: deviceSettings.aiPersonalizationEnabled,
        autoplayEnabled: deviceSettings.autoplayEnabled,
        ...(prefsQ.data || {}),
        theme,
        historyPaused: nextPaused,
      });
    },
    onSuccess: (res) => {
      if (user?.id) {
        qc.setQueryData(['user-preferences', user.id], res);
      }
      showToast(res.historyPaused ? 'Watch history paused' : 'Watch history resumed');
    },
    onError: () => showToast('Could not update watch history preference'),
  });

  const clearHistoryMutation = useMutation({
    mutationFn: async () => {
      await clearAllLocalHistory();
      await clearTakeoutArchive(takeoutScope);
      clearTakeoutImportCheckpoint();
      setTakeoutCheckpoint(null);
      setIDBValue(`takeout_history::${takeoutScope}`, { source: 'google_takeout', count: 0, items: [] });
      if (user) {
        await Promise.allSettled([api.clearHistory(), api.clearImportedHistory()]);
      }
      return { ok: true };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
      void qc.invalidateQueries({ queryKey: ['imported-history'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast('Watch history cleared');
    },
    onError: () => showToast('Could not clear watch history'),
  });

  const deleteHistoryItemMutation = useMutation({
    mutationFn: (vid: string) => api.deleteHistoryItem(vid),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
      showToast('Removed from history');
    },
    onError: () => showToast('Could not remove history item'),
  });

  const markWatchedMutation = useMutation({
    mutationFn: (v: VideoItem) =>
      api.recordHistory({ videoId: v.id, positionSeconds: v.durationSeconds || 1, completed: true, video: v }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
      showToast('Marked as watched');
    },
  });

  const toggleWatchLaterMutation = useMutation({
    mutationFn: (v: VideoItem) => api.toggleWatchLater(v.id, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['watch-later'] });
      showToast('Updated Watch later');
    },
  });

  const createPlaylistMutation = useMutation({
    mutationFn: (title: string) => api.createPlaylist({ title, isPublic: false }),
    onSuccess: () => {
      setNewPlTitle('');
      void qc.invalidateQueries({ queryKey: ['user-playlists'] });
      showToast('Playlist created');
    },
  });

  const updatePlaylistMutation = useMutation({
    mutationFn: () => api.updatePlaylist(id, { title: plTitle, description: plDesc, isPublic: plPublic }),
    onSuccess: () => {
      setEditingPl(false);
      void qc.invalidateQueries({ queryKey: ['playlist', id] });
      void qc.invalidateQueries({ queryKey: ['user-playlists'] });
      showToast('Playlist updated');
    },
  });

  const deletePlaylistMutation = useMutation({
    mutationFn: () => api.deletePlaylist(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['user-playlists'] });
      showToast('Playlist deleted');
      navigate('/playlists');
    },
  });

  const reorderPlaylistMutation = useMutation({
    mutationFn: (videoIds: string[]) => api.reorderPlaylist(id, videoIds),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['playlist', id] }),
  });

  const removeItemMutation = useMutation({
    mutationFn: ({ playlistId, videoId }: { playlistId: string; videoId: string }) =>
      api.removeFromPlaylist(playlistId, videoId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['playlist', id] });
      showToast('Removed from playlist');
    },
  });

  const updateVideoMutation = useMutation({
    mutationFn: () =>
      api.updateCreatorVideo(editingVideo!.id, {
        title: vTitle,
        description: vDesc,
        category: vCat,
        tags: vTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        isPublic: vPublic,
        status: vStatus,
      }),
    onSuccess: () => {
      setEditingVideo(null);
      void qc.invalidateQueries({ queryKey: ['creator-dashboard'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast('Video updated');
    },
    onError: () => showToast('Failed updating video'),
  });

  const deleteVideoMutation = useMutation({
    mutationFn: (vid: string) => api.deleteCreatorVideo(vid),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['creator-dashboard'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast('Video deleted');
    },
  });

  const allHistory = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    for (const v of historyQ.data?.items || []) {
      if (v.id && !seen.has(v.id)) {
        seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  }, [historyQ.data?.items]);
  const shortsHistory = useMemo(
    () => allHistory.filter((v) => v.isShort || (v.durationSeconds > 0 && v.durationSeconds <= 65)),
    [allHistory]
  );
  const videoHistory = useMemo(
    () => allHistory.filter((v) => !v.isShort && (v.durationSeconds === 0 || v.durationSeconds > 65)),
    [allHistory]
  );

  useEffect(() => {
    const node = librarySentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleLimit((prev) => prev + 24);
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [section, historyFilter, allHistory.length, watchLaterQ.data?.items?.length, likedQ.data?.items?.length, downloads.length]);

  if (!user && section === 'your-videos') {
    return (
      <div className="py-20 text-center px-4">
        <h1 className="text-xl font-bold mb-2">Enjoy your favorite videos</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in to access your watch history, Watch later, liked videos, Creator Studio uploads, and playlists.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-5 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
        >
          Sign in
        </button>
      </div>
    );
  }

  if (section === 'playlist-detail') {
    const pl = playlistDetailQ.data?.pages?.[0];
    if (playlistDetailQ.isLoading) return <div className="p-6 text-sm text-[#606060]">Loading playlist...</div>;
    if (!pl) return <div className="p-6 text-sm text-[#606060]">Playlist not found.</div>;

    const seenPl = new Set<string>();
    const items: VideoItem[] = [];
    for (const pg of playlistDetailQ.data?.pages || []) {
      for (const item of pg.items || []) {
        if (!seenPl.has(item.id)) {
          seenPl.add(item.id);
          items.push(item);
        }
      }
    }
    const isOwner = Boolean(user && user.id === pl.userId && !pl.id.startsWith('ytpl_'));
    const moveItem = (idx: number, delta: -1 | 1) => {
      const target = idx + delta;
      if (target < 0 || target >= items.length) return;
      const ids = items.map((x) => x.id);
      const [moved] = ids.splice(idx, 1);
      ids.splice(target, 0, moved);
      reorderPlaylistMutation.mutate(ids);
    };

    return (
      <div className="px-3 sm:px-6 py-4 pb-24 md:pb-12 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold">{pl.title}</h1>
            <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
              {pl.itemCount} videos • {pl.isPublic ? 'Public' : 'Private'} {pl.description ? `• ${pl.description}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {items.length > 0 && (
              <Link
                to={`/watch/${encodeURIComponent(items[0].id)}?list=${encodeURIComponent(pl.id)}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Play all</span>
              </Link>
            )}
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(window.location.href);
                showToast('Playlist link copied');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
            {isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPlTitle(pl.title);
                    setPlDesc(pl.description || '');
                    setPlPublic(pl.isPublic);
                    setEditingPl((p) => !p);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => deletePlaylistMutation.mutate()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-red-500/10 text-red-500 text-xs font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>
        </div>

        {editingPl && isOwner && (
          <div className="mb-6 p-4 rounded-xl border border-[#e5e5e5] dark:border-[#303030] space-y-3 text-sm">
            <input
              type="text"
              value={plTitle}
              onChange={(e) => setPlTitle(e.target.value)}
              placeholder="Playlist title"
              className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent"
            />
            <input
              type="text"
              value={plDesc}
              onChange={(e) => setPlDesc(e.target.value)}
              placeholder="Description"
              className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent"
            />
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={plPublic} onChange={(e) => setPlPublic(e.target.checked)} />
              <span>Public playlist</span>
            </label>
            <button
              type="button"
              onClick={() => updatePlaylistMutation.mutate()}
              className="px-4 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
            >
              Save Playlist
            </button>
          </div>
        )}

        {items.length === 0 ? (
          <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">This playlist has no videos yet.</div>
        ) : (
          <div className="flex flex-col gap-4">
            {items.map((v, idx) => (
              <div key={v.id} className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <VideoCard video={v} layout="row" onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
                </div>
                {isOwner && (
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, -1)}
                      className="p-1.5 rounded hover:bg-[#f2f2f2] dark:hover:bg-[#272727] disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === items.length - 1}
                      onClick={() => moveItem(idx, 1)}
                      className="p-1.5 rounded hover:bg-[#f2f2f2] dark:hover:bg-[#272727] disabled:opacity-30"
                      title="Move down"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItemMutation.mutate({ playlistId: pl.id, videoId: v.id })}
                      className="p-1.5 rounded hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-red-500"
                      title="Remove from playlist"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
            {playlistDetailQ.hasNextPage && (
              <div className="pt-4 flex justify-center">
                <button
                  type="button"
                  disabled={playlistDetailQ.isFetchingNextPage}
                  onClick={() => void playlistDetailQ.fetchNextPage()}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
                >
                  {playlistDetailQ.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{playlistDetailQ.isFetchingNextPage ? 'Loading more...' : 'Load More Videos'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const renderGrid = (items: VideoItem[] | undefined, emptyText: string) => {
    if (!items || items.length === 0) {
      return <div className="text-sm text-[#606060] dark:text-[#aaaaaa] py-3">{emptyText}</div>;
    }
    if (section === 'library') {
      return (
        <div className="flex gap-3 overflow-x-auto no-scrollbar snap-x pb-1">
          {items.map((v) => (
            <div key={v.id} className="w-[210px] sm:w-[248px] shrink-0 snap-start">
              <VideoCard video={v} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
            </div>
          ))}
        </div>
      );
    }
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
        {items.map((v) => (
          <VideoCard key={v.id} video={v} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
        ))}
      </div>
    );
  };

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlTitle.trim()) return;
    createPlaylistMutation.mutate(newPlTitle.trim());
  };

  const sectionMobileTitle =
    section === 'history'
      ? 'History'
      : section === 'downloads'
      ? 'Downloads'
      : section === 'playlists'
      ? 'Playlists'
      : section === 'watch-later'
      ? 'Watch later'
      : section === 'your-videos'
      ? 'Your videos'
      : 'Library';

  const continueWatching = allHistory.filter(
    (v) => (v.watchProgressSeconds || 0) > 0 && (v.durationSeconds === 0 || (v.watchProgressSeconds || 0) < v.durationSeconds - 5)
  );

  const creatorDash = creatorDashQ.data;

  return (
    <div className="px-3 sm:px-6 pt-0 sm:pt-3 pb-24 md:pb-12 max-w-[1284px] mx-auto space-y-6">
      {/* Mobile YouTube Subpage Top Navigation Bar (matches Recording 01:28 frame_00089s.png) */}
      <div className="md:hidden sticky top-0 pt-safe z-30 -mx-3 px-2 h-12 flex items-center justify-between gap-2 yt-frosted-header">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/profile'))}
            aria-label="Go back"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[19px] font-bold tracking-tight truncate">{sectionMobileTitle}</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <Link
            to="/search"
            aria-label="Search"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-5 h-5" />
          </Link>
          {section === 'history' && (
            <button
              type="button"
              onClick={() => setHistoryControlsOpen(true)}
              aria-label="History controls"
              className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {section === 'library' && (
        <>
          {user ? (
            <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 pb-4 border-b border-black/10 dark:border-white/10">
              <div className="flex items-center gap-4 min-w-0">
                <ChannelAvatar src={user.avatarUrl} name={user.displayName || user.username} size="xl" />
                <div className="min-w-0">
                  <h2 className="text-[22px] sm:text-[28px] font-bold truncate leading-tight">
                    {user.displayName || user.username}
                  </h2>
                  <div className="text-[13px] text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5 flex items-center gap-1.5">
                    <span>@{user.username}</span>
                    <span>•</span>
                    <Link to="/channel/me" className="hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]">
                      View channel
                    </Link>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                <Link
                  to="/channel/me"
                  className="shrink-0 h-9 px-3.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/20 text-[13px] font-medium inline-flex items-center"
                >
                  View channel
                </Link>
                <Link
                  to="/profile"
                  className="shrink-0 h-9 px-3.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/20 text-[13px] font-medium inline-flex items-center"
                >
                  Manage account
                </Link>
                <Link
                  to="/settings"
                  aria-label="Settings"
                  className="shrink-0 w-9 h-9 rounded-full bg-black/[0.06] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/20 inline-flex items-center justify-center"
                >
                  <Settings className="w-4 h-4" />
                </Link>
              </div>
            </section>
          ) : (
            <section className="rounded-2xl bg-[#f2f2f2] dark:bg-[#212121] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-bold">Enjoy your favorite videos</h2>
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  Sign in to access videos that you&apos;ve liked or saved
                </p>
              </div>
              <button
                type="button"
                onClick={openAuthModal}
                className="self-start sm:self-center shrink-0 h-9 px-5 rounded-full bg-[#065fd4] text-white text-[13px] font-medium"
              >
                Sign in
              </button>
            </section>
          )}
        </>
      )}

      {section === 'library' && continueWatching.length > 0 && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h1 className="text-lg font-bold">Continue watching</h1>
            <Link to="/history" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              See all
            </Link>
          </div>
          {renderGrid(continueWatching.slice(0, 4), '')}
        </section>
      )}

      {section === 'library' && shortsHistory.length > 0 && (
        <ShortsShelf videos={shortsHistory.slice(0, 12)} title="Recently watched Shorts" onDownload={setDownloadVideo} />
      )}

      {(section === 'library' || section === 'history') && (
        <section>
          {section === 'history' ? (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
              <div className="space-y-4 min-w-0 order-2 lg:order-1">
                {/* Mobile Search Watch History Bar (matches Recording 01:28 frame_00089s.png) */}
                <div className="lg:hidden -mx-3 px-3 py-2 bg-[#f2f2f2] dark:bg-[#1a1a1a] flex items-center gap-2.5">
                  <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                  <input
                    type="text"
                    value={historyFilter}
                    onChange={(e) => setHistoryFilter(e.target.value)}
                    placeholder="Search watch history"
                    aria-label="Search watch history mobile"
                    className="bg-transparent outline-none flex-1 min-w-0 text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#606060] dark:placeholder:text-[#aaaaaa]"
                  />
                </div>

                <div className="hidden lg:flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h1 className="text-[20px] sm:text-2xl font-bold">Watch history</h1>
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => void refreshHistorySyncMutation.mutate()}
                      disabled={refreshHistorySyncMutation.isPending}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium hover:opacity-90 disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshHistorySyncMutation.isPending ? 'animate-spin' : ''}`} />
                      <span>{refreshHistorySyncMutation.isPending ? 'Refreshing...' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>

                {ENABLE_YOUTUBE_HISTORY_IMPORT && user && !initialTakeoutCompleted && !activeServerJob && !takeoutImportMutation.isPending && (
                  <div
                    aria-label="One-time YouTube Takeout import"
                    className="rounded-xl border border-[#065fd4]/30 bg-[#065fd4]/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
                        Import your YouTube watch history once
                      </div>
                      <p className="text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
                        Upload <code className="font-mono">watch-history.json</code>, <code className="font-mono">watch-history.html</code>, or your Google Takeout <code className="font-mono">.zip</code>. TubePlus recovers real video titles &amp; thumbnails and saves them permanently to your account — you won&apos;t be asked again on future logins or devices.
                      </p>
                    </div>
                    <label className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-[#065fd4] text-white font-medium cursor-pointer shrink-0 hover:opacity-90">
                      <Download className="w-3.5 h-3.5" />
                      <span>Upload Takeout file</span>
                      <input
                        type="file"
                        accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP,application/json,text/html,application/zip,application/x-zip-compressed"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) takeoutImportMutation.mutate(file);
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && activeServerJob && (
                  <div
                    role="status"
                    aria-label="Takeout import progress"
                    className="rounded-xl border border-[#065fd4]/30 bg-[#065fd4]/10 p-3.5 text-xs text-[#065fd4] dark:text-[#3ea6ff] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 font-semibold">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span className="truncate">
                          Importing {activeServerJob.filename} ({activeServerJob.phase.replace(/_/g, ' ')})
                        </span>
                      </div>
                      {activeServerJob.status === 'PROCESSING' && (
                        <span className="text-[11px] font-medium shrink-0">
                          {activeServerJob.validVideoRecords > 0
                            ? `${Math.min(99, Math.round((activeServerJob.recordsProcessed / Math.max(1, activeServerJob.validVideoRecords)) * 100))}%`
                            : 'Starting…'}
                        </span>
                      )}
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
                      <div
                        className="h-full bg-[#065fd4] dark:bg-[#3ea6ff] transition-all"
                        style={{
                          width: `${
                            activeServerJob.status === 'COMPLETED'
                              ? 100
                              : activeServerJob.validVideoRecords > 0
                              ? Math.max(8, Math.min(99, Math.round((activeServerJob.recordsProcessed / Math.max(1, activeServerJob.validVideoRecords)) * 100)))
                              : 12
                          }%`,
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      <span>File uploaded</span>
                      <span>• Detected: {activeServerJob.totalRecordsDetected.toLocaleString()}</span>
                      <span>• Processed: {activeServerJob.recordsProcessed.toLocaleString()}</span>
                      <span>• Metadata recovered: {activeServerJob.metadataRecovered.toLocaleString()}</span>
                      <span>• Saved: {activeServerJob.successfullyImported.toLocaleString()}</span>
                      <span>• Skipped: {activeServerJob.existingRecordsSkipped.toLocaleString()}</span>
                      {activeServerJob.failedRecords > 0 && (
                        <span className="text-red-500 font-semibold">• Failed: {activeServerJob.failedRecords.toLocaleString()}</span>
                      )}
                    </div>
                    {activeServerJob.canResume && activeServerJob.status !== 'PROCESSING' && (
                      <button
                        type="button"
                        onClick={() => {
                          void api.resumeTakeoutJob(activeServerJob.jobId).then((j) => {
                            setActiveServerJob(j);
                            showToast('Resuming Takeout import from checkpoint');
                          }).catch((err) => {
                            setTakeoutError(err instanceof Error ? err.message : 'Unable to resume import');
                          });
                        }}
                        className="px-3 py-1 rounded-full bg-[#065fd4] text-white font-semibold"
                      >
                        Resume import
                      </button>
                    )}
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && completedJobReport && (
                  <div
                    role="status"
                    aria-label="Takeout import completion report"
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-800 dark:text-emerald-200">
                        Import {completedJobReport.status === 'COMPLETED' ? 'completed' : 'partially completed'} — {completedJobReport.filename}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCompletedJobReport(null)}
                        className="text-[11px] font-medium underline"
                      >
                        Dismiss
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <div>Total detected: <strong>{completedJobReport.totalRecordsDetected.toLocaleString()}</strong></div>
                      <div>Valid videos: <strong>{completedJobReport.validVideoRecords.toLocaleString()}</strong></div>
                      <div>Imported: <strong>{completedJobReport.successfullyImported.toLocaleString()}</strong></div>
                      <div>Existing skipped: <strong>{completedJobReport.existingRecordsSkipped.toLocaleString()}</strong></div>
                      <div>Metadata recovered: <strong>{completedJobReport.metadataRecovered.toLocaleString()}</strong></div>
                      <div>Still unavailable: <strong>{completedJobReport.metadataUnavailable.toLocaleString()}</strong></div>
                      <div>Failed: <strong>{completedJobReport.failedRecords.toLocaleString()}</strong></div>
                      <div>Duration: <strong>{(completedJobReport.durationMs / 1000).toFixed(1)}s</strong></div>
                    </div>
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && effectiveTakeoutStatus?.status === 'PARTIALLY_COMPLETED' && effectiveTakeoutStatus.latestJob?.canResume && !activeServerJob && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Your previous Takeout import was interrupted ({effectiveTakeoutStatus.successfullyImported.toLocaleString()} saved). Resume from the last checkpoint without duplicates.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const jid = effectiveTakeoutStatus.latestJob!.jobId;
                        void api.resumeTakeoutJob(jid).then((j) => {
                          setActiveServerJob(j);
                          showToast('Resuming Takeout import from checkpoint');
                        }).catch((err) => {
                          setTakeoutError(err instanceof Error ? err.message : 'Unable to resume import');
                        });
                      }}
                      className="px-3 py-1 rounded-full bg-amber-500 text-black font-semibold shrink-0"
                    >
                      Resume import
                    </button>
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && (takeoutStatusLabel || takeoutProgress) && (
                  <div
                    role="status"
                    className="rounded-xl border border-[#065fd4]/30 bg-[#065fd4]/10 p-3 text-xs text-[#065fd4] dark:text-[#3ea6ff] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span className="truncate font-medium">
                          {takeoutProgress
                            ? `Importing ${takeoutProgress.sourceEntry || 'Takeout'} • ${takeoutProgress.parsedCount.toLocaleString()} records`
                            : takeoutStatusLabel}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => takeoutAbortRef.current?.abort()}
                        className="px-2.5 py-1 rounded-full bg-black/10 dark:bg-white/15 font-semibold shrink-0"
                      >
                        Pause
                      </button>
                    </div>
                    {takeoutProgress && (
                      <>
                        <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
                          <div
                            className="h-full bg-[#065fd4] dark:bg-[#3ea6ff] transition-all"
                            style={{
                              width: `${
                                takeoutProgress.totalBytes > 0
                                  ? Math.min(100, Math.round((takeoutProgress.bytesRead / takeoutProgress.totalBytes) * 100))
                                  : 10
                              }%`,
                            }}
                          />
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] opacity-90">
                          <span>
                            {formatBytes(takeoutProgress.bytesRead)} / {formatBytes(takeoutProgress.totalBytes)}
                          </span>
                          <span>Unique: {takeoutProgress.uniqueCount.toLocaleString()}</span>
                          <span>Repeated: {takeoutProgress.repeatedCount.toLocaleString()}</span>
                          {takeoutProgress.skippedCount > 0 && (
                            <span>Skipped: {takeoutProgress.skippedCount.toLocaleString()}</span>
                          )}
                          <span>Saved: {takeoutProgress.savedCount.toLocaleString()}</span>
                          {user && <span>Synced: {takeoutProgress.syncedCount.toLocaleString()}</span>}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && takeoutCheckpoint && takeoutCheckpoint.status === 'paused' && !takeoutImportMutation.isPending && (
                  <div
                    role="status"
                    className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>
                      Paused import: <strong>{takeoutCheckpoint.filename}</strong> ({takeoutCheckpoint.parsedCount.toLocaleString()} parsed, {formatBytes(takeoutCheckpoint.bytesRead)} / {formatBytes(takeoutCheckpoint.totalBytes)}). Select the file to resume.
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <label className="px-3 py-1 rounded-full bg-amber-500 text-black font-semibold cursor-pointer">
                        <span>Resume file</span>
                        <input
                          type="file"
                          accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) {
                              const offset = f.name === takeoutCheckpoint.filename && f.size === takeoutCheckpoint.fileSize
                                ? takeoutCheckpoint.bytesRead
                                : 0;
                              takeoutImportMutation.mutate({ file: f, resumeOffset: offset, runId: takeoutCheckpoint.runId });
                            }
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          clearTakeoutImportCheckpoint();
                          setTakeoutCheckpoint(null);
                        }}
                        className="underline font-medium"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && takeoutError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-2"
                  >
                    <span>Takeout import failed: {takeoutError}</span>
                    <button
                      type="button"
                      onClick={() => setTakeoutError(null)}
                      className="shrink-0 font-semibold underline hover:opacity-80"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {historyQ.isError && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs flex items-center justify-between gap-2">
                    <span className="text-amber-700 dark:text-amber-300">
                      Couldn&apos;t refresh remote account history — showing local IndexedDB records.
                    </span>
                    <button
                      type="button"
                      onClick={() => void historyQ.refetch()}
                      className="px-3 py-1 rounded-full bg-amber-500 text-black font-medium shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}

                <LocalHistoryLibrary
                  onImportTakeoutFile={ENABLE_YOUTUBE_HISTORY_IMPORT ? (file) => takeoutImportMutation.mutate(file) : undefined}
                  takeoutPending={takeoutImportMutation.isPending || Boolean(activeServerJob)}
                  activeAccountKey={deriveAccountKey(user)}
                  takeoutStatus={effectiveTakeoutStatus}
                  onDeleteTubePlusItem={(vid) => {
                    if (user) deleteHistoryItemMutation.mutate(vid);
                  }}
                  onDeleteImportedItem={(vid) => {
                    if (user) void api.deleteImportedHistoryItem(vid).catch(() => {});
                  }}
                  onClearAllHistory={async () => {
                    await clearTakeoutArchive(takeoutScope);
                    clearTakeoutImportCheckpoint();
                    setTakeoutCheckpoint(null);
                    setIDBValue(`takeout_history::${takeoutScope}`, { source: 'google_takeout', count: 0, items: [] });
                    if (user) {
                      await Promise.allSettled([api.clearHistory(), api.clearImportedHistory()]);
                    }
                    void qc.invalidateQueries({ queryKey: ['history'] });
                    void qc.invalidateQueries({ queryKey: ['imported-history'] });
                    void qc.invalidateQueries({ queryKey: ['home'] });
                  }}
                  externalQuery={historyFilter}
                  externalTypeFilter={historyTypeFilter}
                  onExternalTypeFilterChange={setHistoryTypeFilter}
                  hideInternalSearch={true}
                />
              </div>

              <aside className="hidden lg:block order-1 lg:order-2 lg:sticky lg:top-20 space-y-3 bg-[#f9f9f9] dark:bg-[#181818] lg:bg-transparent lg:dark:bg-transparent p-3 lg:p-0 rounded-xl">
                {deviceSettings.historyPaused && (
                  <div className="px-3 py-2 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs text-[#606060] dark:text-[#aaaaaa]">
                    Watch history is currently paused. New videos won&apos;t be added until you turn it back on.
                  </div>
                )}
                <div className="flex items-center gap-2 border-b border-[#ccc] dark:border-[#3f3f3f] pb-2 text-sm">
                  <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                  <input
                    type="text"
                    value={historyFilter}
                    onChange={(e) => setHistoryFilter(e.target.value)}
                    placeholder="Search watch history"
                    aria-label="Search watch history"
                    className="bg-transparent outline-none flex-1 min-w-0 text-sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => clearHistoryMutation.mutate()}
                  className="w-full inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Clear all watch history</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleHistoryPausedMutation.mutate(!deviceSettings.historyPaused)}
                  className="w-full inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]"
                >
                  {deviceSettings.historyPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  <span>{deviceSettings.historyPaused ? 'Turn on watch history' : 'Pause watch history'}</span>
                </button>

                {ENABLE_YOUTUBE_HISTORY_IMPORT && (
                  <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-2">
                    <div className="text-xs font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {initialTakeoutCompleted ? 'Update Watch History' : 'Import YouTube History'}
                    </div>
                    <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
                      {initialTakeoutCompleted
                        ? 'Your initial Google Takeout import is saved permanently. Upload a newer export anytime to add only new viewing sessions.'
                        : (
                          <>
                            Upload <code className="font-mono">watch-history.json</code>, <code className="font-mono">watch-history.html</code>, or a Takeout <code className="font-mono">.zip</code> once to save your history permanently.
                          </>
                        )}
                    </p>
                    <label className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium cursor-pointer hover:opacity-90">
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {takeoutImportMutation.isPending || Boolean(activeServerJob)
                          ? 'Importing...'
                          : initialTakeoutCompleted
                          ? 'Import newer export'
                          : 'Import Takeout file'}
                      </span>
                      <input
                        type="file"
                        accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP,application/json,text/html,application/zip,application/x-zip-compressed"
                        disabled={takeoutImportMutation.isPending || Boolean(activeServerJob)}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) takeoutImportMutation.mutate(file);
                        }}
                        className="sr-only"
                      />
                    </label>
                    {importedHistoryQ.data && importedHistoryQ.data.count > 0 && (
                      <button
                        type="button"
                        onClick={() => clearImportedHistoryMutation.mutate()}
                        disabled={clearImportedHistoryMutation.isPending}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-black/[0.05] dark:bg-white/[0.1] text-xs font-medium text-[#606060] dark:text-[#aaaaaa] hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear saved import ({importedHistoryQ.data.count.toLocaleString()})</span>
                      </button>
                    )}
                  </div>
                )}
              </aside>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h1 className="text-[18px] sm:text-xl font-bold">History</h1>
                <Link
                  to="/history"
                  className="px-3.5 py-1.5 rounded-full border border-black/15 dark:border-white/20 text-xs font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
                >
                  View all
                </Link>
              </div>
              {renderGrid(
                (videoHistory.length > 0 ? videoHistory : allHistory).slice(0, 4),
                'Videos you watch appear here.'
              )}
            </>
          )}
        </section>
      )}

      {(section === 'library' || section === 'watch-later') && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-[18px] sm:text-xl font-bold">Watch later</h1>
            </div>
            {section === 'library' && (
              <Link
                to="/watch-later"
                className="px-3.5 py-1.5 rounded-full border border-black/15 dark:border-white/20 text-xs font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
              >
                View all
              </Link>
            )}
          </div>
          {section === 'watch-later' ? (
            !watchLaterQ.data?.items.length ? (
              <div className="text-sm text-[#606060] dark:text-[#aaaaaa] py-4">No videos saved to Watch later.</div>
            ) : (
              <div className="space-y-4">
                {watchLaterQ.data.items.slice(0, visibleLimit).map((v) => (
                  <div key={`wl-${v.id}`} className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <VideoCard video={v} layout="row" onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
                    </div>
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => markWatchedMutation.mutate(v)}
                        className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-emerald-500"
                        title="Mark as watched"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWatchLaterMutation.mutate(v)}
                        className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-red-500"
                        title="Remove from Watch later"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
                {watchLaterQ.data.items.length > visibleLimit && <div ref={librarySentinelRef} className="h-4" />}
              </div>
            )
          ) : (
            renderGrid(watchLaterQ.data?.items.slice(0, 4), 'No videos saved to Watch later.')
          )}
        </section>
      )}

      {(section === 'library' || section === 'liked') && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h1 className="text-[18px] sm:text-xl font-bold">Liked videos</h1>
            <Link
              to="/liked"
              className="px-3.5 py-1.5 rounded-full border border-black/15 dark:border-white/20 text-xs font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
            >
              View all
            </Link>
          </div>
          {renderGrid(
            section === 'library' ? likedQ.data?.items.slice(0, 4) : likedQ.data?.items,
            'Videos you like in TubePlus appear here.'
          )}
        </section>
      )}

      {(section === 'library' || section === 'your-videos') && (
        <section className="space-y-6">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[18px] sm:text-xl font-bold">Your videos</h1>
            {section === 'library' && (
              <Link
                to="/your-videos"
                className="px-3.5 py-1.5 rounded-full border border-black/15 dark:border-white/20 text-xs font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
              >
                View all
              </Link>
            )}
          </div>

          {creatorDash && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-4">
                <div className="text-lg font-bold">{creatorDash.totalVideos}</div>
                <div className="text-xs text-[#888]">Uploaded videos</div>
              </div>
              <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-4">
                <div className="text-lg font-bold">{creatorDash.totalViews.toLocaleString()}</div>
                <div className="text-xs text-[#888]">Total TubePlus views</div>
              </div>
              <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-4">
                <div className="text-lg font-bold">{creatorDash.totalLikes.toLocaleString()}</div>
                <div className="text-xs text-[#888]">Total likes</div>
              </div>
              <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-4">
                <div className="text-lg font-bold">{formatDuration(creatorDash.totalWatchTimeSeconds)}</div>
                <div className="text-xs text-[#888]">Recorded watch time</div>
              </div>
            </div>
          )}

          {editingVideo && (
            <div className="rounded-2xl border border-blue-500/40 bg-white dark:bg-[#1c1c1c] p-5 space-y-3 text-sm">
              <div className="font-bold">Edit Video Metadata: {editingVideo.title}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={vTitle}
                  onChange={(e) => setVTitle(e.target.value)}
                  placeholder="Title"
                  className="px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent"
                />
                <input
                  type="text"
                  value={vCat}
                  onChange={(e) => setVCat(e.target.value)}
                  placeholder="Category"
                  className="px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent"
                />
                <textarea
                  rows={2}
                  value={vDesc}
                  onChange={(e) => setVDesc(e.target.value)}
                  placeholder="Description"
                  className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent"
                />
                <input
                  type="text"
                  value={vTags}
                  onChange={(e) => setVTags(e.target.value)}
                  placeholder="Tags (comma separated)"
                  className="px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent"
                />
                <div className="flex items-center gap-4">
                  <select
                    value={vStatus}
                    onChange={(e) => setVStatus(e.target.value as 'ready' | 'draft')}
                    className="px-3 py-2 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs"
                  >
                    <option value="ready">Published (Ready)</option>
                    <option value="draft">Draft</option>
                  </select>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={vPublic} onChange={(e) => setVPublic(e.target.checked)} />
                    <span>Public visibility</span>
                  </label>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => updateVideoMutation.mutate()}
                  className="px-4 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => setEditingVideo(null)}
                  className="px-4 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {!creatorDash?.videos.length ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa] py-4">
              You have not uploaded any videos to TubePlus yet. Use Create in the top bar to upload!
            </div>
          ) : section === 'library' ? (
            renderGrid(creatorDash.videos.slice(0, 4), '')
          ) : (
            <div className="space-y-3">
              {creatorDash.videos.map((v) => (
                <div
                  key={v.id}
                  className="p-3 rounded-xl border border-[#e5e5e5] dark:border-[#303030] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Link to={`/watch/${encodeURIComponent(v.id)}`} className="font-medium text-sm truncate hover:underline">
                      {v.title}
                    </Link>
                    <span className="px-2 py-0.5 rounded text-[11px] bg-[#f2f2f2] dark:bg-[#272727]">
                      {v.status} • {v.isPublic ? 'Public' : 'Private'}
                    </span>
                    <span className="text-xs text-[#888]">{formatViews(v.viewsCount)}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDownloadVideo(v)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVideo(v);
                        setVTitle(v.title);
                        setVDesc(v.description || '');
                        setVCat(v.category || 'Technology');
                        setVTags((v.tags || []).join(', '));
                        setVPublic(v.isPublic ?? true);
                        setVStatus(v.status === 'draft' ? 'draft' : 'ready');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteVideoMutation.mutate(v.id)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-red-500/10 text-red-500 text-xs font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {(section === 'library' || section === 'downloads') && (
        <section className="space-y-4">
          <div className="hidden md:flex items-center justify-between gap-2">
            <div>
              <h1 className="text-xl font-bold flex items-center gap-2">
                <Download className="w-5 h-5 text-[#ff0000]" />
                <span>Offline Downloads</span>
              </h1>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                Authorized TubePlus videos saved for offline playback on this device.
              </p>
            </div>
            {section === 'library' && downloads.length > 0 && (
              <Link to="/downloads" className="text-xs text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium">
                View all
              </Link>
            )}
          </div>

          {section === 'downloads' && (() => {
            const qStats = getDownloadQueueStats(user?.id);
            return (
              <div className="space-y-3">
                <div className="rounded-xl bg-[#f5f5f5] dark:bg-[#1a1a1a] px-3.5 py-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
                      {formatBytes(dlStorageStats.usedBytes || downloads.reduce((acc, d) => acc + (d.totalBytes || d.bytesDownloaded || 0), 0))} used
                    </span>
                    <span className="text-[#606060] dark:text-[#aaaaaa]">
                      {qStats.completed} saved
                      {qStats.active > 0 ? ` • ${qStats.active} downloading` : ''}
                      {qStats.queued > 0 ? ` • ${qStats.queued} queued` : ''}
                      {qStats.failed > 0 ? ` • ${qStats.failed} failed` : ''}
                      {dlStorageStats.availableBytes !== null ? ` • ${formatBytes(dlStorageStats.availableBytes)} free` : ''}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#3ea6ff] transition-all"
                      style={{
                        width: `${
                          downloads.length === 0
                            ? 0
                            : dlStorageStats.availableBytes && dlStorageStats.availableBytes > 0
                            ? Math.max(4, Math.min(100, Math.round((dlStorageStats.usedBytes / (dlStorageStats.usedBytes + dlStorageStats.availableBytes)) * 100)))
                            : 18
                        }%`,
                      }}
                    />
                  </div>
                </div>
                {downloads.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                      {([
                        { id: 'all', label: `All (${qStats.total})` },
                        { id: 'completed', label: `Saved (${qStats.completed})` },
                        { id: 'active', label: `Queue (${qStats.active + qStats.queued + qStats.paused})` },
                        { id: 'failed', label: `Failed (${qStats.failed})` },
                      ] as const).map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setDownloadFilter(chip.id)}
                          className={`px-3 h-8 rounded-[8px] text-[12px] font-medium whitespace-nowrap ${
                            downloadFilter === chip.id
                              ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                              : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      {qStats.failed > 0 && (
                        <button
                          type="button"
                          onClick={() => void clearFailedDownloads(user?.id).then((n) => showToast(`Cleared ${n} failed download${n === 1 ? '' : 's'}`))}
                          className="px-3 py-1 rounded-full bg-red-500/10 text-red-500 font-medium"
                        >
                          Clear failed
                        </button>
                      )}
                      {confirmClearDownloads ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmClearDownloads(false);
                              void clearAllDownloads(user?.id).then((n) => showToast(`Deleted ${n} download${n === 1 ? '' : 's'}`));
                            }}
                            className="px-3 py-1 rounded-full bg-red-600 text-white font-semibold"
                          >
                            Confirm delete all
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearDownloads(false)}
                            className="px-2 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearDownloads(true)}
                          className="px-3 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#606060] dark:text-[#aaaaaa] hover:text-red-500 font-medium"
                        >
                          Delete all
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {downloads.length === 0 ? (
            <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] p-5 text-sm text-[#606060] dark:text-[#aaaaaa]">
              No offline downloads yet. Open any authorized TubePlus Creator upload and tap Download to save it for offline viewing.
            </div>
          ) : (() => {
            const baseList =
              section === 'downloads'
                ? downloads.filter((d) => {
                    if (downloadFilter === 'completed') return d.status === 'completed';
                    if (downloadFilter === 'active') return d.status === 'downloading' || d.status === 'queued' || d.status === 'paused';
                    if (downloadFilter === 'failed') return d.status === 'failed';
                    return true;
                  })
                : downloads.slice(0, 4);
            if (baseList.length === 0) {
              return (
                <div className="rounded-xl border border-dashed border-black/10 dark:border-white/10 p-5 text-xs text-[#606060] dark:text-[#aaaaaa] text-center">
                  No downloads match this filter.
                </div>
              );
            }
            return (
              <div className="space-y-3">
                {baseList.map((dl) => (
                  <div
                    key={dl.videoId}
                    className="py-1 sm:p-3 sm:rounded-xl sm:border sm:border-black/[0.08] sm:dark:border-white/[0.08] sm:bg-[#f7f7f7] sm:dark:bg-[#181818] flex flex-col gap-2.5"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <Link
                        to={`/watch/${encodeURIComponent(dl.videoId)}?offline=1`}
                        className="relative w-[152px] sm:w-40 aspect-video rounded-[8px] overflow-hidden bg-[#222] shrink-0"
                      >
                        <OfflineDownloadThumb videoId={dl.videoId} thumbnailUrl={dl.thumbnailUrl} alt={dl.title} />
                        {dl.durationSeconds > 0 && (
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-[1px] rounded-[4px] bg-black/80 text-white text-[11px] font-medium tabular-nums">
                            {formatDuration(dl.durationSeconds)}
                          </span>
                        )}
                      </Link>
                      <div className="min-w-0 flex-1">
                        <Link
                          to={`/watch/${encodeURIComponent(dl.videoId)}?offline=1`}
                          className="text-[14px] font-medium leading-[19px] line-clamp-2 hover:underline text-[#0f0f0f] dark:text-[#f1f1f1]"
                        >
                          {dl.title}
                        </Link>
                        <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa] mt-1 truncate">
                          {dl.channelName} • {dl.quality} •{' '}
                          {dl.totalBytes > 0 ? formatBytes(dl.totalBytes) : formatBytes(dl.bytesDownloaded)}
                        </div>
                        {dl.description && (
                          <p className="text-[11px] text-[#606060] dark:text-[#888888] line-clamp-1 mt-0.5">
                            {dl.description}
                          </p>
                        )}
                        <div className={`text-[11px] mt-0.5 ${dl.status === 'failed' ? 'text-red-500' : 'text-[#3ea6ff]'}`}>
                          {dl.status === 'completed'
                            ? dl.offlineCached === false
                              ? 'Synced — tap Save file to cache offline'
                              : 'Ready for offline playback'
                            : dl.status === 'downloading'
                            ? `Downloading (${dl.progress}%)${dl.speedBytesPerSec ? ` • ${formatBytes(dl.speedBytesPerSec)}/s` : ''}`
                            : dl.status === 'queued'
                            ? 'Queued — waiting for active download slot'
                            : dl.status === 'paused'
                            ? `Paused (${dl.progress}%${dl.bytesDownloaded > 0 ? ` • ${formatBytes(dl.bytesDownloaded)} saved` : ''})`
                            : dl.error || 'Failed'}
                        </div>
                        {(dl.status === 'downloading' || dl.status === 'paused' || dl.status === 'failed') && (
                          <div className="w-full max-w-xs h-1.5 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden mt-1.5">
                            <div
                              className={`h-full transition-all ${dl.status === 'failed' ? 'bg-red-500' : 'bg-[#ff0033]'}`}
                              style={{ width: `${Math.max(4, dl.progress || 0)}%` }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {dl.status === 'completed' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              void saveOfflineDownloadToDevice(dl.videoId, user?.id).then((ok) => {
                                if (!ok) showToast('File could not be saved again');
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Save file</span>
                          </button>
                          <Link
                            to={`/watch/${encodeURIComponent(dl.videoId)}?offline=1`}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#ff0000] text-white text-xs font-medium"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>Play Offline</span>
                          </Link>
                        </>
                      )}
                      {dl.status === 'downloading' && (
                        <button
                          type="button"
                          onClick={() => void pauseAuthorizedDownload(dl.videoId, user?.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </button>
                      )}
                      {(dl.status === 'paused' || dl.status === 'failed') && (
                        <button
                          type="button"
                          onClick={() =>
                            void retryAuthorizedDownload(dl.videoId, user?.id).catch((err) =>
                              showToast(err instanceof Error ? err.message : 'Unable to resume download'),
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>{dl.status === 'paused' ? 'Resume' : 'Retry'}</span>
                        </button>
                      )}
                      {(dl.status === 'downloading' || dl.status === 'queued' || dl.status === 'paused') && (
                        <button
                          type="button"
                          onClick={() =>
                            void cancelAuthorizedDownload(dl.videoId, user?.id).then(() => showToast('Download cancelled'))
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                        >
                          <span>Cancel</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteAuthorizedDownload(dl.videoId, user?.id);
                          showToast('Offline download deleted');
                        }}
                        className="p-2 rounded-full bg-red-500/10 text-red-500 hover:bg-red-500/20"
                        title="Delete offline video"
                        aria-label="Delete offline video"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </section>
      )}

      {(section === 'library' || section === 'playlists') && (
        <section className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-[18px] sm:text-xl font-bold">Playlists</h1>
              {section === 'library' && (
                <Link
                  to="/playlists"
                  className="px-3.5 py-1.5 rounded-full border border-black/15 dark:border-white/20 text-xs font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
                >
                  View all
                </Link>
              )}
            </div>
            <form onSubmit={handleCreatePlaylist} className="flex items-center gap-2 w-full sm:w-auto">
              <input
                type="text"
                value={newPlTitle}
                onChange={(e) => setNewPlTitle(e.target.value)}
                placeholder="New playlist title..."
                className="flex-1 sm:flex-initial min-w-0 px-3 min-h-[40px] py-1.5 rounded-full border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs outline-none"
              />
              <button
                type="submit"
                className="flex items-center gap-1 px-3.5 min-h-[40px] py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Create
              </button>
            </form>
          </div>
          {!playlistsQ.data?.items.length ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No TubePlus playlists created yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {playlistsQ.data.items.map((pl) => (
                <PlaylistCard key={pl.id} playlist={pl} />
              ))}
            </div>
          )}

          {section === 'playlists' && ytDetailsQ.data?.connected && ytDetailsQ.data.playlists.length > 0 && (
            <div className="pt-4 border-t border-[#e5e5e5] dark:border-[#303030]">
              <h2 className="text-base font-bold flex items-center gap-2 mb-3">
                <ListVideo className="w-4 h-4 text-[#065fd4] dark:text-[#3ea6ff]" />
                <span>Synced Channel Playlists</span>
                <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#606060] dark:text-[#aaaaaa]">
                  Synced from connected account
                </span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {ytDetailsQ.data.playlists.map((pl) => (
                  <PlaylistCard key={pl.id} playlist={pl} />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <BottomSheet
        open={historyControlsOpen}
        onClose={() => setHistoryControlsOpen(false)}
        title="History controls"
      >
        <div className="p-4 space-y-3 text-sm">
          <button
            type="button"
            onClick={() => {
              toggleHistoryPausedMutation.mutate(!deviceSettings.historyPaused);
              setHistoryControlsOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left"
          >
            {deviceSettings.historyPaused ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
            <span>{deviceSettings.historyPaused ? 'Turn on watch history' : 'Pause watch history'}</span>
          </button>
          {allHistory.length > 0 && (
            <button
              type="button"
              onClick={() => {
                clearHistoryMutation.mutate();
                setHistoryControlsOpen(false);
              }}
              className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left text-red-500"
            >
              <Trash2 className="w-5 h-5" />
              <span>Clear all watch history</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void refreshHistorySyncMutation.mutate();
              setHistoryControlsOpen(false);
            }}
            className="w-full flex items-center gap-3 px-3 py-3 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-left"
          >
            <RefreshCw className="w-5 h-5" />
            <span>Refresh watch history</span>
          </button>
          {ENABLE_YOUTUBE_HISTORY_IMPORT && (
            <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2">
              <div className="text-xs font-semibold">
                {initialTakeoutCompleted ? 'Update Watch History' : 'Import YouTube History'}
              </div>
              <label className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium cursor-pointer">
                <Download className="w-3.5 h-3.5" />
                <span>
                  {takeoutImportMutation.isPending || Boolean(activeServerJob)
                    ? 'Importing...'
                    : initialTakeoutCompleted
                    ? 'Import newer export'
                    : 'Import Takeout file'}
                </span>
                <input
                  type="file"
                  accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP,application/json,text/html,application/zip,application/x-zip-compressed"
                  disabled={takeoutImportMutation.isPending || Boolean(activeServerJob)}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                      takeoutImportMutation.mutate(file);
                      setHistoryControlsOpen(false);
                    }
                  }}
                  className="sr-only"
                />
              </label>
            </div>
          )}
        </div>
      </BottomSheet>
      <CastSheet open={castOpen} onClose={() => setCastOpen(false)} />
      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
      <DownloadModal
        video={downloadVideo}
        onClose={() => setDownloadVideo(null)}
        onSaveToPlaylist={() => {
          if (downloadVideo) setPlaylistVideo(downloadVideo);
        }}
      />
    </div>
  );
}
