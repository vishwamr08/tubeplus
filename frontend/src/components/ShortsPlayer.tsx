import { memo, useEffect, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  Bookmark,
  Check,
  Download,
  ListPlus,
  MessageSquare,
  MoreVertical,
  Music2,
  Play,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { decodeHtmlEntities, formatViews, resolveMediaUrl } from '../utils/format';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoPlayer, type PlayerHandle } from './VideoPlayer';
import {
  YouTubeBookmarkIcon,
  YouTubeCommentIcon,
  YouTubeHeartIcon,
  YouTubeShareIcon,
} from './YouTubeIcons';

interface ShortsPlayerProps {
  video: VideoItem;
  playerRef?: RefObject<PlayerHandle | null>;
  isActive?: boolean;
  hideMobileOverlay?: boolean;
  isPaused: boolean;
  muted: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  isSubscribed: boolean;
  hasNext: boolean;
  hasPrevious: boolean;
  onPlayStateChange: (playing: boolean) => void;
  onPlaybackStart?: (currentTimeSeconds: number, durationSeconds: number) => void;
  onProgress?: (seconds: number, duration: number, watchedDeltaSeconds?: number) => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onLike: () => void;
  onDislike: () => void;
  onSubscribe: () => void;
  onOpenComments: () => void;
  onShare: () => void;
  onWatchLater: () => void;
  onSaveToPlaylist: () => void;
  onDownload: () => void;
  onNext: () => void;
  onPrevious: () => void;
  moreOpen: boolean;
  onToggleMore: () => void;
}

export const ShortsPlayer = memo(function ShortsPlayer({
  video,
  playerRef,
  isActive = true,
  hideMobileOverlay = false,
  isPaused,
  muted,
  isLiked,
  isDisliked,
  isSubscribed,
  onPlayStateChange,
  onPlaybackStart,
  onProgress,
  onTogglePause,
  onToggleMute,
  onLike,
  onDislike,
  onSubscribe,
  onOpenComments,
  onShare,
  onWatchLater,
  onSaveToPlaylist,
  onDownload,
  onNext,
  moreOpen,
  onToggleMore,
}: ShortsPlayerProps) {
  const [ytActuallyPlaying, setYtActuallyPlaying] = useState(false);

  useEffect(() => {
    setYtActuallyPlaying(false);
  }, [video.id]);

  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const channelName = decodeHtmlEntities(video.channelName);
  const titleText = decodeHtmlEntities(video.title);
  const handle = video.channelHandle || `@${channelName.replace(/\s+/g, '').toLowerCase()}`;
  const isNew = (() => {
    const ts = video.publishedAt ? Date.parse(video.publishedAt) : NaN;
    return Number.isFinite(ts) && Date.now() - ts >= 0 && Date.now() - ts <= 72 * 3600 * 1000;
  })();

  const moreMenu = moreOpen ? (
    <div
      className="absolute right-12 md:right-14 bottom-0 w-52 rounded-xl bg-white dark:bg-[#282828] text-[#0f0f0f] dark:text-[#f1f1f1] border border-black/10 dark:border-white/15 shadow-2xl py-1.5 z-50 text-[13px]"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onWatchLater}
        className="w-full text-left flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Bookmark className="w-4 h-4 shrink-0" />
        <span>{video.inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}</span>
      </button>
      <button
        type="button"
        onClick={onToggleMute}
        className="w-full text-left flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        {muted ? <Volume2 className="w-4 h-4 shrink-0" /> : <VolumeX className="w-4 h-4 shrink-0" />}
        <span>{muted ? 'Unmute' : 'Mute'}</span>
      </button>
      <button
        type="button"
        onClick={onSaveToPlaylist}
        className="w-full text-left flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <ListPlus className="w-4 h-4 shrink-0" />
        <span>Save to playlist</span>
      </button>
      <button
        type="button"
        onClick={onDownload}
        className="w-full text-left flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Download</span>
      </button>
      <Link
        to={`/watch/${encodeURIComponent(video.id)}`}
        className="w-full flex items-center gap-3 px-3.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Play className="w-4 h-4 shrink-0" />
        <span>Open in regular player</span>
      </Link>
    </div>
  ) : null;

  const circleCls =
    'w-10 h-10 md:w-12 md:h-12 rounded-full bg-transparent md:bg-[#f2f2f2] dark:md:bg-[#272727] md:hover:bg-[#e5e5e5] dark:md:hover:bg-[#3f3f3f] text-white md:text-[#0f0f0f] dark:md:text-[#f1f1f1] drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)] md:drop-shadow-none flex items-center justify-center active:scale-95 transition-all';
  const labelCls =
    'text-[11px] sm:text-[12px] font-medium leading-tight text-white md:text-[#0f0f0f] dark:md:text-[#f1f1f1] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] md:drop-shadow-none';

  const railButtons = (
    <>
      <button type="button" onClick={onLike} aria-label="Like Short" className="flex flex-col items-center gap-0.5">
        <div
          className={
            isLiked
              ? 'w-10 h-10 md:w-12 md:h-12 rounded-full md:bg-[#0f0f0f] dark:md:bg-[#f1f1f1] text-[#ff0033] md:text-white dark:md:text-[#0f0f0f] drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)] md:drop-shadow-none flex items-center justify-center'
              : circleCls
          }
        >
          <YouTubeHeartIcon className="w-7 h-7 md:hidden" filled={isLiked} />
          <ThumbsUp className="hidden md:block w-5 h-5" fill={isLiked ? 'currentColor' : 'none'} />
        </div>
        <span className={labelCls}>
          {video.likesCount > 0 ? formatViews(video.likesCount).replace(' views', '') : 'Like'}
        </span>
      </button>

      <button type="button" onClick={onDislike} aria-label="Dislike Short" className="hidden md:flex flex-col items-center gap-0.5">
        <div
          className={
            isDisliked
              ? 'w-10 h-10 md:w-12 md:h-12 rounded-full md:bg-[#0f0f0f] dark:md:bg-[#f1f1f1] text-[#3ea6ff] md:text-white dark:md:text-[#0f0f0f] drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)] md:drop-shadow-none flex items-center justify-center'
              : circleCls
          }
        >
          <ThumbsDown className="w-6 h-6 md:w-5 md:h-5" fill={isDisliked ? 'currentColor' : 'none'} />
        </div>
        <span className={labelCls}>Dislike</span>
      </button>

      <button type="button" onClick={onOpenComments} aria-label="Comments" className="flex flex-col items-center gap-0.5">
        <div className={circleCls}>
          <YouTubeCommentIcon className="w-7 h-7 md:hidden" />
          <MessageSquare className="hidden md:block w-5 h-5" />
        </div>
        <span className={labelCls}>
          {video.commentsCount ? formatViews(video.commentsCount).replace(' views', '') : 'Comments'}
        </span>
      </button>

      <button type="button" onClick={onWatchLater} aria-label="Save Short" className="md:hidden flex flex-col items-center gap-0.5">
        <div className={circleCls}>
          <YouTubeBookmarkIcon className="w-7 h-7" filled={Boolean(video.inWatchLater)} />
        </div>
        <span className={labelCls}>Save</span>
      </button>

      <button type="button" onClick={onShare} aria-label="Share Short" className="flex flex-col items-center gap-0.5">
        <div className={circleCls}>
          <YouTubeShareIcon className="w-7 h-7 md:w-5 md:h-5" />
        </div>
        <span className={labelCls}>Share</span>
      </button>

      <div className="relative flex flex-col items-center">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleMore();
          }}
          aria-label="More options"
          className={`hidden md:flex ${circleCls}`}
        >
          <MoreVertical className="w-5 h-5" />
        </button>
        {moreMenu}
      </div>

      <Link
        to={channelUrl}
        aria-label={`Open channel ${channelName}`}
        className="w-9 h-9 sm:w-10 sm:h-10 rounded-[6px] overflow-hidden bg-[#272727] border-2 border-white/80 shrink-0"
      >
        {video.channelAvatar ? (
          <img src={resolveMediaUrl(video.channelAvatar)} alt={channelName} className="w-full h-full object-cover" />
        ) : (
          <span className="w-full h-full flex items-center justify-center text-white text-xs font-bold">
            {channelName.charAt(0).toUpperCase()}
          </span>
        )}
      </Link>
    </>
  );

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      {/* 9:16 Vertical Shorts Stage (Full-bleed mobile / 12px rounded ytd-shorts desktop) */}
      <div className="relative w-full h-full md:yt-shorts-frame bg-black md:rounded-[12px] overflow-hidden shadow-2xl">
        {isActive ? (
          <VideoPlayer
            ref={playerRef}
            video={video}
            variant="shorts"
            autoPlay={!isPaused}
            muted={muted}
            onPlayStateChange={(playing) => {
              setYtActuallyPlaying(playing);
              onPlayStateChange(playing);
            }}
            onPlaybackStart={onPlaybackStart}
            onProgress={onProgress}
            onNext={onNext}
          />
        ) : video.thumbnailUrl ? (
          <img
            src={resolveMediaUrl(video.thumbnailUrl)}
            alt={titleText}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-[#111]" />
        )}

        {/* Clean vertical poster preview when Comments sheet is open on mobile and YouTube Short is not actively playing */}
        {hideMobileOverlay && video.sourceType === 'youtube' && !ytActuallyPlaying && video.thumbnailUrl && (
          <img
            src={resolveMediaUrl(video.thumbnailUrl)}
            alt={titleText}
            className="md:hidden absolute inset-0 z-[9] w-full h-full object-cover pointer-events-none"
          />
        )}

        {/* Tap overlay to toggle pause/play without breaking YouTube iframe controls */}
        <button
          type="button"
          onClick={onTogglePause}
          aria-label={isPaused ? 'Play Short' : 'Pause Short'}
          className="absolute inset-0 z-10 bg-transparent cursor-pointer"
        />

        {isPaused && (
          <div className="pointer-events-none absolute inset-0 z-20 [transform:translateZ(0)] flex items-center justify-center">
            <div
              className={`${
                hideMobileOverlay ? 'w-10 h-10 md:w-16 md:h-16' : 'w-16 h-16'
              } rounded-full bg-black/55 backdrop-blur-sm text-white flex items-center justify-center`}
            >
              <Play
                className={`${hideMobileOverlay ? 'w-5 h-5 md:w-8 md:h-8' : 'w-8 h-8'} fill-white ml-0.5 md:ml-1`}
              />
            </div>
          </div>
        )}

        {/* Bottom-left Reel Metadata Overlay (matching YouTube Android Shorts 00:19-00:31) */}
        <div
          className={`${
            hideMobileOverlay ? 'hidden md:block' : ''
          } absolute inset-x-0 bottom-0 z-30 [transform:translateZ(0)] bg-gradient-to-t from-black/90 via-black/45 to-transparent pt-24 pb-4 pl-3.5 pr-16 md:pr-4 pointer-events-none`}
        >
          <div className="flex items-center gap-2 mb-2 pointer-events-auto">
            <Link to={channelUrl} className="shrink-0">
              <ChannelAvatar src={video.channelAvatar} name={channelName} size="sm" />
            </Link>
            <Link to={channelUrl} className="text-[14px] font-semibold text-white truncate hover:underline drop-shadow">
              {handle}
            </Link>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSubscribe();
              }}
              className={`h-8 px-3.5 rounded-full text-[13px] font-medium transition-colors shrink-0 inline-flex items-center gap-1 ${
                isSubscribed
                  ? 'bg-white/25 text-white hover:bg-white/35'
                  : 'bg-white text-[#0f0f0f] hover:bg-white/90'
              }`}
            >
              {isSubscribed && <Check className="w-3.5 h-3.5" />}
              <span>{isSubscribed ? 'Subscribed' : 'Subscribe'}</span>
            </button>
          </div>
          <p className="text-[14px] leading-[20px] text-white line-clamp-2 drop-shadow pointer-events-auto">
            {titleText}
          </p>
          <div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-white/85 drop-shadow">
            {isNew && (
              <span className="md:hidden px-2 py-[1px] rounded-full bg-white/15 backdrop-blur-sm text-white text-[11px] font-medium">
                New
              </span>
            )}
            <Music2 className="hidden md:block w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline truncate">Original sound • {channelName}</span>
          </div>
        </div>

      </div>

      {/* Responsive Right Action Rail (overlaid bottom-right on mobile < md, external column beside 9:16 frame on desktop >= md) */}
      <div
        className={`${
          hideMobileOverlay ? 'hidden md:flex' : 'flex'
        } absolute md:static right-2 bottom-3 md:ml-4 md:self-end md:pb-1 z-30 [transform:translateZ(0)] flex-col items-center gap-2.5 md:gap-4`}
      >
        {railButtons}
      </div>
    </div>
  );
});
