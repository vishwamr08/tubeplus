import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  EyeOff,
  FileText,
  Gauge,
  ListPlus,
  MessageSquare,
  Pause,
  Play,
  Repeat,
  Search,
  Send,
  Share2,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  UserX,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api } from '../api/client';
import type { PlayerHandle } from '../components/VideoPlayer';
import { ShortsPlayer } from '../components/ShortsPlayer';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { YouTubeMoreHorizontalIcon, YouTubeShortsIcon } from '../components/YouTubeIcons';
import { ShortsSkeleton } from '../components/LoadingSkeleton';
import { ErrorState } from '../components/ErrorState';
import { EmptyState } from '../components/EmptyState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import { BottomSheet } from '../components/BottomSheet';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { decodeHtmlEntities, formatCompactCount, formatRelativeTime, formatShortRelativeTime, resolveMediaUrl } from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';
import {
  FEEDBACK_CHANGED_EVENT,
  HISTORY_CHANGED_EVENT,
  IDB_HYDRATED_EVENT,
} from '../utils/indexedDb';
import { LOCAL_HISTORY_DB_UPDATED_EVENT, recordTubePlusWatchSession } from '../utils/historyDb';
import { deriveAccountKey } from '../utils/historyRecoveryCoordinator';
import {
  buildShortsInterestProfile,
  getShownVideoIds,
  isShortVideo,
  isValidPlayableVideo,
  rankAndDiversifyHomeFeed,
  recordShownVideos,
  recordSkippedShortTopic,
} from '../utils/recommendations';
import type { VideoItem } from '../types';

const SHORTS_STATE_KEY = 'tubeplus_shorts_state_v2';

function readShortsState(): { index: number; muted: boolean; paused: boolean } {
  try {
    const raw = sessionStorage.getItem(SHORTS_STATE_KEY);
    if (!raw) {
      const legacy = Number(sessionStorage.getItem('tubeplus_shorts_active_index') || '0');
      return { index: Number.isFinite(legacy) && legacy >= 0 ? legacy : 0, muted: false, paused: false };
    }
    const parsed = JSON.parse(raw) as { index?: number; muted?: boolean; paused?: boolean };
    return {
      index: typeof parsed.index === 'number' && parsed.index >= 0 ? parsed.index : 0,
      muted: Boolean(parsed.muted),
      paused: Boolean(parsed.paused),
    };
  } catch {
    return { index: 0, muted: false, paused: false };
  }
}

export function ShortsPage({ isTabActive = true }: { isTabActive?: boolean } = {}) {
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: routeShortId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const targetVideoId = routeShortId || searchParams.get('v') || '';
  const [deviceSettings] = useDeviceSettings();
  const initialState = useMemo(() => readShortsState(), []);
  const [activeIndex, setActiveIndex] = useState(initialState.index);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentSort, setCommentSort] = useState<'top' | 'newest'>('top');
  const [commentText, setCommentText] = useState('');
  const [muted, setMuted] = useState(initialState.muted);
  const [isPaused, setIsPaused] = useState(initialState.paused);
  const [moreOpen, setMoreOpen] = useState(false);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [hiddenShortIds, setHiddenShortIds] = useState<Record<string, boolean>>({});
  const [hiddenChannelIds, setHiddenChannelIds] = useState<Record<string, boolean>>({});
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [dislikedIds, setDislikedIds] = useState<Record<string, boolean>>({});
  const [subIds, setSubIds] = useState<Record<string, boolean>>({});
  const [profileTick, setProfileTick] = useState(0);
  const playerRef = useRef<PlayerHandle | null>(null);
  const manualPausedRef = useRef(initialState.paused);
  const shortViewedAtRef = useRef<number>(Date.now());
  const shortInteractedRef = useRef<boolean>(false);
  const touchStartYRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragYRef = useRef(0);
  const wheelLockRef = useRef(0);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
    };
  }, []);
  const preloadedThumbsRef = useRef<Set<string>>(new Set());
  const appliedQueryVideoRef = useRef<string>('');

  const batchLimit = deviceSettings.dataSaverEnabled ? 10 : 20;

  useEffect(() => {
    const bump = () => setProfileTick((n) => n + 1);
    window.addEventListener(IDB_HYDRATED_EVENT, bump);
    window.addEventListener(HISTORY_CHANGED_EVENT, bump);
    window.addEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, bump);
    window.addEventListener(FEEDBACK_CHANGED_EVENT, bump);
    return () => {
      window.removeEventListener(IDB_HYDRATED_EVENT, bump);
      window.removeEventListener(HISTORY_CHANGED_EVENT, bump);
      window.removeEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, bump);
      window.removeEventListener(FEEDBACK_CHANGED_EVENT, bump);
    };
  }, []);

  const shortsProfile = useMemo(() => buildShortsInterestProfile(user?.id), [user?.id, profileTick]);

  const shortsQuery = useInfiniteQuery({
    queryKey: ['shorts-feed', user?.id ?? 'anon', batchLimit],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const exclude = pageParam ? undefined : getShownVideoIds(user?.id, 'shorts').slice(-60);
      const res = await api.getHome({
        shorts: true,
        pageToken: pageParam || undefined,
        limit: batchLimit,
        exclude: exclude && exclude.length > 0 ? exclude : undefined,
      });
      const validShorts = (res.items || []).filter((v) => isShortVideo(v) && isValidPlayableVideo(v));
      if (validShorts.length > 0) {
        recordShownVideos(user?.id, validShorts.map((v) => v.id), 'shorts');
      }
      return { ...res, items: validShorts };
    },
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
  });

  const shorts = useMemo(() => {
    const seen = new Set<string>();
    const raw: VideoItem[] = [];
    for (const pg of shortsQuery.data?.pages || []) {
      for (const v of pg.items || []) {
        if (seen.has(v.id) || !isShortVideo(v) || !isValidPlayableVideo(v)) continue;
        if (hiddenShortIds[v.id]) continue;
        if (v.channelId && hiddenChannelIds[v.channelId]) continue;
        seen.add(v.id);
        raw.push({ ...v, isShort: true });
      }
    }
    if (shortsProfile.hasSignals) {
      return rankAndDiversifyHomeFeed(raw, shortsProfile, {
        rerank: true,
        shortsOnly: true,
        maxConsecutiveCategory: 4,
        maxPerChannelWindow: 3,
      });
    }
    return raw;
  }, [shortsQuery.data?.pages, shortsProfile, hiddenShortIds, hiddenChannelIds]);

  useEffect(() => {
    if (!isTabActive || !targetVideoId || appliedQueryVideoRef.current === targetVideoId || shorts.length === 0) return;
    const foundIdx = shorts.findIndex((s) => s.id === targetVideoId || s.sourceId === targetVideoId);
    if (foundIdx >= 0) {
      appliedQueryVideoRef.current = targetVideoId;
      setActiveIndex(foundIdx);
    }
  }, [isTabActive, targetVideoId, shorts]);

  useEffect(() => {
    if (!isTabActive) {
      playerRef.current?.pause();
      setIsPaused(true);
    } else if (!manualPausedRef.current) {
      playerRef.current?.play();
      setIsPaused(false);
    }
  }, [isTabActive]);

  const safeIndex = shorts.length > 0 ? Math.min(activeIndex, shorts.length - 1) : 0;
  const currentVideo = shorts[safeIndex];

  useEffect(() => {
    setMoreOpen(false);
    setDescriptionOpen(false);
    setContextMenuOpen(false);
    shortViewedAtRef.current = Date.now();
    shortInteractedRef.current = false;
  }, [safeIndex]);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        SHORTS_STATE_KEY,
        JSON.stringify({ index: safeIndex, muted, paused: manualPausedRef.current })
      );
    } catch {
      // ignore
    }
  }, [safeIndex, muted, isPaused]);

  const recordedStartsRef = useRef<Set<string>>(new Set());
  const shortsSessionIdsRef = useRef<Map<string, string>>(new Map());

  // Preload the next 2 upcoming Shorts thumbnails & next Short video metadata/buffer (skipped when Data Saver is active)
  useEffect(() => {
    if (!isTabActive || deviceSettings.dataSaverEnabled) return;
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
  }, [isTabActive, safeIndex, shorts, deviceSettings.dataSaverEnabled]);

  // Pre-fetch next batch automatically before user reaches the end of the current batch (respecting Data Saver)
  useEffect(() => {
    if (!isTabActive || deviceSettings.dataSaverEnabled) return;
    if (shorts.length > 0 && safeIndex >= shorts.length - 5 && shortsQuery.hasNextPage && !shortsQuery.isFetchingNextPage) {
      void shortsQuery.fetchNextPage();
    }
  }, [isTabActive, safeIndex, shorts.length, shortsQuery.hasNextPage, shortsQuery.isFetchingNextPage, shortsQuery.fetchNextPage, deviceSettings.dataSaverEnabled]);

  const commentsQuery = useQuery({
    queryKey: ['short-comments', currentVideo?.id, commentSort],
    queryFn: () => api.getComments(currentVideo!.id, commentSort),
    enabled: commentsOpen && Boolean(currentVideo?.id),
  });

  const likeMutation = useMutation({
    mutationFn: (video: VideoItem) => api.toggleLike(video.id, video),
    onMutate: (video) => {
      const prevLiked = likedIds[video.id] ?? Boolean(video.likedByMe);
      const prevDisliked = dislikedIds[video.id] ?? Boolean(video.dislikedByMe);
      setLikedIds((prev) => ({ ...prev, [video.id]: !prevLiked }));
      if (!prevLiked) setDislikedIds((prev) => ({ ...prev, [video.id]: false }));
      return { prevLiked, prevDisliked, videoId: video.id };
    },
    onSuccess: (res, video) => {
      setLikedIds((prev) => ({ ...prev, [video.id]: res.liked }));
      if (res.liked) setDislikedIds((prev) => ({ ...prev, [video.id]: false }));
      void qc.invalidateQueries({ queryKey: ['liked'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast(res.liked ? 'Liked Short' : 'Like removed');
    },
    onError: (_err, _v, ctx) => {
      if (ctx) {
        setLikedIds((prev) => ({ ...prev, [ctx.videoId]: ctx.prevLiked }));
        setDislikedIds((prev) => ({ ...prev, [ctx.videoId]: ctx.prevDisliked }));
      }
      showToast('Could not update like');
    },
  });

  const dislikeMutation = useMutation({
    mutationFn: (videoId: string) => api.toggleDislike(videoId),
    onMutate: (videoId) => {
      const target = shorts.find((s) => s.id === videoId);
      const prevDisliked = dislikedIds[videoId] ?? Boolean(target?.dislikedByMe);
      const prevLiked = likedIds[videoId] ?? Boolean(target?.likedByMe);
      setDislikedIds((prev) => ({ ...prev, [videoId]: !prevDisliked }));
      if (!prevDisliked) setLikedIds((prev) => ({ ...prev, [videoId]: false }));
      return { prevDisliked, prevLiked, videoId };
    },
    onSuccess: (res, videoId) => {
      setDislikedIds((prev) => ({ ...prev, [videoId]: res.disliked }));
      if (res.disliked) setLikedIds((prev) => ({ ...prev, [videoId]: false }));
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast(res.disliked ? 'Disliked Short' : 'Dislike removed');
    },
    onError: (_err, _id, ctx) => {
      if (ctx) {
        setDislikedIds((prev) => ({ ...prev, [ctx.videoId]: ctx.prevDisliked }));
        setLikedIds((prev) => ({ ...prev, [ctx.videoId]: ctx.prevLiked }));
      }
      showToast('Could not update reaction');
    },
  });

  const subMutation = useMutation({
    mutationFn: (v: VideoItem) =>
      api.toggleSubscribe(v.channelId, {
        name: v.channelName,
        avatarUrl: v.channelAvatar,
        sourceType: v.sourceType,
      }),
    onMutate: (v) => {
      const prevSub = subIds[v.channelId] ?? Boolean(v.subscribedToChannel);
      setSubIds((prev) => ({ ...prev, [v.channelId]: !prevSub }));
      return { prevSub, channelId: v.channelId };
    },
    onSuccess: (res, v) => {
      setSubIds((prev) => ({ ...prev, [v.channelId]: res.subscribed }));
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast(res.subscribed ? `Subscribed to ${v.channelName}` : 'Unsubscribed');
    },
    onError: (_err, _v, ctx) => {
      if (ctx) {
        setSubIds((prev) => ({ ...prev, [ctx.channelId]: ctx.prevSub }));
      }
      showToast('Could not update subscription');
    },
  });

  const postCommentMutation = useMutation({
    mutationFn: (content: string) => api.addComment(currentVideo!.id, content),
    onSuccess: () => {
      setCommentText('');
      void qc.invalidateQueries({ queryKey: ['short-comments', currentVideo?.id] });
      showToast('Comment posted');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Unable to post comment'),
  });

  const watchLaterMutation = useMutation({
    mutationFn: (v: VideoItem) => api.toggleWatchLater(v.id, v),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['watch-later'] });
      showToast(res.saved ? 'Saved to Watch later' : 'Removed from Watch later');
    },
    onError: () => showToast('Sign in to save videos to Watch later'),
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
      // Track quick-swiped/skipped Shorts separately from normal Home feed preferences.
      const prevShort = shorts[safeIndex];
      const dwellMs = Date.now() - shortViewedAtRef.current;
      if (
        nextIdx > safeIndex &&
        prevShort &&
        dwellMs > 0 &&
        dwellMs < 2000 &&
        !shortInteractedRef.current &&
        !manualPausedRef.current
      ) {
        recordSkippedShortTopic(`${prevShort.title || ''} ${prevShort.category || ''}`, user?.id);
      }
      setActiveIndex(nextIdx);
      setCommentsOpen(false);
      setDescriptionOpen(false);
      setContextMenuOpen(false);
      setMoreOpen(false);
      manualPausedRef.current = false;
      setIsPaused(false);
      setDragOffsetY(0);
    },
    [shorts, safeIndex, user?.id, shortsQuery.hasNextPage, shortsQuery.isFetchingNextPage, shortsQuery.fetchNextPage]
  );

  const handleTogglePause = useCallback(() => {
    if (!playerRef.current) return;
    if (isPaused) {
      playerRef.current.play();
      manualPausedRef.current = false;
      setIsPaused(false);
    } else {
      playerRef.current.pause();
      manualPausedRef.current = true;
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
      } else if (document.visibilityState === 'visible' && !manualPausedRef.current && playerRef.current) {
        playerRef.current.play();
        setIsPaused(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (commentsOpen || descriptionOpen || contextMenuOpen || moreOpen || playlistVideo) return;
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
  }, [safeIndex, goToIndex, handleTogglePause, handleToggleMute, commentsOpen, descriptionOpen, contextMenuOpen, moreOpen, playlistVideo]);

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

  const handleCopyLink = async () => {
    const shareUrl = `${window.location.origin}/shorts/${encodeURIComponent(currentVideo.id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Link copied to clipboard');
    } catch {
      showToast(shareUrl);
    }
  };

  const handleToggleCaptions = () => {
    if (playerRef.current) {
      const next = playerRef.current.toggleCaptions();
      setCaptionsOn(next);
      showToast(next ? 'Captions turned on' : 'Captions turned off');
    } else {
      setCaptionsOn((p) => {
        const next = !p;
        showToast(next ? 'Captions turned on' : 'Captions turned off');
        return next;
      });
    }
  };

  const handleToggleLoop = () => {
    if (playerRef.current) {
      const next = playerRef.current.toggleLoop();
      setLoopEnabled(next);
      showToast(next ? 'Loop turned on' : 'Loop turned off');
    } else {
      setLoopEnabled((p) => {
        const next = !p;
        showToast(next ? 'Loop turned on' : 'Loop turned off');
        return next;
      });
    }
  };

  const handleNotInterested = async () => {
    const target = currentVideo;
    setContextMenuOpen(false);
    setHiddenShortIds((prev) => ({ ...prev, [target.id]: true }));
    showToast('Short hidden from your feed');
    try {
      await api.saveRecommendationFeedback({
        videoId: target.id,
        feedbackType: 'not_interested',
      });
    } catch {
      // local hide remains active
    }
  };

  const handleDontRecommendChannel = async () => {
    const target = currentVideo;
    const chId = target.channelId || target.channelName;
    setContextMenuOpen(false);
    if (!chId) return;
    setHiddenChannelIds((prev) => ({ ...prev, [chId]: true }));
    showToast(`Won't recommend Shorts from ${decodeHtmlEntities(target.channelName)}`);
    try {
      await api.saveRecommendationFeedback({
        channelId: chId,
        feedbackType: 'dont_recommend_channel',
      });
    } catch {
      // local hide remains active
    }
  };

  const nextShort = !deviceSettings.dataSaverEnabled ? shorts[safeIndex + 1] : undefined;
  const anySheetOpen = commentsOpen || descriptionOpen || contextMenuOpen || Boolean(playlistVideo);
  const currentChannelName = decodeHtmlEntities(currentVideo.channelName);
  const currentTitle = decodeHtmlEntities(currentVideo.title);
  const currentHandle = currentVideo.channelHandle || `@${currentChannelName.replace(/\s+/g, '').toLowerCase()}`;
  const currentLiked = likedIds[currentVideo.id] ?? Boolean(currentVideo.likedByMe);
  const currentSubscribed = subIds[currentVideo.channelId] ?? Boolean(currentVideo.subscribedToChannel);

  return (
    <div
      className="min-h-[calc(100dvh-3.5rem)] pb-[calc(57px+env(safe-area-inset-bottom,0px))] md:pb-4 flex flex-col items-center justify-start md:justify-center px-0 md:px-4 pt-0 md:py-3 select-none overscroll-contain touch-none md:touch-auto bg-black md:bg-transparent"
      onTouchStart={(e) => {
        if (anySheetOpen || moreOpen) return;
        touchStartYRef.current = e.touches[0]?.clientY ?? null;
        setDragOffsetY(0);
      }}
      onTouchMove={(e) => {
        if (touchStartYRef.current === null || anySheetOpen || moreOpen) return;
        const curY = e.touches[0]?.clientY ?? touchStartYRef.current;
        const dy = curY - touchStartYRef.current;
        pendingDragYRef.current = Math.max(-96, Math.min(96, Math.round(dy * 0.35)));
        if (dragRafRef.current !== null) return;
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          setDragOffsetY(pendingDragYRef.current);
        });
      }}
      onTouchEnd={(e) => {
        if (touchStartYRef.current === null) return;
        if (dragRafRef.current !== null) {
          cancelAnimationFrame(dragRafRef.current);
          dragRafRef.current = null;
        }
        const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
        const delta = touchStartYRef.current - endY;
        touchStartYRef.current = null;
        pendingDragYRef.current = 0;
        setDragOffsetY(0);
        if (Math.abs(delta) > 45) {
          if (delta > 0) goToIndex(safeIndex + 1);
          else goToIndex(safeIndex - 1);
        }
      }}
      onWheel={(e) => {
        if (anySheetOpen || moreOpen) return;
        const now = Date.now();
        if (now - wheelLockRef.current < 420) return;
        if (Math.abs(e.deltaY) > 35) {
          wheelLockRef.current = now;
          if (e.deltaY > 0) goToIndex(safeIndex + 1);
          else goToIndex(safeIndex - 1);
        }
      }}
    >
      {/* Hidden preloader for upcoming uploaded/HLS Short media */}
      {isTabActive && nextShort && !nextShort.id.startsWith('yt_') && (nextShort.streamUrl || nextShort.mp4Url || nextShort.hlsUrl) && (
        <div className="sr-only pointer-events-none" aria-hidden="true">
          <video
            key={`preload-${nextShort.id}`}
            src={resolveMediaUrl(nextShort.mp4Url || nextShort.streamUrl || nextShort.hlsUrl || '')}
            preload="auto"
            muted
            playsInline
          />
        </div>
      )}

      <div className="relative flex items-center gap-3 sm:gap-4 w-full justify-center">
        {/* Top Mobile Overlay Bar with proper Android status-bar safe-area wrapper */}
        <div
          className={`md:hidden fixed top-0 inset-x-0 z-40 pt-[env(safe-area-inset-top,0px)] pointer-events-none ${
            commentsOpen ? '' : 'bg-gradient-to-b from-black/80 via-black/40 to-transparent'
          }`}
          aria-label="Shorts top bar"
        >
          <div className="h-14 px-2 flex items-center justify-between">
            <div className="pointer-events-auto flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (commentsOpen) {
                    setCommentsOpen(false);
                  } else if (descriptionOpen) {
                    setDescriptionOpen(false);
                  } else if (window.history.length > 1) {
                    navigate(-1);
                  } else {
                    navigate('/');
                  }
                }}
                aria-label="Back"
                className="w-10 h-10 rounded-full flex items-center justify-center text-white drop-shadow hover:bg-black/30 shrink-0"
              >
                <ArrowLeft className="w-6 h-6" />
              </button>
              {!commentsOpen && (
                <span className="text-[18px] font-bold tracking-tight text-white drop-shadow select-none">
                  Shorts
                </span>
              )}
            </div>

            {!commentsOpen && (
              <div className="pointer-events-auto flex items-center gap-0.5 shrink-0">
                <Link
                  to="/search"
                  aria-label="Search Shorts"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-white drop-shadow hover:bg-black/30"
                >
                  <Search className="w-6 h-6" />
                </Link>
                <button
                  type="button"
                  onClick={() => setMoreOpen((p) => !p)}
                  aria-label="More Short actions"
                  aria-expanded={moreOpen}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-white drop-shadow hover:bg-black/30"
                >
                  <YouTubeMoreHorizontalIcon className="w-6 h-6" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Clipped 3-slot preloaded vertical Shorts carousel (shrinks cleanly above Comments sheet on mobile) */}
        <div
          className={`relative md:h-[min(calc(100dvh-88px),860px)] md:w-[calc(min(calc(100dvh-88px),860px)*9/16+80px)] overflow-hidden transition-all duration-200 bg-black md:bg-transparent isolate ${
            commentsOpen
              ? 'h-[30dvh] w-[calc(30dvh*9/16)] mx-auto md:mx-0 md:h-[min(calc(100dvh-88px),860px)]'
              : 'w-full h-[calc(100dvh-57px-env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {(deviceSettings.dataSaverEnabled
            ? [safeIndex]
            : [safeIndex - 1, safeIndex, safeIndex + 1].filter((i) => i >= 0 && i < shorts.length)
          ).map((slotIdx) => {
            const slotVideo = shorts[slotIdx];
            if (!slotVideo) return null;
            const slotActive = slotIdx === safeIndex;
            const slotLiked = likedIds[slotVideo.id] ?? Boolean(slotVideo.likedByMe);
            const slotDisliked = dislikedIds[slotVideo.id] ?? Boolean(slotVideo.dislikedByMe);
            const slotSubscribed = subIds[slotVideo.channelId] ?? Boolean(slotVideo.subscribedToChannel);
            const initialLiked = Boolean(slotVideo.likedByMe);
            const optimisticLikes = Math.max(
              0,
              (slotVideo.likesCount || 0) + (slotLiked === initialLiked ? 0 : slotLiked ? 1 : -1)
            );
            const offsetPct = (slotIdx - safeIndex) * 100;
            return (
              <div
                key={slotVideo.id}
                aria-hidden={!slotActive}
                style={{
                  transform: `translate3d(0, calc(${offsetPct}% + ${dragOffsetY}px), 0)`,
                  transition: dragOffsetY !== 0 ? 'none' : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                  zIndex: slotActive ? 10 : 0,
                  visibility: slotActive || dragOffsetY !== 0 ? 'visible' : 'hidden',
                }}
                className={`absolute inset-0 overflow-hidden will-change-transform ${slotActive ? '' : 'pointer-events-none'}`}
              >
                <ShortsPlayer
                  video={{ ...slotVideo, likesCount: optimisticLikes }}
                  playerRef={slotActive ? playerRef : undefined}
                  isActive={slotActive && isTabActive}
                  hideMobileOverlay={commentsOpen}
                  hideVideoSurfaceForSheet={descriptionOpen || contextMenuOpen || moreOpen}
                  isPaused={slotActive && isTabActive ? isPaused : true}
                  muted={muted}
                  isLiked={slotLiked}
                  isDisliked={slotDisliked}
                  isSubscribed={slotSubscribed}
                  hasNext={safeIndex + 1 < shorts.length}
                  hasPrevious={safeIndex > 0}
                  onPlayStateChange={(playing) => {
                    if (!slotActive) return;
                    setIsPaused(!playing);
                  }}
                  onPlaybackStart={(sec, dur) => {
                    if (!slotActive) return;
                    const key = `${user?.id || 'guest'}::${slotVideo.id}`;
                    if (recordedStartsRef.current.has(key)) return;
                    recordedStartsRef.current.add(key);
                    const effDur = Math.floor(dur || slotVideo.durationSeconds || 0);
                    const sessionId = `short::${key}::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`;
                    shortsSessionIdsRef.current.set(key, sessionId);
                    if (!deviceSettings.historyPaused) {
                      void recordTubePlusWatchSession({
                        sessionId,
                        accountKey: deriveAccountKey(user),
                        videoId: slotVideo.id,
                        title: slotVideo.title,
                        channelName: slotVideo.channelName,
                        channelId: slotVideo.channelId,
                        channelAvatar: slotVideo.channelAvatar,
                        thumbnailUrl: slotVideo.thumbnailUrl,
                        videoUrl: slotVideo.sourceUrl || `https://www.youtube.com/shorts/${slotVideo.sourceId}`,
                        durationSeconds: effDur,
                        positionSeconds: Math.floor(sec),
                        watchDurationDeltaSeconds: 1,
                        completed: false,
                        isShort: true,
                        eventKind: 'start',
                      }).catch(() => {});
                    }
                    void api
                      .recordHistory({
                        videoId: slotVideo.id,
                        positionSeconds: Math.floor(sec),
                        watchedDurationSeconds: 1,
                        durationSeconds: effDur,
                        completed: false,
                        video: slotVideo,
                      })
                      .catch(() => {});
                  }}
                  onProgress={(sec, dur, delta, isFlushing) => {
                    if (!slotActive) return;
                    const effDur = Math.floor(dur || slotVideo.durationSeconds || 0);
                    const cleanPos = Math.floor(sec);
                    const cleanDelta = Math.max(0, Math.floor(delta || 0));
                    if (cleanPos <= 0 && cleanDelta <= 0) return;
                    const key = `${user?.id || 'guest'}::${slotVideo.id}`;
                    const isCompleted = effDur > 0 && cleanPos / effDur >= 0.9;
                    if (!deviceSettings.historyPaused) {
                      let sessionId = shortsSessionIdsRef.current.get(key);
                      if (!sessionId) {
                        sessionId = `short::${key}::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`;
                        shortsSessionIdsRef.current.set(key, sessionId);
                      }
                      void recordTubePlusWatchSession({
                        sessionId,
                        accountKey: deriveAccountKey(user),
                        videoId: slotVideo.id,
                        title: slotVideo.title,
                        channelName: slotVideo.channelName,
                        channelId: slotVideo.channelId,
                        channelAvatar: slotVideo.channelAvatar,
                        thumbnailUrl: slotVideo.thumbnailUrl,
                        videoUrl: slotVideo.sourceUrl || `https://www.youtube.com/shorts/${slotVideo.sourceId}`,
                        durationSeconds: effDur,
                        positionSeconds: cleanPos,
                        watchDurationDeltaSeconds: cleanDelta,
                        completed: isCompleted,
                        isShort: true,
                        eventKind: isCompleted ? 'complete' : 'progress',
                      }).catch(() => {});
                    }
                    void api
                      .recordHistory({
                        videoId: slotVideo.id,
                        positionSeconds: cleanPos,
                        watchedDurationSeconds: cleanDelta,
                        durationSeconds: effDur,
                        completed: isCompleted,
                        video: slotVideo,
                        keepalive: isFlushing,
                      })
                      .then(() => {
                        if (cleanDelta > 0 || isCompleted) {
                          void qc.invalidateQueries({ queryKey: ['history'] });
                        }
                      })
                      .catch(() => {});
                  }}
                  onTogglePause={handleTogglePause}
                  onLike={() => {
                    if (!user) {
                      openAuthModal();
                      return;
                    }
                    shortInteractedRef.current = true;
                    likeMutation.mutate(slotVideo);
                  }}
                  onDislike={() => {
                    if (!user) {
                      openAuthModal();
                      return;
                    }
                    shortInteractedRef.current = true;
                    dislikeMutation.mutate(slotVideo.id);
                  }}
                  onOpenDescription={() => {
                    shortInteractedRef.current = true;
                    setDescriptionOpen(true);
                  }}
                  onOpenComments={() => {
                    shortInteractedRef.current = true;
                    setCommentsOpen(true);
                  }}
                  onOpenContextMenu={() => setContextMenuOpen(true)}
                  onWatchLater={() => {
                    if (!user) {
                      openAuthModal();
                      return;
                    }
                    watchLaterMutation.mutate(slotVideo);
                  }}
                  moreOpen={slotActive && moreOpen}
                  onToggleMore={() => setMoreOpen((p) => !p)}
                  onShare={() => void handleShare()}
                  onSubscribe={() => {
                    if (!user) {
                      openAuthModal();
                      return;
                    }
                    subMutation.mutate(slotVideo);
                  }}
                  onNext={() => goToIndex(safeIndex + 1)}
                  onPrevious={() => goToIndex(safeIndex - 1)}
                />
              </div>
            );
          })}
        </div>

        {/* Desktop Up / Down Navigation Controls */}
        <div className="hidden md:flex flex-col gap-2">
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

      {/* Description Bottom Sheet (YouTube Android style) */}
      <BottomSheet
        open={descriptionOpen}
        onClose={() => setDescriptionOpen(false)}
        title="Description"
        maxHeightClass="max-h-[75dvh]"
        zIndexClass="z-[78]"
      >
        <div className="p-4 space-y-4">
          <h3 className="text-[16px] font-bold leading-snug text-[#0f0f0f] dark:text-[#f1f1f1] break-words">
            {currentTitle}
          </h3>

          <div className="flex items-center justify-between gap-3">
            <Link
              to={`/channel/${encodeURIComponent(currentVideo.channelId)}`}
              onClick={() => setDescriptionOpen(false)}
              className="flex items-center gap-2.5 min-w-0"
            >
              <ChannelAvatar src={currentVideo.channelAvatar} name={currentChannelName} size="md" />
              <div className="min-w-0">
                <div className="text-[14px] font-semibold truncate">{currentChannelName}</div>
                <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa] truncate">{currentHandle}</div>
              </div>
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
              className={`h-9 px-4 rounded-full text-[13px] font-medium shrink-0 inline-flex items-center gap-1.5 ${
                currentSubscribed
                  ? 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
                  : 'bg-[#0f0f0f] dark:bg-[#f1f1f1] text-white dark:text-[#0f0f0f]'
              }`}
            >
              {currentSubscribed && <Check className="w-3.5 h-3.5" />}
              <span>{currentSubscribed ? 'Subscribed' : 'Subscribe'}</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#272727] py-2.5 px-2">
              <div className="text-[15px] font-bold">
                {formatCompactCount(Math.max(0, (currentVideo.likesCount || 0) + (currentLiked === Boolean(currentVideo.likedByMe) ? 0 : currentLiked ? 1 : -1)))}
              </div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Likes</div>
            </div>
            <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#272727] py-2.5 px-2">
              <div className="text-[15px] font-bold">{formatCompactCount(currentVideo.viewsCount || 0)}</div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Views</div>
            </div>
            <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#272727] py-2.5 px-2">
              <div className="text-[14px] font-bold truncate">{formatRelativeTime(currentVideo.publishedAt)}</div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Published</div>
            </div>
          </div>

          <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#272727] p-3.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words text-[#0f0f0f] dark:text-[#f1f1f1]">
            {currentVideo.description?.trim()
              ? decodeHtmlEntities(currentVideo.description)
              : 'No description has been added to this Short.'}
          </div>

          {currentVideo.tags && currentVideo.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {currentVideo.tags.slice(0, 12).map((tag) => (
                <Link
                  key={tag}
                  to={`/search?q=${encodeURIComponent(tag)}`}
                  onClick={() => setDescriptionOpen(false)}
                  className="px-2.5 py-1 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-xs text-[#065fd4] dark:text-[#3ea6ff]"
                >
                  #{tag.replace(/^#/, '')}
                </Link>
              ))}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Three-Dot Overflow Menu Bottom Sheet (unified mobile sheet + desktop dialog, zero duplicate DOM nodes) */}
      <BottomSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="Options"
        maxHeightClass="max-h-[80dvh]"
        zIndexClass="z-[80]"
      >
        <div className="py-1 text-[15px]">
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setDescriptionOpen(true);
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <FileText className="w-5 h-5 shrink-0" />
            <span>Description</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              playerRef.current?.openSettings('quality');
            }}
            className="w-full flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <span className="flex items-center gap-4">
              <SlidersHorizontal className="w-5 h-5 shrink-0" />
              <span>Quality</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa]">Auto</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              handleToggleCaptions();
            }}
            className="w-full flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <span className="flex items-center gap-4">
              <Captions className="w-5 h-5 shrink-0" />
              <span>Captions</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa]">{captionsOn ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              playerRef.current?.openSettings('speed');
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <Gauge className="w-5 h-5 shrink-0" />
            <span>Playback speed</span>
          </button>
          <div className="my-1 border-t border-black/[0.08] dark:border-white/[0.08]" />
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              if (!user) {
                openAuthModal();
                return;
              }
              watchLaterMutation.mutate(currentVideo);
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <Bookmark className="w-5 h-5 shrink-0" />
            <span>{currentVideo.inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              if (!user) {
                openAuthModal();
                return;
              }
              setPlaylistVideo(currentVideo);
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <ListPlus className="w-5 h-5 shrink-0" />
            <span>Save to playlist</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              handleToggleMute();
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            {muted ? <Volume2 className="w-5 h-5 shrink-0" /> : <VolumeX className="w-5 h-5 shrink-0" />}
            <span>{muted ? 'Unmute' : 'Mute'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setDownloadVideo(currentVideo);
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <Download className="w-5 h-5 shrink-0" />
            <span>Download</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              void handleShare();
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <Share2 className="w-5 h-5 shrink-0" />
            <span>Share</span>
          </button>
          <Link
            to={`/watch/${encodeURIComponent(currentVideo.id)}`}
            onClick={() => setMoreOpen(false)}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Play className="w-5 h-5 shrink-0" />
            <span>Open in regular player</span>
          </Link>
        </div>
      </BottomSheet>

      {/* Separate Video Context Menu Bottom Sheet (long-press / right-click on Short player) */}
      <BottomSheet
        open={contextMenuOpen}
        onClose={() => setContextMenuOpen(false)}
        title="Video menu"
        maxHeightClass="max-h-[82dvh]"
        zIndexClass="z-[82]"
      >
        <div className="py-1 text-[15px]">
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              handleTogglePause();
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            {isPaused ? <Play className="w-5 h-5 shrink-0" /> : <Pause className="w-5 h-5 shrink-0" />}
            <span>{isPaused ? 'Play Short' : 'Pause Short'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              handleToggleMute();
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            {muted ? <Volume2 className="w-5 h-5 shrink-0" /> : <VolumeX className="w-5 h-5 shrink-0" />}
            <span>{muted ? 'Unmute' : 'Mute'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              handleToggleLoop();
            }}
            className="w-full flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <span className="flex items-center gap-4">
              <Repeat className="w-5 h-5 shrink-0" />
              <span>Loop Short</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa]">{loopEnabled ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              playerRef.current?.openSettings('quality');
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <SlidersHorizontal className="w-5 h-5 shrink-0" />
            <span>Quality</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              handleToggleCaptions();
            }}
            className="w-full flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <span className="flex items-center gap-4">
              <Captions className="w-5 h-5 shrink-0" />
              <span>Captions</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa]">{captionsOn ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              void handleCopyLink();
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <Copy className="w-5 h-5 shrink-0" />
            <span>Copy link</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenuOpen(false);
              setDescriptionOpen(true);
            }}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <FileText className="w-5 h-5 shrink-0" />
            <span>Description</span>
          </button>
          <div className="my-1 border-t border-black/[0.08] dark:border-white/[0.08]" />
          <button
            type="button"
            onClick={() => void handleNotInterested()}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <EyeOff className="w-5 h-5 shrink-0" />
            <span>Not interested</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDontRecommendChannel()}
            className="w-full flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
          >
            <UserX className="w-5 h-5 shrink-0" />
            <span>Don&apos;t recommend this channel</span>
          </button>
        </div>
      </BottomSheet>

      {/* Comments Bottom Sheet (leaves top ~30dvh preview visible on mobile, tracks Android keyboard via visualViewport) */}
      <BottomSheet
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        title="Comments"
        subtitle={
          currentVideo.commentsCount || commentsQuery.data?.items.length
            ? formatCompactCount(Math.max(currentVideo.commentsCount || 0, commentsQuery.data?.items.length || 0))
            : undefined
        }
        topOffsetClass="top-[30dvh] md:top-0"
        zIndexClass="z-[60]"
        headerRight={
          <button
            type="button"
            onClick={() => setCommentSort((s) => (s === 'top' ? 'newest' : 'top'))}
            aria-label={`Sort comments (${commentSort === 'top' ? 'Top' : 'Newest'})`}
            title={`Sort: ${commentSort === 'top' ? 'Top' : 'Newest'}`}
            className="w-9 h-9 md:w-auto md:px-2.5 md:py-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center gap-1 text-[12px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] md:text-[#606060] md:dark:text-[#cccccc]"
          >
            <SlidersHorizontal className="w-5 h-5 md:w-4 md:h-4" />
            <span className="hidden md:inline">{commentSort === 'top' ? 'Top' : 'Newest'}</span>
          </button>
        }
        footer={
          currentVideo.sourceType === 'own' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!user) {
                  openAuthModal();
                  return;
                }
                const text = commentText.trim();
                if (!text || postCommentMutation.isPending) return;
                postCommentMutation.mutate(text);
              }}
              className="px-4 py-2.5 flex items-center gap-2"
            >
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={user ? 'Add a comment...' : 'Sign in to comment...'}
                className="flex-1 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#2b2b2b] text-xs outline-none"
              />
              <button
                type="submit"
                disabled={!commentText.trim() || postCommentMutation.isPending}
                aria-label="Post comment"
                className="w-8 h-8 rounded-full bg-[#0f0f0f] dark:bg-[#f1f1f1] text-white dark:text-[#0f0f0f] disabled:opacity-40 flex items-center justify-center shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : undefined
        }
      >
        <div className="p-4 space-y-3.5">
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
                  <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] truncate">
                    <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">{c.authorName}</span>
                    {' • '}
                    <span>{formatShortRelativeTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug break-words text-[#0f0f0f] dark:text-[#f1f1f1]">
                    {c.content}
                  </p>
                  <div className="mt-2 flex items-center gap-5 text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                    <span className="inline-flex items-center gap-1.5">
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {c.likesCount > 0 ? formatCompactCount(c.likesCount) : ''}
                    </span>
                    <ThumbsDown className="w-3.5 h-3.5" />
                    <MessageSquare className="w-3.5 h-3.5" />
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </BottomSheet>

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
