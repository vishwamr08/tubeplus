import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronDown,
  Edit3,
  Flag,
  ListVideo,
  Loader2,
  MessageSquare,
  Send,
  Settings,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { VideoPlayer, type PlayerHandle } from '../components/VideoPlayer';
import { VideoCard } from '../components/VideoCard';
import { WatchPageHeader } from '../components/WatchPageHeader';
import { WatchPageSkeleton } from '../components/LoadingSkeleton';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import { BottomSheet } from '../components/BottomSheet';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { YouTubeSortIcon } from '../components/YouTubeIcons';
import type { CommentItem, VideoItem } from '../types';
import { isShortVideo, isValidPlayableVideo } from '../utils/recommendations';
import {
  decodeHtmlEntities,
  formatCompactCount,
  formatDuration,
  formatRelativeTime,
  formatShortRelativeTime,
  formatSubscribers,
  formatViews,
} from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useMiniPlayer } from '../context/MiniPlayerContext';
import { saveDeviceSettings, useDeviceSettings } from '../utils/settings';
import { getDownloadRecord, resolveOfflinePlayableUrl, useDownloads } from '../utils/downloads';
import { getLatestWatchProgressForVideo, recordTubePlusWatchSession } from '../utils/historyDb';
import { deriveAccountKey } from '../utils/historyRecoveryCoordinator';
import { localStore } from '../utils/localStore';

export function WatchPage() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const { setMiniPlayer, closeMiniPlayer } = useMiniPlayer();
  const playerRef = useRef<PlayerHandle | null>(null);

  const [deviceSettings] = useDeviceSettings();
  const downloads = useDownloads(user?.id);
  const listId = searchParams.get('list') || '';
  const offlineMode = searchParams.get('offline') === '1';
  const offlineRecord = useMemo(() => getDownloadRecord(id, user?.id), [id, user?.id, downloads]);
  const [descExpanded, setDescExpanded] = useState(false);
  const [autoplay, setAutoplay] = useState(deviceSettings.autoplayEnabled);
  const [commentText, setCommentText] = useState('');
  const [commentSort, setCommentSort] = useState<'newest' | 'top'>('top');
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [replyText, setReplyText] = useState('');
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [offlineSrc, setOfflineSrc] = useState<string | null>(null);
  const [savedResumeSeconds, setSavedResumeSeconds] = useState<number>(0);
  const resumeToastShownForRef = useRef<string>('');
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [offlineResolving, setOfflineResolving] = useState<boolean>(
    () => Boolean(offlineRecord?.status === 'completed' && (offlineMode || (typeof navigator !== 'undefined' && !navigator.onLine)))
  );
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const [mobileCommentsOpen, setMobileCommentsOpen] = useState(false);
  const [mobileRelatedExpanded, setMobileRelatedExpanded] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [relatedFilter, setRelatedFilter] = useState<'all' | 'channel' | 'category' | 'related'>('all');
  const [isPipMode, setIsPipMode] = useState(false);

  useEffect(() => {
    const onPip = (e: Event) => {
      const custom = e as CustomEvent<{ active?: boolean }>;
      setIsPipMode(Boolean(custom.detail?.active));
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('tubeplus-pip-change', onPip);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('tubeplus-pip-change', onPip);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const videoQuery = useQuery({
    queryKey: ['video', id],
    queryFn: ({ signal }) => api.getVideo(id, signal),
    enabled: Boolean(id) && !offlineMode && isOnline,
  });

  const shouldUseOfflineSource =
    offlineRecord?.status === 'completed' && (offlineMode || !isOnline || videoQuery.isError);

  useEffect(() => {
    let cancelled = false;
    let revokedUrl: string | null = null;
    if (shouldUseOfflineSource) {
      setOfflineResolving(true);
      void resolveOfflinePlayableUrl(id, user?.id)
        .then((url) => {
          if (cancelled) {
            if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
            return;
          }
          if (url && url.startsWith('blob:')) revokedUrl = url;
          setOfflineSrc(url);
        })
        .finally(() => {
          if (!cancelled) setOfflineResolving(false);
        });
    } else {
      setOfflineResolving(false);
      setOfflineSrc(null);
    }
    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [id, shouldUseOfflineSource]);

  const relatedQuery = useInfiniteQuery({
    queryKey: ['related', id],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => api.getRelatedVideos(id, pageParam || undefined, signal),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    enabled: Boolean(id) && !offlineMode && isOnline,
  });

  const playlistQuery = useQuery({
    queryKey: ['playlist', listId],
    queryFn: () => api.getPlaylist(listId),
    enabled: Boolean(listId) && isOnline,
  });

  const commentsQuery = useInfiniteQuery({
    queryKey: ['comments', id, commentSort],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => api.getComments(id, commentSort, pageParam || undefined, signal),
    getNextPageParam: (lastPage) => lastPage.nextPageToken || undefined,
    enabled: Boolean(id) && !offlineMode && isOnline,
  });

  const video = videoQuery.data || (offlineRecord?.video ?? undefined);

  // Restore saved playback position across backend, localStore, and IndexedDB history v2
  useEffect(() => {
    let cancelled = false;
    setSavedResumeSeconds(0);
    if (!id) return;
    const localRec = localStore.listWatchHistory(user?.id).find((item) => item.id === id);
    const localPos = localRec && !localRec.completed ? localRec.watchProgressSeconds || 0 : 0;
    const remotePos =
      videoQuery.data && !videoQuery.data.completed ? videoQuery.data.watchProgressSeconds || 0 : 0;
    let bestPos = Math.max(localPos, remotePos);
    if (bestPos > 0) {
      setSavedResumeSeconds(bestPos);
    }
    void getLatestWatchProgressForVideo(id, deriveAccountKey(user))
      .then((histRec) => {
        if (cancelled || !histRec) return;
        const dur = histRec.durationSeconds || videoQuery.data?.durationSeconds || offlineRecord?.durationSeconds || 0;
        if (!histRec.completed && histRec.positionSeconds > bestPos && (dur === 0 || histRec.positionSeconds < dur - 5)) {
          bestPos = histRec.positionSeconds;
          setSavedResumeSeconds(bestPos);
        }
        if (bestPos >= 5 && resumeToastShownForRef.current !== id && (dur === 0 || bestPos < dur - 5)) {
          resumeToastShownForRef.current = id;
          showToast(`Resuming from ${formatDuration(bestPos)}`);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, user?.id, videoQuery.data?.watchProgressSeconds, videoQuery.data?.completed, videoQuery.data?.durationSeconds, offlineRecord?.durationSeconds]);

  const effectiveInitialTime = Math.max(savedResumeSeconds, video?.completed ? 0 : video?.watchProgressSeconds || 0);

  const relatedList = useMemo(() => {
    const out: VideoItem[] = [];
    const seen = new Set<string>(video?.id ? [video.id] : []);
    for (const pg of relatedQuery.data?.pages || []) {
      for (const item of pg.items || []) {
        if (!seen.has(item.id) && !isShortVideo(item) && isValidPlayableVideo(item)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [relatedQuery.data?.pages, video?.id]);

  const filteredRelatedList = useMemo(() => {
    if (relatedFilter === 'channel' && video?.channelName) {
      const targetCh = video.channelId || video.channelName;
      const matches = relatedList.filter(
        (item) => (item.channelId && item.channelId === targetCh) || item.channelName === video.channelName
      );
      if (matches.length > 0) return matches;
    } else if (relatedFilter === 'category' && video?.category) {
      const targetCat = video.category.toLowerCase();
      const matches = relatedList.filter((item) => item.category?.toLowerCase() === targetCat);
      if (matches.length > 0) return matches;
    } else if (relatedFilter === 'related') {
      const targetCh = video?.channelId || video?.channelName;
      const otherChannels = relatedList.filter(
        (item) => (!targetCh || item.channelId !== targetCh) && item.channelName !== video?.channelName
      );
      if (otherChannels.length > 0) return otherChannels;
    }
    return relatedList;
  }, [relatedList, relatedFilter, video?.channelId, video?.channelName, video?.category]);

  const commentPages = commentsQuery.data?.pages || [];
  const firstCommentPage = commentPages[0];
  const allComments = useMemo(() => {
    const seen = new Set<string>();
    const out: CommentItem[] = [];
    for (const pg of commentPages) {
      for (const c of pg.items || []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        out.push(c);
      }
    }
    return out;
  }, [commentPages]);

  useEffect(() => {
    closeMiniPlayer();
  }, [id]);

  useEffect(() => {
    setDescExpanded(false);
    setReplyTarget(null);
    setEditingCommentId(null);
    setRelatedFilter('all');
    startedHistoryRef.current = '';
    completedHistoryRef.current = '';
  }, [id]);

  const startedHistoryRef = useRef<string>('');
  const completedHistoryRef = useRef<string>('');
  const watchSessionIdsRef = useRef<Map<string, string>>(new Map());

  const likeMutation = useMutation({
    mutationFn: () => api.toggleLike(id, video || undefined),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['video', id] });
      void qc.invalidateQueries({ queryKey: ['liked'] });
      void qc.invalidateQueries({ queryKey: ['youtube-liked'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
    },
    onError: () => showToast('Sign in to like videos'),
  });

  const dislikeMutation = useMutation({
    mutationFn: () => api.toggleDislike(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['video', id] });
      void qc.invalidateQueries({ queryKey: ['home'] });
    },
    onError: () => showToast('Sign in to react to videos'),
  });

  const subscribeMutation = useMutation({
    mutationFn: () =>
      api.toggleSubscribe(video?.channelId || '', {
        name: video?.channelName,
        avatarUrl: video?.channelAvatar,
        sourceType: video?.sourceType,
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['video', id] });
      void qc.invalidateQueries({ queryKey: ['subscriptions'] });
      void qc.invalidateQueries({ queryKey: ['youtube-subscriptions-feed'] });
      void qc.invalidateQueries({ queryKey: ['sidebar-yt-subs'] });
      void qc.invalidateQueries({ queryKey: ['home'] });
      showToast(res.subscribed ? `Subscribed to ${video?.channelName}` : 'Unsubscribed');
    },
    onError: () => showToast('Could not update subscription'),
  });

  const watchLaterMutation = useMutation({
    mutationFn: () => api.toggleWatchLater(id, video || undefined),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['video', id] });
      void qc.invalidateQueries({ queryKey: ['watch-later'] });
      showToast(res.saved ? 'Saved to Watch later' : 'Removed from Watch later');
    },
    onError: () => showToast('Sign in to save videos to Watch later'),
  });

  const commentMutation = useMutation({
    mutationFn: ({ content, parentId }: { content: string; parentId?: string }) => api.addComment(id, content, parentId),
    onSuccess: () => {
      setCommentText('');
      setReplyTarget(null);
      setReplyText('');
      void qc.invalidateQueries({ queryKey: ['comments', id] });
      showToast('Comment posted');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Failed to post comment'),
  });

  const updateCommentMutation = useMutation({
    mutationFn: ({ cid, content }: { cid: string; content: string }) => api.updateComment(cid, content),
    onSuccess: () => {
      setEditingCommentId(null);
      void qc.invalidateQueries({ queryKey: ['comments', id] });
      showToast('Comment updated');
    },
  });

  const deleteCommentMutation = useMutation({
    mutationFn: (cid: string) => api.deleteComment(cid),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['comments', id] });
      showToast('Comment deleted');
    },
  });

  const likeCommentMutation = useMutation({
    mutationFn: (cid: string) => api.toggleCommentLike(cid),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['comments', id] }),
  });

  const reportCommentMutation = useMutation({
    mutationFn: (cid: string) => api.reportComment(cid),
    onSuccess: () => showToast('Comment reported for review'),
  });

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      openAuthModal();
      return;
    }
    if (!commentText.trim()) return;
    commentMutation.mutate({ content: commentText.trim() });
  };

  const playlistItems = playlistQuery.data?.items || [];
  const playlistIdx = playlistItems.findIndex((item) => item.id === video?.id);
  const nextPlaylistVideo = playlistIdx >= 0 && playlistIdx + 1 < playlistItems.length ? playlistItems[playlistIdx + 1] : undefined;
  const nextVideo = nextPlaylistVideo || relatedList[0];
  const nextTargetUrl = nextPlaylistVideo
    ? `/watch/${encodeURIComponent(nextPlaylistVideo.id)}?list=${encodeURIComponent(listId)}`
    : nextVideo
    ? `/watch/${encodeURIComponent(nextVideo.id)}`
    : '';

  const handleToggleAutoplay = useCallback((next: boolean) => {
    setAutoplay(next);
    saveDeviceSettings({ autoplayEnabled: next });
  }, []);

  const handleNext = useCallback(() => {
    if (nextTargetUrl) navigate(nextTargetUrl);
  }, [navigate, nextTargetUrl]);

  const handlePrevious = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    navigate(-1);
  }, [navigate]);

  const videoId = video?.id || id;
  const videoTitle = video?.title || '';

  const handlePlaybackStart = useCallback(
    (sec: number, dur: number) => {
      if (!video || !videoId) return;
      const key = `${user?.id || 'guest'}::${videoId}`;
      if (startedHistoryRef.current === key) return;
      startedHistoryRef.current = key;
      const effDur = Math.floor(dur || video.durationSeconds || 0);
      const sessionId = `${key}::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`;
      watchSessionIdsRef.current.set(key, sessionId);
      if (!deviceSettings.historyPaused) {
        void recordTubePlusWatchSession({
          sessionId,
          accountKey: deriveAccountKey(user),
          videoId,
          title: video.title,
          channelName: video.channelName,
          channelId: video.channelId,
          channelAvatar: video.channelAvatar,
          thumbnailUrl: video.thumbnailUrl,
          videoUrl: video.sourceUrl,
          durationSeconds: effDur,
          positionSeconds: Math.floor(sec),
          watchDurationDeltaSeconds: 1,
          completed: false,
          isShort: isShortVideo(video),
          eventKind: 'start',
        }).catch(() => {});
      }
      void api
        .recordHistory({
          videoId,
          positionSeconds: Math.floor(sec),
          watchedDurationSeconds: 1,
          durationSeconds: effDur,
          completed: false,
          video,
        })
        .then(() => {
          void qc.invalidateQueries({ queryKey: ['history'] });
          void qc.invalidateQueries({ queryKey: ['home'] });
        })
        .catch(() => {});
    },
    [user, video, videoId, qc, deviceSettings.historyPaused]
  );

  const handleProgress = useCallback(
    (sec: number, dur: number, watchedDelta?: number, isFlushing?: boolean) => {
      if (!videoId) return;
      const effDur = Math.floor(dur || video?.durationSeconds || 0);
      const cleanPos = Math.floor(sec);
      const cleanDelta = Math.max(0, Math.floor(watchedDelta || 0));
      const key = `${user?.id || 'guest'}::${videoId}`;
      const isCompleted = effDur > 0 && cleanPos / effDur >= 0.9;
      if (isCompleted) completedHistoryRef.current = key;
      if (cleanPos <= 0 && cleanDelta <= 0 && !isCompleted) return;
      if (video && !deviceSettings.historyPaused) {
        let sessionId = watchSessionIdsRef.current.get(key);
        if (!sessionId) {
          sessionId = `${key}::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`;
          watchSessionIdsRef.current.set(key, sessionId);
        }
        void recordTubePlusWatchSession({
          sessionId,
          accountKey: deriveAccountKey(user),
          videoId,
          title: video.title,
          channelName: video.channelName,
          channelId: video.channelId,
          channelAvatar: video.channelAvatar,
          thumbnailUrl: video.thumbnailUrl,
          videoUrl: video.sourceUrl,
          durationSeconds: effDur,
          positionSeconds: cleanPos,
          watchDurationDeltaSeconds: cleanDelta,
          completed: isCompleted || completedHistoryRef.current === key,
          isShort: isShortVideo(video),
          eventKind: isCompleted ? 'complete' : 'progress',
        }).catch(() => {});
      }
      void api
        .recordHistory({
          videoId,
          positionSeconds: cleanPos,
          watchedDurationSeconds: cleanDelta,
          durationSeconds: effDur,
          completed: isCompleted || completedHistoryRef.current === key,
          video,
          keepalive: isFlushing,
        })
        .then(() => {
          if (cleanDelta > 0 || isCompleted) {
            void qc.invalidateQueries({ queryKey: ['history'] });
            if (isCompleted) {
              void qc.invalidateQueries({ queryKey: ['home'] });
            }
          }
        })
        .catch(() => {});
    },
    [user, video, videoId, qc, deviceSettings.historyPaused]
  );

  const handleMinimize = useCallback(
    (sec: number) => {
      if (!video) return;
      setMiniPlayer(video, sec);
      navigate('/');
    },
    [setMiniPlayer, video, navigate]
  );

  const handleShare = useCallback(async () => {
    const shareUrl = window.location.href;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: videoTitle, url: shareUrl });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Video link copied');
    } catch {
      showToast(shareUrl);
    }
  }, [videoTitle, showToast]);

  if (videoQuery.isLoading && isOnline && !offlineMode && !video) {
    return <WatchPageSkeleton />;
  }

  if (videoQuery.isError && !video) {
    return (
      <div className="max-w-3xl mx-auto py-12">
        <ErrorState
          title="Unable to load video"
          message="Couldn't load this video. Tap to retry."
          onRetry={() => void videoQuery.refetch()}
          retrying={videoQuery.isFetching}
        />
        <div className="text-center">
          <Link to="/" className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium">
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  if (!video) {
    const isOfflineUnavailable = offlineMode || !isOnline;
    return (
      <div className="max-w-3xl mx-auto px-4 py-20 text-center">
        <h1 className="text-xl font-bold mb-2">
          {isOfflineUnavailable ? 'Offline file unavailable' : 'Video unavailable'}
        </h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-4">
          {isOfflineUnavailable
            ? 'This video has not been saved for offline playback on this device.'
            : 'This video may have been removed or its source could not be loaded.'}
        </p>
        <div className="flex items-center justify-center gap-2">
          {isOfflineUnavailable && (
            <Link to="/downloads" className="px-4 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium">
              Go to Downloads
            </Link>
          )}
          <Link
            to="/"
            className={`px-4 py-2 rounded-full text-sm font-medium ${
              isOfflineUnavailable ? 'bg-[#f2f2f2] dark:bg-[#272727]' : 'bg-[#065fd4] text-white'
            }`}
          >
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const topLevelComments = allComments.filter((c) => !c.parentId);
  const repliesByParent = new Map<string, CommentItem[]>();
  for (const c of allComments) {
    if (c.parentId) {
      const list = repliesByParent.get(c.parentId) || [];
      list.push(c);
      repliesByParent.set(c.parentId, list);
    } else if (c.replies && c.replies.length > 0) {
      repliesByParent.set(c.id, c.replies);
    }
  }

  if (isPipMode) {
    return (
      <div className="fixed inset-0 z-50 bg-black flex items-center justify-center">
        <div className="w-full h-full">
          <VideoPlayer
            ref={playerRef}
            video={video}
            offlineSrc={offlineSrc}
            initialTimeSeconds={effectiveInitialTime}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={theaterMode ? 'pb-16 md:pb-12' : 'max-w-[1754px] mx-auto px-3 sm:px-6 py-0 sm:py-6 pb-16 md:pb-12 grid grid-cols-1 lg:grid-cols-[1fr_402px] lg:grid-rows-[auto_auto_1fr] gap-3.5 sm:gap-5 lg:gap-6'}>
      {theaterMode && (
        <div className="w-full bg-black mb-4">
          <div className="max-w-[1440px] mx-auto">
            <VideoPlayer
              ref={playerRef}
              video={video}
              offlineSrc={offlineSrc}
              initialTimeSeconds={effectiveInitialTime}
              hasNext={Boolean(nextVideo)}
              hasPrevious={window.history.length > 1}
              autoplayEnabled={autoplay}
              onToggleAutoplay={handleToggleAutoplay}
              onNext={nextTargetUrl ? handleNext : undefined}
              onPrevious={handlePrevious}
              onPlaybackStart={handlePlaybackStart}
              onProgress={handleProgress}
              onMinimize={handleMinimize}
              onOpenDownload={() => setDownloadVideo(video)}
              overlayOpen={Boolean(downloadVideo || playlistVideo)}
            />
          </div>
        </div>
      )}

      <div className={theaterMode ? 'max-w-[1754px] mx-auto px-3 sm:px-6 grid grid-cols-1 lg:grid-cols-[1fr_402px] lg:grid-rows-[auto_auto_1fr] gap-3.5 sm:gap-5 lg:gap-6' : 'contents'}>
      {!theaterMode && (
        <div className="sticky top-0 pt-safe md:pt-0 z-20 bg-black md:static lg:col-start-1 lg:row-start-1 order-1 lg:order-none -mx-3 sm:mx-0">
          <div className="md:hidden h-10 px-1.5 flex items-center justify-between bg-black">
            <button
              type="button"
              onClick={() => {
                if (window.history.length > 1) navigate(-1);
                else navigate('/');
              }}
              aria-label="Go back"
              className="w-8 h-8 rounded-full hover:bg-white/15 text-white flex items-center justify-center transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => playerRef.current?.openSettings()}
              aria-label="Playback settings"
              title="Playback settings"
              className="w-8 h-8 rounded-full hover:bg-white/15 text-white flex items-center justify-center transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
          {offlineResolving && !offlineSrc ? (
            <div className="w-full aspect-video bg-black flex items-center justify-center text-white text-sm">
              <Loader2 className="w-7 h-7 animate-spin" />
            </div>
          ) : (
            <VideoPlayer
              ref={playerRef}
              video={video}
              offlineSrc={offlineSrc}
              initialTimeSeconds={effectiveInitialTime}
              hasNext={Boolean(nextVideo)}
              hasPrevious={window.history.length > 1}
              autoplayEnabled={autoplay}
              onToggleAutoplay={handleToggleAutoplay}
              onNext={nextTargetUrl ? handleNext : undefined}
              onPrevious={handlePrevious}
              onPlaybackStart={handlePlaybackStart}
              onProgress={handleProgress}
              onMinimize={handleMinimize}
              onOpenDownload={() => setDownloadVideo(video)}
              overlayOpen={Boolean(downloadVideo || playlistVideo)}
              hideMobileTopSettings
            />
          )}
        </div>
      )}

      <div className="min-w-0 order-2 lg:order-none lg:col-start-1 lg:row-start-2 space-y-3">
        <WatchPageHeader
          video={video}
          isSubscribed={Boolean(video.subscribedToChannel)}
          subscribersCount={video.subscribersCount || 0}
          subscribePending={subscribeMutation.isPending}
          theaterMode={theaterMode}
          onToggleSubscribe={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            subscribeMutation.mutate();
          }}
          onLike={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            likeMutation.mutate();
          }}
          onDislike={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            dislikeMutation.mutate();
          }}
          onShare={() => void handleShare()}
          onSaveToPlaylist={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            setPlaylistVideo(video);
          }}
          onToggleWatchLater={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            watchLaterMutation.mutate();
          }}
          onToggleTheater={() => setTheaterMode((p) => !p)}
          onOpenDownload={() => setDownloadVideo(video)}
          onExpandDescription={() => setDescExpanded(true)}
        />

        {/* YouTube-style rounded Description Box (inline on desktop; mobile uses Description BottomSheet below player) */}
        <div
          className="hidden lg:block mt-3 rounded-xl bg-[#f2f2f2] dark:bg-[#272727] p-3 text-sm space-y-2 cursor-pointer hover:bg-[#e8e8e8] dark:hover:bg-[#323232]"
          onClick={() => {
            if (!descExpanded) setDescExpanded(true);
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2 flex-wrap">
              <span>{formatViews(video.viewsCount)}</span>
              <span>
                {formatRelativeTime(video.publishedAt)}
                {descExpanded && video.publishedAt ? ` (${new Date(video.publishedAt).toLocaleDateString()})` : ''}
              </span>
              {video.license && video.sourceType === 'own' && (
                <span className="px-2 py-0.5 rounded text-[11px] bg-black/10 dark:bg-white/10">
                  {video.license}
                </span>
              )}
            </div>
          </div>

          <p className={`whitespace-pre-line text-[#0f0f0f] dark:text-[#f1f1f1] ${descExpanded ? '' : 'line-clamp-2'}`}>
            {video.description?.replace(/\n{2,}/g, '\n').trim() || 'No description provided.'}
          </p>

          {!descExpanded ? (
            <button
              type="button"
              aria-expanded={descExpanded}
              onClick={(e) => {
                e.stopPropagation();
                setDescExpanded(true);
              }}
              className="font-semibold text-xs text-[#0f0f0f] dark:text-[#f1f1f1]"
            >
              ...more
            </button>
          ) : (
            <button
              type="button"
              aria-expanded={descExpanded}
              onClick={(e) => {
                e.stopPropagation();
                setDescExpanded(false);
              }}
              className="font-semibold text-xs text-[#0f0f0f] dark:text-[#f1f1f1] hover:underline"
            >
              Show less
            </button>
          )}
        </div>
      </div>

      {/* Comments Section (Desktop: Col 1 Row 3 below description; Mobile: order-3 below actions & before Up next) */}
      <div className="min-w-0 order-3 lg:order-none lg:col-start-1 lg:row-start-3">
        {/* Mobile Comments Teaser Pill (matches YouTube Mobile Watch card) */}
        <button
          type="button"
          aria-expanded={mobileCommentsOpen}
          onClick={() => setMobileCommentsOpen((p) => !p)}
          className="lg:hidden w-full text-left rounded-xl bg-[#f2f2f2] dark:bg-[#272727] p-3 flex items-center justify-between gap-2.5"
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
              <span>Comments</span>
              {allComments.length > 0 && (
                <span className="font-normal text-[#606060] dark:text-[#aaaaaa]">
                  {allComments.length}
                  {commentsQuery.hasNextPage ? '+' : ''}
                </span>
              )}
            </div>
            {topLevelComments[0] ? (
              <div className="flex items-center gap-2 min-w-0">
                {topLevelComments[0].authorAvatar ? (
                  <img
                    src={topLevelComments[0].authorAvatar}
                    alt=""
                    className="w-6 h-6 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-[#3ea6ff] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                    {topLevelComments[0].authorName.charAt(0).toUpperCase()}
                  </div>
                )}
                <span className="text-xs text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2 leading-4">
                  {`${topLevelComments[0].authorName}: ${topLevelComments[0].content}`}
                </span>
              </div>
            ) : (
              <span className="text-xs text-[#606060] dark:text-[#aaaaaa] block truncate">
                {mobileCommentsOpen ? 'Tap to collapse comments' : 'Tap to view comments'}
              </span>
            )}
          </div>
          <ChevronDown
            className={`w-4 h-4 shrink-0 text-[#606060] dark:text-[#aaaaaa] transition-transform ${
              mobileCommentsOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {/* Comments (desktop inline; mobile uses Comments BottomSheet below sticky player) */}
        <section
          id="comments"
          className="hidden lg:block mt-0"
        >
          <div className="flex items-center gap-6 mb-5 flex-wrap">
            <h2 className="text-[20px] font-bold">
              {video.sourceType === 'youtube'
                ? `${allComments.length > 0 ? `${allComments.length}+ ` : ''}Comments`
                : `${allComments.length} Comments`}
            </h2>
            <label className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] cursor-pointer">
              <YouTubeSortIcon className="w-5 h-5" />
              <select
                value={commentSort}
                onChange={(e) => setCommentSort(e.target.value as 'newest' | 'top')}
                aria-label="Sort comments"
                className="bg-transparent text-[14px] font-medium outline-none cursor-pointer dark:[&>option]:bg-[#212121]"
              >
                <option value="top">Top comments</option>
                <option value="newest">Newest first</option>
              </select>
            </label>
          </div>

          {video.sourceType !== 'youtube' && (
            <form onSubmit={handleCommentSubmit} className="flex items-start gap-3 mb-6">
              <div className="w-10 h-10 rounded-full bg-[#065fd4] text-white flex items-center justify-center text-sm font-medium shrink-0">
                {(user?.displayName || user?.username || 'G').charAt(0).toUpperCase()}
              </div>
              <div className="flex-1">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onFocus={(e) => {
                    const el = e.currentTarget;
                    window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
                  }}
                  placeholder={user ? 'Add a comment...' : 'Sign in to add a comment...'}
                  className="w-full min-h-[42px] border-b border-[#ccc] dark:border-[#3f3f3f] focus:border-[#0f0f0f] dark:focus:border-white bg-transparent py-2 text-sm outline-none"
                />
                {commentText.trim() && (
                  <div className="flex justify-end gap-2 mt-2">
                    <button
                      type="button"
                      onClick={() => setCommentText('')}
                      className="px-3.5 py-1.5 rounded-full text-xs font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={commentMutation.isPending}
                      className="px-4 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
                    >
                      Comment
                    </button>
                  </div>
                )}
              </div>
            </form>
          )}

          {commentsQuery.isLoading ? (
            <div className="space-y-4 animate-pulse">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex gap-3">
                  <div className="w-9 h-9 rounded-full bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-32 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
                    <div className="h-4 w-5/6 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
                  </div>
                </div>
              ))}
            </div>
          ) : firstCommentPage?.disabled ? (
            <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-6 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
              {firstCommentPage.reason || 'Comments are turned off for this video.'}
            </div>
          ) : firstCommentPage?.reason && topLevelComments.length === 0 ? (
            <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-6 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
              {firstCommentPage.reason}
            </div>
          ) : topLevelComments.length === 0 ? (
            <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-6 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
              No comments yet.
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {topLevelComments.map((c) => {
                const replies = repliesByParent.get(c.id) || [];
                const isTubePlusOwn = video.sourceType !== 'youtube';
                const showReplies = isTubePlusOwn || Boolean(expandedReplies[c.id]);
                return (
                  <div key={c.id} className="space-y-3">
                    <div className="flex gap-3 sm:gap-4">
                      <ChannelAvatar src={c.authorAvatar} name={c.authorName} size="sm" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 text-[13px]">
                          <span className="font-medium truncate">{c.authorName}</span>
                          <span className="text-[12px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
                            {formatRelativeTime(c.createdAt)}
                            {c.updatedAt ? ' (edited)' : ''}
                          </span>
                        </div>
                        {editingCommentId === c.id ? (
                          <div className="mt-1.5 flex gap-2">
                            <input
                              type="text"
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              className="flex-1 px-3 py-1 rounded border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => updateCommentMutation.mutate({ cid: c.id, content: editingText })}
                              className="px-3 py-1 rounded-full bg-[#065fd4] text-white text-xs"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCommentId(null)}
                              className="px-3 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <p className="text-sm mt-1 whitespace-pre-line break-words">{c.content}</p>
                        )}

                        <div className="flex items-center gap-3 mt-1.5 text-xs text-[#606060] dark:text-[#aaaaaa]">
                          {isTubePlusOwn ? (
                            <button
                              type="button"
                              onClick={() => {
                                if (!user) return openAuthModal();
                                likeCommentMutation.mutate(c.id);
                              }}
                              className="inline-flex items-center gap-1 hover:text-[#0f0f0f] dark:hover:text-white"
                            >
                              <ThumbsUp className="w-3.5 h-3.5" />
                              <span>{c.likesCount}</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <ThumbsUp className="w-3.5 h-3.5" />
                              <span>{c.likesCount.toLocaleString()}</span>
                            </span>
                          )}

                          {isTubePlusOwn && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  if (!user) return openAuthModal();
                                  setReplyTarget(c);
                                  setReplyText('');
                                }}
                                className="inline-flex items-center gap-1 hover:text-[#0f0f0f] dark:hover:text-white"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>Reply</span>
                              </button>
                              {user && user.id === c.userId && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCommentId(c.id);
                                      setEditingText(c.content);
                                    }}
                                    className="inline-flex items-center gap-1 hover:text-blue-500"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteCommentMutation.mutate(c.id)}
                                    className="inline-flex items-center gap-1 hover:text-red-500"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Delete</span>
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (!user) return openAuthModal();
                                  reportCommentMutation.mutate(c.id);
                                }}
                                className="inline-flex items-center gap-1 hover:text-amber-500"
                              >
                                <Flag className="w-3.5 h-3.5" />
                                <span>Report</span>
                              </button>
                            </>
                          )}

                          {!isTubePlusOwn && replies.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReplies((prev) => ({ ...prev, [c.id]: !prev[c.id] }))
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[13px] font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:bg-[#def1ff] dark:hover:bg-[#263850] transition-colors"
                            >
                              <ChevronDown className={`w-4 h-4 transition-transform ${showReplies ? 'rotate-180' : ''}`} />
                              <span>
                                {showReplies
                                  ? `Hide ${replies.length === 1 ? 'reply' : `${replies.length} replies`}`
                                  : replies.length === 1
                                  ? '1 reply'
                                  : `${replies.length} replies`}
                              </span>
                            </button>
                          )}
                        </div>

                        {isTubePlusOwn && replyTarget?.id === c.id && (
                          <div className="mt-2 flex gap-2">
                            <input
                              type="text"
                              value={replyText}
                              onChange={(e) => setReplyText(e.target.value)}
                              placeholder={`Reply to ${c.authorName}...`}
                              className="flex-1 px-3 py-1 rounded border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                commentMutation.mutate({ content: replyText.trim(), parentId: c.id })
                              }
                              disabled={!replyText.trim()}
                              className="px-3 py-1 rounded-full bg-[#065fd4] text-white text-xs"
                            >
                              Reply
                            </button>
                            <button
                              type="button"
                              onClick={() => setReplyTarget(null)}
                              className="px-2 py-1 text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {replies.length > 0 && showReplies && (
                      <div className="pl-11 space-y-2.5 border-l border-[#e5e5e5] dark:border-[#303030] ml-4">
                        {replies.map((r) => (
                          <div key={r.id} className="flex gap-2.5 text-xs">
                            <ChannelAvatar src={r.authorAvatar} name={r.authorName} size="xs" />
                            <div className="flex-1 min-w-0">
                              <span className="font-medium">{r.authorName}</span>{' '}
                              <span className="text-[#888]">{formatRelativeTime(r.createdAt)}</span>
                              <p className="text-sm mt-0.5 break-words">{r.content}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {commentsQuery.hasNextPage && (
                <div className="pt-2">
                  <button
                    type="button"
                    disabled={commentsQuery.isFetchingNextPage}
                    onClick={() => void commentsQuery.fetchNextPage()}
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium disabled:opacity-60"
                  >
                    {commentsQuery.isFetchingNextPage && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{commentsQuery.isFetchingNextPage ? 'Loading more comments...' : 'Load more comments'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Right Column on Desktop / Below Comments on Mobile: Playlist Queue + Related */}
      <aside className="space-y-3 sm:space-y-4 order-4 lg:order-none lg:col-start-2 lg:row-start-1 lg:row-span-3">
        {playlistQuery.data && playlistItems.length > 0 && (
          <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-3">
            <div className="flex items-center justify-between mb-2">
              <div className="font-bold text-sm flex items-center gap-1.5">
                <ListVideo className="w-4 h-4 text-blue-500" />
                <span className="truncate">{playlistQuery.data.title}</span>
              </div>
              <span className="text-xs text-[#888]">
                {playlistIdx >= 0 ? playlistIdx + 1 : 1}/{playlistItems.length}
              </span>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-1.5">
              {playlistItems.map((item) => (
                <Link
                  key={`plq-${item.id}`}
                  to={`/watch/${encodeURIComponent(item.id)}?list=${encodeURIComponent(listId)}`}
                  className={`block px-2.5 py-1.5 rounded-lg text-xs truncate ${
                    item.id === video.id
                      ? 'bg-blue-600/15 text-blue-500 font-medium'
                      : 'hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
                  }`}
                >
                  {item.title}
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Up next</h3>
          <label className="flex items-center gap-2 min-h-[32px] pl-2 text-xs font-medium text-[#606060] dark:text-[#aaaaaa] cursor-pointer select-none">
            <span>Autoplay</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoplay}
              aria-label="Autoplay"
              onClick={() => handleToggleAutoplay(!autoplay)}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                autoplay ? 'bg-[#065fd4] dark:bg-[#3ea6ff]' : 'bg-black/20 dark:bg-white/25'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  autoplay ? 'translate-x-[18px]' : 'translate-x-[3px]'
                }`}
              />
            </button>
          </label>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setRelatedFilter('all')}
            className={`px-3 h-8 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
              relatedFilter === 'all'
                ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
            }`}
          >
            All
          </button>
          {video.channelName && (
            <button
              type="button"
              onClick={() => setRelatedFilter('channel')}
              className={`px-3 h-8 rounded-lg text-[13px] font-medium whitespace-nowrap shrink-0 truncate max-w-[260px] transition-colors ${
                relatedFilter === 'channel'
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              From {video.channelName}
            </button>
          )}
          {video.category && (
            <button
              type="button"
              onClick={() => setRelatedFilter('category')}
              className={`px-3 h-8 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
                relatedFilter === 'category'
                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                  : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              {video.category}
            </button>
          )}
          <button
            type="button"
            onClick={() => setRelatedFilter('related')}
            className={`px-3 h-8 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
              relatedFilter === 'related'
                ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
            }`}
          >
            Related
          </button>
        </div>

        <div className="flex flex-col gap-0 lg:gap-2.5">
          {filteredRelatedList.map((rel, idx) => (
            <div key={rel.id} className={!mobileRelatedExpanded && idx >= 8 ? 'hidden lg:block' : ''}>
              <VideoCard
                video={rel}
                layout="watch-related"
                eager={idx < 2}
                onSaveToPlaylist={setPlaylistVideo}
                onDownload={setDownloadVideo}
              />
            </div>
          ))}
          {!mobileRelatedExpanded && filteredRelatedList.length > 8 && (
            <button
              type="button"
              onClick={() => setMobileRelatedExpanded(true)}
              className="lg:hidden w-full py-2 rounded-full border border-[#e5e5e5] dark:border-[#3f3f3f] text-xs font-semibold text-[#065fd4] dark:text-[#3ea6ff] hover:bg-black/5 dark:hover:bg-white/5"
            >
              Show more
            </button>
          )}
          {relatedQuery.hasNextPage && (
            <button
              type="button"
              disabled={relatedQuery.isFetchingNextPage}
              onClick={() => void relatedQuery.fetchNextPage()}
              className={`w-full py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium disabled:opacity-60 ${
                !mobileRelatedExpanded && filteredRelatedList.length > 8 ? 'hidden lg:block' : ''
              }`}
            >
              {relatedQuery.isFetchingNextPage ? 'Loading more...' : 'Show more related'}
            </button>
          )}
        </div>
      </aside>
      </div>

      {/* Mobile Description Bottom Sheet (sits cleanly below sticky 16:9 player) */}
      <div className="lg:hidden">
        <BottomSheet
          open={descExpanded}
          onClose={() => setDescExpanded(false)}
          title="Description"
          topOffsetClass="top-[calc(56.25vw+40px+env(safe-area-inset-top))] lg:top-0"
          zIndexClass="z-[55]"
        >
          <div className="p-4 space-y-4 text-sm">
            <h3 className="text-[16px] font-bold leading-snug text-[#0f0f0f] dark:text-[#f1f1f1]">
              {decodeHtmlEntities(video.title)}
            </h3>

            <Link
              to={`/channel/${encodeURIComponent(video.channelId)}`}
              onClick={() => setDescExpanded(false)}
              className="flex items-center gap-3 py-1"
            >
              <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="sm" />
              <div className="min-w-0">
                <div className="font-semibold text-[14px] truncate">{decodeHtmlEntities(video.channelName)}</div>
                <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
                  {formatSubscribers(video.subscribersCount || 0, video.hiddenSubscriberCount)}
                </div>
              </div>
            </Link>

            <div className="grid grid-cols-3 gap-2 text-center rounded-xl bg-[#f2f2f2] dark:bg-[#2a2a2a] p-3">
              <div>
                <div className="text-[15px] font-bold tabular-nums">{formatCompactCount(video.likesCount || 0)}</div>
                <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Likes</div>
              </div>
              <div>
                <div className="text-[15px] font-bold tabular-nums">{formatCompactCount(video.viewsCount || 0)}</div>
                <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Views</div>
              </div>
              <div>
                <div className="text-[15px] font-bold">
                  {video.publishedAt ? new Date(video.publishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                </div>
                <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Published</div>
              </div>
            </div>

            <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#2a2a2a] p-3.5 text-[13px] leading-relaxed whitespace-pre-line break-words text-[#0f0f0f] dark:text-[#f1f1f1]">
              {video.description?.replace(/\n{2,}/g, '\n').trim() || 'No description provided.'}
            </div>
          </div>
        </BottomSheet>

        {/* Mobile Comments Bottom Sheet (sits cleanly below sticky 16:9 player matching Reference 02:55-02:57) */}
        <BottomSheet
          open={mobileCommentsOpen}
          onClose={() => setMobileCommentsOpen(false)}
          title="Comments"
          subtitle={allComments.length > 0 ? formatCompactCount(allComments.length) : undefined}
          topOffsetClass="top-[calc(56.25vw+40px+env(safe-area-inset-top))] lg:top-0"
          zIndexClass="z-[55]"
          footer={
            video.sourceType !== 'youtube' ? (
              <form onSubmit={handleCommentSubmit} className="px-4 py-2.5 flex items-center gap-2">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={user ? 'Add a comment...' : 'Sign in to add a comment...'}
                  className="flex-1 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#2b2b2b] text-xs outline-none"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || commentMutation.isPending}
                  aria-label="Post comment"
                  className="w-8 h-8 rounded-full bg-[#0f0f0f] dark:bg-[#f1f1f1] text-white dark:text-[#0f0f0f] disabled:opacity-40 flex items-center justify-center shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : undefined
          }
        >
          <div className="px-4 pt-3 pb-5 space-y-4">
            <div className="flex items-center gap-2">
              {(['top', 'newest'] as const).map((sortOpt) => (
                <button
                  key={sortOpt}
                  type="button"
                  onClick={() => setCommentSort(sortOpt)}
                  className={`px-3.5 h-8 rounded-lg text-[13px] font-medium capitalize transition-colors ${
                    commentSort === sortOpt
                      ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                      : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#2a2a2a] dark:text-[#f1f1f1]'
                  }`}
                >
                  {sortOpt === 'top' ? 'Top' : 'Newest'}
                </button>
              ))}
            </div>

            {commentsQuery.isLoading ? (
              <div className="py-8 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-[#3ea6ff]" />
              </div>
            ) : firstCommentPage?.disabled || (firstCommentPage?.reason && topLevelComments.length === 0) ? (
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa] py-4">
                {firstCommentPage.reason || 'Comments are turned off for this video.'}
              </div>
            ) : topLevelComments.length === 0 ? (
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa] py-4">No comments yet.</div>
            ) : (
              <div className="space-y-4">
                {topLevelComments.map((c) => {
                  const replies = repliesByParent.get(c.id) || [];
                  const expanded = Boolean(expandedReplies[c.id]);
                  return (
                    <div key={`mob-c-${c.id}`} className="space-y-2.5">
                      <div className="flex gap-3">
                        {c.authorAvatar ? (
                          <img src={c.authorAvatar} alt={c.authorName} className="w-7 h-7 rounded-full object-cover shrink-0" />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-[#3ea6ff] text-white text-xs font-bold flex items-center justify-center shrink-0">
                            {c.authorName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] truncate">
                            <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">{c.authorName}</span>
                            {' • '}
                            <span>{formatShortRelativeTime(c.createdAt)}</span>
                          </div>
                          <p className="mt-1 text-[13px] leading-snug whitespace-pre-line break-words text-[#0f0f0f] dark:text-[#f1f1f1]">
                            {c.content}
                          </p>
                          <div className="mt-1.5 flex items-center gap-4 text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                            <span className="inline-flex items-center gap-1">
                              <ThumbsUp className="w-3.5 h-3.5" />
                              {c.likesCount > 0 ? formatCompactCount(c.likesCount) : ''}
                            </span>
                            {replies.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedReplies((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                                className="text-[12px] font-medium text-[#065fd4] dark:text-[#3ea6ff]"
                              >
                                {expanded
                                  ? `Hide ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`
                                  : `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      {expanded && replies.length > 0 && (
                        <div className="pl-9 space-y-2 border-l border-black/10 dark:border-white/10 ml-3">
                          {replies.map((r) => (
                            <div key={`mob-r-${r.id}`} className="flex gap-2 text-xs">
                              <div className="w-6 h-6 rounded-full bg-[#272727] text-white text-[10px] flex items-center justify-center shrink-0">
                                {r.authorName.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0 flex-1">
                                <span className="font-medium">{r.authorName}</span>{' '}
                                <span className="text-[#888]">{formatShortRelativeTime(r.createdAt)}</span>
                                <p className="text-[12px] mt-0.5 break-words">{r.content}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {commentsQuery.hasNextPage && (
                  <button
                    type="button"
                    disabled={commentsQuery.isFetchingNextPage}
                    onClick={() => void commentsQuery.fetchNextPage()}
                    className="w-full py-2 rounded-full bg-[#f2f2f2] dark:bg-[#2a2a2a] text-xs font-medium"
                  >
                    {commentsQuery.isFetchingNextPage ? 'Loading more...' : 'Load more comments'}
                  </button>
                )}
              </div>
            )}
          </div>
        </BottomSheet>
      </div>

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
      <DownloadModal
        video={downloadVideo}
        onClose={() => setDownloadVideo(null)}
        onSaveToWatchLater={() => {
          if (!user) {
            openAuthModal();
            return;
          }
          watchLaterMutation.mutate();
        }}
        onSaveToPlaylist={() => {
          if (!user) {
            openAuthModal();
            return;
          }
          if (downloadVideo) setPlaylistVideo(downloadVideo);
        }}
      />
    </div>
  );
}
