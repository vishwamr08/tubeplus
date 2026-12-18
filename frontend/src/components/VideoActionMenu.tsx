import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { Ban, Bookmark, Clock, Download, EyeOff, ListPlus, Play, Tv } from 'lucide-react';
import type { VideoItem } from '../types';
import { YouTubeShareIcon } from './YouTubeIcons';

interface VideoActionMenuProps {
  video: VideoItem;
  open: boolean;
  onClose: () => void;
  onWatchLater: (e: React.MouseEvent) => void;
  onSaveToPlaylist?: (e: React.MouseEvent) => void;
  onDownload?: (e: React.MouseEvent) => void;
  onNotInterested?: (e: React.MouseEvent) => void;
  onDontRecommendChannel?: (e: React.MouseEvent) => void;
  onShare: (e: React.MouseEvent) => void;
  showPlayInShorts?: boolean;
  align?: 'right' | 'left';
  vertical?: 'above' | 'below';
}

/* Single DOM menu that renders as an m.youtube.com Bottom Sheet on <sm and anchored popover on sm+ */
export const VideoActionMenu = memo(function VideoActionMenu({
  video,
  open,
  onClose,
  onWatchLater,
  onSaveToPlaylist,
  onDownload,
  onNotInterested,
  onDontRecommendChannel,
  onShare,
  showPlayInShorts = false,
  align = 'right',
  vertical = 'below',
}: VideoActionMenuProps) {
  if (!open) return null;

  const posClass = `${align === 'right' ? 'sm:right-0 sm:left-auto' : 'sm:left-0 sm:right-auto'} ${
    vertical === 'above' ? 'sm:bottom-full sm:top-auto sm:mb-1.5' : 'sm:top-full sm:bottom-auto sm:mt-1.5'
  }`;

  const itemClass =
    'w-full text-left flex items-center gap-4 sm:gap-3 px-4 min-h-[48px] sm:min-h-0 sm:py-2.5 hover:bg-black/5 dark:hover:bg-white/10 transition-colors';

  return (
    <>
      {/* Mobile Bottom Sheet backdrop */}
      <div
        className="sm:hidden fixed inset-0 z-[65] bg-black/55 yt-backdrop-enter"
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        role="menu"
        className={`fixed inset-x-0 bottom-0 z-[70] rounded-t-[16px] bg-white dark:bg-[#212121] pb-safe sm:pb-2 sm:absolute sm:inset-auto ${posClass} sm:w-60 sm:rounded-xl sm:bg-white dark:sm:bg-[#282828] border-t sm:border border-black/10 dark:border-white/15 shadow-2xl py-2 text-[15px] sm:text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1] yt-sheet-enter sm:animate-none`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sm:hidden w-9 h-1 rounded-full bg-black/20 dark:bg-white/25 mx-auto mt-0.5 mb-2"
          aria-hidden="true"
        />
        {showPlayInShorts && (
          <Link to={`/shorts/${encodeURIComponent(video.id)}`} onClick={onClose} className={itemClass}>
            <Play className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Play in Shorts</span>
          </Link>
        )}
        <button type="button" onClick={onWatchLater} className={itemClass}>
          {video.inWatchLater ? (
            <Bookmark className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
          ) : (
            <Clock className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
          )}
          <span>{video.inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}</span>
        </button>
        {onSaveToPlaylist && (
          <button type="button" onClick={onSaveToPlaylist} className={itemClass}>
            <ListPlus className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Save to playlist</span>
          </button>
        )}
        {onDownload && (
          <button type="button" onClick={onDownload} className={itemClass}>
            <Download className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Download</span>
          </button>
        )}
        <Link to={`/channel/${encodeURIComponent(video.channelId)}`} onClick={onClose} className={itemClass}>
          <Tv className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
          <span>Go to channel</span>
        </Link>
        <button type="button" onClick={onShare} className={itemClass}>
          <YouTubeShareIcon className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
          <span>Share</span>
        </button>
        {onNotInterested && (
          <button type="button" onClick={onNotInterested} className={itemClass}>
            <EyeOff className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Not interested</span>
          </button>
        )}
        {onDontRecommendChannel && (
          <button type="button" onClick={onDontRecommendChannel} className={itemClass}>
            <Ban className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Don&apos;t recommend channel</span>
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="sm:hidden w-full text-center py-3 mt-1 border-t border-black/10 dark:border-white/10 text-[15px] font-medium text-[#606060] dark:text-[#aaaaaa]"
        >
          Cancel
        </button>
      </div>
    </>
  );
});
