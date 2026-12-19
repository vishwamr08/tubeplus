import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ChevronRight, Loader2, RefreshCw, X } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBar } from '../components/CategoryBar';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { VideoGrid } from '../components/VideoGrid';
import { ShortsShelf } from '../components/ShortsShelf';
import { VideoGridSkeleton, ShortsGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useDeviceSettings } from '../utils/settings';
import {
  FEEDBACK_CHANGED_EVENT,
  HISTORY_CHANGED_EVENT,
  IDB_HYDRATED_EVENT,
  getCachedCategories,
  getCachedFeed,
  setCachedFeed,
} from '../utils/indexedDb';
import { buildUserInterestProfile, normalizeThumbFingerprint, rankAndDiversifyHomeFeed } from '../utils/recommendations';
import type { PaginatedVideosResponse, VideoItem } from '../types';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const DEFAULT_HOME_LIMIT = 30;
const SHORTS_SHELF_LIMIT = 12;

export function HomePage({
  onOpenExplore,
  isTabActive = true,
}: {
  onOpenExplore?: () => void;
  isTabActive?: boolean;
} = {}) {
  const {
    user,
    loading: authLoading,
    youtubePermissionNote,
    clearYouTubePermissionNote,
    signInWithGoogle,
  } = useAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();
  const [hiddenVideoIds, setHiddenVideoIds] = useState<Record<string, boolean>>({});
  const [hiddenChannelIds, setHiddenChannelIds] = useState<Record<string, boolean>>({});
  const [profileTick, setProfileTick] = useState(0);
  const [undoBanner, setUndoBanner] = useState<{
    videoId?: string;
    channelId?: string;
    feedbackType: 'not_interested' | 'dont_recommend_channel';
    label: string;
  } | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCategory = searchParams.get('category');

  const [selectedCategory, setSelectedCategory] = useState<string>(() => {
    if (urlCategory) return urlCategory === 'All' ? '' : urlCategory;
    try {
      const saved = sessionStorage.getItem(HOME_CATEGORY_KEY);
      if (!saved || saved === 'All') return '';
      return saved;
    } catch {
      return '';
    }
  });

  useEffect(() => {
    if (urlCategory) {
      const normalized = urlCategory === 'All' ? '' : urlCategory;
      setSelectedCategory(normalized);
      try {
        sessionStorage.setItem(HOME_CATEGORY_KEY, normalized || 'All');
      } catch {
        // ignore storage errors
      }
    }
  }, [urlCategory]);

  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const restoredScrollRef = useRef<string>('');
  const forceRefreshRef = useRef(false);
  const pullStartYRef = useRef<number | null>(null);
  const pullDistanceRef = useRef(0);
  const pullRafRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const wasActiveRef = useRef(isTabActive);

  useEffect(() => {
    return () => {
      if (pullRafRef.current !== null) cancelAnimationFrame(pullRafRef.current);
    };
  }, []);

  const handleSelectCategory = useCallback((slug: string) => {
    const normalized = slug === 'All' ? '' : slug;
    setSelectedCategory(normalized);
    try {
      sessionStorage.setItem(HOME_CATEGORY_KEY, normalized || 'All');
    } catch {
      // ignore storage errors
    }
    const nextParams = new URLSearchParams(searchParams);
    if (!normalized) nextParams.delete('category');
    else nextParams.set('category', normalized);
    setSearchParams(nextParams, { replace: true });
    let savedY = 0;
    try {
      const raw = sessionStorage.getItem(`${HOME_SCROLL_PREFIX}${normalized || 'All'}`);
      const parsed = raw ? Number(raw) : 0;
      if (Number.isFinite(parsed) && parsed > 0) savedY = parsed;
    } catch {
      savedY = 0;
    }
    window.scrollTo({ top: savedY, behavior: 'auto' });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const bump = () => setProfileTick((n) => n + 1);
    window.addEventListener(IDB_HYDRATED_EVENT, bump);
    window.addEventListener(HISTORY_CHANGED_EVENT, bump);
    window.addEventListener(FEEDBACK_CHANGED_EVENT, bump);
    return () => {
      window.removeEventListener(IDB_HYDRATED_EVENT, bump);
      window.removeEventListener(HISTORY_CHANGED_EVENT, bump);
      window.removeEventListener(FEEDBACK_CHANGED_EVENT, bump);
    };
  }, []);

  const homeLimit = deviceSettings.dataSaverEnabled ? 20 : DEFAULT_HOME_LIMIT;
  const apiCategory = selectedCategory || 'All';
  const userScope = user?.id ?? 'anon';
  const homeCacheKey = `home::${userScope}::${apiCategory}::${homeLimit}`;
  const shortsShelfCacheKey = `home-shorts::${userScope}`;

  const cachedCats = useMemo(() => {
    const items = getCachedCategories();
    return items && items.length > 0 ? { items } : undefined;
  }, [profileTick]);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: ({ signal }) => api.getCategories(signal),
    initialData: cachedCats,
    initialDataUpdatedAt: cachedCats ? 0 : undefined,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnMount: false,
  });

  const interestProfile = useMemo(
    () => buildUserInterestProfile(user?.id),
    [user?.id, profileTick, hiddenVideoIds, hiddenChannelIds]
  );

  const localTopicHints = useMemo(() => {
    if (!interestProfile.hasSignals) return undefined;
    const picked: string[] = [];
    const topCats = Array.from(interestProfile.categoryWeights.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([c]) => c);
    const topTopics = Array.from(interestProfile.topicWeights.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([t]) => t);
    for (const item of [...topCats, ...topTopics]) {
      const clean = item.trim();
      if (clean && !picked.includes(clean) && picked.length < 3) picked.push(clean);
    }
    return picked.length > 0 ? picked : undefined;
  }, [interestProfile]);

  const cachedHomePage = useMemo(() => getCachedFeed(homeCacheKey), [homeCacheKey, profileTick]);

  const [refreshError, setRefreshError] = useState<string | null>(null);

  const homeQuery = useInfiniteQuery({
    queryKey: ['home', userScope, apiCategory, homeLimit],
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }) => {
      let shouldForceRefresh = false;
      if (!pageParam) {
        shouldForceRefresh = forceRefreshRef.current;
        try {
          if (sessionStorage.getItem('tubeplus_home_force_refresh') === '1') {
            shouldForceRefresh = true;
            sessionStorage.removeItem('tubeplus_home_force_refresh');
          }
        } catch {
          // ignore storage errors
        }
        forceRefreshRef.current = false;
      }
      const res = await api.getHome({
        category: apiCategory,
        sort: 'popular',
        pageToken: pageParam || undefined,
        limit: homeLimit,
        refresh: shouldForceRefresh,
        topics: apiCategory === 'All' && !pageParam ? localTopicHints : undefined,
        signal,
      });
      if (!pageParam && res.items?.length) {
        setRefreshError(null);
        setCachedFeed(homeCacheKey, {
          items: res.items,
          nextPageToken: res.nextPageToken,
          hasMore: res.hasMore,
          updatedAt: Date.now(),
        });
      }
      return res;
    },
    initialData:
      cachedHomePage && cachedHomePage.items.length > 0
        ? {
            pages: [
              {
                items: cachedHomePage.items,
                page: 1,
                limit: homeLimit,
                total: cachedHomePage.items.length,
                hasMore: Boolean(cachedHomePage.hasMore),
                nextPageToken: cachedHomePage.nextPageToken,
              } satisfies PaginatedVideosResponse,
            ],
            pageParams: [''],
          }
        : undefined,
    initialDataUpdatedAt: cachedHomePage?.updatedAt,
    enabled: !authLoading,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextPageToken ? lastPage.nextPageToken : undefined,
    staleTime: 3 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });

  const isMainFeedTab = apiCategory === 'All';
  const isSubsChip = apiCategory === 'Subscriptions';
  const cachedShortsShelf = useMemo(() => getCachedFeed(shortsShelfCacheKey), [shortsShelfCacheKey, profileTick]);

  const homeSubsChannelsQuery = useQuery({
    queryKey: ['home-subs-channels', user?.id],
    queryFn: () => api.getYouTubeSubscriptionsFeed({ page: 1, limit: 15 }),
    enabled: Boolean(user) && isSubsChip,
    staleTime: 3 * 60_000,
  });

  const shortsShelfQuery = useQuery({
    queryKey: ['home-shorts-shelf', userScope],
    queryFn: async ({ signal }) => {
      const res = await api.getShorts({ limit: SHORTS_SHELF_LIMIT, signal });
      if (res.items?.length) {
        setCachedFeed(shortsShelfCacheKey, {
          items: res.items,
          nextPageToken: res.nextPageToken,
          hasMore: res.hasMore,
          updatedAt: Date.now(),
        });
      }
      return res;
    },
    initialData:
      cachedShortsShelf && cachedShortsShelf.items.length > 0
        ? {
            items: cachedShortsShelf.items,
            page: 1,
            limit: SHORTS_SHELF_LIMIT,
            total: cachedShortsShelf.items.length,
            hasMore: Boolean(cachedShortsShelf.hasMore),
            nextPageToken: cachedShortsShelf.nextPageToken,
          }
        : undefined,
    initialDataUpdatedAt: cachedShortsShelf?.updatedAt,
    enabled: !authLoading && isMainFeedTab,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  });

  const videos = useMemo(() => {
    const pages = homeQuery.data?.pages || [];
    if (pages.length === 0) return [];
    const filterVisible = (items: VideoItem[] | undefined) => {
      const out: VideoItem[] = [];
      for (const v of items || []) {
        if (!v?.id || v.sourceType !== 'youtube') continue;
        if (hiddenVideoIds[v.id]) continue;
        if (v.channelId && hiddenChannelIds[v.channelId]) continue;
        out.push(v);
      }
      return out;
    };

    const pageZeroRanked = rankAndDiversifyHomeFeed(filterVisible(pages[0]?.items), interestProfile, {
      rerank: isMainFeedTab,
      maxConsecutiveCategory: 2,
      maxPerChannelWindow: 2,
    });
    if (pages.length === 1) {
      return pageZeroRanked;
    }
    const seenIds = new Set<string>();
    const seenSourceIds = new Set<string>();
    const seenThumbs = new Set<string>();
    const seenTitles = new Set<string>();
    const track = (v: VideoItem) => {
      seenIds.add(v.id);
      const srcKey = v.sourceId ? v.sourceId.trim() : '';
      if (srcKey) seenSourceIds.add(srcKey);
      const thumbKey = normalizeThumbFingerprint(v.thumbnailUrl);
      const ytThumbMatch = thumbKey.startsWith('yt:') ? thumbKey.slice(3) : '';
      if (thumbKey && (!ytThumbMatch || !srcKey || ytThumbMatch === srcKey)) {
        seenThumbs.add(thumbKey);
      }
      const titleKey = (v.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (titleKey) seenTitles.add(titleKey);
    };
    for (const v of pageZeroRanked) track(v);
    const merged = [...pageZeroRanked];
    for (let i = 1; i < pages.length; i++) {
      for (const v of filterVisible(pages[i]?.items)) {
        const srcKey = v.sourceId ? v.sourceId.trim() : '';
        const thumbKey = normalizeThumbFingerprint(v.thumbnailUrl);
        const ytThumbMatch = thumbKey.startsWith('yt:') ? thumbKey.slice(3) : '';
        const checkThumb = Boolean(thumbKey && (!ytThumbMatch || !srcKey || ytThumbMatch === srcKey));
        const titleKey = (v.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (seenIds.has(v.id)) continue;
        if (srcKey && seenSourceIds.has(srcKey)) continue;
        if (checkThumb && seenThumbs.has(thumbKey)) continue;
        if (titleKey && seenTitles.has(titleKey)) continue;
        track(v);
        merged.push(v);
      }
    }
    return merged;
  }, [homeQuery.data?.pages, hiddenVideoIds, hiddenChannelIds, interestProfile, isMainFeedTab]);

  const handleSaveToPlaylist = useCallback((v: VideoItem) => setPlaylistVideo(v), []);
  const handleOpenDownload = useCallback((v: VideoItem) => setDownloadVideo(v), []);

  const handleNotInterested = useCallback(async (video: VideoItem) => {
    setHiddenVideoIds((prev) => ({ ...prev, [video.id]: true }));
    setUndoBanner({
      videoId: video.id,
      feedbackType: 'not_interested',
      label: 'Video removed from your recommendations',
    });
    try {
      await api.saveRecommendationFeedback({
        videoId: video.id,
        feedbackType: 'not_interested',
      });
    } catch {
      showToast('Could not save feedback right now');
    }
  }, [showToast]);

  const handleDontRecommendChannel = useCallback(async (video: VideoItem) => {
    const chId = video.channelId || video.channelName;
    if (!chId) return;
    setHiddenChannelIds((prev) => ({ ...prev, [chId]: true }));
    setUndoBanner({
      channelId: chId,
      feedbackType: 'dont_recommend_channel',
      label: `Won't recommend videos from ${video.channelName}`,
    });
    try {
      await api.saveRecommendationFeedback({
        channelId: chId,
        feedbackType: 'dont_recommend_channel',
      });
    } catch {
      showToast('Could not save channel preference right now');
    }
  }, [showToast]);

  const handleUndoFeedback = async () => {
    if (!undoBanner) return;
    const cur = undoBanner;
    setUndoBanner(null);
    if (cur.videoId) {
      setHiddenVideoIds((prev) => {
        const next = { ...prev };
        delete next[cur.videoId!];
        return next;
      });
    }
    if (cur.channelId) {
      setHiddenChannelIds((prev) => {
        const next = { ...prev };
        delete next[cur.channelId!];
        return next;
      });
    }
    try {
      await api.deleteRecommendationFeedback({
        videoId: cur.videoId,
        channelId: cur.channelId,
        feedbackType: cur.feedbackType,
      });
    } catch {
      // ignore undo error
    }
  };

  const scrollKey = `${HOME_SCROLL_PREFIX}${apiCategory}`;
  useEffect(() => {
    if (videos.length === 0 || restoredScrollRef.current === scrollKey) return;
    restoredScrollRef.current = scrollKey;
    try {
      const raw = sessionStorage.getItem(scrollKey);
      if (raw) {
        const y = Number(raw);
        if (Number.isFinite(y) && y > 0) {
          requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [videos.length, scrollKey]);

  useEffect(() => {
    const onScroll = () => {
      try {
        sessionStorage.setItem(scrollKey, String(window.scrollY));
      } catch {
        // ignore storage errors
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [scrollKey]);

  const hasNext = Boolean(homeQuery.hasNextPage);
  const fetchingNext = homeQuery.isFetchingNextPage;
  const fetchNext = homeQuery.fetchNextPage;
  const fetchNextFailed = homeQuery.isFetchNextPageError;

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasNext || fetchNextFailed || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNext && !fetchingNext && !fetchNextFailed) {
          void fetchNext();
        }
      },
      { rootMargin: '600px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNext, fetchingNext, fetchNextFailed, fetchNext]);

  const shorts = useMemo(() => {
    const list = (shortsShelfQuery.data?.items || []).filter(
      (v) => v.sourceType === 'youtube' && (v.isShort || v.durationSeconds <= 60)
    );
    return list.slice(0, 8);
  }, [shortsShelfQuery.data?.items]);

  const topVideos = isMainFeedTab && shorts.length > 0 ? videos.slice(0, 2) : videos;
  const midVideos = isMainFeedTab && shorts.length > 0 ? videos.slice(2, 10) : [];
  const bottomVideos = isMainFeedTab && shorts.length > 0 ? videos.slice(10) : [];
  const primaryShorts = shorts.slice(0, 5);
  const secondaryShorts = shorts.length >= 8 ? shorts.slice(4, 9) : [];

  const handleRetryHome = useCallback(() => {
    forceRefreshRef.current = true;
    void homeQuery.refetch();
  }, [homeQuery]);

  const handleRefreshHome = useCallback(
    async (opts?: { scrollToTop?: boolean }) => {
      if (isRefreshing) return;
      setIsRefreshing(true);
      forceRefreshRef.current = true;
      if (opts?.scrollToTop) {
        try {
          sessionStorage.setItem(scrollKey, '0');
        } catch {
          // ignore
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      try {
        setRefreshError(null);
        const [homeRes] = await Promise.all([
          homeQuery.refetch(),
          isMainFeedTab ? qc.invalidateQueries({ queryKey: ['home-shorts-shelf'] }) : Promise.resolve(),
        ]);
        if (homeRes.isError) {
          const msg =
            homeRes.error instanceof Error ? homeRes.error.message : "Couldn't refresh feed. Check your connection.";
          setRefreshError(msg);
          showToast(msg);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Couldn't refresh feed.";
        setRefreshError(msg);
        showToast(msg);
      } finally {
        pullDistanceRef.current = 0;
        setIsRefreshing(false);
        setPullDistance(0);
      }
    },
    [isRefreshing, homeQuery, isMainFeedTab, qc, showToast, scrollKey]
  );

  useEffect(() => {
    const onRefreshEvt = () => {
      void handleRefreshHome({ scrollToTop: true });
    };
    window.addEventListener('tubeplus-home-refresh', onRefreshEvt);
    return () => window.removeEventListener('tubeplus-home-refresh', onRefreshEvt);
  }, [handleRefreshHome]);

  useEffect(() => {
    const becameActive = isTabActive && !wasActiveRef.current;
    wasActiveRef.current = isTabActive;
    if (!becameActive) return;
    let needsRefresh = false;
    try {
      needsRefresh = sessionStorage.getItem('tubeplus_home_force_refresh') === '1';
    } catch {
      needsRefresh = false;
    }
    if (needsRefresh || homeQuery.isStale) {
      if (needsRefresh) {
        forceRefreshRef.current = true;
      }
      void homeQuery.refetch();
    }
  }, [isTabActive, homeQuery]);

  const categories = (categoriesQuery.data?.items || []).map((c) => ({
    ...c,
    slug: c.slug === 'All' ? '' : c.slug,
  }));

  const startPullGesture = (clientY: number) => {
    if (window.scrollY <= 2 && !isRefreshing) {
      pullStartYRef.current = clientY;
    } else {
      pullStartYRef.current = null;
    }
  };

  const schedulePullDistance = (next: number) => {
    const quantized = Math.round(next / 4) * 4;
    if (quantized === pullDistanceRef.current) return;
    pullDistanceRef.current = quantized;
    if (pullRafRef.current !== null) return;
    pullRafRef.current = requestAnimationFrame(() => {
      pullRafRef.current = null;
      setPullDistance(pullDistanceRef.current);
    });
  };

  const movePullGesture = (clientY: number) => {
    if (pullStartYRef.current === null || isRefreshing) return;
    if (window.scrollY > 2) {
      pullStartYRef.current = null;
      if (pullDistanceRef.current > 0) schedulePullDistance(0);
      return;
    }
    const delta = clientY - pullStartYRef.current;
    if (delta > 8) {
      schedulePullDistance(Math.min(68, (delta - 8) * 0.5));
    } else if (pullDistanceRef.current > 0) {
      schedulePullDistance(0);
    }
  };

  const endPullGesture = () => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    const dist = pullDistanceRef.current;
    if (dist >= 48) {
      void handleRefreshHome();
    } else if (dist > 0) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  };

  return (
    <div
      className="pb-20 md:pb-12"
      onTouchStart={(e) => {
        if (e.touches.length === 1) startPullGesture(e.touches[0].clientY);
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 1) movePullGesture(e.touches[0].clientY);
      }}
      onTouchEnd={endPullGesture}
      onTouchCancel={endPullGesture}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button === 0) startPullGesture(e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse' && (e.buttons & 1) === 1) movePullGesture(e.clientY);
      }}
      onPointerUp={endPullGesture}
      onPointerCancel={endPullGesture}
    >
      <CategoryBar
        categories={categories}
        selected={selectedCategory}
        onSelect={handleSelectCategory}
        onOpenExplore={onOpenExplore}
      />

      {(pullDistance > 12 || isRefreshing) && (
        <div
          aria-live="polite"
          className="flex items-center justify-center py-2 transition-all duration-150"
        >
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-xs font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing || pullDistance >= 48 ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Refreshing feed...' : pullDistance >= 48 ? 'Release to refresh' : 'Pull to refresh'}</span>
          </span>
        </div>
      )}

      {refreshError && videos.length > 0 && (
        <div
          role="alert"
          className="mx-3 sm:mx-6 mt-2 rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-3"
        >
          <span className="truncate">{refreshError}</span>
          <button
            type="button"
            onClick={() => void handleRefreshHome()}
            className="px-3 py-1 rounded-full bg-red-500 text-white font-medium text-xs shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {youtubePermissionNote && (
        <div
          role="alert"
          className="mx-3 sm:mx-6 mt-3 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate sm:whitespace-normal">{youtubePermissionNote}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void signInWithGoogle('/')}
              className="px-3 py-1 rounded-full bg-amber-500 text-black font-semibold text-xs"
            >
              Sign in with Google
            </button>
            <button
              type="button"
              onClick={clearYouTubePermissionNote}
              aria-label="Dismiss permission notice"
              className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {undoBanner && (
        <div
          role="status"
          className="mx-3 sm:mx-6 mt-3 rounded-xl bg-[#212121] text-white dark:bg-[#272727] px-3.5 py-2.5 text-[13px] flex items-center justify-between gap-3"
        >
          <span className="truncate">{undoBanner.label}</span>
          <button
            type="button"
            onClick={() => void handleUndoFeedback()}
            className="text-[#3ea6ff] font-medium shrink-0 hover:underline"
          >
            Undo
          </button>
        </div>
      )}

      {isSubsChip && homeSubsChannelsQuery.data?.channels && homeSubsChannelsQuery.data.channels.length > 0 && (
        <div className="px-3 sm:px-6 pt-2 pb-1 flex items-center gap-3 overflow-x-auto no-scrollbar border-b border-black/[0.06] dark:border-white/[0.08]">
          {homeSubsChannelsQuery.data.channels.slice(0, 12).map((ch) => (
            <Link
              key={`home-sub-${ch.id}`}
              to={`/channel/${encodeURIComponent(ch.id)}`}
              className="flex flex-col items-center gap-1.5 w-[60px] shrink-0 py-1"
            >
              <ChannelAvatar src={ch.avatarUrl} name={ch.name} size="md" />
              <span className="text-[11px] leading-[14px] text-[#0f0f0f] dark:text-[#f1f1f1] truncate w-full text-center">
                {ch.name}
              </span>
            </Link>
          ))}
          <Link
            to="/subscriptions"
            aria-label="All subscriptions"
            className="flex flex-col items-center justify-center gap-1.5 w-[52px] shrink-0 py-1 text-[#065fd4] dark:text-[#3ea6ff]"
          >
            <span className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center">
              <ChevronRight className="w-5 h-5" />
            </span>
            <span className="text-[11px] font-medium">All</span>
          </Link>
        </div>
      )}

      <div className="sm:px-6 pt-0 sm:pt-3">
        {homeQuery.isLoading ? (
          <div className="space-y-6">
            <VideoGridSkeleton count={8} />
            {isMainFeedTab && (
              <div className="px-3 sm:px-0">
                <ShortsGridSkeleton count={4} />
              </div>
            )}
          </div>
        ) : homeQuery.isError && videos.length === 0 ? (
          <ErrorState
            message="Couldn't load videos. Tap to retry."
            onRetry={handleRetryHome}
            retrying={homeQuery.isFetching}
          />
        ) : videos.length === 0 ? (
          <EmptyState
            title="No videos found"
            description="Try selecting another topic above or search for videos."
          />
        ) : (
          <>
            <VideoGrid
              videos={topVideos}
              onSaveToPlaylist={handleSaveToPlaylist}
              onDownload={handleOpenDownload}
              onNotInterested={handleNotInterested}
              onDontRecommendChannel={handleDontRecommendChannel}
            />

            {isMainFeedTab && primaryShorts.length > 0 && (
              <ShortsShelf
                videos={primaryShorts}
                onDownload={handleOpenDownload}
              />
            )}

            {midVideos.length > 0 && (
              <VideoGrid
                videos={midVideos}
                onSaveToPlaylist={handleSaveToPlaylist}
                onDownload={handleOpenDownload}
                onNotInterested={handleNotInterested}
                onDontRecommendChannel={handleDontRecommendChannel}
              />
            )}

            {isMainFeedTab && midVideos.length >= 6 && secondaryShorts.length > 0 && (
              <ShortsShelf
                videos={secondaryShorts}
                onDownload={handleOpenDownload}
              />
            )}

            {bottomVideos.length > 0 && (
              <VideoGrid
                videos={bottomVideos}
                onSaveToPlaylist={handleSaveToPlaylist}
                onDownload={handleOpenDownload}
                onNotInterested={handleNotInterested}
                onDontRecommendChannel={handleDontRecommendChannel}
              />
            )}
          </>
        )}

        <div ref={loadMoreRef} className="h-4" />

        {homeQuery.isFetchNextPageError && (
          <div className="mt-6 flex flex-col items-center gap-2 px-3 sm:px-0">
            <p className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load more videos.</p>
            <button
              type="button"
              onClick={() => void homeQuery.fetchNextPage()}
              className="px-5 py-2 rounded-full bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/20 text-[13px] font-medium"
            >
              Retry
            </button>
          </div>
        )}

        {hasNext && !homeQuery.isFetchNextPageError && (
          <div className="mt-6 flex justify-center px-3 sm:px-0">
            {fetchingNext && (
              <Loader2 className="w-6 h-6 animate-spin text-[#606060] dark:text-[#aaaaaa]" aria-label="Loading more videos" />
            )}
            <button
              type="button"
              disabled={fetchingNext}
              onClick={() => void fetchNext()}
              className="sr-only"
            >
              {fetchingNext ? 'Loading more videos...' : 'Load More'}
            </button>
          </div>
        )}
      </div>

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
      <DownloadModal
        video={downloadVideo}
        onClose={() => setDownloadVideo(null)}
        onSaveToPlaylist={() => {
          if (downloadVideo) setPlaylistVideo(downloadVideo);
          setDownloadVideo(null);
        }}
      />
    </div>
  );
}
