import { memo } from 'react';
import { Link } from 'react-router-dom';
import type { VideoItem } from '../types';
import { formatShortRelativeTime, formatSubscribers, formatCompactCount } from '../utils/format';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoActions } from './VideoActions';

interface WatchPageHeaderProps {
  video: VideoItem;
  descExpanded: boolean;
  onToggleDesc: () => void;
  showWatchTogether: boolean;
  downloadStatus?: 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  downloadProgress?: number;
  hasDownloadRecord?: boolean;
  onSubscribe: () => void;
  onLike: () => void;
  onDislike: () => void;
  onShare: () => void;
  onSaveToPlaylist: () => void;
  onToggleWatchLater: () => void;
  onToggleWatchTogether: () => void;
  onOpenDownload: () => void;
}

export const WatchPageHeader = memo(function WatchPageHeader({
  video,
  descExpanded,
  onToggleDesc,
  showWatchTogether,
  downloadStatus,
  downloadProgress,
  hasDownloadRecord,
  onSubscribe,
  onLike,
  onDislike,
  onShare,
  onSaveToPlaylist,
  onToggleWatchLater,
  onToggleWatchTogether,
  onOpenDownload,
}: WatchPageHeaderProps) {
  return (
    <div className="space-y-3 mt-3">
      <div>
        <h1 className="text-[18px] sm:text-xl font-bold leading-snug text-[#0f0f0f] dark:text-[#f1f1f1]">
          {video.title}
        </h1>
        <button
          type="button"
          aria-expanded={descExpanded}
          onClick={onToggleDesc}
          className="mt-1 lg:hidden text-left text-xs text-[#606060] dark:text-[#aaaaaa] flex flex-wrap items-center gap-1.5 hover:text-[#0f0f0f] dark:hover:text-white"
        >
          <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
            {formatCompactCount(video.viewsCount)} views
          </span>
          {video.publishedAt && <span>{formatShortRelativeTime(video.publishedAt)}</span>}
          <span className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] ml-0.5">
            {descExpanded ? 'less' : '...more'}
          </span>
        </button>
      </div>

      {/* Channel + Subscribe Pill + Single-Row Action Pills */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link to={`/channel/${encodeURIComponent(video.channelId)}`} className="shrink-0">
              <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="sm" />
            </Link>
            <div className="min-w-0 mr-1">
              <Link
                to={`/channel/${encodeURIComponent(video.channelId)}`}
                className="font-semibold text-sm sm:text-base block truncate"
              >
                {video.channelName}
              </Link>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">
                {video.hiddenSubscriberCount || (video.subscribersCount !== undefined && video.subscribersCount > 0)
                  ? formatSubscribers(video.subscribersCount || 0, video.hiddenSubscriberCount)
                  : video.sourceType === 'own'
                  ? 'TubePlus Creator'
                  : 'Creator'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onSubscribe}
            className={`px-4 h-9 rounded-full text-[13px] font-semibold transition-colors shrink-0 ${
              video.subscribedToChannel
                ? 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
                : 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] hover:opacity-90'
            }`}
          >
            {video.subscribedToChannel ? 'Subscribed' : 'Subscribe'}
          </button>
        </div>

        <VideoActions
          video={video}
          showWatchTogether={showWatchTogether}
          downloadStatus={downloadStatus}
          downloadProgress={downloadProgress}
          hasDownloadRecord={hasDownloadRecord}
          onLike={onLike}
          onDislike={onDislike}
          onShare={onShare}
          onSaveToPlaylist={onSaveToPlaylist}
          onToggleWatchLater={onToggleWatchLater}
          onToggleWatchTogether={onToggleWatchTogether}
          onOpenDownload={onOpenDownload}
        />
      </div>
    </div>
  );
});
