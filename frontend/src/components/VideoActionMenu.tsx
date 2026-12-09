import { memo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Flame, ListPlus, Share2, Tv } from 'lucide-react';
import type { VideoItem } from '../types';

interface VideoActionMenuProps {
  video: VideoItem;
  open: boolean;
  onClose: () => void;
  onWatchLater: (e: React.MouseEvent) => void;
  onSaveToPlaylist?: (e: React.MouseEvent) => void;
  onShare: (e: React.MouseEvent) => void;
  showPlayInShorts?: boolean;
  align?: 'right' | 'left';
}

export const VideoActionMenu = memo(function VideoActionMenu({
  video,
  open,
  onClose,
  onWatchLater,
  onSaveToPlaylist,
  onShare,
  showPlayInShorts = false,
  align = 'right',
}: VideoActionMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      onClick={(e) => e.stopPropagation()}
      className={`absolute ${
        align === 'right' ? 'right-1' : 'left-1'
      } bottom-11 z-40 w-52 rounded-2xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-2xl py-1.5 text-[13px] text-[#0f0f0f] dark:text-[#f1f1f1]`}
    >
      {showPlayInShorts && (
        <Link
          to={`/shorts?v=${encodeURIComponent(video.id)}`}
          onClick={onClose}
          className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Flame className="w-4 h-4 text-[#ff0000]" />
          <span>Play in Shorts</span>
        </Link>
      )}
      <button
        type="button"
        onClick={onWatchLater}
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10 text-left"
      >
        <Clock className="w-4 h-4" />
        <span>{video.inWatchLater ? 'Remove Watch later' : 'Save to Watch later'}</span>
      </button>
      {onSaveToPlaylist && (
        <button
          type="button"
          onClick={onSaveToPlaylist}
          className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10 text-left"
        >
          <ListPlus className="w-4 h-4" />
          <span>Save to playlist</span>
        </button>
      )}
      <Link
        to={`/channel/${encodeURIComponent(video.channelId)}`}
        onClick={onClose}
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Tv className="w-4 h-4" />
        <span>Go to channel</span>
      </Link>
      <button
        type="button"
        onClick={onShare}
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/10 text-left"
      >
        <Share2 className="w-4 h-4" />
        <span>Share</span>
      </button>
    </div>
  );
});
