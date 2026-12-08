import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Flag,
  ListPlus,
  ListVideo,
  Loader2,
  MessageSquare,
  Share2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { VideoPlayer, type PlayerHandle } from '../components/VideoPlayer';
import { VideoCard } from '../components/VideoCard';
import { WatchTogetherPanel } from '../components/WatchTogetherPanel';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import type { CommentItem, VideoItem, VideoSummaryResponse } from '../types';
import {
  formatRelativeTime,
  formatSubscribers,
  formatViews,
  getSourceLabel,
  resolveMediaUrl,
} from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useMiniPlayer } from '../context/MiniPlayerContext';
import { saveDeviceSettings, useDeviceSettings } from '../utils/settings';
import { getDownloadRecord, resolveOfflinePlayableUrl, useDownloads } from '../utils/downloads';
import { isNativeApp, openExternalUrl } from '../native/capacitor';

export function WatchPage() {
  const { id = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const { setMiniPlayer, closeMiniPlayer } = useMiniPlayer();
  const playerRef = useRef<PlayerHandle | null>(null);

  const [deviceSettings] = useDeviceSettings();
  const downloads = useDownloads(user?.id);
  const initialRoom = searchParams.get('room') || '';
  const listId = searchParams.get('list') || '';
  const offlineMode = searchParams.get('offline') === '1';
  const [roomCode, setRoomCode] = useState(initialRoom);
  const [descExpanded, setDescExpanded] = useState(false);
  const [showWatchTogether, setShowWatchTogether] = useState(Boolean(initialRoom));
  const [autoplay, setAutoplay] = useState(deviceSettings.autoplayEnabled);
  const [commentText, setCommentText] = useState('');
  const [commentSort, setCommentSort] = useState<'newest' | 'top'>('top');
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [replyText, setReplyText] = useState('');
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [summaryData, setSummaryData] = useState<VideoSummaryResponse | null>(null);
  const [offlineSrc, setOfflineSrc] = useState<string | null>(null);
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const [isPipMode, setIsPipMode] = useState(false);

  const offlineRecord = useMemo(() => getDownloadRecord(id), [id, downloads]);

  useEffect(() => {
    const onPip = (e: Event) => {
      const custom = e as CustomEvent<{ active?: boolean }>;
      setIsPipMode(Boolean(custom.detail?.active));
    };
    window.addEventListener('tubeplus-pip-change', onPip);
    return () => window.removeEventListener('tubeplus-pip-change', onPip);
  }, []);

  useEffect(() => {
    let revokedUrl: string | null = null;
    if (offlineRecord?.status === 'completed') {
      void resolveOfflinePlayableUrl(id).then((url) => {
        if (url && url.startsWith('blob:')) revokedUrl = url;
        if (offlineMode || !navigator.onLine) {
          setOfflineSrc(url);
        }
      });
    } else {
      setOfflineSrc(null);
    }
    return () => {
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [id, offlineRecord?.status, offlineMode]);

  const videoQuery = useQuery({
    queryKey: ['video', id],
    queryFn: () => api.getVideo(id),
    enabled: Boolean(id) && !(offlineMode && offlineRecord?.video),
  });

  const relatedQuery = useInfiniteQuery({
    queryKey: ['related', id],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.getRelatedVideos(id, pageParam || undefined),
    getNextPageParam: (lastPage) =>
      lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0 ? lastPage.nextPageToken : undefined,
    enabled: Boolean(id) && !offlineMode,
  });

  const playlistQuery = useQuery({
    queryKey: ['playlist', listId],
    queryFn: () => api.getPlaylist(listId),
    enabled: Boolean(listId),
  });

  const commentsQuery = useInfiniteQuery({
    queryKey: ['comments', id, commentSort],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api.getComments(id, commentSort, pageParam || undefined),
    getNextPageParam: (lastPage) => lastPage.nextPageToken || undefined,
    enabled: Boolean(id) && !offlineMode,
  });

  const video = videoQuery.data || (offlineRecord?.video ?? undefined);

  const relatedList = useMemo(() => {
    const out: VideoItem[] = [];
    const seen = new Set<string>(video?.id ? [video.id] : []);
    for (const pg of relatedQuery.data?.pages || []) {
      for (const item of pg.items || []) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [relatedQuery.data?.pages, video?.id]);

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
    setSummaryData(null);
    setDescExpanded(false);
    setReplyTarget(null);
    setEditingCommentId(null);
  }, [id]);

  useEffect(() => {
    if (user && video) {
      void api.recordHistory({ videoId: video.id, positionSeconds: video.watchProgressSeconds || 0 }).catch(() => {});
    }
  }, [user?.id, video?.id]);

  const likeMutation = useMutation({
    mutationFn: () => api.toggleLike(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['video', id] }),
    onError: () => showToast('Sign in to like videos'),
  });

  const dislikeMutation = useMutation({
    mutationFn: () => api.toggleDislike(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['video', id] }),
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
      showToast(res.subscribed ? `Subscribed to ${video?.channelName}` : 'Unsubscribed');
    },
    onError: () => showToast('Could not update subscription'),
  });

  const watchLaterMutation = useMutation({
    mutationFn: () => api.toggleWatchLater(id),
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

  const summarizeMutation = useMutation({
    mutationFn: () => api.summarizeVideo(id),
    onSuccess: (res) => setSummaryData(res),
    onError: (err) => showToast(err instanceof Error ? err.message : 'Summary unavailable for this source'),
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

  if (videoQuery.isLoading && !video) {
    return (
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 animate-pulse space-y-4">
          <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
          <div className="h-6 bg-[#e5e5e5] dark:bg-[#272727] rounded w-3/4" />
        </div>
      </div>
    );
  }

  if (videoQuery.isError && !video) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-20 text-center">
        <h1 className="text-xl font-bold mb-2">Unable to load video</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-4">
          {videoQuery.error instanceof Error
            ? videoQuery.error.message
            : 'Could not reach the TubePlus backend to load video metadata.'}
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void videoQuery.refetch()}
            className="px-4 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
          >
            Retry
          </button>
          <Link to="/" className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium">
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  if (!video) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-20 text-center">
        <h1 className="text-xl font-bold mb-2">Video unavailable</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-4">
          This video may have been removed or its source could not be loaded.
        </p>
        <Link to="/" className="px-4 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium">
          Back to Home
        </Link>
      </div>
    );
  }

  const playlistItems = playlistQuery.data?.items || [];
  const playlistIdx = playlistItems.findIndex((item) => item.id === video.id);
  const nextPlaylistVideo = playlistIdx >= 0 && playlistIdx + 1 < playlistItems.length ? playlistItems[playlistIdx + 1] : undefined;
  const nextVideo = nextPlaylistVideo || relatedList[0];
  const nextTargetUrl = nextPlaylistVideo
    ? `/watch/${encodeURIComponent(nextPlaylistVideo.id)}?list=${encodeURIComponent(listId)}`
    : nextVideo
    ? `/watch/${encodeURIComponent(nextVideo.id)}`
    : '';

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

  const dlRecord = downloads.find((d) => d.videoId === video.id);

  if (isPipMode) {
    return (
      <div className="fixed inset-0 z-50 bg-black flex items-center justify-center">
        <div className="w-full h-full">
          <VideoPlayer
            ref={playerRef}
            video={video}
            offlineSrc={offlineSrc}
            initialTimeSeconds={video.watchProgressSeconds || 0}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1640px] mx-auto px-3 sm:px-6 py-0 sm:py-4 pb-24 md:pb-12 grid grid-cols-1 lg:grid-cols-[1fr_380px] xl:grid-cols-[1fr_410px] gap-6">
      <div className="min-w-0">
        <div className="-mx-3 sm:mx-0">
          <VideoPlayer
            ref={playerRef}
            video={video}
            offlineSrc={offlineSrc}
            initialTimeSeconds={video.watchProgressSeconds || 0}
            hasNext={Boolean(nextVideo)}
            hasPrevious={window.history.length > 1}
            autoplayEnabled={autoplay}
            onToggleAutoplay={(next) => {
              setAutoplay(next);
              saveDeviceSettings({ autoplayEnabled: next });
            }}
            onNext={nextTargetUrl ? () => navigate(nextTargetUrl) : undefined}
            onPrevious={() => {
              if (document.fullscreenElement) {
                void document.exitFullscreen();
                return;
              }
              navigate(-1);
            }}
            onProgress={(sec) => {
              if (user && sec > 3) {
                void api.recordHistory({ videoId: video.id, positionSeconds: Math.floor(sec) }).catch(() => {});
              }
            }}
            onMinimize={(sec) => {
              setMiniPlayer(video, sec);
              navigate('/');
            }}
          />
        </div>

        <h1 className="text-base sm:text-xl font-bold mt-3.5 leading-snug">{video.title}</h1>

        {/* Channel + Actions Bar */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 mt-3">
          <div className="flex items-center justify-between sm:justify-start gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link to={`/channel/${encodeURIComponent(video.channelId)}`} className="shrink-0">
                {video.channelAvatar ? (
                  <img
                    src={resolveMediaUrl(video.channelAvatar)}
                    alt={video.channelName}
                    className="w-10 h-10 rounded-full object-cover bg-[#272727]"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[#3ea6ff] text-white font-medium flex items-center justify-center">
                    {video.channelName.charAt(0).toUpperCase()}
                  </div>
                )}
              </Link>
              <div className="min-w-0 mr-1">
                <Link to={`/channel/${encodeURIComponent(video.channelId)}`} className="font-medium text-sm sm:text-base block truncate">
                  {video.channelName}
                </Link>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">
                  {video.hiddenSubscriberCount || (video.subscribersCount !== undefined && video.subscribersCount > 0)
                    ? formatSubscribers(video.subscribersCount || 0, video.hiddenSubscriberCount)
                    : getSourceLabel(video.sourceType)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                subscribeMutation.mutate();
              }}
              className={`px-4 min-h-[40px] py-2 rounded-full text-sm font-medium transition-colors shrink-0 ${
                video.subscribedToChannel
                  ? 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
                  : 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] hover:opacity-90'
              }`}
            >
              {video.subscribedToChannel ? 'Subscribed' : 'Subscribe'}
            </button>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar sm:flex-wrap pb-1 sm:pb-0">
            {/* Segmented Like / Dislike (TubePlus Reactions) */}
            <div className="flex items-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    openAuthModal();
                    return;
                  }
                  likeMutation.mutate();
                }}
                title="TubePlus Like"
                className={`flex items-center gap-1.5 px-3.5 min-h-[40px] py-2 text-sm font-medium transition-colors ${
                  video.likedByMe
                    ? 'bg-blue-600/15 text-blue-500'
                    : 'hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
                }`}
              >
                <ThumbsUp className="w-4 h-4" />
                <span>{video.likesCount > 0 ? video.likesCount.toLocaleString() : 'Like'}</span>
              </button>
              <div className="w-px h-5 bg-[#ccc] dark:bg-[#3f3f3f]" />
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    openAuthModal();
                    return;
                  }
                  dislikeMutation.mutate();
                }}
                title="TubePlus Dislike"
                aria-label="Dislike"
                className={`flex items-center gap-1.5 px-3 min-h-[40px] py-2 text-sm font-medium transition-colors ${
                  video.dislikedByMe
                    ? 'bg-red-600/15 text-red-500'
                    : 'hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
                }`}
              >
                <ThumbsDown className="w-4 h-4" />
                {(video.dislikesCount || 0) > 0 && <span>{video.dislikesCount?.toLocaleString()}</span>}
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                const shareUrl = window.location.href;
                if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                  try {
                    await navigator.share({ title: video.title, url: shareUrl });
                    return;
                  } catch {
                    // fallback to clipboard if share cancelled/unsupported
                  }
                }
                try {
                  await navigator.clipboard.writeText(shareUrl);
                  showToast('Video link copied');
                } catch {
                  showToast(shareUrl);
                }
              }}
              className="flex items-center gap-2 px-4 min-h-[40px] py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] shrink-0"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                setPlaylistVideo(video);
              }}
              className="flex items-center gap-2 px-4 min-h-[40px] py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] shrink-0"
            >
              <ListPlus className="w-4 h-4" />
              <span>Save</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                watchLaterMutation.mutate();
              }}
              className={`flex items-center gap-2 px-3.5 min-h-[40px] py-2 rounded-full text-sm font-medium shrink-0 ${
                video.inWatchLater
                  ? 'bg-blue-600/15 text-blue-500'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{video.inWatchLater ? 'Saved' : 'Watch later'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowWatchTogether((p) => !p)}
              className={`flex items-center gap-2 px-3.5 min-h-[40px] py-2 rounded-full text-sm font-medium shrink-0 ${
                showWatchTogether
                  ? 'bg-[#ff0000] text-white'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Watch Together</span>
            </button>

            {((video.downloadable && Boolean(video.streamUrl || video.mp4Url)) || Boolean(dlRecord)) && (
              <button
                type="button"
                onClick={() => setDownloadVideo(video)}
                className={`flex items-center gap-2 px-3.5 min-h-[40px] py-2 rounded-full text-sm font-medium shrink-0 transition-colors ${
                  dlRecord?.status === 'completed'
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
                }`}
              >
                {dlRecord?.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>
                  {dlRecord?.status === 'downloading'
                    ? `${dlRecord.progress}%`
                    : dlRecord?.status === 'completed'
                    ? 'Downloaded'
                    : 'Download'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Description & Authorized AI Summary Box */}
        <div className="mt-4 rounded-xl bg-[#f2f2f2] dark:bg-[#272727] p-3.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="font-medium flex items-center gap-2 flex-wrap">
              <span>{formatViews(video.viewsCount)}</span>
              <span>•</span>
              <span>
                {formatRelativeTime(video.publishedAt)}
                {video.publishedAt ? ` (${new Date(video.publishedAt).toLocaleDateString()})` : ''}
              </span>
              <span className="px-2 py-0.5 rounded text-[11px] bg-black/10 dark:bg-white/10">
                Source: {getSourceLabel(video.sourceType)}
              </span>
              {video.license && (
                <span className="px-2 py-0.5 rounded text-[11px] bg-black/10 dark:bg-white/10">
                  {video.license}
                </span>
              )}
              <Link to="/diagnostics" className="text-xs text-blue-500 hover:underline">
                Pipeline Diagnostics
              </Link>
            </div>

            {video.sourceType !== 'youtube' && (
              <button
                type="button"
                onClick={() => summarizeMutation.mutate()}
                disabled={summarizeMutation.isPending}
                className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-60"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{summarizeMutation.isPending ? 'Summarizing...' : 'AI Summary'}</span>
              </button>
            )}
          </div>

          <p className={`whitespace-pre-line text-[#0f0f0f] dark:text-[#f1f1f1] ${descExpanded ? '' : 'line-clamp-3'}`}>
            {video.description || 'No description provided.'}
          </p>
          {(video.description?.length || 0) > 140 && (
            <button
              type="button"
              onClick={() => setDescExpanded((p) => !p)}
              className="mt-1 font-medium text-xs hover:underline"
            >
              {descExpanded ? 'Show less' : '...more'}
            </button>
          )}

          {summaryData && (
            <div className="mt-3 pt-3 border-t border-black/10 dark:border-white/10">
              <div className="flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 mb-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI Summary (from authorized transcript/metadata)</span>
              </div>
              <p className="text-sm mb-2">{summaryData.summary}</p>
              {summaryData.keyPoints.length > 0 && (
                <ul className="list-disc pl-5 text-xs space-y-1 text-[#606060] dark:text-[#cccccc]">
                  {summaryData.keyPoints.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Comments (YouTube Data API v3 for YouTube videos, TubePlus native for uploads) */}
        <section className="mt-6">
          <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
            <h2 className="text-lg font-bold">
              {video.sourceType === 'youtube'
                ? `${allComments.length > 0 ? `${allComments.length}+ ` : ''}Comments`
                : `${allComments.length} TubePlus Comments`}
            </h2>
            <select
              value={commentSort}
              onChange={(e) => setCommentSort(e.target.value as 'newest' | 'top')}
              aria-label="Sort comments"
              className="px-2.5 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none"
            >
              <option value="top">Top comments</option>
              <option value="newest">Newest first</option>
            </select>
          </div>

          {video.sourceType === 'youtube' && (
            <div className="mb-4 rounded-xl bg-[#f8f8f8] dark:bg-[#181818] border border-[#e5e5e5] dark:border-[#2a2a2a] px-3.5 py-2.5 text-xs text-[#606060] dark:text-[#aaaaaa] flex flex-wrap items-center justify-between gap-2">
              <span>
                Public YouTube comments are loaded read-only via the official YouTube Data API v3.
              </span>
              {video.sourceUrl && (
                <a
                  href={video.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (isNativeApp()) {
                      e.preventDefault();
                      void openExternalUrl(video.sourceUrl!);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[#ff0000] font-medium hover:underline"
                >
                  <span>Comment on YouTube</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {video.sourceType !== 'youtube' && (
            <form onSubmit={handleCommentSubmit} className="flex items-start gap-3 mb-6">
              <div className="w-9 h-9 rounded-full bg-[#ff0000] text-white flex items-center justify-center text-sm font-medium shrink-0">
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
                  placeholder={user ? 'Add a TubePlus comment...' : 'Sign in to add a comment...'}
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
                    <div className="flex gap-3">
                      {c.authorAvatar ? (
                        <img
                          src={c.authorAvatar}
                          alt={c.authorName}
                          loading="lazy"
                          className="w-9 h-9 rounded-full object-cover bg-[#272727] shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-[#3ea6ff] text-white flex items-center justify-center text-sm font-medium shrink-0">
                          {c.authorName.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-medium truncate">{c.authorName}</span>
                          <span className="text-[#606060] dark:text-[#aaaaaa] shrink-0">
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
                              className="text-blue-500 font-medium hover:underline"
                            >
                              {showReplies ? `Hide ${replies.length} replies` : `View ${replies.length} replies`}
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
                            {r.authorAvatar ? (
                              <img
                                src={r.authorAvatar}
                                alt={r.authorName}
                                loading="lazy"
                                className="w-7 h-7 rounded-full object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-7 h-7 rounded-full bg-[#272727] text-white flex items-center justify-center shrink-0">
                                {r.authorName.charAt(0).toUpperCase()}
                              </div>
                            )}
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

      {/* Right Column: Playlist Queue + Watch Together + Related */}
      <aside className="space-y-4">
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

        {showWatchTogether && (
          <WatchTogetherPanel
            video={video}
            initialRoomCode={roomCode || initialRoom}
            playerRef={playerRef}
            onRoomChange={(nextRoom) => {
              setRoomCode(nextRoom);
              const nextParams = new URLSearchParams(searchParams);
              if (nextRoom) {
                nextParams.set('room', nextRoom);
              } else {
                nextParams.delete('room');
              }
              setSearchParams(nextParams, { replace: true });
            }}
            onSyncRemoteVideo={(targetVideoId) => {
              if (targetVideoId && targetVideoId !== video.id) {
                const activeRoom = roomCode || initialRoom;
                const query = activeRoom ? `?room=${encodeURIComponent(activeRoom)}` : '';
                navigate(`/watch/${encodeURIComponent(targetVideoId)}${query}`);
              }
            }}
          />
        )}

        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold">Up next</h3>
          <label className="flex items-center gap-1.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={autoplay}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoplay(next);
                saveDeviceSettings({ autoplayEnabled: next });
              }}
              className="accent-[#ff0000]"
            />
            <span>Autoplay</span>
          </label>
        </div>

        <div className="flex flex-col gap-3">
          {relatedList.map((rel) => (
            <VideoCard key={rel.id} video={rel} layout="compact" onSaveToPlaylist={setPlaylistVideo} />
          ))}
          {relatedQuery.hasNextPage && (
            <button
              type="button"
              disabled={relatedQuery.isFetchingNextPage}
              onClick={() => void relatedQuery.fetchNextPage()}
              className="w-full py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium disabled:opacity-60"
            >
              {relatedQuery.isFetchingNextPage ? 'Loading more...' : 'Show more related'}
            </button>
          )}
        </div>
      </aside>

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
