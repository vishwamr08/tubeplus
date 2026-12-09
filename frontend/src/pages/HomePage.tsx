import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Clock, Flame, Loader2, PlayCircle, RefreshCw, Sparkles, ThumbsUp, Tv, Youtube } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBar, type HomeSortOption } from '../components/CategoryBar';
import { VideoGrid } from '../components/VideoGrid';
import { ShortsCard } from '../components/ShortsCard';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { openOAuthUrl } from '../native/capacitor';
import { useToast } from '../context/ToastContext';
import { useDeviceSettings } from '../utils/settings';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SORT_KEY = 'tubeplus_home_sort';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const SOURCE_LIMITS = {
  home: 30,
  subscriptions: 30,
  liked: 30,
  shorts: 20,
  recommendations: 10,
};

const DEFAULT_CATEGORIES = [
  'All',
  'For You',
  'Subscriptions',
  'Trending',
  'Music',
  'Technology',
  'Gaming',
  'Education',
  'Entertainment',
  'Sports',
  'News',
  'Science',
  'Movies and trailers',
  'Live streams',
  'Programming',
];

export function HomePage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCategory = searchParams.get('category');

  const [selectedCategory, setSelectedCategory] = useState(() => {
    if (urlCategory) return urlCategory;
    try {
      return localStorage.getItem(HOME_CATEGORY_KEY) || 'All';
    } catch {
      return 'All';
    }
  });

  useEffect(() => {
    if (urlCategory && urlCategory !== selectedCategory) {
      setSelectedCategory(urlCategory);
    }
  }, [urlCategory]);

  const [sortBy, setSortBy] = useState<HomeSortOption>(() => {
    try {
      const saved = localStorage.getItem(HOME_SORT_KEY);
      if (saved === 'recent' || saved === 'recommended') return saved;
      return 'popular';
    } catch {
      return 'popular';
    }
  });
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const pullStartYRef = useRef<number | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const restoredScrollRef = useRef<string>('');

  const handleSelectCategory = (cat: string) => {
    setSelectedCategory(cat);
    if (urlCategory) {
      const next = new URLSearchParams(searchParams);
      if (cat === 'All') next.delete('category');
      else next.set('category', cat);
      setSearchParams(next, { replace: true });
    }
    try {
      localStorage.setItem(HOME_CATEGORY_KEY, cat);
    } catch {
      // ignore
    }
  };

  const handleSelectSort = (nextSort: HomeSortOption) => {
    setSortBy(nextSort);
    try {
      localStorage.setItem(HOME_SORT_KEY, nextSort);
    } catch {
      // ignore
    }
  };

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: api.getCategories,
  });

  const homeLimit = deviceSettings.dataSaverEnabled ? 12 : SOURCE_LIMITS.home;

  const homeQuery = useInfiniteQuery({
    queryKey: ['home', user?.id ?? 'anon', selectedCategory, sortBy, homeLimit],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getHome({
        category: selectedCategory,
        sort: sortBy,
        pageToken: pageParam || undefined,
        limit: homeLimit,
      }),
    getNextPageParam: (lastPage) =>
      !lastPage.endOfFeed && lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0
        ? lastPage.nextPageToken
        : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
  });

  const isMainFeedTab = selectedCategory === 'All' || selectedCategory === 'For You';

  const ytSubFeedQuery = useQuery({
    queryKey: ['youtube-subscriptions-feed', user?.id, 'preview'],
    queryFn: () => api.getYouTubeSubscriptionsFeed({ page: 1, limit: SOURCE_LIMITS.subscriptions }),
    enabled: Boolean(user) && isMainFeedTab && homeQuery.isSuccess,
    staleTime: 5 * 60_000,
  });

  const shortsShelfQuery = useQuery({
    queryKey: ['home-shorts-shelf', user?.id ?? 'anon'],
    queryFn: () => api.getShorts({ limit: SOURCE_LIMITS.shorts }),
    enabled: isMainFeedTab && homeQuery.isSuccess,
    staleTime: 5 * 60_000,
  });

  const recQuery = useQuery({
    queryKey: ['recommendations', user?.id],
    queryFn: () => api.getRecommendations(),
    enabled: Boolean(user) && selectedCategory === 'All' && sortBy === 'recommended',
  });

  const historyQuery = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: Boolean(user) && isMainFeedTab,
  });

  useEffect(() => {
    if (deviceSettings.dataSaverEnabled) return;
    const el = sentinelRef.current;
    if (typeof IntersectionObserver === 'undefined' || !el || !homeQuery.hasNextPage || homeQuery.isFetchingNextPage) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && homeQuery.hasNextPage && !homeQuery.isFetchingNextPage) {
          void homeQuery.fetchNextPage();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [homeQuery.hasNextPage, homeQuery.isFetchingNextPage, homeQuery.fetchNextPage, deviceSettings.dataSaverEnabled]);

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const c of categoriesQuery.data?.items || []) {
      if (c.name && c.name !== 'All' && c.name !== 'Shorts' && c.name !== 'Documentary') set.add(c.name);
    }
    return Array.from(set);
  }, [categoriesQuery.data?.items]);

  const videos = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    for (const page of homeQuery.data?.pages || []) {
      for (const v of page.items || []) {
        if (v.sourceType !== 'youtube' || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  }, [homeQuery.data?.pages]);

  const scrollKey = `${HOME_SCROLL_PREFIX}${selectedCategory}:${sortBy}`;
  useEffect(() => {
    if (videos.length === 0 || restoredScrollRef.current === scrollKey) return;
    restoredScrollRef.current = scrollKey;
    try {
      const raw = sessionStorage.getItem(scrollKey);
      const y = raw ? Number(raw) : 0;
      if (y > 0 && typeof window.scrollTo === 'function') {
        requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
      }
    } catch {
      // ignore
    }
  }, [scrollKey, videos.length]);

  useEffect(() => {
    let timer: number | undefined;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          sessionStorage.setItem(scrollKey, String(Math.max(0, Math.round(window.scrollY))));
        } catch {
          // ignore
        }
      }, 120);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [scrollKey]);

  const historyItems = historyQuery.data?.items || [];
  const continueWatching = useMemo(
    () =>
      historyItems
        .filter((v) => (v.watchProgressSeconds || 0) > 0 && (v.durationSeconds === 0 || (v.watchProgressSeconds || 0) < v.durationSeconds - 5))
        .slice(0, 4),
    [historyItems]
  );

  const firstPage = homeQuery.data?.pages?.[0];
  const isPersonalizedFeed = Boolean(firstPage?.personalized);

  const ytLikedShelfQuery = useQuery({
    queryKey: ['youtube-liked', user?.id, 'shelf'],
    queryFn: () => api.getYouTubeLikedVideos({ limit: SOURCE_LIMITS.liked }),
    enabled: Boolean(user) && isMainFeedTab && homeQuery.isSuccess,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const subPreviewItems = ytSubFeedQuery.data?.connected ? ytSubFeedQuery.data.items.slice(0, 6) : [];
  const ytLikedPreviewItems = ytLikedShelfQuery.data?.connected ? (ytLikedShelfQuery.data.items || []).slice(0, 6) : [];
  const shortsShelfItems = useMemo(() => {
    const items = shortsShelfQuery.data?.items || [];
    const seen = new Set<string>();
    return items.filter((v) => {
      if (v.sourceType !== 'youtube' || seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    }).slice(0, 12);
  }, [shortsShelfQuery.data?.items]);

  const handleConnectYouTube = async () => {
    try {
      const res = await api.getYouTubeConnectUrl();
      if (!res.enabled || !res.authUrl) {
        showToast(res.error || 'YouTube account connection is currently unavailable.');
        return;
      }
      await openOAuthUrl(res.authUrl);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start YouTube connection');
    }
  };

  const handleRetry = async () => {
    await Promise.allSettled([
      homeQuery.refetch(),
      categoriesQuery.isError ? categoriesQuery.refetch() : Promise.resolve(),
      user && recQuery.isError ? recQuery.refetch() : Promise.resolve(),
    ]);
  };

  const rawErr = homeQuery.error instanceof Error ? homeQuery.error.message : '';
  const friendlyErrorMessage = rawErr.toLowerCase().includes('available soon')
    ? rawErr
    : "Couldn't load videos. Tap to retry.";

  return (
    <div
      className="px-3 sm:px-6 py-2 sm:py-3 pb-24 md:pb-12"
      onTouchStart={(e) => {
        if (window.scrollY <= 2 && !homeQuery.isFetching) {
          pullStartYRef.current = e.touches[0]?.clientY ?? null;
        } else {
          pullStartYRef.current = null;
        }
      }}
      onTouchMove={(e) => {
        if (pullStartYRef.current === null || window.scrollY > 2) return;
        const curY = e.touches[0]?.clientY ?? pullStartYRef.current;
        const dy = curY - pullStartYRef.current;
        if (dy > 10) {
          setPullDistance(Math.min(84, Math.round(dy * 0.5)));
        }
      }}
      onTouchEnd={() => {
        if (pullDistance >= 56 && !homeQuery.isFetching) {
          void homeQuery.refetch();
        }
        pullStartYRef.current = null;
        setPullDistance(0);
      }}
    >
      {pullDistance > 0 && (
        <div
          className="flex items-center justify-center text-xs text-[#606060] dark:text-[#aaaaaa] overflow-hidden transition-all"
          style={{ height: `${Math.min(44, pullDistance)}px` }}
        >
          <RefreshCw className={`w-3.5 h-3.5 mr-2 ${pullDistance >= 56 ? 'text-[#ff0000] animate-spin' : ''}`} />
          <span>{pullDistance >= 56 ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      <CategoryBar
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
        sortBy={sortBy}
        onSelectSort={handleSelectSort}
        onRefresh={() => void homeQuery.refetch()}
        refreshing={homeQuery.isFetching}
      />

      {isPersonalizedFeed ? (
        <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-blue-600/10 border border-blue-500/25 text-xs text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className="w-3.5 h-3.5 text-[#ff0000] shrink-0" />
            <span>
              Personalized For You
              {firstPage?.channelTitle ? ` • Connected as ${firstPage.channelTitle}` : ''}
            </span>
            {firstPage?.feedBreakdown && (
              <span className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                ({firstPage.feedBreakdown.subscriptions ?? 0} subscriptions •{' '}
                {firstPage.feedBreakdown.liked_related ?? 0} liked-inspired •{' '}
                {firstPage.feedBreakdown.discovery ?? 0} trending)
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Link to="/subscriptions" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Subscriptions
            </Link>
            <Link to="/liked" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Liked Videos
            </Link>
          </div>
        </div>
      ) : user && ytSubFeedQuery.data && !ytSubFeedQuery.data.connected && isMainFeedTab ? (
        <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-[#f2f2f2] dark:bg-[#1a1a1a] border border-[#e5e5e5] dark:border-[#2a2a2a] text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Youtube className="w-4 h-4 text-[#ff0000] shrink-0" />
            <span>Generic discovery mode — connect your YouTube account to load your subscriptions and personalized feed.</span>
          </div>
          <button
            type="button"
            onClick={() => void handleConnectYouTube()}
            className="px-3.5 py-1.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium hover:opacity-90 shrink-0"
          >
            Connect YouTube Account
          </button>
        </div>
      ) : sortBy === 'recommended' ? (
        <div className="mt-3 px-3.5 py-2 rounded-xl bg-[#f2f2f2] dark:bg-[#1a1a1a] border border-[#e5e5e5] dark:border-[#2a2a2a] text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-[#ff0000] shrink-0" />
          <span>
            {user
              ? 'Personalized using your TubePlus watch history and interests.'
              : 'Sign in and connect your YouTube account to personalize your For You feed.'}
          </span>
        </div>
      ) : null}

      {user && isMainFeedTab && subPreviewItems.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Tv className="w-4 h-4 text-[#ff0000]" />
              <h2 className="text-base font-bold">From your YouTube subscriptions</h2>
            </div>
            <Link to="/subscriptions" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              See all
            </Link>
          </div>
          <VideoGrid videos={subPreviewItems} onSaveToPlaylist={setPlaylistVideo} keyPrefix="subprev" />
        </section>
      )}

      {user && isMainFeedTab && ytLikedPreviewItems.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <ThumbsUp className="w-4 h-4 text-[#ff0000]" />
              <h2 className="text-base font-bold">Liked on YouTube</h2>
            </div>
            <Link to="/liked" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              See all
            </Link>
          </div>
          <VideoGrid videos={ytLikedPreviewItems} onSaveToPlaylist={setPlaylistVideo} keyPrefix="ytliked" />
        </section>
      )}

      {isMainFeedTab && shortsShelfItems.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#ff0000]" />
              <h2 className="text-base font-bold">Shorts</h2>
            </div>
            <Link to="/shorts" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Watch Shorts
            </Link>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar">
            {shortsShelfItems.map((s) => (
              <ShortsCard key={s.id} video={s} />
            ))}
          </div>
        </section>
      )}

      {user && isMainFeedTab && continueWatching.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <PlayCircle className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Continue watching</h2>
          </div>
          <VideoGrid videos={continueWatching} onSaveToPlaylist={setPlaylistVideo} keyPrefix="cw" />
        </section>
      )}

      {user && isMainFeedTab && historyItems.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
            <h2 className="text-base font-bold">Recently watched</h2>
          </div>
          <VideoGrid videos={historyItems.slice(0, 4)} onSaveToPlaylist={setPlaylistVideo} keyPrefix="rw" />
        </section>
      )}

      {user && selectedCategory === 'All' && recQuery.data && recQuery.data.items.length > 0 && sortBy === 'recommended' && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <Sparkles className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Recommended for you</h2>
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">• {recQuery.data.reason}</span>
          </div>
          <VideoGrid videos={recQuery.data.items.slice(0, 4)} onSaveToPlaylist={setPlaylistVideo} keyPrefix="rec" />
        </section>
      )}

      <section className="mt-5">
        <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
          <h2 className="text-base font-bold">
            {selectedCategory === 'All'
              ? isPersonalizedFeed || sortBy === 'recommended'
                ? 'For You'
                : sortBy === 'recent'
                ? 'Recent videos'
                : 'Recommended'
              : selectedCategory === 'For You'
              ? 'For You'
              : selectedCategory === 'Trending'
              ? 'Trending'
              : `${selectedCategory}`}
          </h2>
        </div>

        {homeQuery.isLoading ? (
          <VideoGridSkeleton count={12} />
        ) : homeQuery.isError ? (
          <ErrorState
            title="Unable to load videos"
            message={friendlyErrorMessage}
            onRetry={() => void handleRetry()}
            retrying={homeQuery.isFetching}
          />
        ) : videos.length === 0 ? (
          <EmptyState
            title="No videos available right now"
            description="Try another category, refresh the feed, or search for topics above."
            action={
              <button
                type="button"
                onClick={() => void homeQuery.refetch()}
                className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium"
              >
                Refresh feed
              </button>
            }
          />
        ) : (
          <VideoGrid videos={videos} onSaveToPlaylist={setPlaylistVideo} />
        )}
      </section>

      {homeQuery.isFetchingNextPage && (
        <div className="mt-6">
          <VideoGridSkeleton count={4} />
        </div>
      )}

      {homeQuery.hasNextPage && (
        <div ref={sentinelRef} className="mt-8 flex justify-center">
          <button
            type="button"
            disabled={homeQuery.isFetchingNextPage}
            onClick={() => void homeQuery.fetchNextPage()}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
          >
            {homeQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{homeQuery.isFetchingNextPage ? 'Loading more videos...' : 'Load More'}</span>
          </button>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
