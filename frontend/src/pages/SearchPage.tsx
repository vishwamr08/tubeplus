import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { formatSubscribers, resolveMediaUrl } from '../utils/format';

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') || '';
  const ai = searchParams.get('ai') === 'true';
  const [source, setSource] = useState(searchParams.get('source') || 'all');
  const [category, setCategory] = useState(searchParams.get('category') || 'All');
  const [sort, setSort] = useState(searchParams.get('sort') || 'relevance');
  const [duration, setDuration] = useState(searchParams.get('duration') || 'all');
  const [page, setPage] = useState(1);
  const [tokenStack, setTokenStack] = useState<string[]>(['']);
  const pageToken = tokenStack[tokenStack.length - 1] || '';
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);

  useEffect(() => {
    setSource(searchParams.get('source') || 'all');
    setCategory(searchParams.get('category') || 'All');
    setSort(searchParams.get('sort') || 'relevance');
    setDuration(searchParams.get('duration') || 'all');
    setPage(1);
    setTokenStack(['']);
  }, [q, ai, searchParams]);

  const searchQuery = useQuery({
    queryKey: ['search', q, source, category, sort, duration, ai, page, pageToken],
    queryFn: () =>
      source === 'youtube' && !ai
        ? api.searchYouTube({ q, pageToken, category })
        : api.search({ q, source, category, sort, duration, pageToken, ai, page }),
    enabled: q.trim().length > 0,
  });

  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    next.set(key, value);
    setSearchParams(next);
    setPage(1);
    setTokenStack(['']);
  };

  if (!q.trim()) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center text-[#606060] dark:text-[#aaaaaa]">
        Enter a search term in the bar above to discover videos across TubePlus, YouTube, PeerTube, Internet Archive, and Wikimedia Commons.
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#e5e5e5] dark:border-[#303030]">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-[#606060] dark:text-[#aaaaaa]">
            Results for <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">"{q}"</strong>
          </span>
          {searchQuery.data?.aiUsed && searchQuery.data.enhancedQuery && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-blue-500/15 text-blue-600 dark:text-blue-400">
              <Sparkles className="w-3 h-3" />
              AI query: "{searchQuery.data.enhancedQuery}"
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen((p) => !p)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span>Filters</span>
        </button>
      </div>

      {filtersOpen && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 py-4 border-b border-[#e5e5e5] dark:border-[#303030] text-sm">
          <div>
            <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Source</div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'All' },
                { id: 'own', label: 'TubePlus' },
                { id: 'youtube', label: 'YouTube' },
                { id: 'peertube', label: 'PeerTube' },
                { id: 'archive', label: 'Internet Archive' },
                { id: 'wikimedia', label: 'Wikimedia' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSource(opt.id);
                    updateFilter('source', opt.id);
                  }}
                  className={`px-3 py-1 rounded-full text-xs ${
                    source === opt.id
                      ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                      : 'bg-[#f2f2f2] dark:bg-[#272727]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Category</div>
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                updateFilter('category', e.target.value);
              }}
              className="w-full px-3 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs outline-none"
            >
              {['All', 'Music', 'Education', 'Technology', 'Gaming', 'Entertainment', 'Programming', 'Science', 'Documentary'].map(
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
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'relevance', label: 'Relevance' },
                { id: 'date', label: 'Upload date' },
                { id: 'views', label: 'View count' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSort(opt.id);
                    updateFilter('sort', opt.id);
                  }}
                  className={`px-3 py-1 rounded-full text-xs ${
                    sort === opt.id
                      ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                      : 'bg-[#f2f2f2] dark:bg-[#272727]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium uppercase text-[#606060] dark:text-[#aaaaaa] mb-2">Duration</div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'Any' },
                { id: 'short', label: 'Under 4 min' },
                { id: 'medium', label: '4–20 min' },
                { id: 'long', label: 'Over 20 min' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setDuration(opt.id);
                    updateFilter('duration', opt.id);
                  }}
                  className={`px-3 py-1 rounded-full text-xs ${
                    duration === opt.id
                      ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                      : 'bg-[#f2f2f2] dark:bg-[#272727]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Channel Results */}
      {searchQuery.data?.channels && searchQuery.data.channels.length > 0 && (
        <div className="py-4 border-b border-[#e5e5e5] dark:border-[#303030] flex flex-col gap-3">
          {searchQuery.data.channels.map((ch) => (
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
                  {ch.handle} • {formatSubscribers(ch.subscribersCount)}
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

      {/* Video Results */}
      {searchQuery.isLoading ? (
        <div className="flex flex-col gap-4 mt-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex flex-col sm:flex-row gap-4 animate-pulse">
              <div className="w-full sm:w-[360px] aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
              <div className="flex-1 space-y-2.5 py-2">
                <div className="h-5 bg-[#e5e5e5] dark:bg-[#272727] rounded w-3/4" />
                <div className="h-3 bg-[#e5e5e5] dark:bg-[#272727] rounded w-1/3" />
                <div className="h-4 bg-[#e5e5e5] dark:bg-[#272727] rounded w-5/6" />
              </div>
            </div>
          ))}
        </div>
      ) : searchQuery.isError ? (
        <div className="py-16 text-center max-w-md mx-auto">
          <p className="text-base font-medium mb-2">Unable to load search results</p>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-4">
            {searchQuery.error instanceof Error
              ? searchQuery.error.message
              : 'Search request failed. Check backend connectivity or API configuration.'}
          </p>
          <button
            type="button"
            disabled={searchQuery.isFetching}
            onClick={() => void searchQuery.refetch()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#065fd4] hover:bg-[#0556bf] disabled:opacity-60 text-white text-sm font-medium"
          >
            <RefreshCw className={`w-4 h-4 ${searchQuery.isFetching ? 'animate-spin' : ''}`} />
            {searchQuery.isFetching ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      ) : searchQuery.data?.items.length === 0 ? (
        <div className="py-16 text-center text-[#606060] dark:text-[#aaaaaa]">
          No matching videos found. Try enabling the AI search toggle or broadening your filters.
        </div>
      ) : (
        <div className="flex flex-col gap-5 mt-5">
          {searchQuery.data?.items.map((video) => (
            <VideoCard key={video.id} video={video} layout="row" onSaveToPlaylist={setPlaylistVideo} />
          ))}
        </div>
      )}

      {/* Pagination */}
      {(page > 1 || searchQuery.data?.hasMore) && (
        <div className="flex justify-center gap-3 mt-8">
          {page > 1 && (
            <button
              type="button"
              onClick={() => {
                setPage((p) => Math.max(1, p - 1));
                setTokenStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : ['']));
              }}
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium"
            >
              Previous
            </button>
          )}
          {searchQuery.data?.hasMore && (
            <button
              type="button"
              onClick={() => {
                const nextTok = searchQuery.data?.nextPageToken || '';
                if (nextTok) {
                  setTokenStack((prev) => [...prev, nextTok]);
                }
                setPage((p) => p + 1);
              }}
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium"
            >
              Next page
            </button>
          )}
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
