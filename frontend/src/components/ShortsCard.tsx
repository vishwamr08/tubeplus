import { memo, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, Flame, MoreVertical, Play, Share2 } from 'lucide-react';
import type { VideoItem } from '../types';
import { formatRelativeTime, formatViews, resolveMediaUrl } from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface ShortsCardProps {
  video: VideoItem;
  onSelect?: () => void;
  fullWidth?: boolean;
}

const isNewUpload = (publishedAt: string | undefined): boolean => {
  if (!publishedAt) return false;
  const pubMs = new Date(publishedAt).getTime();
  if (Number.isNaN(pubMs)) return false;
  const diffDays = (Date.now() - pubMs) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= 7;
};

export const ShortsCard = memo(function ShortsCard({ video, onSelect, fullWidth = false }: ShortsCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const rawThumb = resolveMediaUrl(video.thumbnailUrl);
  const thumb = optimizeThumbnailUrl(rawThumb, deviceSettings.dataSaverEnabled);
  const isNew = isNewUpload(video.publishedAt);
  const relTime = formatRelativeTime(video.publishedAt);
  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;
  const shortsUrl = `/shorts?v=${encodeURIComponent(video.id)}`;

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
    const shareUrl = `${window.location.origin}${watchUrl}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Short link copied');
    } catch {
      showToast(shareUrl);
    }
  };

  const cardBody = (
    <div className="group relative aspect-[9/16] w-full rounded-2xl overflow-hidden bg-[#181818] border border-[#e5e5e5] dark:border-white/10 shadow-sm">
      {thumb && !thumbFailed ? (
        <img
          src={thumb}
          alt={video.title}
          loading="lazy"
          decoding="async"
          onError={() => setThumbFailed(true)}
          className="w-full h-full object-cover md:group-hover:scale-[1.02] transition-transform duration-200"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-white/60 bg-[#181818]">
          <Play className="w-8 h-8" />
        </div>
      )}

      {/* Top badges: New / Short */}
      <div className="absolute top-2 left-2 flex items-center gap-1.5 pr-9">
        {isNew ? (
          <span className="px-2 py-0.5 rounded-full bg-[#ff0000] text-white text-[10px] font-bold tracking-wide shadow">
            New
          </span>
        ) : (
          <span className="px-2 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-semibold inline-flex items-center gap-1">
            <Flame className="w-3 h-3 text-[#ff0000]" />
            <span>Short</span>
          </span>
        )}
      </div>

      {/* Bottom Title & Metadata Overlay */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/55 to-transparent p-3 pt-8 text-white">
        <div className="text-xs font-semibold line-clamp-2 leading-snug drop-shadow">{video.title}</div>
        <div className="text-[11px] text-white/75 mt-1 truncate">
          {video.channelName}
          {video.viewsCount > 0 ? ` • ${formatViews(video.viewsCount)}` : relTime ? ` • ${relTime}` : ''}
        </div>
      </div>
    </div>
  );

  return (
    <div ref={menuRef} className={`relative ${fullWidth ? 'w-full' : 'w-[152px] sm:w-[178px] shrink-0'}`}>
      {onSelect ? (
        <button type="button" onClick={onSelect} className="w-full text-left block">
          {cardBody}
        </button>
      ) : (
        <Link to={watchUrl} className="block w-full">
          {cardBody}
        </Link>
      )}

      {/* More Menu Button */}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuOpen((p) => !p);
        }}
        className="absolute top-1.5 right-1.5 z-10 min-w-[34px] min-h-[34px] rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
        aria-label="Short options"
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {menuOpen && (
        <div
          className="absolute right-1.5 top-11 z-30 w-48 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl py-1.5 text-xs text-[#0f0f0f] dark:text-[#f1f1f1]"
          onClick={(e) => e.stopPropagation()}
        >
          <Link
            to={shortsUrl}
            onClick={() => setMenuOpen(false)}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
          >
            <Flame className="w-3.5 h-3.5 text-[#ff0000]" />
            <span>Play in Shorts</span>
          </Link>
          <button
            type="button"
            onClick={handleWatchLater}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Save to Watch later</span>
          </button>
          <button
            type="button"
            onClick={handleShare}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-left"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>
        </div>
      )}
    </div>
  );
});
