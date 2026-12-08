import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Clock, Loader2, PlayCircle, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SORT_KEY = 'tubeplus_home_sort';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const DEFAULT_CATEGORIES = [
  'All',
  'Technology',
  'Education',
  'Gaming',
  'Entertainment',
  'Music',
  'Sports',
  'News',
  'Science',
  'Movies and trailers',
  'Live streams',
  'Programming',
];

export function HomePage() {
  const { user } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState(() => {
    try {
      return localStorage.getItem(HOME_CATEGORY_KEY) || 'All';
    } catch {
      return 'All';
    }
  });
  const [sortBy, setSortBy] = useState<'popular' | 'recent' | 'recommended'>(() => {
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
    try {
      localStorage.setItem(HOME_CATEGORY_KEY, cat);
    } catch {
      // ignore
    }
  };

  const handleSelectSort = (nextSort: 'popular' | 'recent' | 'recommended') => {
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

  const homeQuery = useInfiniteQuery({
    queryKey: ['home', selectedCategory, sortBy],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getHome({
        category: selectedCategory,
        sort: sortBy,
        pageToken: pageParam || undefined,
        limit: 16,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
  });

  const recQuery = useQuery({
    queryKey: ['recommendations', user?.id],
    queryFn: () => api.getRecommendations(),
    enabled: Boolean(user) && selectedCategory === 'All',
  });

  const historyQuery = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: Boolean(user) && selectedCategory === 'All',
  });

  useEffect(() => {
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
  }, [homeQuery.hasNextPage, homeQuery.isFetchingNextPage, homeQuery.fetchNextPage]);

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

  // Preserve & restore scroll position per category/sort when navigating back from WatchPage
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
      // ignore storage/scroll errors in tests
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

  const handleRetry = async () => {
    await Promise.allSettled([
      homeQuery.refetch(),
      categoriesQuery.isError ? categoriesQuery.refetch() : Promise.resolve(),
      user && recQuery.isError ? recQuery.refetch() : Promise.resolve(),
    ]);
  };

  const backendErrorMessage =
    (homeQuery.isError && homeQuery.error instanceof Error && homeQuery.error.message) ||
    'Unable to load videos from TubePlus backend. Ensure the Go backend server is running and reachable.';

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
      {/* Category & Discovery Sort Bar (YouTube-only) */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3 sticky top-14 z-20 bg-white dark:bg-[#0f0f0f] py-2 sm:py-2.5 border-b border-[#e5e5e5] dark:border-[#272727]">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => handleSelectCategory(cat)}
              className={`px-3.5 min-h-[38px] py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors active:scale-95 ${
                selectedCategory === cat
                  ? 'bg-[#ff0000] text-white'
                  : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0 overflow-x-auto no-scrollbar">
          {[
            { id: 'popular', label: 'Trending' },
            { id: 'recent', label: 'Recent' },
            { id: 'recommended', label: 'For You' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleSelectSort(opt.id as 'popular' | 'recent' | 'recommended')}
              className={`px-3.5 min-h-[36px] py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors active:scale-95 ${
                sortBy === opt.id
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void homeQuery.refetch()}
            disabled={homeQuery.isFetching}
            title="Refresh feed"
            aria-label="Refresh feed"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${homeQuery.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {sortBy === 'recommended' && (
        <div className="mt-3 px-3.5 py-2 rounded-xl bg-[#f2f2f2] dark:bg-[#1a1a1a] border border-[#e5e5e5] dark:border-[#2a2a2a] text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-[#ff0000] shrink-0" />
          <span>
            {user
              ? 'For You uses your TubePlus watch history and preferences (separate from YouTube’s proprietary recommendations).'
              : 'Sign in to personalize For You using your TubePlus watch history and preferred categories.'}
          </span>
        </div>
      )}

      {/* Continue Watching */}
      {user && selectedCategory === 'All' && continueWatching.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <PlayCircle className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Continue watching</h2>
          </div>
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-4 gap-4">
            {continueWatching.map((video) => (
              <VideoCard key={`cw-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        </section>
      )}

      {/* Recently Watched */}
      {user && selectedCategory === 'All' && historyItems.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
            <h2 className="text-base font-bold">Recently watched</h2>
          </div>
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-4 gap-4">
            {historyItems.slice(0, 4).map((video) => (
              <VideoCard key={`rw-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        </section>
      )}

      {/* TubePlus Personalized Recommendations (grounded on public YouTube catalog + user activity) */}
      {user && selectedCategory === 'All' && recQuery.data && recQuery.data.items.length > 0 && sortBy === 'recommended' && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <Sparkles className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Recommended for you (TubePlus)</h2>
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">• {recQuery.data.reason}</span>
          </div>
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-4 gap-4">
            {recQuery.data.items.slice(0, 4).map((video) => (
              <VideoCard key={`rec-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        </section>
      )}

      {/* Main YouTube Video Grid */}
      <section className="mt-5">
        <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
          <h2 className="text-base font-bold">
            {selectedCategory === 'All'
              ? sortBy === 'recent'
                ? 'Recent YouTube videos'
                : sortBy === 'recommended'
                ? 'For You on TubePlus'
                : 'Trending on YouTube'
              : `${selectedCategory} videos`}
          </h2>
          {videos.length > 0 && (
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              Powered by YouTube Data API v3
            </span>
          )}
        </div>

        {homeQuery.isLoading ? (
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6 sm:gap-y-8">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="animate-pulse">
                <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
                <div className="flex gap-3 mt-3">
                  <div className="w-9 h-9 rounded-full bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-[#e5e5e5] dark:bg-[#272727] rounded w-5/6" />
                    <div className="h-3 bg-[#e5e5e5] dark:bg-[#272727] rounded w-1/2" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : homeQuery.isError ? (
          <div className="py-16 text-center max-w-md mx-auto">
            <p className="text-base font-medium text-[#0f0f0f] dark:text-[#f1f1f1] mb-2">
              Unable to load videos from TubePlus backend. Ensure the Go backend server is running and reachable.
            </p>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mb-5 break-words">{backendErrorMessage}</p>
            <button
              type="button"
              disabled={homeQuery.isFetching}
              onClick={() => void handleRetry()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#065fd4] hover:bg-[#0556bf] disabled:opacity-60 text-white text-sm font-medium transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${homeQuery.isFetching ? 'animate-spin' : ''}`} />
              {homeQuery.isFetching ? 'Retrying...' : 'Retry'}
            </button>
          </div>
        ) : videos.length === 0 ? (
          <div className="py-16 text-center max-w-md mx-auto">
            <p className="text-base font-medium text-[#0f0f0f] dark:text-[#f1f1f1] mb-2">
              No YouTube videos available for this category right now.
            </p>
            <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-4">
              Try another category, refresh, or search directly using the YouTube search bar above.
            </p>
            <button
              type="button"
              onClick={() => void homeQuery.refetch()}
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium"
            >
              Refresh feed
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6 sm:gap-y-8">
            {videos.map((video) => (
              <VideoCard key={video.id} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        )}
      </section>

      {/* Load More & Infinite Scroll Sentinel */}
      {homeQuery.isFetchingNextPage && (
        <div className="mt-6 grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={`next-skel-${i}`} className="animate-pulse">
              <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
              <div className="flex gap-3 mt-3">
                <div className="w-9 h-9 rounded-full bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-[#e5e5e5] dark:bg-[#272727] rounded w-5/6" />
                  <div className="h-3 bg-[#e5e5e5] dark:bg-[#272727] rounded w-1/2" />
                </div>
              </div>
            </div>
          ))}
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
            <span>{homeQuery.isFetchingNextPage ? 'Loading more YouTube videos...' : 'Load More'}</span>
          </button>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
