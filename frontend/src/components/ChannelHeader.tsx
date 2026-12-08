import { Share2 } from 'lucide-react';
import type { ChannelDetail } from '../types';
import { formatSubscribers, formatViews, getSourceLabel, resolveMediaUrl } from '../utils/format';

interface ChannelHeaderProps {
  channel: ChannelDetail;
  onShare: () => void;
  onToggleSubscribe: () => void;
}

export function ChannelHeader({ channel, onShare, onToggleSubscribe }: ChannelHeaderProps) {
  return (
    <>
      <div className="w-full h-32 sm:h-48 rounded-xl sm:rounded-2xl overflow-hidden bg-[#272727] mt-2">
        {channel.bannerUrl ? (
          <img
            src={resolveMediaUrl(channel.bannerUrl)}
            alt={channel.name}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-r from-[#1f1f1f] via-[#2a2a2a] to-[#1a1a1a]" />
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 sm:py-5">
        <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
          {channel.avatarUrl ? (
            <img
              src={resolveMediaUrl(channel.avatarUrl)}
              alt={channel.name}
              className="w-16 h-16 sm:w-28 sm:h-28 rounded-full object-cover bg-[#272727] shrink-0"
            />
          ) : (
            <div className="w-16 h-16 sm:w-28 sm:h-28 rounded-full bg-[#3ea6ff] text-white text-2xl sm:text-3xl font-bold flex items-center justify-center shrink-0">
              {channel.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-3xl font-bold truncate">{channel.name}</h1>
            <div className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
              {channel.handle || channel.sourceId} •{' '}
              {formatSubscribers(channel.subscribersCount, channel.hiddenSubscriberCount)} •{' '}
              {channel.videosCount.toLocaleString()} videos
              {channel.viewCount ? ` • ${formatViews(channel.viewCount)}` : ''}
              {channel.sourceType === 'own' ? ` • ${getSourceLabel(channel.sourceType)}` : ''}
            </div>
            <p className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] line-clamp-2 mt-1 max-w-2xl">
              {channel.description}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-center">
          <button
            type="button"
            onClick={onShare}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            title="Share channel"
            aria-label="Share channel"
          >
            <Share2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleSubscribe}
            className={`px-5 min-h-[44px] py-2.5 rounded-full text-sm font-medium transition-colors ${
              channel.subscribedByMe
                ? 'bg-[#f2f2f2] dark:bg-[#272727]'
                : 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
            }`}
          >
            {channel.subscribedByMe ? 'Subscribed' : 'Subscribe'}
          </button>
        </div>
      </div>
    </>
  );
}
