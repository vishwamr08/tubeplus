import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { AlertCircle, ChevronRight, Loader2, RefreshCw, X } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBar } from '../components/CategoryBar';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { VideoGrid } from '../components/VideoGrid';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import { PublicAboutBanner, PublicAboutFooter } from '../components/PublicAboutFooter';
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
import { LOCAL_HISTORY_DB_UPDATED_EVENT } from '../utils/historyDb';
import {
  buildHomeFeedSections,
  buildUserInterestProfile,
  getShownVideoIds,
  isShortVideo,
  isValidPlayableVideo,
  normalizeThumbFingerprint,
  rankAndDiversifyHomeFeed,
  recordShownVideos,
} from '../utils/recommendations';
import type { PaginatedVideosResponse, VideoItem } from '../types';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const DEFAULT_HOME_LIMIT = 30;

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
  const excludeOnRefreshRef = useRef<string[]>([]);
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
    window.addEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, bump);
    window.addEventListener(FEEDBACK_CHANGED_EVENT, bump);
    return () => {
      window.removeEventListener(IDB_HYDRATED_EVENT, bump);
      window.removeEventListener(HISTORY_CHANGED_EVENT, bump);
      window.removeEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, bump);
      window.removeEventListener(FEEDBACK_CHANGED_EVENT, bump);
    };
  }, []);

  const homeLimit = deviceSettings.dataSaverEnabled ? 20 : DEFAULT_HOME_LIMIT;
  const apiCategory = selectedCategory || 'All';
  const userScope = user?.id ?? 'anon';
  const homeCacheKey = `home::${userScope}::${apiCategory}::${homeLimit}`;

  // Clear ephemeral UI feedback state whenever the signed-in account changes so profiles never leak.
  useEffect(() => {
    setHiddenVideoIds({});
    setHiddenChannelIds({});
    setUndoBanner(null);
    setRefreshError(null);
    excludeOnRefreshRef.current = [];
  }, [userScope]);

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
      let excludeIds: string[] | undefined;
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
        if (shouldForceRefresh) {
          const tracked = getShownVideoIds(user?.id, 'normal');
          const pending = excludeOnRefreshRef.current;
          const merged = Array.from(new Set([...pending, ...tracked]));
          if (merged.length > 0) excludeIds = merged.slice(-80);
          excludeOnRefreshRef.current = [];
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
        exclude: excludeIds,
        signal,
      });
      const cleanItems = (res.items || []).filter(
        (v) => v?.sourceType === 'youtube' && isValidPlayableVideo(v) && !isShortVideo(v)
      );
      if (cleanItems.length > 0) {
        recordShownVideos(user?.id, cleanItems.map((v) => v.id), 'normal');
      }
      if (!pageParam && cleanItems.length > 0) {
        setRefreshError(null);
        setCachedFeed(homeCacheKey, {
          items: cleanItems,
          nextPageToken: res.nextPageToken,
          hasMore: res.hasMore,
          updatedAt: Date.now(),
        });
      }
      return { ...res, items: cleanItems };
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

  const homeSubsChannelsQuery = useQuery({
    queryKey: ['home-subs-channels', user?.id],
    queryFn: () => api.getYouTubeSubscriptionsFeed({ page: 1, limit: 15 }),
    enabled: Boolean(user) && isSubsChip,
    staleTime: 3 * 60_000,
  });

  const videos = useMemo(() => {
    const pages = homeQuery.data?.pages || [];
    if (pages.length === 0) return [];
    const filterVisible = (items: VideoItem[] | undefined) => {
      const out: VideoItem[] = [];
      for (const v of items || []) {
        if (!v?.id || v.sourceType !== 'youtube') continue;
        // CRITICAL: Never allow Shorts or invalid videos in the normal Home Feed
        if (isShortVideo(v) || !isValidPlayableVideo(v)) continue;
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

  const sections = useMemo(
    () => (isMainFeedTab ? buildHomeFeedSections(videos, interestProfile) : null),
    [isMainFeedTab, videos, interestProfile]
  );

  const handleRetryHome = useCallback(() => {
    forceRefreshRef.current = true;
    void homeQuery.refetch();
  }, [homeQuery]);

  const handleRefreshHome = useCallback(
    async (opts?: { scrollToTop?: boolean }) => {
      if (isRefreshing) return;
      setIsRefreshing(true);
      // Track the currently visible batch so refresh fetches new unseen relevant videos
      // without resetting the user's personalization profile.
      const currentIds = videos.map((v) => v.id).filter(Boolean);
      if (currentIds.length > 0) {
        recordShownVideos(user?.id, currentIds, 'normal');
        excludeOnRefreshRef.current = currentIds;
      }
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
        const homeRes = await homeQuery.refetch();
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
    [isRefreshing, videos, user?.id, homeQuery, showToast, scrollKey]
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

      {!user && !authLoading && (
        <PublicAboutBanner onSignIn={() => void signInWithGoogle('/')} />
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
          </div>
        ) : homeQuery.isError && videos.length === 0 ? (
          <ErrorState
            message="Couldn't load videos. Tap to retry."
            onRetry={handleRetryHome}
            retrying={homeQuery.isFetching}
          />
        ) : videos.length === 0 ? (
          <EmptyState
            title="Build your personalized feed"
            description={
              interestProfile.hasSignals
                ? 'No new matching videos are available right now. Refresh or explore a topic above.'
                : 'Watch or like a few videos, or subscribe to creators to unlock personalized recommendations.'
            }
            action={
              <button
                type="button"
                onClick={() => void handleRefreshHome()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#0f0f0f] dark:bg-[#f1f1f1] text-white dark:text-[#0f0f0f] text-sm font-medium"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            }
          />
        ) : isMainFeedTab && sections ? (
          <div className="space-y-6 sm:space-y-8">
            {sections.continueWatching.length > 0 && (
              <section aria-label="Continue watching" className="space-y-2.5 sm:space-y-3">
                <div className="px-3 sm:px-0 flex items-center justify-between">
                  <h2 className="text-[16px] sm:text-[18px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
                    Continue watching
                  </h2>
                  <Link
                    to="/library?tab=history"
                    className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                  >
                    History
                  </Link>
                </div>
                <VideoGrid
                  videos={sections.continueWatching}
                  onSaveToPlaylist={handleSaveToPlaylist}
                  onDownload={handleOpenDownload}
                  onNotInterested={handleNotInterested}
                  onDontRecommendChannel={handleDontRecommendChannel}
                />
              </section>
            )}

            {sections.fromChannels.length > 0 && (
              <section aria-label="From channels you watch" className="space-y-2.5 sm:space-y-3">
                <div className="px-3 sm:px-0 flex items-center justify-between">
                  <h2 className="text-[16px] sm:text-[18px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
                    From channels you watch
                  </h2>
                </div>
                <VideoGrid
                  videos={sections.fromChannels}
                  onSaveToPlaylist={handleSaveToPlaylist}
                  onDownload={handleOpenDownload}
                  onNotInterested={handleNotInterested}
                  onDontRecommendChannel={handleDontRecommendChannel}
                />
              </section>
            )}

            {sections.becauseYouWatched && sections.becauseYouWatched.items.length > 0 && (
              <section aria-label="Because you watched" className="space-y-2.5 sm:space-y-3">
                <div className="px-3 sm:px-0">
                  <p className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">Because you watched</p>
                  <h2 className="text-[15px] sm:text-[17px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
                    {sections.becauseYouWatched.anchorTitle}
                  </h2>
                </div>
                <VideoGrid
                  videos={sections.becauseYouWatched.items}
                  onSaveToPlaylist={handleSaveToPlaylist}
                  onDownload={handleOpenDownload}
                  onNotInterested={handleNotInterested}
                  onDontRecommendChannel={handleDontRecommendChannel}
                />
              </section>
            )}

            {sections.basedOnLikes.length > 0 && (
              <section aria-label="Based on your liked videos" className="space-y-2.5 sm:space-y-3">
                <div className="px-3 sm:px-0 flex items-center justify-between">
                  <h2 className="text-[16px] sm:text-[18px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
                    Based on your liked videos
                  </h2>
                </div>
                <VideoGrid
                  videos={sections.basedOnLikes}
                  onSaveToPlaylist={handleSaveToPlaylist}
                  onDownload={handleOpenDownload}
                  onNotInterested={handleNotInterested}
                  onDontRecommendChannel={handleDontRecommendChannel}
                />
              </section>
            )}

            {sections.recommended.length > 0 && (
              <section aria-label="Recommended for you" className="space-y-2.5 sm:space-y-3">
                {(sections.continueWatching.length > 0 ||
                  sections.fromChannels.length > 0 ||
                  sections.basedOnLikes.length > 0 ||
                  Boolean(sections.becauseYouWatched)) && (
                  <div className="px-3 sm:px-0 flex items-center justify-between">
                    <h2 className="text-[16px] sm:text-[18px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
                      Recommended for you
                    </h2>
                    <button
                      type="button"
                      onClick={() => void handleRefreshHome()}
                      disabled={isRefreshing}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/20 text-xs font-medium disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  </div>
                )}
                <VideoGrid
                  videos={sections.recommended}
                  onSaveToPlaylist={handleSaveToPlaylist}
                  onDownload={handleOpenDownload}
                  onNotInterested={handleNotInterested}
                  onDontRecommendChannel={handleDontRecommendChannel}
                />
              </section>
            )}
          </div>
        ) : (
          <VideoGrid
            videos={videos}
            onSaveToPlaylist={handleSaveToPlaylist}
            onDownload={handleOpenDownload}
            onNotInterested={handleNotInterested}
            onDontRecommendChannel={handleDontRecommendChannel}
          />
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

      <PublicAboutFooter />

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
