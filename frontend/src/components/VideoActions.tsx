import { memo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  ListPlus,
  MoreHorizontal,
  RectangleHorizontal,
  Share2,
  ThumbsDown,
  ThumbsUp,
  Users,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { formatCompactCount } from '../utils/format';
import { isNativeApp, openExternalUrl } from '../native/capacitor';

interface VideoActionsProps {
  video: VideoItem;
  showWatchTogether: boolean;
  theaterMode?: boolean;
  downloadStatus?: 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  downloadProgress?: number;
  hasDownloadRecord?: boolean;
  onLike: () => void;
  onDislike: () => void;
  onShare: () => void;
  onSaveToPlaylist: () => void;
  onToggleWatchLater: () => void;
  onToggleWatchTogether: () => void;
  onToggleTheater?: () => void;
  onOpenDownload: () => void;
}

export const VideoActions = memo(function VideoActions({
  video,
  showWatchTogether,
  theaterMode = false,
  downloadStatus,
  downloadProgress = 0,
  hasDownloadRecord = false,
  onLike,
  onDislike,
  onShare,
  onSaveToPlaylist,
  onToggleWatchLater,
  onToggleWatchTogether,
  onToggleTheater,
  onOpenDownload,
}: VideoActionsProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const canShowDownload =
    (video.downloadable && Boolean(video.streamUrl || video.mp4Url)) || hasDownloadRecord;
  const watchOnYtUrl =
    video.sourceType === 'youtube'
      ? video.sourceUrl ||
        (video.sourceId ? `https://www.youtube.com/watch?v=${encodeURIComponent(video.sourceId)}` : '')
      : '';

  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 relative">
      <div className="flex items-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] overflow-hidden shrink-0">
        <button
          type="button"
          onClick={onLike}
          title="Like"
          className={`flex items-center gap-1.5 px-3.5 h-9 text-[13px] font-medium transition-colors ${
            video.likedByMe
              ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
              : 'hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
          }`}
        >
          <ThumbsUp className="w-4 h-4" />
          <span>{video.likesCount > 0 ? formatCompactCount(video.likesCount) : 'Like'}</span>
        </button>
        <div className="w-px h-5 bg-[#ccc] dark:bg-[#3f3f3f]" />
        <button
          type="button"
          onClick={onDislike}
          title="Dislike"
          aria-label="Dislike"
          className={`flex items-center gap-1.5 px-3 h-9 text-[13px] font-medium transition-colors ${
            video.dislikedByMe
              ? 'bg-red-600/15 text-red-500'
              : 'hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
          }`}
        >
          <ThumbsDown className="w-4 h-4" />
          {(video.dislikesCount || 0) > 0 && (
            <span>{formatCompactCount(video.dislikesCount || 0)}</span>
          )}
        </button>
      </div>

      <button
        type="button"
        onClick={onShare}
        className="flex items-center gap-1.5 px-3.5 h-9 rounded-full text-[13px] font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] shrink-0"
      >
        <Share2 className="w-4 h-4" />
        <span>Share</span>
      </button>

      {canShowDownload && (
        <button
          type="button"
          onClick={onOpenDownload}
          className={`flex items-center gap-1.5 px-3.5 h-9 rounded-full text-[13px] font-medium shrink-0 transition-colors ${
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

      <button
        type="button"
        onClick={onSaveToPlaylist}
        className="flex items-center gap-1.5 px-3.5 h-9 rounded-full text-[13px] font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] shrink-0"
      >
        <ListPlus className="w-4 h-4" />
        <span>Save</span>
      </button>

      <div className="relative shrink-0">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          aria-label="More video actions"
          onClick={() => setMoreOpen((p) => !p)}
          className="w-9 h-9 flex items-center justify-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
        {moreOpen && (
          <div className="fixed sm:absolute right-3 sm:right-0 bottom-16 sm:bottom-auto sm:top-11 w-56 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl py-1.5 z-40 text-sm">
            {onToggleTheater && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onToggleTheater();
                }}
                className="hidden lg:flex w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] items-center gap-2.5"
              >
                <RectangleHorizontal className="w-4 h-4" />
                <span>{theaterMode ? 'Default view' : 'Theater mode'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                onToggleWatchLater();
              }}
              className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-2.5"
            >
              <Clock className="w-4 h-4" />
              <span>{video.inWatchLater ? 'Remove from Watch later' : 'Save to Watch later'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                onToggleWatchTogether();
              }}
              className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-2.5"
            >
              <Users className="w-4 h-4" />
              <span>{showWatchTogether ? 'Hide Watch Together' : 'Watch Together room'}</span>
            </button>
            {watchOnYtUrl && (
              <a
                href={watchOnYtUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  setMoreOpen(false);
                  if (isNativeApp()) {
                    e.preventDefault();
                    void openExternalUrl(watchOnYtUrl);
                  }
                }}
                className="w-full px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-2.5 text-[#0f0f0f] dark:text-[#f1f1f1]"
              >
                <ExternalLink className="w-4 h-4 text-[#ff0000]" />
                <span>Open on YouTube</span>
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
