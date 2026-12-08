import { memo } from 'react';
import { Link } from 'react-router-dom';
import { Flame, Play } from 'lucide-react';
import type { VideoItem } from '../types';
import { formatViews, resolveMediaUrl } from '../utils/format';

interface ShortsCardProps {
  video: VideoItem;
  onSelect?: () => void;
}

export const ShortsCard = memo(function ShortsCard({ video, onSelect }: ShortsCardProps) {
  const thumb = resolveMediaUrl(video.thumbnailUrl);

  const content = (
    <div className="group relative aspect-[9/16] rounded-xl overflow-hidden bg-[#181818] border border-white/10">
      {thumb ? (
        <img
          src={thumb}
          alt={video.title}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover md:group-hover:scale-[1.02] transition-transform duration-200"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-white/60">
          <Play className="w-8 h-8" />
        </div>
      )}
      <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-semibold inline-flex items-center gap-1">
        <Flame className="w-3 h-3 text-[#ff0000]" />
        <span>Short</span>
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-3 text-white">
        <div className="text-xs font-medium line-clamp-2 leading-snug">{video.title}</div>
        <div className="text-[11px] text-white/75 mt-1 truncate">
          {video.channelName}
          {video.viewsCount > 0 ? ` • ${formatViews(video.viewsCount)}` : ''}
        </div>
      </div>
    </div>
  );

  if (onSelect) {
    return (
      <button type="button" onClick={onSelect} className="w-full text-left">
        {content}
      </button>
    );
  }

  return (
    <Link to={`/watch/${encodeURIComponent(video.id)}`} className="block w-full">
      {content}
    </Link>
  );
});
