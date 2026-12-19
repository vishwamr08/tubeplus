import { useEffect, useState } from 'react';
import { Bell, Share2, Users } from 'lucide-react';
import type { ChannelDetail } from '../types';
import { decodeHtmlEntities, formatCompactCount, formatSubscribers, formatViews, getSourceLabel, resolveMediaUrl } from '../utils/format';
import { YouTubePlayCountIcon, YouTubeShareIcon, YouTubeVerifiedIcon } from './YouTubeIcons';

interface ChannelHeaderProps {
  channel: ChannelDetail;
  onShare: () => void;
  onToggleSubscribe: () => void;
  onOpenAbout?: () => void;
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

export function ChannelHeader({ channel, onShare, onToggleSubscribe, onOpenAbout }: ChannelHeaderProps) {
  const bannerSrc = normalizeChannelBannerUrl(channel.bannerUrl);
  const [bannerError, setBannerError] = useState(false);

  useEffect(() => {
    setBannerError(false);
  }, [bannerSrc]);

  return (
    <>
      {bannerSrc && !bannerError && (
        <div className="w-full aspect-[4.5/1] sm:aspect-auto sm:h-40 md:h-48 rounded-xl sm:rounded-2xl overflow-hidden bg-[#272727] mt-2">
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

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4 py-3.5 sm:py-5">
        <div className="flex items-center gap-3.5 sm:gap-5 min-w-0">
          {channel.avatarUrl ? (
            <img
              src={resolveMediaUrl(channel.avatarUrl)}
              alt={channel.name}
              referrerPolicy="no-referrer"
              className="w-[72px] h-[72px] sm:w-40 sm:h-40 rounded-full object-cover bg-[#272727] shrink-0"
            />
          ) : (
            <div className="w-[72px] h-[72px] sm:w-40 sm:h-40 rounded-full bg-[#3ea6ff] text-white text-2xl sm:text-5xl font-bold flex items-center justify-center shrink-0">
              {channel.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[36px] leading-7 sm:leading-[50px] font-bold flex items-center gap-1.5 truncate">
              <span className="truncate">{decodeHtmlEntities(channel.name)}</span>
              {channel.sourceType === 'youtube' && (
                <YouTubeVerifiedIcon className="w-4 h-4 sm:w-5 sm:h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
              )}
            </h1>
            <div className="sm:hidden text-[12px] text-[#606060] dark:text-[#aaaaaa] mt-1 flex items-center gap-2 truncate">
              <span className="truncate">{channel.handle || channel.sourceId}</span>
              <span className="inline-flex items-center gap-1 shrink-0">
                <Users className="w-3.5 h-3.5 opacity-80" />
                <span>{channel.hiddenSubscriberCount ? 'Hidden' : formatCompactCount(channel.subscribersCount)}</span>
              </span>
              <span className="inline-flex items-center gap-1 shrink-0">
                <YouTubePlayCountIcon className="w-3 h-3 opacity-80" />
                <span>{formatCompactCount(channel.videosCount)}</span>
              </span>
            </div>
            <div className="hidden sm:block text-sm text-[#606060] dark:text-[#aaaaaa] mt-0.5 truncate">
              {channel.handle || channel.sourceId} •{' '}
              {formatSubscribers(channel.subscribersCount, channel.hiddenSubscriberCount)} •{' '}
              {formatCompactCount(channel.videosCount)} videos
              {channel.viewCount ? ` • ${formatViews(channel.viewCount)}` : ''}
              {channel.sourceType === 'own' ? ` • ${getSourceLabel(channel.sourceType)}` : ''}
            </div>
            <div className="hidden sm:flex items-center gap-1 mt-1 max-w-2xl text-sm text-[#606060] dark:text-[#aaaaaa]">
              <p className="line-clamp-2">{decodeHtmlEntities(channel.description)}</p>
              {onOpenAbout && (
                <button
                  type="button"
                  onClick={onOpenAbout}
                  className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0 ml-1"
                >
                  ...more
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Mobile description snippet + ...more (matching Reference 00:47) */}
        {channel.description && (
          <div className="sm:hidden flex items-baseline gap-1 text-[12px] text-[#606060] dark:text-[#aaaaaa]">
            <p className="line-clamp-2 flex-1">{decodeHtmlEntities(channel.description)}</p>
            {onOpenAbout && (
              <button
                type="button"
                onClick={onOpenAbout}
                className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0"
              >
                ...more
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto self-stretch sm:self-center">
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
            className={`px-4 h-9 sm:min-h-[44px] sm:py-2.5 sm:px-5 rounded-full text-[13px] sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              channel.subscribedByMe
                ? 'bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1]'
                : 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
            }`}
          >
            {channel.subscribedByMe && <Bell className="w-4 h-4" />}
            <span>{channel.subscribedByMe ? 'Subscribed' : 'Subscribe'}</span>
          </button>
          <button
            type="button"
            onClick={onShare}
            className="sm:hidden px-4 h-9 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Share2 className="w-4 h-4" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </>
  );
}
