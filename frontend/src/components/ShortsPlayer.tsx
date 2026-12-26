import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  MessageSquare,
  MoreVertical,
  Music2,
  Play,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { decodeHtmlEntities, formatCompactCount, resolveMediaUrl } from '../utils/format';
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
  hideVideoSurfaceForSheet?: boolean;
  isPaused: boolean;
  muted: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  isSubscribed: boolean;
  hasNext: boolean;
  hasPrevious: boolean;
  onPlayStateChange: (playing: boolean) => void;
  onPlaybackStart?: (currentTimeSeconds: number, durationSeconds: number) => void;
  onProgress?: (seconds: number, duration: number, watchedDeltaSeconds?: number, isFlushing?: boolean) => void;
  onTogglePause: () => void;
  onLike: () => void;
  onDislike: () => void;
  onSubscribe: () => void;
  onOpenDescription: () => void;
  onOpenComments: () => void;
  onOpenContextMenu: () => void;
  onShare: () => void;
  onWatchLater: () => void;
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
  hideVideoSurfaceForSheet = false,
  isPaused,
  muted,
  isLiked,
  isDisliked,
  isSubscribed,
  onPlayStateChange,
  onPlaybackStart,
  onProgress,
  onTogglePause,
  onLike,
  onDislike,
  onSubscribe,
  onOpenDescription,
  onOpenComments,
  onOpenContextMenu,
  onShare,
  onWatchLater,
  onNext,
  moreOpen,
  onToggleMore,
}: ShortsPlayerProps) {
  const [ytActuallyPlaying, setYtActuallyPlaying] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setYtActuallyPlaying(false);
    setProgressPct(0);
  }, [video.id]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressStartRef.current = null;
  };

  const handleStageTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    longPressTriggeredRef.current = false;
    pressStartRef.current = { x: t.clientX, y: t.clientY };
    clearLongPress();
    pressStartRef.current = { x: t.clientX, y: t.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      onOpenContextMenu();
    }, 520);
  };

  const handleStageTouchMove = (e: React.TouchEvent) => {
    const start = pressStartRef.current;
    const t = e.touches[0];
    if (!start || !t) return;
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) {
      clearLongPress();
    }
  };

  const handleStageTap = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    onTogglePause();
  };

  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const channelName = decodeHtmlEntities(video.channelName);
  const titleText = decodeHtmlEntities(video.title);
  const handle = video.channelHandle || `@${channelName.replace(/\s+/g, '').toLowerCase()}`;
  const isNew = (() => {
    const ts = video.publishedAt ? Date.parse(video.publishedAt) : NaN;
    return Number.isFinite(ts) && Date.now() - ts >= 0 && Date.now() - ts <= 72 * 3600 * 1000;
  })();

  const circleCls =
    'w-11 h-11 md:w-12 md:h-12 rounded-full bg-transparent md:bg-[#f2f2f2] dark:md:bg-[#272727] md:hover:bg-[#e5e5e5] dark:md:hover:bg-[#3f3f3f] text-white md:text-[#0f0f0f] dark:md:text-[#f1f1f1] drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] md:drop-shadow-none flex items-center justify-center active:scale-95 transition-all';
  const labelCls =
    'text-[11px] font-medium leading-[14px] text-white md:text-[#0f0f0f] dark:md:text-[#f1f1f1] drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] md:drop-shadow-none text-center max-w-[68px] truncate';

  const railButtons = (
    <>
      <button type="button" onClick={onLike} aria-label="Like Short" className="flex flex-col items-center gap-0.5">
        <div
          className={
            isLiked
              ? 'w-11 h-11 md:w-12 md:h-12 rounded-full md:bg-[#0f0f0f] dark:md:bg-[#f1f1f1] text-[#ff0033] md:text-white dark:md:text-[#0f0f0f] drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] md:drop-shadow-none flex items-center justify-center'
              : circleCls
          }
        >
          <YouTubeHeartIcon className="w-7 h-7 md:hidden" filled={isLiked} />
          <ThumbsUp className="hidden md:block w-5 h-5" fill={isLiked ? 'currentColor' : 'none'} />
        </div>
        <span className={labelCls}>
          {video.likesCount > 0 ? formatCompactCount(video.likesCount) : 'Like'}
        </span>
      </button>

      <button type="button" onClick={onDislike} aria-label="Dislike Short" className="flex flex-col items-center gap-0.5">
        <div
          className={
            isDisliked
              ? 'w-11 h-11 md:w-12 md:h-12 rounded-full md:bg-[#0f0f0f] dark:md:bg-[#f1f1f1] text-[#3ea6ff] md:text-white dark:md:text-[#0f0f0f] drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] md:drop-shadow-none flex items-center justify-center'
              : circleCls
          }
        >
          <ThumbsDown className="w-[26px] h-[26px] md:w-5 md:h-5" fill={isDisliked ? 'currentColor' : 'none'} />
        </div>
        <span className={labelCls}>Dislike</span>
      </button>

      <button type="button" onClick={onOpenComments} aria-label="Comments" className="flex flex-col items-center gap-0.5">
        <div className={circleCls}>
          <YouTubeCommentIcon className="w-7 h-7 md:hidden" />
          <MessageSquare className="hidden md:block w-5 h-5" />
        </div>
        <span className={labelCls}>
          {video.commentsCount ? formatCompactCount(video.commentsCount) : 'Comments'}
        </span>
      </button>

      <button type="button" onClick={onWatchLater} aria-label="Save Short" className="md:hidden flex flex-col items-center gap-0.5">
        <div className={circleCls}>
          <YouTubeBookmarkIcon className="w-7 h-7" filled={Boolean(video.inWatchLater)} />
        </div>
        <span className={labelCls}>{video.inWatchLater ? 'Saved' : 'Save'}</span>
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
          aria-expanded={moreOpen}
          className={`hidden md:flex ${circleCls}`}
        >
          <MoreVertical className="w-5 h-5" />
        </button>
      </div>

      <Link
        to={channelUrl}
        aria-label={`Open channel ${channelName}`}
        className="w-9 h-9 sm:w-10 sm:h-10 rounded-[6px] overflow-hidden bg-[#272727] border-2 border-white/85 shrink-0"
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
    <div className="relative w-full h-full flex items-center justify-center isolate">
      {/* 9:16 Vertical Shorts Stage (isolated stacking context so cross-origin iframe never paints above overlays) */}
      <div
        className="relative w-full h-full md:yt-shorts-frame bg-black md:rounded-[12px] overflow-hidden shadow-2xl isolate"
        onContextMenu={(e) => {
          e.preventDefault();
          onOpenContextMenu();
        }}
      >
        {/* Isolated Video Surface (z-0); hidden via visibility when a modal mobile sheet covers the frame so cross-origin OOPIF layers never bleed through */}
        <div
          className={`absolute inset-0 z-0 isolate overflow-hidden bg-black ${
            hideVideoSurfaceForSheet ? 'invisible md:visible' : ''
          }`}
        >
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
              onProgress={(sec, dur, delta, isFlushing) => {
                if (dur > 0) {
                  setProgressPct(Math.max(0, Math.min(100, (sec / dur) * 100)));
                }
                onProgress?.(sec, dur, delta, isFlushing);
              }}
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
        </div>

        {/* Crisp thumbnail preview when Comments/modal sheet is open on mobile and video isn't actively playing or surface is veiled */}
        {(hideMobileOverlay || hideVideoSurfaceForSheet) && (!ytActuallyPlaying || hideVideoSurfaceForSheet) && video.thumbnailUrl && (
          <img
            src={resolveMediaUrl(video.thumbnailUrl)}
            alt={titleText}
            className="md:hidden absolute inset-0 z-[15] w-full h-full object-cover pointer-events-none"
          />
        )}

        {/* Tap / long-press overlay to toggle pause/play or open Video Context Menu (z-10) */}
        <button
          type="button"
          onClick={handleStageTap}
          onTouchStart={handleStageTouchStart}
          onTouchMove={handleStageTouchMove}
          onTouchEnd={clearLongPress}
          onTouchCancel={clearLongPress}
          aria-label={isPaused ? 'Play Short' : 'Pause Short'}
          className="absolute inset-0 z-10 bg-transparent cursor-pointer"
        />

        {isPaused && (
          <div className="pointer-events-none absolute inset-0 z-20 [transform:translateZ(0)] flex items-center justify-center">
            <div
              className={`${
                hideMobileOverlay ? 'w-10 h-10 md:w-16 md:h-16' : 'w-16 h-16'
              } rounded-full bg-black/60 backdrop-blur-sm text-white flex items-center justify-center shadow-lg`}
            >
              <Play
                className={`${hideMobileOverlay ? 'w-5 h-5 md:w-8 md:h-8' : 'w-8 h-8'} fill-white ml-0.5 md:ml-1`}
              />
            </div>
          </div>
        )}

        {/* Bottom-left Reel Metadata Overlay — pr-[88px] guarantees wide clearance from right action toolbar even on 360px phones */}
        <div
          className={`${
            hideMobileOverlay ? 'hidden md:block' : ''
          } absolute inset-x-0 bottom-0 z-30 [transform:translateZ(0)] bg-gradient-to-t from-black/90 via-black/50 to-transparent pt-28 pb-5 pl-3.5 pr-[88px] md:pr-4 pointer-events-none`}
        >
          <div className="flex items-center gap-2 mb-2 min-w-0 pointer-events-auto">
            <Link to={channelUrl} className="shrink-0" aria-label={channelName}>
              <ChannelAvatar src={video.channelAvatar} name={channelName} size="sm" />
            </Link>
            <Link
              to={channelUrl}
              className="text-[14px] font-semibold text-white min-w-0 truncate hover:underline drop-shadow"
            >
              {handle}
            </Link>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSubscribe();
              }}
              className={`h-8 px-3 rounded-full text-[12px] sm:text-[13px] font-medium transition-colors shrink-0 inline-flex items-center gap-1 ${
                isSubscribed
                  ? 'bg-white/25 text-white hover:bg-white/35'
                  : 'bg-white text-[#0f0f0f] hover:bg-white/90'
              }`}
            >
              {isSubscribed && <Check className="w-3.5 h-3.5" />}
              <span>{isSubscribed ? 'Subscribed' : 'Subscribe'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDescription();
            }}
            aria-label="Open description"
            className="w-full text-left pointer-events-auto group focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded"
          >
            <p className="text-[14px] leading-[20px] text-white line-clamp-2 drop-shadow group-hover:underline">
              {titleText}
            </p>
            <span className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-white/85 drop-shadow">
              {isNew && (
                <span className="md:hidden px-2 py-[1px] rounded-full bg-white/15 backdrop-blur-sm text-white text-[11px] font-medium">
                  New
                </span>
              )}
              <span className="font-medium text-white/90">…more</span>
              <Music2 className="hidden md:block w-3.5 h-3.5 shrink-0 ml-1" />
              <span className="hidden md:inline truncate">Original sound • {channelName}</span>
            </span>
          </button>
        </div>

        {/* Thin YouTube-style bottom progress bar */}
        <div
          aria-hidden="true"
          className={`${hideMobileOverlay ? 'hidden md:block' : ''} absolute inset-x-0 bottom-0 h-[2px] z-30 bg-white/25 pointer-events-none`}
        >
          <div
            className="h-full bg-[#ff0033] transition-[width] duration-200 ease-linear"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Responsive Right Action Rail (overlaid bottom-right on mobile < md, external column beside 9:16 frame on desktop >= md) */}
      <div
        className={`${
          hideMobileOverlay ? 'hidden md:flex' : 'flex'
        } absolute md:static right-1.5 bottom-4 md:ml-4 md:self-end md:pb-1 z-30 [transform:translateZ(0)] flex-col items-center gap-2.5 md:gap-4 w-[70px] md:w-auto`}
      >
        {railButtons}
      </div>
    </div>
  );
});
