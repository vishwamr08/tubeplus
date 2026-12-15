import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { MoreVertical } from 'lucide-react';
import type { VideoItem } from '../types';
import { api } from '../api/client';
import { formatViews } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { VideoActionMenu } from './VideoActionMenu';
import { VideoThumbnail } from './VideoThumbnail';

interface ShortsCardProps {
  video: VideoItem;
  onSelect?: () => void;
  onDownload?: (video: VideoItem) => void;
  fullWidth?: boolean;
  seamlessOnMobile?: boolean;
}

const isNewUpload = (publishedAt: string | undefined): boolean => {
  if (!publishedAt) return false;
  const pubMs = new Date(publishedAt).getTime();
  if (Number.isNaN(pubMs)) return false;
  const diffDays = (Date.now() - pubMs) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= 7;
};

export const ShortsCard = memo(function ShortsCard({
  video,
  onSelect,
  onDownload,
  fullWidth = true,
}: ShortsCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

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
      await navigator.clipboard.writeText(shareUrl);
      showToast('Short link copied');
    } catch {
      showToast(shareUrl);
    }
  };

  const thumbBody = (
    <div className="group relative aspect-[9/16] w-full overflow-hidden rounded-lg sm:rounded-xl bg-[#181818]">
      <VideoThumbnail
        src={video.thumbnailUrl}
        alt={video.title}
        aspectRatio="shorts"
        showDuration={false}
        eager
      />
      {isNew && (
        <div className="absolute top-2 left-2">
          <span className="inline-block px-2 py-0.5 rounded-[4px] bg-white/95 text-[#0f0f0f] sm:bg-black/65 sm:text-white text-[11px] font-semibold leading-tight">
            New
          </span>
        </div>
      )}
    </div>
  );

  return (
    <div className={`relative flex flex-col ${fullWidth ? 'w-full' : 'w-[168px] sm:w-[210px] shrink-0'}`}>
      {onSelect ? (
        <button type="button" onClick={onSelect} className="w-full text-left block">
          {thumbBody}
        </button>
      ) : (
        <Link to={`/shorts?v=${encodeURIComponent(video.id)}`} className="block w-full">
          {thumbBody}
        </Link>
      )}

      {/* Responsive Title: overlaid at bottom on mobile (Screenshot 3 & 4), below thumbnail on desktop */}
      <Link
        to={`/shorts?v=${encodeURIComponent(video.id)}`}
        className="absolute inset-x-0 bottom-0 sm:static bg-gradient-to-t from-black/85 via-black/35 to-transparent sm:bg-none p-2.5 pt-8 sm:p-0 sm:mt-2 sm:pr-7 block rounded-b-lg sm:rounded-none"
      >
        <div className="text-[13px] sm:text-[16px] font-medium leading-[17px] sm:leading-[22px] line-clamp-2 text-white sm:text-[#0f0f0f] sm:dark:text-[#f1f1f1] drop-shadow sm:drop-shadow-none">
          {video.title}
        </div>
        <div className="hidden sm:block text-[14px] leading-[20px] text-[#606060] dark:text-[#aaaaaa] mt-0.5 truncate">
          {formatViews(video.viewsCount)}
        </div>
      </Link>

      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuOpen((p) => !p);
        }}
        className="absolute right-1 top-1 sm:top-auto sm:bottom-4 sm:-right-1.5 z-10 w-8 h-8 rounded-full text-white sm:text-[#0f0f0f] sm:dark:text-[#f1f1f1] sm:hover:bg-black/5 sm:dark:hover:bg-white/10 flex items-center justify-center drop-shadow sm:drop-shadow-none transition-colors"
        aria-label="Short options"
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      <VideoActionMenu
        video={video}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onWatchLater={handleWatchLater}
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
        showPlayInShorts
        vertical="above"
      />
    </div>
  );
});
