import { memo } from 'react';
import { Link } from 'react-router-dom';
import { MoreVertical } from 'lucide-react';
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
    <section className="my-6 sm:my-8">
      <div className="flex items-center justify-between gap-2 mb-4">
        <Link to="/shorts" className="flex items-center gap-2.5 group">
          <YouTubeShortsIcon className="w-6 h-6 text-[#ff0000]" filled />
          <h2 className="text-[20px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
            {title}
          </h2>
        </Link>
        <Link
          to="/shorts"
          aria-label="Watch all Shorts"
          className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          <MoreVertical className="w-5 h-5" />
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {videos.slice(0, 6).map((s, idx) => {
          const visibilityClass =
            idx >= 5
              ? 'hidden 2xl:block'
              : idx >= 4
              ? 'hidden xl:block'
              : idx >= 3
              ? 'hidden lg:block'
              : idx >= 2
              ? 'hidden sm:block'
              : '';
          return (
            <div key={s.id} className={visibilityClass}>
              <ShortsCard video={s} fullWidth />
            </div>
          );
        })}
      </div>
    </section>
  );
});
