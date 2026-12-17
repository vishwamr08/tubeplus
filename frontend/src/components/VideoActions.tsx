import { memo, useState } from 'react';
import {
  Bookmark,
  Clock,
  Download,
  ListPlus,
  Maximize2,
  MoreHorizontal,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { formatViews } from '../utils/format';
import { YouTubeShareIcon } from './YouTubeIcons';

interface VideoActionsProps {
  video: VideoItem;
  theaterMode?: boolean;
  onLike: () => void;
  onDislike: () => void;
  onShare: () => void;
  onSaveToPlaylist: () => void;
  onToggleWatchLater: () => void;
  onToggleTheater?: () => void;
  onOpenDownload: () => void;
}

export const VideoActions = memo(function VideoActions({
  video,
  theaterMode = false,
  onLike,
  onDislike,
  onShare,
  onSaveToPlaylist,
  onToggleWatchLater,
  onToggleTheater,
  onOpenDownload,
}: VideoActionsProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const pillClass =
    'h-9 inline-flex items-center gap-1.5 px-3.5 rounded-full bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/[0.1] dark:hover:bg-white/[0.2] text-[14px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] whitespace-nowrap shrink-0 transition-colors';

  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar sm:overflow-visible sm:flex-wrap relative -mx-3 px-3 sm:mx-0 sm:px-0 py-0.5">
      {/* Split Like / Dislike Pill */}
      <div className="inline-flex items-center h-9 rounded-full bg-black/[0.05] dark:bg-white/[0.1] overflow-hidden shrink-0">
        <button
          type="button"
          onClick={onLike}
          className={`h-full flex items-center gap-1.5 pl-3.5 pr-3 text-[14px] font-medium hover:bg-black/[0.08] dark:hover:bg-white/[0.15] transition-colors ${
            video.likedByMe ? 'text-[#065fd4] dark:text-[#3ea6ff]' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
          aria-pressed={Boolean(video.likedByMe)}
          aria-label="Like"
        >
          <ThumbsUp className={`w-[18px] h-[18px] ${video.likedByMe ? 'fill-current' : ''}`} />
          <span>{video.likesCount > 0 ? formatViews(video.likesCount).replace(' views', '') : 'Like'}</span>
        </button>
        <span className="w-px h-5 bg-black/15 dark:bg-white/20" aria-hidden="true" />
        <button
          type="button"
          onClick={onDislike}
          className={`h-full flex items-center justify-center px-3 hover:bg-black/[0.08] dark:hover:bg-white/[0.15] transition-colors ${
            video.dislikedByMe ? 'text-[#065fd4] dark:text-[#3ea6ff]' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
          aria-pressed={Boolean(video.dislikedByMe)}
          aria-label="Dislike"
          title="I dislike this"
        >
          <ThumbsDown className={`w-[18px] h-[18px] ${video.dislikedByMe ? 'fill-current' : ''}`} />
        </button>
      </div>

      {/* Share */}
      <button type="button" onClick={onShare} className={pillClass}>
        <YouTubeShareIcon className="w-[18px] h-[18px]" />
        <span>Share</span>
      </button>

      {/* Download */}
      <button
        type="button"
        onClick={onOpenDownload}
        className={pillClass}
        title="Download"
        aria-label="Download"
      >
        <Download className="w-[18px] h-[18px]" />
        <span>Download</span>
      </button>

      {/* Save to playlist */}
      <button type="button" onClick={onSaveToPlaylist} className={pillClass}>
        <ListPlus className="w-[18px] h-[18px]" />
        <span>Save</span>
      </button>

      {/* Watch later quick toggle on mobile scroll bar */}
      <button type="button" onClick={onToggleWatchLater} className={`${pillClass} sm:hidden`}>
        {video.inWatchLater ? <Bookmark className="w-[18px] h-[18px]" /> : <Clock className="w-[18px] h-[18px]" />}
        <span>{video.inWatchLater ? 'Saved' : 'Watch later'}</span>
      </button>

      {/* Overflow menu (desktop) */}
      <div className="relative hidden sm:block">
        <button
          type="button"
          onClick={() => setMoreOpen((p) => !p)}
          className="w-9 h-9 rounded-full bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/[0.1] dark:hover:bg-white/[0.2] flex items-center justify-center shrink-0"
          aria-label="More actions"
        >
          <MoreHorizontal className="w-[18px] h-[18px]" />
        </button>
        {moreOpen && (
          <div className="absolute right-0 top-11 w-56 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/15 shadow-2xl py-2 z-50 text-[14px]">
            {onToggleTheater && (
              <button
                type="button"
                onClick={() => {
                  onToggleTheater();
                  setMoreOpen(false);
                }}
                className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Maximize2 className="w-4 h-4 shrink-0" />
                <span>{theaterMode ? 'Default view' : 'Theater mode'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onToggleWatchLater();
                setMoreOpen(false);
              }}
              className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
            >
              {video.inWatchLater ? <Bookmark className="w-4 h-4 shrink-0" /> : <Clock className="w-4 h-4 shrink-0" />}
              <span>{video.inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
