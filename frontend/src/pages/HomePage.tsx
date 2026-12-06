import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Clock, Flame, Loader2, PlayCircle, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';

const DEFAULT_CATEGORIES = [
  'All',
  'Technology',
  'Education',
  'Gaming',
  'Music',
  'Entertainment',
  'Science',
  'Sports',
  'News',
  'Programming',
];

export function HomePage() {
  const { user } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [sortBy, setSortBy] = useState<'popular' | 'recent' | 'recommended'>('popular');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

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
    getNextPageParam: (lastPage) => lastPage.nextPageToken || undefined,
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

  const popularVideos = useMemo(() => {
    return [...videos].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 4);
  }, [videos]);

  const newVideos = useMemo(() => {
    return [...videos].sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()).slice(0, 4);
  }, [videos]);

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
    <div className="px-3 sm:px-6 py-2 sm:py-3 pb-24 md:pb-12">
      {/* Category & Discovery Sort Bar (YouTube-only) */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3 sticky top-14 z-20 bg-white dark:bg-[#0f0f0f] py-2 sm:py-2.5 border-b border-[#e5e5e5] dark:border-[#272727]">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3.5 min-h-[38px] py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors active:scale-95 ${
                selectedCategory === cat
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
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
            { id: 'recommended', label: 'For you' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSortBy(opt.id as 'popular' | 'recent' | 'recommended')}
              className={`px-3.5 min-h-[36px] py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors active:scale-95 ${
                sortBy === opt.id
                  ? 'bg-[#065fd4] text-white'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Continue Watching */}
      {user && selectedCategory === 'All' && continueWatching.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <PlayCircle className="w-4 h-4 text-[#065fd4]" />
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
      {user && selectedCategory === 'All' && recQuery.data && recQuery.data.items.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <Sparkles className="w-4 h-4 text-blue-500" />
            <h2 className="text-base font-bold">Recommended for you</h2>
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">• {recQuery.data.reason}</span>
          </div>
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-4 gap-4">
            {recQuery.data.items.slice(0, 4).map((video) => (
              <VideoCard key={`rec-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        </section>
      )}

      {/* Popular YouTube Discovery */}
      {selectedCategory === 'All' && popularVideos.length > 0 && (
        <section className="mt-5 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <Flame className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Popular on YouTube</h2>
          </div>
          <div className="grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-4 gap-4">
            {popularVideos.map((video) => (
              <VideoCard key={`pop-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        </section>
      )}

      {/* Main YouTube Video Grid */}
      <section className="mt-5">
        <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
          <h2 className="text-base font-bold">
            {selectedCategory === 'All' ? 'Discover YouTube videos' : `${selectedCategory} videos`}
          </h2>
          {newVideos.length > 0 && selectedCategory === 'All' && (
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
      {homeQuery.hasNextPage && (
        <div ref={sentinelRef} className="mt-10 flex justify-center">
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
