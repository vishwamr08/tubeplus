import { memo } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal, MoreVertical } from 'lucide-react';
import type { VideoItem } from '../types';
import { ShortsCard } from './ShortsCard';
import { YouTubeShortsIcon } from './YouTubeIcons';

interface ShortsShelfProps {
  videos: VideoItem[];
  title?: string;
  onDownload?: (video: VideoItem) => void;
}

export const ShortsShelf = memo(function ShortsShelf({ videos, title = 'Shorts', onDownload }: ShortsShelfProps) {
  if (!videos.length) return null;

  return (
    <section className="my-4 sm:my-8 px-3 sm:px-0">
      <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
        <Link to="/shorts" className="flex items-center gap-2 sm:gap-2.5 group">
          <YouTubeShortsIcon className="w-6 h-6 text-[#ff0000] hidden sm:block" filled />
          <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
            {title}
          </h2>
        </Link>
        <Link
          to="/shorts"
          aria-label="Watch all Shorts"
          className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          <MoreHorizontal className="w-5 h-5 sm:hidden" />
          <MoreVertical className="w-5 h-5 hidden sm:block" />
        </Link>
      </div>

      {/* Mobile: 2x2 grid (4 cards matching Screenshot 3 & 4); Desktop: single row up to 5 matching YouTube */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
        {videos.slice(0, 5).map((s, idx) => {
          const visibilityClass =
            idx >= 4
              ? 'hidden xl:block'
              : idx === 3
              ? 'block sm:hidden lg:block'
              : '';
          return (
            <div key={s.id} className={visibilityClass}>
              <ShortsCard video={s} fullWidth onDownload={onDownload} />
            </div>
          );
        })}
      </div>
    </section>
  );
});
