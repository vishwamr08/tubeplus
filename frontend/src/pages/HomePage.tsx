import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Clock, Loader2, PlayCircle, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBar, type HomeSortOption } from '../components/CategoryBar';
import { VideoGrid } from '../components/VideoGrid';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SORT_KEY = 'tubeplus_home_sort';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const DEFAULT_CATEGORIES = [
  'All',
  'Trending',
  'Music',
  'Gaming',
  'Technology',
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

  const homeQuery = useInfiniteQuery({
    queryKey: ['home', selectedCategory, sortBy],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getHome({
        category: selectedCategory,
        sort: sortBy,
        pageToken: pageParam || undefined,
        limit: 20,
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
    enabled: Boolean(user) && selectedCategory === 'All' && sortBy === 'recommended',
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

      {sortBy === 'recommended' && (
        <div className="mt-3 px-3.5 py-2 rounded-xl bg-[#f2f2f2] dark:bg-[#1a1a1a] border border-[#e5e5e5] dark:border-[#2a2a2a] text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-[#ff0000] shrink-0" />
          <span>
            {user
              ? 'Personalized using your TubePlus watch history and interests.'
              : 'Sign in to personalize your For You feed based on your watch history.'}
          </span>
        </div>
      )}

      {user && selectedCategory === 'All' && continueWatching.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <PlayCircle className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Continue watching</h2>
          </div>
          <VideoGrid videos={continueWatching} onSaveToPlaylist={setPlaylistVideo} keyPrefix="cw" />
        </section>
      )}

      {user && selectedCategory === 'All' && historyItems.length > 0 && (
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
              ? sortBy === 'recent'
                ? 'Recent videos'
                : sortBy === 'recommended'
                ? 'For You'
                : 'Recommended'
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
