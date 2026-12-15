import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { api } from '../api/client';
import { ChannelHeader } from '../components/ChannelHeader';
import { VideoCard } from '../components/VideoCard';
import { VideoGrid } from '../components/VideoGrid';
import { ShortsShelf } from '../components/ShortsShelf';
import { PlaylistCard } from '../components/PlaylistCard';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import type { Playlist, VideoItem } from '../types';
import { getSourceLabel } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function ChannelPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<'home' | 'videos' | 'shorts' | 'live' | 'playlists' | 'about'>('home');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const apiTab =
    tab === 'shorts'
      ? 'shorts'
      : tab === 'live'
      ? 'live'
      : tab === 'playlists'
      ? 'playlists'
      : 'videos';

  const channelQuery = useInfiniteQuery({
    queryKey: ['channel', id, apiTab],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getChannel(id, {
        tab: apiTab === 'videos' && tab === 'home' ? undefined : apiTab,
        pageToken: pageParam || undefined,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken &&
      ((lastPage.videos?.length ?? 0) > 0 || (lastPage.playlists?.length ?? 0) > 0)
        ? lastPage.nextPageToken
        : undefined,
    enabled: Boolean(id),
    staleTime: 3 * 60_000,
  });

  const hasNextPage = channelQuery.hasNextPage;
  const isFetchingNextPage = channelQuery.isFetchingNextPage;
  const fetchNextPage = channelQuery.fetchNextPage;

  useEffect(() => {
    if (tab !== 'videos' && tab !== 'shorts' && tab !== 'live' && tab !== 'playlists') return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [tab, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const subMutation = useMutation({
    mutationFn: () => {
      const ch0 = channelQuery.data?.pages?.[0];
      return api.toggleSubscribe(id, {
        name: ch0?.name,
        avatarUrl: ch0?.avatarUrl,
        sourceType: ch0?.sourceType,
      });
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['channel', id] });
      showToast(res.subscribed ? 'Subscribed' : 'Unsubscribed');
    },
  });

  const allVideos = useMemo(() => {
    const out: VideoItem[] = [];
    const seen = new Set<string>();
    for (const pg of channelQuery.data?.pages || []) {
      for (const v of pg.videos || []) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          out.push(v);
        }
      }
    }
    return out;
  }, [channelQuery.data?.pages]);

  const allPlaylists = useMemo(() => {
    const out: Playlist[] = [];
    const seen = new Set<string>();
    for (const pg of channelQuery.data?.pages || []) {
      for (const pl of pg.playlists || []) {
        if (!seen.has(pl.id)) {
          seen.add(pl.id);
          out.push(pl);
        }
      }
    }
    return out;
  }, [channelQuery.data?.pages]);

  if (channelQuery.isLoading) {
    return (
      <div className="max-w-[1284px] mx-auto px-3 sm:px-6 py-4 space-y-6 animate-pulse">
        <div className="w-full h-32 sm:h-48 rounded-xl sm:rounded-2xl bg-[#e5e5e5] dark:bg-[#272727]" />
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 sm:w-28 sm:h-28 rounded-full bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
          <div className="space-y-2 flex-1">
            <div className="h-6 w-48 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
            <div className="h-4 w-72 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
          </div>
        </div>
        <VideoGridSkeleton count={8} />
      </div>
    );
  }

  const ch = channelQuery.data?.pages?.[0];
  if (channelQuery.isError && !ch) {
    return (
      <div className="max-w-[1284px] mx-auto px-3 sm:px-6 py-12">
        <ErrorState
          title="Unable to load channel"
          message="Couldn't load this channel right now. Check your connection and try again."
          onRetry={() => void channelQuery.refetch()}
          retrying={channelQuery.isFetching}
        />
      </div>
    );
  }
  if (!ch) {
    return <div className="py-16 text-center text-[#606060]">Channel not found.</div>;
  }

  const featured = allVideos[0];
  const channelShorts = allVideos.filter((v) => v.isShort || (v.durationSeconds > 0 && v.durationSeconds <= 65));

  return (
    <div className="max-w-[1284px] mx-auto px-3 sm:px-6 pb-24 md:pb-12">
      <ChannelHeader
        channel={ch}
        onShare={() => {
          void navigator.clipboard.writeText(window.location.href).then(() => {
            showToast('Channel link copied');
          });
        }}
        onToggleSubscribe={() => {
          if (!user) {
            openAuthModal();
            return;
          }
          subMutation.mutate();
        }}
      />

      {/* Tabs */}
      <div className="flex gap-6 overflow-x-auto no-scrollbar border-b border-black/10 dark:border-white/10 mb-6 text-[16px] font-medium">
        {(['home', 'videos', 'shorts', 'live', 'playlists', 'about'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`pb-3 capitalize border-b-2 whitespace-nowrap transition-colors ${
              tab === t
                ? 'border-[#0f0f0f] dark:border-[#f1f1f1] text-[#0f0f0f] dark:text-[#f1f1f1]'
                : 'border-transparent text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'home' && (
        <div className="space-y-8">
          {featured && (
            <section>
              <h2 className="text-base font-bold mb-3">Latest Highlight</h2>
              <div className="max-w-3xl">
                <VideoCard
                  video={featured}
                  layout="row"
                  onSaveToPlaylist={setPlaylistVideo}
                  onDownload={setDownloadVideo}
                />
              </div>
            </section>
          )}
          {channelShorts.length > 0 && (
            <ShortsShelf videos={channelShorts.slice(0, 10)} title="Shorts" onDownload={setDownloadVideo} />
          )}
          <section>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-base font-bold">Videos</h2>
              {allVideos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTab('videos')}
                  className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                >
                  Play all / View all
                </button>
              )}
            </div>
            {allVideos.length === 0 ? (
              <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No videos available for this channel yet.</div>
            ) : (
              <VideoGrid
                videos={allVideos.slice(0, 12)}
                onSaveToPlaylist={setPlaylistVideo}
                onDownload={setDownloadVideo}
              />
            )}
          </section>
          {allPlaylists.length > 0 && (
            <section>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-base font-bold">Playlists</h2>
                <button
                  type="button"
                  onClick={() => setTab('playlists')}
                  className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                >
                  View all
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {allPlaylists.slice(0, 4).map((pl) => (
                  <PlaylistCard key={pl.id} playlist={pl} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {(tab === 'videos' || tab === 'shorts' || tab === 'live') && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {allVideos.length === 0 ? (
              <div className="text-sm text-[#606060] dark:text-[#aaaaaa] col-span-full">
                {tab === 'shorts'
                  ? 'No public Shorts found for this channel.'
                  : tab === 'live'
                  ? 'No recent live streams found for this channel.'
                  : 'No videos found on this channel.'}
              </div>
            ) : (
              allVideos.map((v) => (
                <VideoCard
                  key={v.id}
                  video={v}
                  onSaveToPlaylist={setPlaylistVideo}
                  onDownload={setDownloadVideo}
                />
              ))
            )}
          </div>
          {channelQuery.isFetchingNextPage && <VideoGridSkeleton count={4} />}
          {channelQuery.isFetchNextPageError && (
            <div className="flex flex-col items-center gap-2 pt-2">
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load more videos.</p>
              <button
                type="button"
                onClick={() => void channelQuery.fetchNextPage()}
                className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
              >
                Retry
              </button>
            </div>
          )}
          {channelQuery.hasNextPage && (
            <div ref={sentinelRef} className="flex justify-center pt-2">
              <button
                type="button"
                disabled={channelQuery.isFetchingNextPage}
                onClick={() => void channelQuery.fetchNextPage()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
              >
                {channelQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{channelQuery.isFetchingNextPage ? 'Loading more...' : 'Load More'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'playlists' && (
        <div className="space-y-6">
          {allPlaylists.length === 0 ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No public playlists on this channel.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {allPlaylists.map((pl) => (
                <PlaylistCard key={pl.id} playlist={pl} />
              ))}
            </div>
          )}
          {channelQuery.hasNextPage && (
            <div ref={sentinelRef} className="flex justify-center pt-2">
              <button
                type="button"
                disabled={channelQuery.isFetchingNextPage}
                onClick={() => void channelQuery.fetchNextPage()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
              >
                {channelQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{channelQuery.isFetchingNextPage ? 'Loading more playlists...' : 'Load More Playlists'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'about' && (
        <div className="max-w-2xl space-y-3 text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
          <p className="whitespace-pre-line">{ch.description || 'No channel description provided.'}</p>
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] pt-3 border-t border-[#e5e5e5] dark:border-[#303030]">
            Channel handle: {ch.handle || ch.id} • Platform: {getSourceLabel(ch.sourceType)}
          </div>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
      <DownloadModal video={downloadVideo} onClose={() => setDownloadVideo(null)} />
    </div>
  );
}
