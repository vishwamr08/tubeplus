import { memo } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import type { VideoItem } from '../types';
import { decodeHtmlEntities, formatCompactCount, formatRelativeTime, formatShortRelativeTime, formatSubscribers, formatViews } from '../utils/format';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoActions } from './VideoActions';
import { YouTubeVerifiedIcon } from './YouTubeIcons';

interface WatchPageHeaderProps {
  video: VideoItem;
  isSubscribed: boolean;
  subscribersCount: number;
  subscribePending: boolean;
  theaterMode?: boolean;
  onToggleSubscribe: () => void;
  onLike: () => void;
  onDislike: () => void;
  onShare: () => void;
  onSaveToPlaylist: () => void;
  onToggleWatchLater: () => void;
  onToggleTheater?: () => void;
  onOpenDownload: () => void;
  onExpandDescription?: () => void;
}

export const WatchPageHeader = memo(function WatchPageHeader({
  video,
  isSubscribed,
  subscribersCount,
  subscribePending,
  theaterMode = false,
  onToggleSubscribe,
  onLike,
  onDislike,
  onShare,
  onSaveToPlaylist,
  onToggleWatchLater,
  onToggleTheater,
  onOpenDownload,
  onExpandDescription,
}: WatchPageHeaderProps) {
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;

  return (
    <div className="space-y-3">
      {/* Title + mobile views line */}
      <div>
        <h1
          onClick={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 1024) {
              onExpandDescription?.();
            }
          }}
          className="text-[18px] sm:text-[20px] font-bold leading-[24px] sm:leading-[28px] text-[#0f0f0f] dark:text-[#f1f1f1] lg:cursor-default cursor-pointer"
        >
          {decodeHtmlEntities(video.title)}
        </h1>
        <div className="sm:hidden mt-1 text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1.5 flex-wrap">
          {video.likesCount > 0 && (
            <>
              <span>{formatCompactCount(video.likesCount)} {video.likesCount === 1 ? 'like' : 'likes'}</span>
              <span>•</span>
            </>
          )}
          <span>{formatViews(video.viewsCount)}</span>
          <span>•</span>
          <span>{formatShortRelativeTime(video.publishedAt) || formatRelativeTime(video.publishedAt)}</span>
          {onExpandDescription && (
            <button
              type="button"
              onClick={onExpandDescription}
              className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] ml-0.5"
            >
              ...more
            </button>
          )}
        </div>
      </div>

      {/* Desktop: channel + subscribe on left, action pills on right; Mobile: stacked slim-owner-renderer + scrollable pills */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-3">
          <Link to={channelUrl} className="flex items-center gap-3 min-w-0">
            <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-1 font-medium text-[15px] sm:text-[16px] leading-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
                <span className="truncate">{decodeHtmlEntities(video.channelName)}</span>
                {video.sourceType === 'youtube' && (
                  <YouTubeVerifiedIcon className="w-3.5 h-3.5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                )}
              </div>
              <div className="text-[12px] leading-[16px] text-[#606060] dark:text-[#aaaaaa]">
                {formatSubscribers(subscribersCount, video.hiddenSubscriberCount)}
              </div>
            </div>
          </Link>

          <button
            type="button"
            disabled={subscribePending}
            onClick={onToggleSubscribe}
            className={`h-9 px-4 rounded-full text-[14px] font-medium transition-colors flex items-center gap-1.5 shrink-0 disabled:opacity-60 ${
              isSubscribed
                ? 'bg-black/[0.06] dark:bg-white/[0.12] text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/10 dark:hover:bg-white/20'
                : 'bg-[#0f0f0f] text-white hover:bg-[#272727] dark:bg-[#f1f1f1] dark:text-[#0f0f0f] dark:hover:bg-[#d9d9d9]'
            }`}
          >
            {isSubscribed && <Bell className="w-4 h-4" />}
            <span>{isSubscribed ? 'Subscribed' : 'Subscribe'}</span>
          </button>
        </div>

        <VideoActions
          video={video}
          theaterMode={theaterMode}
          onLike={onLike}
          onDislike={onDislike}
          onShare={onShare}
          onSaveToPlaylist={onSaveToPlaylist}
          onToggleWatchLater={onToggleWatchLater}
          onToggleTheater={onToggleTheater}
          onOpenDownload={onOpenDownload}
        />
      </div>
    </div>
  );
});
