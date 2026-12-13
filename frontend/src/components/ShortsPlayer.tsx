import { memo, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  ExternalLink,
  ListPlus,
  MessageSquare,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { VideoPlayer, type PlayerHandle } from './VideoPlayer';
import { formatCompactCount, formatViews, resolveMediaUrl } from '../utils/format';
import { isNativeApp, openExternalUrl } from '../native/capacitor';

interface ShortsPlayerProps {
  video: VideoItem;
  playerRef: RefObject<PlayerHandle | null>;
  isPaused: boolean;
  muted: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  isSubscribed: boolean;
  hasNext: boolean;
  hasPrevious: boolean;
  dragOffsetY: number;
  onPlayStateChange: (playing: boolean) => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onLike: () => void;
  onDislike: () => void;
  onOpenComments: () => void;
  onSaveToPlaylist: () => void;
  onShare: () => void;
  onSubscribe: () => void;
  onNext: () => void;
  onPrevious: () => void;
}

export const ShortsPlayer = memo(function ShortsPlayer({
  video,
  playerRef,
  isPaused,
  muted,
  isLiked,
  isDisliked,
  isSubscribed,
  hasNext,
  hasPrevious,
  dragOffsetY,
  onPlayStateChange,
  onTogglePause,
  onToggleMute,
  onLike,
  onDislike,
  onOpenComments,
  onSaveToPlaylist,
  onShare,
  onSubscribe,
  onNext,
  onPrevious,
}: ShortsPlayerProps) {
  const [descOpen, setDescOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const ytWatchUrl =
    video.sourceUrl ||
    `https://www.youtube.com/watch?v=${encodeURIComponent(video.sourceId || video.id.replace(/^yt_/, ''))}`;
  const soundLabel = video.attribution || `${video.channelName} • Original audio`;

  return (
    <div className="relative w-full max-w-[410px] px-2.5 sm:px-0 sm:max-w-none sm:w-auto flex items-end gap-3 sm:gap-4 justify-center mx-auto">
      {/* Vertical 9:16 Player Frame */}
      <div
        style={{ transform: `translateY(${dragOffsetY}px)` }}
        className="relative w-full h-[calc(100dvh-7.75rem)] sm:h-[min(86dvh,840px)] sm:w-[calc(min(86dvh,840px)*9/16)] rounded-2xl sm:rounded-xl overflow-hidden bg-black shadow-2xl border border-white/10 transition-transform duration-150 ease-out"
      >
        <div className="w-full h-full bg-black">
          <VideoPlayer
            ref={playerRef}
            key={video.id}
            video={video}
            variant="shorts"
            hasNext={hasNext}
            hasPrevious={hasPrevious}
            onPlayStateChange={onPlayStateChange}
            onNext={onNext}
            onPrevious={onPrevious}
          />
        </div>

        {/* Top-right Play/Pause & Audio Quick Controls (clear of channel overlay) */}
        <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePause}
            aria-label={isPaused ? 'Resume Short' : 'Pause Short'}
            className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/60 text-white backdrop-blur flex items-center justify-center transition-colors"
          >
            {isPaused ? <Play className="w-4 h-4 ml-0.5" /> : <Pause className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute Short' : 'Mute Short'}
            className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/60 text-white backdrop-blur flex items-center justify-center transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>

        {/* Bottom Creator, Title, Description & Audio Overlay */}
        <div
          onDoubleClick={() => {
            if (!isLiked) onLike();
          }}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-3.5 pr-16 sm:pr-6 pb-4 text-white space-y-1.5"
        >
          <div className="pointer-events-auto flex items-center gap-2 flex-wrap">
            <Link
              to={`/channel/${encodeURIComponent(video.channelId)}`}
              className="flex items-center gap-2 min-w-0"
            >
              {video.channelAvatar ? (
                <img
                  src={resolveMediaUrl(video.channelAvatar)}
                  alt={video.channelName}
                  className="w-9 h-9 rounded-full object-cover shrink-0 border border-white/25"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-[#ff0000] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {video.channelName.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="text-sm font-semibold truncate max-w-[160px] drop-shadow">
                {video.channelName}
              </span>
            </Link>
            <button
              type="button"
              onClick={onSubscribe}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                isSubscribed
                  ? 'bg-white/20 text-white hover:bg-white/30'
                  : 'bg-white text-black hover:bg-white/90'
              }`}
            >
              {isSubscribed ? 'Subscribed' : 'Subscribe'}
            </button>
          </div>

          <p className="text-sm font-medium line-clamp-2 leading-snug drop-shadow">{video.title}</p>

          {video.description && (
            <div className="pointer-events-auto">
              <p
                onClick={() => setDescOpen((d) => !d)}
                className={`text-xs text-white/80 cursor-pointer ${
                  descOpen ? 'max-h-24 overflow-y-auto whitespace-pre-line' : 'line-clamp-1'
                }`}
              >
                {video.description}
              </p>
            </div>
          )}

          <div className="flex items-center gap-3 text-[11px] text-white/80">
            <span className="inline-flex items-center gap-1 truncate max-w-[200px]">
              <Music2 className="w-3 h-3 shrink-0" />
              <span className="truncate">{soundLabel}</span>
            </span>
            {video.viewsCount > 0 && (
              <>
                <span>•</span>
                <span className="shrink-0">{formatViews(video.viewsCount)}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Responsive Right Action Rail (overlay on mobile, beside player on desktop) */}
      <div className="absolute right-4 bottom-3 sm:static sm:pb-2 flex flex-col items-center gap-2 sm:gap-3 z-20">
        <ActionRailButtons
          isPaused={isPaused}
          muted={muted}
          isLiked={isLiked}
          isDisliked={isDisliked}
          likesCount={video.likesCount}
          ytWatchUrl={ytWatchUrl}
          channelName={video.channelName}
          channelAvatar={video.channelAvatar}
          moreOpen={moreOpen}
          onToggleMore={() => setMoreOpen((p) => !p)}
          onTogglePause={onTogglePause}
          onToggleMute={onToggleMute}
          onLike={onLike}
          onDislike={onDislike}
          onOpenComments={onOpenComments}
          onSaveToPlaylist={onSaveToPlaylist}
          onShare={onShare}
        />
      </div>
    </div>
  );
});

interface ActionRailButtonsProps {
  isPaused: boolean;
  muted: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  likesCount: number;
  ytWatchUrl: string;
  moreOpen: boolean;
  onToggleMore: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onLike: () => void;
  onDislike: () => void;
  onOpenComments: () => void;
  onSaveToPlaylist: () => void;
  onShare: () => void;
}

function ActionRailButtons({
  isPaused,
  muted,
  isLiked,
  isDisliked,
  likesCount,
  ytWatchUrl,
  moreOpen,
  onToggleMore,
  onTogglePause,
  onToggleMute,
  onLike,
  onDislike,
  onOpenComments,
  onSaveToPlaylist,
  onShare,
  channelName,
  channelAvatar,
}: ActionRailButtonsProps & { channelName: string; channelAvatar?: string }) {
  const btnBg =
    'w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-black/40 hover:bg-black/65 text-white backdrop-blur-sm sm:backdrop-blur-none sm:bg-[#f2f2f2] sm:dark:bg-[#272727] sm:hover:bg-[#e5e5e5] sm:dark:hover:bg-[#3f3f3f] sm:text-[#0f0f0f] sm:dark:text-[#f1f1f1] flex items-center justify-center transition-colors';

  const labelCls =
    'text-[11px] font-medium text-white drop-shadow sm:drop-shadow-none sm:text-[#606060] sm:dark:text-[#aaaaaa]';

  return (
    <>
      <button type="button" onClick={onLike} aria-label="Like Short" className="flex flex-col items-center gap-0.5 sm:gap-1">
        <div
          className={
            isLiked
              ? 'w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-[#ff0000] text-white flex items-center justify-center'
              : btnBg
          }
        >
          <ThumbsUp className="w-5 h-5" />
        </div>
        <span className={labelCls}>{likesCount > 0 ? formatCompactCount(likesCount) : 'Like'}</span>
      </button>

      <button type="button" onClick={onDislike} aria-label="Dislike Short" className="flex flex-col items-center gap-0.5 sm:gap-1">
        <div
          className={
            isDisliked
              ? 'w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-[#0f0f0f] dark:bg-white text-white dark:text-black flex items-center justify-center'
              : btnBg
          }
        >
          <ThumbsDown className="w-5 h-5" />
        </div>
        <span className={labelCls}>Dislike</span>
      </button>

      <button type="button" onClick={onOpenComments} aria-label="Comments" className="flex flex-col items-center gap-0.5 sm:gap-1">
        <div className={btnBg}>
          <MessageSquare className="w-5 h-5" />
        </div>
        <span className={labelCls}>Comments</span>
      </button>

      <button type="button" onClick={onShare} aria-label="Share Short" className="flex flex-col items-center gap-0.5 sm:gap-1">
        <div className={btnBg}>
          <Share2 className="w-5 h-5" />
        </div>
        <span className={labelCls}>Share</span>
      </button>

      <button type="button" onClick={onSaveToPlaylist} aria-label="Save Short" className="flex flex-col items-center gap-0.5 sm:gap-1">
        <div className={btnBg}>
          <ListPlus className="w-5 h-5" />
        </div>
        <span className={labelCls}>Save</span>
      </button>

      <div className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={onToggleMore}
          aria-label="More options"
          className="flex flex-col items-center gap-0.5 sm:gap-1"
        >
          <div className={btnBg}>
            <MoreVertical className="w-5 h-5" />
          </div>
          <span className={labelCls}>More</span>
        </button>

        {moreOpen && (
          <div className="absolute right-14 bottom-0 w-48 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl py-1.5 text-sm text-[#0f0f0f] dark:text-[#f1f1f1] z-30">
            <button
              type="button"
              onClick={() => {
                onToggleMore();
                onTogglePause();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
            >
              {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              <span>{isPaused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleMore();
                onToggleMute();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span>{muted ? 'Unmute audio' : 'Mute audio'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Channel Square / Open on YouTube link (matching YouTube Shorts bottom rail) */}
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
        title="Watch on YouTube"
        className="flex flex-col items-center gap-0.5 sm:gap-1 mt-0.5"
      >
        <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg overflow-hidden bg-[#272727] border border-white/25 relative">
          {channelAvatar ? (
            <img src={resolveMediaUrl(channelAvatar)} alt={channelName} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-white text-xs font-bold">
              {channelName.charAt(0).toUpperCase()}
            </div>
          )}
          <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-[#ff0000] rounded-tl flex items-center justify-center">
            <ExternalLink className="w-2.5 h-2.5 text-white" />
          </span>
        </div>
      </a>
    </>
  );
}
