import { memo } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import type { VideoItem } from '../types';
import { ShortsCard } from './ShortsCard';
import { YouTubeShortsIcon } from './YouTubeIcons';

interface ShortsShelfProps {
  videos: VideoItem[];
  title?: string;
}

export const ShortsShelf = memo(function ShortsShelf({ videos, title = 'Shorts' }: ShortsShelfProps) {
  if (!videos.length) return null;

  return (
    <section className="my-3.5 sm:my-5 rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] sm:bg-transparent sm:dark:bg-transparent p-2.5 sm:p-0">
      <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3 px-0.5">
        <Link to="/shorts" className="flex items-center gap-2 group">
          <YouTubeShortsIcon className="w-5 h-5 text-[#ff0000]" filled />
          <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
            {title}
          </h2>
        </Link>
        <Link
          to="/shorts"
          aria-label="Watch all Shorts"
          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#606060] dark:text-[#f1f1f1]"
        >
          <MoreHorizontal className="w-5 h-5" />
        </Link>
      </div>

      {/* Symmetric 2x2 grid clipped on mobile; full 4..6 column row on desktop */}
      <div className="grid grid-cols-2 gap-[2px] rounded-xl overflow-hidden sm:rounded-none sm:overflow-visible sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-6">
        {videos.slice(0, 6).map((s, idx) => {
          const mobileOddHidden = videos.length < 4 && idx >= 2;
          const mobileExtraHidden = idx >= 4 ? 'hidden xl:block' : mobileOddHidden ? 'hidden sm:block' : '';
          return (
            <div key={s.id} className={mobileExtraHidden}>
              <ShortsCard video={s} fullWidth seamlessOnMobile />
            </div>
          );
        })}
      </div>
    </section>
  );
});
