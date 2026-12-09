import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ListVideo, Loader2, Search, SearchX, SlidersHorizontal, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SearchListSkeleton } from '../components/LoadingSkeleton';
import { ErrorState } from '../components/ErrorState';
import { EmptyState } from '../components/EmptyState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { ChannelDetail, Playlist, VideoItem } from '../types';
import { formatSubscribers, resolveMediaUrl } from '../utils/format';
import { useDeviceSettings } from '../utils/settings';

const POPULAR_TOPICS = ['Trending', 'Music', 'Gaming', 'Technology', 'Education', 'Programming', 'Science', 'News'];

export function SearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') || '';
  const ai = searchParams.get('ai') === 'true';
  const category = searchParams.get('category') || 'All';
  const sort = searchParams.get('sort') || 'relevance';
  const duration = searchParams.get('duration') || 'all';
  const uploadDate = searchParams.get('uploadDate') || 'any';
  const searchType = searchParams.get('type') || 'all';
  const embeddable = searchParams.get('embeddable') === 'true';

  const [deviceSettings] = useDeviceSettings();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const searchQuery = useInfiniteQuery({
    queryKey: ['yt-search', q, category, sort, duration, uploadDate, searchType, embeddable, ai],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.searchYouTube({
        q,
        pageToken: pageParam || undefined,
        category,
        sort,
        duration,
        uploadDate,
        type: searchType,
        embeddable,
        ai,
        maxResults: 20,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken &&
      ((lastPage.items?.length ?? 0) > 0 ||
        (lastPage.channels?.length ?? 0) > 0 ||
        (lastPage.playlists?.length ?? 0) > 0)
        ? lastPage.nextPageToken
        : undefined,
    enabled: q.trim().length > 0,
  });

  useEffect(() => {
    if (deviceSettings.dataSaverEnabled) return;
    const el = sentinelRef.current;
    if (typeof IntersectionObserver === 'undefined' || !el || !searchQuery.hasNextPage || searchQuery.isFetchingNextPage) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && searchQuery.hasNextPage && !searchQuery.isFetchingNextPage) {
          void searchQuery.fetchNextPage();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [searchQuery.hasNextPage, searchQuery.isFetchingNextPage, searchQuery.fetchNextPage, deviceSettings.dataSaverEnabled]);

  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'All' || value === 'all' || value === 'any' || value === 'false') {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    setSearchParams(next);
  };

  const videos = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    for (const pg of searchQuery.data?.pages || []) {
      for (const v of pg.items || []) {
        if (v.sourceType !== 'youtube' || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  }, [searchQuery.data?.pages]);

  const channels = useMemo(() => {
    const seen = new Set<string>();
    const out: ChannelDetail[] = [];
    for (const pg of searchQuery.data?.pages || []) {
      for (const ch of pg.channels || []) {
        if (seen.has(ch.id)) continue;
        seen.add(ch.id);
        out.push(ch);
      }
    }
    return out;
  }, [searchQuery.data?.pages]);

  const playlists = useMemo(() => {
    const seen = new Set<string>();
    const out: Playlist[] = [];
    for (const pg of searchQuery.data?.pages || []) {
      for (const pl of pg.playlists || []) {
        if (seen.has(pl.id)) continue;
        seen.add(pl.id);
        out.push(pl);
      }
    }
    return out;
  }, [searchQuery.data?.pages]);

  const hasActiveFilters =
    category !== 'All' || sort !== 'relevance' || duration !== 'all' || uploadDate !== 'any' || searchType !== 'all' || embeddable;

  const clearFilters = () => {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    if (ai) next.set('ai', 'true');
    setSearchParams(next);
  };

  const firstPage = searchQuery.data?.pages?.[0];

  if (!q.trim()) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-14 text-center space-y-5">
        <div className="w-12 h-12 rounded-full bg-[#f2f2f2] dark:bg-[#272727] flex items-center justify-center mx-auto">
          <Search className="w-6 h-6 text-[#606060] dark:text-[#aaaaaa]" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-bold">Search TubePlus</h1>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa]">
            Find videos, channels, and playlists or jump into a popular topic below.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {POPULAR_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              onClick={() => navigate(`/search?q=${encodeURIComponent(topic)}`)}
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium transition-colors"
            >
              {topic}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 py-4 pb-24 md:pb-12">
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 pb-3 border-b border-[#e5e5e5] dark:border-[#303030]">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="text-sm text-[#606060] dark:text-[#aaaaaa]">
            Results for <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">"{q}"</strong>
          </span>
          {firstPage?.aiUsed && firstPage.enhancedQuery && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-blue-500/15 text-blue-600 dark:text-blue-400">
              <Sparkles className="w-3 h-3" />
              AI query: "{firstPage.enhancedQuery}"
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen((p) => !p)}
          className="flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span>Filters</span>
        </button>
      </div>

      {filtersOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/60 md:static md:inset-auto md:z-auto md:block md:bg-transparent md:border-b md:border-[#e5e5e5] md:dark:border-[#303030]"
          role="dialog"
          aria-modal="true"
          aria-label="Search filters"
        >
          <div className="w-full max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-white dark:bg-[#212121] p-4 pb-safe shadow-2xl space-y-4 md:space-y-0 md:max-h-none md:overflow-visible md:rounded-none md:bg-transparent md:dark:bg-transparent md:p-0 md:py-4 md:shadow-none md:grid md:grid-cols-2 lg:grid-cols-4 md:gap-4 text-sm">
            <div className="flex items-center justify-between pb-2 border-b border-[#e5e5e5] dark:border-[#3f3f3f] md:hidden">
              <span className="font-bold text-base">Search Filters</span>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="min-w-[44px] min-h-[44px] px-4 flex items-center justify-center rounded-full bg-[#f2f2f2] dark:bg-[#2f2f2f] text-sm font-medium"
              >
                Done
              </button>
            </div>

            <div>
              <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Type</div>
              <div className="flex flex-wrap gap-2 md:gap-1.5 mb-3">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'video', label: 'Videos' },
                  { id: 'channel', label: 'Channels' },
                  { id: 'playlist', label: 'Playlists' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateFilter('type', opt.id)}
                    className={`px-3 md:px-2.5 min-h-[36px] md:min-h-0 md:py-1 rounded-full text-xs font-medium md:font-normal ${
                      searchType === opt.id
                        ? 'bg-[#ff0000] text-white'
                        : 'bg-[#f2f2f2] dark:bg-[#2f2f2f] md:dark:bg-[#272727]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Category</div>
              <select
                value={category}
                onChange={(e) => updateFilter('category', e.target.value)}
                className="w-full min-h-[44px] md:min-h-0 px-3 py-2 rounded-xl md:rounded-lg bg-[#f2f2f2] dark:bg-[#2f2f2f] md:dark:bg-[#272727] text-sm md:text-xs outline-none"
              >
                {['All', 'Technology', 'Education', 'Gaming', 'Music', 'Entertainment', 'Science', 'Sports', 'News'].map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Sort by</div>
              <div className="flex flex-wrap gap-2 md:gap-1.5">
                {[
                  { id: 'relevance', label: 'Relevance' },
                  { id: 'date', label: 'Upload date' },
                  { id: 'viewCount', label: 'View count' },
                  { id: 'rating', label: 'Rating' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateFilter('sort', opt.id)}
                    className={`px-3.5 md:px-3 min-h-[40px] md:min-h-0 md:py-1 rounded-full text-xs font-medium md:font-normal ${
                      sort === opt.id
                        ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                        : 'bg-[#f2f2f2] dark:bg-[#2f2f2f] md:dark:bg-[#272727]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Duration</div>
              <div className="flex flex-wrap gap-2 md:gap-1.5">
                {[
                  { id: 'all', label: 'Any' },
                  { id: 'short', label: 'Under 4 min' },
                  { id: 'medium', label: '4–20 min' },
                  { id: 'long', label: 'Over 20 min' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateFilter('duration', opt.id)}
                    className={`px-3.5 md:px-3 min-h-[40px] md:min-h-0 md:py-1 rounded-full text-xs font-medium md:font-normal ${
                      duration === opt.id
                        ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                        : 'bg-[#f2f2f2] dark:bg-[#2f2f2f] md:dark:bg-[#272727]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Upload date</div>
              <select
                value={uploadDate}
                onChange={(e) => updateFilter('uploadDate', e.target.value)}
                className="w-full min-h-[44px] md:min-h-0 px-3 py-2 rounded-xl md:rounded-lg bg-[#f2f2f2] dark:bg-[#2f2f2f] md:dark:bg-[#272727] text-sm md:text-xs outline-none mb-3 md:mb-2"
              >
                <option value="any">Any time</option>
                <option value="hour">Last hour</option>
                <option value="today">Today</option>
                <option value="week">This week</option>
                <option value="month">This month</option>
                <option value="year">This year</option>
              </select>
              <label className="flex items-center gap-3 md:gap-2 min-h-[44px] md:min-h-0 text-sm md:text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={embeddable}
                  onChange={(e) => updateFilter('embeddable', e.target.checked ? 'true' : 'false')}
                  className="w-4 h-4 md:w-auto md:h-auto accent-[#ff0000]"
                />
                <span>Embeddable videos only</span>
              </label>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-2 text-xs font-medium text-[#ff0000] hover:underline"
                >
                  Reset all filters
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* YouTube Playlist Results */}
      {playlists.length > 0 && (
        <div className="py-4 border-b border-[#e5e5e5] dark:border-[#303030] grid grid-cols-1 sm:grid-cols-2 gap-3">
          {playlists.map((pl) => (
            <Link
              key={pl.id}
              to={`/playlists/${encodeURIComponent(pl.id)}`}
              className="flex items-center gap-3.5 p-2.5 rounded-xl border border-[#e5e5e5] dark:border-[#2a2a2a] hover:bg-[#f9f9f9] dark:hover:bg-[#1a1a1a]"
            >
              <div className="relative w-32 aspect-video rounded-lg overflow-hidden bg-[#222] shrink-0">
                {pl.thumbnailUrl ? (
                  <img src={resolveMediaUrl(pl.thumbnailUrl)} alt={pl.title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-white/60">
                    <ListVideo className="w-6 h-6" />
                  </div>
                )}
                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-medium flex items-center gap-1">
                  <ListVideo className="w-3 h-3" />
                  <span>Playlist</span>
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-medium text-sm line-clamp-2">{pl.title}</div>
                {pl.userId && (
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">{pl.userId}</div>
                )}
                <div className="text-[11px] text-[#888] mt-1">View full playlist →</div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* YouTube Channel Results */}
      {channels.length > 0 && (
        <div className="py-4 border-b border-[#e5e5e5] dark:border-[#303030] flex flex-col gap-3">
          {channels.map((ch) => (
            <Link
              key={ch.id}
              to={`/channel/${encodeURIComponent(ch.id)}`}
              className="flex items-center gap-4 p-2 rounded-xl hover:bg-[#f9f9f9] dark:hover:bg-[#1a1a1a]"
            >
              {ch.avatarUrl ? (
                <img
                  src={resolveMediaUrl(ch.avatarUrl)}
                  alt={ch.name}
                  className="w-16 h-16 rounded-full object-cover bg-[#272727]"
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-[#3ea6ff] text-white text-xl font-bold flex items-center justify-center">
                  {ch.name.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium text-base">{ch.name}</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                  {ch.handle || 'YouTube Channel'} • {formatSubscribers(ch.subscribersCount, ch.hiddenSubscriberCount)}
                </div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] line-clamp-1 mt-1">{ch.description}</div>
              </div>
              <span className="px-4 py-1.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium">
                View channel
              </span>
            </Link>
          ))}
        </div>
      )}

      {/* Search Results */}
      {searchQuery.isLoading ? (
        <SearchListSkeleton count={6} />
      ) : searchQuery.isError ? (
        <ErrorState
          title="Couldn't load search results"
          message={
            searchQuery.error instanceof Error
              ? searchQuery.error.message
              : "Couldn't load search results. Tap to retry."
          }
          onRetry={() => void searchQuery.refetch()}
          retrying={searchQuery.isFetching}
        />
      ) : videos.length === 0 && channels.length === 0 && playlists.length === 0 ? (
        <EmptyState
          icon={<SearchX className="w-6 h-6" />}
          title="No matching results found"
          description="Try broadening your keywords, resetting filters, or enabling the AI search toggle."
          action={
            hasActiveFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="px-4 py-2 rounded-full bg-[#ff0000] text-white text-xs font-medium"
              >
                Clear filters
              </button>
            ) : undefined
          }
        />
      ) : videos.length > 0 ? (
        <div className="flex flex-col gap-5 mt-5">
          {videos.map((video) => (
            <VideoCard key={video.id} video={video} layout="row" onSaveToPlaylist={setPlaylistVideo} />
          ))}
        </div>
      ) : null}

      {/* Load More & Infinite Scroll */}
      {searchQuery.hasNextPage && (
        <div ref={sentinelRef} className="flex justify-center mt-8">
          <button
            type="button"
            disabled={searchQuery.isFetchingNextPage}
            onClick={() => void searchQuery.fetchNextPage()}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
          >
            {searchQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{searchQuery.isFetchingNextPage ? 'Loading more results...' : 'Load More'}</span>
          </button>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
