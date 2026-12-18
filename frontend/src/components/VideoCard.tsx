import React, { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, MoreVertical } from 'lucide-react';
import type { VideoItem } from '../types';
import { decodeHtmlEntities, formatRelativeTime, formatShortRelativeTime, formatViews } from '../utils/format';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoThumbnail } from './VideoThumbnail';
import { VideoActionMenu } from './VideoActionMenu';
import { YouTubeVerifiedIcon } from './YouTubeIcons';

interface VideoCardProps {
  video: VideoItem;
  layout?: 'grid' | 'row' | 'compact' | 'channel-row' | 'responsive-compact';
  eager?: boolean;
  onSaveToPlaylist?: (video: VideoItem) => void;
  onDownload?: (video: VideoItem) => void;
  onNotInterested?: (video: VideoItem) => void;
  onDontRecommendChannel?: (video: VideoItem) => void;
}

export const VideoCard = memo(function VideoCard({
  video,
  layout = 'grid',
  eager = false,
  onSaveToPlaylist,
  onDownload,
  onNotInterested,
  onDontRecommendChannel,
}: VideoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const isLive = video.status === 'live' || video.durationSeconds === 0;
  const progressPct =
    video.watchProgressSeconds && video.durationSeconds > 0
      ? Math.min(100, Math.round((video.watchProgressSeconds / video.durationSeconds) * 100))
      : 0;

  const handleWatchLater = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuOpen(false);
    if (!user) {
      openAuthModal();
      return;
    }
    try {
      const res = await api.toggleWatchLater(video.id, video);
      void qc.invalidateQueries({ queryKey: ['watch-later'] });
      void qc.invalidateQueries({ queryKey: ['video', video.id] });
      showToast(res.saved ? 'Saved to Watch later' : 'Removed from Watch later');
    } catch {
      showToast('Could not update Watch later');
    }
  };

  const handleShare = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuOpen(false);
    const shareUrl = `${window.location.origin}${watchUrl}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: video.title, url: shareUrl });
      } else {
        await navigator.clipboard?.writeText(shareUrl);
        showToast('Link copied to clipboard');
      }
    } catch {
      showToast('Link copied');
    }
  };

  const handleMenuDownload = onDownload
    ? (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
        onDownload(video);
      }
    : undefined;

  const handleMenuSavePlaylist = onSaveToPlaylist
    ? (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
        onSaveToPlaylist(video);
      }
    : undefined;

  const handleMenuNotInterested = onNotInterested
    ? (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
        onNotInterested(video);
      }
    : undefined;

  const handleMenuDontRecommendChannel = onDontRecommendChannel
    ? (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
        onDontRecommendChannel(video);
      }
    : undefined;

  /* Responsive compact-on-mobile / rich-grid-on-desktop (single DOM node) */
  if (layout === 'responsive-compact') {
    return (
      <article className="group flex flex-row sm:flex-col gap-2.5 sm:gap-0 relative">
        <Link to={watchUrl} className="w-[160px] sm:w-full shrink-0 block relative">
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={decodeHtmlEntities(video.title)}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            eager={eager}
            roundedClassName="rounded-lg sm:rounded-xl"
          >
            <button
              type="button"
              onClick={handleWatchLater}
              title={video.inWatchLater ? 'Saved in Watch later' : 'Watch later'}
              aria-label="Watch later"
              className="hidden sm:group-hover:flex items-center justify-center absolute top-2 right-2 w-7 h-7 rounded bg-black/80 hover:bg-black text-white transition-opacity"
            >
              <Clock className="w-4 h-4" />
            </button>
          </VideoThumbnail>
        </Link>

        <div className="flex flex-1 gap-0 sm:gap-3 pt-0 sm:pt-3 min-w-0 relative">
          <Link to={channelUrl} className="hidden sm:block shrink-0 mt-0.5" aria-label={`Go to ${decodeHtmlEntities(video.channelName)}`}>
            <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
          </Link>

          <div className="flex-1 min-w-0 pr-7">
            <Link to={watchUrl} className="block">
              <h3 className="text-[14px] sm:text-[16px] font-medium leading-[20px] sm:leading-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
                {decodeHtmlEntities(video.title)}
              </h3>
            </Link>
            <Link
              to={channelUrl}
              className="text-[12px] sm:text-[14px] leading-[18px] sm:leading-[20px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] flex items-center gap-1 min-w-0 mt-0.5 sm:mt-1"
            >
              <span className="truncate">{decodeHtmlEntities(video.channelName)}</span>
              {video.sourceType === 'youtube' && <YouTubeVerifiedIcon className="hidden sm:block w-3.5 h-3.5 shrink-0" />}
            </Link>
            <div className="text-[12px] sm:text-[14px] leading-[18px] sm:leading-[20px] text-[#606060] dark:text-[#aaaaaa] truncate">
              {formatViews(video.viewsCount)} • {formatShortRelativeTime(video.publishedAt)}
            </div>
          </div>

          <div className="absolute top-0 right-0 sm:top-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpen((p) => !p);
              }}
              className="w-8 h-8 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="More actions"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            <VideoActionMenu
              video={video}
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              onWatchLater={handleWatchLater}
              onSaveToPlaylist={handleMenuSavePlaylist}
              onDownload={handleMenuDownload}
              onNotInterested={handleMenuNotInterested}
              onDontRecommendChannel={handleMenuDontRecommendChannel}
              onShare={handleShare}
            />
          </div>
        </div>
      </article>
    );
  }

  /* Watch Page Up-Next & Mobile Recommendations Compact Item (168x94 desktop / 160x90 mobile) */
  if (layout === 'compact') {
    return (
      <div className="group flex gap-2 relative">
        <Link to={watchUrl} className="w-[160px] lg:w-[168px] shrink-0 block">
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={video.title}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            eager={eager}
            roundedClassName="rounded-lg"
          />
        </Link>
        <div className="flex-1 min-w-0 pr-7">
          <Link to={watchUrl} className="block">
            <h3 className="text-[14px] font-medium leading-[20px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
              {video.title}
            </h3>
          </Link>
          <Link
            to={channelUrl}
            className="text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] block truncate mt-0.5"
          >
            {video.channelName}
          </Link>
          <div className="text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] truncate">
            {formatViews(video.viewsCount)} • {formatShortRelativeTime(video.publishedAt)}
          </div>
        </div>
        <div className="absolute top-0 right-0">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((p) => !p);
            }}
            className="w-10 h-10 sm:w-8 sm:h-8 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/5 dark:hover:bg-white/10 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity"
            aria-label="More options"
          >
            <MoreVertical className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
          </button>
          <VideoActionMenu
            video={video}
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            onWatchLater={handleWatchLater}
            onSaveToPlaylist={handleMenuSavePlaylist}
            onDownload={handleMenuDownload}
            onNotInterested={handleMenuNotInterested}
            onDontRecommendChannel={handleMenuDontRecommendChannel}
            onShare={handleShare}
          />
        </div>
      </div>
    );
  }

  /* Desktop Search / History Row Card (responsive: full-bleed stack on mobile < sm, row on >= sm) */
  if (layout === 'row' || layout === 'channel-row') {
    const thumbWidthCls =
      layout === 'channel-row'
        ? 'w-full sm:w-[246px]'
        : 'w-full sm:w-[300px] lg:w-[360px]';
    return (
      <article className="group flex flex-col sm:flex-row gap-0 sm:gap-4 relative">
        <Link to={watchUrl} className={`${thumbWidthCls} shrink-0 block`}>
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={decodeHtmlEntities(video.title)}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            eager={eager}
            roundedClassName="rounded-none sm:rounded-xl"
          />
        </Link>

        {/* Responsive Metadata: m.youtube.com vertical stack on mobile (< sm), horizontal row details on desktop (>= sm) */}
        <div className="flex flex-1 gap-3 sm:gap-0 px-3 sm:px-0 pt-3 pb-4 sm:pt-0.5 sm:pb-0 min-w-0 relative">
          <Link to={channelUrl} className="sm:hidden shrink-0 mt-0.5">
            <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
          </Link>
          <div className="flex-1 flex flex-col min-w-0 pr-7 sm:pr-8">
            <Link to={watchUrl} className="block">
              <h3 className="text-[14px] sm:text-[18px] font-medium sm:font-normal leading-[20px] sm:leading-[26px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
                {decodeHtmlEntities(video.title)}
              </h3>
            </Link>
            <div className="sm:hidden text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] mt-0.5 truncate">
              {decodeHtmlEntities(video.channelName)} • {formatViews(video.viewsCount)} • {formatShortRelativeTime(video.publishedAt)}
            </div>
            <div className="hidden sm:block text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] mt-1">
              {formatViews(video.viewsCount)} • {formatRelativeTime(video.publishedAt)}
            </div>
            {layout === 'row' && (
              <Link
                to={channelUrl}
                className="hidden sm:flex items-center gap-2 py-2.5 text-[12px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] w-fit"
              >
                <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="xs" />
                <span className="truncate">{decodeHtmlEntities(video.channelName)}</span>
                {video.sourceType === 'youtube' && <YouTubeVerifiedIcon className="w-3.5 h-3.5 shrink-0" />}
              </Link>
            )}
            {video.description && (
              <p className="hidden sm:line-clamp-2 text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] mt-1">
                {decodeHtmlEntities(video.description)}
              </p>
            )}
          </div>
          <div className="absolute top-2 right-1.5 sm:top-0 sm:right-0">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpen((p) => !p);
              }}
              className="w-8 h-8 flex items-center justify-center rounded-full text-[#0f0f0f] sm:text-[#606060] dark:text-[#f1f1f1] dark:sm:text-[#aaaaaa] sm:hover:bg-black/5 dark:sm:hover:bg-white/10"
              aria-label="More options"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            <VideoActionMenu
              video={video}
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              onWatchLater={handleWatchLater}
              onSaveToPlaylist={handleMenuSavePlaylist}
              onDownload={handleMenuDownload}
              onShare={handleShare}
            />
          </div>
        </div>
      </article>
    );
  }

  /* Default Home / Subscriptions / Channel Grid Card (exact m.youtube.com mobile + desktop rich-grid) */
  return (
    <article className="group flex flex-col relative">
      <Link to={watchUrl} className="block relative">
        <VideoThumbnail
          src={video.thumbnailUrl}
          alt={decodeHtmlEntities(video.title)}
          durationSeconds={video.durationSeconds}
          isLive={isLive}
          progressPct={progressPct}
          eager={eager}
          roundedClassName="rounded-none sm:rounded-xl"
        >
          <button
            type="button"
            onClick={handleWatchLater}
            title={video.inWatchLater ? 'Saved in Watch later' : 'Watch later'}
            aria-label="Watch later"
            className="hidden sm:group-hover:flex items-center justify-center absolute top-2 right-2 w-7 h-7 rounded bg-black/80 hover:bg-black text-white transition-opacity"
          >
            <Clock className="w-4 h-4" />
          </button>
        </VideoThumbnail>
      </Link>

      <div className="flex gap-3 px-3 pt-3 pb-4 sm:px-0 sm:pt-3 sm:pb-0 relative">
        <Link to={channelUrl} className="shrink-0 mt-0.5" aria-label={`Go to ${decodeHtmlEntities(video.channelName)}`}>
          <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
        </Link>

        <div className="flex-1 min-w-0 pr-7">
          <Link to={watchUrl} className="block">
            <h3 className="text-[14px] sm:text-[16px] font-medium leading-[20px] sm:leading-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
              {decodeHtmlEntities(video.title)}
            </h3>
          </Link>

          {/* Mobile single-line metadata matching lockupMetadataViewModel ("Channel • 122K views • 7d ago") */}
          <div className="sm:hidden text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] mt-0.5 truncate">
            {decodeHtmlEntities(video.channelName)} • {formatViews(video.viewsCount)} • {formatShortRelativeTime(video.publishedAt)}
          </div>

          {/* Desktop 2-line metadata */}
          <div className="hidden sm:block mt-1">
            <Link
              to={channelUrl}
              className="text-[14px] leading-[20px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] flex items-center gap-1 min-w-0"
            >
              <span className="truncate">{decodeHtmlEntities(video.channelName)}</span>
              {video.sourceType === 'youtube' && <YouTubeVerifiedIcon className="w-3.5 h-3.5 shrink-0" />}
            </Link>
            <div className="text-[14px] leading-[20px] text-[#606060] dark:text-[#aaaaaa] truncate">
              {formatViews(video.viewsCount)} • {formatRelativeTime(video.publishedAt)}
            </div>
          </div>
        </div>

        <div className="absolute top-2 right-0 sm:top-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((p) => !p);
            }}
            className="w-10 h-10 sm:w-8 sm:h-8 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="More actions"
          >
            <MoreVertical className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
          </button>
          <VideoActionMenu
            video={video}
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            onWatchLater={handleWatchLater}
            onSaveToPlaylist={handleMenuSavePlaylist}
            onDownload={handleMenuDownload}
            onNotInterested={handleMenuNotInterested}
            onDontRecommendChannel={handleMenuDontRecommendChannel}
            onShare={handleShare}
          />
        </div>
      </div>
    </article>
  );
});
