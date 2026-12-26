import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { LayoutGrid, Loader2, RefreshCw, Search, ShieldCheck, Video as VideoIcon } from 'lucide-react';
import { api } from '../api/client';
import { VideoGrid } from '../components/VideoGrid';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { SubscriptionChannel } from '../components/SubscriptionChannel';
import { EmptyState } from '../components/EmptyState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import type { ChannelDetail, VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { isShortVideo, isValidPlayableVideo } from '../utils/recommendations';

type SubSortOption = 'relevance' | 'alphabetical' | 'recent';
type SubTabOption = 'videos' | 'channels';

export function SubscriptionsPage({ isTabActive = true }: { isTabActive?: boolean } = {}) {
  const { user, openAuthModal, signInWithGoogle, signingInWithGoogle } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [subSort, setSubSort] = useState<SubSortOption>('relevance');
  const [activeTab, setActiveTab] = useState<SubTabOption>('videos');
  const [extraChannels, setExtraChannels] = useState<ChannelDetail[]>([]);
  const [extraSubToken, setExtraSubToken] = useState<string>('');
  const [loadingMoreChannels, setLoadingMoreChannels] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const channelsSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 280);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setExtraChannels([]);
    setExtraSubToken('');
  }, [user?.id, subSort, refreshNonce]);

  const ytSubFeedQuery = useInfiniteQuery({
    queryKey: ['youtube-subscriptions-feed', user?.id, selectedChannelId, debouncedQuery, subSort, refreshNonce],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.getYouTubeSubscriptionsFeed({
        channelId: selectedChannelId || undefined,
        q: debouncedQuery || undefined,
        page: pageParam,
        limit: 20,
        subSort,
        refresh: refreshNonce > 0 && pageParam === 1,
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    placeholderData: (prev) => prev,
    enabled: Boolean(user),
    staleTime: 3 * 60_000,
  });

  const subsQuery = useQuery({
    queryKey: ['subscriptions', user?.id],
    queryFn: () => api.getSubscriptions(),
    enabled: Boolean(user),
  });

  const firstPage = ytSubFeedQuery.data?.pages?.[0];
  const ytConnected = Boolean(firstPage?.connected);
  const ytChannels = useMemo(() => {
    const seen = new Set<string>();
    const merged: ChannelDetail[] = [];
    for (const ch of [...(firstPage?.channels || []), ...extraChannels]) {
      if (ch.id && !seen.has(ch.id)) {
        seen.add(ch.id);
        merged.push(ch);
      }
    }
    return merged;
  }, [firstPage?.channels, extraChannels]);

  const totalYtChannels = Math.max(firstPage?.totalChannels ?? 0, ytChannels.length);
  const nextSubPageToken = extraChannels.length > 0 ? extraSubToken : firstPage?.nextSubPageToken || '';
  const hasMoreChannels = Boolean(nextSubPageToken);
  const reconnectNeeded = Boolean(firstPage?.reconnectNeeded);
  const hasNextFeedPage = ytSubFeedQuery.hasNextPage;
  const isFetchingNextFeedPage = ytSubFeedQuery.isFetchingNextPage;
  const fetchNextFeedPage = ytSubFeedQuery.fetchNextPage;

  useEffect(() => {
    if (activeTab !== 'videos') return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextFeedPage && !isFetchingNextFeedPage) {
          void fetchNextFeedPage();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeTab, hasNextFeedPage, isFetchingNextFeedPage, fetchNextFeedPage]);

  useEffect(() => {
    if (activeTab !== 'channels' || !hasMoreChannels || loadingMoreChannels) return;
    const node = channelsSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMoreChannels && !loadingMoreChannels) {
          void handleLoadMoreChannels();
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeTab, hasMoreChannels, loadingMoreChannels, nextSubPageToken]);

  const wasTabActiveRef = useRef(isTabActive);

  useEffect(() => {
    const becameActive = isTabActive && !wasTabActiveRef.current;
    wasTabActiveRef.current = isTabActive;
    if (becameActive && user && ytSubFeedQuery.isStale) {
      void ytSubFeedQuery.refetch();
      void subsQuery.refetch();
    }
  }, [isTabActive, user, ytSubFeedQuery, subsQuery]);

  const ytVideos = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    const now = Date.now();
    for (const pg of ytSubFeedQuery.data?.pages || []) {
      for (const v of pg.items || []) {
        if (!v?.id || seen.has(v.id)) continue;
        // Strict Shorts separation: normal subscription feed shows landscape videos only
        if (isShortVideo(v) || !isValidPlayableVideo(v)) continue;
        seen.add(v.id);
        const ageHours = (now - new Date(v.publishedAt).getTime()) / 3_600_000;
        out.push({
          ...v,
          personalizedReason:
            ageHours >= 0 && ageHours <= 48
              ? `New • ${v.channelName}`
              : v.personalizedReason || `From ${v.channelName}`,
        });
      }
    }
    return out;
  }, [ytSubFeedQuery.data?.pages]);

  const filteredChannels = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    const list = q ? ytChannels.filter((c) => c.name.toLowerCase().includes(q)) : ytChannels;
    if (subSort === 'alphabetical') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (subSort === 'recent') {
      return [...list].sort((a, b) => (b.videosCount || 0) - (a.videosCount || 0));
    }
    return list;
  }, [ytChannels, searchInput, subSort]);

  const handleLoadMoreChannels = async () => {
    if (!nextSubPageToken || loadingMoreChannels) return;
    setLoadingMoreChannels(true);
    try {
      const res = await api.getYouTubeSubscriptionsFeed({
        subSort,
        subPageToken: nextSubPageToken,
        limit: 1,
      });
      setExtraChannels((prev) => [...prev, ...(res.channels || [])]);
      setExtraSubToken(res.nextSubPageToken || '');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load additional channels');
    } finally {
      setLoadingMoreChannels(false);
    }
  };

  const handleRefresh = () => {
    setRefreshNonce((n) => n + 1);
    void qc.invalidateQueries({ queryKey: ['youtube-account-details'] });
    void subsQuery.refetch();
  };

  if (!user) {
    return (
      <div className="py-20 text-center px-4">
        <h1 className="text-xl font-bold mb-2">Don’t miss new videos</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in to see updates from your subscribed YouTube channels and TubePlus creators.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-5 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
        >
          Sign in
        </button>
      </div>
    );
  }

  const localChannels = subsQuery.data?.channels || [];
  const localVideos = (subsQuery.data?.videos || []).filter(
    (v) => v?.id && !isShortVideo(v) && isValidPlayableVideo(v)
  );

  return (
    <div className="max-w-[2000px] mx-auto sm:px-6 pt-3 pb-24 md:pb-12 space-y-4 sm:space-y-6">
      {/* Header + Controls (desktop full toolbar; mobile keeps clean chipbar + optional search toggle matching Recording 02:09) */}
      <div className="px-3 sm:px-0 hidden sm:flex sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-[20px] sm:text-[24px] font-bold flex items-center gap-2 tracking-tight">
            <span>Subscriptions</span>
          </h1>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
            {ytConnected && firstPage?.channel
              ? `Synced read-only with ${firstPage.channel.channelTitle} (${totalYtChannels.toLocaleString()} subscribed ${
                  totalYtChannels === 1 ? 'channel' : 'channels'
                })`
              : 'Latest uploads from your subscribed channels.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-[#888] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search subscriptions..."
              aria-label="Search subscriptions"
              className="w-full pl-9 pr-3 py-1.5 min-h-[36px] rounded-full bg-[#f2f2f2] dark:bg-[#222222] text-sm outline-none border border-transparent focus:border-[#065fd4]"
            />
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={ytSubFeedQuery.isFetching}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${ytSubFeedQuery.isFetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* View Mode & Channel Sort Toolbar */}
      {ytConnected && (
        <div className="px-3 sm:px-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="inline-flex rounded-full sm:bg-[#f2f2f2] sm:dark:bg-[#222222] sm:p-1 gap-1.5 sm:gap-0 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('videos')}
              className={`inline-flex items-center gap-1.5 px-3 h-8 sm:h-auto sm:px-3.5 sm:py-1 rounded-[8px] sm:rounded-full text-[13px] sm:text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'videos'
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] sm:bg-transparent text-[#0f0f0f] dark:text-[#f1f1f1] sm:text-[#606060] sm:dark:text-[#aaaaaa]'
              }`}
            >
              <VideoIcon className="hidden sm:block w-3.5 h-3.5" />
              <span className="sm:hidden">All</span>
              <span className="hidden sm:inline">Latest from Subscriptions</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('channels')}
              className={`inline-flex items-center gap-1.5 px-3 h-8 sm:h-auto sm:px-3.5 sm:py-1 rounded-[8px] sm:rounded-full text-[13px] sm:text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === 'channels'
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] sm:bg-transparent text-[#0f0f0f] dark:text-[#f1f1f1] sm:text-[#606060] sm:dark:text-[#aaaaaa]'
              }`}
            >
              <LayoutGrid className="hidden sm:block w-3.5 h-3.5" />
              <span>All Channels ({totalYtChannels.toLocaleString()})</span>
            </button>
          </div>

          <div className={`${activeTab === 'channels' ? 'flex' : 'hidden sm:flex'} items-center gap-1.5 text-xs shrink-0`}>
            <span className="hidden sm:inline text-[#606060] dark:text-[#aaaaaa]">Sort channels:</span>
            {([
              { id: 'relevance', label: 'Relevance' },
              { id: 'alphabetical', label: 'A-Z' },
              { id: 'recent', label: 'Most Videos' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSubSort(opt.id)}
                className={`px-3 h-8 sm:h-auto sm:py-1 rounded-[8px] text-[13px] sm:text-xs font-medium whitespace-nowrap transition-colors ${
                  subSort === opt.id
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] dark:bg-[#272727] text-[#404040] dark:text-[#cccccc]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Channel read permission prompt when not yet granted */}
      {!ytSubFeedQuery.isLoading && !ytConnected && (
        <div className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-[#065fd4]/10 text-[#065fd4] dark:text-[#3ea6ff] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-sm">Sync your channel subscriptions</h2>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5 max-w-xl">
                {user?.googleSub
                  ? 'Your Google login did not include read-only channel access. Grant read permission to sync subscribed channels automatically.'
                  : 'Sign in with Google and grant read-only access to load all of your subscribed channels and uploads automatically.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={signingInWithGoogle}
            onClick={() => void signInWithGoogle('/subscriptions')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-semibold hover:opacity-90 shrink-0 disabled:opacity-60"
          >
            <span>{user?.googleSub ? 'Grant Read Permission' : 'Sign in with Google'}</span>
          </button>
        </div>
      )}

      {/* Explicit Error / Re-auth / Quota / Permission Notices */}
      {reconnectNeeded && (
        <div
          role="alert"
          className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-xs text-amber-700 dark:text-amber-300 flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            {firstPage?.errorMessage || 'Your read-only authorization expired. Sign in with Google to refresh access.'}
          </span>
          <button
            type="button"
            disabled={signingInWithGoogle}
            onClick={() => void signInWithGoogle('/subscriptions')}
            className="px-4 py-1.5 rounded-full bg-amber-500 text-black font-semibold text-xs disabled:opacity-60"
          >
            Sign in with Google
          </button>
        </div>
      )}

      {firstPage?.errorCode && !reconnectNeeded && (
        <div
          role="alert"
          className="rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3"
        >
          <span>{firstPage.errorMessage || 'Unable to load subscription data right now.'}</span>
          <button
            type="button"
            onClick={handleRefresh}
            className="px-3.5 py-1.5 rounded-full bg-red-600 text-white font-semibold text-xs"
          >
            Retry
          </button>
        </div>
      )}

      {firstPage?.permissionNotes && firstPage.permissionNotes.length > 0 && !reconnectNeeded && (
        <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#212121] p-3 text-xs text-[#606060] dark:text-[#aaaaaa]">
          {firstPage.permissionNotes.join(' ')}
        </div>
      )}

      {firstPage?.maxReachableNote && (
        <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#212121] p-3 text-xs text-[#606060] dark:text-[#aaaaaa]">
          {firstPage.maxReachableNote}
        </div>
      )}

      {/* TAB A: All Subscribed Channels Directory */}
      {ytConnected && activeTab === 'channels' && (
        <section className="px-3 sm:px-0 space-y-3 sm:space-y-4">
          <div className="sm:hidden relative">
            <Search className="w-4 h-4 text-[#888] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Filter subscribed channels..."
              aria-label="Filter subscribed channels"
              className="w-full pl-9 pr-3 h-9 rounded-full bg-[#f2f2f2] dark:bg-[#222222] text-[14px] outline-none border border-transparent focus:border-[#065fd4]"
            />
          </div>
          {filteredChannels.length === 0 ? (
            <EmptyState
              title="No subscribed channels matched"
              description="Try clearing your search filter or refreshing your subscriptions."
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredChannels.map((ch) => (
                <div
                  key={`dir-${ch.id}`}
                  className="rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-4 flex items-center gap-3"
                >
                  <ChannelAvatar src={ch.avatarUrl} name={ch.name} size="lg" />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/channel/${encodeURIComponent(ch.id)}`}
                      className="font-semibold text-sm hover:text-[#065fd4] dark:hover:text-[#3ea6ff] truncate block"
                    >
                      {ch.name}
                    </Link>
                    <p className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">
                      {ch.videosCount > 0 ? `${ch.videosCount.toLocaleString()} videos` : 'Subscribed channel'}
                    </p>
                    {ch.description && (
                      <p className="text-[11px] text-[#707070] dark:text-[#9a9a9a] line-clamp-1 mt-0.5">
                        {ch.description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedChannelId(ch.id);
                      setActiveTab('videos');
                    }}
                    className="px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium shrink-0"
                  >
                    Videos
                  </button>
                </div>
              ))}
            </div>
          )}

          {hasMoreChannels && (
            <div ref={channelsSentinelRef} className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMoreChannels}
                onClick={() => void handleLoadMoreChannels()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium disabled:opacity-60"
              >
                {loadingMoreChannels && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{loadingMoreChannels ? 'Loading more channels...' : 'Load more channels'}</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* TAB B: Latest Videos View */}
      {activeTab === 'videos' && (
        <>
          {/* Connected YouTube Channels Strip */}
          {ytConnected && filteredChannels.length > 0 && (
            <div className="px-3 sm:px-0 space-y-2 pb-2">
              {(hasMoreChannels || selectedChannelId) && (
                <div className="flex items-center justify-end gap-3 text-xs">
                  {hasMoreChannels && (
                    <button
                      type="button"
                      disabled={loadingMoreChannels}
                      onClick={() => void handleLoadMoreChannels()}
                      className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium"
                    >
                      {loadingMoreChannels ? 'Loading...' : 'Load more channels'}
                    </button>
                  )}
                  {selectedChannelId && (
                    <button
                      type="button"
                      onClick={() => setSelectedChannelId('')}
                      className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium"
                    >
                      Show all channels
                    </button>
                  )}
                </div>
              )}

              <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedChannelId('')}
                  aria-label="Show uploads from every subscription"
                  className="flex flex-col items-center gap-1.5 w-16 shrink-0 p-1 rounded-xl transition-colors hover:bg-[#f8f8f8] dark:hover:bg-[#1a1a1a]"
                >
                  <div
                    className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors ${
                      selectedChannelId === ''
                        ? 'bg-[#0f0f0f] dark:bg-[#f1f1f1] text-white dark:text-[#0f0f0f]'
                        : 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
                    }`}
                  >
                    <LayoutGrid className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-medium truncate w-full text-center">All</span>
                </button>

                {filteredChannels.map((ch) => {
                  const active = selectedChannelId === ch.id;
                  return (
                    <SubscriptionChannel
                      key={ch.id}
                      id={ch.id}
                      name={ch.name}
                      avatarUrl={ch.avatarUrl}
                      active={active}
                      onSelect={() => setSelectedChannelId(active ? '' : ch.id)}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Latest Subscription Videos */}
          {ytSubFeedQuery.isLoading ? (
            <VideoGridSkeleton count={8} />
          ) : ytConnected && !firstPage?.errorCode ? (
            <section className="space-y-4">
              {ytVideos.length === 0 ? (
                <EmptyState
                  title="No subscription videos found"
                  description={
                    debouncedQuery || selectedChannelId
                      ? 'Try clearing your filter or search term.'
                      : 'Your subscribed channels do not have recent embeddable uploads available right now.'
                  }
                />
              ) : (
                <>
                  <VideoGrid videos={ytVideos} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
                  <div ref={sentinelRef} className="h-4" />
                  {ytSubFeedQuery.isFetchNextPageError && (
                    <div className="flex flex-col items-center gap-2 pt-2">
                      <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load more subscription videos.</p>
                      <button
                        type="button"
                        onClick={() => void ytSubFeedQuery.fetchNextPage()}
                        className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                  {ytSubFeedQuery.hasNextPage && (
                    <div className="pt-2 flex justify-center">
                      <button
                        type="button"
                        disabled={ytSubFeedQuery.isFetchingNextPage}
                        onClick={() => void ytSubFeedQuery.fetchNextPage()}
                        className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
                      >
                        {ytSubFeedQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>{ytSubFeedQuery.isFetchingNextPage ? 'Loading...' : 'Load more'}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          ) : null}
        </>
      )}

      {/* TubePlus Creator Subscriptions (if user subscribed inside TubePlus) */}
      {(localChannels.length > 0 || localVideos.length > 0) && (
        <section className="pt-6 border-t border-[#e5e5e5] dark:border-[#303030] space-y-4">
          <h2 className="px-3 sm:px-0 text-base font-bold">Followed on TubePlus</h2>
          {localChannels.length > 0 && (
            <div className="px-3 sm:px-0 flex gap-4 overflow-x-auto pb-2 no-scrollbar">
              {localChannels.map((ch) => (
                <Link
                  key={ch.id}
                  to={`/channel/${encodeURIComponent(ch.id)}`}
                  className="flex flex-col items-center gap-1.5 w-20 shrink-0"
                >
                  <ChannelAvatar src={ch.avatarUrl} name={ch.name} size="lg" />
                  <span className="text-xs text-center truncate w-full">{ch.name}</span>
                </Link>
              ))}
            </div>
          )}
          {localVideos.length > 0 && (
            <VideoGrid videos={localVideos} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
          )}
        </section>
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
