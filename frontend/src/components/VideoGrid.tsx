import { memo } from 'react';
import type { VideoItem } from '../types';
import { VideoCard } from './VideoCard';

interface VideoGridProps {
  videos: VideoItem[];
  onSaveToPlaylist?: (video: VideoItem) => void;
  columns?: 3 | 4;
  keyPrefix?: string;
}

export const VideoGrid = memo(function VideoGrid({
  videos,
  onSaveToPlaylist,
  columns = 4,
  keyPrefix = '',
}: VideoGridProps) {
  const gridCols =
    columns === 3
      ? 'grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-6 sm:gap-y-8'
      : 'grid grid-cols-1 min-[560px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6 sm:gap-y-8';

  return (
    <div className={gridCols}>
      {videos.map((video) => (
        <VideoCard
          key={keyPrefix ? `${keyPrefix}-${video.id}` : video.id}
          video={video}
          onSaveToPlaylist={onSaveToPlaylist}
        />
      ))}
    </div>
  );
});
