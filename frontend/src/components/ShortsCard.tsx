import React, { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { MoreVertical } from 'lucide-react';
import type { VideoItem } from '../types';
import { decodeHtmlEntities, formatViews } from '../utils/format';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { VideoThumbnail } from './VideoThumbnail';
import { VideoActionMenu } from './VideoActionMenu';
import { YouTubeMoreHorizontalIcon } from './YouTubeIcons';

interface ShortsCardProps {
  video: VideoItem;
  onSelect?: () => void;
  onDownload?: (video: VideoItem) => void;
  fullWidth?: boolean;
  hideViewsMobile?: boolean;
  compactGrid?: boolean;
  edgeToEdgeMobile?: boolean;
}

export const ShortsCard = memo(function ShortsCard({
  video,
  onSelect,
  onDownload,
  fullWidth = true,
  hideViewsMobile = false,
  compactGrid = false,
  edgeToEdgeMobile = false,
}: ShortsCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

  const watchUrl = `/shorts/${encodeURIComponent(video.id)}`;
  const isNew = (() => {
    const ts = video.publishedAt ? Date.parse(video.publishedAt) : NaN;
    return Number.isFinite(ts) && Date.now() - ts >= 0 && Date.now() - ts <= 72 * 3600 * 1000;
  })();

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
        showToast('Link copied');
      }
    } catch {
      showToast('Link copied');
    }
  };

  const thumb = (
    <VideoThumbnail
      src={video.thumbnailUrl}
      alt={decodeHtmlEntities(video.title)}
      aspectRatio="shorts"
      durationSeconds={0}
      roundedClassName={compactGrid || edgeToEdgeMobile ? 'rounded-none sm:rounded-xl' : 'rounded-[8px] sm:rounded-xl'}
    />
  );

  return (
    <div className={`group relative ${fullWidth ? 'w-full' : 'w-[160px] sm:w-[205px] shrink-0'}`}>
      <div className="relative">
        {onSelect ? (
          <button type="button" onClick={onSelect} className="block w-full text-left">
            {thumb}
          </button>
        ) : (
          <Link to={watchUrl} className="block">
            {thumb}
          </Link>
        )}

        {isNew && !compactGrid && (
          <span className="sm:hidden pointer-events-none absolute top-2 left-2 px-1.5 py-[1px] rounded-full bg-white text-[#0f0f0f] text-[10px] font-semibold leading-4 shadow">
            New
          </span>
        )}

        {/* Responsive Shorts metadata: gradient overlay on mobile (< sm), clean stack below poster on desktop (>= sm) */}
        <div className="sm:flex sm:items-start sm:justify-between sm:gap-1 sm:pt-2">
          <div className={`${compactGrid && !video.viewsCount ? 'hidden sm:block ' : ''}pointer-events-none sm:pointer-events-auto absolute sm:static inset-x-0 bottom-0 p-2.5 sm:p-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent sm:bg-none sm:from-transparent sm:via-transparent sm:to-transparent ${compactGrid || edgeToEdgeMobile ? 'rounded-none' : 'rounded-b-[8px] sm:rounded-none'} min-w-0 flex-1`}>
            {onSelect ? (
              <button type="button" onClick={onSelect} className={`block text-left ${compactGrid ? 'sr-only sm:not-sr-only' : ''}`}>
                <h3 className="text-[14px] font-medium leading-[18px] sm:leading-[20px] text-white sm:text-[#0f0f0f] dark:sm:text-[#f1f1f1] line-clamp-2 drop-shadow sm:drop-shadow-none">
                  {decodeHtmlEntities(video.title)}
                </h3>
              </button>
            ) : (
              <Link to={watchUrl} className={`block ${compactGrid ? 'sr-only sm:not-sr-only' : ''}`}>
                <h3 className="text-[14px] font-medium leading-[18px] sm:leading-[20px] text-white sm:text-[#0f0f0f] dark:sm:text-[#f1f1f1] line-clamp-2 drop-shadow sm:drop-shadow-none">
                  {decodeHtmlEntities(video.title)}
                </h3>
              </Link>
            )}
            {!(compactGrid && !video.viewsCount) && (
              <div className={`${hideViewsMobile ? 'hidden sm:block ' : ''}text-[12px] sm:text-[14px] leading-[18px] sm:leading-[20px] text-white/85 sm:text-[#606060] dark:sm:text-[#aaaaaa] mt-0.5 drop-shadow sm:drop-shadow-none`}>
                {formatViews(video.viewsCount)}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen((p) => !p);
            }}
            className="absolute sm:static top-1 right-1 sm:top-auto sm:right-auto w-8 h-8 sm:w-7 sm:h-7 flex items-center justify-center rounded-full bg-black/35 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none text-white sm:text-[#606060] dark:sm:text-[#aaaaaa] drop-shadow sm:drop-shadow-none hover:bg-black/55 sm:hover:bg-black/5 dark:sm:hover:bg-white/10 shrink-0"
            aria-label="More actions"
          >
            <YouTubeMoreHorizontalIcon className="w-4 h-4 sm:hidden" />
            <MoreVertical className="hidden sm:block w-4 h-4" />
          </button>
        </div>
      </div>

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
      />
    </div>
  );
});
