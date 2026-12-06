import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  Download,
  ListPlus,
  Share2,
  Sparkles,
  ThumbsUp,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { VideoPlayer, type PlayerHandle } from '../components/VideoPlayer';
import { VideoCard } from '../components/VideoCard';
import { WatchTogetherPanel } from '../components/WatchTogetherPanel';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem, VideoSummaryResponse } from '../types';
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

export function WatchPage() {
  const { id = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const { setMiniPlayer } = useMiniPlayer();
  const playerRef = useRef<PlayerHandle | null>(null);

  const initialRoom = searchParams.get('room') || '';
  const [descExpanded, setDescExpanded] = useState(false);
  const [showWatchTogether, setShowWatchTogether] = useState(Boolean(initialRoom));
  const [commentText, setCommentText] = useState('');
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [summaryData, setSummaryData] = useState<VideoSummaryResponse | null>(null);

  const videoQuery = useQuery({
    queryKey: ['video', id],
    queryFn: () => api.getVideo(id),
    enabled: Boolean(id),
  });

  const relatedQuery = useQuery({
    queryKey: ['related', id],
    queryFn: () => api.getRelatedVideos(id),
    enabled: Boolean(id),
  });

  const commentsQuery = useQuery({
    queryKey: ['comments', id],
    queryFn: () => api.getComments(id),
    enabled: Boolean(id) && videoQuery.data?.sourceType !== 'youtube',
  });

  const video = videoQuery.data;

  useEffect(() => {
    setSummaryData(null);
    setDescExpanded(false);
  }, [id]);

  // Record initial view in watch history when logged in
  useEffect(() => {
    if (user && video) {
      void api.recordHistory({ videoId: video.id, positionSeconds: video.watchProgressSeconds || 0 }).catch(() => {});
    }
  }, [user?.id, video?.id]);

  const likeMutation = useMutation({
    mutationFn: () => api.toggleLike(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['video', id] });
    },
    onError: () => showToast('Sign in to like videos'),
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
      showToast(res.saved ? 'Saved to Watch later' : 'Removed from Watch later');
    },
  });

  const commentMutation = useMutation({
    mutationFn: (content: string) => api.addComment(id, content),
    onSuccess: () => {
      setCommentText('');
      void qc.invalidateQueries({ queryKey: ['comments', id] });
      showToast('Comment posted');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Failed to post comment'),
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
    commentMutation.mutate(commentText.trim());
  };

  if (videoQuery.isLoading) {
    return (
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 animate-pulse space-y-4">
          <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
          <div className="h-6 bg-[#e5e5e5] dark:bg-[#272727] rounded w-3/4" />
        </div>
      </div>
    );
  }

  if (videoQuery.isError) {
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

  const downloadUrl = resolveMediaUrl(video.streamUrl || video.mp4Url);
  const relatedList = relatedQuery.data?.items || [];
  const nextVideo = relatedList[0];

  return (
    <div className="max-w-[1640px] mx-auto px-3 sm:px-6 py-4 pb-12 grid grid-cols-1 lg:grid-cols-[1fr_380px] xl:grid-cols-[1fr_410px] gap-6">
      {/* Primary Column */}
      <div className="min-w-0">
        <VideoPlayer
          ref={playerRef}
          video={video}
          initialTimeSeconds={video.watchProgressSeconds || 0}
          hasNext={Boolean(nextVideo)}
          hasPrevious={window.history.length > 1}
          onNext={nextVideo ? () => navigate(`/watch/${encodeURIComponent(nextVideo.id)}`) : undefined}
          onPrevious={() => navigate(-1)}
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

        <h1 className="text-lg sm:text-xl font-bold mt-3.5 leading-snug">{video.title}</h1>

        {/* Channel + Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
          <div className="flex items-center gap-3">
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
            <div className="mr-2">
              <Link to={`/channel/${encodeURIComponent(video.channelId)}`} className="font-medium text-base block">
                {video.channelName}
              </Link>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                {video.subscribersCount ? formatSubscribers(video.subscribersCount) : getSourceLabel(video.sourceType)}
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
              className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                video.subscribedToChannel
                  ? 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
                  : 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] hover:opacity-90'
              }`}
            >
              {video.subscribedToChannel ? 'Subscribed' : 'Subscribe'}
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                likeMutation.mutate();
              }}
              className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                video.likedByMe
                  ? 'bg-blue-600/15 text-blue-500'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              <ThumbsUp className="w-4 h-4" />
              <span>{video.likesCount > 0 ? video.likesCount.toLocaleString() : 'Like'}</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(window.location.href);
                showToast('Video link copied');
              }}
              className="flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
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
              className="flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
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
              className="flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            >
              <Clock className="w-4 h-4" />
              <span className="hidden sm:inline">Watch later</span>
            </button>

            <button
              type="button"
              onClick={() => setShowWatchTogether((p) => !p)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium ${
                showWatchTogether
                  ? 'bg-[#ff0000] text-white'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Watch Together</span>
            </button>

            {video.downloadable && downloadUrl && (
              <a
                href={downloadUrl}
                download={`${video.title.replace(/[^a-z0-9_-]/gi, '_')}.mp4`}
                className="flex items-center gap-2 px-3.5 py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
              >
                <Download className="w-4 h-4" />
                <span>Download</span>
              </a>
            )}
          </div>
        </div>

        {/* Description & Authorized AI Summary Box */}
        <div className="mt-4 rounded-xl bg-[#f2f2f2] dark:bg-[#272727] p-3.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="font-medium flex items-center gap-2 flex-wrap">
              <span>{formatViews(video.viewsCount)}</span>
              <span>•</span>
              <span>{formatRelativeTime(video.publishedAt)}</span>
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

        {/* Comments (owned/authorized content) */}
        <section className="mt-6">
          <h2 className="text-lg font-bold mb-4">
            {video.sourceType === 'youtube'
              ? 'Comments are managed on YouTube for Source A videos'
              : `${commentsQuery.data?.items.length ?? 0} Comments`}
          </h2>

          {video.sourceType !== 'youtube' && (
            <>
              <form onSubmit={handleCommentSubmit} className="flex items-start gap-3 mb-6">
                <div className="w-9 h-9 rounded-full bg-[#ff0000] text-white flex items-center justify-center text-sm font-medium shrink-0">
                  {(user?.displayName || user?.username || 'G').charAt(0).toUpperCase()}
                </div>
                <div className="flex-1">
                  <input
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder={user ? 'Add a comment...' : 'Sign in to add a comment...'}
                    className="w-full border-b border-[#ccc] dark:border-[#3f3f3f] focus:border-[#0f0f0f] dark:focus:border-white bg-transparent py-1.5 text-sm outline-none"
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

              <div className="flex flex-col gap-4">
                {commentsQuery.data?.items.map((c) => (
                  <div key={c.id} className="flex gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#3ea6ff] text-white flex items-center justify-center text-sm font-medium shrink-0">
                      {c.authorName.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-medium">{c.authorName}</span>
                        <span className="text-[#606060] dark:text-[#aaaaaa]">
                          {formatRelativeTime(c.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm mt-1">{c.content}</p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Secondary Column: Watch Together + Up Next */}
      <aside className="flex flex-col gap-4">
        {showWatchTogether && (
          <WatchTogetherPanel
            video={video}
            playerRef={playerRef}
            initialRoomCode={initialRoom}
            onSyncRemoteVideo={(newId) => navigate(`/watch/${encodeURIComponent(newId)}?room=${initialRoom}`)}
          />
        )}

        <div className="text-sm font-bold">Up next</div>
        <div className="flex flex-col gap-3">
          {relatedQuery.data?.items.map((rel) => (
            <VideoCard key={rel.id} video={rel} layout="compact" onSaveToPlaylist={setPlaylistVideo} />
          ))}
        </div>
      </aside>

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
