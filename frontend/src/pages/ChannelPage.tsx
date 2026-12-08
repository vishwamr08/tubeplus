import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Share2 } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { formatSubscribers, formatViews, getSourceLabel, resolveMediaUrl } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function ChannelPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<'home' | 'videos' | 'shorts' | 'live' | 'playlists' | 'about'>('home');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);

  const apiTab = tab === 'shorts' ? 'shorts' : tab === 'live' ? 'live' : 'videos';

  const channelQuery = useInfiniteQuery({
    queryKey: ['channel', id, apiTab],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getChannel(id, {
        tab: apiTab === 'videos' ? undefined : apiTab,
        pageToken: pageParam || undefined,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.videos?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    enabled: Boolean(id),
  });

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

  if (channelQuery.isLoading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-6 animate-pulse">
        <div className="w-full h-44 rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
      </div>
    );
  }

  const ch = channelQuery.data?.pages?.[0];
  if (!ch) {
    return <div className="py-16 text-center text-[#606060]">Channel not found.</div>;
  }

  const featured = allVideos[0];

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 pb-24 md:pb-12">
      {/* Banner */}
      <div className="w-full h-32 sm:h-48 rounded-xl sm:rounded-2xl overflow-hidden bg-[#272727] mt-2">
        {ch.bannerUrl ? (
          <img src={resolveMediaUrl(ch.bannerUrl)} alt={ch.name} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full bg-[#222]" />
        )}
      </div>

      {/* Header Info */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 sm:py-5">
        <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
          {ch.avatarUrl ? (
            <img
              src={resolveMediaUrl(ch.avatarUrl)}
              alt={ch.name}
              className="w-16 h-16 sm:w-28 sm:h-28 rounded-full object-cover bg-[#272727] shrink-0"
            />
          ) : (
            <div className="w-16 h-16 sm:w-28 sm:h-28 rounded-full bg-[#3ea6ff] text-white text-2xl sm:text-3xl font-bold flex items-center justify-center shrink-0">
              {ch.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-3xl font-bold truncate">{ch.name}</h1>
            <div className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
              {ch.handle || ch.sourceId} • {formatSubscribers(ch.subscribersCount, ch.hiddenSubscriberCount)} •{' '}
              {ch.videosCount.toLocaleString()} videos
              {ch.viewCount ? ` • ${formatViews(ch.viewCount)}` : ''} • {getSourceLabel(ch.sourceType)}
            </div>
            <p className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] line-clamp-2 mt-1 max-w-2xl">
              {ch.description}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-center">
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(window.location.href);
              showToast('Channel link copied');
            }}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            title="Share channel"
            aria-label="Share channel"
          >
            <Share2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (!user) {
                openAuthModal();
                return;
              }
              subMutation.mutate();
            }}
            className={`px-5 min-h-[44px] py-2.5 rounded-full text-sm font-medium ${
              ch.subscribedByMe
                ? 'bg-[#f2f2f2] dark:bg-[#272727]'
                : 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
            }`}
          >
            {ch.subscribedByMe ? 'Subscribed (TubePlus)' : 'Subscribe'}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-5 sm:gap-6 overflow-x-auto no-scrollbar border-b border-[#e5e5e5] dark:border-[#303030] mb-6 text-sm font-medium">
        {(['home', 'videos', 'shorts', 'live', 'playlists', 'about'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`pb-3 capitalize border-b-2 whitespace-nowrap transition-colors ${
              tab === t
                ? 'border-[#0f0f0f] dark:border-[#f1f1f1] text-[#0f0f0f] dark:text-[#f1f1f1]'
                : 'border-transparent text-[#606060] dark:text-[#aaaaaa]'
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
                <VideoCard video={featured} layout="row" onSaveToPlaylist={setPlaylistVideo} />
              </div>
            </section>
          )}
          <section>
            <h2 className="text-base font-bold mb-3">Videos</h2>
            {allVideos.length === 0 ? (
              <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No videos indexed for this channel yet.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
                {allVideos.slice(0, 12).map((v) => (
                  <VideoCard key={v.id} video={v} onSaveToPlaylist={setPlaylistVideo} />
                ))}
              </div>
            )}
          </section>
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
              allVideos.map((v) => <VideoCard key={v.id} video={v} onSaveToPlaylist={setPlaylistVideo} />)
            )}
          </div>
          {channelQuery.hasNextPage && (
            <div className="flex justify-center pt-2">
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {ch.playlists.length === 0 ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No public playlists on this channel.</div>
          ) : (
            ch.playlists.map((pl) => (
              <Link
                key={pl.id}
                to={`/playlists/${encodeURIComponent(pl.id)}`}
                className="p-4 rounded-xl border border-[#e5e5e5] dark:border-[#303030] hover:bg-[#f9f9f9] dark:hover:bg-[#1e1e1e]"
              >
                <div className="font-medium">{pl.title}</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">{pl.itemCount} videos</div>
              </Link>
            ))
          )}
        </div>
      )}

      {tab === 'about' && (
        <div className="max-w-2xl space-y-3 text-sm text-[#0f0f0f] dark:text-[#f1f1f1]">
          <p className="whitespace-pre-line">{ch.description || 'No channel description provided.'}</p>
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] pt-3 border-t border-[#e5e5e5] dark:border-[#303030]">
            Source platform: {getSourceLabel(ch.sourceType)} • Handle: {ch.handle || ch.id}
          </div>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
