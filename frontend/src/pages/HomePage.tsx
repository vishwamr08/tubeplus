import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, Flame, PlayCircle, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';

const DEFAULT_CATEGORIES = [
  'All',
  'Music',
  'Education',
  'Technology',
  'Gaming',
  'Entertainment',
  'Programming',
  'Science',
  'Documentary',
];

export function HomePage() {
  const { user } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedSource, setSelectedSource] = useState('all');
  const [page, setPage] = useState(1);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: api.getCategories,
  });

  const homeQuery = useQuery({
    queryKey: ['home', selectedCategory, selectedSource, page],
    queryFn: () =>
      api.getHome({
        category: selectedCategory,
        source: selectedSource,
        page,
        limit: 16,
      }),
  });

  const recQuery = useQuery({
    queryKey: ['recommendations', user?.id],
    queryFn: () => api.getRecommendations(),
    enabled: Boolean(user) && selectedCategory === 'All' && page === 1,
  });

  const historyQuery = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: Boolean(user) && selectedCategory === 'All' && selectedSource === 'all' && page === 1,
  });

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const c of categoriesQuery.data?.items || []) {
      if (c.name && c.name !== 'All' && c.name !== 'Shorts') set.add(c.name);
    }
    return Array.from(set);
  }, [categoriesQuery.data?.items]);

  const videos = homeQuery.data?.items || [];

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

  return (
    <div className="px-4 sm:px-6 pb-10">
      {/* Sticky Category Chips Bar */}
      <div className="sticky top-14 z-20 bg-white/95 dark:bg-[#0f0f0f]/95 backdrop-blur py-3 -mx-4 sm:-mx-6 px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar">
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <select
          value={selectedSource}
          onChange={(e) => {
            setSelectedSource(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by content source"
          className="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] border border-transparent focus:border-[#ccc] outline-none"
        >
          <option value="all">All sources</option>
          <option value="own">TubePlus Library</option>
          <option value="peertube">PeerTube</option>
          <option value="archive">Internet Archive</option>
          <option value="wikimedia">Wikimedia Commons</option>
          <option value="youtube">YouTube</option>
        </select>
      </div>

      {/* Continue Watching & Recently Watched */}
      {user && continueWatching.length > 0 && selectedCategory === 'All' && selectedSource === 'all' && page === 1 && (
        <section className="mb-8 mt-2">
          <div className="flex items-center gap-2 mb-3">
            <PlayCircle className="w-4 h-4 text-emerald-500" />
            <h2 className="text-base font-bold">Continue watching</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {continueWatching.map((video) => (
              <VideoCard key={`cw-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
          <hr className="mt-8 border-[#e5e5e5] dark:border-[#303030]" />
        </section>
      )}

      {user && continueWatching.length === 0 && historyItems.length > 0 && selectedCategory === 'All' && selectedSource === 'all' && page === 1 && (
        <section className="mb-8 mt-2">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-blue-500" />
            <h2 className="text-base font-bold">Recently watched</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {historyItems.slice(0, 4).map((video) => (
              <VideoCard key={`rw-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
          <hr className="mt-8 border-[#e5e5e5] dark:border-[#303030]" />
        </section>
      )}

      {/* Personalized TubePlus Recommendations */}
      {user && recQuery.data && recQuery.data.items.length > 0 && selectedCategory === 'All' && page === 1 && (
        <section className="mb-8 mt-2">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles className="w-4 h-4 text-blue-500" />
            <h2 className="text-base font-bold">Recommended for you</h2>
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">{recQuery.data.reason}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {recQuery.data.items.slice(0, 4).map((video) => (
              <VideoCard key={`rec-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
          <hr className="mt-8 border-[#e5e5e5] dark:border-[#303030]" />
        </section>
      )}

      {/* Trending & Popular strip */}
      {selectedCategory === 'All' && selectedSource === 'all' && page === 1 && popularVideos.length > 0 && (
        <section className="mb-8 mt-2">
          <div className="flex items-center gap-2 mb-3">
            <Flame className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Trending & Popular across authorised sources</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {popularVideos.map((video) => (
              <VideoCard key={`trend-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
          <hr className="mt-8 border-[#e5e5e5] dark:border-[#303030]" />
        </section>
      )}

      {/* New videos strip */}
      {selectedCategory === 'All' && selectedSource === 'all' && page === 1 && newVideos.length > 0 && (
        <section className="mb-8 mt-2">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-bold">New videos</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {newVideos.map((video) => (
              <VideoCard key={`new-${video.id}`} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
          <hr className="mt-8 border-[#e5e5e5] dark:border-[#303030]" />
        </section>
      )}

      {/* Main / Primary Video Grid */}
      <div className="flex items-center justify-between mb-3 mt-2">
        <h2 className="text-base font-bold">
          {selectedCategory === 'All' ? 'Recently added & TubePlus primary library' : selectedCategory}
        </h2>
      </div>

      {homeQuery.isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8 mt-2">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div key={idx} className="animate-pulse">
              <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
              <div className="flex gap-3 mt-3">
                <div className="w-9 h-9 rounded-full bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-[#e5e5e5] dark:bg-[#272727] rounded w-11/12" />
                  <div className="h-3 bg-[#e5e5e5] dark:bg-[#272727] rounded w-2/3" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : homeQuery.isError ? (
        <div className="py-16 text-center max-w-md mx-auto">
          <p className="text-base font-medium mb-2">Unable to load videos from TubePlus backend</p>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-2">
            Ensure the Go backend server is running and reachable.
          </p>
          {homeQuery.error instanceof Error && homeQuery.error.message && (
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] bg-[#f2f2f2] dark:bg-[#1f1f1f] rounded-lg px-3 py-2 mb-4 break-words">
              {homeQuery.error.message}
            </p>
          )}
          <button
            type="button"
            disabled={homeQuery.isFetching}
            onClick={() => void handleRetry()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#065fd4] hover:bg-[#0556bf] disabled:opacity-60 text-white text-sm font-medium transition-opacity"
          >
            <RefreshCw className={`w-4 h-4 ${homeQuery.isFetching ? 'animate-spin' : ''}`} />
            {homeQuery.isFetching ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      ) : videos.length === 0 ? (
        <div className="py-16 text-center text-[#606060] dark:text-[#aaaaaa]">
          <p>No videos found for this filter. Try another category or upload a video.</p>
          {(selectedCategory !== 'All' || selectedSource !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('All');
                setSelectedSource('all');
                setPage(1);
              }}
              className="mt-4 px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-[#0f0f0f] dark:text-[#f1f1f1] text-sm font-medium"
            >
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8 mt-2">
            {videos.map((video) => (
              <VideoCard key={video.id} video={video} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>

          <div className="flex items-center justify-center gap-3 mt-10">
            {page > 1 && (
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium"
              >
                Previous
              </button>
            )}
            {homeQuery.data?.hasMore && (
              <button
                type="button"
                onClick={() => setPage((p) => p + 1)}
                className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium"
              >
                Load more videos
              </button>
            )}
          </div>
        </>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
