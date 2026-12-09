import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  MessageSquare,
  MoreHorizontal,
  MoreVertical,
  Play,
  ThumbsUp,
} from 'lucide-react';
import type { VideoItem } from '../types';
import {
  formatDuration,
  formatRelativeTime,
  formatViews,
  getSourceLabel,
  resolveMediaUrl,
} from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ChannelAvatar } from './ChannelAvatar';
import { VideoMetadata } from './VideoMetadata';
import { VideoActionMenu } from './VideoActionMenu';

interface VideoCardProps {
  video: VideoItem;
  layout?: 'grid' | 'row' | 'compact';
  onSaveToPlaylist?: (video: VideoItem) => void;
}

export const VideoCard = memo(function VideoCard({ video, layout = 'grid', onSaveToPlaylist }: VideoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [liked, setLiked] = useState(Boolean(video.likedByMe));
  const [savedLater, setSavedLater] = useState(Boolean(video.inWatchLater));
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();

  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const thumb = optimizeThumbnailUrl(resolveMediaUrl(video.thumbnailUrl), deviceSettings.dataSaverEnabled);
  const isLive = video.durationSeconds === 0 && video.sourceType === 'youtube' && video.category.toLowerCase().includes('live');

  const progressPct =
    video.watchProgressSeconds && video.durationSeconds > 0
      ? Math.min(100, Math.round((video.watchProgressSeconds / video.durationSeconds) * 100))
      : 0;

  const handleLike = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      openAuthModal();
      return;
    }
    try {
      const res = await api.toggleLike(video.id);
      setLiked(res.liked);
      void qc.invalidateQueries({ queryKey: ['liked'] });
      void qc.invalidateQueries({ queryKey: ['video', video.id] });
      showToast(res.liked ? 'Added to Liked videos' : 'Removed from Liked videos');
    } catch {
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
    try {
      const res = await api.toggleWatchLater(video.id);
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

  const actionMenu = (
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
    />
  );

  if (layout === 'compact') {
    return (
      <div className="group flex gap-2.5 relative">
        <Link to={watchUrl} className="relative w-40 aspect-video rounded-xl overflow-hidden bg-[#222] shrink-0">
          {thumb && !thumbFailed ? (
            <img
              src={thumb}
              alt={video.title}
              loading="lazy"
              decoding="async"
              onError={() => setThumbFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[#181818] text-[#888]">
              <Play className="w-6 h-6" />
            </div>
          )}
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-black/80 text-white">
            {formatDuration(video.durationSeconds)}
          </span>
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/30">
              <div className="h-full bg-[#ff0000]" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </Link>
        <div className="flex-1 min-w-0 pr-7">
          <Link
            to={watchUrl}
            className="text-sm font-medium leading-snug line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <Link
            to={channelUrl}
            className="block text-xs text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-white mt-1 truncate"
          >
            {video.channelName}
          </Link>
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1 mt-0.5">
            <span>{formatViews(video.viewsCount)}</span>
            <span>•</span>
            <span>{formatRelativeTime(video.publishedAt)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMenuOpen((p) => !p)}
          className="absolute right-0 top-0 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Video options"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {actionMenu}
      </div>
    );
  }

  if (layout === 'row') {
    return (
      <div className="group flex flex-col sm:flex-row gap-3.5 relative">
        <Link
          to={watchUrl}
          className="relative w-full sm:w-[340px] shrink-0 aspect-video rounded-xl overflow-hidden bg-[#222]"
        >
          {thumb && !thumbFailed ? (
            <img
              src={thumb}
              alt={video.title}
              loading="lazy"
              decoding="async"
              onError={() => setThumbFailed(true)}
              className="w-full h-full object-cover md:group-hover:scale-[1.01] transition-transform duration-200"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[#181818] text-[#888]">
              <Play className="w-10 h-10" />
            </div>
          )}
          {video.sourceType === 'own' && (
            <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[11px] font-medium bg-blue-600/90 text-white">
              {getSourceLabel(video.sourceType)}
            </span>
          )}
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-xs font-semibold bg-black/80 text-white">
            {formatDuration(video.durationSeconds)}
          </span>
        </Link>
        <div className="flex-1 min-w-0 pr-8">
          <Link
            to={watchUrl}
            className="text-base sm:text-lg font-semibold leading-snug line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">
            {formatViews(video.viewsCount)} • {formatRelativeTime(video.publishedAt)}
          </div>
          <Link to={channelUrl} className="flex items-center gap-2 my-2.5 w-fit">
            <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="xs" />
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-white">
              {video.channelName}
            </span>
          </Link>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa] line-clamp-2">{video.description}</p>
        </div>
        <button
          type="button"
          onClick={() => setMenuOpen((p) => !p)}
          className="absolute right-0 top-0 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Video options"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {actionMenu}
      </div>
    );
  }

  // Primary YouTube-style Feed Card (matching Reference Screenshots 1 & 5)
  return (
    <article className="group flex flex-col relative rounded-2xl overflow-visible bg-[#f5f5f5] dark:bg-[#1b1b1b] border border-black/[0.04] dark:border-white/[0.06] transition-colors">
      <Link to={watchUrl} className="relative w-full aspect-video rounded-t-2xl overflow-hidden bg-[#181818] block">
        {thumb && !thumbFailed ? (
          <img
            src={thumb}
            alt={video.title}
            loading="lazy"
            decoding="async"
            onError={() => setThumbFailed(true)}
            className="w-full h-full object-cover md:group-hover:scale-[1.01] transition-transform duration-200"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[#181818] text-[#888]">
            <Play className="w-10 h-10" />
          </div>
        )}

        {video.sourceType === 'own' && (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-600/90 text-white">
            {getSourceLabel(video.sourceType)}
          </span>
        )}

        {isLive ? (
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-[11px] font-bold bg-[#ff0033] text-white uppercase">
            LIVE
          </span>
        ) : (
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-black/80 text-white tabular-nums">
            {formatDuration(video.durationSeconds)}
          </span>
        )}

        {progressPct > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/30">
            <div className="h-full bg-[#ff0000]" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </Link>

      <div className="px-3 pt-2.5 pb-3 flex flex-col gap-2">
        <Link
          to={watchUrl}
          className="text-[15px] font-semibold leading-[1.32] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          {video.title}
        </Link>

        <div className="flex items-center justify-between gap-2">
          <Link to={channelUrl} className="flex items-center gap-2.5 min-w-0 flex-1">
            <ChannelAvatar src={video.channelAvatar} name={video.channelName} size="sm" isLive={isLive} />
            <VideoMetadata
              channelName={video.channelName}
              channelHandle={video.channelHandle}
              viewsCount={video.viewsCount}
              publishedAt={video.publishedAt}
            />
          </Link>

          {/* Inline quick action icons matching YouTube reference Screenshots 1 & 5 */}
          <div className="flex items-center gap-0.5 shrink-0 text-[#606060] dark:text-[#f1f1f1]">
            <button
              type="button"
              onClick={handleLike}
              aria-label="Like video"
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-colors ${
                liked ? 'text-[#065fd4] dark:text-[#3ea6ff]' : ''
              }`}
            >
              <ThumbsUp className="w-[18px] h-[18px]" />
            </button>
            <Link
              to={`${watchUrl}#comments`}
              aria-label="View comments"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              <MessageSquare className="w-[18px] h-[18px]" />
            </Link>
            <button
              type="button"
              onClick={handleWatchLater}
              aria-label="Save to Watch later"
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-colors ${
                savedLater ? 'text-[#065fd4] dark:text-[#3ea6ff]' : ''
              }`}
            >
              <Bookmark className={`w-[18px] h-[18px] ${savedLater ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen((p) => !p)}
              aria-label="Video options"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              <MoreHorizontal className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {video.personalizedReason && (
          <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] truncate">
            {video.personalizedReason}
          </div>
        )}
      </div>

      {actionMenu}
    </article>
  );
});
