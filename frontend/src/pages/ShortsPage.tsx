import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flame,
  ListPlus,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Share2,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { VideoPlayer, type PlayerHandle } from '../components/VideoPlayer';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatRelativeTime, formatViews, resolveMediaUrl } from '../utils/format';
import { isNativeApp, openExternalUrl } from '../native/capacitor';
import type { VideoItem } from '../types';

const SHORTS_INDEX_KEY = 'tubeplus_shorts_active_index';

export function ShortsPage() {
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [activeIndex, setActiveIndex] = useState(() => {
    try {
      const saved = Number(sessionStorage.getItem(SHORTS_INDEX_KEY) || '0');
      return Number.isFinite(saved) && saved >= 0 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [subIds, setSubIds] = useState<Record<string, boolean>>({});
  const playerRef = useRef<PlayerHandle | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const wheelLockRef = useRef(0);

  const shortsQuery = useInfiniteQuery({
    queryKey: ['shorts-feed'],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getHome({
        shorts: true,
        pageToken: pageParam || undefined,
        limit: 15,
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

  const safeIndex = shorts.length > 0 ? Math.min(activeIndex, shorts.length - 1) : 0;
  const currentVideo = shorts[safeIndex];

  useEffect(() => {
    try {
      sessionStorage.setItem(SHORTS_INDEX_KEY, String(safeIndex));
    } catch {
      // ignore
    }
  }, [safeIndex]);

  // Preload only the next 2 upcoming Shorts thumbnails (never mount multiple heavy iframes)
  useEffect(() => {
    const upcoming = [shorts[safeIndex + 1], shorts[safeIndex + 2]].filter(Boolean) as VideoItem[];
    for (const item of upcoming) {
      if (item.thumbnailUrl) {
        const img = new Image();
        img.src = resolveMediaUrl(item.thumbnailUrl);
      }
    }
  }, [safeIndex, shorts]);

  const commentsQuery = useQuery({
    queryKey: ['short-comments', currentVideo?.id],
    queryFn: () => api.getComments(currentVideo!.id, 'top'),
    enabled: commentsOpen && Boolean(currentVideo?.id),
  });

  const likeMutation = useMutation({
    mutationFn: (videoId: string) => api.toggleLike(videoId),
    onSuccess: (res, videoId) => {
      setLikedIds((prev) => ({ ...prev, [videoId]: res.liked }));
      showToast(res.liked ? 'Liked Short' : 'Like removed');
    },
    onError: () => showToast('Could not update like'),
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

  const goToIndex = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= shorts.length) return;
    setActiveIndex(nextIdx);
    setCommentsOpen(false);
    setDescOpen(false);
    setIsPaused(false);
    setDragOffsetY(0);
    if (nextIdx >= shorts.length - 3 && shortsQuery.hasNextPage && !shortsQuery.isFetchingNextPage) {
      void shortsQuery.fetchNextPage();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (commentsOpen || playlistVideo) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        goToIndex(safeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        goToIndex(safeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [safeIndex, shorts.length, commentsOpen, playlistVideo]);

  if (shortsQuery.isLoading) {
    return (
      <div className="min-h-[calc(100dvh-5rem)] flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-[390px] aspect-[9/16] rounded-2xl bg-[#181818] animate-pulse flex flex-col items-center justify-center text-white/70 gap-2">
          <Loader2 className="w-7 h-7 animate-spin text-[#ff0000]" />
          <span className="text-xs">Loading short-form YouTube videos...</span>
        </div>
      </div>
    );
  }

  if (shortsQuery.isError) {
    return (
      <div className="min-h-[calc(100dvh-5rem)] flex items-center justify-center px-4 py-12 text-center">
        <div className="max-w-md space-y-3">
          <Flame className="w-8 h-8 text-[#ff0000] mx-auto" />
          <h1 className="text-lg font-bold">Unable to load Shorts</h1>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
            {shortsQuery.error instanceof Error ? shortsQuery.error.message : 'Check backend connectivity.'}
          </p>
          <button
            type="button"
            onClick={() => void shortsQuery.refetch()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#ff0000] text-white text-sm font-medium"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  if (!currentVideo) {
    return (
      <div className="min-h-[calc(100dvh-5rem)] flex items-center justify-center px-4 py-12 text-center">
        <div className="max-w-md space-y-3">
          <Flame className="w-8 h-8 text-[#ff0000] mx-auto" />
          <h1 className="text-lg font-bold">No short-form YouTube videos available</h1>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
            Short-form discovery uses official YouTube Data API v3 queries for embeddable short-form videos.
          </p>
          <Link to="/" className="inline-block px-5 py-2 rounded-full bg-[#ff0000] text-white text-sm font-medium">
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const isLiked = likedIds[currentVideo.id] ?? Boolean(currentVideo.likedByMe);
  const isSubscribed = subIds[currentVideo.channelId] ?? Boolean(currentVideo.subscribedToChannel);
  const ytWatchUrl =
    currentVideo.sourceUrl ||
    `https://www.youtube.com/watch?v=${encodeURIComponent(currentVideo.sourceId || currentVideo.id.replace(/^yt_/, ''))}`;

  const handleTogglePause = () => {
    if (!playerRef.current) return;
    if (isPaused) {
      playerRef.current.play();
      setIsPaused(false);
    } else {
      playerRef.current.pause();
      setIsPaused(true);
    }
  };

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

  return (
    <div
      className="min-h-[calc(100dvh-4rem)] pb-20 md:pb-6 flex flex-col items-center justify-center px-1.5 sm:px-4 py-1.5 sm:py-4 select-none touch-pan-x"
      onTouchStart={(e) => {
        if (commentsOpen || playlistVideo) return;
        touchStartYRef.current = e.touches[0]?.clientY ?? null;
        setDragOffsetY(0);
      }}
      onTouchMove={(e) => {
        if (touchStartYRef.current === null || commentsOpen || playlistVideo) return;
        const curY = e.touches[0]?.clientY ?? touchStartYRef.current;
        const dy = curY - touchStartYRef.current;
        setDragOffsetY(Math.max(-90, Math.min(90, Math.round(dy * 0.35))));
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
        if (now - wheelLockRef.current < 450) return;
        if (Math.abs(e.deltaY) > 35) {
          wheelLockRef.current = now;
          if (e.deltaY > 0) goToIndex(safeIndex + 1);
          else goToIndex(safeIndex - 1);
        }
      }}
    >
      <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] mb-1.5 flex items-center gap-2">
        <Flame className="w-3.5 h-3.5 text-[#ff0000]" />
        <span>Short-form YouTube discovery (YouTube Data API v3)</span>
        <span>•</span>
        <span>
          {safeIndex + 1} / {shorts.length}
        </span>
      </div>

      <div className="relative flex items-center gap-3 sm:gap-4 w-full justify-center">
        {/* Vertical 9:16 Active Player */}
        <div
          style={{ transform: `translateY(${dragOffsetY}px)` }}
          className="relative w-full max-w-[400px] h-[calc(100dvh-9.2rem)] sm:h-auto sm:aspect-[9/16] sm:max-h-[calc(100dvh-7.5rem)] rounded-2xl overflow-hidden bg-black shadow-2xl border border-white/10 transition-transform duration-200 ease-out"
        >
          <div className="w-full h-full bg-black">
            <VideoPlayer
              ref={playerRef}
              key={currentVideo.id}
              video={currentVideo}
              variant="shorts"
              hasNext={safeIndex + 1 < shorts.length}
              hasPrevious={safeIndex > 0}
              onPlayStateChange={(playing) => setIsPaused(!playing)}
              onNext={() => goToIndex(safeIndex + 1)}
              onPrevious={() => goToIndex(safeIndex - 1)}
            />
          </div>

          {/* Bottom Channel, Title & Description Overlay (positioned above YouTube player bar) */}
          <div className="pointer-events-none absolute inset-x-0 bottom-12 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-3.5 pr-16 text-white space-y-1.5">
            <div className="pointer-events-auto flex items-center gap-2 flex-wrap">
              <Link to={`/channel/${encodeURIComponent(currentVideo.channelId)}`} className="flex items-center gap-2 min-w-0">
                {currentVideo.channelAvatar ? (
                  <img
                    src={resolveMediaUrl(currentVideo.channelAvatar)}
                    alt={currentVideo.channelName}
                    className="w-8 h-8 rounded-full object-cover shrink-0 border border-white/20"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[#ff0000] text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {currentVideo.channelName.charAt(0).toUpperCase()}
                  </div>
                )}
                <span className="text-xs font-semibold truncate max-w-[140px]">{currentVideo.channelName}</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    openAuthModal();
                    return;
                  }
                  subMutation.mutate(currentVideo);
                }}
                className={`px-3 py-1 rounded-full text-[11px] font-semibold ${
                  isSubscribed ? 'bg-white/20 text-white' : 'bg-[#ff0000] text-white'
                }`}
              >
                {isSubscribed ? 'Subscribed' : 'Subscribe'}
              </button>
            </div>
            <p className="text-xs font-medium line-clamp-2 leading-snug">{currentVideo.title}</p>
            {currentVideo.description && (
              <div className="pointer-events-auto">
                <p
                  onClick={() => setDescOpen((d) => !d)}
                  className={`text-[11px] text-white/80 cursor-pointer ${descOpen ? 'max-h-24 overflow-y-auto whitespace-pre-line' : 'line-clamp-1'}`}
                >
                  {currentVideo.description}
                </p>
              </div>
            )}
            <div className="text-[11px] text-white/75">{formatViews(currentVideo.viewsCount)}</div>
          </div>

          {/* Right-side Shorts Action Rail */}
          <div className="absolute right-2 bottom-16 flex flex-col items-center gap-2 text-white z-20">
            <button
              type="button"
              onClick={handleTogglePause}
              aria-label={isPaused ? 'Resume Short' : 'Pause Short'}
              className="flex flex-col items-center gap-0.5"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur flex items-center justify-center">
                {isPaused ? <Play className="w-4 h-4 ml-0.5" /> : <Pause className="w-4 h-4" />}
              </div>
              <span className="text-[10px] font-medium">{isPaused ? 'Play' : 'Pause'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const nextMuted = !muted;
                setMuted(nextMuted);
                playerRef.current?.setMuted(nextMuted);
              }}
              aria-label={muted ? 'Unmute Short' : 'Mute Short'}
              className="flex flex-col items-center gap-0.5"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur flex items-center justify-center">
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </div>
              <span className="text-[10px] font-medium">{muted ? 'Muted' : 'Sound'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                likeMutation.mutate(currentVideo.id);
              }}
              aria-label="Like Short"
              className="flex flex-col items-center gap-0.5"
            >
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur ${
                  isLiked ? 'bg-[#ff0000] text-white' : 'bg-black/60 hover:bg-black/80'
                }`}
              >
                <ThumbsUp className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-medium">
                {currentVideo.likesCount > 0 ? currentVideo.likesCount.toLocaleString() : 'Like'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setCommentsOpen(true)}
              aria-label="Comments"
              className="flex flex-col items-center gap-0.5"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur flex items-center justify-center">
                <MessageSquare className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-medium">Comments</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                setPlaylistVideo(currentVideo);
              }}
              aria-label="Save Short"
              className="flex flex-col items-center gap-0.5"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur flex items-center justify-center">
                <ListPlus className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-medium">Save</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShare()}
              aria-label="Share Short"
              className="flex flex-col items-center gap-0.5"
            >
              <div className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur flex items-center justify-center">
                <Share2 className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-medium">Share</span>
            </button>

            <a
              href={ytWatchUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (isNativeApp()) {
                  e.preventDefault();
                  void openExternalUrl(ytWatchUrl);
                }
              }}
              aria-label="Watch on YouTube"
              className="flex flex-col items-center gap-0.5"
            >
              <div className="w-10 h-10 rounded-full bg-[#ff0000] hover:bg-[#cc0000] flex items-center justify-center">
                <ExternalLink className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-medium">YouTube</span>
            </a>
          </div>
        </div>

        {/* Up / Down Navigation Controls */}
        <div className="hidden sm:flex flex-col gap-2">
          <button
            type="button"
            disabled={safeIndex <= 0}
            onClick={() => goToIndex(safeIndex - 1)}
            aria-label="Previous Short"
            className="w-11 h-11 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] disabled:opacity-35 flex items-center justify-center"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={safeIndex + 1 >= shorts.length && !shortsQuery.hasNextPage}
            onClick={() => goToIndex(safeIndex + 1)}
            aria-label="Next Short"
            className="w-11 h-11 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] disabled:opacity-35 flex items-center justify-center"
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
            className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] p-4 max-h-[75dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#e5e5e5] dark:border-[#303030]">
              <h2 className="font-bold text-sm">YouTube Comments</h2>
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
