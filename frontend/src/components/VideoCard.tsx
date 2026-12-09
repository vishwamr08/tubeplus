import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, ListPlus, MoreVertical, Play, Share2 } from 'lucide-react';
import type { VideoItem } from '../types';
import {
  formatDuration,
  formatRelativeTime,
  formatViews,
  getSourceLabel,
  resolveMediaUrl,
} from '../utils/format';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';

interface VideoCardProps {
  video: VideoItem;
  layout?: 'grid' | 'row' | 'compact';
  onSaveToPlaylist?: (video: VideoItem) => void;
}

export const VideoCard = memo(function VideoCard({ video, layout = 'grid', onSaveToPlaylist }: VideoCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();

  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const channelUrl = `/channel/${encodeURIComponent(video.channelId)}`;
  const thumb = optimizeThumbnailUrl(resolveMediaUrl(video.thumbnailUrl), deviceSettings.dataSaverEnabled);
  const avatar = resolveMediaUrl(video.channelAvatar);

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
      const res = await api.toggleWatchLater(video.id);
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
    const shareUrl = `${window.location.origin}/watch/${encodeURIComponent(video.id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Link copied to clipboard');
    } catch {
      showToast(shareUrl);
    }
  };

  const sourceBadgeClass =
    video.sourceType === 'youtube'
      ? 'bg-black/80 text-white'
      : video.sourceType === 'peertube'
      ? 'bg-orange-600/90 text-white'
      : video.sourceType === 'archive'
      ? 'bg-emerald-700/90 text-white'
      : video.sourceType === 'wikimedia'
      ? 'bg-teal-700/90 text-white'
      : 'bg-blue-600/90 text-white';

  const quickMenu = menuOpen && (
    <div
      className="absolute right-0 top-8 z-30 w-52 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl py-1.5 text-sm"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={handleWatchLater}
        className="w-full flex items-center gap-3 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
      >
        <Clock className="w-4 h-4" />
        <span>Save to Watch later</span>
      </button>
      {onSaveToPlaylist && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenuOpen(false);
            if (!user) {
              openAuthModal();
              return;
            }
            onSaveToPlaylist(video);
          }}
          className="w-full flex items-center gap-3 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
        >
          <ListPlus className="w-4 h-4" />
          <span>Save to playlist</span>
        </button>
      )}
      <button
        type="button"
        onClick={handleShare}
        className="w-full flex items-center gap-3 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
      >
        <Share2 className="w-4 h-4" />
        <span>Share</span>
      </button>
    </div>
  );

  if (layout === 'compact') {
    return (
      <div className="group flex gap-2 relative">
        <Link
          to={watchUrl}
          className="relative w-40 aspect-video rounded-lg overflow-hidden bg-[#222] shrink-0"
        >
          {thumb && !thumbFailed ? (
            <img
              src={thumb}
              alt={video.title}
              loading="lazy"
              onError={() => setThumbFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[#181818] text-[#888]">
              <Play className="w-6 h-6" />
            </div>
          )}
          <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded text-[11px] font-medium bg-black/85 text-white">
            {formatDuration(video.durationSeconds)}
          </span>
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/30">
              <div className="h-full bg-[#ff0000]" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </Link>
        <div className="flex-1 min-w-0 pr-5">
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
          className="absolute right-0 top-0 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-opacity"
          aria-label="Video options"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {quickMenu}
      </div>
    );
  }

  if (layout === 'row') {
    return (
      <div className="group flex flex-col sm:flex-row gap-4 relative">
        <Link
          to={watchUrl}
          className="relative w-full sm:w-[360px] shrink-0 aspect-video rounded-xl overflow-hidden bg-[#222]"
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
            <span className={`absolute top-2 left-2 px-1.5 py-0.5 rounded text-[11px] font-medium ${sourceBadgeClass}`}>
              {getSourceLabel(video.sourceType)}
            </span>
          )}
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-xs font-medium bg-black/85 text-white">
            {formatDuration(video.durationSeconds)}
          </span>
        </Link>
        <div className="flex-1 min-w-0 pr-8">
          <Link
            to={watchUrl}
            className="text-lg font-medium leading-snug line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">
            {formatViews(video.viewsCount)} • {formatRelativeTime(video.publishedAt)}
          </div>
          <Link to={channelUrl} className="flex items-center gap-2 my-3 w-fit">
            {avatar ? (
              <img src={avatar} alt={video.channelName} className="w-6 h-6 rounded-full object-cover" />
            ) : (
              <div className="w-6 h-6 rounded-full bg-[#3ea6ff] text-white text-xs flex items-center justify-center font-medium">
                {video.channelName.charAt(0).toUpperCase()}
              </div>
            )}
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-white">
              {video.channelName}
            </span>
          </Link>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa] line-clamp-2">{video.description}</p>
        </div>
        <button
          type="button"
          onClick={() => setMenuOpen((p) => !p)}
          className="absolute right-0 top-0 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
          aria-label="Video options"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {quickMenu}
      </div>
    );
  }

  return (
    <div className="group flex flex-col relative">
      <Link
        to={watchUrl}
        className="relative w-full aspect-video rounded-xl overflow-hidden bg-[#222]"
      >
        {thumb && !thumbFailed ? (
          <img
            src={thumb}
            alt={video.title}
            loading="lazy"
            decoding="async"
            onError={() => setThumbFailed(true)}
            className="w-full h-full object-cover md:group-hover:rounded-none transition-all duration-200"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[#181818] text-[#888]">
            <Play className="w-10 h-10" />
          </div>
        )}
        {video.sourceType === 'own' && (
          <span className={`absolute top-2 left-2 px-1.5 py-0.5 rounded text-[10px] font-medium ${sourceBadgeClass}`}>
            {getSourceLabel(video.sourceType)}
          </span>
        )}
        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-xs font-medium bg-black/85 text-white">
          {formatDuration(video.durationSeconds)}
        </span>
        {progressPct > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/30">
            <div className="h-full bg-[#ff0000]" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </Link>

      <div className="flex gap-3 mt-3 relative pr-9">
        <Link to={channelUrl} className="shrink-0 mt-0.5">
          {avatar ? (
            <img
              src={avatar}
              alt={video.channelName}
              loading="lazy"
              decoding="async"
              className="w-9 h-9 rounded-full object-cover bg-[#272727]"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-[#3ea6ff] text-white text-sm flex items-center justify-center font-medium">
              {video.channelName.charAt(0).toUpperCase()}
            </div>
          )}
        </Link>

        <div className="flex-1 min-w-0">
          <Link
            to={watchUrl}
            className="text-[15px] font-medium leading-[1.35] line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]"
          >
            {video.title}
          </Link>
          <Link
            to={channelUrl}
            className="block text-[13px] text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-white mt-1 truncate"
          >
            {video.channelName}
          </Link>
          <div className="text-[13px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1">
            <span>{formatViews(video.viewsCount)}</span>
            <span>•</span>
            <span>{formatRelativeTime(video.publishedAt)}</span>
          </div>
          {video.personalizedReason && (
            <div className="text-[11px] text-[#065fd4] dark:text-[#3ea6ff] truncate mt-0.5">
              {video.personalizedReason}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMenuOpen((p) => !p)}
          className="absolute right-0 top-0 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 hover:bg-[#f2f2f2] dark:hover:bg-[#272727] active:bg-[#e5e5e5] dark:active:bg-[#3f3f3f] transition-opacity"
          aria-label="Video options"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {quickMenu}
      </div>
    </div>
  );
});
