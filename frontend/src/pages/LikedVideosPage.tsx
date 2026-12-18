import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Play, RefreshCw, Search, ShieldCheck, Shuffle, ThumbsUp } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { VideoCard } from '../components/VideoCard';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import { CastSheet } from '../components/CastSheet';
import { YouTubeCastIcon } from '../components/YouTubeIcons';
import { resolveMediaUrl } from '../utils/format';
import type { VideoItem } from '../types';

export function LikedVideosPage() {
  const navigate = useNavigate();
  const { user, openAuthModal, signInWithGoogle, signingInWithGoogle } = useAuth();
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [typeFilter, setTypeFilter] = useState<'all' | 'videos' | 'shorts'>('all');
  const [castOpen, setCastOpen] = useState(false);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const ytLikedQ = useInfiniteQuery({
    queryKey: ['youtube-liked', user?.id, refreshNonce],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getYouTubeLikedVideos({
        pageToken: pageParam || undefined,
        limit: 24,
        refresh: refreshNonce > 0 && !pageParam,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextPageToken ? lastPage.nextPageToken : undefined,
    enabled: Boolean(user),
    retry: false,
  });

  const localLikedQ = useQuery({
    queryKey: ['liked', user?.id],
    queryFn: api.getLikedVideos,
    enabled: Boolean(user),
  });

  const hasNextLikedPage = ytLikedQ.hasNextPage;
  const isFetchingNextLikedPage = ytLikedQ.isFetchingNextPage;
  const fetchNextLikedPage = ytLikedQ.fetchNextPage;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextLikedPage && !isFetchingNextLikedPage) {
          void fetchNextLikedPage();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextLikedPage, isFetchingNextLikedPage, fetchNextLikedPage]);

  const firstPage = ytLikedQ.data?.pages[0];
  const ytItems = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    for (const pg of ytLikedQ.data?.pages || []) {
      for (const item of pg.items || []) {
        if (item.id && !seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [ytLikedQ.data]);

  const localItems = localLikedQ.data?.items || [];

  const filteredYtItems = useMemo(() => {
    if (typeFilter === 'all') return ytItems;
    return ytItems.filter((v) => {
      const isShort = v.isShort || (v.durationSeconds > 0 && v.durationSeconds <= 65);
      return typeFilter === 'shorts' ? isShort : !isShort;
    });
  }, [ytItems, typeFilter]);

  const leadThumb = filteredYtItems[0]?.thumbnailUrl || ytItems[0]?.thumbnailUrl || localItems[0]?.thumbnailUrl;
  const playTarget = filteredYtItems[0] || ytItems[0] || localItems[0];

  if (!user) {
    return (
      <div className="max-w-lg mx-auto py-16 px-4 text-center pb-24 md:pb-12">
        <ThumbsUp className="w-12 h-12 mx-auto text-[#ff0000] mb-3" />
        <h1 className="text-xl font-bold mb-2">Liked Videos</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in with Google to view your YouTube Liked videos.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-5 py-2.5 rounded-full bg-[#065fd4] text-white text-sm font-medium hover:opacity-90"
        >
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-[2000px] mx-auto px-3 sm:px-6 pt-0 sm:py-4 pb-24 md:pb-10 space-y-6 sm:space-y-8">
      {/* Mobile YouTube Top Navigation Bar */}
      <div className="md:hidden sticky top-0 pt-safe z-30 -mx-3 px-2 h-12 flex items-center justify-between gap-2 yt-frosted-header border-b border-black/[0.06] dark:border-white/[0.08]">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/profile'))}
            aria-label="Go back"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-[19px] font-bold tracking-tight truncate">Liked videos</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setCastOpen(true)}
            aria-label="Cast"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <YouTubeCastIcon className="w-5 h-5" />
          </button>
          <Link
            to="/search"
            aria-label="Search"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-5 h-5" />
          </Link>
        </div>
      </div>

      {/* Rich YouTube Playlist Header Card (matching Reference 01:38) */}
      <div className="rounded-2xl bg-gradient-to-b from-black/[0.08] to-black/[0.02] dark:from-white/[0.1] dark:to-white/[0.02] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
            {leadThumb && (
              <div className="w-full sm:w-52 aspect-video rounded-xl overflow-hidden bg-[#272727] shrink-0">
                <img src={resolveMediaUrl(leadThumb)} alt="Liked videos" className="w-full h-full object-cover" />
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <h1 className="text-[22px] sm:text-2xl font-bold flex items-center gap-2 flex-wrap">
                <span>Liked videos</span>
                {firstPage?.connected && firstPage.channel && (
                  <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.12] text-[#606060] dark:text-[#aaaaaa]">
                    {firstPage.channel.channelTitle}
                  </span>
                )}
              </h1>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                by {user.displayName || user.username} •{' '}
                {firstPage?.connected
                  ? firstPage.errorCode
                    ? 'Additional read permission required to sync your liked library'
                    : `Private • ${(firstPage.total || ytItems.length).toLocaleString()} videos`
                  : 'Sign in with Google to sync your liked videos'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {playTarget && (
              <Link
                to={`/watch/${encodeURIComponent(playTarget.id)}`}
                className="inline-flex items-center gap-1.5 px-5 h-9 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-[13px] font-semibold"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Play all</span>
              </Link>
            )}
            {filteredYtItems.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const pick = filteredYtItems[Math.floor(Math.random() * filteredYtItems.length)];
                  if (pick) navigate(`/watch/${encodeURIComponent(pick.id)}`);
                }}
                className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full bg-black/[0.06] dark:bg-white/[0.12] text-[13px] font-medium"
              >
                <Shuffle className="w-4 h-4" />
                <span>Shuffle</span>
              </button>
            )}
            {firstPage?.connected && (
              <button
                type="button"
                onClick={() => setRefreshNonce((n) => n + 1)}
                disabled={ytLikedQ.isFetching}
                className="flex items-center gap-1.5 px-3.5 h-9 rounded-full text-xs font-medium bg-black/[0.06] dark:bg-white/[0.12] hover:bg-black/10 dark:hover:bg-white/20"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${ytLikedQ.isFetching ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        {/* All / Videos / Shorts chips (matching Reference 01:38) */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {([
            { id: 'all', label: 'All' },
            { id: 'videos', label: 'Videos' },
            { id: 'shorts', label: 'Shorts' },
          ] as const).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setTypeFilter(chip.id)}
              className={`px-3.5 h-8 rounded-[8px] text-[13px] font-medium whitespace-nowrap transition-colors ${
                typeFilter === chip.id
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-black/[0.06] text-[#0f0f0f] dark:bg-white/[0.12] dark:text-[#f1f1f1]'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Section 1: Connected YouTube Liked Videos */}
      <section className="space-y-4">
        {ytLikedQ.isLoading ? (
          <VideoGridSkeleton count={8} />
        ) : ytLikedQ.isError && ytItems.length === 0 ? (
          <ErrorState
            message={
              ytLikedQ.error instanceof Error
                ? ytLikedQ.error.message
                : 'Unable to load your YouTube Liked Videos right now.'
            }
            onRetry={() => void ytLikedQ.refetch()}
          />
        ) : !firstPage?.connected ? (
          <div className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-[#fafafa] dark:bg-[#181818] p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <ShieldCheck className="w-8 h-8 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />
              <div className="min-w-0">
                <h2 className="text-base font-bold">Sync your Google account liked videos</h2>
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  TubePlus uses Google read-only permissions to display your liked videos here automatically.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={signingInWithGoogle}
              onClick={() => void signInWithGoogle('/liked')}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-semibold hover:opacity-90 disabled:opacity-60"
            >
              <span>{user?.googleSub ? 'Grant Read Permission' : 'Sign in with Google'}</span>
            </button>
          </div>
        ) : firstPage.errorCode ? (
          <div
            role="alert"
            className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="space-y-1 min-w-0 flex-1">
              <div className="text-sm font-bold text-amber-700 dark:text-amber-300">
                {firstPage.quotaLimited
                  ? 'API rate limit reached'
                  : firstPage.reconnectNeeded
                  ? 'Read permission needs refresh'
                  : 'Unable to sync Liked videos'}
              </div>
              <p className="text-xs text-[#404040] dark:text-[#d0d0d0]">
                {firstPage.errorMessage || 'Could not retrieve your synced Liked videos right now.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRefreshNonce((n) => n + 1)}
                className="px-4 py-2 rounded-full bg-white dark:bg-[#272727] text-xs font-medium border border-[#d0d0d0] dark:border-[#3f3f3f]"
              >
                Retry
              </button>
              {firstPage.reconnectNeeded && (
                <button
                  type="button"
                  disabled={signingInWithGoogle}
                  onClick={() => void signInWithGoogle('/liked')}
                  className="px-4 py-2 rounded-full bg-[#ff0000] text-white text-xs font-semibold disabled:opacity-60"
                >
                  Sign in with Google
                </button>
              )}
            </div>
          </div>
        ) : ytItems.length === 0 ? (
          <EmptyState
            title="No synced liked videos yet"
            description="Videos you like on your connected account will appear here. Private or removed videos are excluded."
          />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-x-4 sm:gap-y-8">
              {filteredYtItems.map((v, idx) => (
                <VideoCard
                  key={`like-${v.id}`}
                  video={v}
                  layout="responsive-compact"
                  eager={idx < 4}
                  onSaveToPlaylist={setPlaylistVideo}
                  onDownload={setDownloadVideo}
                />
              ))}
            </div>
            <div ref={sentinelRef} className="h-4" />
            {ytLikedQ.isFetchNextPageError && (
              <div className="flex flex-col items-center gap-2 pt-2">
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load more liked videos.</p>
                <button
                  type="button"
                  onClick={() => void fetchNextLikedPage()}
                  className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
                >
                  Retry
                </button>
              </div>
            )}
            {ytLikedQ.hasNextPage && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => void fetchNextLikedPage()}
                  disabled={isFetchingNextLikedPage}
                  className="px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
                >
                  {isFetchingNextLikedPage ? 'Loading...' : 'Load more'}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Section 2: TubePlus Local Likes (distinct from connected YouTube Liked Videos) */}
      <section className="space-y-4 pt-6 border-t border-[#e5e5e5] dark:border-[#272727]">
        <div>
          <h2 className="text-base font-bold">Liked in TubePlus</h2>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
            {firstPage?.connected && firstPage.channel?.scope?.includes('youtube.force-ssl')
              ? 'Videos liked directly inside TubePlus (synced to YouTube when authorized).'
              : 'Saved locally on this device (does not sync between devices). Connected YouTube accounts use read-only permission unless write access is authorized.'}
          </p>
        </div>

        {localLikedQ.isLoading ? (
          <VideoGridSkeleton count={4} />
        ) : localItems.length === 0 ? (
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">No TubePlus likes yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-x-4 sm:gap-y-8">
            {localItems.map((v) => (
              <VideoCard
                key={`local-like-${v.id}`}
                video={v}
                layout="responsive-compact"
                onSaveToPlaylist={setPlaylistVideo}
                onDownload={setDownloadVideo}
              />
            ))}
          </div>
        )}
      </section>

      <CastSheet open={castOpen} onClose={() => setCastOpen(false)} />
      {playlistVideo && <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />}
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
