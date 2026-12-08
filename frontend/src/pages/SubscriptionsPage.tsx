import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Link2, Loader2, RefreshCw, Search, Tv, Youtube } from 'lucide-react';
import { api } from '../api/client';
import { VideoGrid } from '../components/VideoGrid';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { openOAuthUrl } from '../native/capacitor';
import { resolveMediaUrl } from '../utils/format';

export function SubscriptionsPage() {
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 280);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const ytSubFeedQuery = useInfiniteQuery({
    queryKey: ['youtube-subscriptions-feed', user?.id, selectedChannelId, debouncedQuery, refreshNonce],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.getYouTubeSubscriptionsFeed({
        channelId: selectedChannelId || undefined,
        q: debouncedQuery || undefined,
        page: pageParam,
        limit: 20,
        refresh: refreshNonce > 0 && pageParam === 1,
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: Boolean(user),
    staleTime: 3 * 60_000,
  });

  const subsQuery = useQuery({
    queryKey: ['subscriptions', user?.id],
    queryFn: api.getSubscriptions,
    enabled: Boolean(user),
  });

  const firstPage = ytSubFeedQuery.data?.pages?.[0];
  const ytConnected = Boolean(firstPage?.connected);
  const ytChannels = firstPage?.channels || [];
  const totalYtChannels = firstPage?.totalChannels ?? ytChannels.length;
  const reconnectNeeded = Boolean(firstPage?.reconnectNeeded);

  const ytVideos = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    const now = Date.now();
    for (const pg of ytSubFeedQuery.data?.pages || []) {
      for (const v of pg.items || []) {
        if (seen.has(v.id)) continue;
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
    if (!q) return ytChannels;
    return ytChannels.filter((c) => c.name.toLowerCase().includes(q));
  }, [ytChannels, searchInput]);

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
  const localVideos = subsQuery.data?.videos || [];

  return (
    <div className="px-3 sm:px-6 py-4 pb-24 md:pb-12 space-y-6">
      {/* Header + Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Tv className="w-5 h-5 text-[#ff0000]" />
            <span>Subscriptions</span>
          </h1>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
            {ytConnected && firstPage?.channel
              ? `Synced read-only with ${firstPage.channel.channelTitle} (${totalYtChannels} subscribed ${totalYtChannels === 1 ? 'channel' : 'channels'})`
              : 'Latest uploads from your subscribed channels.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-[#888] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search subscriptions..."
              aria-label="Search subscriptions"
              className="w-full pl-9 pr-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#222222] text-sm outline-none border border-transparent focus:border-[#065fd4]"
            />
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={ytSubFeedQuery.isFetching}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${ytSubFeedQuery.isFetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Disconnected YouTube Callout */}
      {!ytSubFeedQuery.isLoading && !ytConnected && (
        <div className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-[#ff0000]/10 text-[#ff0000] flex items-center justify-center shrink-0">
              <Youtube className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-sm">Connect your YouTube account</h2>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5 max-w-xl">
                Link your YouTube account (read-only) to load all your subscribed YouTube channels and their latest videos here.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleConnectYouTube()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-semibold hover:opacity-90 shrink-0"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Connect YouTube Account</span>
          </button>
        </div>
      )}

      {/* Reconnect / Permission Notices */}
      {reconnectNeeded && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-xs text-amber-700 dark:text-amber-300 flex flex-wrap items-center justify-between gap-3">
          <span>Your YouTube connection expired. Reconnect to load your latest subscription videos.</span>
          <button
            type="button"
            onClick={() => void handleConnectYouTube()}
            className="px-4 py-1.5 rounded-full bg-amber-500 text-black font-semibold text-xs"
          >
            Reconnect YouTube Account
          </button>
        </div>
      )}

      {firstPage?.permissionNotes && firstPage.permissionNotes.length > 0 && !reconnectNeeded && (
        <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#212121] p-3 text-xs text-[#606060] dark:text-[#aaaaaa]">
          {firstPage.permissionNotes.join(' ')}
        </div>
      )}

      {/* Connected YouTube Channels Strip */}
      {ytConnected && filteredChannels.length > 0 && (
        <div className="space-y-2 border-b border-[#e5e5e5] dark:border-[#303030] pb-4">
          <div className="flex items-center justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Your YouTube Subscriptions
            </span>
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

          <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedChannelId('')}
              className={`flex flex-col items-center gap-1.5 w-16 shrink-0 p-1 rounded-xl transition-colors ${
                selectedChannelId === '' ? 'bg-[#f2f2f2] dark:bg-[#272727]' : 'hover:bg-[#f8f8f8] dark:hover:bg-[#1a1a1a]'
              }`}
            >
              <div className="w-12 h-12 rounded-full bg-[#ff0000] text-white text-xs font-bold flex items-center justify-center">
                All
              </div>
              <span className="text-[11px] font-medium truncate w-full text-center">All</span>
            </button>

            {filteredChannels.map((ch) => {
              const active = selectedChannelId === ch.id;
              return (
                <div key={ch.id} className="flex flex-col items-center gap-1 w-20 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedChannelId(active ? '' : ch.id)}
                    className={`flex flex-col items-center gap-1.5 w-full p-1 rounded-xl transition-colors ${
                      active ? 'bg-[#065fd4]/15 ring-2 ring-[#065fd4]' : 'hover:bg-[#f2f2f2] dark:hover:bg-[#222]'
                    }`}
                  >
                    {ch.avatarUrl ? (
                      <img
                        src={resolveMediaUrl(ch.avatarUrl)}
                        alt={ch.name}
                        loading="lazy"
                        className="w-12 h-12 rounded-full object-cover bg-[#272727]"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-[#3ea6ff] text-white font-bold flex items-center justify-center">
                        {ch.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <span className="text-[11px] text-center truncate w-full">{ch.name}</span>
                  </button>
                  <Link
                    to={`/channel/${encodeURIComponent(ch.id)}`}
                    className="text-[10px] text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                  >
                    Channel
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Latest Subscription Videos */}
      {ytSubFeedQuery.isLoading ? (
        <VideoGridSkeleton count={8} />
      ) : ytConnected ? (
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
              <VideoGrid videos={ytVideos} onSaveToPlaylist={setPlaylistVideo} keyPrefix="ytsub" />
              {ytSubFeedQuery.hasNextPage && (
                <div className="pt-4 flex justify-center">
                  <button
                    type="button"
                    disabled={ytSubFeedQuery.isFetchingNextPage}
                    onClick={() => void ytSubFeedQuery.fetchNextPage()}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
                  >
                    {ytSubFeedQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{ytSubFeedQuery.isFetchingNextPage ? 'Loading more videos...' : 'Load More'}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      ) : null}

      {/* TubePlus Creator Subscriptions (if user subscribed inside TubePlus) */}
      {(localChannels.length > 0 || localVideos.length > 0) && (
        <section className="pt-6 border-t border-[#e5e5e5] dark:border-[#303030] space-y-4">
          <h2 className="text-base font-bold">Followed on TubePlus</h2>
          {localChannels.length > 0 && (
            <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
              {localChannels.map((ch) => (
                <Link
                  key={ch.id}
                  to={`/channel/${encodeURIComponent(ch.id)}`}
                  className="flex flex-col items-center gap-1.5 w-20 shrink-0"
                >
                  {ch.avatarUrl ? (
                    <img
                      src={resolveMediaUrl(ch.avatarUrl)}
                      alt={ch.name}
                      loading="lazy"
                      className="w-12 h-12 rounded-full object-cover bg-[#272727]"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-[#3ea6ff] text-white font-bold flex items-center justify-center">
                      {ch.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <span className="text-xs text-center truncate w-full">{ch.name}</span>
                </Link>
              ))}
            </div>
          )}
          {localVideos.length > 0 && (
            <VideoGrid videos={localVideos} onSaveToPlaylist={setPlaylistVideo} keyPrefix="localsub" />
          )}
        </section>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
