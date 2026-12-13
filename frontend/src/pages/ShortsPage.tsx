import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Loader2, X } from 'lucide-react';
import { api } from '../api/client';
import type { PlayerHandle } from '../components/VideoPlayer';
import { ShortsPlayer } from '../components/ShortsPlayer';
import { YouTubeShortsIcon } from '../components/YouTubeIcons';
import { ShortsSkeleton } from '../components/LoadingSkeleton';
import { ErrorState } from '../components/ErrorState';
import { EmptyState } from '../components/EmptyState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatRelativeTime, resolveMediaUrl } from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';
import type { VideoItem } from '../types';

const SHORTS_INDEX_KEY = 'tubeplus_shorts_active_index';

export function ShortsPage() {
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const targetVideoId = searchParams.get('v') || '';
  const [deviceSettings] = useDeviceSettings();
  const [activeIndex, setActiveIndex] = useState(() => {
    try {
      const saved = Number(sessionStorage.getItem(SHORTS_INDEX_KEY) || '0');
      return Number.isFinite(saved) && saved >= 0 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [dislikedIds, setDislikedIds] = useState<Record<string, boolean>>({});
  const [subIds, setSubIds] = useState<Record<string, boolean>>({});
  const playerRef = useRef<PlayerHandle | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const wheelLockRef = useRef(0);
  const preloadedThumbsRef = useRef<Set<string>>(new Set());
  const appliedQueryVideoRef = useRef<string>('');

  const batchLimit = deviceSettings.dataSaverEnabled ? 10 : 20;

  const shortsQuery = useInfiniteQuery({
    queryKey: ['shorts-feed', user?.id ?? 'anon', batchLimit],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getHome({
        shorts: true,
        pageToken: pageParam || undefined,
        limit: batchLimit,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
  });

  const shorts = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    for (const pg of shortsQuery.data?.pages || []) {
      for (const v of pg.items || []) {
        if (seen.has(v.id)) continue;
        seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  }, [shortsQuery.data?.pages]);

  useEffect(() => {
    if (!targetVideoId || appliedQueryVideoRef.current === targetVideoId || shorts.length === 0) return;
    const foundIdx = shorts.findIndex((s) => s.id === targetVideoId || s.sourceId === targetVideoId);
    if (foundIdx >= 0) {
      appliedQueryVideoRef.current = targetVideoId;
      setActiveIndex(foundIdx);
    }
  }, [targetVideoId, shorts]);

  const safeIndex = shorts.length > 0 ? Math.min(activeIndex, shorts.length - 1) : 0;
  const currentVideo = shorts[safeIndex];

  useEffect(() => {
    try {
      sessionStorage.setItem(SHORTS_INDEX_KEY, String(safeIndex));
    } catch {
      // ignore
    }
  }, [safeIndex]);

  // Record Shorts watch history when authenticated
  useEffect(() => {
    if (user && currentVideo?.id) {
      void api.recordHistory({ videoId: currentVideo.id, positionSeconds: 1 }).catch(() => {});
    }
  }, [user?.id, currentVideo?.id]);

  // Preload only the next 2 upcoming Shorts thumbnails (skipped when Data Saver is active)
  useEffect(() => {
    if (deviceSettings.dataSaverEnabled) return;
    const upcoming = [shorts[safeIndex + 1], shorts[safeIndex + 2]].filter(Boolean) as VideoItem[];
    for (const item of upcoming) {
      if (item.thumbnailUrl) {
        const thumbUrl = optimizeThumbnailUrl(resolveMediaUrl(item.thumbnailUrl), false);
        if (thumbUrl && !preloadedThumbsRef.current.has(thumbUrl)) {
          preloadedThumbsRef.current.add(thumbUrl);
          const img = new Image();
          img.src = thumbUrl;
        }
      }
    }
  }, [safeIndex, shorts, deviceSettings.dataSaverEnabled]);

  // Pre-fetch next batch automatically before user reaches the end of the current batch (respecting Data Saver)
  useEffect(() => {
    if (deviceSettings.dataSaverEnabled) return;
    if (shorts.length > 0 && safeIndex >= shorts.length - 4 && shortsQuery.hasNextPage && !shortsQuery.isFetchingNextPage) {
      void shortsQuery.fetchNextPage();
    }
  }, [safeIndex, shorts.length, shortsQuery.hasNextPage, shortsQuery.isFetchingNextPage, shortsQuery.fetchNextPage, deviceSettings.dataSaverEnabled]);

  const commentsQuery = useQuery({
    queryKey: ['short-comments', currentVideo?.id],
    queryFn: () => api.getComments(currentVideo!.id, 'top'),
    enabled: commentsOpen && Boolean(currentVideo?.id),
  });

  const likeMutation = useMutation({
    mutationFn: (videoId: string) => api.toggleLike(videoId),
    onSuccess: (res, videoId) => {
      setLikedIds((prev) => ({ ...prev, [videoId]: res.liked }));
      if (res.liked) setDislikedIds((prev) => ({ ...prev, [videoId]: false }));
      showToast(res.liked ? 'Liked Short' : 'Like removed');
    },
    onError: () => showToast('Could not update like'),
  });

  const dislikeMutation = useMutation({
    mutationFn: (videoId: string) => api.toggleDislike(videoId),
    onSuccess: (res, videoId) => {
      setDislikedIds((prev) => ({ ...prev, [videoId]: res.disliked }));
      if (res.disliked) setLikedIds((prev) => ({ ...prev, [videoId]: false }));
      showToast(res.disliked ? 'Disliked Short' : 'Dislike removed');
    },
    onError: () => showToast('Could not update reaction'),
  });

  const subMutation = useMutation({
    mutationFn: (v: VideoItem) =>
      api.toggleSubscribe(v.channelId, {
        name: v.channelName,
        avatarUrl: v.channelAvatar,
        sourceType: v.sourceType,
      }),
    onSuccess: (res, v) => {
      setSubIds((prev) => ({ ...prev, [v.channelId]: res.subscribed }));
      showToast(res.subscribed ? `Subscribed to ${v.channelName}` : 'Unsubscribed');
    },
    onError: () => showToast('Could not update subscription'),
  });

  const goToIndex = useCallback(
    (nextIdx: number) => {
      if (nextIdx < 0) return;
      if (nextIdx >= shorts.length) {
        if (shortsQuery.hasNextPage && !shortsQuery.isFetchingNextPage) {
          void shortsQuery.fetchNextPage();
        }
        return;
      }
      setActiveIndex(nextIdx);
      setCommentsOpen(false);
      setIsPaused(false);
      setDragOffsetY(0);
    },
    [shorts.length, shortsQuery.hasNextPage, shortsQuery.isFetchingNextPage, shortsQuery.fetchNextPage]
  );

  const handleTogglePause = useCallback(() => {
    if (!playerRef.current) return;
    if (isPaused) {
      playerRef.current.play();
      setIsPaused(false);
    } else {
      playerRef.current.pause();
      setIsPaused(true);
    }
  }, [isPaused]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    playerRef.current?.setMuted(nextMuted);
  }, [muted]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && playerRef.current) {
        playerRef.current.pause();
        setIsPaused(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (commentsOpen || playlistVideo) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        goToIndex(safeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        goToIndex(safeIndex - 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        handleTogglePause();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [safeIndex, goToIndex, handleTogglePause, handleToggleMute, commentsOpen, playlistVideo]);

  if (shortsQuery.isLoading) {
    return <ShortsSkeleton />;
  }

  if (shortsQuery.isError) {
    return (
      <div className="min-h-[calc(100dvh-5rem)] flex items-center justify-center">
        <ErrorState
          title="Unable to load Shorts"
          message="Couldn't load videos. Tap to retry."
          onRetry={() => void shortsQuery.refetch()}
          retrying={shortsQuery.isFetching}
        />
      </div>
    );
  }

  if (!currentVideo) {
    return (
      <div className="min-h-[calc(100dvh-5rem)] flex items-center justify-center">
        <EmptyState
          icon={<YouTubeShortsIcon className="w-6 h-6 text-[#ff0000]" filled />}
          title="No Shorts available right now"
          description="Check back soon or browse trending videos on Home."
          action={
            <Link to="/" className="inline-block px-5 py-2 rounded-full bg-[#ff0000] text-white text-sm font-medium">
              Back to Home
            </Link>
          }
        />
      </div>
    );
  }

  const isLiked = likedIds[currentVideo.id] ?? Boolean(currentVideo.likedByMe);
  const isDisliked = dislikedIds[currentVideo.id] ?? Boolean(currentVideo.dislikedByMe);
  const isSubscribed = subIds[currentVideo.channelId] ?? Boolean(currentVideo.subscribedToChannel);

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/watch/${encodeURIComponent(currentVideo.id)}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: currentVideo.title, url: shareUrl });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Short link copied');
    } catch {
      showToast(shareUrl);
    }
  };

  const atEndOfLoaded = safeIndex + 1 >= shorts.length;

  return (
    <div
      className="min-h-[calc(100dvh-3.5rem)] sm:min-h-[calc(100dvh-3.5rem)] pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-4 flex flex-col items-center justify-start sm:justify-center px-0 sm:px-4 pt-0 sm:py-3 select-none overscroll-contain touch-none sm:touch-auto bg-black sm:bg-transparent"
      onTouchStart={(e) => {
        if (commentsOpen || playlistVideo) return;
        touchStartYRef.current = e.touches[0]?.clientY ?? null;
        setDragOffsetY(0);
      }}
      onTouchMove={(e) => {
        if (touchStartYRef.current === null || commentsOpen || playlistVideo) return;
        const curY = e.touches[0]?.clientY ?? touchStartYRef.current;
        const dy = curY - touchStartYRef.current;
        setDragOffsetY(Math.max(-96, Math.min(96, Math.round(dy * 0.35))));
      }}
      onTouchEnd={(e) => {
        if (touchStartYRef.current === null) return;
        const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
        const delta = touchStartYRef.current - endY;
        touchStartYRef.current = null;
        setDragOffsetY(0);
        if (Math.abs(delta) > 45) {
          if (delta > 0) goToIndex(safeIndex + 1);
          else goToIndex(safeIndex - 1);
        }
      }}
      onWheel={(e) => {
        if (commentsOpen || playlistVideo) return;
        const now = Date.now();
        if (now - wheelLockRef.current < 420) return;
        if (Math.abs(e.deltaY) > 35) {
          wheelLockRef.current = now;
          if (e.deltaY > 0) goToIndex(safeIndex + 1);
          else goToIndex(safeIndex - 1);
        }
      }}
    >
      {/* Progress & Browsing Status Indicator (desktop only so mobile fills frame cleanly under header) */}
      <div className="hidden sm:flex text-xs text-[#606060] dark:text-[#aaaaaa] mb-1.5 items-center gap-2">
        <YouTubeShortsIcon className="w-3.5 h-3.5 text-[#ff0000]" filled />
        <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">Shorts</span>
        <span>•</span>
        <span>
          {safeIndex + 1} of {shorts.length} videos
        </span>
        {shortsQuery.isFetchingNextPage && (
          <>
            <span>•</span>
            <span className="inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              Loading videos...
            </span>
          </>
        )}
        {!shortsQuery.isFetchingNextPage && !shortsQuery.hasNextPage && atEndOfLoaded && (
          <>
            <span>•</span>
            <span>You're all caught up.</span>
          </>
        )}
      </div>

      <div className="relative flex items-center gap-3 sm:gap-4 w-full justify-center">
        <ShortsPlayer
          video={currentVideo}
          playerRef={playerRef}
          isPaused={isPaused}
          muted={muted}
          isLiked={isLiked}
          isDisliked={isDisliked}
          isSubscribed={isSubscribed}
          hasNext={safeIndex + 1 < shorts.length}
          hasPrevious={safeIndex > 0}
          dragOffsetY={dragOffsetY}
          onPlayStateChange={(playing) => setIsPaused(!playing)}
          onTogglePause={handleTogglePause}
          onToggleMute={handleToggleMute}
          onLike={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            likeMutation.mutate(currentVideo.id);
          }}
          onDislike={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            dislikeMutation.mutate(currentVideo.id);
          }}
          onOpenComments={() => setCommentsOpen(true)}
          onSaveToPlaylist={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            setPlaylistVideo(currentVideo);
          }}
          onShare={() => void handleShare()}
          onSubscribe={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            subMutation.mutate(currentVideo);
          }}
          onNext={() => goToIndex(safeIndex + 1)}
          onPrevious={() => goToIndex(safeIndex - 1)}
        />

        {/* Desktop Up / Down Navigation Controls */}
        <div className="hidden sm:flex flex-col gap-2">
          <button
            type="button"
            disabled={safeIndex <= 0}
            onClick={() => goToIndex(safeIndex - 1)}
            aria-label="Previous Short"
            className="w-11 h-11 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] disabled:opacity-35 flex items-center justify-center transition-colors"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={safeIndex + 1 >= shorts.length && !shortsQuery.hasNextPage}
            onClick={() => goToIndex(safeIndex + 1)}
            aria-label="Next Short"
            className="w-11 h-11 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] disabled:opacity-35 flex items-center justify-center transition-colors"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Comments Drawer */}
      {commentsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
          onClick={() => setCommentsOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] p-4 max-h-[75dvh] flex flex-col pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#e5e5e5] dark:border-[#303030]">
              <h2 className="font-bold text-sm">Comments</h2>
              <button
                type="button"
                onClick={() => setCommentsOpen(false)}
                className="p-1.5 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#333]"
                aria-label="Close comments"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto py-3 space-y-3">
              {commentsQuery.isLoading ? (
                <div className="text-xs text-[#888]">Loading comments...</div>
              ) : commentsQuery.data?.disabled || commentsQuery.data?.reason ? (
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                  {commentsQuery.data.reason || 'Comments are turned off for this video.'}
                </div>
              ) : !commentsQuery.data?.items.length ? (
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">No comments yet.</div>
              ) : (
                commentsQuery.data.items.map((c) => (
                  <div key={c.id} className="flex gap-2.5 text-xs">
                    {c.authorAvatar ? (
                      <img src={c.authorAvatar} alt={c.authorName} className="w-7 h-7 rounded-full object-cover shrink-0" />
                    ) : (
                      <div className="w-7 h-7 rounded-full bg-[#3ea6ff] text-white flex items-center justify-center shrink-0">
                        {c.authorName.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">
                        {c.authorName}{' '}
                        <span className="font-normal text-[#888]">{formatRelativeTime(c.createdAt)}</span>
                      </div>
                      <p className="mt-0.5 break-words">{c.content}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
