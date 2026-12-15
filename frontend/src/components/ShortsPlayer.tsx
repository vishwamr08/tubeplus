import { memo, useMemo, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import {
  Bookmark,
  Download,
  Heart,
  ListPlus,
  MessageSquareText,
  MoreHorizontal,
  MoreVertical,
  Pause,
  Play,
  Repeat2,
  Search,
  Share2,
  ThumbsDown,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { VideoPlayer, type PlayerHandle } from './VideoPlayer';
import { formatCompactCount, resolveMediaUrl } from '../utils/format';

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
  onTogglePause: () => void;
  onToggleMute: () => void;
  onLike: () => void;
  onDislike: () => void;
  onOpenComments: () => void;
  onSaveToPlaylist: () => void;
  onDownload?: () => void;
  onShare: () => void;
  onSubscribe: () => void;
  onNext: () => void;
  onPrevious: () => void;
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
  hasNext,
  hasPrevious,
  onPlayStateChange,
  onTogglePause,
  onToggleMute,
  onLike,
  onDislike,
  onOpenComments,
  onSaveToPlaylist,
  onDownload,
  onShare,
  onSubscribe,
  onNext,
  onPrevious,
}: ShortsPlayerProps) {
  const [descOpen, setDescOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const channelUrl = video.channelId ? `/channel/${encodeURIComponent(video.channelId)}` : '/shorts';
  const soundLabel = video.attribution || `${video.channelName} • Original audio`;
  const searchChips = useMemo(() => {
    const cleanTitle = video.title
      .replace(/#\S+/g, '')
      .replace(/[^\w\s'-]/g, ' ')
      .trim();
    const words = cleanTitle.split(/\s+/).filter((w) => w.length > 2);
    const chips: string[] = [];
    if (words.length >= 2) {
      chips.push(words.slice(0, 3).join(' '));
    }
    if (video.category && video.category.toLowerCase() !== 'shorts') {
      chips.push(`${video.category} ${words[0] || ''}`.trim());
    }
    return Array.from(new Set(chips)).slice(0, 2);
  }, [video.title, video.category]);

  return (
    <div
      aria-hidden={!isActive}
      className="relative w-full h-full flex items-end gap-3 md:gap-4 justify-center mx-auto"
    >
      {/* Vertical 9:16 Player Frame (full-bleed edge-to-edge on mobile black canvas, 9:16 rounded frame on desktop) */}
      <div className="relative isolate w-full h-full md:w-[calc(min(86dvh,840px)*9/16)] rounded-none md:rounded-xl overflow-hidden bg-black md:shadow-2xl md:border md:border-white/10">
        <div className="relative z-0 w-full h-full bg-black">
          <VideoPlayer
            ref={isActive ? playerRef : undefined}
            key={video.id}
            video={video}
            variant="shorts"
            autoPlay={isActive && !isPaused}
            hasNext={hasNext}
            hasPrevious={hasPrevious}
            onPlayStateChange={isActive ? onPlayStateChange : undefined}
            onNext={onNext}
            onPrevious={onPrevious}
          />
        </div>

        {isActive && (
          <div className={hideMobileOverlay ? 'hidden md:contents' : 'contents'}>
            {/* Center tap-to-pause overlay (ensures tap & swipe responsiveness above iframes) */}
            <button
              type="button"
              onClick={onTogglePause}
              aria-label={isPaused ? 'Resume Short' : 'Pause Short'}
              className="absolute inset-x-0 top-14 bottom-36 right-16 md:right-0 z-10 [transform:translateZ(0)] bg-transparent flex items-center justify-center focus:outline-none"
            >
              {isPaused && (
                <span className="w-16 h-16 rounded-full bg-black/60 text-white flex items-center justify-center backdrop-blur-sm">
                  <Play className="w-8 h-8 ml-1" fill="currentColor" />
                </span>
              )}
            </button>

            {/* Top-Right Search & Overflow Menu (matches Screenshot 2) */}
            <div className="absolute top-3 right-3 z-30 [transform:translateZ(0)] flex items-center gap-2">
              <Link
                to="/search"
                aria-label="Search Shorts"
                className="w-10 h-10 md:w-9 md:h-9 rounded-full bg-black/35 hover:bg-black/60 text-white backdrop-blur-sm flex items-center justify-center transition-colors"
              >
                <Search className="w-5 h-5" strokeWidth={2} />
              </Link>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMoreOpen((p) => !p)}
                  aria-label="Short menu"
                  className="w-10 h-10 md:w-9 md:h-9 rounded-full bg-black/35 hover:bg-black/60 text-white backdrop-blur-sm flex items-center justify-center transition-colors"
                >
                  <MoreHorizontal className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Bottom Creator, Title & Search Chips Overlay (matches Screenshot 2) */}
            <div
              onDoubleClick={() => {
                if (!isLiked) onLike();
              }}
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 [transform:translateZ(0)] bg-gradient-to-t from-black via-black/70 to-transparent px-3.5 pr-16 md:pr-6 pb-3.5 pt-16 text-white space-y-2"
            >
              <div className="pointer-events-auto flex items-center gap-2 flex-wrap">
                <Link
                  to={channelUrl}
                  className="flex items-center gap-2 min-w-0"
                >
                  {video.channelAvatar ? (
                    <img
                      src={resolveMediaUrl(video.channelAvatar)}
                      alt={video.channelName}
                      className="w-8 h-8 rounded-full object-cover shrink-0 border border-white/25"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-[#ff0000] text-white text-xs font-bold flex items-center justify-center shrink-0">
                      {video.channelName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <span className="text-[14px] font-semibold truncate max-w-[165px] drop-shadow">
                    @{video.channelHandle?.replace(/^@/, '') || video.channelName}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={onSubscribe}
                  className={`px-3.5 h-8 rounded-full text-xs font-semibold transition-colors ${
                    isSubscribed
                      ? 'bg-white/20 text-white hover:bg-white/30'
                      : 'bg-white text-black hover:bg-white/90'
                  }`}
                >
                  {isSubscribed ? 'Subscribed' : 'Subscribe'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setDescOpen((d) => !d)}
                className="pointer-events-auto text-left text-[14px] font-normal line-clamp-2 leading-snug drop-shadow block w-full"
              >
                {video.title}
              </button>

              {video.description && descOpen && (
                <div className="pointer-events-auto">
                  <p
                    onClick={() => setDescOpen(false)}
                    className="text-xs text-white/85 max-h-24 overflow-y-auto whitespace-pre-line cursor-pointer"
                  >
                    {video.description}
                  </p>
                </div>
              )}

              {searchChips.length > 0 && (
                <div className="pointer-events-auto flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5">
                  {searchChips.map((chip) => (
                    <Link
                      key={chip}
                      to={`/search?q=${encodeURIComponent(chip)}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm text-[11px] font-medium text-white whitespace-nowrap shrink-0"
                    >
                      <Search className="w-3 h-3 shrink-0" />
                      <span className="truncate max-w-[150px]">Search &quot;{chip}&quot;</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Responsive Right Action Rail (Screenshot 2: Like, Comments, Save, Share, Remix, Channel Sound Square) */}
      {isActive && (
        <div
          className={`absolute right-2.5 bottom-3 md:static md:pb-2 flex-col items-center gap-2.5 md:gap-3 z-30 [transform:translateZ(0)] ${
            hideMobileOverlay ? 'hidden md:flex' : 'flex'
          }`}
        >
          <ActionRailButtons
            isPaused={isPaused}
            muted={muted}
            isLiked={isLiked}
            isDisliked={isDisliked}
            likesCount={video.likesCount}
            commentsCount={video.commentsCount ?? 0}
            channelUrl={channelUrl}
            channelName={video.channelName}
            channelAvatar={video.channelAvatar}
            soundLabel={soundLabel}
            moreOpen={moreOpen}
            onToggleMore={() => setMoreOpen((p) => !p)}
            onTogglePause={onTogglePause}
            onToggleMute={onToggleMute}
            onLike={onLike}
            onDislike={onDislike}
            onOpenComments={onOpenComments}
            onSaveToPlaylist={onSaveToPlaylist}
            onDownload={onDownload}
            onShare={onShare}
          />
        </div>
      )}
    </div>
  );
});

interface ActionRailButtonsProps {
  isPaused: boolean;
  muted: boolean;
  isLiked: boolean;
  isDisliked: boolean;
  likesCount: number;
  commentsCount: number;
  channelUrl: string;
  soundLabel: string;
  moreOpen: boolean;
  onToggleMore: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onLike: () => void;
  onDislike: () => void;
  onOpenComments: () => void;
  onSaveToPlaylist: () => void;
  onDownload?: () => void;
  onShare: () => void;
}

function ActionRailButtons({
  isPaused,
  muted,
  isLiked,
  isDisliked,
  likesCount,
  commentsCount,
  channelUrl,
  soundLabel,
  moreOpen,
  onToggleMore,
  onTogglePause,
  onToggleMute,
  onLike,
  onDislike,
  onOpenComments,
  onSaveToPlaylist,
  onDownload,
  onShare,
  channelName,
  channelAvatar,
}: ActionRailButtonsProps & { channelName: string; channelAvatar?: string }) {
  const btnBg =
    'w-10 h-10 md:w-12 md:h-12 rounded-full bg-transparent text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] md:drop-shadow-none md:bg-[#f2f2f2] md:dark:bg-[#272727] md:hover:bg-[#e5e5e5] md:dark:hover:bg-[#3f3f3f] md:text-[#0f0f0f] md:dark:text-[#f1f1f1] flex items-center justify-center transition-colors';

  const labelCls =
    'text-[11px] font-medium text-white drop-shadow md:drop-shadow-none md:text-[#606060] md:dark:text-[#aaaaaa]';

  return (
    <>
      <button type="button" onClick={onLike} aria-label="Like Short" className="flex flex-col items-center gap-0.5 md:gap-1">
        <div
          className={
            isLiked
              ? 'w-10 h-10 md:w-12 md:h-12 rounded-full bg-[#ff0000]/90 md:bg-[#ff0000] text-white flex items-center justify-center'
              : btnBg
          }
        >
          <Heart className="w-[22px] h-[22px]" fill={isLiked ? 'currentColor' : 'none'} />
        </div>
        <span className={labelCls}>{likesCount > 0 ? formatCompactCount(likesCount) : 'Like'}</span>
      </button>

      <button type="button" onClick={onDislike} aria-label="Dislike Short" className="hidden md:flex flex-col items-center gap-1">
        <div
          className={
            isDisliked
              ? 'w-12 h-12 rounded-full bg-[#0f0f0f] dark:bg-white text-white dark:text-black flex items-center justify-center'
              : btnBg
          }
        >
          <ThumbsDown className="w-5 h-5" />
        </div>
        <span className={labelCls}>Dislike</span>
      </button>

      <button type="button" onClick={onOpenComments} aria-label="Comments" className="flex flex-col items-center gap-0.5 md:gap-1">
        <div className={btnBg}>
          <MessageSquareText className="w-[22px] h-[22px]" />
        </div>
        <span className={labelCls}>{commentsCount > 0 ? formatCompactCount(commentsCount) : 'Comments'}</span>
      </button>

      <button type="button" onClick={onSaveToPlaylist} aria-label="Save Short" className="flex flex-col items-center gap-0.5 md:gap-1">
        <div className={btnBg}>
          <Bookmark className="w-[22px] h-[22px]" />
        </div>
        <span className={labelCls}>Save</span>
      </button>

      <button type="button" onClick={onShare} aria-label="Share Short" className="flex flex-col items-center gap-0.5 md:gap-1">
        <div className={btnBg}>
          <Share2 className="w-[22px] h-[22px]" />
        </div>
        <span className={labelCls}>Share</span>
      </button>

      <Link
        to={`/search?q=${encodeURIComponent(soundLabel)}`}
        aria-label="Remix Short"
        className="hidden md:flex flex-col items-center gap-1"
      >
        <div className={btnBg}>
          <Repeat2 className="w-[22px] h-[22px]" />
        </div>
        <span className={labelCls}>Remix</span>
      </Link>

      <div className="hidden md:block relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={onToggleMore}
          aria-label="More options"
          className="flex flex-col items-center gap-0.5 md:gap-1"
        >
          <div className={btnBg}>
            <MoreVertical className="w-5 h-5" />
          </div>
          <span className="text-[11px] font-medium text-[#606060] dark:text-[#aaaaaa]">More</span>
        </button>
      </div>

      {moreOpen && (
        <div className="fixed md:absolute right-14 top-14 md:top-auto md:bottom-12 w-48 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl py-1.5 text-sm text-[#0f0f0f] dark:text-[#f1f1f1] z-40">
          <button
            type="button"
            onClick={() => {
              onToggleMore();
              onDislike();
            }}
            className="md:hidden w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
          >
            <ThumbsDown className="w-4 h-4" />
            <span>{isDisliked ? 'Remove dislike' : 'Dislike'}</span>
          </button>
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
          <button
            type="button"
            onClick={() => {
              onToggleMore();
              onSaveToPlaylist();
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
          >
            <ListPlus className="w-4 h-4" />
            <span>Save to playlist</span>
          </button>
          {onDownload && (
            <button
              type="button"
              onClick={() => {
                onToggleMore();
                onDownload();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
            >
              <Download className="w-4 h-4" />
              <span>Download</span>
            </button>
          )}
        </div>
      )}

      {/* Bottom Channel Sound Square (Screenshot 2) */}
      <Link
        to={channelUrl}
        aria-label={`Open ${channelName} channel`}
        title={channelName}
        className="flex flex-col items-center gap-0.5 sm:gap-1 mt-0.5"
      >
        <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg overflow-hidden bg-[#272727] border-2 border-white/75 relative">
          {channelAvatar ? (
            <img src={resolveMediaUrl(channelAvatar)} alt={channelName} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-white text-xs font-bold">
              {channelName.charAt(0).toUpperCase()}
            </div>
          )}
        </div>
      </Link>
    </>
  );
}
