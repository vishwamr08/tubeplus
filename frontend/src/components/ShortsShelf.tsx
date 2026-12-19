import { memo } from 'react';
import { Link } from 'react-router-dom';
import type { VideoItem } from '../types';
import { ShortsCard } from './ShortsCard';
import { YouTubeMoreHorizontalIcon, YouTubeShortsIcon } from './YouTubeIcons';

interface ShortsShelfProps {
  videos: VideoItem[];
  title?: string;
  layout?: 'grid' | 'strip';
  onDownload?: (video: VideoItem) => void;
}

/* Matches YouTube Android 2-column Shorts shelf, compact horizontal History strip, & Desktop 5-column Shorts shelf */
export const ShortsShelf = memo(function ShortsShelf({
  videos,
  title = 'Shorts',
  layout = 'grid',
  onDownload,
}: ShortsShelfProps) {
  if (!videos.length) return null;

  return (
    <section className={layout === 'strip' ? 'my-1 sm:my-4' : 'my-2 sm:my-8 px-3 sm:px-0'}>
      <div className="flex items-center justify-between gap-2 py-2 sm:py-0 sm:mb-3">
        <Link to="/shorts" className="flex items-center gap-2 group">
          <YouTubeShortsIcon
            className={layout === 'strip' ? 'w-5 h-5 text-[#ff0033]' : 'hidden sm:block w-6 h-6 text-[#ff0033]'}
            filled
          />
          <h2 className={layout === 'strip' ? 'text-[17px] sm:text-[18px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]' : 'text-[19px] sm:text-[20px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]'}>
            {title}
          </h2>
        </Link>
        <Link
          to="/shorts"
          aria-label="Open Shorts feed"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <YouTubeMoreHorizontalIcon className="w-5 h-5" />
        </Link>
      </div>

      {layout === 'strip' ? (
        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-3 px-3 sm:mx-0 sm:px-0 pb-1">
          {videos.slice(0, 12).map((s) => (
            <div key={s.id} className="w-[122px] sm:w-[152px] shrink-0">
              <ShortsCard video={s} onDownload={onDownload} hideViewsMobile />
            </div>
          ))}
        </div>
      ) : (
        /* Mobile 2x2 grid (tight edge-to-edge gap-[2px] matching Recording 00:00) & Desktop 5-col grid */
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-[2px] sm:gap-4 -mx-3 sm:mx-0">
          {videos.slice(0, 5).map((s, idx) => (
            <div key={s.id} className={idx >= 4 ? 'hidden sm:block' : ''}>
              <ShortsCard video={s} onDownload={onDownload} hideViewsMobile edgeToEdgeMobile />
            </div>
          ))}
        </div>
      )}
    </section>
  );
});
