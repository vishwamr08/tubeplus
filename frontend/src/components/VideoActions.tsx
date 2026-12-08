import { memo } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  ListPlus,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Users,
} from 'lucide-react';
import type { VideoItem } from '../types';

interface VideoActionsProps {
  video: VideoItem;
  showWatchTogether: boolean;
  downloadStatus?: 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  downloadProgress?: number;
  hasDownloadRecord?: boolean;
  onLike: () => void;
  onDislike: () => void;
  onShare: () => void;
  onSaveToPlaylist: () => void;
  onToggleWatchLater: () => void;
  onToggleWatchTogether: () => void;
  onOpenDownload: () => void;
}

export const VideoActions = memo(function VideoActions({
  video,
  showWatchTogether,
  downloadStatus,
  downloadProgress = 0,
  hasDownloadRecord = false,
  onLike,
  onDislike,
  onShare,
  onSaveToPlaylist,
  onToggleWatchLater,
  onToggleWatchTogether,
  onOpenDownload,
}: VideoActionsProps) {
  const canShowDownload =
    (video.downloadable && Boolean(video.streamUrl || video.mp4Url)) || hasDownloadRecord;

  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar sm:flex-wrap pb-1 sm:pb-0">
      <div className="flex items-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] overflow-hidden shrink-0">
        <button
          type="button"
          onClick={onLike}
          title="Like"
          className={`flex items-center gap-1.5 px-3.5 min-h-[40px] py-2 text-sm font-medium transition-colors ${
            video.likedByMe
              ? 'bg-blue-600/15 text-blue-500'
              : 'hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
          }`}
        >
          <ThumbsUp className="w-4 h-4" />
          <span>{video.likesCount > 0 ? video.likesCount.toLocaleString() : 'Like'}</span>
        </button>
        <div className="w-px h-5 bg-[#ccc] dark:bg-[#3f3f3f]" />
        <button
          type="button"
          onClick={onDislike}
          title="Dislike"
          aria-label="Dislike"
          className={`flex items-center gap-1.5 px-3 min-h-[40px] py-2 text-sm font-medium transition-colors ${
            video.dislikedByMe
              ? 'bg-red-600/15 text-red-500'
              : 'hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
          }`}
        >
          <ThumbsDown className="w-4 h-4" />
          {(video.dislikesCount || 0) > 0 && <span>{video.dislikesCount?.toLocaleString()}</span>}
        </button>
      </div>

      <button
        type="button"
        onClick={onShare}
        className="flex items-center gap-2 px-4 min-h-[40px] py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] shrink-0"
      >
        <Share2 className="w-4 h-4" />
        <span>Share</span>
      </button>

      <button
        type="button"
        onClick={onSaveToPlaylist}
        className="flex items-center gap-2 px-4 min-h-[40px] py-2 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] shrink-0"
      >
        <ListPlus className="w-4 h-4" />
        <span>Save</span>
      </button>

      <button
        type="button"
        onClick={onToggleWatchLater}
        className={`flex items-center gap-2 px-3.5 min-h-[40px] py-2 rounded-full text-sm font-medium shrink-0 ${
          video.inWatchLater
            ? 'bg-blue-600/15 text-blue-500'
            : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
        }`}
      >
        <Clock className="w-4 h-4" />
        <span>{video.inWatchLater ? 'Saved' : 'Watch later'}</span>
      </button>

      <button
        type="button"
        onClick={onToggleWatchTogether}
        className={`flex items-center gap-2 px-3.5 min-h-[40px] py-2 rounded-full text-sm font-medium shrink-0 ${
          showWatchTogether
            ? 'bg-[#ff0000] text-white'
            : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
        }`}
      >
        <Users className="w-4 h-4" />
        <span>Watch Together</span>
      </button>

      {canShowDownload && (
        <button
          type="button"
          onClick={onOpenDownload}
          className={`flex items-center gap-2 px-3.5 min-h-[40px] py-2 rounded-full text-sm font-medium shrink-0 transition-colors ${
            downloadStatus === 'completed'
              ? 'bg-emerald-500/15 text-emerald-500'
              : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
          }`}
        >
          {downloadStatus === 'completed' ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : (
            <Download className="w-4 h-4" />
          )}
          <span>
            {downloadStatus === 'downloading'
              ? `${downloadProgress}%`
              : downloadStatus === 'completed'
              ? 'Downloaded'
              : 'Download'}
          </span>
        </button>
      )}
    </div>
  );
});
