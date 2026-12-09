import { memo } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import type { VideoItem } from '../types';
import { ShortsCard } from './ShortsCard';

interface ShortsShelfProps {
  videos: VideoItem[];
  title?: string;
}

export const ShortsShelf = memo(function ShortsShelf({ videos, title = 'Shorts' }: ShortsShelfProps) {
  if (!videos.length) return null;

  return (
    <section className="mt-4 mb-5">
      <div className="flex items-center justify-between gap-2 mb-3 px-0.5">
        <Link to="/shorts" className="flex items-center gap-2 group">
          <h2 className="text-[20px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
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

      {/* 2x2 vertical grid on mobile matching YouTube Shorts shelf reference; multi-column on larger viewports */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-6">
        {videos.slice(0, 4).map((s) => (
          <ShortsCard key={s.id} video={s} fullWidth />
        ))}
      </div>
    </section>
  );
});
