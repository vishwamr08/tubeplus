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
import { upsertWatchEventsBatch } from '../utils/historyDb';
import type { ImportedWatchHistoryEntry, ImportedWatchHistorySummary, VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { useDeviceSettings } from '../utils/settings';
import { formatBytes, formatDuration, formatViews, resolveMediaUrl } from '../utils/format';
import {
  clearTakeoutArchive,
  deleteTakeoutArchiveItem,
  getIDBValue,
  HISTORY_CHANGED_EVENT,
  IDB_HYDRATED_EVENT,
  normalizeScope,
  queryTakeoutArchive,
  saveTakeoutArchive,
  setIDBValue,
} from '../utils/indexedDb';
import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import { parseGoogleTakeoutFile } from '../utils/takeoutParser';
import {
  deleteAuthorizedDownload,
  getDownloadStorageUsage,
  pauseAuthorizedDownload,
  saveOfflineDownloadToDevice,
  startAuthorizedDownload,
  useDownloads,
} from '../utils/downloads';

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
  const [historyViewMode, setHistoryViewMode] = useState<'separate' | 'merged'>('separate');
  const [extraImportedItems, setExtraImportedItems] = useState<ImportedWatchHistoryEntry[]>([]);
  const [loadingMoreImported, setLoadingMoreImported] = useState(false);
  const [takeoutError, setTakeoutError] = useState<string | null>(null);
  const [takeoutStatusLabel, setTakeoutStatusLabel] = useState<string | null>(null);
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
    setExtraImportedItems([]);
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

  // Gated by central ENABLE_YOUTUBE_HISTORY_IMPORT feature flag.
  const historyYouTubeSyncQ = useQuery({
    queryKey: ['history-youtube-status', user?.id],
    queryFn: api.getHistoryYouTubeStatus,
    enabled: ENABLE_YOUTUBE_HISTORY_IMPORT && Boolean(user) && section === 'history',
    staleTime: 60_000,
  });

  const recoveryReportQ = useQuery({
    queryKey: ['history-recovery-report', user?.id],
    queryFn: api.getHistoryRecoveryReport,
    enabled: ENABLE_YOUTUBE_HISTORY_IMPORT && Boolean(user) && section === 'history',
    staleTime: 30_000,
  });

  const recoveryJsonImportMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
        throw new Error('YouTube watch-history import is temporarily disabled.');
      }
      if (!file || file.size === 0) {
        throw new Error('Selected recovery JSON file is empty.');
      }
      setTakeoutError(null);
      setTakeoutStatusLabel(`Saving recovery JSON ${file.name} locally & syncing...`);
      const text = await file.text();
      const parsed = JSON.parse(text.replace(/^\uFEFF/, '')) as {
        runId?: string;
        source?: string;
        entries?: Array<Record<string, unknown>>;
        items?: Array<Record<string, unknown>>;
      };
      const entries = Array.isArray(parsed)
        ? (parsed as Array<Record<string, unknown>>)
        : Array.isArray(parsed.entries)
        ? parsed.entries
        : Array.isArray(parsed.items)
        ? parsed.items
        : [];
      if (!entries.length) {
        throw new Error('Recovery JSON contains no watch-history entries.');
      }
      const source = Array.isArray(parsed) ? 'recovery_json' : parsed.source || 'chrome_extension';
      const runId = Array.isArray(parsed) ? undefined : parsed.runId;
      // Always persist into local IndexedDB first (zero database dependency)
      const localRes = await upsertWatchEventsBatch(entries, {
        source,
        runId,
        filename: file.name,
      });
      if (!user) {
        return {
          runId: localRes.runId,
          source,
          status: 'completed',
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          batchesReceived: 1,
          lastBatchIndex: 0,
          totalReceived: entries.length,
          newEventsAdded: localRes.added,
          duplicatesSkipped: localRes.duplicatesSkipped,
          repeatedViewsKept: 0,
          unavailableCount: 0,
          deletedCount: 0,
          privateCount: 0,
          missingTimeCount: 0,
          totalStoredEvents: localRes.added,
          uniqueVideos: localRes.added,
          persistenceMode: 'indexeddb',
        };
      }
      return api.importRecoveryJSON({
        runId,
        source,
        entries,
      });
    },
    onSuccess: (report) => {
      setTakeoutStatusLabel(null);
      setTakeoutError(null);
      qc.setQueryData(['history-recovery-report', user?.id], {
        report,
        enabled: true,
        persistenceMode: report.persistenceMode,
      });
      void qc.invalidateQueries({ queryKey: ['imported-history'] });
      void qc.invalidateQueries({ queryKey: ['history-youtube-status'] });
      showToast(
        `Recovered ${report.newEventsAdded.toLocaleString()} new events (${report.repeatedViewsKept.toLocaleString()} repeated kept, ${report.duplicatesSkipped.toLocaleString()} duplicates skipped)`,
      );
    },
    onError: (err) => {
      setTakeoutStatusLabel(null);
      const msg = err instanceof Error ? err.message : 'Failed importing recovery JSON';
      setTakeoutError(msg);
      showToast(msg);
    },
  });

  const refreshHistorySyncMutation = useMutation({
    mutationFn: async () => {
      if (ENABLE_YOUTUBE_HISTORY_IMPORT) {
        const [ytStatus] = await Promise.all([
          user ? api.refreshHistorySync() : Promise.resolve(null),
          historyQ.refetch(),
          importedHistoryQ.refetch(),
        ]);
        return ytStatus;
      }
      await historyQ.refetch();
      return null;
    },
    onSuccess: (ytStatus) => {
      if (ytStatus) {
        qc.setQueryData(['history-youtube-status', user?.id], ytStatus);
      }
      showToast(ENABLE_YOUTUBE_HISTORY_IMPORT ? 'Watch history synced' : 'Watch history updated');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Unable to refresh watch history'),
  });

  const takeoutImportMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
        throw new Error('YouTube watch-history import is temporarily disabled.');
      }
      if (!file || file.size === 0) {
        throw new Error('Selected Takeout file is empty.');
      }
      const maxUploadBytes = 200 * 1024 * 1024;
      if (file.size > maxUploadBytes) {
        throw new Error('Takeout file must be under 200 MB. Export only YouTube watch history (watch-history.json or watch-history.html) and try again.');
      }
      setTakeoutError(null);
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setTakeoutStatusLabel(
        user
          ? `Uploading and parsing ${file.name} (${sizeMb} MB)...`
          : `Parsing ${file.name} (${sizeMb} MB) locally on this device...`,
      );
      if (user) {
        const res = await api.importTakeoutHistory({ file });
        // Cache compact summary & background archive in IndexedDB so even 147k-entry files survive Render spin-downs
        const lowerName = file.name.toLowerCase();
        const shouldCacheClientArchive =
          (!lowerName.endsWith('.html') && !lowerName.endsWith('.htm') && !lowerName.endsWith('.zip')) ||
          (lowerName.endsWith('.zip') ? file.size <= 40 * 1024 * 1024 : file.size <= 50 * 1024 * 1024);
        if (shouldCacheClientArchive) {
          void parseGoogleTakeoutFile(file)
            .then(async (full) => {
              await saveTakeoutArchive(
                takeoutScope,
                full.items,
                full.importedAt || new Date().toISOString(),
                full.totalParsed || full.count,
              );
              await upsertWatchEventsBatch(full.items, {
                source: 'google_takeout',
                filename: file.name,
              });
            })
            .catch(() => {});
        }
        return res;
      }
      const parsed = await parseGoogleTakeoutFile(file);
      await saveTakeoutArchive(
        takeoutScope,
        parsed.items,
        parsed.importedAt || new Date().toISOString(),
        parsed.totalParsed || parsed.count,
      );
      await upsertWatchEventsBatch(parsed.items, {
        source: 'google_takeout',
        filename: file.name,
      });
      return {
        ...parsed,
        items: parsed.items.slice(0, 100),
        nextOffset: Math.min(100, parsed.items.length),
        hasMore: parsed.items.length > 100,
      } satisfies ImportedWatchHistorySummary;
    },
    onSuccess: (summary) => {
      setTakeoutStatusLabel(null);
      setTakeoutError(null);
      setExtraImportedItems([]);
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
          ? `${summary.count.toLocaleString()} unique videos (${summary.totalParsed.toLocaleString()} total watches)`
          : `${summary.count.toLocaleString()} YouTube history items`;
      showToast(`Imported ${parsedLabel} from Google Takeout`);
    },
    onError: (err) => {
      setTakeoutStatusLabel(null);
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
      setExtraImportedItems([]);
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
    mutationFn: api.clearHistory,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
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

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    return allHistory.filter((v) => {
      if (historyTypeFilter === 'shorts' && !v.isShort && !(v.durationSeconds > 0 && v.durationSeconds <= 65)) {
        return false;
      }
      if (historyTypeFilter === 'videos' && (v.isShort || (v.durationSeconds > 0 && v.durationSeconds <= 65))) {
        return false;
      }
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.channelName.toLowerCase().includes(q)
      );
    });
  }, [allHistory, historyFilter, historyTypeFilter]);

  const groupedHistory = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);

    const todayItems: VideoItem[] = [];
    const yesterdayItems: VideoItem[] = [];
    const olderItems: VideoItem[] = [];

    for (const v of filteredHistory.slice(0, visibleLimit)) {
      const ts = v.watchedAt ? Date.parse(v.watchedAt) : NaN;
      if (!Number.isFinite(ts) || ts >= todayStart.getTime()) {
        todayItems.push(v);
      } else if (ts >= yesterdayStart.getTime()) {
        yesterdayItems.push(v);
      } else {
        olderItems.push(v);
      }
    }
    const groups: Array<{ label: string; items: VideoItem[] }> = [];
    if (todayItems.length > 0) groups.push({ label: 'Today', items: todayItems });
    if (yesterdayItems.length > 0) groups.push({ label: 'Yesterday', items: yesterdayItems });
    if (olderItems.length > 0) groups.push({ label: 'Older', items: olderItems });
    return groups;
  }, [filteredHistory, visibleLimit]);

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
    <div className="px-3 sm:px-6 pt-0 sm:pt-3 pb-20 md:pb-12 max-w-[1284px] mx-auto space-y-6">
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

                {ENABLE_YOUTUBE_HISTORY_IMPORT && takeoutStatusLabel && (
                  <div
                    role="status"
                    className="rounded-xl border border-[#065fd4]/30 bg-[#065fd4]/10 p-3 text-xs text-[#065fd4] dark:text-[#3ea6ff] flex items-center gap-2"
                  >
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{takeoutStatusLabel}</span>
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

                {ENABLE_YOUTUBE_HISTORY_IMPORT && user && historyYouTubeSyncQ.isError && (
                  <div className="hidden lg:flex rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs items-center justify-between gap-2">
                    <span className="text-amber-700 dark:text-amber-300">Unable to check YouTube API history sync status right now.</span>
                    <button
                      type="button"
                      onClick={() => void historyYouTubeSyncQ.refetch()}
                      className="px-3 py-1 rounded-full bg-amber-500 text-black font-medium shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {ENABLE_YOUTUBE_HISTORY_IMPORT && user && historyYouTubeSyncQ.data && (
                  <div className="hidden lg:block rounded-xl border border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#181818] p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                        {historyYouTubeSyncQ.data.connected
                          ? `YouTube Account (${historyYouTubeSyncQ.data.channelHandle || historyYouTubeSyncQ.data.channelTitle || 'Connected'})`
                          : 'Google Account Sync'}
                      </span>
                      <span className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                        Checked {new Date(historyYouTubeSyncQ.data.checkedAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
                      {historyYouTubeSyncQ.data.apiWatchHistoryReason}
                    </p>
                    {historyYouTubeSyncQ.data.connected && historyYouTubeSyncQ.data.apiWatchLaterReason && (
                      <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
                        {historyYouTubeSyncQ.data.apiWatchLaterReason}
                      </p>
                    )}
                    {historyYouTubeSyncQ.data.reconnectNeeded && (
                      <Link
                        to="/profile"
                        className="inline-block mt-1 px-3 py-1 rounded-full bg-[#065fd4] text-white text-[11px] font-medium"
                      >
                        Reconnect Google Account
                      </Link>
                    )}
                  </div>
                )}

                {/* History Filter Chips + View Mode */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                    {([
                      { id: 'all', label: 'All' },
                      { id: 'videos', label: 'Videos' },
                      { id: 'shorts', label: 'Shorts' },
                    ] as const).map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setHistoryTypeFilter(chip.id)}
                        className={`px-3.5 h-8 rounded-[8px] text-[13px] font-medium whitespace-nowrap transition-colors ${
                          historyTypeFilter === chip.id
                            ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                            : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                        }`}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                  {ENABLE_YOUTUBE_HISTORY_IMPORT && (importedHistoryQ.data?.count ?? 0) > 0 && allHistory.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setHistoryViewMode((m) => (m === 'separate' ? 'merged' : 'separate'))}
                      className="shrink-0 px-3 h-8 rounded-[8px] text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]"
                    >
                      {historyViewMode === 'merged' ? 'Merged view' : 'Merge all'}
                    </button>
                  )}
                </div>

                {shortsHistory.length > 0 && historyTypeFilter !== 'videos' && (
                  <ShortsShelf videos={shortsHistory.slice(0, 12)} title="Shorts" layout="strip" onDownload={setDownloadVideo} />
                )}

                {historyQ.isLoading ? (
                  <div className="py-6 flex items-center gap-2 text-sm text-[#606060] dark:text-[#aaaaaa]">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading watch history...</span>
                  </div>
                ) : historyQ.isError ? (
                  <div className="py-4 space-y-2">
                    <p className="text-sm text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load watch history.</p>
                    <button
                      type="button"
                      onClick={() => void historyQ.refetch()}
                      className="px-4 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                    >
                      Retry
                    </button>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="text-sm text-[#606060] dark:text-[#aaaaaa] py-6">
                    {allHistory.length === 0 ? 'Videos you watch will appear here.' : 'No matching history items.'}
                  </div>
                ) : (
                  <div className="space-y-6">
                    {groupedHistory.map((group) => (
                      <div key={group.label} className="space-y-3">
                        <h2 className="text-[17px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">{group.label}</h2>
                        <div className="space-y-3">
                          {group.items.map((v) => (
                            <div key={`hist-${v.id}`} className="flex items-start gap-2">
                              <div className="flex-1 min-w-0">
                                <VideoCard video={v} layout="responsive-compact" onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
                              </div>
                              <button
                                type="button"
                                onClick={() => deleteHistoryItemMutation.mutate(v.id)}
                                className="hidden md:inline-flex p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-[#888] hover:text-red-500 shrink-0"
                                title="Remove from history"
                                aria-label="Remove from history"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                    {filteredHistory.length > visibleLimit && <div ref={librarySentinelRef} className="h-4" />}
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && (
                  <LocalHistoryLibrary
                    onImportTakeoutFile={(file) => takeoutImportMutation.mutate(file)}
                    takeoutPending={takeoutImportMutation.isPending}
                  />
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && user && historyYouTubeSyncQ.data && (historyYouTubeSyncQ.data.apiWatchHistoryItems?.length ?? 0) > 0 && (
                  <div className="pt-4 border-t border-black/10 dark:border-white/10 space-y-3">
                    <h2 className="text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                      Synced from YouTube Data API
                    </h2>
                    <div className="space-y-3">
                      {(historyYouTubeSyncQ.data.apiWatchHistoryItems || []).map((v) => (
                        <VideoCard
                          key={`yt-api-hist-${v.id}`}
                          video={v}
                          layout="responsive-compact"
                          onSaveToPlaylist={setPlaylistVideo}
                          onDownload={setDownloadVideo}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {ENABLE_YOUTUBE_HISTORY_IMPORT && (() => {
                  const baseImported = importedHistoryQ.data?.items || [];
                  const combinedRaw = extraImportedItems.length > 0 ? [...baseImported, ...extraImportedItems] : baseImported;
                  const seenIds = new Set<string>();
                  const mergedNativeIds = new Set(allHistory.map((v) => v.id));
                  const importedList: ImportedWatchHistoryEntry[] = [];
                  for (const item of combinedRaw) {
                    const dedupeKey = item.eventKey || item.id || item.videoId;
                    if (seenIds.has(dedupeKey)) continue;
                    if (historyViewMode === 'merged' && mergedNativeIds.has(item.videoId)) continue;
                    seenIds.add(dedupeKey);
                    importedList.push(item);
                  }
                  const qLower = historyFilter.trim().toLowerCase();
                  const filteredImported = importedList.filter((entry) => {
                    const isShortEntry = Boolean(entry.videoUrl?.toLowerCase().includes('/shorts/') || entry.title?.toLowerCase().includes('#shorts'));
                    if (historyTypeFilter === 'shorts' && !isShortEntry) return false;
                    if (historyTypeFilter === 'videos' && isShortEntry) return false;
                    if (qLower && !(importedHistoryQ.data?.totalMatched !== undefined)) {
                      return (
                        entry.title.toLowerCase().includes(qLower) ||
                        (entry.channelName || '').toLowerCase().includes(qLower)
                      );
                    }
                    return true;
                  });
                  const totalImportedCount = importedHistoryQ.data?.count ?? 0;
                  const totalParsedCount = importedHistoryQ.data?.totalParsed ?? totalImportedCount;
                  const totalMatched = importedHistoryQ.data?.totalMatched ?? filteredImported.length;
                  const canLoadMoreImported =
                    (importedHistoryQ.data?.hasMore || importedList.length < totalMatched) && !loadingMoreImported;

                  if (totalImportedCount <= 0 && !importedHistoryQ.isLoading) {
                    return null;
                  }
                  if (importedHistoryQ.isLoading && totalImportedCount === 0) {
                    return (
                      <div className="pt-4 flex items-center gap-2 text-xs text-[#606060] dark:text-[#aaaaaa]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Loading imported YouTube history...</span>
                      </div>
                    );
                  }

                  const todayMs = new Date().setHours(0, 0, 0, 0);
                  const yesterdayMs = todayMs - 86_400_000;
                  const weekMs = todayMs - 7 * 86_400_000;
                  const importedGroups: Array<{ label: string; items: ImportedWatchHistoryEntry[] }> = [
                    { label: 'Today', items: [] },
                    { label: 'Yesterday', items: [] },
                    { label: 'This week', items: [] },
                    { label: 'Older', items: [] },
                  ];
                  for (const entry of filteredImported) {
                    const ms = Date.parse(entry.watchedAt);
                    if (!Number.isFinite(ms) || ms >= todayMs) importedGroups[0].items.push(entry);
                    else if (ms >= yesterdayMs) importedGroups[1].items.push(entry);
                    else if (ms >= weekMs) importedGroups[2].items.push(entry);
                    else importedGroups[3].items.push(entry);
                  }

                  const handleLoadMoreImported = async () => {
                    if (loadingMoreImported) return;
                    setLoadingMoreImported(true);
                    try {
                      const nextOffset = importedList.length;
                      if (user) {
                        const pageRes = await api.getImportedHistory({
                          limit: 100,
                          offset: nextOffset,
                          q: debouncedHistoryFilter,
                          type: historyTypeFilter,
                        });
                        if (pageRes.items?.length) {
                          setExtraImportedItems((prev) => [...prev, ...pageRes.items]);
                        }
                      } else {
                        const arch = await queryTakeoutArchive(takeoutScope, {
                          q: debouncedHistoryFilter,
                          type: historyTypeFilter,
                          offset: nextOffset,
                          limit: 100,
                        });
                        if (arch?.items?.length) {
                          setExtraImportedItems((prev) => [...prev, ...arch.items]);
                        }
                      }
                    } finally {
                      setLoadingMoreImported(false);
                    }
                  };

                  const activeReport = recoveryReportQ.data?.report || importedHistoryQ.data?.latestReport || null;
                  return (
                    <div className="pt-6 mt-6 border-t border-black/10 dark:border-white/10 space-y-3">
                      {activeReport && (
                        <div className="rounded-xl border border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#181818] p-3 text-xs space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                              Recovery Report ({activeReport.source})
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.12] text-[11px] font-medium capitalize">
                              {activeReport.status.replace('_', ' ')}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Events:</span> <strong>{activeReport.totalStoredEvents.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Unique:</span> <strong>{activeReport.uniqueVideos.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Repeated kept:</span> <strong>{activeReport.repeatedViewsKept.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Dup skipped:</span> <strong>{activeReport.duplicatesSkipped.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Deleted:</span> <strong>{activeReport.deletedCount.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Private:</span> <strong>{activeReport.privateCount.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Unavailable:</span> <strong>{activeReport.unavailableCount.toLocaleString()}</strong></div>
                            <div><span className="text-[#606060] dark:text-[#aaaaaa]">Storage:</span> <strong className="capitalize">{activeReport.persistenceMode || 'ephemeral'}</strong></div>
                          </div>
                          {(activeReport.earliestWatchedAt || activeReport.latestWatchedAt) && (
                            <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                              Range: {activeReport.earliestWatchedAt ? new Date(activeReport.earliestWatchedAt).toLocaleDateString() : '—'} to {activeReport.latestWatchedAt ? new Date(activeReport.latestWatchedAt).toLocaleDateString() : '—'}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
                            Imported YouTube History
                          </h2>
                          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                            Source: Google Takeout
                            {importedHistoryQ.data?.sourceEntry ? ` (${importedHistoryQ.data.sourceEntry})` : ''} • Imported{' '}
                            {importedHistoryQ.data?.importedAt
                              ? new Date(importedHistoryQ.data.importedAt).toLocaleDateString()
                              : 'recently'}{' '}
                            • {totalImportedCount.toLocaleString()} unique entries
                            {totalParsedCount > totalImportedCount ? ` (${totalParsedCount.toLocaleString()} total plays)` : ''}
                            {importedHistoryQ.data?.skippedCount ? ` • ${importedHistoryQ.data.skippedCount.toLocaleString()} skipped` : ''}
                            {importedHistoryQ.data?.persistenceMode === 'ephemeral'
                              ? ' • Cached locally (server storage is ephemeral)'
                              : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => clearImportedHistoryMutation.mutate()}
                          disabled={clearImportedHistoryMutation.isPending}
                          className="px-3 py-1 rounded-full bg-black/[0.05] dark:bg-white/[0.1] text-xs font-medium text-[#606060] dark:text-[#aaaaaa] hover:text-red-500"
                        >
                          Clear imported
                        </button>
                      </div>
                      {filteredImported.length === 0 ? (
                        <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">No imported entries match this filter.</div>
                      ) : (
                        <div className="space-y-4">
                          {importedGroups
                            .filter((g) => g.items.length > 0)
                            .map((g) => (
                              <div key={`imp-grp-${g.label}`} className="space-y-2">
                                <h3 className="text-[13px] font-semibold text-[#606060] dark:text-[#aaaaaa]">
                                  {g.label}
                                </h3>
                                <div className="space-y-2">
                                  {g.items.map((entry) => (
                                    <div
                                      key={entry.eventKey || entry.id}
                                      className="flex items-center gap-2 p-1.5 rounded-xl hover:bg-[#f2f2f2] dark:hover:bg-[#1f1f1f] transition-colors"
                                    >
                                      <Link
                                        to={`/watch/${encodeURIComponent(entry.videoId)}`}
                                        className="flex items-center gap-3 flex-1 min-w-0"
                                      >
                                        <img
                                          src={`https://i.ytimg.com/vi/${entry.sourceId}/mqdefault.jpg`}
                                          alt={entry.title}
                                          loading="lazy"
                                          className="w-28 aspect-video rounded-lg object-cover bg-[#272727] shrink-0"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <div className="text-sm font-medium line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]">
                                            {entry.title}
                                          </div>
                                          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5 flex flex-wrap items-center gap-1.5">
                                            <span>
                                              {entry.channelName || 'YouTube'} •{' '}
                                              {entry.timestampPrecision === 'unknown'
                                                ? entry.dateLabel || 'Date unknown'
                                                : entry.timestampPrecision === 'section'
                                                ? entry.dateLabel || 'Recovered'
                                                : `Watched ${new Date(entry.watchedAt).toLocaleDateString()}`}
                                            </span>
                                            {entry.availability && entry.availability !== 'available' && (
                                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold capitalize">
                                                {entry.availability}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </Link>
                                      <button
                                        type="button"
                                        aria-label="Remove imported entry"
                                        onClick={() => {
                                          const deleteKey = entry.eventKey || entry.id || entry.videoId;
                                          if (user) {
                                            void api.deleteImportedHistoryItem(deleteKey).catch(() => {});
                                          }
                                          void deleteTakeoutArchiveItem(takeoutScope, deleteKey);
                                          setExtraImportedItems((prev) => prev.filter((i) => (i.eventKey || i.id) !== (entry.eventKey || entry.id)));
                                          const nextItems = (importedHistoryQ.data?.items || []).filter((i) => (i.eventKey || i.id) !== (entry.eventKey || entry.id));
                                          const nextSummary: ImportedWatchHistorySummary = {
                                            ...(importedHistoryQ.data || { source: 'google_takeout', count: 0, items: [] }),
                                            count: Math.max(0, totalImportedCount - 1),
                                            totalMatched: Math.max(0, totalMatched - 1),
                                            items: nextItems,
                                          };
                                          setIDBValue(`takeout_history::${takeoutScope}`, {
                                            ...nextSummary,
                                            items: nextItems.slice(0, 200),
                                          });
                                          qc.setQueryData(
                                            ['imported-history', user?.id, debouncedHistoryFilter, historyTypeFilter],
                                            nextSummary,
                                          );
                                          showToast('Removed from imported history');
                                        }}
                                        className="p-2 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[#888] hover:text-red-500 shrink-0"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          {(canLoadMoreImported || loadingMoreImported) && (
                            <div className="pt-2 flex justify-center">
                              <button
                                type="button"
                                onClick={() => void handleLoadMoreImported()}
                                disabled={loadingMoreImported}
                                className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:opacity-90 text-xs font-medium disabled:opacity-60"
                              >
                                {loadingMoreImported && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                <span>
                                  {loadingMoreImported
                                    ? 'Loading...'
                                    : `Load more (${(totalMatched - filteredImported.length).toLocaleString()} remaining)`}
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <aside className="hidden lg:block order-1 lg:order-2 lg:sticky lg:top-20 space-y-3 bg-[#f9f9f9] dark:bg-[#181818] lg:bg-transparent lg:dark:bg-transparent p-3 lg:p-0 rounded-xl">
                {deviceSettings.historyPaused && (
                  <div className="px-3 py-2 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs text-[#606060] dark:text-[#aaaaaa]">
                    Watch history is currently paused. New videos won&apos;t be added until you turn it back on.
                  </div>
                )}
                {(allHistory.length > 0 || (importedHistoryQ.data?.count ?? 0) > 0) && (
                  <>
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
                    {allHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => clearHistoryMutation.mutate()}
                        className="w-full inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>Clear all watch history</span>
                      </button>
                    )}
                  </>
                )}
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
                      Manual Fallback Import (Optional)
                    </div>
                    <p className="text-[11px] text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
                      Not required when automatic extension recovery is authorized. You can still upload <code className="font-mono">watch-history.json</code>, <code className="font-mono">watch-history.html</code>, or a Takeout <code className="font-mono">.zip</code> if needed.
                    </p>
                    <label className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium cursor-pointer hover:opacity-90">
                      <Download className="w-3.5 h-3.5" />
                      <span>{takeoutImportMutation.isPending ? 'Importing...' : 'Import Takeout file'}</span>
                      <input
                        type="file"
                        accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP,application/json,text/html,application/zip,application/x-zip-compressed"
                        disabled={takeoutImportMutation.isPending}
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
                    <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-1.5">
                      <div className="text-[11px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                        Chrome Extension Recovery
                      </div>
                      <label className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium cursor-pointer hover:opacity-90">
                        <Download className="w-3.5 h-3.5" />
                        <span>{recoveryJsonImportMutation.isPending ? 'Importing...' : 'Import Recovery JSON'}</span>
                        <input
                          type="file"
                          accept=".json,.JSON,application/json"
                          disabled={recoveryJsonImportMutation.isPending}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) recoveryJsonImportMutation.mutate(f);
                          }}
                          className="sr-only"
                        />
                      </label>
                      {user && (
                        <button
                          type="button"
                          onClick={() => {
                            const tok = localStorage.getItem('tubeplus_auth_token') || '';
                            if (!tok) {
                              showToast('Sign in first to copy a TubePlus sync token.');
                              return;
                            }
                            void navigator.clipboard?.writeText(tok).then(
                              () => showToast('Copied TubePlus Sync Token (keep private; paste in extension)'),
                              () => showToast('Could not access clipboard'),
                            );
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full border border-black/15 dark:border-white/15 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <span>Copy Sync Token for Extension</span>
                        </button>
                      )}
                    </div>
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
            <h1 className="text-[18px] sm:text-xl font-bold">
              {section === 'your-videos' ? 'Your videos' : 'Your videos'}
            </h1>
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

          {section === 'downloads' && (
            <div className="rounded-xl bg-[#f5f5f5] dark:bg-[#1a1a1a] px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
                  {formatBytes(dlStorageStats.usedBytes || downloads.reduce((acc, d) => acc + (d.totalBytes || d.bytesDownloaded || 0), 0))} used
                </span>
                <span className="text-[#606060] dark:text-[#aaaaaa]">
                  {downloads.length} offline {downloads.length === 1 ? 'file' : 'files'}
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
          )}

          {downloads.length === 0 ? (
            <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] p-5 text-sm text-[#606060] dark:text-[#aaaaaa]">
              No offline downloads yet. Open any authorized TubePlus Creator upload and tap Download to save it for offline viewing.
            </div>
          ) : (
            <div className="space-y-3">
              {(section === 'library' ? downloads.slice(0, 4) : downloads).map((dl) => (
                <div
                  key={dl.videoId}
                  className="py-1 sm:p-3 sm:rounded-xl sm:border sm:border-black/[0.08] sm:dark:border-white/[0.08] sm:bg-[#f7f7f7] sm:dark:bg-[#181818] flex flex-col gap-2.5"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Link
                      to={`/watch/${encodeURIComponent(dl.videoId)}?offline=1`}
                      className="relative w-[152px] sm:w-40 aspect-video rounded-[8px] overflow-hidden bg-[#222] shrink-0"
                    >
                      {dl.thumbnailUrl ? (
                        <img
                          src={resolveMediaUrl(dl.thumbnailUrl)}
                          alt={dl.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#888]">
                          <Play className="w-5 h-5" />
                        </div>
                      )}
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
                      <div className="text-[11px] mt-0.5 text-[#3ea6ff] dark:text-[#3ea6ff]">
                        {dl.status === 'completed'
                          ? dl.offlineCached === false
                            ? 'Synced — tap Save file to cache offline'
                            : 'Ready for offline playback'
                          : dl.status === 'downloading'
                          ? `Downloading (${dl.progress}%)`
                          : dl.status === 'paused'
                          ? `Paused (${dl.progress}%)`
                          : dl.error || 'Failed'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {dl.status === 'completed' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void saveOfflineDownloadToDevice(dl.videoId).then((ok) => {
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
                        onClick={() => void pauseAuthorizedDownload(dl.videoId)}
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
                          void startAuthorizedDownload(
                            dl.video,
                            dl.quality,
                            dl.downloadUrl || resolveMediaUrl(dl.video.streamUrl || dl.video.mp4Url),
                            user?.id || 'guest'
                          ).catch((err) => showToast(err instanceof Error ? err.message : 'Unable to resume download'))
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{dl.status === 'paused' ? 'Resume' : 'Retry'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteAuthorizedDownload(dl.videoId);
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
          )}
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
              <div className="text-xs font-semibold">Import YouTube History (Google Takeout)</div>
              <label className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium cursor-pointer">
                <Download className="w-3.5 h-3.5" />
                <span>{takeoutImportMutation.isPending ? 'Importing...' : 'Import Takeout file'}</span>
                <input
                  type="file"
                  accept=".json,.html,.htm,.zip,.JSON,.HTML,.HTM,.ZIP,application/json,text/html,application/zip,application/x-zip-compressed"
                  disabled={takeoutImportMutation.isPending}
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
              <label className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-xs font-medium cursor-pointer">
                <Download className="w-3.5 h-3.5" />
                <span>{recoveryJsonImportMutation.isPending ? 'Importing...' : 'Import Recovery JSON'}</span>
                <input
                  type="file"
                  accept=".json,.JSON,application/json"
                  disabled={recoveryJsonImportMutation.isPending}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) {
                      recoveryJsonImportMutation.mutate(f);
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
