import { memo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Download, Flame, ListPlus, Share2, Tv } from 'lucide-react';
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
  vertical = 'above',
}: VideoActionMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      role="menu"
      onClick={(e) => e.stopPropagation()}
      className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} ${
        vertical === 'below' ? 'top-10' : 'bottom-10'
      } z-40 w-56 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-[0_4px_24px_rgba(0,0,0,0.3)] py-2 text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1]`}
    >
      {showPlayInShorts && (
        <Link
          to={`/shorts?v=${encodeURIComponent(video.id)}`}
          onClick={onClose}
          className="w-full flex items-center gap-3.5 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
        >
          <Flame className="w-4 h-4 text-[#ff0000]" />
          <span>Play in Shorts</span>
        </Link>
      )}
      <button
        type="button"
        onClick={onWatchLater}
        className="w-full flex items-center gap-3.5 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 text-left"
      >
        <Clock className="w-4 h-4" />
        <span>{video.inWatchLater ? 'Remove Watch later' : 'Save to Watch later'}</span>
      </button>
      {onSaveToPlaylist && (
        <button
          type="button"
          onClick={onSaveToPlaylist}
          className="w-full flex items-center gap-3.5 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 text-left"
        >
          <ListPlus className="w-4 h-4" />
          <span>Save to playlist</span>
        </button>
      )}
      {onDownload && (
        <button
          type="button"
          onClick={onDownload}
          className="w-full flex items-center gap-3.5 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 text-left"
        >
          <Download className="w-4 h-4" />
          <span>Download</span>
        </button>
      )}
      <Link
        to={`/channel/${encodeURIComponent(video.channelId)}`}
        onClick={onClose}
        className="w-full flex items-center gap-3.5 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
      >
        <Tv className="w-4 h-4" />
        <span>Go to channel</span>
      </Link>
      <button
        type="button"
        onClick={onShare}
        className="w-full flex items-center gap-3.5 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 text-left"
      >
        <Share2 className="w-4 h-4" />
        <span>Share</span>
      </button>
    </div>
  );
});
