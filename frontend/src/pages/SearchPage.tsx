import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Clock, Loader2, Search, SearchX, SlidersHorizontal, X } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { PlaylistCard } from '../components/PlaylistCard';
import { ShortsShelf } from '../components/ShortsShelf';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { SearchListSkeleton } from '../components/LoadingSkeleton';
import { ErrorState } from '../components/ErrorState';
import { EmptyState } from '../components/EmptyState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import type { ChannelDetail, Playlist, VideoItem } from '../types';
import { decodeHtmlEntities, formatSubscribers } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useDeviceSettings } from '../utils/settings';

const POPULAR_TOPICS = ['Trending', 'Music', 'Gaming', 'Technology', 'Education', 'Programming', 'Science', 'News'];

export function SearchPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') || '';
  const category = searchParams.get('category') || 'All';
  const sort = searchParams.get('sort') || 'relevance';
  const duration = searchParams.get('duration') || 'all';
  const uploadDate = searchParams.get('uploadDate') || 'any';
  const searchType = searchParams.get('type') || 'all';
  const embeddable = searchParams.get('embeddable') === 'true';

  const [draftQuery, setDraftQuery] = useState(q);
  const [deviceSettings] = useDeviceSettings();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraftQuery(q);
  }, [q]);

  const searchHistoryQ = useQuery({
    queryKey: ['search-history', user?.id],
    queryFn: api.getSearchHistory,
    enabled: Boolean(user) && !q.trim(),
  });

  const deleteSearchItemMutation = useMutation({
    mutationFn: (idOrQ: string) => api.deleteSearchHistoryItem(idOrQ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['search-history'] });
      void qc.invalidateQueries({ queryKey: ['search-suggestions'] });
    },
  });

  const searchQuery = useInfiniteQuery({
    queryKey: ['yt-search', q, category, sort, duration, uploadDate, searchType, embeddable],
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
    setSearchParams(next);
  };

  const shortResults = useMemo(
    () => (searchType === 'all' ? videos.filter((v) => v.isShort || (v.durationSeconds > 0 && v.durationSeconds <= 65)) : []),
    [videos, searchType]
  );
  const longVideoResults = useMemo(() => {
    if (shortResults.length === 0) return videos;
    const shortIds = new Set(shortResults.map((s) => s.id));
    return videos.filter((v) => !shortIds.has(v.id));
  }, [videos, shortResults]);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftQuery.trim();
    if (!trimmed) return;
    const next = new URLSearchParams(searchParams);
    next.set('q', trimmed);
    setSearchParams(next);
  };

  if (!q.trim()) {
    const recents = searchHistoryQ.data?.items || [];
    return (
      <div className="max-w-3xl mx-auto px-3 sm:px-6 pt-2 pb-16 md:pb-12 space-y-5">
        {/* Inline YouTube Mobile Search Input Bar (48px matching m.youtube.com) */}
        <form onSubmit={submitSearch} className="md:hidden sticky top-0 pt-safe z-30 yt-frosted-header min-h-[48px] -mx-3 px-2 flex items-center gap-1.5 border-b border-black/[0.08] dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Back"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex-1 flex items-center h-8 px-3 rounded-full bg-[#f2f2f2] dark:bg-[#272727]">
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
              placeholder="Search YouTube"
              aria-label="Search TubePlus"
              className="flex-1 min-w-0 bg-transparent text-sm outline-none text-[#0f0f0f] dark:text-[#f1f1f1]"
            />
            {draftQuery && (
              <button
                type="button"
                onClick={() => setDraftQuery('')}
                aria-label="Clear search"
                className="w-8 h-8 -mr-2 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="submit"
            aria-label="Search"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <Search className="w-5 h-5" />
          </button>
        </form>

        <div className="py-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[#f2f2f2] dark:bg-[#272727] flex items-center justify-center mx-auto">
            <Search className="w-6 h-6 text-[#606060] dark:text-[#aaaaaa]" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold">Search TubePlus</h1>
            <p className="text-sm text-[#606060] dark:text-[#aaaaaa]">
              Find videos, Shorts, channels, and playlists or jump into a topic below.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {POPULAR_TOPICS.map((topic) => (
              <button
                key={topic}
                type="button"
                onClick={() => navigate(`/search?q=${encodeURIComponent(topic)}`)}
                className="px-4 py-2 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium transition-colors"
              >
                {topic}
              </button>
            ))}
          </div>
        </div>

        {recents.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#606060] dark:text-[#aaaaaa] px-2 mb-2">
              Recent searches
            </div>
            {recents.slice(0, 8).map((item) => (
              <div
                key={item.id}
                className="w-full min-h-[48px] px-2 rounded-xl flex items-center gap-2 hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b]"
              >
                <button
                  type="button"
                  onClick={() => navigate(`/search?q=${encodeURIComponent(item.query)}`)}
                  className="flex-1 min-h-[48px] flex items-center gap-3.5 text-left min-w-0"
                >
                  <Clock className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                  <span className="text-sm flex-1 truncate">{item.query}</span>
                </button>
                <button
                  type="button"
                  onClick={() => deleteSearchItemMutation.mutate(item.id || item.query)}
                  aria-label={`Remove search ${item.query}`}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:text-red-500 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-[1096px] mx-auto px-3 sm:px-6 pt-1 sm:py-4 pb-16 md:pb-12">
      {/* Single 48px Mobile Search Header (matches m.youtube.com mobile topbar) */}
      <form
        onSubmit={submitSearch}
        className="md:hidden sticky top-0 z-40 pt-safe h-12 -mx-3 px-2 yt-frosted-header flex items-center gap-1.5 mb-2 border-b border-black/[0.08] dark:border-white/[0.08]"
      >
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Back"
          className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex-1 flex items-center h-8 px-3 rounded-full bg-[#f2f2f2] dark:bg-[#272727] border border-transparent focus-within:border-[#3ea6ff]/50">
          <input
            type="text"
            inputMode="search"
            enterKeyHint="search"
            value={draftQuery}
            onChange={(e) => setDraftQuery(e.target.value)}
            placeholder="Search YouTube"
            aria-label="Search TubePlus"
            className="flex-1 min-w-0 bg-transparent text-sm outline-none text-[#0f0f0f] dark:text-[#f1f1f1]"
          />
          {draftQuery && (
            <button
              type="button"
              onClick={() => setDraftQuery('')}
              aria-label="Clear search"
              className="p-1 text-[#606060] dark:text-[#aaaaaa]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="submit"
          aria-label="Search"
          className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
        >
          <Search className="w-5 h-5" />
        </button>
      </form>

      {/* YouTube Search Filter Chips + Pinned Right-aligned Filters Button */}
      <div className="flex items-center gap-2 pb-3">
        <div role="tablist" aria-label="Search result filters" className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'reset', label: 'All', active: !hasActiveFilters },
            { id: 'shorts', label: 'Shorts', active: duration === 'short' },
            { id: 'today', label: 'Today', active: uploadDate === 'today' },
            { id: 'week', label: 'This week', active: uploadDate === 'week' },
            { id: 'date', label: 'Recently uploaded', active: sort === 'date' },
            { id: 'videos', label: 'Videos', active: searchType === 'video' },
            { id: 'channels', label: 'Channels', active: searchType === 'channel' },
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={chip.active}
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                if (chip.id === 'reset') {
                  clearFilters();
                  return;
                }
                if (chip.id === 'shorts') {
                  if (duration === 'short') next.delete('duration');
                  else next.set('duration', 'short');
                } else if (chip.id === 'today' || chip.id === 'week') {
                  if (uploadDate === chip.id) next.delete('uploadDate');
                  else next.set('uploadDate', chip.id);
                } else if (chip.id === 'date') {
                  if (sort === 'date') next.delete('sort');
                  else next.set('sort', 'date');
                } else if (chip.id === 'videos') {
                  if (searchType === 'video') next.delete('type');
                  else next.set('type', 'video');
                } else if (chip.id === 'channels') {
                  if (searchType === 'channel') next.delete('type');
                  else next.set('type', 'channel');
                }
                setSearchParams(next);
              }}
              className={`px-3 h-8 rounded-lg text-[14px] font-medium whitespace-nowrap transition-colors shrink-0 ${
                chip.active
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-label="Filters"
          onClick={() => setFiltersOpen((p) => !p)}
          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-8 rounded-full text-[13px] font-medium border border-black/[0.08] dark:border-white/[0.12] hover:bg-[#f2f2f2] dark:hover:bg-[#272727] ${
            hasActiveFilters ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]' : ''
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden sm:inline">Filters</span>
        </button>
      </div>

      {filtersOpen && (() => {
        const filterContent = (
          <div className="w-full max-h-[85dvh] overflow-y-auto rounded-t-[18px] bg-white dark:bg-[#212121] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl space-y-4 md:space-y-0 md:max-h-none md:overflow-visible md:rounded-none md:bg-transparent md:dark:bg-transparent md:p-0 md:py-4 md:shadow-none md:grid md:grid-cols-2 lg:grid-cols-4 md:gap-4 text-sm yt-sheet-enter md:animate-none">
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
                        ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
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
                  className="w-4 h-4 md:w-auto md:h-auto accent-[#065fd4] dark:accent-[#3ea6ff]"
                />
                <span>Embeddable videos only</span>
              </label>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-2 text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                >
                  Reset all filters
                </button>
              )}
            </div>
          </div>
        );
        const isMobileFilters = typeof window !== 'undefined' ? window.innerWidth < 768 : false;
        if (isMobileFilters) {
          const mobileSheet = (
            <div
              className="fixed inset-0 z-[80] flex items-end bg-black/60 yt-backdrop-enter"
              role="dialog"
              aria-modal="true"
              aria-label="Search filters"
              onClick={() => setFiltersOpen(false)}
            >
              <div className="w-full" onClick={(e) => e.stopPropagation()}>
                {filterContent}
              </div>
            </div>
          );
          return typeof document !== 'undefined' && document.body ? createPortal(mobileSheet, document.body) : mobileSheet;
        }
        return (
          <div
            role="dialog"
            aria-label="Search filters"
            className="border-b border-black/[0.08] dark:border-white/[0.08]"
          >
            {filterContent}
          </div>
        );
      })()}

      {/* Search Results (Videos First, then Channel, Shorts, Playlists — matching YouTube Search hierarchy) */}
      {searchQuery.isLoading ? (
        <SearchListSkeleton count={6} />
      ) : searchQuery.isError && videos.length === 0 && channels.length === 0 && playlists.length === 0 ? (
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
          description="Try broadening your keywords or resetting your filters."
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
      ) : (
        <div className="space-y-4 mt-1">
          {(() => {
            const orderedVideos = shortResults.length === 1 ? [...shortResults, ...longVideoResults] : longVideoResults;
            const visibleChannels = searchType === 'channel' ? channels : channels.slice(0, 1);
            const renderChannelCard = (ch: ChannelDetail) => (
              <Link
                key={ch.id}
                to={`/channel/${encodeURIComponent(ch.id)}`}
                className="flex items-center gap-4 sm:gap-6 py-3 sm:py-4 border-y border-black/[0.06] dark:border-white/[0.08] hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] -mx-3 px-3 sm:mx-0 sm:px-2 sm:rounded-xl transition-colors"
              >
                <div className="w-20 sm:w-[300px] lg:w-[360px] flex justify-center shrink-0">
                  <ChannelAvatar src={ch.avatarUrl} name={decodeHtmlEntities(ch.name)} size="xl" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[16px] sm:text-[18px] truncate text-[#0f0f0f] dark:text-[#f1f1f1]">
                    {decodeHtmlEntities(ch.name)}
                  </div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">
                    {ch.handle || 'Channel'} • {formatSubscribers(ch.subscribersCount, ch.hiddenSubscriberCount)}
                  </div>
                  {ch.description && (
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] line-clamp-2 mt-1.5">
                      {decodeHtmlEntities(ch.description)}
                    </div>
                  )}
                </div>
              </Link>
            );

            return (
              <>
                {orderedVideos.slice(0, 1).length > 0 && (
                  <div className="-mx-3 sm:mx-0">
                    {orderedVideos.slice(0, 1).map((video) => (
                      <VideoCard key={video.id} video={video} layout="row" eager onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
                    ))}
                  </div>
                )}
                {visibleChannels.map(renderChannelCard)}
                {shortResults.length >= 2 && <ShortsShelf videos={shortResults} title="Shorts" onDownload={setDownloadVideo} />}
                {playlists.length > 0 && (
                  <div className="py-2 border-y border-black/[0.06] dark:border-white/[0.08] flex flex-col gap-2">
                    {playlists.map((pl) => (
                      <PlaylistCard key={pl.id} playlist={pl} layout="row" />
                    ))}
                  </div>
                )}
                {orderedVideos.slice(1).length > 0 && (
                  <div className="-mx-3 sm:mx-0 flex flex-col gap-3.5 sm:gap-5">
                    {orderedVideos.slice(1).map((video, idx) => (
                      <VideoCard
                        key={video.id}
                        video={video}
                        layout="row"
                        eager={idx === 0}
                        onSaveToPlaylist={setPlaylistVideo}
                        onDownload={setDownloadVideo}
                      />
                    ))}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Load More & Infinite Scroll */}
      {searchQuery.isFetchNextPageError && (
        <div className="flex flex-col items-center gap-2 mt-6">
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load more search results.</p>
          <button
            type="button"
            onClick={() => void searchQuery.fetchNextPage()}
            className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
          >
            Retry
          </button>
        </div>
      )}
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
