import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, MoreVertical, Search } from 'lucide-react';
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
import { BottomSheet } from '../components/BottomSheet';
import { CastSheet } from '../components/CastSheet';
import { ShortsCard } from '../components/ShortsCard';
import type { Playlist, VideoItem } from '../types';
import { decodeHtmlEntities, formatSubscribers, formatViews, getSourceLabel } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { isShortVideo } from '../utils/recommendations';

export function ChannelPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<'home' | 'videos' | 'shorts' | 'live' | 'podcasts' | 'playlists' | 'about'>('home');
  const [videoSort, setVideoSort] = useState<'latest' | 'popular' | 'oldest'>('latest');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const apiTab =
    tab === 'shorts'
      ? 'shorts'
      : tab === 'live'
      ? 'live'
      : tab === 'playlists' || tab === 'podcasts'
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
    if (tab !== 'videos' && tab !== 'shorts' && tab !== 'live' && tab !== 'podcasts' && tab !== 'playlists') return;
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
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['youtube-subscriptions-feed'] });
      void qc.invalidateQueries({ queryKey: ['sidebar-yt-subs'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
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

  const sortedTabVideos = useMemo(() => {
    if ((tab !== 'videos' && tab !== 'shorts') || videoSort === 'latest') return allVideos;
    const copy = [...allVideos];
    if (videoSort === 'popular') {
      copy.sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0));
    } else if (videoSort === 'oldest') {
      copy.sort((a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime());
    }
    return copy;
  }, [allVideos, tab, videoSort]);

  const podcastPlaylists = useMemo(
    () => allPlaylists.filter((pl) => /podcast|episode|talk|show|interview|audio/i.test(pl.title)),
    [allPlaylists]
  );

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

  const featured = allVideos.find((v) => !isShortVideo(v));
  const channelNormalVideos = allVideos.filter((v) => !isShortVideo(v));
  const channelShorts = allVideos.filter((v) => isShortVideo(v));

  return (
    <div className="max-w-[1284px] mx-auto px-3 sm:px-6 pb-24 md:pb-12">
      {/* Mobile YouTube Channel Top Navigation Bar (matches Recording 00:49) */}
      <div className="md:hidden sticky top-0 pt-safe z-30 -mx-3 px-2 min-h-[48px] flex items-center justify-between gap-2 yt-frosted-header">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <Link
            to={`/search?q=${encodeURIComponent(ch.name)}`}
            aria-label="Search channel"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-5 h-5" />
          </Link>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(window.location.href).then(() => {
                showToast('Channel link copied');
              });
            }}
            aria-label="Share channel"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        </div>
      </div>

      <ChannelHeader
        channel={ch}
        onOpenAbout={() => setAboutOpen(true)}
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

      {/* Tabs (matching Recording 00:21 / 00:35 subtle active pill highlight + bottom underline) */}
      <div className="flex gap-1.5 sm:gap-6 overflow-x-auto no-scrollbar border-b border-black/10 dark:border-white/10 mb-4 text-[14px] sm:text-[16px] font-medium">
        {(['home', 'videos', 'shorts', 'live', 'podcasts', 'playlists', 'about'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-3 sm:px-0 py-2.5 sm:pb-3 capitalize border-b-2 whitespace-nowrap transition-colors ${
              tab === t
                ? 'bg-black/[0.06] dark:bg-white/[0.1] sm:bg-transparent sm:dark:bg-transparent rounded-t-md sm:rounded-none border-[#0f0f0f] dark:border-[#f1f1f1] text-[#0f0f0f] dark:text-[#f1f1f1]'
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
              <h2 className="text-[18px] sm:text-[20px] font-bold mb-3">For you</h2>
              <div className="max-w-3xl -mx-3 sm:mx-0">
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
            <div className="flex items-center gap-3 mb-3">
              <h2 className="text-[18px] sm:text-[20px] font-bold">Videos</h2>
              {allVideos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTab('videos')}
                  className="text-[14px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 px-3 py-1 rounded-full"
                >
                  Play all
                </button>
              )}
            </div>
            {channelNormalVideos.length === 0 ? (
              <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No videos available for this channel yet.</div>
            ) : (
              <div className="-mx-3 sm:mx-0">
                <VideoGrid
                  videos={channelNormalVideos.slice(0, 12)}
                  onSaveToPlaylist={setPlaylistVideo}
                  onDownload={setDownloadVideo}
                />
              </div>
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
        <div className="space-y-4">
          {(tab === 'videos' || tab === 'shorts') && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {(tab === 'shorts'
                ? ([
                    { id: 'latest', label: 'Latest' },
                    { id: 'popular', label: 'Popular' },
                  ] as const)
                : ([
                    { id: 'latest', label: 'Latest' },
                    { id: 'popular', label: 'Popular' },
                    { id: 'oldest', label: 'Oldest' },
                  ] as const)
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVideoSort(opt.id)}
                  className={`px-3.5 h-8 rounded-[8px] text-[13px] font-medium whitespace-nowrap transition-colors ${
                    videoSort === opt.id
                      ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                      : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {sortedTabVideos.length === 0 ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">
              {tab === 'shorts'
                ? 'No public Shorts found for this channel.'
                : tab === 'live'
                ? 'No recent live streams found for this channel.'
                : 'No videos found on this channel.'}
            </div>
          ) : tab === 'shorts' ? (
            /* 3-column dense Shorts grid matching Recording 00:56 (frame_00057s.png) */
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-[2px] sm:gap-3 -mx-3 sm:mx-0">
              {sortedTabVideos.map((v) => (
                <ShortsCard key={v.id} video={v} compactGrid onDownload={setDownloadVideo} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 min-[1440px]:grid-cols-4 gap-3 sm:gap-x-4 sm:gap-y-8">
              {sortedTabVideos.map((v, idx) => (
                <VideoCard
                  key={v.id}
                  video={v}
                  layout="responsive-compact"
                  hideChannelName={tab === 'videos'}
                  eager={idx < 4}
                  onSaveToPlaylist={setPlaylistVideo}
                  onDownload={setDownloadVideo}
                />
              ))}
            </div>
          )}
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

      {tab === 'podcasts' && (
        <div className="space-y-6">
          {(podcastPlaylists.length > 0 ? podcastPlaylists : allPlaylists).length === 0 ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No podcast playlists on this channel yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {(podcastPlaylists.length > 0 ? podcastPlaylists : allPlaylists).map((pl) => (
                <PlaylistCard key={`pod-${pl.id}`} playlist={pl} />
              ))}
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

      <BottomSheet
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        title={decodeHtmlEntities(ch.name)}
      >
        <div className="p-4 space-y-4 text-sm">
          <div>
            <h3 className="font-bold text-[15px] mb-1.5">Description</h3>
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-[#0f0f0f] dark:text-[#f1f1f1]">
              {decodeHtmlEntities(ch.description) || 'No channel description provided.'}
            </p>
          </div>
          <div className="pt-3 border-t border-black/10 dark:border-white/10 space-y-2 text-[13px] text-[#606060] dark:text-[#aaaaaa]">
            <h3 className="font-bold text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">More info</h3>
            <div>Handle: {ch.handle || ch.sourceId || ch.id}</div>
            <div>{formatSubscribers(ch.subscribersCount, ch.hiddenSubscriberCount)}</div>
            <div>{ch.videosCount.toLocaleString()} videos</div>
            {ch.viewCount ? <div>{formatViews(ch.viewCount)}</div> : null}
            <div>Platform: {getSourceLabel(ch.sourceType)}</div>
          </div>
        </div>
      </BottomSheet>
      <CastSheet open={castOpen} onClose={() => setCastOpen(false)} />
      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
      <DownloadModal video={downloadVideo} onClose={() => setDownloadVideo(null)} />
    </div>
  );
}
