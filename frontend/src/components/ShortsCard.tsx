import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Play } from 'lucide-react';
import type { VideoItem } from '../types';
import { resolveMediaUrl } from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { VideoActionMenu } from './VideoActionMenu';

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

export const ShortsCard = memo(function ShortsCard({ video, onSelect, fullWidth = true }: ShortsCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();

  const rawThumb = resolveMediaUrl(video.thumbnailUrl);
  const thumb = optimizeThumbnailUrl(rawThumb, deviceSettings.dataSaverEnabled);
  const isNew = isNewUpload(video.publishedAt);
  const watchUrl = `/watch/${encodeURIComponent(video.id)}`;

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
    <div className="group relative aspect-[9/15] w-full rounded-xl overflow-hidden bg-[#181818]">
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

      {/* White pill "New" badge matching YouTube reference */}
      {isNew && (
        <div className="absolute top-2 left-2 pr-9">
          <span className="inline-block px-2 py-0.5 rounded-full bg-white text-[#0f0f0f] text-[11px] font-bold leading-tight shadow">
            New
          </span>
        </div>
      )}

      {/* Bottom 2-line white title overlay matching YouTube reference */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pb-2.5 pt-10 text-white">
        <div className="text-[13px] font-semibold line-clamp-2 leading-[1.25] drop-shadow-sm">
          {video.title}
        </div>
      </div>
    </div>
  );

  return (
    <div className={`relative ${fullWidth ? 'w-full' : 'w-[152px] sm:w-[178px] shrink-0'}`}>
      {onSelect ? (
        <button type="button" onClick={onSelect} className="w-full text-left block">
          {cardBody}
        </button>
      ) : (
        <Link to={watchUrl} className="block w-full">
          {cardBody}
        </Link>
      )}

      {/* Three-dot menu button at top-right */}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuOpen((p) => !p);
        }}
        className="absolute top-1 right-1 z-10 min-w-[36px] min-h-[36px] rounded-full text-white hover:bg-black/45 flex items-center justify-center transition-colors drop-shadow"
        aria-label="Short options"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      <VideoActionMenu
        video={video}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onWatchLater={handleWatchLater}
        onShare={handleShare}
        showPlayInShorts
      />
    </div>
  );
});
