import React, { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, MoreVertical, ThumbsUp } from 'lucide-react';
import type { VideoItem } from '../types';
import {
  decodeHtmlEntities,
  formatCompactCount,
  formatRelativeTime,
  formatShortRelativeTime,
  formatViews,
} from '../utils/format';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoThumbnail } from './VideoThumbnail';
import { VideoActionMenu } from './VideoActionMenu';
import {
  YouTubeBookmarkIcon,
  YouTubeCommentIcon,
  YouTubeMoreHorizontalIcon,
  YouTubePlayCountIcon,
  YouTubeVerifiedIcon,
} from './YouTubeIcons';

interface VideoCardProps {
  video: VideoItem;
  layout?: 'grid' | 'row' | 'compact' | 'watch-related' | 'channel-row' | 'responsive-compact';
  eager?: boolean;
  hideChannelName?: boolean;
  onSaveToPlaylist?: (video: VideoItem) => void;
  onDownload?: (video: VideoItem) => void;
  onNotInterested?: (video: VideoItem) => void;
  onDontRecommendChannel?: (video: VideoItem) => void;
}

export const VideoCard = memo(function VideoCard({
  video,
  layout = 'grid',
  eager = false,
  hideChannelName = false,
  onSaveToPlaylist,
  onDownload,
  onNotInterested,
  onDontRecommendChannel,
}: VideoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [likedOptimistic, setLikedOptimistic] = useState<boolean | null>(null);
  const [savedOptimistic, setSavedOptimistic] = useState<boolean | null>(null);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const isLive = video.status === 'live' || Boolean(video.isLive);
  const isLiked = likedOptimistic ?? Boolean(video.likedByMe);
  const isSaved = savedOptimistic ?? Boolean(video.inWatchLater);
  const progressPct =
    video.watchProgressSeconds && video.durationSeconds > 0
      ? Math.min(100, Math.round((video.watchProgressSeconds / video.durationSeconds) * 100))
      : 0;

  const compactViews = formatCompactCount(video.viewsCount);
  const shortAge = formatShortRelativeTime(video.publishedAt);
  const channelDisplay = video.channelHandle || decodeHtmlEntities(video.channelName);

  const handleQuickLike = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      openAuthModal();
      return;
    }
    const next = !isLiked;
    setLikedOptimistic(next);
    try {
      const res = await api.toggleLike(video.id, video);
      setLikedOptimistic(res.liked);
      void qc.invalidateQueries({ queryKey: ['liked'] });
      void qc.invalidateQueries({ queryKey: ['video', video.id] });
      showToast(res.liked ? 'Added to Liked videos' : 'Removed from Liked videos');
    } catch {
      setLikedOptimistic(null);
      showToast('Could not update like');
    }
  };

  const handleWatchLater = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuOpen(false);
    if (!user) {
      openAuthModal();
      return;
    }
    const next = !isSaved;
    setSavedOptimistic(next);
    try {
      const res = await api.toggleWatchLater(video.id, video);
      setSavedOptimistic(res.saved);
      void qc.invalidateQueries({ queryKey: ['watch-later'] });
      void qc.invalidateQueries({ queryKey: ['video', video.id] });
      showToast(res.saved ? 'Saved to Watch later' : 'Removed from Watch later');
    } catch {
      setSavedOptimistic(null);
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

  /* Responsive compact-on-mobile (Channel Videos / History rows matching Recording 00:49 & 01:28) / rich-grid-on-desktop */
  if (layout === 'responsive-compact') {
    return (
      <article className="group flex flex-row sm:flex-col gap-3 sm:gap-0 relative">
        <Link to={watchUrl} className="w-[152px] sm:w-full shrink-0 block relative">
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={decodeHtmlEntities(video.title)}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            eager={eager}
            roundedClassName="rounded-[8px] sm:rounded-xl"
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
              <h3
                className={`text-[14px] sm:text-[16px] font-normal sm:font-medium leading-[18px] sm:leading-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] ${
                  hideChannelName ? 'line-clamp-3 sm:line-clamp-2' : 'line-clamp-2'
                }`}
              >
                {decodeHtmlEntities(video.title)}
              </h3>
            </Link>
            {!hideChannelName && (
              <Link
                to={channelUrl}
                className="text-[12px] sm:text-[14px] leading-[17px] sm:leading-[20px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] flex items-center gap-1 min-w-0 mt-1"
              >
                <span className="truncate">{decodeHtmlEntities(video.channelName)}</span>
                {video.sourceType === 'youtube' && <YouTubeVerifiedIcon className="hidden sm:block w-3.5 h-3.5 shrink-0" />}
              </Link>
            )}
            <div className="text-[12px] sm:text-[14px] leading-[17px] sm:leading-[20px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1 truncate mt-1">
              <YouTubePlayCountIcon className="sm:hidden w-3 h-3 shrink-0" />
              <span className="sm:hidden truncate">{compactViews}&nbsp;&nbsp;{shortAge}</span>
              <span className="hidden sm:inline truncate">{formatViews(video.viewsCount)} • {shortAge}</span>
            </div>
          </div>

          <div className="absolute -top-1 -right-1 sm:top-2.5 sm:right-0">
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
              {hideChannelName ? (
                <YouTubeMoreHorizontalIcon className="w-4 h-4 sm:hidden" />
              ) : (
                <MoreVertical className="w-4 h-4 sm:hidden" />
              )}
              <MoreVertical className="hidden sm:block w-4 h-4" />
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

  /* Watch Page Up-Next: Full-width 16:9 stacked card on mobile (< lg, matching Recording 02:58-03:06), compact 168x94 on desktop (lg:) */
  if (layout === 'watch-related') {
    return (
      <article className="group flex flex-col lg:flex-row gap-0 lg:gap-2 relative -mx-3 lg:mx-0">
        <Link to={watchUrl} className="w-full lg:w-[168px] shrink-0 block">
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={decodeHtmlEntities(video.title)}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            eager={eager}
            roundedClassName="rounded-none lg:rounded-lg"
          />
        </Link>
        <div className="flex flex-1 gap-2.5 lg:gap-0 px-3 pt-2.5 pb-4 lg:p-0 min-w-0 relative">
          <Link to={channelUrl} className="lg:hidden shrink-0 mt-0.5">
            <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
          </Link>
          <div className="flex-1 min-w-0 pr-7">
            <Link to={watchUrl} className="block">
              <h3 className="text-[14px] font-medium leading-[20px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
                {decodeHtmlEntities(video.title)}
              </h3>
            </Link>
            <Link
              to={channelUrl}
              className="text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] block truncate mt-0.5"
            >
              {decodeHtmlEntities(video.channelName)}
            </Link>
            <div className="text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] truncate">
              {formatViews(video.viewsCount)} • {shortAge}
            </div>
          </div>
          <div className="absolute top-1.5 right-1 lg:top-0 lg:right-0">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpen((p) => !p);
              }}
              className="w-8 h-8 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/5 dark:hover:bg-white/10 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity"
              aria-label="More options"
            >
              <YouTubeMoreHorizontalIcon className="w-4 h-4 lg:hidden" />
              <MoreVertical className="hidden lg:block w-4 h-4" />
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

  /* Watch Page Up-Next & Desktop Sidebar Compact Item (168x94) */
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
            {formatViews(video.viewsCount)} • {shortAge}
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

  /* Search / Channel Featured Row Card (full-bleed mobile stack matching Recording 01:19, horizontal row on >= sm) */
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

        <div className="flex flex-1 gap-3 sm:gap-0 px-3 sm:px-0 pt-2.5 pb-4 sm:pt-0.5 sm:pb-0 min-w-0 relative">
          <Link to={channelUrl} className="sm:hidden shrink-0 mt-0.5">
            <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
          </Link>
          <div className="flex-1 flex flex-col min-w-0 pr-8">
            <Link to={watchUrl} className="block">
              <h3 className="text-[14px] sm:text-[18px] font-medium sm:font-normal leading-[20px] sm:leading-[26px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
                {decodeHtmlEntities(video.title)}
              </h3>
            </Link>
            <div className="sm:hidden text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] mt-0.5 flex items-center gap-1.5 truncate">
              <span className="truncate">{decodeHtmlEntities(video.channelName)}</span>
              <YouTubePlayCountIcon className="w-3 h-3 shrink-0" />
              <span className="shrink-0">{compactViews}</span>
              <span className="shrink-0">{shortAge}</span>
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
          <div className="absolute top-1.5 right-1.5 sm:top-0 sm:right-0">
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
              <YouTubeMoreHorizontalIcon className="w-4 h-4 sm:hidden" />
              <MoreVertical className="hidden sm:block w-4 h-4" />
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

  /* Default Home / Subs Grid Card:
     - Mobile (< sm): Exact Recording layout (00:07, 02:35, 03:11) -> Full-bleed 16:9 thumb, full-width 2-line title above avatar + @handle / views + quick-action strip [👍 💬 🔖 •••]
     - Desktop (>= sm): Classic YouTube Rich Grid card */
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

      {/* Unified Responsive Metadata Block:
          - Mobile (< sm): Exact Recording layout (00:07, 02:35, 03:11) -> Full-bleed 16:9 thumb, full-width 2-line title above avatar + @handle / views + quick-action strip [👍 💬 🔖 •••]
          - Desktop (>= sm): Classic YouTube Rich Grid card */}
      <div className="px-3 pt-2.5 pb-4 sm:px-0 sm:pt-3 sm:pb-0 relative">
        <div className="flex flex-col sm:flex-row sm:gap-3">
          <Link
            to={channelUrl}
            className="hidden sm:block shrink-0 mt-0.5"
            aria-label={`Go to ${decodeHtmlEntities(video.channelName)}`}
          >
            <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
          </Link>

          <div className="flex-1 min-w-0 sm:pr-7">
            <Link to={watchUrl} className="block">
              <h3 className="text-[14px] sm:text-[16px] font-medium leading-[19px] sm:leading-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">
                {decodeHtmlEntities(video.title)}
              </h3>
            </Link>

            {/* Mobile Row 2: Avatar + @handle/views + quick action strip */}
            <div className="sm:hidden flex items-center gap-2.5 min-w-0 mt-2">
              <Link to={channelUrl} className="shrink-0" aria-hidden="true" tabIndex={-1}>
                <ChannelAvatar src={video.channelAvatar} name={decodeHtmlEntities(video.channelName)} size="sm" isLive={isLive} />
              </Link>

              <Link to={channelUrl} className="flex-1 min-w-0">
                <div className="text-[12px] leading-[16px] text-[#606060] dark:text-[#aaaaaa] truncate">
                  {channelDisplay}
                </div>
                <div className="text-[12px] leading-[16px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1 mt-0.5 truncate">
                  {video.viewsCount > 0 || isLive ? (
                    <>
                      <YouTubePlayCountIcon className="w-3 h-3 shrink-0" />
                      <span>{isLive ? `${compactViews} watching` : `${compactViews}  ${shortAge}`}</span>
                    </>
                  ) : (
                    <span>{shortAge}</span>
                  )}
                </div>
              </Link>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={handleQuickLike}
                  aria-label="Like video"
                  className={`w-8 h-8 flex items-center justify-center rounded-full ${
                    isLiked
                      ? 'text-[#065fd4] dark:text-[#3ea6ff]'
                      : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
                  }`}
                >
                  <ThumbsUp className="w-[17px] h-[17px]" strokeWidth={1.75} fill={isLiked ? 'currentColor' : 'none'} />
                </button>
                <Link
                  to={`${watchUrl}#comments`}
                  aria-label="Comments"
                  className="w-8 h-8 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1]"
                >
                  <YouTubeCommentIcon className="w-[18px] h-[18px]" />
                </Link>
                <button
                  type="button"
                  onClick={handleWatchLater}
                  aria-label="Save video"
                  className={`w-8 h-8 flex items-center justify-center rounded-full ${
                    isSaved
                      ? 'text-[#065fd4] dark:text-[#3ea6ff]'
                      : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
                  }`}
                >
                  <YouTubeBookmarkIcon className="w-[18px] h-[18px]" filled={isSaved} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setMenuOpen((p) => !p);
                  }}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1]"
                  aria-label="More actions"
                >
                  <YouTubeMoreHorizontalIcon className="w-[18px] h-[18px]" />
                </button>
              </div>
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
        </div>

        {/* Desktop More actions trigger */}
        <div className="hidden sm:block absolute top-2.5 right-0">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((p) => !p);
            }}
            className="w-8 h-8 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="More desktop actions"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>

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
    </article>
  );
});
