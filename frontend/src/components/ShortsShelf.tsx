import { memo } from 'react';
import { Link } from 'react-router-dom';
import type { VideoItem } from '../types';
import { ShortsCard } from './ShortsCard';
import { YouTubeShortsIcon } from './YouTubeIcons';

interface ShortsShelfProps {
  videos: VideoItem[];
  title?: string;
  onDownload?: (video: VideoItem) => void;
}

/* Matches m.youtube.com 2-column gridShelfViewModel + Desktop 5-column Shorts shelf */
export const ShortsShelf = memo(function ShortsShelf({
  videos,
  title = 'Shorts',
  onDownload,
}: ShortsShelfProps) {
  if (!videos.length) return null;

  return (
    <section className="my-4 sm:my-8 px-3 sm:px-0">
      <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
        <Link to="/shorts" className="flex items-center gap-2">
          <YouTubeShortsIcon className="w-6 h-6 text-[#ff0033]" filled />
          <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
            {title}
          </h2>
        </Link>
        <Link
          to="/shorts"
          className="text-[14px] font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline px-2 py-1"
        >
          View all
        </Link>
      </div>

      {/* Mobile 2x2 grid (m.youtube.com gridShelfViewModel) & Desktop 5-col grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1.5 sm:gap-4">
        {videos.slice(0, 5).map((s, idx) => (
          <div key={s.id} className={idx >= 4 ? 'hidden sm:block' : ''}>
            <ShortsCard video={s} onDownload={onDownload} />
          </div>
        ))}
      </div>
    </section>
  );
});
