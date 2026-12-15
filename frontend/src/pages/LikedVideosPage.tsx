import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { RefreshCw, ShieldCheck, ThumbsUp } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { openOAuthUrl } from '../native/capacitor';
import { VideoGrid } from '../components/VideoGrid';
import { VideoGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import type { VideoItem } from '../types';

export function LikedVideosPage() {
  const { user, openAuthModal } = useAuth();
  const [refreshNonce, setRefreshNonce] = useState(0);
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

  const handleGoogleSignInForYouTube = async () => {
    try {
      sessionStorage.setItem('tubeplus_oauth_return', '/liked');
      const res = await api.getGoogleAuthUrl();
      if (res.enabled && res.authUrl) {
        await openOAuthUrl(res.authUrl);
        return;
      }
      openAuthModal();
    } catch {
      openAuthModal();
    }
  };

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
    <div className="max-w-[2000px] mx-auto px-3 sm:px-6 py-4 pb-24 md:pb-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-[#ff0000]/10 text-[#ff0000] flex items-center justify-center shrink-0">
            <ThumbsUp className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold flex items-center gap-2 flex-wrap">
              <span>Liked videos</span>
              {firstPage?.connected && firstPage.channel && (
                <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#606060] dark:text-[#aaaaaa]">
                  {firstPage.channel.channelTitle}
                </span>
              )}
            </h1>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              {firstPage?.connected
                ? firstPage.errorCode
                  ? 'Additional read permission required to sync your liked library'
                  : 'Private • Synced'
                : 'Sign in with Google to sync your liked videos'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {firstPage?.connected && (
            <button
              type="button"
              onClick={() => setRefreshNonce((n) => n + 1)}
              disabled={ytLikedQ.isFetching}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ytLikedQ.isFetching ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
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
              onClick={() => void handleGoogleSignInForYouTube()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-semibold hover:opacity-90"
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
                  onClick={() => void handleGoogleSignInForYouTube()}
                  className="px-4 py-2 rounded-full bg-[#ff0000] text-white text-xs font-semibold"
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
            <VideoGrid videos={ytItems} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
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
          <VideoGrid videos={localItems} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
        )}
      </section>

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
