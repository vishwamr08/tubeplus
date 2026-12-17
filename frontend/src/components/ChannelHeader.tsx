import { useEffect, useState } from 'react';
import type { ChannelDetail } from '../types';
import { decodeHtmlEntities, formatSubscribers, formatViews, getSourceLabel, resolveMediaUrl } from '../utils/format';
import { YouTubeShareIcon } from './YouTubeIcons';

interface ChannelHeaderProps {
  channel: ChannelDetail;
  onShare: () => void;
  onToggleSubscribe: () => void;
}

function normalizeChannelBannerUrl(raw?: string): string {
  const resolved = resolveMediaUrl(raw);
  if (!resolved) return '';
  if (
    (resolved.includes('yt3.googleusercontent.com') || resolved.includes('lh3.googleusercontent.com')) &&
    !resolved.includes('=w')
  ) {
    return `${resolved}=w1280-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj`;
  }
  return resolved;
}

export function ChannelHeader({ channel, onShare, onToggleSubscribe }: ChannelHeaderProps) {
  const bannerSrc = normalizeChannelBannerUrl(channel.bannerUrl);
  const [bannerError, setBannerError] = useState(false);

  useEffect(() => {
    setBannerError(false);
  }, [bannerSrc]);

  return (
    <>
      {bannerSrc && !bannerError && (
        <div className="-mx-3 sm:mx-0 w-[calc(100%+1.5rem)] sm:w-full aspect-[6.2/1] sm:aspect-auto sm:h-40 md:h-48 rounded-none sm:rounded-2xl overflow-hidden bg-[#272727] mt-0 sm:mt-2">
          <img
            src={bannerSrc}
            alt={channel.name}
            loading="eager"
            decoding="sync"
            referrerPolicy="no-referrer"
            onError={() => setBannerError(true)}
            className="w-full h-full object-cover object-center"
          />
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 sm:py-5">
        <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
          {channel.avatarUrl ? (
            <img
              src={resolveMediaUrl(channel.avatarUrl)}
              alt={channel.name}
              referrerPolicy="no-referrer"
              className="w-16 h-16 sm:w-40 sm:h-40 rounded-full object-cover bg-[#272727] shrink-0"
            />
          ) : (
            <div className="w-16 h-16 sm:w-40 sm:h-40 rounded-full bg-[#3ea6ff] text-white text-2xl sm:text-5xl font-bold flex items-center justify-center shrink-0">
              {channel.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-[36px] sm:leading-[50px] font-bold truncate">{decodeHtmlEntities(channel.name)}</h1>
            <div className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
              {channel.handle || channel.sourceId} •{' '}
              {formatSubscribers(channel.subscribersCount, channel.hiddenSubscriberCount)} •{' '}
              {channel.videosCount.toLocaleString()} videos
              {channel.viewCount ? ` • ${formatViews(channel.viewCount)}` : ''}
              {channel.sourceType === 'own' ? ` • ${getSourceLabel(channel.sourceType)}` : ''}
            </div>
            <p className="text-xs sm:text-sm text-[#606060] dark:text-[#aaaaaa] line-clamp-2 mt-1 max-w-2xl">
              {decodeHtmlEntities(channel.description)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto self-stretch sm:self-center">
          <button
            type="button"
            onClick={onShare}
            className="hidden sm:flex min-w-[44px] min-h-[44px] items-center justify-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            title="Share channel"
            aria-label="Share channel"
          >
            <YouTubeShareIcon className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onToggleSubscribe}
            className={`flex-1 sm:flex-initial px-5 h-9 sm:min-h-[44px] sm:py-2.5 rounded-full text-sm font-semibold transition-colors ${
              channel.subscribedByMe
                ? 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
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
