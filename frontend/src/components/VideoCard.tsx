import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { MoreVertical } from 'lucide-react';
import type { VideoItem } from '../types';
import {
  formatRelativeTime,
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
  layout?: 'grid' | 'row' | 'compact';
  eager?: boolean;
  onSaveToPlaylist?: (video: VideoItem) => void;
}

export const VideoCard = memo(function VideoCard({
  video,
  layout = 'grid',
  eager = false,
  onSaveToPlaylist,
}: VideoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [savedLater, setSavedLater] = useState(Boolean(video.inWatchLater));
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const isLive = video.durationSeconds === 0 && video.sourceType === 'youtube' && video.category.toLowerCase().includes('live');
  const metaAge = formatRelativeTime(video.publishedAt);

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
      onShare={handleShare}
      vertical={vertical}
    />
  );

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

  // Primary YouTube Desktop Rich Grid Card (matches reference screenshot www.youtube.com_.png)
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
          roundedClassName="rounded-xl"
          eager={eager}
        />
      </Link>

      <div className="mt-3 flex items-start gap-3 relative">
        <Link to={channelUrl} className="shrink-0 mt-0.5" aria-label={video.channelName}>
          <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="sm" isLive={isLive} />
        </Link>

        <div className="flex-1 min-w-0 pr-7">
          <Link
            to={watchUrl}
            className="block text-[16px] font-medium leading-[22px] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <Link
            to={channelUrl}
            className="block text-[14px] leading-[20px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1] truncate mt-1"
          >
            {video.channelName}
          </Link>
          <div className="text-[14px] leading-[20px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1 truncate">
            <span>{formatViews(video.viewsCount)}</span>
            {metaAge && (
              <>
                <span>•</span>
                <span>{metaAge}</span>
              </>
            )}
          </div>
          {video.personalizedReason && (
            <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">
              {video.personalizedReason}
            </div>
          )}
        </div>

        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((p) => !p)}
          aria-label="Video options"
          className="absolute right-0 -top-0.5 w-9 h-9 -mr-1.5 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
        >
          <MoreVertical className="w-[18px] h-[18px]" />
        </button>

        {actionMenu('below')}
      </div>
    </article>
  );
});
