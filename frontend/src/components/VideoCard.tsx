import { memo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Bookmark, MessageSquare, MoreHorizontal, MoreVertical, Play, ThumbsUp } from 'lucide-react';
import type { VideoItem } from '../types';
import {
  formatCompactCount,
  formatRelativeTime,
  formatShortRelativeTime,
  formatViews,
} from '../utils/format';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoActionMenu } from './VideoActionMenu';
import { VideoThumbnail } from './VideoThumbnail';

interface VideoCardProps {
  video: VideoItem;
  layout?: 'grid' | 'row' | 'compact' | 'channel-row';
  eager?: boolean;
  onSaveToPlaylist?: (video: VideoItem) => void;
  onDownload?: (video: VideoItem) => void;
}

export const VideoCard = memo(function VideoCard({
  video,
  layout = 'grid',
  eager = false,
  onSaveToPlaylist,
  onDownload,
}: VideoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [savedLater, setSavedLater] = useState(Boolean(video.inWatchLater));
  const [liked, setLiked] = useState(Boolean(video.likedByMe));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const isLive = video.durationSeconds === 0 && video.sourceType === 'youtube' && video.category.toLowerCase().includes('live');
  const metaAge = formatRelativeTime(video.publishedAt);
  const metaAgeShort = formatShortRelativeTime(video.publishedAt);

  const handleToggleLike = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      openAuthModal();
      return;
    }
    try {
      const res = await api.toggleLike(video.id, video);
      setLiked(res.liked);
      void qc.invalidateQueries({ queryKey: ['liked'] });
      void qc.invalidateQueries({ queryKey: ['video', video.id] });
      showToast(res.liked ? 'Added to Liked videos' : 'Removed from Liked videos');
    } catch {
      showToast('Could not update like');
    }
  };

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
      setSavedLater(res.saved);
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
      await navigator.clipboard.writeText(shareUrl);
      showToast('Link copied to clipboard');
    } catch {
      showToast(shareUrl);
    }
  };

  const actionMenu = (vertical: 'above' | 'below' = 'above') => (
    <VideoActionMenu
      video={{ ...video, inWatchLater: savedLater }}
      open={menuOpen}
      onClose={() => setMenuOpen(false)}
      onWatchLater={handleWatchLater}
      onSaveToPlaylist={
        onSaveToPlaylist
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen(false);
              if (!user) {
                openAuthModal();
                return;
              }
              onSaveToPlaylist(video);
            }
          : undefined
      }
      onDownload={
        onDownload
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen(false);
              onDownload(video);
            }
          : undefined
      }
      onShare={handleShare}
      vertical={vertical}
    />
  );

  if (layout === 'channel-row') {
    return (
      <div className="group flex flex-row sm:flex-col items-start gap-3 sm:gap-2.5 relative py-0.5 sm:py-0">
        <Link to={watchUrl} className="w-[158px] sm:w-full shrink-0 block">
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={video.title}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            roundedClassName="rounded-lg sm:rounded-xl"
            eager={eager}
          />
        </Link>
        <div className="flex-1 w-full min-w-0 pr-7 relative">
          <Link
            to={watchUrl}
            className="text-[14px] sm:text-[15px] font-medium leading-[19px] sm:leading-[21px] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <div className="text-[12px] sm:text-[13px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] mt-1 flex items-center gap-1 truncate">
            <span className="shrink-0">{formatViews(video.viewsCount)}</span>
            {metaAgeShort && (
              <>
                <span>•</span>
                <span className="truncate">{metaAgeShort}</span>
              </>
            )}
          </div>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((p) => !p)}
            className="absolute -right-1 top-0 w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Video options"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
          {actionMenu('below')}
        </div>
      </div>
    );
  }

  if (layout === 'compact') {
    return (
      <div className="group flex flex-col sm:flex-row gap-2 relative bg-transparent pb-1.5 sm:pb-0">
        <Link
          to={watchUrl}
          className="-mx-2.5 sm:mx-0 w-[calc(100%+1.25rem)] sm:w-[168px] shrink-0 block"
        >
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={video.title}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            roundedClassName="rounded-none sm:rounded-lg"
            eager={eager}
          />
        </Link>
        <div className="flex-1 min-w-0 px-0.5 sm:px-0 pr-8 relative">
          <Link
            to={watchUrl}
            className="text-[14px] font-medium leading-[20px] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <Link
            to={channelUrl}
            className="hidden sm:block text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-white mt-1 truncate"
          >
            {video.channelName}
          </Link>
          <div className="hidden sm:flex text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa] items-center gap-1">
            <span>{formatViews(video.viewsCount)}</span>
            {metaAge && (
              <>
                <span>•</span>
                <span>{metaAge}</span>
              </>
            )}
          </div>
          <div className="sm:hidden text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1 mt-0.5 truncate">
            <Link to={channelUrl} className="hover:text-[#0f0f0f] dark:hover:text-white truncate">
              {video.channelName}
            </Link>
            <span>•</span>
            <span className="shrink-0">{formatViews(video.viewsCount)}</span>
            {metaAge && (
              <>
                <span>•</span>
                <span className="shrink-0">{metaAge}</span>
              </>
            )}
          </div>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((p) => !p)}
            className="sm:hidden absolute right-0 top-0 w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Video options"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
        </div>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((p) => !p)}
          className="hidden sm:flex absolute right-0 top-0 w-8 h-8 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-opacity"
          aria-label="Video options"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {actionMenu('below')}
      </div>
    );
  }

  if (layout === 'row') {
    return (
      <div className="group flex flex-col sm:flex-row gap-3 sm:gap-4 relative py-1 sm:py-0">
        <Link
          to={watchUrl}
          className="w-full sm:w-[360px] md:w-[420px] shrink-0 block"
        >
          <VideoThumbnail
            src={video.thumbnailUrl}
            alt={video.title}
            durationSeconds={video.durationSeconds}
            isLive={isLive}
            progressPct={progressPct}
            sourceType={video.sourceType}
            roundedClassName="rounded-xl"
            eager={eager}
          />
        </Link>
        <div className="flex-1 min-w-0 pr-9 relative">
          <Link
            to={watchUrl}
            className="text-[16px] sm:text-[18px] font-medium leading-[24px] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa] mt-0.5">
            {formatViews(video.viewsCount)}
            {metaAge ? ` • ${metaAge}` : ''}
          </div>
          <Link to={channelUrl} className="flex items-center gap-2 my-2.5 w-fit">
            <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="xs" />
            <span className="text-[12px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-white truncate">
              {video.channelName}
            </span>
          </Link>
          {video.description && (
            <p className="hidden sm:line-clamp-2 text-[12px] leading-[18px] text-[#606060] dark:text-[#aaaaaa]">
              {video.description}
            </p>
          )}
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((p) => !p)}
            className="flex absolute right-0 top-0 w-9 h-9 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Video options"
          >
            <MoreVertical className="w-4 h-4" />
          </button>
          {actionMenu('below')}
        </div>
      </div>
    );
  }

  // Mobile YouTube Feed Card (Screenshot 3) + Desktop YouTube Rich Grid Card
  const mobileHandle = video.channelHandle
    ? (video.channelHandle.startsWith('@') ? video.channelHandle : `@${video.channelHandle}`)
    : video.channelName;

  return (
    <article className="group flex flex-col relative">
      <Link to={watchUrl} className="block w-full">
        <VideoThumbnail
          src={video.thumbnailUrl}
          alt={video.title}
          durationSeconds={video.durationSeconds}
          isLive={isLive}
          progressPct={progressPct}
          sourceType={video.sourceType}
          roundedClassName="rounded-none sm:rounded-xl"
          eager={eager}
        />
      </Link>

      {/* Responsive Feed Card Body: Mobile (Screenshot 3) + Desktop Rich Grid */}
      <div className="px-3 sm:px-0 pt-2.5 sm:pt-3 pb-3 sm:pb-0 grid grid-cols-[36px_minmax(0,1fr)_auto] gap-x-2.5 gap-y-2 sm:gap-x-3 sm:gap-y-0.5 items-center sm:items-start relative">
        <Link
          to={channelUrl}
          aria-label={video.channelName}
          className="col-start-1 row-start-2 sm:row-start-1 sm:row-span-2 sm:mt-0.5 shrink-0"
        >
          <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="sm" isLive={isLive} />
        </Link>

        <Link
          to={watchUrl}
          className="col-span-3 sm:col-span-1 sm:col-start-2 sm:row-start-1 block text-[15px] sm:text-[16px] font-medium leading-[20px] sm:leading-[22px] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1] sm:pr-7"
        >
          {video.title}
        </Link>

        <div className="col-start-2 row-start-2 sm:col-start-2 sm:row-start-2 min-w-0 sm:pr-7">
          <Link
            to={channelUrl}
            className="block text-[12px] sm:text-[14px] leading-[16px] sm:leading-[20px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] truncate"
          >
            {mobileHandle}
          </Link>
          <div className="text-[12px] sm:text-[14px] leading-[16px] sm:leading-[20px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1.5 sm:gap-1 truncate mt-0.5 sm:mt-0">
            <span className="sm:hidden inline-flex items-center gap-0.5 shrink-0">
              <Play className="w-2.5 h-2.5 stroke-[2]" />
              <span>{formatCompactCount(video.viewsCount)}</span>
            </span>
            <span className="hidden sm:inline shrink-0">{formatViews(video.viewsCount)}</span>
            {(metaAge || metaAgeShort) && (
              <>
                <span className="hidden sm:inline">•</span>
                <span className="sm:hidden truncate">{metaAgeShort || metaAge}</span>
                <span className="hidden sm:inline truncate">{metaAge}</span>
              </>
            )}
          </div>
        </div>

        <div className="col-start-3 row-start-2 sm:col-start-3 sm:row-start-1 flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleLike}
            aria-label="Like video"
            className={`sm:hidden w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 ${
              liked ? 'text-[#065fd4] dark:text-[#3ea6ff]' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
            }`}
          >
            <ThumbsUp className="w-[18px] h-[18px] stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              navigate(`${watchUrl}#comments`);
            }}
            aria-label="Comments"
            className="sm:hidden w-9 h-9 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <MessageSquare className="w-[18px] h-[18px] stroke-[1.75]" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!user) {
                openAuthModal();
                return;
              }
              if (onSaveToPlaylist) onSaveToPlaylist(video);
              else void handleWatchLater(e);
            }}
            aria-label="Save video"
            className={`sm:hidden w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 ${
              savedLater ? 'text-[#065fd4] dark:text-[#3ea6ff]' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
            }`}
          >
            <Bookmark className="w-[18px] h-[18px] stroke-[1.75]" />
          </button>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((p) => !p)}
            aria-label="Video options"
            className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <MoreHorizontal className="sm:hidden w-[18px] h-[18px]" />
            <MoreVertical className="hidden sm:block w-[18px] h-[18px]" />
          </button>
        </div>
      </div>

      {actionMenu('below')}
    </article>
  );
});
