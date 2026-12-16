import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, Clock, Download, ListPlus, Play, Share2, Tv } from 'lucide-react';
import type { VideoItem } from '../types';

interface VideoActionMenuProps {
  video: VideoItem;
  open: boolean;
  onClose: () => void;
  onWatchLater: (e: React.MouseEvent) => void;
  onSaveToPlaylist?: (e: React.MouseEvent) => void;
  onDownload?: (e: React.MouseEvent) => void;
  onShare: (e: React.MouseEvent) => void;
  showPlayInShorts?: boolean;
  align?: 'right' | 'left';
  vertical?: 'above' | 'below';
}

export const VideoActionMenu = memo(function VideoActionMenu({
  video,
  open,
  onClose,
  onWatchLater,
  onSaveToPlaylist,
  onDownload,
  onShare,
  showPlayInShorts = false,
  align = 'right',
  vertical = 'below',
}: VideoActionMenuProps) {
  if (!open) return null;

  const posClass = `${align === 'right' ? 'right-0' : 'left-0'} ${
    vertical === 'above' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
  }`;

  return (
    <div
      className={`absolute ${posClass} w-56 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/15 shadow-2xl py-2 z-50 text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1]`}
      onClick={(e) => e.stopPropagation()}
    >
      {showPlayInShorts && (
        <Link
          to={`/shorts/${encodeURIComponent(video.id)}`}
          onClick={onClose}
          className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Play className="w-4 h-4 shrink-0" />
          <span>Play in Shorts</span>
        </Link>
      )}
      <button
        type="button"
        onClick={onWatchLater}
        className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        {video.inWatchLater ? <Bookmark className="w-4 h-4 shrink-0" /> : <Clock className="w-4 h-4 shrink-0" />}
        <span>{video.inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}</span>
      </button>
      {onSaveToPlaylist && (
        <button
          type="button"
          onClick={onSaveToPlaylist}
          className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <ListPlus className="w-4 h-4 shrink-0" />
          <span>Save to playlist</span>
        </button>
      )}
      {onDownload && (
        <button
          type="button"
          onClick={onDownload}
          className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>Download</span>
        </button>
      )}
      <Link
        to={`/channel/${encodeURIComponent(video.channelId)}`}
        onClick={onClose}
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Tv className="w-4 h-4 shrink-0" />
        <span>Go to channel</span>
      </Link>
      <button
        type="button"
        onClick={onShare}
        className="w-full text-left flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Share2 className="w-4 h-4 shrink-0" />
        <span>Share</span>
      </button>
    </div>
  );
});
